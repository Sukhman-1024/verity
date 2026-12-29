"""
Dual-port Supabase PostgreSQL database wiring for Verity (SQLAlchemy 2.x async + sync).

Connection split (mandatory):
- DATABASE_URL (Supavisor Transaction Pooler, port 6543): FastAPI HTTP routes ONLY.
  Uses connect_args={"statement_cache_size": 0}, pool_size=5, max_overflow=0,
  pool_pre_ping=True, pool_recycle=300.
- DIRECT_DATABASE_URL (Session Mode / Direct, port 5432): Alembic migrations and
  Procrastinate v3 worker ONLY (LISTEN/NOTIFY and prepared statements require port 5432).
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()
DIRECT_DATABASE_URL = (os.getenv("DIRECT_DATABASE_URL") or "").strip()

API_ENGINE_KWARGS: dict[str, Any] = {
    "connect_args": {"statement_cache_size": 0},
    "pool_size": 5,
    "max_overflow": 0,
    "pool_pre_ping": True,
    "pool_recycle": 300,
}

DIRECT_ENGINE_KWARGS: dict[str, Any] = {
    "pool_size": 2,
    "max_overflow": 2,
    "pool_pre_ping": True,
    "pool_recycle": 300,
}


def normalize_async_pg_url(url: str) -> str:
    clean = (url or "").strip()
    if clean.startswith("postgres://"):
        clean = "postgresql://" + clean[len("postgres://") :]
    if clean.startswith("postgresql://") and "+asyncpg" not in clean:
        clean = clean.replace("postgresql://", "postgresql+asyncpg://", 1)
    return clean


def normalize_sync_pg_url(url: str) -> str:
    clean = (url or "").strip()
    if clean.startswith("postgres://"):
        clean = "postgresql://" + clean[len("postgres://") :]
    if clean.startswith("postgresql+asyncpg://"):
        clean = clean.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)
    elif clean.startswith("postgresql://") and "+psycopg" not in clean:
        clean = clean.replace("postgresql://", "postgresql+psycopg://", 1)
    if clean and "sslmode=" not in clean and "localhost" not in clean and "127.0.0.1" not in clean:
        sep = "&" if "?" in clean else "?"
        clean = f"{clean}{sep}sslmode=require"
    return clean


def is_postgres_configured() -> bool:
    return bool(DATABASE_URL)


def get_api_database_url() -> str:
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not configured (expected Supavisor port 6543).")
    return normalize_async_pg_url(DATABASE_URL)


def get_direct_database_url() -> str:
    target = DIRECT_DATABASE_URL or DATABASE_URL
    if not target:
        raise RuntimeError(
            "DIRECT_DATABASE_URL is not configured (expected Session Mode / direct port 5432)."
        )
    return normalize_sync_pg_url(target)


def create_api_async_engine() -> Any:
    """Create the FastAPI async SQLAlchemy engine pinned to Transaction Pooler (6543)."""
    from sqlalchemy.ext.asyncio import create_async_engine  # type: ignore

    return create_async_engine(get_api_database_url(), **API_ENGINE_KWARGS)


def create_direct_sync_engine() -> Any:
    """Create the direct/session sync engine for Alembic & migrations (5432)."""
    from sqlalchemy import create_engine  # type: ignore

    return create_engine(get_direct_database_url(), **DIRECT_ENGINE_KWARGS)


# Declarative SQLAlchemy 2.x ORM metadata (loaded lazily when sqlalchemy is installed)
Base: Any = None
try:
    from sqlalchemy import (  # type: ignore
        Boolean,
        Column,
        DateTime,
        ForeignKey,
        Integer,
        JSON,
        String,
        Text,
    )
    from sqlalchemy.orm import DeclarativeBase  # type: ignore

    class _Base(DeclarativeBase):
        pass

    Base = _Base

    class User(Base):
        __tablename__ = "users"
        id = Column(Integer, primary_key=True, autoincrement=True)
        email_bidx = Column(String(128), unique=True, nullable=False, index=True)
        email_enc = Column(Text, nullable=False)
        name_enc = Column(Text, nullable=False)
        password_hash = Column(Text, nullable=False)
        plan = Column(String(32), nullable=False, default="free")
        is_verified = Column(Boolean, nullable=False, default=False)
        consent_version = Column(String(64), nullable=True)
        consent_accepted_at = Column(DateTime(timezone=True), nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class SessionRecord(Base):
        __tablename__ = "sessions"
        id = Column(String(128), primary_key=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
        expires_at = Column(DateTime(timezone=True), nullable=False)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class AuditHistory(Base):
        __tablename__ = "audit_history"
        id = Column(Integer, primary_key=True, autoincrement=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
        url_hash = Column(String(128), nullable=False, index=True)
        source_url_enc = Column(Text, nullable=False)
        payload = Column(JSON, nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class CreatorIndex(Base):
        __tablename__ = "creators_index"
        id = Column(Integer, primary_key=True, autoincrement=True)
        platform = Column(String(32), nullable=False, index=True)
        handle = Column(String(128), nullable=False, index=True)
        name = Column(String(255), nullable=False)
        credibility_score = Column(Integer, nullable=False, default=0)
        audited_sample_count = Column(Integer, nullable=False, default=0)
        updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class Campaign(Base):
        __tablename__ = "campaigns"
        id = Column(Integer, primary_key=True, autoincrement=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
        name = Column(String(255), nullable=False)
        client_brand = Column(String(255), nullable=True)
        notes = Column(Text, nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class Watchlist(Base):
        __tablename__ = "watchlists"
        id = Column(Integer, primary_key=True, autoincrement=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
        handle = Column(String(128), nullable=False)
        platform = Column(String(32), nullable=False)
        notes = Column(Text, nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class FeedbackDispute(Base):
        __tablename__ = "feedback"
        id = Column(Integer, primary_key=True, autoincrement=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
        audit_id = Column(String(128), nullable=True)
        target_type = Column(String(64), nullable=False)
        issue_category = Column(String(64), nullable=False)
        note = Column(Text, nullable=True)
        evidence_url = Column(Text, nullable=True)
        status = Column(String(32), nullable=False, default="open")
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class SecurityEvent(Base):
        __tablename__ = "security_events"
        id = Column(Integer, primary_key=True, autoincrement=True)
        event_type = Column(String(80), nullable=False, index=True)
        severity = Column(String(24), nullable=False, default="warn")
        actor_user_id = Column(Integer, nullable=True)
        client_ip = Column(String(64), nullable=True)
        path = Column(String(180), nullable=True)
        detail = Column(String(300), nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class AuditJob(Base):
        __tablename__ = "audit_jobs"
        job_id = Column(String(64), primary_key=True)
        status = Column(String(32), nullable=False, index=True)
        progress = Column(Integer, nullable=False, default=0)
        step_label = Column(String(255), nullable=True)
        result_json = Column(JSON, nullable=True)
        error = Column(Text, nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
        updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class AiCostLedger(Base):
        __tablename__ = "ai_cost_ledger"
        id = Column(Integer, primary_key=True, autoincrement=True)
        audit_id = Column(String(128), nullable=True)
        user_id = Column(Integer, nullable=True)
        tier = Column(String(32), nullable=False, default="free")
        mode = Column(String(32), nullable=False, default="standard")
        model_used = Column(String(128), nullable=False)
        search_provider = Column(String(32), nullable=False, default="google_search")
        cache_hit = Column(Boolean, nullable=False, default=False)
        input_tokens = Column(Integer, nullable=False, default=0)
        cached_tokens = Column(Integer, nullable=False, default=0)
        output_tokens = Column(Integer, nullable=False, default=0)
        audio_seconds = Column(Integer, nullable=False, default=0)
        estimated_cost_usd = Column(String(32), nullable=False, default="0")
        estimated_cost_inr = Column(String(32), nullable=False, default="0")
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class MonthlyUsageCounter(Base):
        __tablename__ = "monthly_usage_counters"
        month_key = Column(String(16), primary_key=True)
        scope_key = Column(String(128), primary_key=True)
        count = Column(Integer, nullable=False, default=0)
        updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class Subscription(Base):
        __tablename__ = "subscriptions"
        id = Column(Integer, primary_key=True, autoincrement=True)
        user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
        provider = Column(String(32), nullable=False)
        external_subscription_id = Column(String(128), unique=True, nullable=False)
        plan_code = Column(String(64), nullable=False)
        status = Column(String(32), nullable=False, default="active")
        current_period_end = Column(DateTime(timezone=True), nullable=True)
        created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
        updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    class WebhookEvent(Base):
        __tablename__ = "webhook_events"
        id = Column(Integer, primary_key=True, autoincrement=True)
        provider = Column(String(32), nullable=False)
        event_id = Column(String(192), unique=True, nullable=False)
        event_type = Column(String(96), nullable=False)
        processed_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

except ImportError:
    pass


def get_target_metadata() -> Optional[Any]:
    return Base.metadata if Base is not None else None
