"""
Idempotent SQLite -> Supabase PostgreSQL data migration script.

Usage:
  DIRECT_DATABASE_URL=postgresql://... python backend/scripts/migrate_sqlite_to_postgres.py --dry-run
  DIRECT_DATABASE_URL=postgresql://... python backend/scripts/migrate_sqlite_to_postgres.py
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path
from typing import Dict, Iterable, Tuple

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from pg_db import create_direct_sync_engine  # noqa: E402

TABLE_MAPPINGS: Tuple[Tuple[str, str, Tuple[str, ...]], ...] = (
    ("users", "users", ("id", "email_bidx", "email_enc", "name_enc", "password_hash", "plan", "is_verified", "consent_version", "consent_accepted_at", "created_at")),
    ("creators_index", "creators_index", ("id", "platform", "handle", "name", "credibility_score", "updated_at")),
    ("campaigns", "campaigns", ("id", "user_id", "name", "client_brand", "notes", "created_at")),
    ("creator_watchlists", "watchlists", ("id", "user_id", "handle", "platform", "notes", "created_at")),
    ("audit_feedback", "feedback", ("id", "user_id", "audit_id", "target_type", "issue_category", "note", "evidence_url", "status", "created_at")),
    ("security_events", "security_events", ("id", "event_type", "severity", "actor_user_id", "client_ip", "path", "detail", "created_at")),
)

# Strictly static SQLite queries keyed by allowlisted source table name (zero f-string SQL)
_SQLITE_TABLE_INFO_SQL: Dict[str, str] = {
    "users": "PRAGMA table_info(users)",
    "creators_index": "PRAGMA table_info(creators_index)",
    "campaigns": "PRAGMA table_info(campaigns)",
    "creator_watchlists": "PRAGMA table_info(creator_watchlists)",
    "audit_feedback": "PRAGMA table_info(audit_feedback)",
    "security_events": "PRAGMA table_info(security_events)",
}

_SQLITE_COUNT_SQL: Dict[str, str] = {
    "users": "SELECT COUNT(*) FROM users",
    "creators_index": "SELECT COUNT(*) FROM creators_index",
    "campaigns": "SELECT COUNT(*) FROM campaigns",
    "creator_watchlists": "SELECT COUNT(*) FROM creator_watchlists",
    "audit_feedback": "SELECT COUNT(*) FROM audit_feedback",
    "security_events": "SELECT COUNT(*) FROM security_events",
}

_SQLITE_SELECT_SQL: Dict[str, str] = {
    "users": "SELECT * FROM users",
    "creators_index": "SELECT * FROM creators_index",
    "campaigns": "SELECT * FROM campaigns",
    "creator_watchlists": "SELECT * FROM creator_watchlists",
    "audit_feedback": "SELECT * FROM audit_feedback",
    "security_events": "SELECT * FROM security_events",
}


def _sqlite_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    info_sql = _SQLITE_TABLE_INFO_SQL.get(table)
    if not info_sql:
        return set()
    return {r[1] for r in conn.execute(info_sql).fetchall()}


def migrate(sqlite_path: Path, *, dry_run: bool = False) -> dict[str, int]:
    if not sqlite_path.exists():
        raise FileNotFoundError(f"SQLite DB not found: {sqlite_path}")
    counts: dict[str, int] = {}
    with sqlite3.connect(str(sqlite_path)) as sconn:
        sconn.row_factory = sqlite3.Row
        if dry_run:
            for src_tbl, dst_tbl, _cols in TABLE_MAPPINGS:
                present = _sqlite_columns(sconn, src_tbl)
                if not present:
                    counts[dst_tbl] = 0
                    continue
                count_sql = _SQLITE_COUNT_SQL[src_tbl]
                cnt = sconn.execute(count_sql).fetchone()[0]
                counts[dst_tbl] = int(cnt)
            return counts

        from sqlalchemy import MetaData, Table  # type: ignore
        from sqlalchemy.dialects.postgresql import insert as pg_insert  # type: ignore

        engine = create_direct_sync_engine()
        metadata = MetaData()
        with engine.begin() as pconn:
            for src_tbl, dst_tbl, cols in TABLE_MAPPINGS:
                present = _sqlite_columns(sconn, src_tbl)
                usable: list[str] = [c for c in cols if c in present]
                if not usable:
                    counts[dst_tbl] = 0
                    continue
                dst_table = Table(dst_tbl, metadata, autoload_with=pconn)
                select_sql = _SQLITE_SELECT_SQL[src_tbl]
                rows: Iterable[sqlite3.Row] = sconn.execute(select_sql).fetchall()
                inserted = 0
                for r in rows:
                    payload = {c: r[c] for c in usable}
                    stmt = pg_insert(dst_table).values(payload).on_conflict_do_nothing()
                    pconn.execute(stmt)
                    inserted += 1
                counts[dst_tbl] = inserted
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate Verity SQLite DB to PostgreSQL.")
    parser.add_argument("--sqlite", default=str(BACKEND_DIR / "verity.db"), help="Path to SQLite DB")
    parser.add_argument("--dry-run", action="store_true", help="Inspect row counts without writing")
    args = parser.parse_args()
    result = migrate(Path(args.sqlite), dry_run=args.dry_run)
    for tbl, cnt in result.items():
        print(f"{tbl}: {cnt} row(s) {'(dry-run)' if args.dry_run else 'migrated'}")


if __name__ == "__main__":
    main()
