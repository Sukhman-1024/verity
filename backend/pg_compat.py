"""
Production PostgreSQL (Supabase / Supavisor) DB-API compatibility adapter for Verity.

When DATABASE_URL starts with postgres:// or postgresql://, backend/database.py routes
ALL reads and writes through psycopg v3 + psycopg_pool.ConnectionPool with:
- sslmode=require (enforced for Supabase)
- prepare_threshold=None (required for Supavisor transaction pooler port 6543)
- sqlite3.Row-compatible PgRow (supports row["col"], row[0], dict(row), row.keys())
- Deterministic SQLite->Postgres SQL translation for the exact idioms used in database.py
  (?, PRAGMA, BEGIN IMMEDIATE, INSERT OR IGNORE, INSERT OR REPLACE, RETURNING id -> lastrowid)

When DATABASE_URL is unset or non-Postgres, backend/database.py keeps local SQLite unchanged.
"""

from __future__ import annotations

import atexit
import os
import re
import threading
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

try:
    import psycopg  # type: ignore
    from psycopg.rows import dict_row  # type: ignore
    from psycopg_pool import ConnectionPool  # type: ignore

    PG_INTEGRITY_ERROR: type[BaseException] = psycopg.IntegrityError
    _HAS_PSYCOPG = True
except ImportError:  # pragma: no cover - local environments without psycopg
    psycopg = None
    dict_row = None
    ConnectionPool = None

    class _DummyIntegrityError(Exception):
        pass

    PG_INTEGRITY_ERROR = _DummyIntegrityError
    _HAS_PSYCOPG = False


_POOL_LOCK = threading.Lock()
_POOL: Any = None
_POOL_URL: str = ""

_AUTO_ID_TABLES = (
    "users",
    "creators_index",
    "oauth_accounts",
    "security_events",
    "ai_cost_ledger",
    "subscriptions",
    "webhook_events",
)


def is_postgres_url(raw_url: str) -> bool:
    clean = (raw_url or "").strip().lower()
    return clean.startswith(("postgres://", "postgresql://", "postgresql+"))


def normalize_psycopg_url(raw_url: str) -> str:
    """Normalize URL for raw psycopg v3 and enforce sslmode=require for remote hosts."""
    clean = (raw_url or "").strip()
    if not clean:
        return ""
    if clean.startswith("postgres://"):
        clean = "postgresql://" + clean[len("postgres://") :]
    elif clean.startswith("postgresql+asyncpg://"):
        clean = "postgresql://" + clean[len("postgresql+asyncpg://") :]
    elif clean.startswith("postgresql+psycopg://"):
        clean = "postgresql://" + clean[len("postgresql+psycopg://") :]

    parsed = urlparse(clean)
    host = (parsed.hostname or "").lower()
    query_items = dict(parse_qsl(parsed.query, keep_blank_values=True))
    if host not in ("127.0.0.1", "localhost", "::1") and "sslmode" not in query_items:
        query_items["sslmode"] = "require"
    return urlunparse(parsed._replace(query=urlencode(query_items)))


def _replace_qmarks_with_percent_s(sql: str) -> str:
    """Replace SQLite `?` parameter placeholders with `%s` outside single-quoted literals & comments."""
    out: List[str] = []
    i = 0
    n = len(sql)
    in_single = False
    while i < n:
        ch = sql[i]
        if in_single:
            out.append(ch)
            if ch == "'":
                if i + 1 < n and sql[i + 1] == "'":
                    out.append("'")
                    i += 1
                else:
                    in_single = False
            i += 1
            continue
        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            while i < n and sql[i] != "\n":
                out.append(sql[i])
                i += 1
            continue
        if ch == "'":
            in_single = True
            out.append(ch)
            i += 1
            continue
        if ch == "?":
            out.append("%s")
            i += 1
            continue
        if ch == "%":
            out.append("%%")
            i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _translate_sql(sql: str) -> Tuple[str, bool]:
    """
    Translate a SQLite SQL statement used by backend/database.py into PostgreSQL SQL.
    Returns (translated_sql, expect_returning_id).
    """
    stripped = (sql or "").strip()
    if not stripped:
        return "", False

    upper = stripped.upper()
    if upper.startswith("PRAGMA"):
        return "", False

    if re.match(r"^BEGIN\s+IMMEDIATE\s*;?$", stripped, flags=re.IGNORECASE):
        return "BEGIN", False

    # Specific INSERT OR REPLACE upsert used by admin_resolved_incidents
    if re.search(r"^INSERT\s+OR\s+REPLACE\s+INTO\s+admin_resolved_incidents\b", stripped, flags=re.IGNORECASE):
        converted = (
            "INSERT INTO admin_resolved_incidents (incident_id, resolved_at) "
            "VALUES (%s, %s) "
            "ON CONFLICT (incident_id) DO UPDATE SET resolved_at = EXCLUDED.resolved_at"
        )
        return converted, False

    has_or_ignore = bool(re.search(r"^INSERT\s+OR\s+IGNORE\s+INTO\b", stripped, flags=re.IGNORECASE))
    work = re.sub(
        r"^INSERT\s+OR\s+IGNORE\s+INTO\b",
        "INSERT INTO",
        stripped,
        flags=re.IGNORECASE,
    )

    work = _replace_qmarks_with_percent_s(work)

    if has_or_ignore and "ON CONFLICT" not in work.upper():
        work = work.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"

    expect_returning_id = False
    m_insert = re.match(r"^INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)\b", work, flags=re.IGNORECASE)
    if m_insert:
        tbl = m_insert.group(1).lower()
        upper_work = work.upper()
        if (
            tbl in _AUTO_ID_TABLES
            and "RETURNING " not in upper_work
            and "ON CONFLICT" not in upper_work
        ):
            work = work.rstrip().rstrip(";") + " RETURNING id"
            expect_returning_id = True

    return work, expect_returning_id


class PgRow(Mapping):
    """sqlite3.Row-compatible mapping supporting both row['col'], row[0], and dict(row)."""

    __slots__ = ("_data", "_keys", "_values")

    def __init__(self, data: dict[str, Any]):
        self._data = data
        self._keys = tuple(data.keys())
        self._values = tuple(data.values())

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return self._data[key]

    def __iter__(self):
        return iter(self._keys)

    def __len__(self) -> int:
        return len(self._keys)

    def keys(self):
        return self._keys

    def __repr__(self) -> str:
        return f"PgRow({self._data!r})"


class PgCursor:
    """Thin wrapper matching sqlite3.Cursor subset used in backend/database.py."""

    def __init__(
        self,
        raw_cursor: Any,
        *,
        lastrowid: Optional[int] = None,
        rowcount: int = -1,
        noop: bool = False,
    ) -> None:
        self._cur = raw_cursor
        self.lastrowid = lastrowid
        self.rowcount = rowcount if rowcount >= 0 else (raw_cursor.rowcount if raw_cursor is not None else 0)
        self._noop = noop

    def fetchone(self) -> Optional[PgRow]:
        if self._noop or self._cur is None:
            return None
        row = self._cur.fetchone()
        if row is None:
            return None
        return PgRow(row) if isinstance(row, dict) else row

    def fetchall(self) -> List[PgRow]:
        if self._noop or self._cur is None:
            return []
        rows = self._cur.fetchall()
        return [PgRow(r) if isinstance(r, dict) else r for r in rows]

    def fetchmany(self, size: Optional[int] = None) -> List[PgRow]:
        if self._noop or self._cur is None:
            return []
        rows = self._cur.fetchmany(size) if size is not None else self._cur.fetchmany()
        return [PgRow(r) if isinstance(r, dict) else r for r in rows]

    def __iter__(self):
        return iter(self.fetchall())


class PgConnection:
    """sqlite3.Connection-compatible pooled Postgres connection context manager."""

    def __init__(self, pool: Any, raw_conn: Any) -> None:
        self._pool = pool
        self._conn = raw_conn
        self._closed = False

    def execute(self, sql: str, params: Optional[Sequence[Any]] = None) -> PgCursor:
        translated, expect_id = _translate_sql(sql)
        if not translated:
            return PgCursor(None, noop=True, rowcount=0)
        cur = self._conn.cursor()
        if params is None:
            cur.execute(translated)
        else:
            cur.execute(translated, tuple(params))
        last_id: Optional[int] = None
        if expect_id:
            row = cur.fetchone()
            if isinstance(row, dict) and "id" in row and row["id"] is not None:
                last_id = int(row["id"])
        return PgCursor(cur, lastrowid=last_id, rowcount=cur.rowcount)

    def executemany(self, sql: str, seq_of_params: Iterable[Sequence[Any]]) -> PgCursor:
        translated, _ = _translate_sql(sql)
        if not translated:
            return PgCursor(None, noop=True, rowcount=0)
        cur = self._conn.cursor()
        cur.executemany(translated, [tuple(p) for p in seq_of_params])
        return PgCursor(cur, rowcount=cur.rowcount)

    def commit(self) -> None:
        if not self._closed:
            self._conn.commit()

    def rollback(self) -> None:
        if not self._closed:
            self._conn.rollback()

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            self._pool.putconn(self._conn)

    def __enter__(self) -> "PgConnection":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        try:
            if exc_type is not None:
                self._conn.rollback()
            else:
                self._conn.commit()
        finally:
            self.close()
        return False


def get_pg_pool() -> Any:
    global _POOL, _POOL_URL
    if not _HAS_PSYCOPG:
        raise RuntimeError(
            "DATABASE_URL points to PostgreSQL, but psycopg / psycopg_pool is not installed."
        )
    raw_url = (os.getenv("DATABASE_URL") or "").strip()
    if not is_postgres_url(raw_url):
        raise RuntimeError("DATABASE_URL is not a PostgreSQL URL.")
    norm_url = normalize_psycopg_url(raw_url)
    with _POOL_LOCK:
        if _POOL is not None and _POOL_URL == norm_url:
            return _POOL
        if _POOL is not None:
            try:
                _POOL.close()
            except Exception:
                pass
        max_size = max(2, min(10, int((os.getenv("PG_POOL_MAX_SIZE") or "5").strip())))
        pool = ConnectionPool(
            conninfo=norm_url,
            min_size=1,
            max_size=max_size,
            timeout=15.0,
            max_idle=300.0,
            open=True,
            check=ConnectionPool.check_connection,
            kwargs={
                "autocommit": False,
                "prepare_threshold": None,  # Required for Supavisor transaction pooler (:6543)
                "row_factory": dict_row,
                "connect_timeout": 10,
            },
        )
        _POOL = pool
        _POOL_URL = norm_url
        return _POOL


def close_pg_pool() -> None:
    global _POOL
    with _POOL_LOCK:
        if _POOL is not None:
            try:
                _POOL.close()
            except Exception:
                pass
            _POOL = None


atexit.register(close_pg_pool)


def get_pg_connection() -> PgConnection:
    pool = get_pg_pool()
    raw_conn = pool.getconn()
    return PgConnection(pool, raw_conn)


def init_pg_schema(conn: PgConnection) -> None:
    """Create all 22 production Verity tables & indexes matching backend/database.py (idempotent)."""
    ddl_statements = [
        """
        CREATE TABLE IF NOT EXISTS users (
            id BIGSERIAL PRIMARY KEY,
            email_bidx TEXT UNIQUE NOT NULL,
            email_enc BYTEA NOT NULL,
            name_enc BYTEA NOT NULL,
            password_hash TEXT NOT NULL,
            plan TEXT NOT NULL DEFAULT 'free',
            is_verified INTEGER NOT NULL DEFAULT 0,
            otp_hash TEXT,
            otp_expires_at TEXT,
            otp_attempts INTEGER NOT NULL DEFAULT 0,
            otp_purpose TEXT,
            google_sub_bidx TEXT,
            auth_provider TEXT NOT NULL DEFAULT 'local',
            consent_version TEXT,
            consent_accepted_at TEXT,
            created_at TEXT NOT NULL
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub_bidx ON users (google_sub_bidx) WHERE google_sub_bidx IS NOT NULL",
        """
        CREATE TABLE IF NOT EXISTS creators_index (
            id BIGSERIAL PRIMARY KEY,
            platform TEXT NOT NULL,
            name TEXT NOT NULL,
            handle TEXT NOT NULL,
            category TEXT NOT NULL,
            followers_count BIGINT NOT NULL,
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
        """,
        """
        CREATE TABLE IF NOT EXISTS shared_audits (
            url_hash TEXT PRIMARY KEY,
            platform TEXT,
            creator TEXT,
            title TEXT,
            promotional_percentage DOUBLE PRECISION DEFAULT 0,
            reliability_score INTEGER DEFAULT 0,
            verdict_label TEXT,
            audit_blob BYTEA NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS user_history (
            id TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            url_hash TEXT REFERENCES shared_audits(url_hash),
            source_url_enc BYTEA NOT NULL,
            private_audit_blob BYTEA,
            chat_blob BYTEA,
            chat_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_user_history_user_updated ON user_history (user_id, updated_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS live_creator_cache (
            cache_key TEXT PRIMARY KEY,
            rating_blob BYTEA NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS idempotency_keys (
            key TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            response_json TEXT,
            created_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS oauth_accounts (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            provider_user_bidx TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(provider, provider_user_bidx)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS oauth_pending_states (
            state_hash TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            code_verifier TEXT,
            expires_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS oauth_exchange_codes (
            code_hash TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS admin_resolved_incidents (
            incident_id TEXT PRIMARY KEY,
            resolved_at TEXT NOT NULL
        )
        """,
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
        """,
        "CREATE INDEX IF NOT EXISTS idx_audit_jobs_updated_at ON audit_jobs (updated_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS campaigns (
            id TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL,
            name TEXT NOT NULL,
            client_brand TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_campaigns_user_updated ON campaigns (user_id, updated_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS campaign_items (
            id TEXT PRIMARY KEY,
            campaign_id TEXT NOT NULL,
            user_id BIGINT NOT NULL,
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
        """,
        "CREATE INDEX IF NOT EXISTS idx_campaign_items_campaign_id ON campaign_items (campaign_id, added_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_campaign_items_user_id ON campaign_items (user_id)",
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
        """,
        """
        CREATE TABLE IF NOT EXISTS audit_feedback (
            id TEXT PRIMARY KEY,
            user_id BIGINT,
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
        """,
        "CREATE INDEX IF NOT EXISTS idx_audit_feedback_user_created ON audit_feedback (user_id, created_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS creator_watchlists (
            id TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL,
            handle TEXT NOT NULL,
            display_handle TEXT NOT NULL,
            platform TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_watchlists_user_handle ON creator_watchlists (user_id, handle)",
        "CREATE INDEX IF NOT EXISTS idx_creator_watchlists_user_updated ON creator_watchlists (user_id, updated_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS security_events (
            id BIGSERIAL PRIMARY KEY,
            event_type TEXT NOT NULL,
            severity TEXT NOT NULL DEFAULT 'warn',
            actor_user_id BIGINT,
            client_ip TEXT,
            path TEXT,
            detail TEXT,
            created_at TEXT NOT NULL
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events (created_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS ai_cost_ledger (
            id BIGSERIAL PRIMARY KEY,
            audit_id TEXT,
            user_id BIGINT,
            tier TEXT NOT NULL DEFAULT 'free',
            mode TEXT NOT NULL DEFAULT 'standard',
            model_used TEXT NOT NULL,
            search_provider TEXT NOT NULL DEFAULT 'google_search',
            cache_hit INTEGER NOT NULL DEFAULT 0,
            input_tokens INTEGER NOT NULL DEFAULT 0,
            cached_tokens INTEGER NOT NULL DEFAULT 0,
            output_tokens INTEGER NOT NULL DEFAULT 0,
            audio_seconds DOUBLE PRECISION NOT NULL DEFAULT 0.0,
            estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
            estimated_cost_inr DOUBLE PRECISION NOT NULL DEFAULT 0.0,
            created_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS monthly_usage_counters (
            month_key TEXT NOT NULL,
            scope_key TEXT NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (month_key, scope_key)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS subscriptions (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            provider TEXT NOT NULL,
            external_subscription_id TEXT UNIQUE NOT NULL,
            plan_code TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            current_period_end TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS webhook_events (
            id BIGSERIAL PRIMARY KEY,
            provider TEXT NOT NULL,
            event_id TEXT UNIQUE NOT NULL,
            event_type TEXT NOT NULL,
            processed_at TEXT NOT NULL
        )
        """,
    ]
    for stmt in ddl_statements:
        conn.execute(stmt)
