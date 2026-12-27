"""Online SQLite backup & rollback utility for Verity (WAL-safe, 0o600 permissions)."""

import argparse
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "verity.db"
BACKUP_DIR = BASE_DIR / "backups"


def create_backup(output_path: Path | None = None) -> Path:
    if not DB_PATH.exists():
        raise FileNotFoundError(f"Database not found: {DB_PATH}")
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(BACKUP_DIR, 0o700)  # nosemgrep: python.lang.security.audit.insecure-file-permissions.insecure-file-permissions
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = output_path or (BACKUP_DIR / f"verity_{ts}.db.bak")
    src_conn = sqlite3.connect(str(DB_PATH))
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    os.chmod(dest, 0o600)
    return dest


def restore_backup(backup_path: Path) -> None:
    if not backup_path.exists():
        raise FileNotFoundError(f"Backup not found: {backup_path}")
    src_conn = sqlite3.connect(str(backup_path))
    dst_conn = sqlite3.connect(str(DB_PATH))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    os.chmod(DB_PATH, 0o600)


def main() -> int:
    parser = argparse.ArgumentParser(description="Verity SQLite backup/restore tool")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_bak = sub.add_parser("backup", help="Create a WAL-safe online backup")
    p_bak.add_argument("--out", type=Path, default=None, help="Optional destination path")
    p_res = sub.add_parser("restore", help="Restore database from a backup file")
    p_res.add_argument("backup_file", type=Path, help="Backup file to restore")
    args = parser.parse_args()

    if args.cmd == "backup":
        path = create_backup(args.out)
        print(f"Backup created: {path}")
        return 0
    if args.cmd == "restore":
        restore_backup(args.backup_file)
        print(f"Database restored from: {args.backup_file}")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
