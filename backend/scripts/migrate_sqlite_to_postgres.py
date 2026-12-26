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
from typing import Iterable, Tuple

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


def _sqlite_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def migrate(sqlite_path: Path, *, dry_run: bool = False) -> dict[str, int]:
    if not sqlite_path.exists():
        raise FileNotFoundError(f"SQLite DB not found: {sqlite_path}")
    counts: dict[str, int] = {}
    with sqlite3.connect(str(sqlite_path)) as sconn:
        sconn.row_factory = sqlite3.Row
        if dry_run:
            for src_tbl, dst_tbl, cols in TABLE_MAPPINGS:
                present = _sqlite_columns(sconn, src_tbl)
                if not present:
                    counts[dst_tbl] = 0
                    continue
                cnt = sconn.execute(f"SELECT COUNT(*) FROM {src_tbl}").fetchone()[0]
                counts[dst_tbl] = int(cnt)
            return counts

        from sqlalchemy import text  # type: ignore

        engine = create_direct_sync_engine()
        with engine.begin() as pconn:
            for src_tbl, dst_tbl, cols in TABLE_MAPPINGS:
                present = _sqlite_columns(sconn, src_tbl)
                usable: list[str] = [c for c in cols if c in present]
                if not usable:
                    counts[dst_tbl] = 0
                    continue
                col_list = ", ".join(usable)
                rows: Iterable[sqlite3.Row] = sconn.execute(f"SELECT {col_list} FROM {src_tbl}").fetchall()
                placeholders = ", ".join(f":{c}" for c in usable)
                stmt = text(f"INSERT INTO {dst_tbl} ({col_list}) VALUES ({placeholders}) ON CONFLICT DO NOTHING")
                inserted = 0
                for r in rows:
                    payload = {c: r[c] for c in usable}
                    pconn.execute(stmt, payload)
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
