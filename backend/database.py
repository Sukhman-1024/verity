"""Hardened SQLite persistence with AES-256-GCM encryption, Argon2id hashing, blind indexes, and zlib deduplication."""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from dotenv import load_dotenv

from creators_seed import SEED_CREATORS_500, build_profile_url
from pg_compat import (
    PG_INTEGRITY_ERROR,
    get_pg_connection,
    init_pg_schema,
    is_postgres_url,
)
from security import (
    blind_index,
    decrypt_field,
    encrypt_field,
    harden_file_permissions,
    hash_otp,
    hash_password,
    pack_compressed_blob,
    pack_secure_blob,
    password_needs_rehash,
    unpack_compressed_blob,
    unpack_secure_blob,
    url_sha256,
    verify_otp_hash,
    verify_password,
)

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env", override=False)
DB_PATH = BASE_DIR / "verity.db"
_USE_POSTGRES = is_postgres_url(os.getenv("DATABASE_URL") or "")
_DB_INIT_LOCK = threading.Lock()
_DB_READY = False
_OTP_TTL_MINUTES = 10
_MAX_OTP_ATTEMPTS = 5
GOOGLE_ONLY_PASSWORD_SENTINEL = "!GOOGLE_ONLY!"
OAUTH_ONLY_PASSWORD_SENTINEL = "!OAUTH_ONLY!"


def is_using_postgres() -> bool:
    return _USE_POSTGRES


def _get_connection() -> Any:
    if _USE_POSTGRES:
        return get_pg_connection()
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA auto_vacuum = INCREMENTAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    return conn


def _dummy_password_hash() -> str:
    return hash_password(secrets.token_urlsafe(32))


DUMMY_HASH = _dummy_password_hash()


VALID_CREATOR_PLATFORMS = {"youtube", "instagram", "reddit", "twitter"}


def _normalize_creator_platform(platform: str) -> str:
    clean = (platform or "").strip().lower()
    if clean == "x":
        return "twitter"
    return clean


def format_followers_label(count: int) -> str:
    """Format follower/member count into compact readable label (e.g. 19.8M, 850K)."""
    if count >= 1_000_000:
        val = count / 1_000_000
        return f"{val:.1f}M".replace(".0M", "M")
    if count >= 1_000:
        val = count / 1_000
        return f"{val:.1f}K".replace(".0K", "K") if val < 100 else f"{int(round(val))}K"
    return str(count)


def _compute_weighted_credibility(promo: int, hype: int, accuracy: int) -> int:
    score = round(0.30 * promo + 0.25 * hype + 0.45 * accuracy)
    return max(0, min(100, int(score)))


def _backfill_missing_profile_urls(conn: sqlite3.Connection) -> None:
    rows = conn.execute(
        "SELECT id, platform, handle FROM creators_index WHERE profile_url IS NULL OR TRIM(profile_url) = ''"
    ).fetchall()
    for row in rows:
        url = build_profile_url(row["platform"], row["handle"])
        conn.execute(
            "UPDATE creators_index SET profile_url = ? WHERE id = ?",
            (url, row["id"]),
        )


def _seed_creators_index_if_empty(conn: sqlite3.Connection) -> None:
    count_row = conn.execute("SELECT COUNT(*) AS cnt FROM creators_index").fetchone()
    if count_row is not None and int(count_row["cnt"]) >= len(SEED_CREATORS_500):
        _backfill_missing_profile_urls(conn)
        return
    now_iso = datetime.now(timezone.utc).isoformat()
    for item in SEED_CREATORS_500:
        promo = int(item["promo_filter_score"])
        hype = int(item["hype_filter_score"])
        acc = int(item["accuracy_filter_score"])
        cred = _compute_weighted_credibility(promo, hype, acc)
        profile_url = (item.get("profile_url") or "").strip() or build_profile_url(
            item["platform"], item["handle"]
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO creators_index (
                platform, name, handle, category, followers_count, followers_label,
                credibility_score, promo_filter_score, hype_filter_score,
                accuracy_filter_score, rating_summary, profile_url, last_refreshed_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["platform"],
                item["name"],
                item["handle"],
                item["category"],
                int(item["followers_count"]),
                item["followers_label"],
                cred,
                promo,
                hype,
                acc,
                item["rating_summary"],
                profile_url,
                now_iso,
            ),
        )
    _backfill_missing_profile_urls(conn)


def _extract_audit_summary_fields(result: Dict[str, Any]) -> Tuple[str, str, str, float, int, str]:
    promo_obj = result.get("promoShare") or {}
    verdict_obj = result.get("finalVerdict") or {}
    raw_platform = (
        result.get("platform")
        or result.get("sourcePlatformLabel")
        or result.get("sourceType")
        or ""
    )
    platform = _normalize_platform_label(str(raw_platform))
    creator = str(result.get("creator") or result.get("creatorHandle") or "Creator").strip()
    title = str(result.get("title") or result.get("videoTitle") or "Untitled Post").strip()
    promo_val = result.get("promo_percentage")
    if promo_val is None:
        promo_val = promo_obj.get("percentage") or 0
    try:
        promo_pct = float(promo_val)
    except (TypeError, ValueError):
        promo_pct = 0.0
    rel_val = result.get("overall_reliability")
    if rel_val is None:
        rel_val = verdict_obj.get("score") or 0
    try:
        rel_score = max(0, min(100, int(round(float(rel_val)))))
    except (TypeError, ValueError):
        rel_score = 0
    verdict_label = str(
        result.get("verdict_badge")
        or verdict_obj.get("worthTrusting")
        or "Audited"
    ).strip()
    return platform, creator, title, promo_pct, rel_score, verdict_label


def _upsert_shared_audit_conn(
    conn: sqlite3.Connection,
    canonical_url: str,
    result: Dict[str, Any],
    updated_at: Optional[str] = None,
) -> str:
    clean_url = (canonical_url or "").strip()
    u_hash = url_sha256(clean_url)
    now_iso = updated_at or datetime.now(timezone.utc).isoformat()
    clean_payload = dict(result)
    clean_payload.pop("history_id", None)
    clean_payload["canonical_url"] = clean_url
    platform, creator, title, promo_pct, rel_score, verdict_label = _extract_audit_summary_fields(
        clean_payload
    )
    blob = pack_compressed_blob(clean_payload)
    conn.execute(
        """
        INSERT INTO shared_audits (
            url_hash, platform, creator, title,
            promotional_percentage, reliability_score, verdict_label,
            audit_blob, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(url_hash) DO UPDATE SET
            platform = excluded.platform,
            creator = excluded.creator,
            title = excluded.title,
            promotional_percentage = excluded.promotional_percentage,
            reliability_score = excluded.reliability_score,
            verdict_label = excluded.verdict_label,
            audit_blob = excluded.audit_blob,
            updated_at = excluded.updated_at
        """,
        (u_hash, platform, creator, title, promo_pct, rel_score, verdict_label, blob, now_iso),
    )
    return u_hash


def _create_hardened_tables(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email_bidx TEXT UNIQUE NOT NULL,
            email_enc BLOB NOT NULL,
            name_enc BLOB NOT NULL,
            password_hash TEXT NOT NULL,
            plan TEXT NOT NULL DEFAULT 'free',
            is_verified INTEGER NOT NULL DEFAULT 0,
            otp_hash TEXT,
            otp_expires_at TEXT,
            otp_attempts INTEGER NOT NULL DEFAULT 0,
            otp_purpose TEXT,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS creators_index (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            platform TEXT NOT NULL,
            name TEXT NOT NULL,
            handle TEXT NOT NULL,
            category TEXT NOT NULL,
            followers_count INTEGER NOT NULL,
            followers_label TEXT NOT NULL,
            credibility_score INTEGER NOT NULL,
            promo_filter_score INTEGER NOT NULL,
            hype_filter_score INTEGER NOT NULL,
            accuracy_filter_score INTEGER NOT NULL,
            rating_summary TEXT NOT NULL,
            profile_url TEXT NOT NULL DEFAULT '',
            last_refreshed_at TEXT NOT NULL,
            UNIQUE(platform, handle)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS shared_audits (
            url_hash TEXT PRIMARY KEY,
            platform TEXT,
            creator TEXT,
            title TEXT,
            promotional_percentage REAL DEFAULT 0,
            reliability_score INTEGER DEFAULT 0,
            verdict_label TEXT,
            audit_blob BLOB NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS user_history (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            url_hash TEXT REFERENCES shared_audits(url_hash),
            source_url_enc BLOB NOT NULL,
            private_audit_blob BLOB,
            chat_blob BLOB,
            chat_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_user_history_user_updated
        ON user_history (user_id, updated_at DESC)
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS live_creator_cache (
            cache_key TEXT PRIMARY KEY,
            rating_blob BLOB NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS idempotency_keys (
            key TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            response_json TEXT,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS oauth_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            provider_user_bidx TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(provider, provider_user_bidx)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS oauth_pending_states (
            state_hash TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            code_verifier TEXT,
            expires_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS oauth_exchange_codes (
            code_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL
        )
        """
    )


def _migrate_legacy_schema_if_needed(conn: sqlite3.Connection) -> bool:
    """Safely migrate plaintext legacy users, audit_cache, and audit_history tables."""
    did_migrate = False
    tables = {
        r["name"]
        for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }

    if "users" in tables:
        user_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        if "email" in user_cols or "encrypted_password" in user_cols:
            did_migrate = True
            legacy_users = conn.execute(
                "SELECT id, name, email, encrypted_password, otp_code, is_verified, plan, created_at FROM users ORDER BY id ASC"
            ).fetchall()
            conn.execute("PRAGMA foreign_keys = OFF;")
            conn.execute(
                """
                CREATE TABLE users_hardened (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    email_bidx TEXT UNIQUE NOT NULL,
                    email_enc BLOB NOT NULL,
                    name_enc BLOB NOT NULL,
                    password_hash TEXT NOT NULL,
                    plan TEXT NOT NULL DEFAULT 'free',
                    is_verified INTEGER NOT NULL DEFAULT 0,
                    otp_hash TEXT,
                    otp_expires_at TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            for row in legacy_users:
                uid = int(row["id"])
                plain_email = (row["email"] or "").strip().lower()
                plain_name = (row["name"] or plain_email.split("@")[0]).strip()
                # Legacy reversible password migration removed; rotate legacy rows to random Argon2id hash.
                pw_hash = hash_password(secrets.token_urlsafe(24))
                otp_raw = str(row["otp_code"] or "").strip()
                otp_h = hash_otp(otp_raw, plain_email) if otp_raw else None
                otp_exp = (
                    (datetime.now(timezone.utc) + timedelta(minutes=_OTP_TTL_MINUTES)).isoformat()
                    if otp_h
                    else None
                )
                conn.execute(
                    """
                    INSERT INTO users_hardened (
                        id, email_bidx, email_enc, name_enc, password_hash,
                        plan, is_verified, otp_hash, otp_expires_at, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        uid,
                        blind_index(plain_email),
                        encrypt_field(plain_email, f"user_email:{uid}"),
                        encrypt_field(plain_name, f"user_name:{uid}"),
                        pw_hash,
                        (row["plan"] or "free").strip().lower(),
                        1 if int(row["is_verified"] or 0) else 0,
                        otp_h,
                        otp_exp,
                        row["created_at"] or datetime.now(timezone.utc).isoformat(),
                    ),
                )
            conn.execute("DROP TABLE users")
            conn.execute("ALTER TABLE users_hardened RENAME TO users")
            conn.execute("PRAGMA foreign_keys = ON;")

    _create_hardened_tables(conn)

    if "audit_cache" in tables:
        did_migrate = True
        legacy_cache = conn.execute(
            "SELECT canonical_url, result_json, created_at FROM audit_cache"
        ).fetchall()
        for row in legacy_cache:
            try:
                parsed = json.loads(row["result_json"] or "{}")
                if isinstance(parsed, dict) and row["canonical_url"]:
                    _upsert_shared_audit_conn(
                        conn,
                        row["canonical_url"],
                        parsed,
                        updated_at=row["created_at"],
                    )
            except Exception:
                continue
        conn.execute("DROP TABLE audit_cache")

    if "audit_history" in tables:
        did_migrate = True
        legacy_hist = conn.execute(
            "SELECT id, user_email, source_url, audit_json, chat_history_json, created_at, updated_at FROM audit_history"
        ).fetchall()
        for row in legacy_hist:
            try:
                clean_email = (row["user_email"] or "").strip().lower()
                u_row = conn.execute(
                    "SELECT id FROM users WHERE email_bidx = ?",
                    (blind_index(clean_email),),
                ).fetchone()
                if u_row is None:
                    continue
                uid = int(u_row["id"])
                hid = str(row["id"])
                src = str(row["source_url"] or "").strip()
                parsed_audit = json.loads(row["audit_json"] or "{}")
                parsed_chats = json.loads(row["chat_history_json"] or "[]")
                if not isinstance(parsed_chats, list):
                    parsed_chats = []

                url_hash_val: Optional[str] = None
                priv_blob: Optional[bytes] = None
                if src.startswith("http://") or src.startswith("https://"):
                    url_hash_val = _upsert_shared_audit_conn(
                        conn, src, parsed_audit, updated_at=row["updated_at"]
                    )
                else:
                    priv_blob = pack_secure_blob(
                        parsed_audit, aad=f"audit:{hid}:{uid}"
                    )
                c_blob = (
                    pack_secure_blob(parsed_chats, aad=f"chat:{hid}:{uid}")
                    if parsed_chats
                    else None
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO user_history (
                        id, user_id, url_hash, source_url_enc,
                        private_audit_blob, chat_blob, chat_count,
                        created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        hid,
                        uid,
                        url_hash_val,
                        encrypt_field(src, f"src:{hid}:{uid}"),
                        priv_blob,
                        c_blob,
                        len(parsed_chats),
                        row["created_at"],
                        row["updated_at"],
                    ),
                )
            except Exception:
                continue
        conn.execute("DROP TABLE audit_history")

    return did_migrate


def _row_to_user_dict(row: sqlite3.Row) -> Dict[str, Any]:
    uid = int(row["id"])
    return {
        "id": uid,
        "name": decrypt_field(row["name_enc"], f"user_name:{uid}"),
        "email": decrypt_field(row["email_enc"], f"user_email:{uid}"),
        "is_verified": bool(row["is_verified"]),
        "plan": (row["plan"] or "free").strip().lower(),
        "created_at": row["created_at"],
    }


def _otp_is_expired(expires_at_iso: Optional[str]) -> bool:
    if not expires_at_iso:
        return True
    try:
        exp = datetime.fromisoformat(expires_at_iso)
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) > exp
    except Exception:
        return True


def init_db(force: bool = False) -> None:
    """Create/migrate hardened tables (Supabase Postgres when DATABASE_URL is set, else local SQLite)."""
    global _DB_READY
    if _DB_READY and not force:
        return
    with _DB_INIT_LOCK:
        if _DB_READY and not force:
            return
        if _USE_POSTGRES:
            with _get_connection() as conn:
                init_pg_schema(conn)
                now_iso = datetime.now(timezone.utc).isoformat()
                for ver, name in (
                    (1, "hardened_aes_argon2"),
                    (2, "security_audit_v2"),
                    (3, "google_oauth_gis"),
                    (4, "unified_oauth_github"),
                    (5, "admin_resolved_incidents"),
                    (6, "audit_jobs_persistence"),
                    (7, "campaigns_workspace"),
                    (8, "evidence_cache_and_feedback"),
                    (9, "creator_watchlists"),
                    (10, "dpdp_rules_2025_foundations"),
                    (11, "ai_cost_ledger_s3"),
                    (12, "billing_webhooks_s6"),
                ):
                    conn.execute(
                        "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                        (ver, name, now_iso),
                    )
                _seed_creators_index_if_empty(conn)
                _backfill_missing_profile_urls(conn)
            _DB_READY = True
            return
        with _get_connection() as conn:
            did_migrate = _migrate_legacy_schema_if_needed(conn)
            cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(creators_index)").fetchall()
            }
            if "profile_url" not in cols:
                conn.execute(
                    "ALTER TABLE creators_index ADD COLUMN profile_url TEXT NOT NULL DEFAULT ''"
                )
            user_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(users)").fetchall()
            }
            if "otp_attempts" not in user_cols:
                conn.execute(
                    "ALTER TABLE users ADD COLUMN otp_attempts INTEGER NOT NULL DEFAULT 0"
                )
            if "otp_purpose" not in user_cols:
                conn.execute(
                    "ALTER TABLE users ADD COLUMN otp_purpose TEXT"
                )
            if "google_sub_bidx" not in user_cols:
                conn.execute(
                    "ALTER TABLE users ADD COLUMN google_sub_bidx TEXT"
                )
            if "auth_provider" not in user_cols:
                conn.execute(
                    "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'"
                )
            conn.execute(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub_bidx
                ON users (google_sub_bidx)
                WHERE google_sub_bidx IS NOT NULL
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS admin_resolved_incidents (
                    incident_id TEXT PRIMARY KEY,
                    resolved_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_jobs (
                    job_id TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    progress INTEGER NOT NULL DEFAULT 0,
                    step_label TEXT NOT NULL DEFAULT '',
                    result_json TEXT,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_audit_jobs_updated_at
                ON audit_jobs (updated_at DESC)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS campaigns (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    client_brand TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_campaigns_user_updated
                ON campaigns (user_id, updated_at DESC)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS campaign_items (
                    id TEXT PRIMARY KEY,
                    campaign_id TEXT NOT NULL,
                    user_id INTEGER NOT NULL,
                    source_url TEXT NOT NULL DEFAULT '',
                    platform TEXT NOT NULL DEFAULT '',
                    creator TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    reliability_score INTEGER NOT NULL DEFAULT 0,
                    promo_percentage INTEGER NOT NULL DEFAULT 0,
                    disclosure_status TEXT NOT NULL DEFAULT '',
                    verdict_badge TEXT NOT NULL DEFAULT '',
                    audit_json TEXT NOT NULL,
                    added_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_campaign_items_campaign_id
                ON campaign_items (campaign_id, added_at DESC)
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_campaign_items_user_id
                ON campaign_items (user_id)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS url_evidence_cache (
                    canonical_url TEXT PRIMARY KEY,
                    platform TEXT NOT NULL DEFAULT '',
                    creator TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    audit_json TEXT NOT NULL,
                    cached_at TEXT NOT NULL,
                    hit_count INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_feedback (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER,
                    audit_id TEXT,
                    source_url TEXT NOT NULL DEFAULT '',
                    creator TEXT NOT NULL DEFAULT '',
                    target_type TEXT NOT NULL,
                    target_index INTEGER,
                    target_excerpt TEXT NOT NULL DEFAULT '',
                    issue_category TEXT NOT NULL,
                    note TEXT NOT NULL,
                    evidence_url TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'open',
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_audit_feedback_user_created
                ON audit_feedback (user_id, created_at DESC)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS creator_watchlists (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    handle TEXT NOT NULL,
                    display_handle TEXT NOT NULL,
                    platform TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_watchlists_user_handle
                ON creator_watchlists (user_id, handle)
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_creator_watchlists_user_updated
                ON creator_watchlists (user_id, updated_at DESC)
                """
            )
            # DPDP Rules 2025: additive consent columns on users
            user_cols = {
                r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()
            }
            if "consent_version" not in user_cols:
                conn.execute("ALTER TABLE users ADD COLUMN consent_version TEXT")
            if "consent_accepted_at" not in user_cols:
                conn.execute("ALTER TABLE users ADD COLUMN consent_accepted_at TEXT")
            # DPDP Rules 2025 Rule 6: append-only security_events log (no secrets/PII)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS security_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL,
                    severity TEXT NOT NULL DEFAULT 'warn',
                    actor_user_id INTEGER,
                    client_ip TEXT,
                    path TEXT,
                    detail TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_security_events_created
                ON security_events (created_at DESC)
                """
            )
            # Sprint S3: anonymized per-audit AI cost ledger (zero transcripts, URLs, emails, prompts)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ai_cost_ledger (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    audit_id TEXT,
                    user_id INTEGER,
                    tier TEXT NOT NULL DEFAULT 'free',
                    mode TEXT NOT NULL DEFAULT 'standard',
                    model_used TEXT NOT NULL,
                    search_provider TEXT NOT NULL DEFAULT 'google_search',
                    cache_hit INTEGER NOT NULL DEFAULT 0,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    cached_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    audio_seconds REAL NOT NULL DEFAULT 0.0,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    estimated_cost_inr REAL NOT NULL DEFAULT 0.0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS monthly_usage_counters (
                    month_key TEXT NOT NULL,
                    scope_key TEXT NOT NULL,
                    count INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (month_key, scope_key)
                )
                """
            )
            # Sprint S6: billing subscriptions & webhook replay-idempotency tables
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS subscriptions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    provider TEXT NOT NULL,
                    external_subscription_id TEXT UNIQUE NOT NULL,
                    plan_code TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'active',
                    current_period_end TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS webhook_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    provider TEXT NOT NULL,
                    event_id TEXT UNIQUE NOT NULL,
                    event_type TEXT NOT NULL,
                    processed_at TEXT NOT NULL
                )
                """
            )
            now_iso = datetime.now(timezone.utc).isoformat()
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (10, 'dpdp_rules_2025_foundations', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (11, 'ai_cost_ledger_s3', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (12, 'billing_webhooks_s6', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, 'hardened_aes_argon2', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'security_audit_v2', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (3, 'google_oauth_gis', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (4, 'unified_oauth_github', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (5, 'admin_resolved_incidents', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (6, 'audit_jobs_persistence', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (7, 'campaigns_workspace', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (8, 'evidence_cache_and_feedback', ?)",
                (now_iso,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (9, 'creator_watchlists', ?)",
                (now_iso,),
            )
            _seed_creators_index_if_empty(conn)
            conn.commit()
            if did_migrate:
                # Overwrite freed pages so zero legacy plaintext PII survives on disk
                conn.execute("VACUUM;")
                conn.execute("PRAGMA incremental_vacuum(0);")
        harden_file_permissions(DB_PATH)
        _DB_READY = True


def create_or_update_unverified_user(
    *,
    name: str,
    email: str,
    password: str,
    otp_code: str,
    consent_version: Optional[str] = None,
    consent_accepted_at: Optional[str] = None,
) -> Dict[str, Any]:
    """Insert a new unverified user or refresh OTP with Argon2id + AES-256-GCM + blind index."""
    init_db()
    clean_email = email.strip().lower()
    clean_name = name.strip()
    bidx = blind_index(clean_email)
    pw_hash = hash_password(password)
    otp_h = hash_otp(otp_code, clean_email, purpose="signup")
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    otp_exp_iso = (now_dt + timedelta(minutes=_OTP_TTL_MINUTES)).isoformat()

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        existing = conn.execute(
            "SELECT id, is_verified FROM users WHERE email_bidx = ?",
            (bidx,),
        ).fetchone()

        if existing is not None:
            uid = int(existing["id"])
            if int(existing["is_verified"]) == 1:
                conn.rollback()
                raise ValueError("An account with this email already exists. Please sign in.")
            conn.execute(
                """
                UPDATE users
                SET email_enc = ?, name_enc = ?, password_hash = ?,
                    otp_hash = ?, otp_expires_at = ?, otp_attempts = 0,
                    otp_purpose = 'signup', plan = 'free', created_at = ?,
                    consent_version = ?, consent_accepted_at = ?
                WHERE id = ?
                """,
                (
                    encrypt_field(clean_email, f"user_email:{uid}"),
                    encrypt_field(clean_name, f"user_name:{uid}"),
                    pw_hash,
                    otp_h,
                    otp_exp_iso,
                    now_iso,
                    consent_version,
                    consent_accepted_at,
                    uid,
                ),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO users (
                    email_bidx, email_enc, name_enc, password_hash,
                    plan, is_verified, otp_hash, otp_expires_at,
                    otp_attempts, otp_purpose, created_at,
                    consent_version, consent_accepted_at
                )
                VALUES (?, ?, ?, ?, 'free', 0, ?, ?, 0, 'signup', ?, ?, ?)
                """,
                (
                    bidx,
                    b"",
                    b"",
                    pw_hash,
                    otp_h,
                    otp_exp_iso,
                    now_iso,
                    consent_version,
                    consent_accepted_at,
                ),
            )
            uid = int(cur.lastrowid)
            conn.execute(
                "UPDATE users SET email_enc = ?, name_enc = ? WHERE id = ?",
                (
                    encrypt_field(clean_email, f"user_email:{uid}"),
                    encrypt_field(clean_name, f"user_name:{uid}"),
                    uid,
                ),
            )
        conn.commit()
        row = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
    return _row_to_user_dict(row)


def verify_user_otp(*, email: str, otp_code: str) -> Dict[str, Any]:
    """Verify 6-digit signup OTP against purpose-bound HMAC hash, expiry, and 5-attempt lockout."""
    init_db()
    clean_email = email.strip().lower()
    clean_otp = otp_code.strip()
    bidx = blind_index(clean_email)

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            """
            SELECT id, email_enc, name_enc, otp_hash, otp_expires_at,
                   otp_attempts, otp_purpose, is_verified, plan, created_at
            FROM users WHERE email_bidx = ?
            """,
            (bidx,),
        ).fetchone()
        if row is None:
            conn.rollback()
            raise ValueError("Invalid or expired verification code.")

        if int(row["is_verified"]) == 1:
            conn.rollback()
            raise ValueError("Account is already verified. Please sign in.")

        if (row["otp_purpose"] or "") != "signup" or not row["otp_hash"]:
            conn.rollback()
            raise ValueError("No active verification code. Please request a new code.")

        attempts = int(row["otp_attempts"] or 0)
        if attempts >= _MAX_OTP_ATTEMPTS:
            conn.execute(
                "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                (row["id"],),
            )
            conn.commit()
            raise ValueError("Too many failed attempts. Please request a new verification code.")

        if _otp_is_expired(row["otp_expires_at"]):
            conn.execute(
                "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                (row["id"],),
            )
            conn.commit()
            raise ValueError("Verification code expired. Please request a new code.")

        if not verify_otp_hash(row["otp_hash"], clean_otp, clean_email, purpose="signup"):
            next_attempts = attempts + 1
            if next_attempts >= _MAX_OTP_ATTEMPTS:
                conn.execute(
                    "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                    (row["id"],),
                )
                conn.commit()
                raise ValueError("Too many failed attempts. Please request a new verification code.")
            conn.execute(
                "UPDATE users SET otp_attempts = ? WHERE id = ?",
                (next_attempts, row["id"]),
            )
            conn.commit()
            raise ValueError("Invalid verification code. Please check your email and try again.")

        conn.execute(
            "UPDATE users SET is_verified = 1, otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
            (row["id"],),
        )
        conn.commit()
        updated = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (row["id"],),
        ).fetchone()
    return _row_to_user_dict(updated)


def authenticate_user(*, email: str, password: str) -> Dict[str, Any]:
    """Authenticate an email + password login against Argon2id hash."""
    init_db()
    clean_email = email.strip().lower()
    bidx = blind_index(clean_email)
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT id, email_enc, name_enc, password_hash, is_verified, plan, created_at FROM users WHERE email_bidx = ?",
            (bidx,),
        ).fetchone()

        if row is not None and row["password_hash"] in (
            GOOGLE_ONLY_PASSWORD_SENTINEL,
            OAUTH_ONLY_PASSWORD_SENTINEL,
        ):
            raise ValueError(
                "This account uses social Sign-In. Continue with your linked provider, or use Forgot Password to set a password."
            )

        if row is None:
            # Constant-time defense against account enumeration timing attacks
            verify_password(DUMMY_HASH, password)
            raise PermissionError("Invalid email or password.")
        if not verify_password(row["password_hash"], password):
            raise PermissionError("Invalid email or password.")

        if int(row["is_verified"]) != 1:
            raise ValueError("Please verify your email address with the 6-digit OTP code first.")

        if password_needs_rehash(row["password_hash"]):
            conn.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (hash_password(password), row["id"]),
            )
            conn.commit()

    return _row_to_user_dict(row)


def set_password_reset_otp(*, email: str, otp_code: str) -> Dict[str, Any]:
    """Store a hashed 6-digit password reset OTP with 10-minute expiry for a verified user."""
    init_db()
    clean_email = email.strip().lower()
    bidx = blind_index(clean_email)
    otp_h = hash_otp(otp_code, clean_email, purpose="reset")
    otp_exp_iso = (datetime.now(timezone.utc) + timedelta(minutes=_OTP_TTL_MINUTES)).isoformat()

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE email_bidx = ?",
            (bidx,),
        ).fetchone()
        if row is None:
            conn.rollback()
            raise ValueError("No account found for this email.")
        if int(row["is_verified"]) != 1:
            conn.rollback()
            raise ValueError("Please complete account verification first via Sign Up.")

        conn.execute(
            "UPDATE users SET otp_hash = ?, otp_expires_at = ?, otp_attempts = 0, otp_purpose = 'reset' WHERE id = ?",
            (otp_h, otp_exp_iso, row["id"]),
        )
        conn.commit()

    return _row_to_user_dict(row)


def reset_user_password(*, email: str, otp_code: str, new_password: str) -> Dict[str, Any]:
    """Reset a user's one-way Argon2id password_hash after verifying their purpose-bound reset OTP."""
    init_db()
    clean_email = email.strip().lower()
    clean_otp = otp_code.strip()
    bidx = blind_index(clean_email)

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            """
            SELECT id, email_enc, name_enc, otp_hash, otp_expires_at,
                   otp_attempts, otp_purpose, is_verified, plan, created_at
            FROM users WHERE email_bidx = ?
            """,
            (bidx,),
        ).fetchone()
        if row is None:
            conn.rollback()
            raise ValueError("Invalid or expired verification code.")

        if int(row["is_verified"]) != 1 or (row["otp_purpose"] or "") != "reset" or not row["otp_hash"]:
            conn.rollback()
            raise ValueError("Invalid or expired verification code.")

        attempts = int(row["otp_attempts"] or 0)
        if attempts >= _MAX_OTP_ATTEMPTS:
            conn.execute(
                "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                (row["id"],),
            )
            conn.commit()
            raise ValueError("Too many failed attempts. Please request a new verification code.")

        if _otp_is_expired(row["otp_expires_at"]):
            conn.execute(
                "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                (row["id"],),
            )
            conn.commit()
            raise ValueError("Verification code expired. Please request a new code.")

        if not verify_otp_hash(row["otp_hash"], clean_otp, clean_email, purpose="reset"):
            next_attempts = attempts + 1
            if next_attempts >= _MAX_OTP_ATTEMPTS:
                conn.execute(
                    "UPDATE users SET otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0 WHERE id = ?",
                    (row["id"],),
                )
                conn.commit()
                raise ValueError("Too many failed attempts. Please request a new verification code.")
            conn.execute(
                "UPDATE users SET otp_attempts = ? WHERE id = ?",
                (next_attempts, row["id"]),
            )
            conn.commit()
            raise ValueError("Invalid verification code.")

        conn.execute(
            """
            UPDATE users
            SET password_hash = ?,
                auth_provider = CASE WHEN google_sub_bidx IS NOT NULL THEN 'both' ELSE 'local' END,
                otp_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0
            WHERE id = ?
            """,
            (hash_password(new_password), row["id"]),
        )
        conn.commit()
        updated = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (row["id"],),
        ).fetchone()
    return _row_to_user_dict(updated)


def get_or_create_google_user(*, google_sub: str, email: str, name: str = "") -> Dict[str, Any]:
    """
    Safe Google OAuth account lookup & linking (prevents pre-account takeover):
    1. Match by google_sub_bidx -> sign in existing account immediately.
    2. Match by email_bidx:
       - If verified (is_verified == 1): attach google_sub_bidx, auth_provider='both', preserve plan & history.
       - If unverified (is_verified == 0): attach google_sub_bidx, mark verified, replace squatted password with
         unusable sentinel, clear pending OTPs/reset tokens, set auth_provider='google'.
    3. Otherwise create new free verified Google-only user with unusable password sentinel.
    """
    init_db()
    clean_sub = str(google_sub or "").strip()
    clean_email = str(email or "").strip().lower()
    if not clean_sub or not clean_email or "@" not in clean_email:
        raise ValueError("Invalid Google account profile.")

    clean_name = str(name or "").strip() or clean_email.split("@")[0]
    sub_bidx = blind_index(f"google:{clean_sub}")
    email_bidx_val = blind_index(clean_email)
    now_iso = datetime.now(timezone.utc).isoformat()

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")

        # 1. Existing Google-linked account by stable Google `sub`
        by_sub = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE google_sub_bidx = ?",
            (sub_bidx,),
        ).fetchone()
        if by_sub is not None:
            conn.commit()
            return _row_to_user_dict(by_sub)

        # 2. Match by email blind index
        by_email = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at, google_sub_bidx FROM users WHERE email_bidx = ?",
            (email_bidx_val,),
        ).fetchone()
        if by_email is not None:
            uid = int(by_email["id"])
            if int(by_email["is_verified"]) == 1:
                conn.execute(
                    """
                    UPDATE users
                    SET google_sub_bidx = ?, auth_provider = 'both'
                    WHERE id = ?
                    """,
                    (sub_bidx, uid),
                )
            else:
                # Defeat pre-account takeover: wipe squatted password and pending OTPs
                conn.execute(
                    """
                    UPDATE users
                    SET google_sub_bidx = ?,
                        email_enc = ?,
                        name_enc = ?,
                        password_hash = ?,
                        is_verified = 1,
                        auth_provider = 'google',
                        otp_hash = NULL,
                        otp_expires_at = NULL,
                        otp_purpose = NULL,
                        otp_attempts = 0
                    WHERE id = ?
                    """,
                    (
                        sub_bidx,
                        encrypt_field(clean_email, f"user_email:{uid}"),
                        encrypt_field(clean_name, f"user_name:{uid}"),
                        GOOGLE_ONLY_PASSWORD_SENTINEL,
                        uid,
                    ),
                )
            conn.commit()
            updated = conn.execute(
                "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
                (uid,),
            ).fetchone()
            return _row_to_user_dict(updated)

        # 3. Create brand-new verified Google-only user
        cur = conn.execute(
            """
            INSERT INTO users (
                email_bidx, email_enc, name_enc, password_hash,
                plan, is_verified, google_sub_bidx, auth_provider,
                otp_hash, otp_expires_at, otp_attempts, otp_purpose, created_at
            )
            VALUES (?, ?, ?, ?, 'free', 1, ?, 'google', NULL, NULL, 0, NULL, ?)
            """,
            (email_bidx_val, b"", b"", GOOGLE_ONLY_PASSWORD_SENTINEL, sub_bidx, now_iso),
        )
        uid = int(cur.lastrowid)
        conn.execute(
            "UPDATE users SET email_enc = ?, name_enc = ? WHERE id = ?",
            (
                encrypt_field(clean_email, f"user_email:{uid}"),
                encrypt_field(clean_name, f"user_name:{uid}"),
                uid,
            ),
        )
        conn.commit()
        created = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
    return _row_to_user_dict(created)


def get_resolved_incident_ids() -> Dict[str, str]:
    """Return mapping of resolved incident_id -> resolved_at ISO timestamp."""
    init_db()
    with _get_connection() as conn:
        rows = conn.execute(
            "SELECT incident_id, resolved_at FROM admin_resolved_incidents"
        ).fetchall()
    return {str(r["incident_id"]): str(r["resolved_at"]) for r in rows}


def mark_incidents_resolved(incident_ids: List[str]) -> int:
    """Mark one or more incident IDs as resolved in SQLite without touching monitor logs."""
    init_db()
    cleaned = [str(i).strip().upper() for i in incident_ids if str(i).strip()]
    if not cleaned:
        return 0
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.executemany(
            """
            INSERT OR REPLACE INTO admin_resolved_incidents (incident_id, resolved_at)
            VALUES (?, ?)
            """,
            [(inc_id, now_iso) for inc_id in cleaned],
        )
        conn.commit()
    return len(set(cleaned))


def unmark_incident_resolved(incident_id: str) -> bool:
    """Remove an incident_id from admin_resolved_incidents (restore alert in monitor banner)."""
    init_db()
    clean_id = str(incident_id or "").strip().upper()
    if not clean_id:
        return False
    with _get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM admin_resolved_incidents WHERE UPPER(incident_id) = ?",
            (clean_id,),
        )
        conn.commit()
        return cur.rowcount > 0


def admin_update_user(
    *,
    email: str,
    plan: Optional[str] = None,
    is_verified: Optional[int] = None,
    new_password: Optional[str] = None,
) -> Dict[str, Any]:
    """Admin helper to update plan, verification status, or one-way Argon2id password_hash."""
    init_db()
    clean_email = email.strip().lower()
    bidx = blind_index(clean_email)
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT id, email_enc, name_enc, password_hash, is_verified, plan, created_at FROM users WHERE email_bidx = ?",
            (bidx,),
        ).fetchone()
        if row is None:
            raise ValueError("User not found.")

        next_plan = row["plan"]
        if plan is not None:
            clean_plan = plan.strip().lower()
            if clean_plan not in ("free", "pro"):
                raise ValueError("plan must be 'free' or 'pro'.")
            next_plan = clean_plan

        next_verified = int(row["is_verified"])
        if is_verified is not None:
            next_verified = 1 if int(is_verified) else 0

        next_pw_hash = row["password_hash"]
        if new_password is not None and new_password.strip():
            next_pw_hash = hash_password(new_password.strip())

        conn.execute(
            "UPDATE users SET plan = ?, is_verified = ?, password_hash = ? WHERE id = ?",
            (next_plan, next_verified, next_pw_hash, row["id"]),
        )
        conn.commit()
        updated = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (row["id"],),
        ).fetchone()
    return _row_to_user_dict(updated)


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    """Fetch decrypted user profile by integer user_id."""
    init_db()
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (int(user_id),),
        ).fetchone()
    if row is None:
        return None
    return _row_to_user_dict(row)


def get_user_public_profile(email: str) -> Optional[Dict[str, Any]]:
    """Return non-sensitive user profile (id, name, email, is_verified, plan) by email blind index."""
    init_db()
    clean_email = (email or "").strip().lower()
    if not clean_email:
        return None
    bidx = blind_index(clean_email)
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE email_bidx = ?",
            (bidx,),
        ).fetchone()
    if row is None:
        return None
    return _row_to_user_dict(row)


def list_all_users() -> List[Dict[str, Any]]:
    """Return safe user metadata for admin inspection (never passwords or OTPs)."""
    init_db()
    with _get_connection() as conn:
        rows = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users ORDER BY id DESC"
        ).fetchall()
    return [_row_to_user_dict(r) for r in rows]


def log_security_event(
    *,
    event_type: str,
    severity: str = "warn",
    actor_user_id: Optional[int] = None,
    client_ip: Optional[str] = None,
    path: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    """Append a sanitized security event (DPDP Rules 2025 Rule 6). Never log secrets/PII."""
    try:
        init_db()
        now_iso = datetime.now(timezone.utc).isoformat()
        with _get_connection() as conn:
            conn.execute(
                """
                INSERT INTO security_events (
                    event_type, severity, actor_user_id, client_ip, path, detail, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(event_type or "security_event")[:80],
                    str(severity or "warn")[:24],
                    int(actor_user_id) if actor_user_id is not None else None,
                    str(client_ip or "")[:64] or None,
                    str(path or "")[:180] or None,
                    str(detail or "")[:300] or None,
                    now_iso,
                ),
            )
            conn.commit()
    except Exception:
        pass


def delete_user_account_cascade(user_id: int) -> Dict[str, int]:
    """
    DPDP Rules 2025 Rule 8 self-service erasure: cascade-delete a user and all
    owned rows across history, campaigns, watchlists, disputes, OAuth links, and jobs.
    """
    uid = int(user_id)
    if uid <= 0:
        raise ValueError("Invalid user id")
    init_db()
    counts: Dict[str, int] = {}
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        cur = conn.execute(
            "DELETE FROM campaign_items WHERE campaign_id IN (SELECT id FROM campaigns WHERE user_id = ?)",
            (uid,),
        )
        counts["campaign_items"] = cur.rowcount
        for tbl, delete_sql in (
            ("campaigns", "DELETE FROM campaigns WHERE user_id = ?"),
            ("user_history", "DELETE FROM user_history WHERE user_id = ?"),
            ("creator_watchlists", "DELETE FROM creator_watchlists WHERE user_id = ?"),
            ("audit_feedback", "DELETE FROM audit_feedback WHERE user_id = ?"),
            ("oauth_accounts", "DELETE FROM oauth_accounts WHERE user_id = ?"),
        ):
            cur = conn.execute(delete_sql, (uid,))
            counts[tbl] = cur.rowcount
        cur = conn.execute("DELETE FROM users WHERE id = ?", (uid,))
        counts["users"] = cur.rowcount
        conn.commit()
    return counts


def _current_month_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def record_ai_cost_ledger(
    *,
    audit_id: Optional[str] = None,
    user_id: Optional[int] = None,
    tier: str = "free",
    mode: str = "standard",
    model_used: str = "gemini-3.5-flash-lite",
    search_provider: str = "google_search",
    cache_hit: bool = False,
    input_tokens: int = 0,
    cached_tokens: int = 0,
    output_tokens: int = 0,
    audio_seconds: float = 0.0,
    estimated_cost_usd: float = 0.0,
    estimated_cost_inr: float = 0.0,
) -> None:
    """Append an anonymized unit-economics record (zero transcripts, URLs, emails, or prompts)."""
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO ai_cost_ledger (
                audit_id, user_id, tier, mode, model_used, search_provider,
                cache_hit, input_tokens, cached_tokens, output_tokens,
                audio_seconds, estimated_cost_usd, estimated_cost_inr, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(audit_id or "")[:128] or None,
                int(user_id) if user_id is not None else None,
                str(tier or "free")[:32],
                str(mode or "standard")[:32],
                str(model_used or "unknown")[:128],
                str(search_provider or "google_search")[:32],
                1 if cache_hit else 0,
                int(input_tokens),
                int(cached_tokens),
                int(output_tokens),
                float(audio_seconds),
                float(estimated_cost_usd),
                float(estimated_cost_inr),
                now_iso,
            ),
        )
        conn.commit()


def consume_deep_forensic_credit(user_id: int, limit: int = 25, month_key: Optional[str] = None) -> bool:
    """Atomically increment monthly Deep Forensic usage and return False once exhausted."""
    init_db()
    mk = month_key or _current_month_key()
    scope = f"deep_user:{int(user_id)}"
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT count FROM monthly_usage_counters WHERE month_key = ? AND scope_key = ?",
            (mk, scope),
        ).fetchone()
        cur = int(row["count"]) if row is not None else 0
        if cur >= int(limit):
            conn.rollback()
            return False
        if row is None:
            conn.execute(
                "INSERT INTO monthly_usage_counters (month_key, scope_key, count, updated_at) VALUES (?, ?, 1, ?)",
                (mk, scope, now_iso),
            )
        else:
            conn.execute(
                "UPDATE monthly_usage_counters SET count = count + 1, updated_at = ? WHERE month_key = ? AND scope_key = ?",
                (now_iso, mk, scope),
            )
        conn.commit()
        return True


def get_monthly_grounding_count(month_key: Optional[str] = None) -> int:
    init_db()
    mk = month_key or _current_month_key()
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT count FROM monthly_usage_counters WHERE month_key = ? AND scope_key = 'google_grounding'",
            (mk,),
        ).fetchone()
    return int(row["count"]) if row is not None else 0


def increment_monthly_grounding_count(amount: int = 1, month_key: Optional[str] = None) -> int:
    init_db()
    mk = month_key or _current_month_key()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT count FROM monthly_usage_counters WHERE month_key = ? AND scope_key = 'google_grounding'",
            (mk,),
        ).fetchone()
        if row is None:
            new_val = int(amount)
            conn.execute(
                "INSERT INTO monthly_usage_counters (month_key, scope_key, count, updated_at) VALUES (?, 'google_grounding', ?, ?)",
                (mk, new_val, now_iso),
            )
        else:
            new_val = int(row["count"]) + int(amount)
            conn.execute(
                "UPDATE monthly_usage_counters SET count = ?, updated_at = ? WHERE month_key = ? AND scope_key = 'google_grounding'",
                (new_val, now_iso, mk),
            )
        conn.commit()
        return new_val


def get_unit_economics_summary(days: int = 30) -> Dict[str, Any]:
    """Return 30-day anonymized unit-economics metrics for /api/admin/unit-economics."""
    init_db()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=max(1, int(days)))).isoformat()
    mk = _current_month_key()
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_audits,
                SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) AS cache_hits,
                COALESCE(SUM(estimated_cost_usd), 0.0) AS total_usd,
                COALESCE(SUM(estimated_cost_inr), 0.0) AS total_inr,
                SUM(CASE WHEN mode = 'deep' THEN 1 ELSE 0 END) AS deep_audits
            FROM ai_cost_ledger
            WHERE created_at >= ?
            """,
            (cutoff,),
        ).fetchone()
        g_row = conn.execute(
            "SELECT count FROM monthly_usage_counters WHERE month_key = ? AND scope_key = 'google_grounding'",
            (mk,),
        ).fetchone()
    total = int(row["total_audits"] or 0) if row else 0
    hits = int(row["cache_hits"] or 0) if row else 0
    total_usd = float(row["total_usd"] or 0.0) if row else 0.0
    total_inr = float(row["total_inr"] or 0.0) if row else 0.0
    deep_audits = int(row["deep_audits"] or 0) if row else 0
    g_count = int(g_row["count"] or 0) if g_row else 0
    grounding_limit = int(os.getenv("GOOGLE_GROUNDING_FREE_MONTHLY_LIMIT") or "5000")
    return {
        "window_days": int(days),
        "total_audits": total,
        "cache_hits": hits,
        "cache_hit_rate_pct": round((hits / total) * 100.0, 2) if total > 0 else 0.0,
        "total_cost_usd": round(total_usd, 6),
        "total_cost_inr": round(total_inr, 4),
        "blended_cost_per_audit_usd": round(total_usd / total, 6) if total > 0 else 0.0,
        "blended_cost_per_audit_inr": round(total_inr / total, 4) if total > 0 else 0.0,
        "deep_forensic_audits": deep_audits,
        "monthly_google_grounding_count": g_count,
        "google_grounding_free_limit": grounding_limit,
        "tavily_cutoff_active": g_count >= grounding_limit,
    }


def record_webhook_event_if_new(*, provider: str, event_id: str, event_type: str) -> bool:
    """Atomically record webhook event_id. Returns True if new, False if duplicate replay."""
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        try:
            conn.execute(
                "INSERT INTO webhook_events (provider, event_id, event_type, processed_at) VALUES (?, ?, ?, ?)",
                (str(provider)[:32], str(event_id)[:192], str(event_type)[:96], now_iso),
            )
            conn.commit()
            return True
        except (sqlite3.IntegrityError, PG_INTEGRITY_ERROR):
            return False


def upsert_subscription_and_user_plan(
    *,
    user_id: int,
    provider: str,
    external_subscription_id: str,
    plan_code: str,
    status: str,
    current_period_end: Optional[str] = None,
) -> None:
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO subscriptions (
                user_id, provider, external_subscription_id, plan_code, status,
                current_period_end, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(external_subscription_id) DO UPDATE SET
                status = excluded.status,
                current_period_end = COALESCE(excluded.current_period_end, subscriptions.current_period_end),
                updated_at = excluded.updated_at
            """,
            (
                int(user_id),
                str(provider)[:32],
                str(external_subscription_id)[:128],
                str(plan_code)[:64],
                str(status)[:32],
                current_period_end,
                now_iso,
                now_iso,
            ),
        )
        next_plan = "pro" if status == "active" else "free"
        conn.execute(
            "UPDATE users SET plan = ? WHERE id = ?",
            (next_plan, int(user_id)),
        )
        conn.commit()


def _row_to_creator_dict(row: sqlite3.Row, rank: int) -> Dict[str, Any]:
    raw_url = row["profile_url"] if "profile_url" in row.keys() else ""
    profile_url = (raw_url or "").strip() or build_profile_url(row["platform"], row["handle"])
    return {
        "id": row["id"],
        "rank": rank,
        "platform": row["platform"],
        "name": row["name"],
        "handle": row["handle"],
        "category": row["category"],
        "followers_count": int(row["followers_count"]),
        "followers_label": row["followers_label"],
        "credibility_score": int(row["credibility_score"]),
        "promo_filter_score": int(row["promo_filter_score"]),
        "hype_filter_score": int(row["hype_filter_score"]),
        "accuracy_filter_score": int(row["accuracy_filter_score"]),
        "rating_summary": row["rating_summary"],
        "profile_url": profile_url,
        "last_refreshed_at": row["last_refreshed_at"],
    }


def list_creators(
    *,
    platform: str = "all",
    search: str = "",
    limit: int = 500,
    sort_by: str = "credibility",
) -> List[Dict[str, Any]]:
    """
    Return creators from creators_index filtered by platform and optional search.
    Always computes a permanent global verityRank (1..N up to 500) across the
    complete dataset strictly by credibility_score DESC, followers_count DESC, id ASC
    BEFORE any platform filter, search query, or secondary sort toggle is applied.
    """
    init_db()
    norm_platform = _normalize_creator_platform(platform)
    if norm_platform and norm_platform != "all" and norm_platform not in VALID_CREATOR_PLATFORMS:
        raise ValueError("Invalid platform. Must be all, youtube, instagram, reddit, or twitter.")

    bounded_limit = max(1, min(500, int(limit or 500)))
    clean_search = (search or "").strip().lower()

    with _get_connection() as conn:
        all_rows = conn.execute(
            "SELECT * FROM creators_index "
            "ORDER BY credibility_score DESC, followers_count DESC, id ASC"
        ).fetchall()

    # Assign permanent global Verity Rank (1..N) across ALL creators before filtering
    master_ranked: List[Dict[str, Any]] = []
    for global_rank, row in enumerate(all_rows, start=1):
        item = _row_to_creator_dict(row, global_rank)
        item["verityRank"] = global_rank
        item["verity_rank"] = global_rank
        item["rank"] = global_rank
        master_ranked.append(item)

    filtered = master_ranked
    if norm_platform and norm_platform != "all":
        filtered = [item for item in filtered if item["platform"] == norm_platform]

    if clean_search:
        filtered = [
            item
            for item in filtered
            if clean_search in str(item.get("name") or "").lower()
            or clean_search in str(item.get("handle") or "").lower()
            or clean_search in str(item.get("category") or "").lower()
        ]

    if (sort_by or "").strip().lower() == "followers":
        filtered = sorted(
            filtered,
            key=lambda item: (-item["followers_count"], -item["credibility_score"], item["id"]),
        )
    else:
        filtered = sorted(
            filtered,
            key=lambda item: (-item["credibility_score"], -item["followers_count"], item["id"]),
        )

    return filtered[:bounded_limit]


def upsert_creator(
    *,
    platform: str,
    name: str,
    handle: str,
    category: str = "Consumer Tech",
    followers_count: int = 0,
    followers_label: Optional[str] = None,
    credibility_score: Optional[int] = None,
    promo_filter_score: Optional[int] = None,
    hype_filter_score: Optional[int] = None,
    accuracy_filter_score: Optional[int] = None,
    rating_summary: str = "",
    profile_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Insert or update a creator in creators_index by unique (platform, handle)."""
    init_db()
    norm_platform = _normalize_creator_platform(platform)
    if norm_platform not in VALID_CREATOR_PLATFORMS:
        raise ValueError("Platform must be youtube, instagram, reddit, or twitter.")

    clean_name = (name or "").strip()
    clean_handle = (handle or "").strip()
    if not clean_name or not clean_handle:
        raise ValueError("Both name and handle are required.")

    count = max(0, int(followers_count))
    label = (followers_label or "").strip() or format_followers_label(count)
    clean_category = (category or "").strip() or "Consumer Tech"

    base_cred = max(0, min(100, int(credibility_score if credibility_score is not None else 85)))
    promo = max(0, min(100, int(promo_filter_score if promo_filter_score is not None else base_cred)))
    hype = max(0, min(100, int(hype_filter_score if hype_filter_score is not None else base_cred)))
    acc = max(0, min(100, int(accuracy_filter_score if accuracy_filter_score is not None else base_cred)))
    final_cred = (
        base_cred
        if credibility_score is not None
        and promo_filter_score is None
        and hype_filter_score is None
        and accuracy_filter_score is None
        else _compute_weighted_credibility(promo, hype, acc)
    )
    summary = (rating_summary or "").strip() or "Evaluated against Verity promo, hype, and accuracy filters."
    clean_profile_url = (profile_url or "").strip() or build_profile_url(norm_platform, clean_handle)
    now_iso = datetime.now(timezone.utc).isoformat()

    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO creators_index (
                platform, name, handle, category, followers_count, followers_label,
                credibility_score, promo_filter_score, hype_filter_score,
                accuracy_filter_score, rating_summary, profile_url, last_refreshed_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(platform, handle) DO UPDATE SET
                name = excluded.name,
                category = excluded.category,
                followers_count = excluded.followers_count,
                followers_label = excluded.followers_label,
                credibility_score = excluded.credibility_score,
                promo_filter_score = excluded.promo_filter_score,
                hype_filter_score = excluded.hype_filter_score,
                accuracy_filter_score = excluded.accuracy_filter_score,
                rating_summary = excluded.rating_summary,
                profile_url = excluded.profile_url,
                last_refreshed_at = excluded.last_refreshed_at
            """,
            (
                norm_platform,
                clean_name,
                clean_handle,
                clean_category,
                count,
                label,
                final_cred,
                promo,
                hype,
                acc,
                summary,
                clean_profile_url,
                now_iso,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM creators_index WHERE platform = ? AND handle = ?",
            (norm_platform, clean_handle),
        ).fetchone()
    return _row_to_creator_dict(row, 1)


def delete_creator_by_id(creator_id: int) -> bool:
    """Delete a creator row by primary key id. Returns True if a row was deleted."""
    init_db()
    with _get_connection() as conn:
        cur = conn.execute("DELETE FROM creators_index WHERE id = ?", (int(creator_id),))
        conn.commit()
        return cur.rowcount > 0


def delete_creator_by_handle(platform: str, handle: str) -> bool:
    """Delete a creator row by (platform, handle). Returns True if a row was deleted."""
    init_db()
    norm_platform = _normalize_creator_platform(platform)
    clean_handle = (handle or "").strip()
    if norm_platform not in VALID_CREATOR_PLATFORMS or not clean_handle:
        return False
    with _get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM creators_index WHERE platform = ? AND LOWER(handle) = LOWER(?)",
            (norm_platform, clean_handle),
        )
        conn.commit()
        return cur.rowcount > 0


def refresh_creators_scores(platform: str = "all") -> int:
    """
    Recalculate and refresh credibility_score, filter scores, and last_refreshed_at
    for stored creators in creators_index using Verity's weighted filter rubric.
    Returns the number of refreshed creators.
    """
    init_db()
    norm_platform = _normalize_creator_platform(platform) or "all"
    if norm_platform != "all" and norm_platform not in VALID_CREATOR_PLATFORMS:
        raise ValueError("Platform must be all, youtube, instagram, reddit, or twitter.")

    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        if norm_platform == "all":
            rows = conn.execute("SELECT * FROM creators_index").fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM creators_index WHERE platform = ?",
                (norm_platform,),
            ).fetchall()

        refreshed = 0
        for r in rows:
            promo = max(0, min(100, int(r["promo_filter_score"])))
            hype = max(0, min(100, int(r["hype_filter_score"])))
            acc = max(0, min(100, int(r["accuracy_filter_score"])))
            cred = _compute_weighted_credibility(promo, hype, acc)
            conn.execute(
                """
                UPDATE creators_index
                SET credibility_score = ?, promo_filter_score = ?, hype_filter_score = ?,
                    accuracy_filter_score = ?, last_refreshed_at = ?
                WHERE id = ?
                """,
                (cred, promo, hype, acc, now_iso, r["id"]),
            )
            refreshed += 1
        conn.commit()
    return refreshed


def _normalize_creator_platform_for_lookup(platform: str) -> str:
    raw = (platform or "").strip().lower()
    if "youtube" in raw or raw == "yt":
        return "youtube"
    if "instagram" in raw or raw == "ig":
        return "instagram"
    if "reddit" in raw:
        return "reddit"
    if "twitter" in raw or raw == "x" or raw.startswith("x ") or raw.startswith("x("):
        return "twitter"
    return raw


def _normalize_creator_token(raw: str) -> str:
    """Strip @, u/, r/, spaces, and punctuation for creator matching."""
    cleaned = (raw or "").strip().lower()
    if "•" in cleaned:
        # Handle Reddit combined handles like "u/author • r/subreddit"
        parts = [p.strip() for p in cleaned.split("•") if p.strip()]
        # Prefer subreddit token if present, else author
        sub_part = next((p for p in parts if p.startswith("r/")), None)
        cleaned = sub_part or parts[0]
    cleaned = re.sub(r"^(?:@|u/|r/)", "", cleaned)
    return re.sub(r"[^a-z0-9]", "", cleaned)


def _extract_url_token(profile_url: str) -> str:
    """Extract normalized handle/slug from a social profile URL."""
    raw = (profile_url or "").strip().lower()
    if not raw:
        return ""
    raw = raw.split("?", 1)[0].split("#", 1)[0].rstrip("/")
    seg = raw.rsplit("/", 1)[-1]
    return _normalize_creator_token(seg)


_CREATOR_ALIASES: Dict[str, Tuple[str, ...]] = {
    "arunmaini": ("mrwhosetheboss",),
    "mrwhosetheboss": ("arunmaini",),
    "mkbhd": ("marquesbrownlee",),
    "marquesbrownlee": ("mkbhd",),
    "linustechtips": ("linussebastian",),
    "linussebastian": ("linustechtips",),
    "technicalguruji": ("gauravchaudhary",),
    "gauravchaudhary": ("technicalguruji",),
    "techburner": ("shloksrivastava",),
    "shloksrivastava": ("techburner",),
    "dave2d": ("davelee",),
    "davelee": ("dave2d",),
}


def evaluate_creator_credibility(
    *,
    creator: str,
    platform: str,
    video_reliability_score: int,
    promo_percentage: int,
    disclosure_status: str,
) -> Dict[str, Any]:
    """
    Evaluate creator credibility against Verity's Top 500 creators_index for the platform.
    Returns rank & breakdown if matched in Top 500, or a deterministic score + warning otherwise.
    """
    init_db()
    norm_platform = _normalize_creator_platform_for_lookup(platform)
    query_platform = norm_platform if norm_platform in VALID_CREATOR_PLATFORMS else "all"

    with _get_connection() as conn:
        if query_platform == "all":
            rows = conn.execute(
                "SELECT * FROM creators_index ORDER BY followers_count DESC, credibility_score DESC, id ASC LIMIT 500"
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM creators_index WHERE platform = ? ORDER BY followers_count DESC, credibility_score DESC, id ASC LIMIT 500",
                (query_platform,),
            ).fetchall()

    platform_top_avg = (
        round(sum(int(r["credibility_score"]) for r in rows) / len(rows))
        if rows
        else 86
    )

    video_score = max(0, min(100, int(video_reliability_score)))
    promo_pct = max(0, min(100, int(promo_percentage)))
    disclosure_lower = (disclosure_status or "").strip().lower()

    # Check Top 500 match on normalized handle or name
    candidate_tokens: List[str] = []
    raw_creator = (creator or "").strip()
    if "•" in raw_creator:
        for seg in raw_creator.split("•"):
            tok = _normalize_creator_token(seg)
            if tok:
                candidate_tokens.append(tok)
    main_tok = _normalize_creator_token(raw_creator)
    if main_tok and main_tok not in candidate_tokens:
        candidate_tokens.insert(0, main_tok)

    # Expand candidate tokens with known creator aliases (e.g. Arun Maini <-> Mrwhosetheboss)
    expanded_tokens: List[str] = list(candidate_tokens)
    for tok in candidate_tokens:
        for alias in _CREATOR_ALIASES.get(tok, ()):
            if alias not in expanded_tokens:
                expanded_tokens.append(alias)
    candidate_tokens = expanded_tokens

    matched_row = None
    matched_rank = None
    for idx, r in enumerate(rows, start=1):
        row_handle_tok = _normalize_creator_token(r["handle"])
        row_name_tok = _normalize_creator_token(r["name"])
        row_url_tok = _extract_url_token(r["profile_url"] if "profile_url" in r.keys() else "")
        for tok in candidate_tokens:
            if not tok:
                continue
            if tok == row_handle_tok or tok == row_name_tok or (row_url_tok and tok == row_url_tok):
                matched_row = r
                matched_rank = idx
                break
            if len(tok) >= 4 and (
                (row_handle_tok and (tok in row_handle_tok or row_handle_tok in tok))
                or (row_name_tok and (tok in row_name_tok or row_name_tok in tok))
                or (row_url_tok and (tok in row_url_tok or row_url_tok in tok))
            ):
                matched_row = r
                matched_rank = idx
                break
        if matched_row is not None:
            break

    if matched_row is not None and matched_rank is not None:
        base_score = int(matched_row["credibility_score"])
        # Subtle ±2 nudge relative to this video audit while staying realistic
        diff = video_score - base_score
        nudge = 0
        if diff >= 10:
            nudge = 1
        elif diff <= -15:
            nudge = -2
        elif diff <= -6:
            nudge = -1
        cred_score = max(0, min(100, base_score + nudge))
        return {
            "in_top_500": True,
            "platform": matched_row["platform"],
            "creator": raw_creator or matched_row["name"],
            "matched_name": matched_row["name"],
            "matched_handle": matched_row["handle"],
            "rank": matched_rank,
            "rank_label": f"#{matched_rank}",
            "credibility_score": cred_score,
            "video_reliability_score": video_score,
            "delta_from_video": cred_score - video_score,
            "followers_label": matched_row["followers_label"],
            "category": matched_row["category"],
            "platform_top_avg": platform_top_avg,
            "filter_breakdown": {
                "promo_filter_score": int(matched_row["promo_filter_score"]),
                "hype_filter_score": int(matched_row["hype_filter_score"]),
                "accuracy_filter_score": int(matched_row["accuracy_filter_score"]),
            },
            "verdict_title": "Verified Credible Creator",
            "verdict_copy": "Ranked in the Verity Top 500. This creator maintains a strong, low-hype track record on our index.",
        }

    # Unlisted creator: neutral evidence-linked fallback (BNS Section 356 compliant — no subjective/defamatory labels)
    min_sample = int(os.getenv("MIN_CREATOR_AUDIT_SAMPLE") or "5")
    bns_disclaimer = (
        "Deterministic analysis of publicly audited posts published in good faith for consumer awareness "
        "(BNS Section 356 First & Ninth Exception due-care standard). Open right of reply available."
    )

    return {
        "in_top_500": False,
        "platform": query_platform if query_platform != "all" else "youtube",
        "creator": raw_creator or "Unknown Creator",
        "matched_name": raw_creator or "Unknown Creator",
        "matched_handle": raw_creator or "Unknown Creator",
        "rank": None,
        "rank_label": None,
        "status": "Insufficient Audited Sample",
        "min_sample_required": min_sample,
        "credibility_score": None,
        "video_reliability_score": video_score,
        "delta_from_video": None,
        "followers_label": None,
        "category": None,
        "platform_top_avg": platform_top_avg,
        "filter_breakdown": None,
        "bns_disclaimer": bns_disclaimer,
        "verdict_title": "Insufficient Audited Sample",
        "verdict_copy": (
            f"Fewer than {min_sample} publicly audited posts are available for this creator. "
            + bns_disclaimer
        ),
    }


MIN_CREATOR_AUDIT_SAMPLE = 5
BNS_SEC_356_DISCLAIMER = (
    "Metrics reflect deterministic analysis of publicly audited posts published in good faith "
    "for consumer awareness under the BNS Section 356 First & Ninth Exception due-care standard. "
    "Creators may submit factual corrections or a right of reply anytime."
)


def build_creator_evidence_profile(
    creator_handle: str,
    audited_records: List[Dict[str, Any]],
    *,
    min_sample: Optional[int] = None,
) -> Dict[str, Any]:
    """Build a strictly deterministic, evidence-linked creator profile from audited posts."""
    floor = int(min_sample if min_sample is not None else (os.getenv("MIN_CREATOR_AUDIT_SAMPLE") or MIN_CREATOR_AUDIT_SAMPLE))
    total = len(audited_records or [])
    if total < floor:
        return {
            "creator": creator_handle,
            "audited_posts": total,
            "min_sample_required": floor,
            "status": "Insufficient Audited Sample",
            "disclosed_ratio": None,
            "factual_accuracy_rate": None,
            "bns_disclaimer": BNS_SEC_356_DISCLAIMER,
        }
    disclosed = sum(1 for r in audited_records if bool(r.get("disclosed")))
    accurate = sum(1 for r in audited_records if float(r.get("accuracy_rate", 0.0)) >= 0.75)
    return {
        "creator": creator_handle,
        "audited_posts": total,
        "min_sample_required": floor,
        "status": "Evidence Profile Available",
        "disclosed_ratio": round(disclosed / total, 4),
        "undisclosed_ratio": round((total - disclosed) / total, 4),
        "factual_accuracy_rate": round(accurate / total, 4),
        "bns_disclaimer": BNS_SEC_356_DISCLAIMER,
    }


def export_verified_disputes_promptfoo() -> List[Dict[str, Any]]:
    """Export verified dispute records into deterministic Promptfoo golden test-case dicts."""
    init_db()
    with _get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, source_url, creator, target_type, issue_category, note, evidence_url, status
            FROM audit_feedback
            WHERE status = 'verified'
            ORDER BY id ASC
            """
        ).fetchall()
    cases: List[Dict[str, Any]] = []
    for r in rows:
        cases.append({
            "description": f"Verified dispute #{r['id']} ({r['issue_category']})",
            "vars": {
                "source_url": r["source_url"] or "",
                "creator": r["creator"] or "",
                "target_type": r["target_type"] or "overall",
                "evidence_url": r["evidence_url"] or "",
                "correction_note": r["note"] or "",
            },
            "assert": [
                {"type": "is-json"},
            ],
        })
    return cases


def get_cached_audit(
    canonical_url: str,
    max_age_seconds: int = 30 * 86400,
) -> Optional[Dict[str, Any]]:
    """Fetch a zlib-compressed public audit payload by SHA-256(canonical_url) if fresh."""
    clean_key = (canonical_url or "").strip()
    if not clean_key:
        return None
    init_db()
    u_hash = url_sha256(clean_key)
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT audit_blob, updated_at FROM shared_audits WHERE url_hash = ?",
            (u_hash,),
        ).fetchone()
    if not row:
        return None
    try:
        if max_age_seconds > 0 and row["updated_at"]:
            created_dt = datetime.fromisoformat(row["updated_at"])
            if created_dt.tzinfo is None:
                created_dt = created_dt.replace(tzinfo=timezone.utc)
            if (datetime.now(timezone.utc) - created_dt).total_seconds() > max_age_seconds:
                return None
        parsed = unpack_compressed_blob(row["audit_blob"])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def save_cached_audit(canonical_url: str, result: Dict[str, Any]) -> None:
    """Persist a deduplicated zlib-compressed public URL audit into shared_audits."""
    clean_key = (canonical_url or "").strip()
    if not clean_key or not isinstance(result, dict):
        return
    init_db()
    with _get_connection() as conn:
        _upsert_shared_audit_conn(conn, clean_key, result)
        conn.commit()


def list_recent_audits(limit: int = 6) -> List[Dict[str, Any]]:
    """Return lightweight metadata cards for recently cached public URL audits."""
    init_db()
    safe_limit = max(1, min(20, int(limit or 6)))
    with _get_connection() as conn:
        rows = conn.execute(
            """
            SELECT platform, creator, title, promotional_percentage,
                   reliability_score, verdict_label, audit_blob, updated_at
            FROM shared_audits
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()

    summaries: List[Dict[str, Any]] = []
    for row in rows:
        try:
            payload = unpack_compressed_blob(row["audit_blob"])
            if not isinstance(payload, dict):
                continue
            disc = payload.get("disclosure") or {}
            canon_url = str(payload.get("canonical_url") or payload.get("sourceUrl") or "").strip()
            if not canon_url:
                continue
            summaries.append(
                {
                    "canonical_url": canon_url,
                    "creator": row["creator"] or "Creator",
                    "title": row["title"] or "Untitled Post",
                    "platform": row["platform"] or "Social",
                    "sourceType": payload.get("sourceType") or "",
                    "promo_percentage": int(round(float(row["promotional_percentage"] or 0))),
                    "overall_reliability": int(row["reliability_score"] or 0),
                    "verdict_badge": row["verdict_label"] or "Audited",
                    "disclosure_status": disc.get("status") or "Unknown",
                    "cached_at": row["updated_at"],
                }
            )
        except Exception:
            continue
    return summaries


def _normalize_platform_label(raw: Optional[str]) -> str:
    s = (raw or "").strip().lower()
    if "youtube" in s or s == "yt":
        return "YouTube"
    if "instagram" in s or "reel" in s or s == "ig":
        return "Instagram"
    if "reddit" in s:
        return "Reddit"
    if s in ("x", "twitter") or "twitter" in s or "x (" in s:
        return "X"
    if "upload" in s or "file" in s or "local" in s:
        return "Uploaded File"
    return (raw or "").strip() or "Uploaded File"


def save_audit_history(
    *,
    user_id: int,
    source_url: Optional[str],
    result: Dict[str, Any],
    is_private_upload: bool = False,
    history_id: Optional[str] = None,
) -> str:
    """
    Persist a lean per-user history entry in user_history:
    - Public URL audits deduplicate into shared_audits (zlib-compressed BLOB).
    - Private direct file uploads are compressed + AES-256-GCM encrypted in private_audit_blob.
    - Source URL / filename is always AES-256-GCM encrypted with AAD.
    """
    if not isinstance(result, dict):
        raise ValueError("Audit result payload must be a dict.")
    uid = int(user_id)
    init_db()
    record_id = (history_id or "").strip() or str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()

    clean_source = (
        (source_url or "").strip()
        or str(result.get("canonical_url") or result.get("sourceUrl") or "Uploaded File").strip()
    )

    with _get_connection() as conn:
        url_hash_val: Optional[str] = None
        priv_blob: Optional[bytes] = None
        if not is_private_upload and (
            clean_source.startswith("http://") or clean_source.startswith("https://")
        ):
            url_hash_val = _upsert_shared_audit_conn(conn, clean_source, result, updated_at=now_iso)
        else:
            stored_priv = dict(result)
            stored_priv["history_id"] = record_id
            priv_blob = pack_secure_blob(stored_priv, aad=f"audit:{record_id}:{uid}")

        conn.execute(
            """
            INSERT INTO user_history (
                id, user_id, url_hash, source_url_enc,
                private_audit_blob, chat_blob, chat_count,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)
            """,
            (
                record_id,
                uid,
                url_hash_val,
                encrypt_field(clean_source, f"src:{record_id}:{uid}"),
                priv_blob,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()
    return record_id


def append_audit_chat(
    *,
    history_id: str,
    user_id: int,
    user_msg: str,
    assistant_msg: str,
) -> bool:
    """Append an encrypted follow-up Q&A pair to user_history.chat_blob bound to AAD."""
    clean_id = (history_id or "").strip()
    uid = int(user_id)
    if not clean_id:
        return False

    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    chat_aad = f"chat:{clean_id}:{uid}"

    with _get_connection() as conn:
        row = conn.execute(
            "SELECT chat_blob FROM user_history WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        ).fetchone()
        if row is None:
            return False

        chat_list: List[Dict[str, Any]] = []
        if row["chat_blob"]:
            try:
                loaded = unpack_secure_blob(row["chat_blob"], chat_aad)
                if isinstance(loaded, list):
                    chat_list = loaded
            except Exception:
                chat_list = []

        chat_list.append(
            {"role": "user", "content": str(user_msg or "").strip(), "timestamp": now_iso}
        )
        chat_list.append(
            {
                "role": "assistant",
                "content": str(assistant_msg or "").strip(),
                "timestamp": now_iso,
            }
        )
        new_blob = pack_secure_blob(chat_list, chat_aad)
        conn.execute(
            "UPDATE user_history SET chat_blob = ?, chat_count = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            (new_blob, len(chat_list), now_iso, clean_id, uid),
        )
        conn.commit()
    return True


def get_user_audit_history(user_id: int, limit: int = 100) -> List[Dict[str, Any]]:
    """Return lightweight decrypted history summaries for user_id ordered newest-first."""
    init_db()
    uid = int(user_id)
    safe_limit = max(1, min(200, int(limit or 100)))
    with _get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                uh.id, uh.url_hash, uh.source_url_enc, uh.private_audit_blob,
                uh.chat_count, uh.created_at, uh.updated_at,
                sa.platform AS sa_platform, sa.creator AS sa_creator, sa.title AS sa_title,
                sa.promotional_percentage AS sa_promo, sa.reliability_score AS sa_score,
                sa.verdict_label AS sa_verdict
            FROM user_history uh
            LEFT JOIN shared_audits sa ON sa.url_hash = uh.url_hash
            WHERE uh.user_id = ?
            ORDER BY uh.updated_at DESC
            LIMIT ?
            """,
            (uid, safe_limit),
        ).fetchall()

    items: List[Dict[str, Any]] = []
    for row in rows:
        hid = row["id"]
        try:
            src_url = decrypt_field(row["source_url_enc"], f"src:{hid}:{uid}")
        except Exception:
            src_url = ""

        if row["url_hash"]:
            platform = row["sa_platform"] or "Social"
            creator = row["sa_creator"] or "Creator"
            title = row["sa_title"] or "Untitled Post"
            promo_pct = float(row["sa_promo"] or 0)
            rel_score = int(row["sa_score"] or 0)
            verdict_label = row["sa_verdict"] or "Audited"
        elif row["private_audit_blob"]:
            try:
                priv_obj = unpack_secure_blob(row["private_audit_blob"], f"audit:{hid}:{uid}")
                platform, creator, title, promo_pct, rel_score, verdict_label = (
                    _extract_audit_summary_fields(priv_obj)
                )
            except Exception:
                platform, creator, title, promo_pct, rel_score, verdict_label = (
                    "Uploaded File",
                    "Private Upload",
                    "Encrypted Upload",
                    0.0,
                    0,
                    "Audited",
                )
        else:
            continue

        items.append(
            {
                "id": hid,
                "source_url": src_url,
                "platform": platform,
                "creator": creator,
                "title": title,
                "promotional_percentage": promo_pct,
                "reliability_score": rel_score,
                "verdict_label": verdict_label,
                "chat_count": int(row["chat_count"] or 0),
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            }
        )
    return items


def get_audit_history_detail(history_id: str, user_id: int) -> Optional[Dict[str, Any]]:
    """Return full decompressed/decrypted audit + chat_history strictly for owning user_id."""
    clean_id = (history_id or "").strip()
    uid = int(user_id)
    if not clean_id:
        return None

    init_db()
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT
                uh.id, uh.url_hash, uh.source_url_enc, uh.private_audit_blob,
                uh.chat_blob, uh.chat_count, uh.created_at, uh.updated_at,
                sa.audit_blob AS sa_audit_blob
            FROM user_history uh
            LEFT JOIN shared_audits sa ON sa.url_hash = uh.url_hash
            WHERE uh.id = ? AND uh.user_id = ?
            """,
            (clean_id, uid),
        ).fetchone()
    if row is None:
        return None

    src_url = decrypt_field(row["source_url_enc"], f"src:{clean_id}:{uid}")
    if row["private_audit_blob"]:
        audit_obj = unpack_secure_blob(row["private_audit_blob"], f"audit:{clean_id}:{uid}")
    elif row["sa_audit_blob"]:
        audit_obj = unpack_compressed_blob(row["sa_audit_blob"])
    else:
        audit_obj = {}

    if not isinstance(audit_obj, dict):
        audit_obj = {}
    audit_obj["history_id"] = clean_id

    chat_history: List[Dict[str, Any]] = []
    if row["chat_blob"]:
        loaded = unpack_secure_blob(row["chat_blob"], f"chat:{clean_id}:{uid}")
        if isinstance(loaded, list):
            chat_history = loaded

    platform, creator, title, promo_pct, rel_score, verdict_label = _extract_audit_summary_fields(
        audit_obj
    )
    return {
        "id": clean_id,
        "source_url": src_url,
        "platform": platform,
        "creator": creator,
        "title": title,
        "promotional_percentage": promo_pct,
        "reliability_score": rel_score,
        "verdict_label": verdict_label,
        "audit": audit_obj,
        "chat_history": chat_history,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def delete_audit_history(history_id: str, user_id: int) -> bool:
    """Delete a user_history row, prune unreferenced shared_audits rows, and reclaim SQLite space."""
    clean_id = (history_id or "").strip()
    uid = int(user_id)
    if not clean_id:
        return False

    init_db()
    with _get_connection() as conn:
        existing = conn.execute(
            "SELECT url_hash FROM user_history WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        ).fetchone()
        if existing is None:
            return False
        u_hash = existing["url_hash"]
        cur = conn.execute(
            "DELETE FROM user_history WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        )
        if u_hash:
            ref_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM user_history WHERE url_hash = ?",
                (u_hash,),
            ).fetchone()
            if ref_row is not None and int(ref_row["cnt"]) == 0:
                conn.execute("DELETE FROM shared_audits WHERE url_hash = ?", (u_hash,))
        conn.commit()
        conn.execute("PRAGMA incremental_vacuum(50);")
        return cur.rowcount > 0


def get_cached_live_creator(cache_key: str, max_age_days: int = 7) -> Optional[Dict[str, Any]]:
    """Return a fresh cached live creator rating (< max_age_days) unpacked from zlib BLOB."""
    clean_key = (cache_key or "").strip().lower()
    if not clean_key:
        return None
    init_db()
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT rating_blob, updated_at FROM live_creator_cache WHERE cache_key = ?",
            (clean_key,),
        ).fetchone()
    if row is None:
        return None
    try:
        updated_raw = str(row["updated_at"] or "").strip()
        if not updated_raw:
            return None
        updated_dt = datetime.fromisoformat(updated_raw.replace("Z", "+00:00"))
        if updated_dt.tzinfo is None:
            updated_dt = updated_dt.replace(tzinfo=timezone.utc)
        age = datetime.now(timezone.utc) - updated_dt
        if age > timedelta(days=max_age_days):
            return None
        parsed = unpack_compressed_blob(row["rating_blob"])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def save_cached_live_creator(cache_key: str, payload_dict: Dict[str, Any]) -> None:
    """Persist a live creator rating as a compact zlib-compressed JSON BLOB."""
    clean_key = (cache_key or "").strip().lower()
    if not clean_key or not isinstance(payload_dict, dict):
        return
    init_db()
    blob = pack_compressed_blob(payload_dict)
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO live_creator_cache (cache_key, rating_blob, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
                rating_blob = excluded.rating_blob,
                updated_at = excluded.updated_at
            """,
            (clean_key, blob, now_iso),
        )
        conn.commit()


def claim_idempotency_key(key: str, scope: str) -> Tuple[bool, Optional[str]]:
    """
    Atomically claim an idempotency key for payment webhooks or critical mutations.
    Returns (True, None) if newly claimed, or (False, existing_response_json) if already processed.
    """
    clean_key = (key or "").strip()
    clean_scope = (scope or "default").strip()
    if not clean_key:
        raise ValueError("Idempotency key cannot be empty.")
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        existing = conn.execute(
            "SELECT response_json FROM idempotency_keys WHERE key = ? AND scope = ?",
            (clean_key, clean_scope),
        ).fetchone()
        if existing is not None:
            conn.rollback()
            return False, existing["response_json"]
        conn.execute(
            "INSERT INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, NULL, ?)",
            (clean_key, clean_scope, now_iso),
        )
        conn.commit()
    return True, None


def complete_idempotency_key(key: str, response_json: str) -> None:
    """Record the finalized response JSON for a previously claimed idempotency key."""
    clean_key = (key or "").strip()
    if not clean_key:
        return
    init_db()
    with _get_connection() as conn:
        conn.execute(
            "UPDATE idempotency_keys SET response_json = ? WHERE key = ?",
            (str(response_json or ""), clean_key),
        )
        conn.commit()


def _hash_opaque_token(raw_token: str) -> str:
    return hashlib.sha256(str(raw_token or "").encode("utf-8")).hexdigest()


def save_oauth_pending_state(
    *,
    state: str,
    provider: str,
    code_verifier: Optional[str] = None,
    ttl_seconds: int = 600,
) -> None:
    """Store hashed OAuth CSRF state + PKCE verifier with 10-minute TTL."""
    init_db()
    state_h = _hash_opaque_token(state)
    expires_iso = (datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)).isoformat()
    with _get_connection() as conn:
        now_iso = datetime.now(timezone.utc).isoformat()
        conn.execute("DELETE FROM oauth_pending_states WHERE expires_at < ?", (now_iso,))
        conn.execute(
            """
            INSERT INTO oauth_pending_states (state_hash, provider, code_verifier, expires_at)
            VALUES (?, ?, ?, ?)
            """,
            (state_h, provider.strip().lower(), code_verifier or "", expires_iso),
        )
        conn.commit()


def consume_oauth_pending_state(*, state: str, provider: str) -> Optional[str]:
    """Atomically validate and delete a single-use OAuth state; returns code_verifier or None."""
    clean_state = (state or "").strip()
    clean_provider = (provider or "").strip().lower()
    if not clean_state:
        return None
    init_db()
    state_h = _hash_opaque_token(clean_state)
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT provider, code_verifier, expires_at FROM oauth_pending_states WHERE state_hash = ?",
            (state_h,),
        ).fetchone()
        if row is None:
            conn.rollback()
            return None
        conn.execute("DELETE FROM oauth_pending_states WHERE state_hash = ?", (state_h,))
        conn.commit()
    if (row["provider"] or "").lower() != clean_provider:
        return None
    if _otp_is_expired(row["expires_at"]):
        return None
    return row["code_verifier"] or ""


def save_oauth_exchange_code(*, code: str, user_id: int, ttl_seconds: int = 60) -> None:
    """Store hashed single-use 60-second opaque exchange code bound to user_id."""
    init_db()
    code_h = _hash_opaque_token(code)
    expires_iso = (datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)).isoformat()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute("DELETE FROM oauth_exchange_codes WHERE expires_at < ?", (now_iso,))
        conn.execute(
            """
            INSERT INTO oauth_exchange_codes (code_hash, user_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (code_h, int(user_id), expires_iso),
        )
        conn.commit()


def consume_oauth_exchange_code(code: str) -> Optional[Dict[str, Any]]:
    """Atomically consume a single-use 60s opaque exchange code and return the user dict."""
    clean_code = (code or "").strip()
    if not clean_code:
        return None
    init_db()
    code_h = _hash_opaque_token(clean_code)
    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT user_id, expires_at FROM oauth_exchange_codes WHERE code_hash = ?",
            (code_h,),
        ).fetchone()
        if row is None:
            conn.rollback()
            return None
        conn.execute("DELETE FROM oauth_exchange_codes WHERE code_hash = ?", (code_h,))
        conn.commit()
    if _otp_is_expired(row["expires_at"]):
        return None
    return get_user_by_id(int(row["user_id"]))


def get_or_create_oauth_user(
    *,
    provider: str,
    provider_user_id: str,
    email: str = "",
    name: str = "",
) -> Dict[str, Any]:
    """
    Unified, anti-pre-account-takeover account lookup & linking for GitHub / future providers:
    1. Match (provider, provider_user_bidx) in oauth_accounts FIRST -> sign in existing account immediately.
    2. Require a verified non-empty email, then match email_bidx in users:
       - Verified (is_verified == 1): link into oauth_accounts, preserve exact plan (pro stays pro) & history.
       - Unverified (is_verified == 0): link into oauth_accounts, set is_verified=1, replace squatted password
         with !OAUTH_ONLY! sentinel, clear pending OTPs/reset tokens.
    3. Otherwise create new free verified user with !OAUTH_ONLY! sentinel and link into oauth_accounts.
    """
    init_db()
    clean_provider = str(provider or "").strip().lower()
    clean_pid = str(provider_user_id or "").strip()
    clean_email = str(email or "").strip().lower()
    if not clean_provider or not clean_pid:
        raise ValueError("Invalid OAuth account profile.")

    p_bidx = blind_index(f"{clean_provider}:{clean_pid}")
    now_iso = datetime.now(timezone.utc).isoformat()

    with _get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE;")

        # 1. Existing oauth_accounts link
        linked = conn.execute(
            """
            SELECT u.id, u.email_enc, u.name_enc, u.is_verified, u.plan, u.created_at
            FROM oauth_accounts oa
            JOIN users u ON u.id = oa.user_id
            WHERE oa.provider = ? AND oa.provider_user_bidx = ?
            """,
            (clean_provider, p_bidx),
        ).fetchone()
        if linked is not None:
            conn.commit()
            return _row_to_user_dict(linked)

        if not clean_email or "@" not in clean_email:
            conn.rollback()
            raise ValueError("email_required")

        clean_name = str(name or "").strip() or clean_email.split("@")[0]
        e_bidx = blind_index(clean_email)

        # 2. Match by email_bidx
        by_email = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE email_bidx = ?",
            (e_bidx,),
        ).fetchone()
        if by_email is not None:
            uid = int(by_email["id"])
            if int(by_email["is_verified"]) == 1:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO oauth_accounts (user_id, provider, provider_user_bidx, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (uid, clean_provider, p_bidx, now_iso),
                )
            else:
                conn.execute(
                    """
                    UPDATE users
                    SET email_enc = ?,
                        name_enc = ?,
                        password_hash = ?,
                        is_verified = 1,
                        auth_provider = ?,
                        otp_hash = NULL,
                        otp_expires_at = NULL,
                        otp_purpose = NULL,
                        otp_attempts = 0
                    WHERE id = ?
                    """,
                    (
                        encrypt_field(clean_email, f"user_email:{uid}"),
                        encrypt_field(clean_name, f"user_name:{uid}"),
                        OAUTH_ONLY_PASSWORD_SENTINEL,
                        clean_provider,
                        uid,
                    ),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO oauth_accounts (user_id, provider, provider_user_bidx, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (uid, clean_provider, p_bidx, now_iso),
                )
            conn.commit()
            updated = conn.execute(
                "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
                (uid,),
            ).fetchone()
            return _row_to_user_dict(updated)

        # 3. Create brand-new verified OAuth-only user
        cur = conn.execute(
            """
            INSERT INTO users (
                email_bidx, email_enc, name_enc, password_hash,
                plan, is_verified, auth_provider,
                otp_hash, otp_expires_at, otp_attempts, otp_purpose, created_at
            )
            VALUES (?, ?, ?, ?, 'free', 1, ?, NULL, NULL, 0, NULL, ?)
            """,
            (e_bidx, b"", b"", OAUTH_ONLY_PASSWORD_SENTINEL, clean_provider, now_iso),
        )
        uid = int(cur.lastrowid)
        conn.execute(
            "UPDATE users SET email_enc = ?, name_enc = ? WHERE id = ?",
            (
                encrypt_field(clean_email, f"user_email:{uid}"),
                encrypt_field(clean_name, f"user_name:{uid}"),
                uid,
            ),
        )
        conn.execute(
            """
            INSERT INTO oauth_accounts (user_id, provider, provider_user_bidx, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (uid, clean_provider, p_bidx, now_iso),
        )
        conn.commit()
        created = conn.execute(
            "SELECT id, email_enc, name_enc, is_verified, plan, created_at FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
    return _row_to_user_dict(created)


def get_resolved_incident_ids() -> Dict[str, str]:
    """Return mapping of resolved incident_id -> resolved_at ISO timestamp."""
    init_db()
    with _get_connection() as conn:
        rows = conn.execute(
            "SELECT incident_id, resolved_at FROM admin_resolved_incidents"
        ).fetchall()
    return {str(r["incident_id"]): str(r["resolved_at"]) for r in rows}


def mark_incidents_resolved(incident_ids: List[str]) -> int:
    """Mark one or more incident IDs as resolved in SQLite without touching monitor logs."""
    init_db()
    cleaned = [str(i).strip().upper() for i in incident_ids if str(i).strip()]
    if not cleaned:
        return 0
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.executemany(
            """
            INSERT OR REPLACE INTO admin_resolved_incidents (incident_id, resolved_at)
            VALUES (?, ?)
            """,
            [(inc_id, now_iso) for inc_id in cleaned],
        )
        conn.commit()
    return len(set(cleaned))


def unmark_incident_resolved(incident_id: str) -> bool:
    """Remove an incident_id from admin_resolved_incidents (restore alert in monitor banner)."""
    init_db()
    clean_id = str(incident_id or "").strip().upper()
    if not clean_id:
        return False
    with _get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM admin_resolved_incidents WHERE UPPER(incident_id) = ?",
            (clean_id,),
        )
        conn.commit()
        return cur.rowcount > 0


def upsert_audit_job(
    job_id: str,
    status: str,
    progress: int = 0,
    step_label: str = "",
    result: Optional[Dict[str, Any]] = None,
    error: Optional[str] = None,
) -> None:
    """Insert or update an audit job row in SQLite using parameterized queries only."""
    clean_id = str(job_id or "").strip()
    if not clean_id:
        return
    init_db()
    raw_status = str(status or "processing").strip().lower()
    if raw_status == "error":
        norm_status = "failed"
    elif raw_status in ("processing", "completed", "failed"):
        norm_status = raw_status
    else:
        norm_status = "processing"
    clamped_progress = max(0, min(100, int(progress)))
    clean_label = str(step_label or "")
    result_json = (
        json.dumps(result, separators=(",", ":"), ensure_ascii=False)
        if result is not None
        else None
    )
    clean_error = str(error) if error is not None else None
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO audit_jobs (
                job_id, status, progress, step_label, result_json, error, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(job_id) DO UPDATE SET
                status = excluded.status,
                progress = excluded.progress,
                step_label = excluded.step_label,
                result_json = CASE
                    WHEN excluded.result_json IS NOT NULL THEN excluded.result_json
                    ELSE audit_jobs.result_json
                END,
                error = excluded.error,
                updated_at = excluded.updated_at
            """,
            (
                clean_id,
                norm_status,
                clamped_progress,
                clean_label,
                result_json,
                clean_error,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()


def get_audit_job(job_id: str) -> Optional[Dict[str, Any]]:
    """Fetch a persisted audit job by ID from SQLite, or None if not found."""
    clean_id = str(job_id or "").strip()
    if not clean_id:
        return None
    init_db()
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT job_id, status, progress, step_label, result_json, error, created_at, updated_at
            FROM audit_jobs
            WHERE job_id = ?
            """,
            (clean_id,),
        ).fetchone()
    if row is None:
        return None
    parsed_result: Optional[Any] = None
    raw_res = row["result_json"]
    if raw_res:
        try:
            parsed_result = json.loads(raw_res)
        except (TypeError, ValueError):
            parsed_result = None
    return {
        "job_id": str(row["job_id"]),
        "status": str(row["status"]),
        "progress": int(row["progress"] or 0),
        "step_label": str(row["step_label"] or ""),
        "result": parsed_result,
        "error": row["error"],
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def mark_interrupted_jobs_failed() -> int:
    """Mark any jobs left in 'processing' from a prior server process as 'failed'."""
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        cur = conn.execute(
            """
            UPDATE audit_jobs
            SET status = ?,
                step_label = ?,
                error = ?,
                updated_at = ?
            WHERE status = ?
            """,
            (
                "failed",
                "Audit interrupted",
                "Server reloaded while auditing. Please click Analyze again.",
                now_iso,
                "processing",
            ),
        )
        conn.commit()
        return int(cur.rowcount or 0)


def prune_old_audit_jobs(keep: int = 100) -> int:
    """Delete audit_jobs rows older than the latest `keep` entries so verity.db stays tiny."""
    safe_keep = max(1, int(keep))
    init_db()
    with _get_connection() as conn:
        cur = conn.execute(
            """
            DELETE FROM audit_jobs
            WHERE job_id NOT IN (
                SELECT job_id
                FROM audit_jobs
                ORDER BY updated_at DESC, rowid DESC
                LIMIT ?
            )
            """,
            (safe_keep,),
        )
        conn.commit()
        return int(cur.rowcount or 0)


def _is_flagged_disclosure(disclosure_status: str) -> bool:
    text = (disclosure_status or "").strip().lower()
    if not text:
        return False
    return any(
        token in text
        for token in ("undisclosed", "partial", "hidden", "no #ad", "missing", "unmarked")
    )


def _compute_campaign_aggregates(rows: List[sqlite3.Row]) -> Dict[str, Any]:
    count = len(rows)
    if count == 0:
        return {
            "item_count": 0,
            "avg_reliability": None,
            "avg_promo_share": None,
            "flagged_count": 0,
        }
    total_rel = sum(int(r["reliability_score"] or 0) for r in rows)
    total_promo = sum(int(r["promo_percentage"] or 0) for r in rows)
    flagged = sum(
        1 for r in rows if _is_flagged_disclosure(str(r["disclosure_status"] or ""))
    )
    return {
        "item_count": count,
        "avg_reliability": round(total_rel / count),
        "avg_promo_share": round(total_promo / count),
        "flagged_count": flagged,
    }


def _row_to_campaign_dict(row: sqlite3.Row, aggregates: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "user_id": int(row["user_id"]),
        "name": str(row["name"]),
        "client_brand": str(row["client_brand"] or ""),
        "notes": str(row["notes"] or ""),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
        **aggregates,
    }


def _row_to_campaign_item_dict(row: sqlite3.Row) -> Dict[str, Any]:
    parsed_audit: Optional[Dict[str, Any]] = None
    raw = row["audit_json"]
    if raw:
        try:
            obj = json.loads(raw)
            if isinstance(obj, dict):
                parsed_audit = obj
        except (TypeError, ValueError):
            parsed_audit = None
    return {
        "id": str(row["id"]),
        "campaign_id": str(row["campaign_id"]),
        "source_url": str(row["source_url"] or ""),
        "platform": str(row["platform"] or ""),
        "creator": str(row["creator"] or ""),
        "title": str(row["title"] or ""),
        "reliability_score": int(row["reliability_score"] or 0),
        "promo_percentage": int(row["promo_percentage"] or 0),
        "disclosure_status": str(row["disclosure_status"] or ""),
        "verdict_badge": str(row["verdict_badge"] or ""),
        "audit": parsed_audit,
        "added_at": str(row["added_at"]),
    }


def list_user_campaigns(user_id: int) -> List[Dict[str, Any]]:
    init_db()
    uid = int(user_id)
    with _get_connection() as conn:
        campaigns = conn.execute(
            """
            SELECT id, user_id, name, client_brand, notes, created_at, updated_at
            FROM campaigns
            WHERE user_id = ?
            ORDER BY updated_at DESC, created_at DESC
            """,
            (uid,),
        ).fetchall()
        if not campaigns:
            return []
        item_rows = conn.execute(
            """
            SELECT campaign_id, reliability_score, promo_percentage, disclosure_status
            FROM campaign_items
            WHERE user_id = ?
            """,
            (uid,),
        ).fetchall()
    grouped: Dict[str, List[sqlite3.Row]] = {}
    for ir in item_rows:
        cid = str(ir["campaign_id"])
        grouped.setdefault(cid, []).append(ir)
    return [
        _row_to_campaign_dict(row, _compute_campaign_aggregates(grouped.get(str(row["id"]), [])))
        for row in campaigns
    ]


def create_campaign(
    user_id: int,
    name: str,
    client_brand: str = "",
    notes: str = "",
) -> Dict[str, Any]:
    init_db()
    cid = f"cmp_{uuid.uuid4().hex[:16]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO campaigns (id, user_id, name, client_brand, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (cid, int(user_id), name, client_brand, notes, now_iso, now_iso),
        )
        conn.commit()
    return {
        "id": cid,
        "user_id": int(user_id),
        "name": name,
        "client_brand": client_brand,
        "notes": notes,
        "created_at": now_iso,
        "updated_at": now_iso,
        "item_count": 0,
        "avg_reliability": None,
        "avg_promo_share": None,
        "flagged_count": 0,
    }


def get_campaign_raw(campaign_id: str) -> Optional[Dict[str, Any]]:
    """Fetch a campaign row without user filtering strictly for owner/IDOR status distinction."""
    init_db()
    clean_id = str(campaign_id or "").strip()
    if not clean_id:
        return None
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, user_id, name, client_brand, notes, created_at, updated_at
            FROM campaigns
            WHERE id = ?
            """,
            (clean_id,),
        ).fetchone()
    if row is None:
        return None
    return {
        "id": str(row["id"]),
        "user_id": int(row["user_id"]),
        "name": str(row["name"]),
        "client_brand": str(row["client_brand"] or ""),
        "notes": str(row["notes"] or ""),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def get_campaign_detail(campaign_id: str, user_id: int) -> Optional[Dict[str, Any]]:
    init_db()
    clean_id = str(campaign_id or "").strip()
    uid = int(user_id)
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, user_id, name, client_brand, notes, created_at, updated_at
            FROM campaigns
            WHERE id = ? AND user_id = ?
            """,
            (clean_id, uid),
        ).fetchone()
        if row is None:
            return None
        item_rows = conn.execute(
            """
            SELECT id, campaign_id, source_url, platform, creator, title,
                   reliability_score, promo_percentage, disclosure_status,
                   verdict_badge, audit_json, added_at
            FROM campaign_items
            WHERE campaign_id = ? AND user_id = ?
            ORDER BY added_at DESC, rowid DESC
            """,
            (clean_id, uid),
        ).fetchall()
    result = _row_to_campaign_dict(row, _compute_campaign_aggregates(item_rows))
    result["items"] = [_row_to_campaign_item_dict(ir) for ir in item_rows]
    return result


def update_campaign(
    campaign_id: str,
    user_id: int,
    *,
    name: Optional[str] = None,
    client_brand: Optional[str] = None,
    notes: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    init_db()
    clean_id = str(campaign_id or "").strip()
    uid = int(user_id)
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, user_id, name, client_brand, notes, created_at, updated_at
            FROM campaigns
            WHERE id = ? AND user_id = ?
            """,
            (clean_id, uid),
        ).fetchone()
        if row is None:
            return None
        next_name = name if name is not None else str(row["name"])
        next_brand = client_brand if client_brand is not None else str(row["client_brand"] or "")
        next_notes = notes if notes is not None else str(row["notes"] or "")
        now_iso = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            UPDATE campaigns
            SET name = ?, client_brand = ?, notes = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (next_name, next_brand, next_notes, now_iso, clean_id, uid),
        )
        conn.commit()
    return get_campaign_detail(clean_id, uid)


def delete_campaign(campaign_id: str, user_id: int) -> bool:
    init_db()
    clean_id = str(campaign_id or "").strip()
    uid = int(user_id)
    with _get_connection() as conn:
        cur_check = conn.execute(
            "SELECT id FROM campaigns WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        ).fetchone()
        if cur_check is None:
            return False
        conn.execute(
            "DELETE FROM campaign_items WHERE campaign_id = ? AND user_id = ?",
            (clean_id, uid),
        )
        conn.execute(
            "DELETE FROM campaigns WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        )
        conn.commit()
        return True


def add_campaign_items(
    campaign_id: str,
    user_id: int,
    items: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    init_db()
    clean_id = str(campaign_id or "").strip()
    uid = int(user_id)
    now_iso = datetime.now(timezone.utc).isoformat()
    added_count = 0
    with _get_connection() as conn:
        owner_row = conn.execute(
            "SELECT id FROM campaigns WHERE id = ? AND user_id = ?",
            (clean_id, uid),
        ).fetchone()
        if owner_row is None:
            return None
        existing_rows = conn.execute(
            "SELECT source_url FROM campaign_items WHERE campaign_id = ? AND user_id = ?",
            (clean_id, uid),
        ).fetchall()
        existing_urls = {
            str(r["source_url"] or "").strip().rstrip("/").lower()
            for r in existing_rows
            if str(r["source_url"] or "").strip()
        }
        for entry in items:
            if not isinstance(entry, dict):
                continue
            source_url = str(entry.get("source_url") or "").strip()[:500]
            dedupe_key = source_url.rstrip("/").lower() if source_url else ""
            if dedupe_key and dedupe_key in existing_urls:
                continue
            audit_payload = entry.get("audit")
            if not isinstance(audit_payload, dict):
                continue
            audit_json = json.dumps(audit_payload, ensure_ascii=False)
            if len(audit_json.encode("utf-8")) > 512_000:
                continue
            item_id = f"cit_{uuid.uuid4().hex[:16]}"
            conn.execute(
                """
                INSERT INTO campaign_items (
                    id, campaign_id, user_id, source_url, platform, creator, title,
                    reliability_score, promo_percentage, disclosure_status,
                    verdict_badge, audit_json, added_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item_id,
                    clean_id,
                    uid,
                    source_url,
                    str(entry.get("platform") or "")[:40],
                    str(entry.get("creator") or "")[:120],
                    str(entry.get("title") or "")[:240],
                    max(0, min(100, int(entry.get("reliability_score") or 0))),
                    max(0, min(100, int(entry.get("promo_percentage") or 0))),
                    str(entry.get("disclosure_status") or "")[:80],
                    str(entry.get("verdict_badge") or "")[:80],
                    audit_json,
                    now_iso,
                ),
            )
            if dedupe_key:
                existing_urls.add(dedupe_key)
            added_count += 1
        conn.execute(
            "UPDATE campaigns SET updated_at = ? WHERE id = ? AND user_id = ?",
            (now_iso, clean_id, uid),
        )
        conn.commit()
    detail = get_campaign_detail(clean_id, uid)
    if detail is not None:
        detail["added_count"] = added_count
    return detail


def delete_campaign_item(campaign_id: str, item_id: str, user_id: int) -> bool:
    init_db()
    clean_cid = str(campaign_id or "").strip()
    clean_iid = str(item_id or "").strip()
    uid = int(user_id)
    with _get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM campaign_items WHERE id = ? AND campaign_id = ? AND user_id = ?",
            (clean_iid, clean_cid, uid),
        )
        if not cur.rowcount:
            return False
        now_iso = datetime.now(timezone.utc).isoformat()
        conn.execute(
            "UPDATE campaigns SET updated_at = ? WHERE id = ? AND user_id = ?",
            (now_iso, clean_cid, uid),
        )
        conn.commit()
        return True


def clear_user_audit_history(user_id: int) -> int:
    """Delete ONLY the given user's user_history rows and prune orphaned shared_audits."""
    init_db()
    uid = int(user_id)
    with _get_connection() as conn:
        hash_rows = conn.execute(
            "SELECT DISTINCT url_hash FROM user_history WHERE user_id = ? AND url_hash IS NOT NULL",
            (uid,),
        ).fetchall()
        cur = conn.execute("DELETE FROM user_history WHERE user_id = ?", (uid,))
        deleted_count = int(cur.rowcount or 0)
        for hr in hash_rows:
            uh = hr["url_hash"]
            if uh:
                ref_cnt = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM user_history WHERE url_hash = ?",
                    (uh,),
                ).fetchone()
                if ref_cnt is not None and int(ref_cnt["cnt"]) == 0:
                    conn.execute("DELETE FROM shared_audits WHERE url_hash = ?", (uh,))
        conn.commit()
    return deleted_count


def get_url_evidence_cache(
    canonical_url: str,
    ttl_days: int = 7,
) -> Optional[Dict[str, Any]]:
    """Lookup persistent public-URL evidence cache within ttl_days and increment hit_count."""
    key = str(canonical_url or "").strip()
    if not key:
        return None
    init_db()
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, int(ttl_days)))
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT canonical_url, platform, creator, title, audit_json, cached_at, hit_count
            FROM url_evidence_cache
            WHERE canonical_url = ?
            """,
            (key,),
        ).fetchone()
        if row is None:
            return None
        cached_at_str = str(row["cached_at"] or "")
        try:
            cached_dt = datetime.fromisoformat(cached_at_str.replace("Z", "+00:00"))
            if cached_dt.tzinfo is None:
                cached_dt = cached_dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
        if cached_dt < cutoff:
            return None
        try:
            audit_payload = json.loads(row["audit_json"])
            if not isinstance(audit_payload, dict):
                return None
        except (TypeError, ValueError):
            return None
        new_hits = int(row["hit_count"] or 0) + 1
        conn.execute(
            "UPDATE url_evidence_cache SET hit_count = ? WHERE canonical_url = ?",
            (new_hits, key),
        )
        conn.commit()
    audit_payload["canonical_url"] = key
    audit_payload["from_cache"] = True
    audit_payload["cached_at"] = cached_at_str
    return {
        "canonical_url": key,
        "platform": str(row["platform"] or ""),
        "creator": str(row["creator"] or ""),
        "title": str(row["title"] or ""),
        "audit": audit_payload,
        "cached_at": cached_at_str,
        "hit_count": new_hits,
    }


def upsert_url_evidence_cache(canonical_url: str, result: Dict[str, Any]) -> Optional[str]:
    """Persist a public social URL audit result in url_evidence_cache. Never call for uploads."""
    key = str(canonical_url or "").strip()
    if not key or not isinstance(result, dict):
        return None
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    platform, creator, title, _promo, _score, _verdict = _extract_audit_summary_fields(result)
    clean_result = dict(result)
    clean_result.pop("history_id", None)
    clean_result["canonical_url"] = key
    clean_result["from_cache"] = False
    clean_result["cached_at"] = now_iso
    audit_json = json.dumps(clean_result, ensure_ascii=False)
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO url_evidence_cache (
                canonical_url, platform, creator, title, audit_json, cached_at, hit_count
            )
            VALUES (?, ?, ?, ?, ?, ?, 0)
            ON CONFLICT(canonical_url) DO UPDATE SET
                platform = excluded.platform,
                creator = excluded.creator,
                title = excluded.title,
                audit_json = excluded.audit_json,
                cached_at = excluded.cached_at
            """,
            (key, platform, creator, title, audit_json, now_iso),
        )
        conn.commit()
    return now_iso


def create_audit_feedback(
    *,
    user_id: Optional[int],
    audit_id: Optional[str],
    source_url: str,
    creator: str,
    target_type: str,
    target_index: Optional[int],
    target_excerpt: str,
    issue_category: str,
    note: str,
    evidence_url: str,
) -> Dict[str, Any]:
    init_db()
    fid = f"fb_{uuid.uuid4().hex[:12]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO audit_feedback (
                id, user_id, audit_id, source_url, creator,
                target_type, target_index, target_excerpt,
                issue_category, note, evidence_url, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
            """,
            (
                fid,
                int(user_id) if user_id is not None else None,
                str(audit_id).strip()[:120] if audit_id else None,
                str(source_url or "").strip()[:500],
                str(creator or "").strip()[:120],
                str(target_type),
                int(target_index) if target_index is not None else None,
                str(target_excerpt or "").strip()[:400],
                str(issue_category),
                str(note or "").strip()[:1000],
                str(evidence_url or "").strip()[:500],
                now_iso,
            ),
        )
        conn.commit()
    return {"id": fid, "status": "open", "created_at": now_iso}


def list_user_feedback(user_id: int, limit: int = 100) -> List[Dict[str, Any]]:
    init_db()
    uid = int(user_id)
    safe_limit = max(1, min(200, int(limit or 100)))
    with _get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, user_id, audit_id, source_url, creator, target_type,
                   target_index, target_excerpt, issue_category, note,
                   evidence_url, status, created_at
            FROM audit_feedback
            WHERE user_id = ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
            """,
            (uid, safe_limit),
        ).fetchall()
    return [
        {
            "id": str(r["id"]),
            "audit_id": r["audit_id"],
            "source_url": str(r["source_url"] or ""),
            "creator": str(r["creator"] or ""),
            "target_type": str(r["target_type"]),
            "target_index": r["target_index"],
            "target_excerpt": str(r["target_excerpt"] or ""),
            "issue_category": str(r["issue_category"]),
            "note": str(r["note"] or ""),
            "evidence_url": str(r["evidence_url"] or ""),
            "status": str(r["status"]),
            "created_at": str(r["created_at"]),
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Creator Watchlists (Strict owner isolation + public-only evidence summary)
# ---------------------------------------------------------------------------


def normalize_creator_handle(raw_handle: str) -> tuple[str, str]:
    """Return (normalized_handle, display_handle) for a creator handle."""
    cleaned = str(raw_handle or "").strip()
    without_at = cleaned.lstrip("@").strip()
    normalized = without_at.lower()
    if not normalized:
        return "", ""
    display = cleaned if cleaned.startswith("@") else f"@{without_at}"
    # Avoid "@@" edge cases
    display = "@" + display.lstrip("@").strip()
    return normalized[:80], display[:81]


def _extract_public_metrics_from_audit(audit_obj: Dict[str, Any]) -> Dict[str, Any]:
    verdict_obj = audit_obj.get("finalVerdict") if isinstance(audit_obj.get("finalVerdict"), dict) else {}
    promo_obj = audit_obj.get("promoShare") if isinstance(audit_obj.get("promoShare"), dict) else {}
    rel_raw = verdict_obj.get("score")
    if rel_raw is None:
        rel_raw = audit_obj.get("reliability_score")
    promo_raw = promo_obj.get("percentage")
    if promo_raw is None:
        promo_raw = audit_obj.get("promotional_percentage")
    try:
        rel = max(0, min(100, float(rel_raw))) if rel_raw is not None else None
    except (TypeError, ValueError):
        rel = None
    try:
        promo = max(0, min(100, float(promo_raw))) if promo_raw is not None else None
    except (TypeError, ValueError):
        promo = None
    verdict_label = str(
        verdict_obj.get("worthTrusting")
        or verdict_obj.get("label")
        or audit_obj.get("verdict_label")
        or ""
    ).strip()
    source_url = str(
        audit_obj.get("source_url")
        or audit_obj.get("sourceUrl")
        or audit_obj.get("canonical_url")
        or ""
    ).strip()
    return {
        "reliability": rel,
        "promo": promo,
        "verdict": verdict_label,
        "source_url": source_url,
    }


def _compute_public_evidence_summary(conn: sqlite3.Connection, handle: str) -> Dict[str, Any]:
    """Aggregate public evidence strictly from url_evidence_cache & shared_audits."""
    norm = str(handle or "").strip().lstrip("@").lower()
    if not norm:
        return {
            "audits_count": 0,
            "avg_reliability": None,
            "avg_promo_share": None,
            "latest_verdict": None,
            "latest_source_url": None,
            "last_audited_at": None,
            "open_disputes_count": 0,
        }

    records: List[Dict[str, Any]] = []
    seen_urls: set[str] = set()

    cache_rows = conn.execute(
        """
        SELECT canonical_url, platform, creator, audit_json, cached_at
        FROM url_evidence_cache
        WHERE lower(ltrim(trim(creator), '@')) = ?
        ORDER BY cached_at DESC
        LIMIT 100
        """,
        (norm,),
    ).fetchall()

    for row in cache_rows:
        canonical = str(row["canonical_url"] or "").strip()
        if not canonical or canonical.lower().startswith("upload:"):
            continue
        url_key = canonical.rstrip("/").lower()
        seen_urls.add(url_key)
        try:
            audit_obj = json.loads(row["audit_json"]) if row["audit_json"] else {}
        except Exception:
            audit_obj = {}
        if not isinstance(audit_obj, dict):
            audit_obj = {}
        metrics = _extract_public_metrics_from_audit(audit_obj)
        records.append(
            {
                "reliability": metrics["reliability"],
                "promo": metrics["promo"],
                "verdict": metrics["verdict"] or None,
                "source_url": metrics["source_url"] or canonical,
                "timestamp": str(row["cached_at"] or ""),
            }
        )

    shared_rows = conn.execute(
        """
        SELECT platform, creator, promotional_percentage, reliability_score,
               verdict_label, audit_blob, updated_at
        FROM shared_audits
        WHERE lower(ltrim(trim(creator), '@')) = ?
        ORDER BY updated_at DESC
        LIMIT 100
        """,
        (norm,),
    ).fetchall()

    for row in shared_rows:
        source_url = ""
        blob_metrics: Dict[str, Any] = {}
        if row["audit_blob"]:
            try:
                blob_obj = json.loads(row["audit_blob"])
                if isinstance(blob_obj, dict):
                    blob_metrics = _extract_public_metrics_from_audit(blob_obj)
                    source_url = str(blob_metrics.get("source_url") or "").strip()
            except Exception:
                source_url = ""
        if source_url.lower().startswith("upload:"):
            continue
        if source_url:
            url_key = source_url.rstrip("/").lower()
            if url_key in seen_urls:
                continue
            seen_urls.add(url_key)
        rel_val = row["reliability_score"]
        promo_val = row["promotional_percentage"]
        try:
            rel = max(0, min(100, float(rel_val))) if rel_val is not None else blob_metrics.get("reliability")
        except (TypeError, ValueError):
            rel = blob_metrics.get("reliability")
        try:
            promo = max(0, min(100, float(promo_val))) if promo_val is not None else blob_metrics.get("promo")
        except (TypeError, ValueError):
            promo = blob_metrics.get("promo")
        verdict = str(row["verdict_label"] or blob_metrics.get("verdict") or "").strip() or None
        records.append(
            {
                "reliability": rel,
                "promo": promo,
                "verdict": verdict,
                "source_url": source_url or None,
                "timestamp": str(row["updated_at"] or ""),
            }
        )

    records.sort(key=lambda r: r.get("timestamp") or "", reverse=True)

    rel_values = [float(r["reliability"]) for r in records if r["reliability"] is not None]
    promo_values = [float(r["promo"]) for r in records if r["promo"] is not None]

    latest = records[0] if records else None
    latest_url = None
    for r in records:
        if r.get("source_url"):
            latest_url = r["source_url"]
            break

    dispute_row = conn.execute(
        """
        SELECT COUNT(*) AS cnt
        FROM audit_feedback
        WHERE lower(ltrim(trim(creator), '@')) = ? AND status = 'open'
        """,
        (norm,),
    ).fetchone()
    open_disputes = int(dispute_row["cnt"]) if dispute_row else 0

    return {
        "audits_count": len(records),
        "avg_reliability": round(sum(rel_values) / len(rel_values), 1) if rel_values else None,
        "avg_promo_share": round(sum(promo_values) / len(promo_values), 1) if promo_values else None,
        "latest_verdict": latest.get("verdict") if latest else None,
        "latest_source_url": latest_url,
        "last_audited_at": latest.get("timestamp") if latest and latest.get("timestamp") else None,
        "open_disputes_count": open_disputes,
    }


def get_watchlist_entry_raw(entry_id: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            FROM creator_watchlists
            WHERE id = ?
            """,
            (str(entry_id or "").strip(),),
        ).fetchone()
    return dict(row) if row is not None else None


def _format_watchlist_row(conn: sqlite3.Connection, row: sqlite3.Row) -> Dict[str, Any]:
    handle = str(row["handle"])
    summary = _compute_public_evidence_summary(conn, handle)
    return {
        "id": str(row["id"]),
        "handle": handle,
        "display_handle": str(row["display_handle"]),
        "platform": str(row["platform"] or ""),
        "notes": str(row["notes"] or ""),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
        **summary,
    }


def list_user_watchlist(user_id: int) -> List[Dict[str, Any]]:
    init_db()
    uid = int(user_id)
    with _get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            FROM creator_watchlists
            WHERE user_id = ?
            ORDER BY updated_at DESC, rowid DESC
            """,
            (uid,),
        ).fetchall()
        return [_format_watchlist_row(conn, r) for r in rows]


def upsert_watchlist_entry(
    user_id: int,
    handle: str,
    platform: str = "",
    notes: str = "",
) -> Dict[str, Any]:
    init_db()
    uid = int(user_id)
    norm_handle, display_handle = normalize_creator_handle(handle)
    clean_platform = str(platform or "").strip().lower()[:40]
    clean_notes = str(notes or "").strip()[:300]
    now_iso = datetime.now(timezone.utc).isoformat()
    new_id = str(uuid.uuid4())

    with _get_connection() as conn:
        existing = conn.execute(
            """
            SELECT id, platform, notes
            FROM creator_watchlists
            WHERE user_id = ? AND handle = ?
            """,
            (uid, norm_handle),
        ).fetchone()
        if existing is not None:
            entry_id = str(existing["id"])
            next_platform = clean_platform if clean_platform else str(existing["platform"] or "")
            next_notes = clean_notes if notes is not None and str(notes).strip() != "" else str(existing["notes"] or "")
            conn.execute(
                """
                UPDATE creator_watchlists
                SET display_handle = ?, platform = ?, notes = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (display_handle, next_platform, next_notes, now_iso, entry_id, uid),
            )
            conn.commit()
            row = conn.execute(
                """
                SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
                FROM creator_watchlists
                WHERE id = ? AND user_id = ?
                """,
                (entry_id, uid),
            ).fetchone()
            return _format_watchlist_row(conn, row)

        conn.execute(
            """
            INSERT INTO creator_watchlists (
                id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id, uid, norm_handle, display_handle, clean_platform, clean_notes, now_iso, now_iso),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            FROM creator_watchlists
            WHERE id = ? AND user_id = ?
            """,
            (new_id, uid),
        ).fetchone()
        return _format_watchlist_row(conn, row)


def update_watchlist_entry(
    entry_id: str,
    user_id: int,
    platform: Optional[str] = None,
    notes: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    init_db()
    uid = int(user_id)
    eid = str(entry_id or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _get_connection() as conn:
        existing = conn.execute(
            """
            SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            FROM creator_watchlists
            WHERE id = ? AND user_id = ?
            """,
            (eid, uid),
        ).fetchone()
        if existing is None:
            return None
        next_platform = str(platform).strip().lower()[:40] if platform is not None else str(existing["platform"] or "")
        next_notes = str(notes).strip()[:300] if notes is not None else str(existing["notes"] or "")
        conn.execute(
            """
            UPDATE creator_watchlists
            SET platform = ?, notes = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (next_platform, next_notes, now_iso, eid, uid),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT id, user_id, handle, display_handle, platform, notes, created_at, updated_at
            FROM creator_watchlists
            WHERE id = ? AND user_id = ?
            """,
            (eid, uid),
        ).fetchone()
        return _format_watchlist_row(conn, row)


def delete_watchlist_entry(entry_id: str, user_id: int) -> bool:
    init_db()
    uid = int(user_id)
    eid = str(entry_id or "").strip()
    with _get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM creator_watchlists WHERE id = ? AND user_id = ?",
            (eid, uid),
        )
        conn.commit()
        return (cur.rowcount or 0) > 0
