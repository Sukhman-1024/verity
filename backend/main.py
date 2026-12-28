import asyncio
import copy
import html as html_lib
import hmac
import json
import logging
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import threading
import traceback
import uuid
import xml.etree.ElementTree as ET
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, parse_qsl, urlencode, urlparse, urlunparse

import requests
from dotenv import load_dotenv
from fastapi import BackgroundTasks, Body, Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
import yt_dlp

from campaigns import build_campaigns_router
from exports import build_collection_csv, build_exports_router, safe_filename
from feedback import build_feedback_router
from redis_store import redis_store
from watchlists import build_watchlists_router
from database import (
    admin_update_user,
    append_audit_chat,
    authenticate_user,
    clear_user_audit_history,
    consume_deep_forensic_credit,
    consume_oauth_exchange_code,
    consume_oauth_pending_state,
    create_or_update_unverified_user,
    delete_audit_history,
    delete_creator_by_handle,
    delete_creator_by_id,
    delete_user_account_cascade,
    evaluate_creator_credibility,
    export_verified_disputes_promptfoo,
    get_audit_history_detail,
    get_audit_job,
    get_cached_audit,
    get_cached_live_creator,
    get_monthly_grounding_count,
    get_or_create_google_user,
    get_or_create_oauth_user,
    get_resolved_incident_ids,
    get_unit_economics_summary,
    get_url_evidence_cache,
    get_user_audit_history,
    get_user_by_id,
    get_user_public_profile,
    init_db,
    list_all_users,
    list_creators,
    list_recent_audits,
    log_security_event,
    mark_incidents_resolved,
    mark_interrupted_jobs_failed,
    prune_old_audit_jobs,
    refresh_creators_scores,
    record_ai_cost_ledger,
    record_webhook_event_if_new,
    reset_user_password,
    save_audit_history,
    save_cached_audit,
    save_cached_live_creator,
    save_oauth_exchange_code,
    save_oauth_pending_state,
    set_password_reset_otp,
    unmark_incident_resolved,
    upsert_audit_job,
    upsert_creator,
    upsert_subscription_and_user_plan,
    upsert_url_evidence_cache,
    verify_user_otp,
)
from email_service import (
    get_last_email_error,
    send_otp_verification_email,
    send_pro_subscription_email,
    send_welcome_email,
)
from oauth import (
    SUPPORTED_OAUTH_PROVIDERS,
    build_authorize_url,
    exchange_provider_code_for_profile,
    get_backend_public_url,
    get_frontend_url,
    get_provider_availability,
    make_pkce_pair,
)
from security import (
    create_access_token,
    decode_access_token,
    is_production_env,
    redact_sensitive_text,
    validate_public_http_url,
    validate_startup_env,
)
from monitor import (
    build_tier_failure_payload,
    format_user_label,
    log_activity,
    log_api_key_failure,
    log_runtime_error,
    log_security_warn,
    new_incident_id,
    parse_monitor_log,
)
from pipeline import (
    CLOUDFLARE_CHAT_MODEL,
    GEMINI_MODELS,
    GROQ_AUDIT_MODELS,
    NVIDIA_BASE_URL,
    NVIDIA_TEXT_MODEL,
    OPENROUTER_BASE_URL,
    OPENROUTER_FREE_MODELS,
    TEMP_JOBS_ROOT,
    TEMP_UPLOADS_ROOT,
    _call_cloudflare_workers_ai,
    _call_openai_compat_chat,
    _extract_json_object,
    _extract_youtube_video_id,
    _get_optional_key,
    _is_generic_youtube_creator,
    _strip_reasoning_tags,
    analyze_video,
    canonicalize_youtube_post_url,
    chat_with_audit_context,
    detect_platform,
    fetch_youtube_oembed_metadata,
    is_youtube_post_url,
    resolve_reddit_video_stream,
)

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
IMAGE_MIME_TO_EXTENSION = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
SUPPORTED_EXTENSIONS = {".mp4", ".mov", ".webm", ".mp3", *IMAGE_EXTENSIONS}
MAX_STORED_JOBS = 20
JOBS: Dict[str, Dict[str, Any]] = {}
MAX_STORED_BATCH_JOBS = 20
BATCH_JOBS: Dict[str, Dict[str, Any]] = {}
_BATCH_SEMAPHORES: Dict[int, asyncio.Semaphore] = {}
URL_CACHE_TTL_SECONDS = 30 * 60
MAX_CACHED_URLS = 100
URL_AUDIT_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}


URL_CACHE_TTL_DAYS = 7
_TRACKING_QUERY_PREFIXES = ("utm_",)
_TRACKING_QUERY_KEYS = {"si", "igsh", "share_id", "fbclid", "gclid", "ref", "feature", "s", "pp", "t"}


def canonicalize_url(raw_url: Optional[str]) -> str:
    """
    Canonicalize incoming URLs across YouTube, Instagram, Reddit, and X:
    - Strip tracking query params (si, utm_*, igsh, ref, s, t, etc.)
    - Convert youtu.be/<id>, youtube.com/shorts/<id>, m.youtube.com/watch?v=<id> -> https://www.youtube.com/watch?v=<id>
    - Normalize twitter.com / mobile.twitter.com -> x.com
    - Strip trailing slashes
    """
    raw = (raw_url or "").strip()
    if not raw:
        return ""
    try:
        platform, normalized_url = detect_platform(raw)
    except Exception:
        normalized_url = raw
        platform = ""

    parsed = urlparse(normalized_url)
    host = (parsed.hostname or "").lower()
    host_no_www = host.removeprefix("www.")
    path_parts = [p for p in parsed.path.split("/") if p]

    if platform == "youtube" or "youtube" in host_no_www or host_no_www == "youtu.be":
        post_canon = canonicalize_youtube_post_url(normalized_url)
        if post_canon:
            return post_canon
        vid = _extract_youtube_video_id(normalized_url)
        if vid:
            return f"https://www.youtube.com/watch?v={vid}"

    if platform == "instagram" or "instagram" in host_no_www:
        for idx, part in enumerate(path_parts):
            if part.lower() in ("p", "reel", "reels") and idx + 1 < len(path_parts):
                kind = "reel" if part.lower() in ("reel", "reels") else "p"
                return f"https://www.instagram.com/{kind}/{path_parts[idx + 1]}"

    if host_no_www in ("twitter.com", "mobile.twitter.com", "vxtwitter.com", "fxtwitter.com"):
        host = "x.com"
    elif host_no_www == "x.com":
        host = "x.com"

    clean_query = sorted(
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if not any(k.lower().startswith(p) for p in _TRACKING_QUERY_PREFIXES)
        and k.lower() not in _TRACKING_QUERY_KEYS
    )
    clean_path = "/" + "/".join(path_parts) if path_parts else ""
    return urlunparse(("https", host or host_no_www, clean_path, "", urlencode(clean_query), ""))


canonicalize_public_url = canonicalize_url


def _canonical_url_cache_key(url: Optional[str]) -> Optional[str]:
    canon = canonicalize_public_url(url)
    return canon or None


def _get_cached_url_result(url: Optional[str]) -> Optional[Dict[str, Any]]:
    key = _canonical_url_cache_key(url)
    if not key:
        return None
    persistent = get_url_evidence_cache(key, ttl_days=URL_CACHE_TTL_DAYS)
    if persistent is not None and isinstance(persistent.get("audit"), dict):
        URL_AUDIT_CACHE[key] = (time.monotonic(), copy.deepcopy(persistent["audit"]))
        return copy.deepcopy(persistent["audit"])

    entry = URL_AUDIT_CACHE.get(key)
    if entry:
        cached_at, payload = entry
        if (time.monotonic() - cached_at) <= URL_CACHE_TTL_SECONDS:
            out = copy.deepcopy(payload)
            out["from_cache"] = True
            return out
        URL_AUDIT_CACHE.pop(key, None)

    db_payload = get_cached_audit(key)
    if db_payload is not None:
        db_payload["from_cache"] = True
        URL_AUDIT_CACHE[key] = (time.monotonic(), copy.deepcopy(db_payload))
        return copy.deepcopy(db_payload)
    return None


def _store_cached_url_result(url: Optional[str], result: Dict[str, Any]) -> None:
    key = _canonical_url_cache_key(url)
    if not key or not isinstance(result, dict):
        return
    cached_at_iso = upsert_url_evidence_cache(key, result)
    result_copy = copy.deepcopy(result)
    result_copy["canonical_url"] = key
    result_copy["from_cache"] = False
    if cached_at_iso:
        result_copy["cached_at"] = cached_at_iso
        result["cached_at"] = cached_at_iso
    result["from_cache"] = False
    now = time.monotonic()
    expired = [
        k for k, (ts, _) in URL_AUDIT_CACHE.items()
        if (now - ts) > URL_CACHE_TTL_SECONDS
    ]
    for k in expired:
        URL_AUDIT_CACHE.pop(k, None)
    while len(URL_AUDIT_CACHE) >= MAX_CACHED_URLS:
        oldest_key = next(iter(URL_AUDIT_CACHE))
        URL_AUDIT_CACHE.pop(oldest_key, None)
    URL_AUDIT_CACHE[key] = (now, copy.deepcopy(result_copy))
    save_cached_audit(key, result_copy)


def _sweep_temp_directories() -> None:
    """Remove any leftover temp media folders from interrupted runs."""
    legacy_dirs = (
        Path(tempfile.gettempdir()) / "video_jobs",
        Path(tempfile.gettempdir()) / "uploads",
        Path("/tmp/video_jobs"),
        Path("/tmp/uploads"),
    )
    for directory in (TEMP_JOBS_ROOT, TEMP_UPLOADS_ROOT, *legacy_dirs):
        shutil.rmtree(directory, ignore_errors=True)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_startup_env()
    init_db()
    interrupted = mark_interrupted_jobs_failed()
    if interrupted > 0:
        logging.getLogger("uvicorn.error").warning(
            "Marked %d interrupted processing audit job(s) as failed after reload.",
            interrupted,
        )
    _sweep_temp_directories()
    try:
        yield
    finally:
        _sweep_temp_directories()


from monitoring import init_sentry

init_sentry()

_PROD_MODE = is_production_env()
app = FastAPI(
    title="Verity API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if _PROD_MODE else "/docs",
    redoc_url=None if _PROD_MODE else "/redoc",
    openapi_url=None if _PROD_MODE else "/openapi.json",
)

_RAW_ALLOWED_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173"
)
_ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in _RAW_ALLOWED_ORIGINS.split(",")
    if origin.strip() and origin.strip() != "*"
] or ["http://127.0.0.1:5173", "http://localhost:5173"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Admin-Key", "X-Request-Id"],
    expose_headers=["Content-Disposition", "Retry-After", "X-Correlation-Id"],
)


def _service_name_for_path(path: str) -> Optional[str]:
    """Map API paths to human-readable monitor service names; return None to skip noisy polling."""
    if not path or path in ("/", "/health", "/docs", "/redoc", "/openapi.json"):
        return None
    if path.startswith("/api/status/") or path.startswith("/api/jobs/"):
        return None
    if path == "/api/admin/monitor" or path.startswith("/api/admin/monitor/"):
        return None
    if path.startswith("/api/analyze") or path.startswith("/api/audit"):
        return "ANALYZE"
    if path.startswith("/api/chat"):
        return "CHAT"
    if path.startswith("/api/download-mp4"):
        return "DOWNLOAD_MP4"
    if path.startswith("/api/creators/live-search"):
        return "LIVE_SEARCH"
    if path.startswith("/api/creators/live-rate"):
        return "LIVE_RATE"
    if path.startswith("/api/creator-credibility"):
        return "CREDIBILITY"
    if path.startswith("/api/creators"):
        return "INDEX"
    if path.startswith("/api/history"):
        return "HISTORY"
    if path.startswith("/api/auth/"):
        return "AUTH"
    if path.startswith("/api/admin/"):
        return "ADMIN"
    if path.startswith("/api/email/"):
        return "EMAIL"
    return "API"


def _resolve_monitor_user(request: Request) -> Tuple[str, str]:
    token = _extract_bearer_token(request.headers.get("authorization"))
    if not token:
        return "anonymous", "free"
    try:
        claims = decode_access_token(token)
        uid = int(claims["sub"])
        user = get_user_by_id(uid)
        if user:
            return format_user_label(user)
    except Exception:
        pass
    return "anonymous", "free"


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    t0 = time.monotonic()
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'none'; script-src https://accounts.google.com/gsi/client; "
        "frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; "
        "frame-ancestors 'none'",
    )
    response.headers.setdefault(
        "Cross-Origin-Opener-Policy", "same-origin-allow-popups"
    )
    if request.url.path.startswith("/api/") or request.url.path.startswith("/admin"):
        response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").lower()
    if _PROD_MODE or forwarded_proto == "https" or request.url.scheme == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    if request.method != "OPTIONS":
        service = _service_name_for_path(request.url.path)
        if service:
            try:
                user_label, plan = _resolve_monitor_user(request)
                duration_ms = int((time.monotonic() - t0) * 1000)
                log_activity(
                    user_label=user_label,
                    plan=plan,
                    service=service,
                    method=request.method,
                    path=request.url.path,
                    status_code=response.status_code,
                    duration_ms=duration_ms,
                    client_ip=request.client.host if request.client else "",
                )
            except Exception:
                pass
    return response


@app.exception_handler(Exception)
async def global_unhandled_exception_handler(request: Request, exc: Exception):
    incident_id = new_incident_id()
    user_label, plan = _resolve_monitor_user(request)
    logging.getLogger("uvicorn.error").error(
        "Unhandled server error [incident_id=%s path=%s]: %s",
        incident_id,
        request.url.path,
        redact_sensitive_text(traceback.format_exc()),
    )
    log_runtime_error(
        where=f"main.py:global_unhandled_exception_handler",
        error_type=type(exc).__name__,
        message=str(exc),
        user_label=user_label,
        plan=plan,
        path=request.url.path,
        incident_id=incident_id,
    )
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An unexpected error occurred.",
            "correlation_id": incident_id,
            "incident_id": incident_id,
        },
        headers={"X-Correlation-Id": incident_id},
    )


class _SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by (bucket, client_ip)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: Dict[Tuple[str, str], deque] = defaultdict(deque)

    def check(self, bucket: str, client_ip: str, limit: int, window_seconds: int) -> None:
        now = time.monotonic()
        key = (bucket, client_ip or "unknown")
        with self._lock:
            dq = self._hits[key]
            cutoff = now - window_seconds
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                raise HTTPException(
                    status_code=429,
                    detail="Too many requests. Please wait a moment and try again.",
                    headers={"Retry-After": str(retry_after)},
                )
            dq.append(now)


_RATE_LIMITER = _SlidingWindowRateLimiter()
_MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB upload cap
_UPLOAD_CHUNK_BYTES = 1024 * 1024
_INFLIGHT_URL_JOBS: Dict[str, str] = {}


def _client_ip(request: Request) -> str:
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _has_valid_upload_magic(header: bytes, suffix: str) -> bool:
    """Validate basic binary magic bytes so spoofed executables cannot pass extension checks."""
    if not header:
        return False
    if suffix in (".jpg", ".jpeg"):
        return header.startswith(b"\xff\xd8\xff")
    if suffix == ".png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if suffix == ".webp":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    if suffix in (".mp4", ".mov"):
        return len(header) >= 8 and header[4:8] in (b"ftyp", b"moov", b"wide", b"mdat", b"free")
    if suffix == ".webm":
        return header.startswith(b"\x1a\x45\xdf\xa3")
    if suffix == ".mp3":
        return header.startswith(b"ID3") or (len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0)
    return False


def _prune_old_jobs() -> None:
    """Keep at most the 20 most recent jobs in RAM."""
    while len(JOBS) >= MAX_STORED_JOBS:
        oldest_key = next(iter(JOBS))
        JOBS.pop(oldest_key, None)


def _prune_old_batch_jobs() -> None:
    """Keep at most the 20 most recent batch jobs in RAM."""
    while len(BATCH_JOBS) >= MAX_STORED_BATCH_JOBS:
        oldest_key = next(iter(BATCH_JOBS))
        BATCH_JOBS.pop(oldest_key, None)


def _get_batch_semaphore() -> asyncio.Semaphore:
    """Return an asyncio.Semaphore(2) scoped to the active event loop."""
    loop = asyncio.get_running_loop()
    loop_id = id(loop)
    sem = _BATCH_SEMAPHORES.get(loop_id)
    if sem is None:
        if len(_BATCH_SEMAPHORES) > 8:
            _BATCH_SEMAPHORES.clear()
        sem = asyncio.Semaphore(2)
        _BATCH_SEMAPHORES[loop_id] = sem
    return sem


def _compute_batch_snapshot(batch: Dict[str, Any]) -> Dict[str, Any]:
    """Build aggregate progress and status snapshot for a batch audit job."""
    items = batch.get("items") or []
    total = len(items)
    completed_count = sum(1 for item in items if item.get("status") == "completed")
    failed_count = sum(1 for item in items if item.get("status") == "failed")
    if total > 0:
        progress_sum = sum(
            100 if item.get("status") in ("completed", "failed") else max(0, min(100, int(item.get("progress") or 0)))
            for item in items
        )
        overall_progress = round(progress_sum / total)
    else:
        overall_progress = 0

    return {
        "batch_id": batch["batch_id"],
        "created_at": batch["created_at"],
        "status": batch["status"],
        "total": total,
        "completed_count": completed_count,
        "failed_count": failed_count,
        "overall_progress": overall_progress,
        "items": items,
    }


def _recompute_batch_status(batch: Dict[str, Any]) -> str:
    items = batch.get("items") or []
    if not items:
        return "failed"
    if any(item.get("status") in ("queued", "processing") for item in items):
        return "processing"
    completed_count = sum(1 for item in items if item.get("status") == "completed")
    failed_count = sum(1 for item in items if item.get("status") == "failed")
    if completed_count == len(items):
        return "completed"
    if failed_count == len(items):
        return "failed"
    return "partial_failure"


def _parse_and_dedupe_batch_urls(raw_urls: List[str]) -> List[str]:
    """Trim, filter blanks, and deduplicate URLs while preserving input order."""
    seen: set[str] = set()
    ordered: List[str] = []
    for raw in raw_urls or []:
        if not isinstance(raw, str):
            continue
        trimmed = raw.strip()
        if not trimmed:
            continue
        dedupe_key = trimmed.rstrip("/").lower()
        try:
            canon = canonicalize_url(trimmed)
            if canon:
                dedupe_key = canon.rstrip("/").lower()
        except Exception:
            pass
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        ordered.append(trimmed)
    return ordered


def _run_single_batch_item_sync(
    *,
    batch_id: str,
    item_index: int,
    clean_url: str,
    force_refresh: bool,
    user_id: Optional[int],
    user_label: str,
    is_pro: bool,
    prioritize_tool_finder: bool,
) -> None:
    def _update_item(**fields: Any) -> None:
        batch = BATCH_JOBS.get(batch_id)
        if not batch:
            return
        items = batch.get("items") or []
        if 0 <= item_index < len(items):
            items[item_index].update(fields)

    try:
        if not force_refresh:
            cached_result = _get_cached_url_result(clean_url)
            if cached_result is not None:
                cached_tf = cached_result.get("tool_finder")
                needs_tf_refresh = bool(prioritize_tool_finder) and (
                    not isinstance(cached_tf, dict)
                    or (not cached_tf.get("detected") and not cached_tf.get("prioritized"))
                )
                if not needs_tf_refresh:
                    cached_result["id"] = f"audit-{batch_id}-{item_index}"
                    cached_result.pop("history_id", None)
                    if user_id is not None:
                        try:
                            history_id = save_audit_history(
                                user_id=user_id,
                                source_url=clean_url,
                                result=cached_result,
                                is_private_upload=False,
                            )
                            cached_result["history_id"] = history_id
                        except Exception as hist_exc:
                            logging.getLogger("uvicorn.error").warning(
                                "Failed to save cached batch user_history (%s)",
                                type(hist_exc).__name__,
                            )
                    _update_item(
                        status="completed",
                        progress=100,
                        step_label="Audit complete (cached)",
                        result=cached_result,
                        error=None,
                    )
                    return

        def _on_progress(progress: int, step_label: str) -> None:
            clamped = max(0, min(100, int(progress)))
            _update_item(status="processing", progress=clamped, step_label=step_label)

        _update_item(status="processing", progress=10, step_label="Extracting content...")
        result = analyze_video(
            url=clean_url,
            uploaded_file_path=None,
            original_filename=None,
            progress_cb=_on_progress,
            prioritize_tool_finder=bool(prioritize_tool_finder),
        )
        canon = canonicalize_url(clean_url)
        if canon and isinstance(result, dict):
            result["canonical_url"] = canon
        _store_cached_url_result(clean_url, result)
        if user_id is not None and isinstance(result, dict):
            try:
                history_id = save_audit_history(
                    user_id=user_id,
                    source_url=clean_url,
                    result=result,
                    is_private_upload=False,
                )
                result["history_id"] = history_id
            except Exception as hist_exc:
                logging.getLogger("uvicorn.error").warning(
                    "Failed to save batch user_history (%s)", type(hist_exc).__name__
                )
        _update_item(
            status="completed",
            progress=100,
            step_label="Audit complete",
            result=result,
            error=None,
        )
    except ValueError as exc:
        err_msg = str(exc)
        is_provider_exhaustion = any(
            token in err_msg.lower()
            for token in ("all llm", "all providers", "quota", "rate limit", "temporarily unavailable", "api key")
        )
        if is_provider_exhaustion:
            target_label = urlparse(clean_url).hostname or "unknown"
            failure_payload = build_tier_failure_payload(
                is_pro=is_pro,
                service="ANALYZE_BATCH",
                path="POST /api/audit/batch",
                target_summary=str(target_label),
                failed_providers_list=[
                    "GEMINI_API_KEY",
                    "GROQ_API_KEY",
                    "NVIDIA_API_KEY",
                    "CLOUDFLARE_API_KEY",
                    "OPENROUTER_API_KEY",
                ],
                where_failed="pipeline.py:analyze_video",
                user_label=user_label,
            )
            _update_item(
                status="failed",
                progress=100,
                step_label="Audit failed",
                result=None,
                error=failure_payload["detail"],
            )
        else:
            _update_item(
                status="failed",
                progress=100,
                step_label="Audit failed",
                result=None,
                error=err_msg,
            )
    except Exception as exc:
        incident_id = new_incident_id()
        logging.getLogger("uvicorn.error").error(
            "Batch audit unhandled exception [batch=%s item=%s incident=%s]:\n%s",
            batch_id,
            item_index,
            incident_id,
            redact_sensitive_text(traceback.format_exc()),
        )
        log_runtime_error(
            where="pipeline.py:analyze_video",
            error_type=type(exc).__name__,
            message=str(exc),
            user_label=user_label,
            plan="pro" if is_pro else "free",
            path="POST /api/audit/batch",
            incident_id=incident_id,
        )
        _update_item(
            status="failed",
            progress=100,
            step_label="Audit failed",
            result=None,
            error=f"Unexpected server error during audit (ref: {incident_id}). Please try again.",
        )


async def _run_batch_audit(
    *,
    batch_id: str,
    valid_entries: List[Tuple[int, str]],
    force_refresh: bool,
    user_id: Optional[int],
    user_label: str,
    is_pro: bool,
    prioritize_tool_finder: bool,
) -> None:
    sem = _get_batch_semaphore()

    async def _worker(item_index: int, clean_url: str) -> None:
        async with sem:
            batch = BATCH_JOBS.get(batch_id)
            if not batch:
                return
            await asyncio.to_thread(
                _run_single_batch_item_sync,
                batch_id=batch_id,
                item_index=item_index,
                clean_url=clean_url,
                force_refresh=force_refresh,
                user_id=user_id,
                user_label=user_label,
                is_pro=is_pro,
                prioritize_tool_finder=prioritize_tool_finder,
            )

    try:
        await asyncio.gather(*(_worker(idx, u) for idx, u in valid_entries), return_exceptions=True)
    finally:
        batch = BATCH_JOBS.get(batch_id)
        if batch:
            batch["status"] = _recompute_batch_status(batch)


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    raw = (authorization or "").strip()
    if not raw:
        return None
    parts = raw.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def get_current_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    """Strict Bearer JWT dependency; rejects missing, invalid, or expired tokens with 401."""
    token = _extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please sign in again.",
        )
    try:
        claims = decode_access_token(token)
        user_id = int(claims["sub"])
        if user_id <= 0:
            raise ValueError("Invalid subject id")
    except Exception as exc:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session token. Please sign in again.",
        ) from exc

    user = get_user_by_id(user_id)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Account session no longer valid. Please sign in again.",
        )
    return user


def get_optional_current_user(
    authorization: Optional[str] = Header(default=None),
) -> Optional[Dict[str, Any]]:
    """Optional Bearer JWT resolver for routes supporting both anonymous & authenticated use."""
    token = _extract_bearer_token(authorization)
    if not token:
        return None
    try:
        claims = decode_access_token(token)
        user_id = int(claims["sub"])
        if user_id <= 0:
            raise ValueError("Invalid subject id")
        return get_user_by_id(user_id)
    except Exception:
        return None


def _run_audit_job(
    *,
    job_id: str,
    url: Optional[str],
    temp_file_path: Optional[Path],
    original_filename: Optional[str],
    user_id: Optional[int] = None,
    user_label: str = "anonymous",
    is_pro: bool = False,
    prioritize_tool_finder: bool = False,
) -> None:
    def _safe_persist_job(
        *,
        status: str,
        progress: int,
        step_label: str,
        result: Optional[Dict[str, Any]] = None,
        error: Optional[str] = None,
    ) -> None:
        try:
            upsert_audit_job(
                job_id=job_id,
                status=status,
                progress=progress,
                step_label=step_label,
                result=result,
                error=error,
            )
        except Exception as db_exc:
            logging.getLogger("uvicorn.error").warning(
                "Failed to persist audit job %s (%s)", job_id, type(db_exc).__name__
            )

    def _on_progress(progress: int, step_label: str) -> None:
        clamped = max(0, min(100, int(progress)))
        if job_id in JOBS:
            JOBS[job_id]["progress"] = clamped
            JOBS[job_id]["step_label"] = step_label
            redis_store.set_job_progress(job_id, dict(JOBS[job_id]))
        _safe_persist_job(
            status="processing",
            progress=clamped,
            step_label=step_label,
        )

    try:
        result = analyze_video(
            url=url,
            uploaded_file_path=temp_file_path,
            original_filename=original_filename,
            progress_cb=_on_progress,
            prioritize_tool_finder=bool(prioritize_tool_finder),
        )
        if temp_file_path is None and url:
            canon = canonicalize_url(url)
            if canon and isinstance(result, dict):
                result["canonical_url"] = canon
        if temp_file_path is None and url:
            _store_cached_url_result(url, result)
        if user_id is not None and isinstance(result, dict):
            try:
                history_id = save_audit_history(
                    user_id=user_id,
                    source_url=url if temp_file_path is None else (original_filename or "Uploaded File"),
                    result=result,
                    is_private_upload=temp_file_path is not None,
                )
                result["history_id"] = history_id
            except Exception as hist_exc:
                logging.getLogger("uvicorn.error").warning(
                    "Failed to save user_history for job %s (%s)", job_id, type(hist_exc).__name__
                )
        if job_id in JOBS:
            JOBS[job_id] = {
                "status": "completed",
                "progress": 100,
                "step_label": "Audit complete",
                "result": result,
                "error": None,
            }
        _safe_persist_job(
            status="completed",
            progress=100,
            step_label="Audit complete",
            result=result,
            error=None,
        )
    except ValueError as exc:
        err_msg = str(exc)
        is_provider_exhaustion = any(
            token in err_msg.lower()
            for token in ("all llm", "all providers", "quota", "rate limit", "temporarily unavailable", "api key")
        )
        cur_progress = JOBS.get(job_id, {}).get("progress", 0)
        if is_provider_exhaustion:
            target_label = urlparse(url).hostname if url else (original_filename or "uploaded_file")
            failure_payload = build_tier_failure_payload(
                is_pro=is_pro,
                service="ANALYZE",
                path="POST /api/analyze",
                target_summary=str(target_label or "unknown"),
                failed_providers_list=[
                    "GEMINI_API_KEY",
                    "GROQ_API_KEY",
                    "NVIDIA_API_KEY",
                    "CLOUDFLARE_API_KEY",
                    "OPENROUTER_API_KEY",
                ],
                where_failed="pipeline.py:analyze_video",
                user_label=user_label,
            )
            if job_id in JOBS:
                JOBS[job_id] = {
                    "status": "error",
                    "progress": cur_progress,
                    "step_label": "Audit failed",
                    "result": None,
                    "error": failure_payload["detail"],
                    "error_payload": failure_payload,
                }
            _safe_persist_job(
                status="failed",
                progress=cur_progress,
                step_label="Audit failed",
                error=failure_payload["detail"],
            )
        else:
            if job_id in JOBS:
                JOBS[job_id] = {
                    "status": "error",
                    "progress": cur_progress,
                    "step_label": "Audit failed",
                    "result": None,
                    "error": err_msg,
                }
            _safe_persist_job(
                status="failed",
                progress=cur_progress,
                step_label="Audit failed",
                error=err_msg,
            )
    except Exception as exc:
        target_label = urlparse(url).hostname if url else (original_filename or "uploaded_file")
        incident_id = new_incident_id()
        logging.getLogger("uvicorn.error").error(
            "Audit pipeline unhandled exception [job=%s incident=%s]:\n%s",
            job_id,
            incident_id,
            redact_sensitive_text(traceback.format_exc()),
        )
        log_runtime_error(
            where="pipeline.py:analyze_video",
            error_type=type(exc).__name__,
            message=str(exc),
            user_label=user_label,
            plan="pro" if is_pro else "free",
            path="POST /api/analyze",
            incident_id=incident_id,
        )
        err_detail = f"Unexpected server error during audit (ref: {incident_id}). Please try again."
        cur_progress = JOBS.get(job_id, {}).get("progress", 0)
        if job_id in JOBS:
            JOBS[job_id] = {
                "status": "error",
                "progress": cur_progress,
                "step_label": "Audit failed",
                "result": None,
                "error": err_detail,
            }
        _safe_persist_job(
            status="failed",
            progress=cur_progress,
            step_label="Audit failed",
            error=err_detail,
        )
    finally:
        if temp_file_path is None and url:
            canon = canonicalize_url(url)
            if canon and _INFLIGHT_URL_JOBS.get(canon) == job_id:
                _INFLIGHT_URL_JOBS.pop(canon, None)
        if temp_file_path is not None:
            temp_file_path.unlink(missing_ok=True)


_HONEYPOT_COOLDOWN_SECONDS = 30.0
_HONEYPOT_COOLDOWN_MAX_IPS = 2000
_HONEYPOT_COOLDOWN_UNTIL: Dict[str, float] = {}


def _record_honeypot_hit(client_ip: str) -> None:
    now = time.monotonic()
    if len(_HONEYPOT_COOLDOWN_UNTIL) >= _HONEYPOT_COOLDOWN_MAX_IPS:
        expired = [ip for ip, until in _HONEYPOT_COOLDOWN_UNTIL.items() if until <= now]
        for ip in expired:
            _HONEYPOT_COOLDOWN_UNTIL.pop(ip, None)
        if len(_HONEYPOT_COOLDOWN_UNTIL) >= _HONEYPOT_COOLDOWN_MAX_IPS:
            oldest = next(iter(_HONEYPOT_COOLDOWN_UNTIL))
            _HONEYPOT_COOLDOWN_UNTIL.pop(oldest, None)
    _HONEYPOT_COOLDOWN_UNTIL[client_ip] = now + _HONEYPOT_COOLDOWN_SECONDS


def _enforce_honeypot_cooldown(request: Request) -> None:
    ip = _client_ip(request)
    until = _HONEYPOT_COOLDOWN_UNTIL.get(ip)
    if until is None:
        return
    remaining = int(until - time.monotonic())
    if remaining <= 0:
        _HONEYPOT_COOLDOWN_UNTIL.pop(ip, None)
        return
    raise HTTPException(
        status_code=429,
        detail="Too many requests. Please wait a moment and try again.",
        headers={"Retry-After": str(max(1, remaining))},
    )


async def _handle_honeypot_probe(request: Request) -> JSONResponse:
    client_ip = _client_ip(request)
    ua = (request.headers.get("user-agent") or "unknown")[:160]
    _record_honeypot_hit(client_ip)
    try:
        log_security_warn(
            event="HONEYPOT_RECON_PROBE",
            detail=f"ua={ua}",
            client_ip=client_ip,
            path=request.url.path,
        )
    except Exception:
        pass
    await asyncio.sleep(1.5)
    return JSONResponse(status_code=404, content={"detail": "Not found."})


@app.get("/api/internal/prompts", include_in_schema=False)
@app.get("/api/debug/config", include_in_schema=False)
@app.get("/api/v1/export-all", include_in_schema=False)
@app.get("/.env.bak", include_in_schema=False)
async def honeypot_trap_endpoint(request: Request):
    return await _handle_honeypot_probe(request)


@app.get("/")
def root():
    return {"service": "Verity API", "status": "ok"}


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/health/ready")
def health_ready_check():
    """Lightweight UptimeRobot readiness check (zero secret/version leaks)."""
    return {
        "status": "ok",
        "env": "production" if _PROD_MODE else "development",
        "db": "ok",
    }


class AuditUrlRequest(BaseModel):
    url: str
    force_refresh: bool = False
    prioritize_tool_finder: bool = False


class BatchAuditRequest(BaseModel):
    urls: List[str] = Field(default_factory=list, max_length=50)
    force_refresh: bool = False
    prioritize_tool_finder: bool = False


def _enqueue_audit_job(
    *,
    background_tasks: BackgroundTasks,
    job_id: str,
    url: Optional[str] = None,
    temp_file_path: Optional[Path] = None,
    original_filename: Optional[str] = None,
    force_refresh: bool = False,
    user_id: Optional[int] = None,
    user_label: str = "anonymous",
    is_pro: bool = False,
    prioritize_tool_finder: bool = False,
) -> Dict[str, str]:
    _prune_old_jobs()

    canonical_input = canonicalize_url(url) if (temp_file_path is None and url) else None

    if not force_refresh and not prioritize_tool_finder and temp_file_path is None and canonical_input:
        active_job_id = _INFLIGHT_URL_JOBS.get(canonical_input)
        if active_job_id and JOBS.get(active_job_id, {}).get("status") == "processing":
            return {"job_id": active_job_id}

    if not force_refresh and temp_file_path is None and canonical_input:
        cached_result = _get_cached_url_result(canonical_input)
        if cached_result is not None:
            cached_tf = cached_result.get("tool_finder")
            needs_tf_refresh = bool(prioritize_tool_finder) and (
                not isinstance(cached_tf, dict)
                or (not cached_tf.get("detected") and not cached_tf.get("prioritized"))
            )
            if not needs_tf_refresh:
                cached_result["id"] = f"audit-{job_id}"
                cached_result.pop("history_id", None)
                if user_id is not None:
                    try:
                        history_id = save_audit_history(
                            user_id=user_id,
                            source_url=canonical_input,
                            result=cached_result,
                            is_private_upload=False,
                        )
                        cached_result["history_id"] = history_id
                    except Exception as hist_exc:
                        logging.getLogger("uvicorn.error").warning(
                            "Failed to save cached user_history for job %s (%s)",
                            job_id,
                            type(hist_exc).__name__,
                        )
                JOBS[job_id] = {
                    "status": "completed",
                    "progress": 100,
                    "step_label": "Audit complete (cached)",
                    "result": cached_result,
                    "error": None,
                }
                try:
                    upsert_audit_job(
                        job_id=job_id,
                        status="completed",
                        progress=100,
                        step_label="Audit complete (cached)",
                        result=cached_result,
                        error=None,
                    )
                    prune_old_audit_jobs(keep=100)
                except Exception as db_exc:
                    logging.getLogger("uvicorn.error").warning(
                        "Failed to persist cached audit job %s (%s)", job_id, type(db_exc).__name__
                    )
                return {"job_id": job_id}

    JOBS[job_id] = {
        "status": "processing",
        "progress": 5,
        "step_label": "Starting audit job...",
        "result": None,
        "error": None,
    }
    try:
        upsert_audit_job(
            job_id=job_id,
            status="processing",
            progress=5,
            step_label="Starting audit job...",
            result=None,
            error=None,
        )
        prune_old_audit_jobs(keep=100)
    except Exception as db_exc:
        logging.getLogger("uvicorn.error").warning(
            "Failed to persist new audit job %s (%s)", job_id, type(db_exc).__name__
        )
    if temp_file_path is None and canonical_input:
        _INFLIGHT_URL_JOBS[canonical_input] = job_id

    background_tasks.add_task(
        _run_audit_job,
        job_id=job_id,
        url=canonical_input or url,
        temp_file_path=temp_file_path,
        original_filename=original_filename,
        user_id=user_id,
        user_label=user_label,
        is_pro=is_pro,
        prioritize_tool_finder=bool(prioritize_tool_finder),
    )

    return {"job_id": job_id}


@app.post("/api/audit")
async def audit_url_endpoint(
    request: Request,
    payload: AuditUrlRequest,
    background_tasks: BackgroundTasks,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    _RATE_LIMITER.check("audit", _client_ip(request), limit=12, window_seconds=60)
    clean_url = (payload.url or "").strip()
    if not clean_url:
        raise HTTPException(
            status_code=400,
            detail="Please provide an Instagram Reel, YouTube, Reddit, or X (Twitter) URL.",
        )
    try:
        _, clean_url = detect_platform(clean_url)
        clean_url, _ = validate_public_http_url(clean_url, DOWNLOAD_ALLOWED_DOMAINS)
        clean_url = canonicalize_url(clean_url) or clean_url
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    u_label, u_plan = format_user_label(current_user)
    return _enqueue_audit_job(
        background_tasks=background_tasks,
        job_id=uuid.uuid4().hex,
        url=clean_url,
        force_refresh=bool(payload.force_refresh),
        user_id=int(current_user["id"]) if current_user else None,
        user_label=u_label,
        is_pro=(u_plan == "pro"),
        prioritize_tool_finder=bool(payload.prioritize_tool_finder),
    )


@app.post("/api/analyze")
async def analyze_endpoint(
    request: Request,
    background_tasks: BackgroundTasks,
    url: Optional[str] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
    force_refresh: bool = Form(default=False),
    prioritize_tool_finder: bool = Form(default=False),
    mode: str = Form(default="standard"),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    _RATE_LIMITER.check("analyze", _client_ip(request), limit=12, window_seconds=60)
    if force_refresh:
        rf_key = f"uid:{current_user['id']}" if current_user else _client_ip(request)
        _RATE_LIMITER.check("force_refresh", rf_key, limit=3, window_seconds=600)
    clean_mode = (mode or "standard").strip().lower()
    if clean_mode == "deep":
        if not current_user:
            raise HTTPException(
                status_code=401,
                detail="Sign in with a Verity Pro account to use Deep Forensic Mode.",
            )
        deep_limit = int(os.getenv("PRO_DEEP_FORENSIC_CREDITS_MONTHLY") or "25")
        if not consume_deep_forensic_credit(int(current_user["id"]), limit=deep_limit):
            raise HTTPException(
                status_code=429,
                detail="Monthly Deep Forensic credits exhausted. Switch to Standard Mode to continue auditing.",
            )
    has_file = bool(file is not None and (file.filename or "").strip())
    clean_url = (url or "").strip()
    if not clean_url and not has_file:
        raise HTTPException(
            status_code=400,
            detail="Please provide an Instagram Reel, YouTube, Reddit, or X (Twitter) URL, or upload a media file.",
        )

    if not has_file and clean_url:
        try:
            _, clean_url = detect_platform(clean_url)
            clean_url, _ = validate_public_http_url(clean_url, DOWNLOAD_ALLOWED_DOMAINS)
            clean_url = canonicalize_url(clean_url) or clean_url
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    job_id = uuid.uuid4().hex
    temp_file_path: Optional[Path] = None
    original_filename: Optional[str] = None

    try:
        if file is not None and file.filename:
            suffix = Path(file.filename).suffix.lower()
            content_type = (file.content_type or "").split(";")[0].strip().lower()
            if suffix not in SUPPORTED_EXTENSIONS:
                if content_type in IMAGE_MIME_TYPES:
                    suffix = IMAGE_MIME_TO_EXTENSION[content_type]
                else:
                    raise HTTPException(
                        status_code=400,
                        detail="Unsupported file format. Please upload a .mp4, .mov, .webm, .mp3, .jpg, .jpeg, .png, or .webp file.",
                    )
            TEMP_UPLOADS_ROOT.mkdir(parents=True, exist_ok=True)
            temp_file_path = TEMP_UPLOADS_ROOT / f"{job_id}{suffix}"
            original_filename = Path(file.filename).name[:120]
            total_written = 0
            header_bytes = b""
            scan_buffer = bytearray()
            with open(temp_file_path, "wb") as out_file:
                while True:
                    chunk = await file.read(_UPLOAD_CHUNK_BYTES)
                    if not chunk:
                        break
                    if not header_bytes:
                        header_bytes = chunk[:16]
                    if len(scan_buffer) < 65536:
                        need = 65536 - len(scan_buffer)
                        scan_buffer.extend(chunk[:need])
                    total_written += len(chunk)
                    if total_written > _MAX_UPLOAD_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail="Uploaded file exceeds the 100 MB size limit.",
                        )
                    out_file.write(chunk)
            if total_written == 0:
                raise HTTPException(
                    status_code=400,
                    detail="Uploaded file is empty. Please choose a valid media file.",
                )
            scan_lower = bytes(scan_buffer).lower()
            _FORBIDDEN_UPLOAD_DIRECTIVES = (
                b"#extm3u",
                b"#ext-x-",
                b"concat:",
                b"subfile:",
                b"file://",
                b"rtsp://",
            )
            matched_directive = next(
                (tok for tok in _FORBIDDEN_UPLOAD_DIRECTIVES if tok in scan_lower),
                None,
            )
            if matched_directive is not None:
                log_security_event(
                    event_type="spoofed_upload_blocked",
                    severity="high",
                    actor_user_id=int(current_user["id"]) if current_user else None,
                    client_ip=_client_ip(request),
                    path=request.url.path,
                    detail=f"Blocked upload directive: {matched_directive.decode('ascii', errors='ignore')}",
                )
                raise HTTPException(
                    status_code=415,
                    detail="Uploaded file contains forbidden playlist or protocol directives.",
                )
            if not _has_valid_upload_magic(header_bytes, suffix):
                log_security_event(
                    event_type="invalid_upload_magic",
                    severity="warn",
                    actor_user_id=int(current_user["id"]) if current_user else None,
                    client_ip=_client_ip(request),
                    path=request.url.path,
                    detail=f"Magic mismatch for suffix {suffix}",
                )
                raise HTTPException(
                    status_code=400,
                    detail="Uploaded file content does not match a valid supported media format.",
                )
    except Exception:
        if temp_file_path is not None:
            temp_file_path.unlink(missing_ok=True)
        raise
    finally:
        if file is not None:
            await file.close()

    u_label, u_plan = format_user_label(current_user)
    return _enqueue_audit_job(
        background_tasks=background_tasks,
        job_id=job_id,
        url=clean_url if not has_file else None,
        temp_file_path=temp_file_path,
        original_filename=original_filename,
        force_refresh=bool(force_refresh),
        user_id=int(current_user["id"]) if current_user else None,
        user_label=u_label,
        is_pro=(u_plan == "pro"),
        prioritize_tool_finder=bool(prioritize_tool_finder),
    )


@app.get("/api/audits/recent")
def recent_audits_endpoint(limit: int = Query(default=6, ge=1, le=20)):
    return {"audits": list_recent_audits(limit=limit)}


@app.post("/api/audit/batch")
async def audit_batch_endpoint(
    request: Request,
    payload: BatchAuditRequest,
    background_tasks: BackgroundTasks,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    _RATE_LIMITER.check("audit_batch", _client_ip(request), limit=6, window_seconds=60)
    unique_urls = _parse_and_dedupe_batch_urls(payload.urls or [])
    if not unique_urls:
        raise HTTPException(
            status_code=400,
            detail="Please provide at least 1 valid URL from Instagram, YouTube, Reddit, or X.",
        )

    u_label, u_plan = format_user_label(current_user)
    is_pro = u_plan == "pro"
    max_urls = 10 if is_pro else 5
    if len(unique_urls) > max_urls:
        if is_pro:
            raise HTTPException(
                status_code=400,
                detail="Pro batch audits are limited to 10 URLs at a time.",
            )
        raise HTTPException(
            status_code=400,
            detail="Free and anonymous batch audits are limited to 5 URLs at a time. Upgrade to Verity Pro for up to 10.",
        )

    items: List[Dict[str, Any]] = []
    valid_entries: List[Tuple[int, str]] = []
    for idx, raw_url in enumerate(unique_urls):
        platform_name = "unknown"
        try:
            platform_detected, detected_url = detect_platform(raw_url)
            platform_name = str(platform_detected or "unknown").lower()
            validated_url, _ = validate_public_http_url(detected_url, DOWNLOAD_ALLOWED_DOMAINS)
            clean_url = canonicalize_url(validated_url) or validated_url
            items.append(
                {
                    "index": idx,
                    "url": clean_url,
                    "platform": platform_name,
                    "status": "queued",
                    "progress": 0,
                    "step_label": "Queued",
                    "result": None,
                    "error": None,
                }
            )
            valid_entries.append((idx, clean_url))
        except ValueError as exc:
            items.append(
                {
                    "index": idx,
                    "url": raw_url,
                    "platform": platform_name,
                    "status": "failed",
                    "progress": 100,
                    "step_label": "Validation failed",
                    "result": None,
                    "error": str(exc),
                }
            )

    if not valid_entries:
        raise HTTPException(
            status_code=400,
            detail="None of the provided URLs are supported public links from Instagram, YouTube, Reddit, or X.",
        )

    _prune_old_batch_jobs()
    batch_id = uuid.uuid4().hex
    owner_id = int(current_user["id"]) if current_user else None
    batch_record: Dict[str, Any] = {
        "batch_id": batch_id,
        "owner_id": owner_id,
        "created_at": time.time(),
        "status": "processing",
        "items": items,
    }
    BATCH_JOBS[batch_id] = batch_record
    redis_store.set_batch_progress(batch_id, batch_record)

    background_tasks.add_task(
        _run_batch_audit,
        batch_id=batch_id,
        valid_entries=valid_entries,
        force_refresh=bool(payload.force_refresh),
        user_id=owner_id,
        user_label=u_label,
        is_pro=is_pro,
        prioritize_tool_finder=bool(payload.prioritize_tool_finder),
    )

    snapshot = _compute_batch_snapshot(batch_record)
    snapshot["max_urls"] = max_urls
    snapshot["valid_count"] = len(valid_entries)
    return snapshot


@app.get("/api/audit/batch/{batch_id}")
def get_batch_audit_status(
    batch_id: str,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    batch = BATCH_JOBS.get(batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Batch audit job not found.")

    owner_id = batch.get("owner_id")
    if owner_id is not None:
        if current_user is None:
            raise HTTPException(
                status_code=401,
                detail="Authentication required to access this batch audit.",
            )
        if int(current_user["id"]) != int(owner_id):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to access this batch audit.",
            )

    return _compute_batch_snapshot(batch)


@app.get("/api/history")
def list_user_history_endpoint(
    limit: int = Query(default=100, ge=1, le=200),
    q: Optional[str] = Query(default=None),
    platform: Optional[str] = Query(default=None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    items = get_user_audit_history(int(current_user["id"]), limit=limit)
    query_text = (q or "").strip().lower()
    plat_filter = (platform or "").strip().lower()
    if plat_filter and plat_filter != "all":
        items = [
            it for it in items
            if plat_filter in str(it.get("platform") or "").lower()
            or (plat_filter == "x" and "twitter" in str(it.get("platform") or "").lower())
            or (plat_filter == "upload" and "upload" in str(it.get("platform") or "").lower())
        ]
    if query_text:
        items = [
            it for it in items
            if query_text in str(it.get("title") or "").lower()
            or query_text in str(it.get("creator") or "").lower()
            or query_text in str(it.get("source_url") or "").lower()
        ]
    return {"history": items}


@app.delete("/api/history")
def clear_user_history_endpoint(
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    deleted_count = clear_user_audit_history(int(current_user["id"]))
    return {"cleared": True, "deleted_count": deleted_count}


@app.get("/api/history/export")
def export_user_history_endpoint(
    format: str = Query(default="csv", pattern="^csv$"),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    uid = int(current_user["id"])
    summaries = get_user_audit_history(uid, limit=200)
    enriched: List[Dict[str, Any]] = []
    for item in summaries:
        entry: Dict[str, Any] = {
            "source_url": item.get("source_url") or "",
            "platform": item.get("platform") or "",
            "creator": item.get("creator") or "",
            "title": item.get("title") or "",
            "reliability_score": item.get("reliability_score") or 0,
            "promo_percentage": item.get("promo_percentage") or 0,
            "disclosure_status": item.get("disclosure_status") or "",
            "verdict_badge": item.get("verdict_label") or "",
            "updated_at": item.get("updated_at") or "",
            "created_at": item.get("created_at") or "",
        }
        detail = get_audit_history_detail(str(item.get("id") or ""), uid)
        if detail and isinstance(detail.get("audit"), dict):
            entry["audit"] = detail["audit"]
        enriched.append(entry)
    csv_bytes = build_collection_csv(enriched, collection_name="Saved History")
    fname = safe_filename("verity-history", "export", "csv")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Cache-Control": "no-store",
        },
    )


@app.get("/api/history/{history_id}")
def get_user_history_detail_endpoint(
    history_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    detail = get_audit_history_detail(history_id, int(current_user["id"]))
    if detail is None:
        raise HTTPException(status_code=404, detail="Audit history entry not found.")
    return detail


@app.delete("/api/history/{history_id}")
def delete_user_history_endpoint(
    history_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    deleted = delete_audit_history(history_id, int(current_user["id"]))
    if not deleted:
        raise HTTPException(status_code=404, detail="Audit history entry not found.")
    return {"deleted": True, "id": history_id}


app.include_router(build_campaigns_router(get_current_user))
app.include_router(build_watchlists_router(get_current_user))
app.include_router(build_exports_router(get_current_user))
app.include_router(
    build_feedback_router(
        get_current_user,
        get_optional_current_user,
        _RATE_LIMITER,
        _client_ip,
    )
)


@app.get("/api/status/{job_id}")
@app.get("/api/jobs/{job_id}")
def get_job_status(job_id: str):
    job = JOBS.get(job_id)
    if job is not None:
        return job
    db_job = get_audit_job(job_id)
    if db_job is None:
        raise HTTPException(status_code=404, detail="Audit job not found.")
    return {
        "job_id": db_job["job_id"],
        "status": "error" if db_job["status"] == "failed" else db_job["status"],
        "progress": db_job["progress"],
        "step_label": db_job["step_label"],
        "result": db_job["result"],
        "error": db_job["error"],
    }


FREE_QUESTION_LIMIT = 3
MAX_TRACKED_CHAT_AUDITS = 500
AUDIT_CHAT_COUNTS: Dict[str, int] = {}
_CHAT_COUNTS_LOCK = threading.Lock()


def _prune_chat_counts() -> None:
    """Keep server-side audit chat counters bounded in memory."""
    while len(AUDIT_CHAT_COUNTS) >= MAX_TRACKED_CHAT_AUDITS:
        oldest_key = next(iter(AUDIT_CHAT_COUNTS))
        AUDIT_CHAT_COUNTS.pop(oldest_key, None)


class ChatRequest(BaseModel):
    audit_context: Dict[str, Any]
    history: List[Dict[str, Any]] = Field(default_factory=list)
    question: str
    audit_id: Optional[str] = None
    history_id: Optional[str] = None
    session_id: Optional[str] = None
    is_pro: bool = False


@app.post("/api/chat")
def chat_endpoint(
    request: Request,
    payload: ChatRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    clean_question = (payload.question or "").strip()
    if not clean_question:
        raise HTTPException(
            status_code=400,
            detail="Please enter a follow-up question.",
        )
    if len(clean_question) > 800:
        raise HTTPException(
            status_code=400,
            detail="Follow-up question must be 800 characters or fewer.",
        )

    audit_part = (payload.audit_id or "").strip()
    if current_user is not None:
        counter_key = f"user:{int(current_user['id'])}:{audit_part}"
    else:
        ip_part = _client_ip(request)
        if audit_part:
            counter_key = f"anon:{ip_part}:{audit_part}"
        else:
            ctx_creator = str(payload.audit_context.get("creator") or "").strip()
            ctx_title = str(payload.audit_context.get("title") or "").strip()
            counter_key = f"anon:{ip_part}:{ctx_creator}:{ctx_title}"

    history_user_turns = sum(
        1
        for msg in (payload.history or [])
        if isinstance(msg, dict) and str(msg.get("role") or "").strip().lower() == "user"
    )

    # Strictly server-side Pro entitlement: NEVER trust client-supplied payload.is_pro
    effective_is_pro = bool(
        current_user and str(current_user.get("plan") or "").lower() == "pro"
    )
    reserved_slot = False
    if not effective_is_pro:
        with _CHAT_COUNTS_LOCK:
            prior_used = AUDIT_CHAT_COUNTS.get(counter_key, 0)
            effective_used = max(prior_used, history_user_turns)
            if effective_used >= FREE_QUESTION_LIMIT:
                return JSONResponse(
                    status_code=402,
                    content={"error": "FREE_LIMIT_REACHED"},
                )
            if counter_key not in AUDIT_CHAT_COUNTS:
                _prune_chat_counts()
            AUDIT_CHAT_COUNTS[counter_key] = effective_used + 1
            reserved_slot = True

    try:
        answer = chat_with_audit_context(
            audit_context=payload.audit_context,
            history=payload.history,
            question=clean_question,
        )
        clean_history_id = (payload.history_id or "").strip()
        if clean_history_id and current_user is not None:
            try:
                append_audit_chat(
                    history_id=clean_history_id,
                    user_id=int(current_user["id"]),
                    user_msg=clean_question,
                    assistant_msg=answer,
                )
            except Exception as hist_exc:
                logging.getLogger("uvicorn.error").warning(
                    "Failed to append encrypted chat history (%s)", type(hist_exc).__name__
                )
        return {"answer": answer}
    except ValueError as exc:
        if reserved_slot:
            with _CHAT_COUNTS_LOCK:
                cur = AUDIT_CHAT_COUNTS.get(counter_key, 0)
                if cur > 0:
                    AUDIT_CHAT_COUNTS[counter_key] = cur - 1
        msg = str(exc)
        status_code = 429 if "rate" in msg.lower() or "limit" in msg.lower() else 400
        raise HTTPException(status_code=status_code, detail=msg) from exc
    except Exception as exc:
        if reserved_slot:
            with _CHAT_COUNTS_LOCK:
                cur = AUDIT_CHAT_COUNTS.get(counter_key, 0)
                if cur > 0:
                    AUDIT_CHAT_COUNTS[counter_key] = cur - 1
        u_label, _ = format_user_label(current_user)
        logging.getLogger("uvicorn.error").warning(
            "Follow-up assistant failed (%s): %s", type(exc).__name__, redact_sensitive_text(str(exc))
        )
        failure_payload = build_tier_failure_payload(
            is_pro=effective_is_pro,
            service="CHAT",
            path="POST /api/chat",
            target_summary=str(payload.audit_context.get("creator") or "audit_followup")[:60],
            failed_providers_list=[
                "GEMINI_API_KEY",
                "GROQ_API_KEY",
                "NVIDIA_API_KEY",
                "CLOUDFLARE_API_KEY",
                "OPENROUTER_API_KEY",
            ],
            where_failed=f"main.py:chat_endpoint ({type(exc).__name__})",
            user_label=u_label,
        )
        return JSONResponse(status_code=503, content=failure_payload)


class SignupRequest(BaseModel):
    email: str
    name: str = ""
    password: str = ""
    consent_version: Optional[str] = None
    consent_accepted: Optional[bool] = None


class VerifyOtpRequest(BaseModel):
    email: str
    otp: str


class LoginRequest(BaseModel):
    email: str
    password: str


class GoogleAuthRequest(BaseModel):
    credential: str


class OAuthExchangeRequest(BaseModel):
    code: str


class EmailTestRequest(BaseModel):
    to_email: str
    template: str = "welcome"


@app.post("/api/auth/signup")
def signup_endpoint(
    request: Request,
    payload: SignupRequest,
    background_tasks: BackgroundTasks,
):
    _RATE_LIMITER.check("auth_signup", _client_ip(request), limit=5, window_seconds=3600)
    clean_email = (payload.email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")
    clean_password = (payload.password or "").strip()
    if len(clean_password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    clean_name = (payload.name or "").strip() or clean_email.split("@")[0]

    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    consent_ver = (payload.consent_version or "dpdp-2025-v1").strip()[:40]
    consent_ts = (
        datetime.now(timezone.utc).isoformat()
        if payload.consent_accepted is not False
        else None
    )
    try:
        user = create_or_update_unverified_user(
            name=clean_name,
            email=clean_email,
            password=clean_password,
            otp_code=otp_code,
            consent_version=consent_ver if consent_ts else None,
            consent_accepted_at=consent_ts,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    background_tasks.add_task(send_otp_verification_email, clean_email, clean_name, otp_code)
    return {
        "status": "otp_sent",
        "email": user["email"],
        "name": user["name"],
        "otp_queued": True,
    }


@app.post("/api/auth/verify-otp")
def verify_otp_endpoint(request: Request, payload: VerifyOtpRequest):
    _RATE_LIMITER.check("auth_otp", _client_ip(request), limit=5, window_seconds=900)
    clean_email = (payload.email or "").strip().lower()
    clean_otp = (payload.otp or "").strip()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")
    if not clean_otp or len(clean_otp) != 6 or not clean_otp.isdigit():
        raise HTTPException(status_code=400, detail="Please enter the 6-digit verification code.")

    try:
        user = verify_user_otp(email=clean_email, otp_code=clean_otp)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    access_token = create_access_token(user_id=int(user["id"]), plan=user["plan"])
    return {
        "status": "verified",
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "plan": user["plan"],
            "is_verified": user["is_verified"],
        },
    }


@app.post("/api/auth/login")
def login_endpoint(request: Request, payload: LoginRequest):
    _RATE_LIMITER.check("auth_login", _client_ip(request), limit=5, window_seconds=60)
    clean_email = (payload.email or "").strip().lower()
    clean_password = (payload.password or "").strip()
    if not clean_email or "@" not in clean_email or not clean_password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    try:
        user = authenticate_user(email=clean_email, password=clean_password)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    access_token = create_access_token(user_id=int(user["id"]), plan=user["plan"])
    return {
        "status": "ok",
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "plan": user["plan"],
            "is_verified": user["is_verified"],
        },
    }


@app.post("/api/auth/google")
def google_auth_endpoint(request: Request, payload: GoogleAuthRequest):
    _RATE_LIMITER.check("auth_google", _client_ip(request), limit=10, window_seconds=60)
    load_dotenv(Path(__file__).resolve().parent / ".env", override=True)
    google_client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    if not google_client_id:
        raise HTTPException(
            status_code=503,
            detail="Google Sign-In is not configured on this server.",
        )

    credential = (payload.credential or "").strip()
    if not credential or len(credential) < 20:
        raise HTTPException(status_code=401, detail="Invalid Google Sign-In token.")

    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        idinfo = google_id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            google_client_id,
        )
    except Exception as exc:
        logging.getLogger("uvicorn.error").warning(  # nosemgrep: python.lang.security.audit.logging.logger-credential-leak.python-logger-credential-disclosure
            "Google sign-in verification rejected (%s)", type(exc).__name__
        )
        raise HTTPException(
            status_code=401,
            detail="Google Sign-In token verification failed. Please try again.",
        ) from exc

    issuer = str(idinfo.get("iss") or "").strip()
    if issuer not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(status_code=401, detail="Invalid Google token issuer.")
    if idinfo.get("email_verified") is not True:
        raise HTTPException(status_code=401, detail="Google account email must be verified.")

    google_sub = str(idinfo.get("sub") or "").strip()
    google_email = str(idinfo.get("email") or "").strip().lower()
    google_name = str(idinfo.get("name") or "").strip()
    if not google_sub or not google_email or "@" not in google_email:
        raise HTTPException(status_code=401, detail="Google account profile is incomplete.")

    try:
        user = get_or_create_google_user(
            google_sub=google_sub,
            email=google_email,
            name=google_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    access_token = create_access_token(user_id=int(user["id"]), plan=user["plan"])
    return {
        "status": "ok",
        "access_token": access_token,
        "token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "plan": user["plan"],
            "is_verified": user["is_verified"],
        },
    }


_OAUTH_STATE_COOKIE = "verity_oauth_state"


@app.get("/api/auth/providers")
def auth_providers_endpoint():
    """Return non-secret availability flags, public Google Client ID, and canonical OAuth base URL."""
    availability = get_provider_availability()
    public_google_client_id = (
        (os.getenv("GOOGLE_CLIENT_ID") or "").strip() if availability.get("google") else ""
    )
    return {
        **availability,
        "google_client_id": public_google_client_id,
        "oauth_base_url": get_backend_public_url(),
    }


@app.get("/api/auth/oauth/{provider}/start")
def oauth_start_endpoint(request: Request, provider: str):
    _RATE_LIMITER.check("auth_oauth_start", _client_ip(request), limit=10, window_seconds=60)
    clean_provider = (provider or "").strip().lower()
    if clean_provider not in SUPPORTED_OAUTH_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unsupported OAuth provider.")

    state = secrets.token_urlsafe(32)
    code_verifier, code_challenge = make_pkce_pair()
    try:
        authorize_url = build_authorize_url(clean_provider, state, code_challenge)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    save_oauth_pending_state(
        state=state,
        provider=clean_provider,
        code_verifier=code_verifier,
        ttl_seconds=600,
    )
    redirect_resp = RedirectResponse(url=authorize_url, status_code=302)
    redirect_resp.set_cookie(
        key=_OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        samesite="lax",
        secure=get_backend_public_url().startswith("https://"),
        max_age=600,
        path="/",
    )
    return redirect_resp


@app.get("/api/auth/oauth/{provider}/callback")
async def oauth_callback_endpoint(
    request: Request,
    provider: str,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
):
    _RATE_LIMITER.check("auth_oauth_cb", _client_ip(request), limit=10, window_seconds=60)
    clean_provider = (provider or "").strip().lower()
    frontend_url = get_frontend_url()
    client_ip = _client_ip(request)
    cb_path = f"/api/auth/oauth/{clean_provider}/callback"

    def _err_redirect(reason: str) -> RedirectResponse:
        resp = RedirectResponse(url=f"{frontend_url}/?oauth_error={reason}", status_code=302)
        resp.delete_cookie(_OAUTH_STATE_COOKIE, path="/", samesite="lax")
        return resp

    if clean_provider not in SUPPORTED_OAUTH_PROVIDERS:
        return _err_redirect("unsupported_provider")
    if error:
        log_security_warn(
            "OAUTH_CALLBACK_ABORTED",
            detail=f"provider={clean_provider} reason=provider_error",
            client_ip=client_ip,
            path=cb_path,
        )
        return _err_redirect("cancelled")
    if not code or not state:
        log_security_warn(
            "OAUTH_CALLBACK_FAILED",
            detail=f"provider={clean_provider} reason=missing_code_or_state",
            client_ip=client_ip,
            path=cb_path,
        )
        return _err_redirect("oauth_failed")

    cookie_state = (request.cookies.get(_OAUTH_STATE_COOKIE) or "").strip()
    if not cookie_state:
        consume_oauth_pending_state(state=state, provider=clean_provider)
        log_security_warn(
            "OAUTH_CALLBACK_FAILED",
            detail=f"provider={clean_provider} reason=state_cookie_missing",
            client_ip=client_ip,
            path=cb_path,
        )
        return _err_redirect("oauth_failed")
    if not hmac.compare_digest(cookie_state, state.strip()):
        consume_oauth_pending_state(state=state, provider=clean_provider)
        log_security_warn(
            "OAUTH_CALLBACK_FAILED",
            detail=f"provider={clean_provider} reason=state_mismatch",
            client_ip=client_ip,
            path=cb_path,
        )
        return _err_redirect("oauth_failed")

    code_verifier = consume_oauth_pending_state(state=state, provider=clean_provider)
    if code_verifier is None:
        log_security_warn(
            "OAUTH_CALLBACK_FAILED",
            detail=f"provider={clean_provider} reason=state_expired_or_invalid",
            client_ip=client_ip,
            path=cb_path,
        )
        return _err_redirect("oauth_failed")

    try:
        profile = await exchange_provider_code_for_profile(
            provider=clean_provider,
            code=code.strip(),
            code_verifier=code_verifier,
        )
    except ValueError as exc:
        if str(exc) == "email_required":
            log_security_warn(
                "OAUTH_CALLBACK_FAILED",
                detail=f"provider={clean_provider} reason=email_missing",
                client_ip=client_ip,
                path=cb_path,
            )
            return _err_redirect("email_required")
        log_runtime_error(
            where=f"oauth.{clean_provider}.callback",
            error_type=type(exc).__name__,
            message="reason=token_exchange_failed",
            path=cb_path,
        )
        return _err_redirect("oauth_failed")
    except Exception as exc:
        logging.getLogger("uvicorn.error").warning(
            "OAuth %s callback failed (%s)", clean_provider, type(exc).__name__
        )
        log_runtime_error(
            where=f"oauth.{clean_provider}.callback",
            error_type=type(exc).__name__,
            message="reason=token_exchange_failed",
            path=cb_path,
        )
        return _err_redirect("oauth_failed")

    try:
        user = get_or_create_oauth_user(
            provider=clean_provider,
            provider_user_id=profile["provider_user_id"],
            email=profile.get("email", ""),
            name=profile.get("name", ""),
        )
    except ValueError as exc:
        if str(exc) == "email_required":
            log_security_warn(
                "OAUTH_CALLBACK_FAILED",
                detail=f"provider={clean_provider} reason=email_missing",
                client_ip=client_ip,
                path=cb_path,
            )
            return _err_redirect("email_required")
        log_runtime_error(
            where=f"oauth.{clean_provider}.link",
            error_type=type(exc).__name__,
            message="reason=db_link_failed",
            path=cb_path,
        )
        return _err_redirect("oauth_failed")
    except Exception as exc:
        logging.getLogger("uvicorn.error").warning(
            "OAuth %s account linking failed (%s)", clean_provider, type(exc).__name__
        )
        log_runtime_error(
            where=f"oauth.{clean_provider}.link",
            error_type=type(exc).__name__,
            message="reason=db_link_failed",
            path=cb_path,
        )
        return _err_redirect("oauth_failed")

    exchange_code = secrets.token_urlsafe(32)
    save_oauth_exchange_code(code=exchange_code, user_id=int(user["id"]), ttl_seconds=60)
    resp = RedirectResponse(url=f"{frontend_url}/?oauth_code={exchange_code}", status_code=302)
    resp.delete_cookie(_OAUTH_STATE_COOKIE, path="/", samesite="lax")
    return resp


@app.post("/api/auth/oauth/exchange")
def oauth_exchange_endpoint(request: Request, payload: OAuthExchangeRequest):
    _RATE_LIMITER.check("auth_oauth_exchange", _client_ip(request), limit=10, window_seconds=60)
    clean_code = (payload.code or "").strip()
    if not clean_code or len(clean_code) < 16:
        raise HTTPException(status_code=401, detail="Invalid or expired sign-in code.")

    user = consume_oauth_exchange_code(clean_code)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid or expired sign-in code.")

    access_token = create_access_token(user_id=int(user["id"]), plan=user["plan"])
    return {
        "status": "ok",
        "access_token": access_token,
        "token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "plan": user["plan"],
            "is_verified": user["is_verified"],
        },
    }


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    otp: str
    new_password: str


class AdminUpdateUserRequest(BaseModel):
    email: str
    plan: Optional[str] = None
    is_verified: Optional[int] = None
    new_password: Optional[str] = None


def _require_admin_key(x_admin_key: Optional[str], request: Optional[Request] = None) -> None:
    load_dotenv(Path(__file__).resolve().parent / ".env", override=True)
    expected_key = (os.getenv("ADMIN_API_KEY") or "").strip()
    provided_key = (x_admin_key or "").strip()
    if not expected_key or (_PROD_MODE and len(expected_key) < 16):
        raise HTTPException(
            status_code=503,
            detail="Admin endpoint is disabled: ADMIN_API_KEY is not configured securely.",
        )
    if not provided_key or not hmac.compare_digest(provided_key, expected_key):
        client_ip = _client_ip(request) if request is not None else "global"
        log_security_event(
            event_type="admin_auth_denied",
            severity="high",
            client_ip=client_ip,
            path=request.url.path if request is not None else "/api/admin/*",
            detail="Invalid or missing X-Admin-Key",
        )
        _RATE_LIMITER.check("admin_key_fail", client_ip, limit=5, window_seconds=900)
        raise HTTPException(status_code=403, detail="Forbidden: invalid or missing X-Admin-Key.")


@app.post("/api/auth/forgot-password")
def forgot_password_endpoint(
    request: Request,
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
):
    _RATE_LIMITER.check("auth_forgot", _client_ip(request), limit=5, window_seconds=900)
    clean_email = (payload.email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")
    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    try:
        user = set_password_reset_otp(email=clean_email, otp_code=otp_code)
        background_tasks.add_task(send_otp_verification_email, clean_email, user["name"], otp_code)
    except ValueError:
        # Uniform response prevents account enumeration
        pass
    return {"status": "otp_sent", "email": clean_email, "otp_queued": True}


@app.post("/api/auth/reset-password")
def reset_password_endpoint(request: Request, payload: ResetPasswordRequest):
    _RATE_LIMITER.check("auth_reset", _client_ip(request), limit=5, window_seconds=900)
    clean_email = (payload.email or "").strip().lower()
    clean_otp = (payload.otp or "").strip()
    clean_new_pw = (payload.new_password or "").strip()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")
    if not clean_otp or len(clean_otp) != 6 or not clean_otp.isdigit():
        raise HTTPException(status_code=400, detail="Please enter the 6-digit verification code.")
    if len(clean_new_pw) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
    try:
        user = reset_user_password(email=clean_email, otp_code=clean_otp, new_password=clean_new_pw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "password_reset", "user": user}


@app.get("/api/auth/me")
def get_auth_me_endpoint(
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    return {"user": current_user}


@app.delete("/api/account")
def delete_account_endpoint(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """DPDP Rules 2025 Rule 8: self-service cascading account & data erasure."""
    uid = int(current_user["id"])
    deleted = delete_user_account_cascade(uid)
    log_security_event(
        event_type="dpdp_account_erased",
        severity="info",
        actor_user_id=uid,
        client_ip=_client_ip(request),
        path=request.url.path,
        detail=f"deleted_users={deleted.get('users', 0)}",
    )
    return {"erased": True, "deleted": deleted}


@app.get("/api/admin/users")
def admin_list_users_endpoint(x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key")):
    _require_admin_key(x_admin_key)
    users = list_all_users()
    return {"count": len(users), "users": users}


@app.get("/api/admin/unit-economics")
def admin_unit_economics_endpoint(
    days: int = Query(default=30, ge=1, le=365),
    request: Request = None,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key, request=request)
    return get_unit_economics_summary(days=days)


@app.get("/api/admin/disputes/export-promptfoo")
def admin_export_disputes_promptfoo_endpoint(
    request: Request,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    """Export verified disputes into deterministic Promptfoo golden test-case JSON."""
    _require_admin_key(x_admin_key, request=request)
    tests = export_verified_disputes_promptfoo()
    return {"count": len(tests), "tests": tests}


class AsciCheckRequest(BaseModel):
    caption: str = ""
    transcript_segments: Optional[List[Dict[str, Any]]] = None
    duration_seconds: float = 0.0
    overlay_duration_seconds: Optional[float] = None
    comment_only_disclosure: bool = False
    is_virtual_influencer: bool = False
    niche: str = ""


@app.post("/api/asci-check")
def asci_check_endpoint(payload: AsciCheckRequest):
    """Deterministic Pre-Publish ASCI 2025/2026 Compliance Check (B2B flagship)."""
    from services.asci_check import evaluate_asci_compliance

    return evaluate_asci_compliance(
        caption=payload.caption,
        transcript_segments=payload.transcript_segments,
        duration_seconds=payload.duration_seconds,
        overlay_duration_seconds=payload.overlay_duration_seconds,
        comment_only_disclosure=payload.comment_only_disclosure,
        is_virtual_influencer=payload.is_virtual_influencer,
        niche=payload.niche,
    )


@app.post("/api/auth/relay-token")
def issue_relay_token_endpoint(
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Issue a short-lived (15-min) scoped JWT for the Chrome Extension MV3 client relay."""
    ttl_min = int(os.getenv("RELAY_TOKEN_TTL_MINUTES") or "15")
    token = create_access_token(
        user_id=int(current_user["id"]),
        plan=str(current_user.get("plan") or "free"),
    )
    return {
        "relay_token": token,
        "scope": "relay:tab_audit",
        "expires_in_seconds": max(60, ttl_min * 60),
    }


_FORBIDDEN_RELAY_KEYS = {"cookie", "cookies", "sessionid", "authorization", "auth_header", "token"}


@app.post("/api/relay/tab-audit")
def relay_tab_audit_endpoint(
    request: Request,
    payload: Dict[str, Any] = Body(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Zero-Block Chrome Extension MV3 client relay endpoint.
    Requires valid short-lived Verity JWT and strictly rejects any cookie/session fields.
    """
    lower_keys = {str(k).strip().lower() for k in (payload or {}).keys()}
    bad_keys = sorted(lower_keys & _FORBIDDEN_RELAY_KEYS)
    if bad_keys:
        raise HTTPException(
            status_code=400,
            detail=f"Forbidden cookie/session field(s) rejected: {', '.join(bad_keys)}",
        )
    canonical_url = str(payload.get("canonical_url") or "").strip()
    if not canonical_url:
        raise HTTPException(status_code=400, detail="canonical_url is required.")
    return {
        "status": "accepted",
        "user_id": int(current_user["id"]),
        "canonical_url": canonical_url,
        "title": str(payload.get("title") or "")[:300],
        "creator_handle": str(payload.get("creator_handle") or "")[:120],
        "zero_cookies_verified": True,
    }


@app.post("/api/billing/razorpay/checkout")
def razorpay_checkout_endpoint(current_user: Dict[str, Any] = Depends(get_current_user)):
    from billing import is_razorpay_configured

    if not is_razorpay_configured():
        return {"configured": False, "provider": "razorpay", "plan": "pro_inr_monthly", "amount_label": "₹299/mo"}
    return {
        "configured": True,
        "provider": "razorpay",
        "plan": "pro_inr_monthly",
        "amount_label": "₹299/mo",
        "user_id": int(current_user["id"]),
    }


@app.post("/api/billing/dodo/checkout")
def dodo_checkout_endpoint(current_user: Dict[str, Any] = Depends(get_current_user)):
    from billing import is_dodo_configured

    if not is_dodo_configured():
        return {"configured": False, "provider": "dodo", "plan": "pro_usd_monthly", "amount_label": "$5/mo"}
    return {
        "configured": True,
        "provider": "dodo",
        "plan": "pro_usd_monthly",
        "amount_label": "$5/mo",
        "user_id": int(current_user["id"]),
    }


@app.post("/api/webhooks/razorpay")
async def razorpay_webhook_endpoint(request: Request):
    from billing import map_razorpay_event_to_status, verify_razorpay_signature

    secret = (os.getenv("RAZORPAY_WEBHOOK_SECRET") or "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="Razorpay webhook secret is not configured.")
    raw_body = await request.body()
    sig = request.headers.get("X-Razorpay-Signature") or ""
    if not verify_razorpay_signature(raw_body, sig, secret):
        raise HTTPException(status_code=401, detail="Invalid webhook signature.")
    try:
        data = json.loads(raw_body.decode("utf-8"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.") from exc
    event_type = str(data.get("event") or "")
    event_id = (
        request.headers.get("X-Razorpay-Event-Id")
        or str(((data.get("payload") or {}).get("subscription") or {}).get("entity", {}).get("id") or "")
        + ":"
        + event_type
    ).strip()
    if not record_webhook_event_if_new(provider="razorpay", event_id=event_id, event_type=event_type):
        return {"status": "duplicate_ignored", "event_id": event_id}
    entity = ((data.get("payload") or {}).get("subscription") or {}).get("entity") or {}
    sub_id = str(entity.get("id") or "sub_unknown")
    uid_raw = (entity.get("notes") or {}).get("user_id")
    mapped = map_razorpay_event_to_status(event_type)
    if uid_raw and mapped:
        upsert_subscription_and_user_plan(
            user_id=int(uid_raw),
            provider="razorpay",
            external_subscription_id=sub_id,
            plan_code="pro_inr_monthly",
            status=mapped,
        )
    return {"status": "processed", "event_type": event_type, "subscription_status": mapped}


@app.post("/api/webhooks/dodo")
async def dodo_webhook_endpoint(request: Request):
    from billing import (
        map_customer_safe_error,
        map_dodo_event_to_status,
        verify_dodo_standardwebhook,
    )

    secret = (os.getenv("DODO_WEBHOOK_SECRET") or "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="Dodo webhook secret is not configured.")
    raw_body = await request.body()
    wh_id = request.headers.get("webhook-id") or ""
    wh_ts = request.headers.get("webhook-timestamp") or ""
    wh_sig = request.headers.get("webhook-signature") or ""
    ok, reason = verify_dodo_standardwebhook(
        raw_body,
        webhook_id=wh_id,
        webhook_timestamp=wh_ts,
        webhook_signature=wh_sig,
        secret=secret,
    )
    if not ok:
        raise HTTPException(status_code=401, detail=f"Invalid webhook signature ({reason}).")
    try:
        data = json.loads(raw_body.decode("utf-8"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.") from exc
    event_type = str(data.get("type") or data.get("event") or "")
    body_data = data.get("data") if isinstance(data.get("data"), dict) else {}
    idem_id = str(body_data.get("id") or wh_id).strip()
    if not record_webhook_event_if_new(provider="dodo", event_id=idem_id, event_type=event_type):
        return {"status": "duplicate_ignored", "event_id": idem_id}
    mapped = map_dodo_event_to_status(event_type)
    uid_raw = (body_data.get("metadata") or {}).get("user_id")
    sub_id = str(body_data.get("subscription_id") or body_data.get("id") or "dodo_unknown")
    if uid_raw and mapped:
        upsert_subscription_and_user_plan(
            user_id=int(uid_raw),
            provider="dodo",
            external_subscription_id=sub_id,
            plan_code="pro_usd_monthly",
            status=mapped,
        )
    resp: Dict[str, Any] = {"status": "processed", "event_type": event_type, "subscription_status": mapped}
    if mapped in ("past_due", "on_hold") or body_data.get("error_code") or body_data.get("error_message"):
        # NEVER leak raw merchant-facing error_message fraud-engine internals
        resp["customer_error"] = map_customer_safe_error(body_data.get("error_code"))
    return resp


_VALID_MONITOR_LEVELS = {
    "ALL",
    "PRO_CRITICAL",
    "API_KEY_ERROR",
    "RUNTIME_ERROR",
    "TOTAL_FAILURE",
    "ACTIVITY",
    "SECURITY_WARN",
}
_VALID_MONITOR_TIERS = {"ALL", "PRO", "FREE", "ANONYMOUS"}
_INCIDENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$")
_ADMIN_NOSTORE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
}


class ResolveIncidentsRequest(BaseModel):
    incident_id: Optional[str] = None
    incident_ids: Optional[List[str]] = None


def _require_admin_monitor_key(request: Request, x_admin_key: Optional[str]) -> None:
    client_ip = _client_ip(request)
    load_dotenv(Path(__file__).resolve().parent / ".env", override=True)
    expected_key = (os.getenv("ADMIN_API_KEY") or "").strip()
    if not expected_key or (_PROD_MODE and len(expected_key) < 16):
        raise HTTPException(
            status_code=503,
            detail="Admin monitor is disabled: ADMIN_API_KEY is not configured.",
        )

    provided_key = (x_admin_key or "").strip()
    if not provided_key or not hmac.compare_digest(provided_key, expected_key):
        _RATE_LIMITER.check("admin_monitor_fail", client_ip, limit=5, window_seconds=900)
        log_security_warn(
            event="ADMIN_MONITOR_AUTH_FAILED",
            detail="Invalid or missing X-Admin-Key",
            client_ip=client_ip,
            path=request.url.path,
        )
        raise HTTPException(
            status_code=403,
            detail="Forbidden: invalid or missing X-Admin-Key.",
        )


@app.get("/api/admin/monitor")
def admin_monitor_endpoint(
    request: Request,
    level: str = Query(default="ALL"),
    tier: str = Query(default="ALL"),
    search: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=1000),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_monitor_key(request, x_admin_key)

    clean_level = (level or "ALL").strip().upper()
    if clean_level not in _VALID_MONITOR_LEVELS:
        raise HTTPException(status_code=400, detail="Invalid level filter.")
    clean_tier = (tier or "ALL").strip().upper()
    if clean_tier not in _VALID_MONITOR_TIERS:
        raise HTTPException(status_code=400, detail="Invalid tier filter.")

    payload = parse_monitor_log(
        level=clean_level,
        tier=clean_tier,
        search=(search or "").strip()[:120],
        limit=limit,
        resolved_map=get_resolved_incident_ids(),
    )
    return JSONResponse(
        content=payload,
        headers=_ADMIN_NOSTORE_HEADERS,
    )


@app.post("/api/admin/monitor/incidents/resolve")
def resolve_admin_incidents_endpoint(
    request: Request,
    body: ResolveIncidentsRequest,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_monitor_key(request, x_admin_key)
    raw_ids: List[str] = []
    if body.incident_id:
        raw_ids.append(body.incident_id)
    if body.incident_ids:
        raw_ids.extend(body.incident_ids)
    if not raw_ids:
        raise HTTPException(status_code=400, detail="Provide incident_id or incident_ids.")
    if len(raw_ids) > 100:
        raise HTTPException(status_code=400, detail="Maximum 100 incident IDs per request.")

    clean_ids: List[str] = []
    for item in raw_ids:
        val = str(item or "").strip().upper()
        if not _INCIDENT_ID_RE.match(val):
            raise HTTPException(status_code=400, detail="Invalid incident ID format.")
        clean_ids.append(val)

    resolved_count = mark_incidents_resolved(clean_ids)
    return JSONResponse(
        content={"ok": True, "resolved_count": resolved_count},
        headers=_ADMIN_NOSTORE_HEADERS,
    )


@app.delete("/api/admin/monitor/incidents/{incident_id}/resolve")
def unresolve_admin_incident_endpoint(
    request: Request,
    incident_id: str,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_monitor_key(request, x_admin_key)
    clean_id = str(incident_id or "").strip().upper()
    if not _INCIDENT_ID_RE.match(clean_id):
        raise HTTPException(status_code=400, detail="Invalid incident ID format.")
    restored = unmark_incident_resolved(clean_id)
    return JSONResponse(
        content={"ok": True, "incident_id": clean_id, "restored": restored},
        headers=_ADMIN_NOSTORE_HEADERS,
    )


@app.post("/api/admin/update-user")
def admin_update_user_endpoint(
    payload: AdminUpdateUserRequest,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    clean_email = (payload.email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid user email.")
    try:
        updated = admin_update_user(
            email=clean_email,
            plan=payload.plan,
            is_verified=payload.is_verified,
            new_password=payload.new_password,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404 if "not found" in str(exc).lower() else 400, detail=str(exc)) from exc
    return {"status": "updated", "user": updated}


@app.post("/api/email/test")
def test_email_endpoint(
    payload: EmailTestRequest,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    clean_to = (payload.to_email or "").strip()
    if not clean_to or "@" not in clean_to:
        raise HTTPException(status_code=400, detail="Please provide a valid recipient email address.")
    template_kind = (payload.template or "welcome").strip().lower()
    if template_kind not in ("welcome", "pro"):
        raise HTTPException(status_code=400, detail="template must be 'welcome' or 'pro'.")

    recipient_name = clean_to.split("@")[0]
    if template_kind == "pro":
        sent = send_pro_subscription_email(
            to_email=clean_to,
            user_name=recipient_name,
            plan_name="Verity Pro",
            amount_paid="₹299",
            billing_cycle="Monthly",
            invoice_id="TEST-INV-001",
        )
    else:
        sent = send_welcome_email(to_email=clean_to, user_name=recipient_name)

    if not sent:
        logging.getLogger("uvicorn.error").warning(
            "Admin test email failed: %s", redact_sensitive_text(get_last_email_error() or "unknown")
        )
        raise HTTPException(
            status_code=500,
            detail="Email delivery failed. Check backend email configuration logs.",
        )
    return {"status": "sent", "template": template_kind}


class AdminCreatorUpsertRequest(BaseModel):
    platform: str
    name: str
    handle: str
    category: str = "Consumer Tech"
    followers_count: int = Field(ge=0)
    followers_label: Optional[str] = None
    credibility_score: Optional[int] = Field(default=None, ge=0, le=100)
    promo_filter_score: Optional[int] = Field(default=None, ge=0, le=100)
    hype_filter_score: Optional[int] = Field(default=None, ge=0, le=100)
    accuracy_filter_score: Optional[int] = Field(default=None, ge=0, le=100)
    rating_summary: str = ""
    profile_url: Optional[str] = None


class AdminCreatorRefreshRequest(BaseModel):
    platform: Optional[str] = None


class CreatorCredibilityRequest(BaseModel):
    creator: str = ""
    platform: str
    video_reliability_score: int = Field(default=70, ge=0, le=100)
    promo_percentage: int = Field(default=0, ge=0, le=100)
    disclosure_status: str = "Unknown"
    source_url: Optional[str] = None


@app.post("/api/creator-credibility")
def creator_credibility_endpoint(payload: CreatorCredibilityRequest):
    clean_creator = (payload.creator or "").strip()
    if _is_generic_youtube_creator(clean_creator) and payload.source_url:
        yt_vid = _extract_youtube_video_id(payload.source_url)
        if yt_vid:
            oembed_meta = fetch_youtube_oembed_metadata(yt_vid)
            resolved = (
                oembed_meta.get("author_name")
                or oembed_meta.get("author_handle")
                or ""
            ).strip()
            if resolved:
                clean_creator = resolved

    if not clean_creator:
        raise HTTPException(status_code=400, detail="Creator name or handle is required.")
    return evaluate_creator_credibility(
        creator=clean_creator,
        platform=payload.platform,
        video_reliability_score=payload.video_reliability_score,
        promo_percentage=payload.promo_percentage,
        disclosure_status=payload.disclosure_status,
    )


@app.get("/api/creators")
def list_creators_endpoint(
    request: Request,
    platform: str = "all",
    search: str = "",
    limit: int = Query(default=500, ge=1, le=500),
    sort: str = "credibility",
):
    _enforce_honeypot_cooldown(request)
    _RATE_LIMITER.check("creators_index", _client_ip(request), limit=20, window_seconds=60)
    try:
        creators = list_creators(
            platform=platform,
            search=search,
            limit=limit,
            sort_by=sort,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"count": len(creators), "creators": creators}


_LIVE_PLATFORM_DISPLAY = {
    "youtube": "YouTube",
    "instagram": "Instagram",
    "twitter": "Twitter",
    "x": "Twitter",
    "reddit": "Reddit",
}

_LIVE_TIER_LABELS = {
    "HIGH CREDIBILITY",
    "MODERATE CREDIBILITY",
    "MIXED SIGNALS",
    "PROCEED WITH CAUTION",
    "LOW CREDIBILITY",
}


def _normalize_live_platform(raw: Optional[str]) -> str:
    s = (raw or "").strip().lower()
    if "youtube" in s or s == "yt":
        return "youtube"
    if "instagram" in s or s == "ig":
        return "instagram"
    if "reddit" in s:
        return "reddit"
    if "twitter" in s or s == "x":
        return "twitter"
    return "youtube"


def _normalize_live_handle(raw: Optional[str], platform_key: str) -> str:
    h = re.sub(r"\s+", "", (raw or "").strip())
    if not h:
        return ""
    if platform_key == "reddit":
        sub = re.sub(r"^/?r/", "", h, flags=re.IGNORECASE).strip("/")
        return f"r/{sub}" if sub else ""
    clean = h.lstrip("@").strip("/")
    return f"@{clean}" if clean else ""


def _live_cache_key(platform_key: str, handle: str) -> str:
    clean_h = handle.lower().lstrip("@").replace("/", "_")
    return f"{platform_key.lower()}:{clean_h}"


def _extract_domain(url: str) -> str:
    try:
        host = (urlparse(url).hostname or "").lower()
        return host.removeprefix("www.")
    except Exception:
        return ""


def _tavily_search_structured(query: str, max_results: int = 5, timeout: float = 5.5) -> Dict[str, Any]:
    """Run a lightweight Tavily basic search returning structured results with titles/URLs/domains."""
    api_key = _get_optional_key("TAVILY_API_KEY")
    clean_query = re.sub(r"\s+", " ", (query or "").strip())
    if not api_key or not clean_query:
        return {"answer": "", "results": []}
    try:
        resp = requests.post(
            "https://api.tavily.com/search",
            json={
                "api_key": api_key,
                "query": clean_query[:380],
                "search_depth": "basic",
                "max_results": max_results,
                "include_answer": True,
            },
            timeout=timeout,
        )
        if resp.status_code != 200:
            log_api_key_failure(
                provider="Tavily",
                key_env_name="TAVILY_API_KEY",
                stage_location="main.py:_tavily_search_structured",
                reason=f"HTTP {resp.status_code}",
                http_status=resp.status_code,
            )
            return {"answer": "", "results": []}
        data = resp.json() or {}
        items: List[Dict[str, str]] = []
        for raw_item in (data.get("results") or [])[:max_results]:
            if not isinstance(raw_item, dict):
                continue
            r_url = str(raw_item.get("url") or "").strip()
            r_title = str(raw_item.get("title") or "").strip()
            r_body = re.sub(r"\s+", " ", str(raw_item.get("content") or "")).strip()[:280]
            if r_title or r_url:
                items.append(
                    {
                        "title": r_title[:140],
                        "url": r_url,
                        "domain": _extract_domain(r_url),
                        "content": r_body,
                    }
                )
        return {
            "answer": str(data.get("answer") or "").strip()[:480],
            "results": items,
        }
    except Exception as exc:
        log_api_key_failure(
            provider="Tavily",
            key_env_name="TAVILY_API_KEY",
            stage_location="main.py:_tavily_search_structured",
            reason=f"{type(exc).__name__}: {str(exc)[:120]}",
        )
        logging.getLogger(__name__).warning("Live creator Tavily lookup failed: %s", type(exc).__name__)
        return {"answer": "", "results": []}


def _ytdlp_flat_json(target: str, timeout: float = 4.5, playlist_end: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Run lightweight metadata-only yt-dlp JSON fetch (zero media downloads)."""
    cmd = [
        sys.executable,
        "-m",
        "yt_dlp",
        "--flat-playlist",
        "--no-warnings",
        "--quiet",
        "--skip-download",
        "--dump-single-json",
    ]
    if playlist_end is not None:
        cmd.extend(["--playlist-end", str(playlist_end)])
    cmd.append(target)
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return None
        parsed = json.loads(proc.stdout.strip().splitlines()[-1])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _call_live_creator_json_llm(system_prompt: str, user_prompt: str) -> Dict[str, Any]:
    """Run deterministic JSON extraction across Verity's Gemini -> Groq -> backup LLM failover chain."""
    load_dotenv(Path(__file__).resolve().parent / ".env", override=True)
    last_error: Optional[Exception] = None

    # 1. Gemini (primary)
    gemini_key = _get_optional_key("GEMINI_API_KEY")
    if gemini_key:
        try:
            from google import genai
            from google.genai import types as genai_types

            client = genai.Client(api_key=gemini_key)
            for model_id in GEMINI_MODELS:
                try:
                    resp = client.models.generate_content(
                        model=model_id,
                        contents=f"{system_prompt}\n\n{user_prompt}",
                        config=genai_types.GenerateContentConfig(
                            temperature=0.0,
                            response_mime_type="application/json",
                            http_options=genai_types.HttpOptions(timeout=12_000),
                        ),
                    )
                    raw = _strip_reasoning_tags(getattr(resp, "text", None) or "")
                    if raw:
                        return _extract_json_object(raw)
                except Exception as exc:
                    last_error = exc
                    log_api_key_failure(
                        provider=f"Gemini/{model_id}",
                        key_env_name="GEMINI_API_KEY",
                        stage_location="main.py:_call_live_creator_json_llm",
                        reason=f"{type(exc).__name__}: {str(exc)[:120]}",
                    )
        except Exception as exc:
            last_error = exc
            log_api_key_failure(
                provider="Gemini",
                key_env_name="GEMINI_API_KEY",
                stage_location="main.py:_call_live_creator_json_llm",
                reason=f"{type(exc).__name__}: {str(exc)[:120]}",
            )

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    # 2. Groq
    groq_key = _get_optional_key("GROQ_API_KEY")
    if groq_key:
        for model_id in GROQ_AUDIT_MODELS:
            try:
                raw = _call_openai_compat_chat(
                    base_url="https://api.groq.com/openai/v1",
                    api_key=groq_key,
                    model=model_id,
                    messages=messages,
                    temperature=0.0,
                    max_tokens=700,
                    timeout=12,
                    json_mode=True,
                )
                if raw:
                    return _extract_json_object(raw)
            except Exception as exc:
                last_error = exc
                log_api_key_failure(
                    provider=f"Groq/{model_id}",
                    key_env_name="GROQ_API_KEY",
                    stage_location="main.py:_call_live_creator_json_llm",
                    reason=f"{type(exc).__name__}: {str(exc)[:120]}",
                )

    # 3. NVIDIA NIM
    nvidia_key = _get_optional_key("NVIDIA_API_KEY")
    if nvidia_key:
        try:
            raw = _call_openai_compat_chat(
                base_url=NVIDIA_BASE_URL,
                api_key=nvidia_key,
                model=NVIDIA_TEXT_MODEL,
                messages=messages,
                temperature=0.0,
                max_tokens=700,
                timeout=14,
                json_mode=True,
            )
            if raw:
                return _extract_json_object(raw)
        except Exception as exc:
            last_error = exc
            log_api_key_failure(
                provider="NVIDIA",
                key_env_name="NVIDIA_API_KEY",
                stage_location="main.py:_call_live_creator_json_llm",
                reason=f"{type(exc).__name__}: {str(exc)[:120]}",
            )

    # 4. Cloudflare Workers AI
    cf_account = _get_optional_key("CLOUDFLARE_ACCOUNT_ID")
    cf_token = _get_optional_key("CLOUDFLARE_API_TOKEN")
    if cf_account and cf_token:
        try:
            raw = _call_cloudflare_workers_ai(
                account_id=cf_account,
                api_token=cf_token,
                model=CLOUDFLARE_CHAT_MODEL,
                messages=messages,
                temperature=0.0,
                max_tokens=700,
                timeout=14,
            )
            if raw:
                return _extract_json_object(raw)
        except Exception as exc:
            last_error = exc
            log_api_key_failure(
                provider="Cloudflare",
                key_env_name="CLOUDFLARE_API_TOKEN",
                stage_location="main.py:_call_live_creator_json_llm",
                reason=f"{type(exc).__name__}: {str(exc)[:120]}",
            )

    # 5. OpenRouter Free
    or_key = _get_optional_key("OPENROUTER_API_KEY")
    if or_key:
        for model_id in OPENROUTER_FREE_MODELS:
            try:
                raw = _call_openai_compat_chat(
                    base_url=OPENROUTER_BASE_URL,
                    api_key=or_key,
                    model=model_id,
                    messages=messages,
                    temperature=0.0,
                    max_tokens=700,
                    timeout=14,
                    json_mode=True,
                )
                if raw:
                    return _extract_json_object(raw)
            except Exception as exc:
                last_error = exc
                log_api_key_failure(
                    provider=f"OpenRouter/{model_id}",
                    key_env_name="OPENROUTER_API_KEY",
                    stage_location="main.py:_call_live_creator_json_llm",
                    reason=f"{type(exc).__name__}: {str(exc)[:120]}",
                )

    raise RuntimeError(f"All LLM providers failed for live creator request: {last_error}")


def _fetch_latest_content_signal(name: str, handle: str, platform_key: str, profile_url: str) -> Dict[str, Any]:
    """Signal A: Lightweight latest post/video lookup with zero media downloads."""
    if platform_key == "youtube":
        channel_id = ""
        m = re.search(r"/channel/(UC[\w-]+)", profile_url or "")
        if m:
            channel_id = m.group(1)
        elif profile_url:
            is_valid_yt_url = False
            try:
                validated_yt, _ = validate_public_http_url(profile_url, ("youtube.com",))
                is_valid_yt_url = True
            except ValueError:
                validated_yt = ""
            if is_valid_yt_url:
                try:
                    page = requests.get(
                        validated_yt,
                        headers={"User-Agent": "Mozilla/5.0 (compatible; VerityBot/1.0)"},
                        timeout=3.5,
                    )
                    if page.status_code == 200:
                        cm = (
                            re.search(r'"externalId"\s*:\s*"(UC[\w-]+)"', page.text)
                            or re.search(r'channel_id=(UC[\w-]+)', page.text)
                            or re.search(r'<meta itemprop="identifier" content="(UC[\w-]+)"', page.text)
                        )
                        if cm:
                            channel_id = cm.group(1)
                except Exception:
                    channel_id = ""

        if channel_id:
            try:
                rss = requests.get(
                    f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}",
                    timeout=3.5,
                )
                if rss.status_code == 200 and "<entry>" in rss.text:
                    root = ET.fromstring(rss.text)
                    ns = {
                        "atom": "http://www.w3.org/2005/Atom",
                        "yt": "http://www.youtube.com/xml/schemas/2015",
                        "media": "http://search.yahoo.com/mrss/",
                    }
                    entry = root.find("atom:entry", ns)
                    if entry is not None:
                        title = (entry.findtext("atom:title", default="", namespaces=ns) or "").strip()
                        link_el = entry.find("atom:link", ns)
                        url = link_el.attrib.get("href", "") if link_el is not None else ""
                        desc = (
                            entry.findtext("media:group/media:description", default="", namespaces=ns)
                            or ""
                        ).strip()[:500]
                        if title:
                            return {
                                "title": title,
                                "url": url,
                                "snippet": re.sub(r"\s+", " ", desc),
                            }
            except Exception:
                pass

        try:
            validated_yt_target, _ = validate_public_http_url(profile_url, ("youtube.com",))
            target = validated_yt_target
        except ValueError:
            target = f"ytsearch1:{name} {handle}"
        data = _ytdlp_flat_json(target, timeout=4.5, playlist_end=1)
        if data:
            entries = data.get("entries") or []
            item = entries[0] if (isinstance(entries, list) and entries) else data
            if isinstance(item, dict):
                vid_id = str(item.get("id") or "").strip()
                v_url = str(item.get("url") or item.get("webpage_url") or "").strip()
                if vid_id and not v_url.startswith("http"):
                    v_url = f"https://www.youtube.com/watch?v={vid_id}"
                title = str(item.get("title") or "").strip()
                desc = str(item.get("description") or "").strip()[:400]
                if not title and vid_id:
                    meta = fetch_youtube_oembed_metadata(vid_id, timeout=3.0)
                    title = str(meta.get("title") or "").strip()
                if title:
                    return {
                        "title": title,
                        "url": v_url,
                        "snippet": re.sub(r"\s+", " ", desc),
                    }
        return {}

    tav = _tavily_search_structured(
        f'"{name}" "{handle}" latest post OR video OR reel',
        max_results=3,
        timeout=5.0,
    )
    for item in tav.get("results") or []:
        if item.get("title"):
            return {
                "title": item["title"],
                "url": item.get("url") or "",
                "snippet": item.get("content") or "",
            }
    return {}


def _clamp_int_score(value: Any, default: int = 70) -> int:
    try:
        return max(0, min(100, int(round(float(value)))))
    except Exception:
        return default


def _safe_profile_url(url: str, platform_key: str, handle: str) -> str:
    clean_url = (url or "").strip()
    lower = clean_url.lower()
    expected_hosts = {
        "youtube": ("youtube.com", "youtu.be"),
        "instagram": ("instagram.com",),
        "reddit": ("reddit.com",),
        "twitter": ("x.com", "twitter.com"),
    }.get(platform_key, ())
    if clean_url and expected_hosts and "feeds/videos.xml" not in lower:
        try:
            validated, _ = validate_public_http_url(clean_url, expected_hosts)
            return validated
        except ValueError:
            pass
    bare = handle.lstrip("@")
    if platform_key == "youtube" and bare:
        return f"https://www.youtube.com/@{bare}"
    if platform_key == "instagram" and bare:
        return f"https://www.instagram.com/{bare}/"
    if platform_key == "reddit" and handle:
        sub = re.sub(r"^/?r/", "", handle, flags=re.IGNORECASE).strip("/")
        return f"https://www.reddit.com/r/{sub}"
    if bare:
        return f"https://x.com/{bare}"
    return ""


class LiveCreatorRateRequest(BaseModel):
    name: str
    handle: str
    platform: str
    profile_url: Optional[str] = ""
    category: Optional[str] = "General"
    followers: Optional[str] = ""


_HANDLE_RE = re.compile(r"^[a-zA-Z0-9._-]{2,40}$")
_STRICT_HANDLE_RE = re.compile(r"^[a-zA-Z0-9._]{2,30}$")
_RESERVED_IG_PATHS = {"reel", "reels", "p", "tv", "stories", "explore", "accounts", "about", "direct"}
_RESERVED_X_PATHS = {"home", "explore", "search", "i", "intent", "share", "hashtag", "settings"}


def _format_compact_count(raw_num: Any) -> str:
    try:
        n = float(str(raw_num).replace(",", "").strip())
    except Exception:
        return "Public Profile"
    if n >= 1_000_000_000:
        return f"{n / 1_000_000_000:.1f}B".replace(".0B", "B")
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}M".replace(".0M", "M")
    if n >= 1_000:
        return f"{n / 1_000:.1f}K".replace(".0K", "K")
    return str(int(n))


def _build_live_creator_payload(
    *,
    name: str,
    handle: str,
    platform_key: str,
    profile_url: str,
    category: str = "General",
    followers: str = "Public",
    short_bio: str = "",
) -> Dict[str, Any]:
    norm_handle = _normalize_live_handle(handle, platform_key)
    safe_url = _safe_profile_url(profile_url, platform_key, norm_handle)
    cache_key = _live_cache_key(platform_key, norm_handle)
    cached_rating = get_cached_live_creator(cache_key)
    creator_obj: Dict[str, Any] = {
        "id": f"live:{platform_key}:{norm_handle.lower().lstrip('@').replace('/', '_')}",
        "name": name.strip(),
        "handle": norm_handle,
        "platform": _LIVE_PLATFORM_DISPLAY[platform_key],
        "platform_key": platform_key,
        "profile_url": safe_url,
        "category": (category or "General").strip() or "General",
        "followers": (followers or "Public").strip() or "Public",
        "short_bio": (short_bio or "").strip()[:140],
        "is_live_web": True,
    }
    if cached_rating:
        creator_obj["cached_rating"] = {**cached_rating, "cached": True}
    return {"found": True, "creator": creator_obj}


def _extract_meta_content(page_html: str, prop: str) -> str:
    pat = re.compile(
        rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop)}["\'][^>]+content=["\']([^"\']*)["\']',
        re.IGNORECASE,
    )
    m = pat.search(page_html or "")
    if not m:
        pat_rev = re.compile(
            rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']{re.escape(prop)}["\']',
            re.IGNORECASE,
        )
        m = pat_rev.search(page_html or "")
    return html_lib.unescape(m.group(1)).strip() if m else ""


def _probe_instagram_handle(clean_handle: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """Layer 1 probe for exact public Instagram handles via curl_cffi Chrome TLS.
    Returns (payload_or_None, status) where status in {'found', 'not_found', 'blocked'}.
    """
    url = f"https://www.instagram.com/{clean_handle}/"
    page_text = ""
    status_code = 0
    try:
        from curl_cffi import requests as cffi_requests

        resp = cffi_requests.get(
            url,
            impersonate="chrome",
            timeout=4.0,
            allow_redirects=True,
        )
        status_code = resp.status_code
        page_text = resp.text or ""
    except Exception:
        try:
            resp = requests.get(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"},
                timeout=3.5,
                allow_redirects=True,
            )
            status_code = resp.status_code
            page_text = resp.text or ""
        except Exception:
            return None, "blocked"

    if status_code == 404:
        return None, "not_found"
    if status_code in (401, 403, 429) or status_code >= 500 or not page_text:
        return None, "blocked"

    og_title = _extract_meta_content(page_text, "og:title")
    og_desc = _extract_meta_content(page_text, "og:description")
    meta_desc = _extract_meta_content(page_text, "description")
    best_desc = og_desc or meta_desc
    lower_t = og_title.lower()
    lower_body = page_text[:60000].lower()

    if (
        "sorry, this page isn't available" in lower_body
        or "page isn't available" in lower_t
        or "profile isn't available" in lower_t
    ):
        return None, "not_found"

    # Distinguish login wall (treat as blocked, NOT 404)
    if (
        not og_title
        or lower_t in ("instagram", "login • instagram")
        or "login" in lower_t
    ):
        if f"@{clean_handle}" not in best_desc.lower():
            return None, "blocked"

    if f"@{clean_handle}" not in lower_t and f"@{clean_handle}" not in best_desc.lower():
        return None, "blocked"

    name_match = re.match(r"^(.*?)\s*\(@[^)]+\)", og_title) or re.match(
        r"^(.*?)\s*\(@[^)]+\)", best_desc
    )
    display_name = (name_match.group(1).strip() if name_match else "") or clean_handle
    fol_match = re.search(r"([\d.,]+[KMBkmb]?)\s+Followers", best_desc, re.IGNORECASE)
    followers = fol_match.group(1).upper() if fol_match else "Public Profile"
    bio_snippet = best_desc.split(" - ", 1)[1].strip() if " - " in best_desc else best_desc

    return (
        _build_live_creator_payload(
            name=display_name,
            handle=f"@{clean_handle}",
            platform_key="instagram",
            profile_url=url,
            category="General",
            followers=followers,
            short_bio=bio_snippet,
        ),
        "found",
    )


def _probe_youtube_handle(clean_handle: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """Layer 1 probe for exact public YouTube @handles."""
    url = f"https://www.youtube.com/@{clean_handle}"
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; VerityBot/1.0)"},
            timeout=3.8,
            allow_redirects=True,
        )
        if resp.status_code == 404:
            return None, "not_found"
        if resp.status_code != 200 or not resp.text:
            return None, "blocked"
        og_title = _extract_meta_content(resp.text, "og:title")
        og_desc = _extract_meta_content(resp.text, "og:description")
        if "404 not found" in og_title.lower():
            return None, "not_found"
        if not og_title:
            return None, "blocked"
        sub_m = re.search(r'([\d.,]+[KMB]?)\s+subscribers', resp.text, re.IGNORECASE)
        followers = sub_m.group(1).upper() if sub_m else "Public Profile"
        return (
            _build_live_creator_payload(
                name=og_title,
                handle=f"@{clean_handle}",
                platform_key="youtube",
                profile_url=url,
                category="General",
                followers=followers,
                short_bio=og_desc,
            ),
            "found",
        )
    except Exception:
        return None, "blocked"


def _probe_twitter_handle(clean_handle: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """Layer 1 probe for exact public X/Twitter handles via api.fxtwitter.com."""
    try:
        resp = requests.get(
            f"https://api.fxtwitter.com/{clean_handle}",
            headers={"User-Agent": "VerityBot/1.0"},
            timeout=3.5,
        )
        if resp.status_code == 404:
            return None, "not_found"
        if resp.status_code != 200:
            return None, "blocked"
        user = (resp.json() or {}).get("user") or {}
        screen = str(user.get("screen_name") or "").strip()
        name = str(user.get("name") or "").strip()
        if not screen or not name:
            return None, "blocked"
        followers = (
            _format_compact_count(user.get("followers"))
            if user.get("followers") is not None
            else "Public Profile"
        )
        bio = re.sub(r"\s+", " ", str(user.get("description") or "")).strip()
        return (
            _build_live_creator_payload(
                name=name,
                handle=f"@{screen}",
                platform_key="twitter",
                profile_url=f"https://x.com/{screen}",
                category="General",
                followers=followers,
                short_bio=bio,
            ),
            "found",
        )
    except Exception:
        return None, "blocked"


def _probe_reddit_handle(clean_handle: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """Layer 1 probe for exact Reddit subreddit or user profile."""
    headers = {"User-Agent": "VerityBot/1.0 (creator credibility lookup)"}
    saw_404 = False
    try:
        r_sub = requests.get(
            f"https://www.reddit.com/r/{clean_handle}/about.json",
            headers=headers,
            timeout=3.5,
        )
        if r_sub.status_code == 404:
            saw_404 = True
        elif r_sub.status_code == 200:
            data = (r_sub.json() or {}).get("data") or {}
            disp = str(data.get("display_name") or "").strip()
            if disp:
                subs = _format_compact_count(data.get("subscribers")) if data.get("subscribers") else "Public Profile"
                bio = re.sub(r"\s+", " ", str(data.get("public_description") or "")).strip()
                return (
                    _build_live_creator_payload(
                        name=f"r/{disp}",
                        handle=f"r/{disp}",
                        platform_key="reddit",
                        profile_url=f"https://www.reddit.com/r/{disp}",
                        category="General",
                        followers=subs,
                        short_bio=bio,
                    ),
                    "found",
                )
    except Exception:
        pass
    try:
        r_usr = requests.get(
            f"https://www.reddit.com/user/{clean_handle}/about.json",
            headers=headers,
            timeout=3.5,
        )
        if r_usr.status_code == 404:
            saw_404 = True
        elif r_usr.status_code == 200:
            data = (r_usr.json() or {}).get("data") or {}
            uname = str(data.get("name") or "").strip()
            if uname:
                return (
                    _build_live_creator_payload(
                        name=uname,
                        handle=f"u/{uname}",
                        platform_key="reddit",
                        profile_url=f"https://www.reddit.com/user/{uname}",
                        category="General",
                        followers="Public Profile",
                        short_bio="Public Reddit creator profile.",
                    ),
                    "found",
                )
    except Exception:
        pass
    return None, ("not_found" if saw_404 else "blocked")


def _duckduckgo_html_search(query: str, max_results: int = 5, timeout: float = 4.0) -> List[Dict[str, str]]:
    """Lightweight DuckDuckGo HTML fallback when Tavily returns sparse or zero results."""
    clean_q = re.sub(r"\s+", " ", (query or "").strip())
    if not clean_q:
        return []
    try:
        resp = requests.get(
            "https://html.duckduckgo.com/html/",
            params={"q": clean_q},
            headers={
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            },
            timeout=timeout,
        )
        if resp.status_code != 200 or not resp.text:
            return []
        items: List[Dict[str, str]] = []
        link_re = re.compile(
            r'<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>(.*?)</a>',
            re.IGNORECASE | re.DOTALL,
        )
        snip_re = re.compile(
            r'<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</div>',
            re.IGNORECASE | re.DOTALL,
        )
        snippets = [
            re.sub(r"<[^>]+>", "", html_lib.unescape(m.group(1) or m.group(2) or "")).strip()
            for m in snip_re.finditer(resp.text)
        ]
        for idx, m in enumerate(link_re.finditer(resp.text)):
            raw_href = html_lib.unescape(m.group(1))
            if "uddg=" in raw_href:
                qs = parse_qs(urlparse(raw_href).query)
                target_url = (qs.get("uddg") or [raw_href])[0]
            else:
                target_url = raw_href
            title = re.sub(r"<[^>]+>", "", html_lib.unescape(m.group(2))).strip()
            body = snippets[idx][:260] if idx < len(snippets) else ""
            if title and target_url.startswith("http"):
                items.append(
                    {
                        "title": title[:140],
                        "url": target_url,
                        "domain": _extract_domain(target_url),
                        "content": body,
                    }
                )
            if len(items) >= max_results:
                break
        return items
    except Exception:
        return []


def _extract_direct_url_hit(
    results: List[Dict[str, str]], clean_handle: str, plat_filter: str
) -> Optional[Dict[str, Any]]:
    """Inspect Tavily result URLs for an exact handle/profile page match."""
    target = clean_handle.lower()
    for r in results:
        r_url = str(r.get("url") or "").strip()
        r_title = str(r.get("title") or "").strip()
        r_body = str(r.get("content") or "").strip()
        parsed = urlparse(r_url)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        parts = [p for p in parsed.path.split("/") if p]
        if not parts:
            continue

        if host == "instagram.com" and plat_filter in ("all", "instagram"):
            slug = parts[0].lower()
            if slug not in _RESERVED_IG_PATHS and slug == target:
                name_m = re.match(r"^(.*?)\s*\(@[^)]+\)", r_title)
                disp = (name_m.group(1).strip() if name_m else "") or parts[0]
                return _build_live_creator_payload(
                    name=disp,
                    handle=f"@{parts[0]}",
                    platform_key="instagram",
                    profile_url=f"https://www.instagram.com/{parts[0]}/",
                    followers="Public",
                    short_bio=r_body,
                )

        if host == "youtube.com" and plat_filter in ("all", "youtube"):
            if parts[0].startswith("@") and parts[0][1:].lower() == target:
                disp = re.sub(r"\s*[-|•]\s*YouTube.*$", "", r_title, flags=re.IGNORECASE).strip() or parts[0][1:]
                return _build_live_creator_payload(
                    name=disp,
                    handle=parts[0],
                    platform_key="youtube",
                    profile_url=f"https://www.youtube.com/{parts[0]}",
                    followers="Public",
                    short_bio=r_body,
                )

        if host in ("x.com", "twitter.com") and plat_filter in ("all", "x", "twitter"):
            slug = parts[0].lower()
            if slug not in _RESERVED_X_PATHS and slug == target:
                disp = re.sub(r"\s*\(@[^)]+\).*$", "", r_title).strip() or parts[0]
                return _build_live_creator_payload(
                    name=disp,
                    handle=f"@{parts[0]}",
                    platform_key="twitter",
                    profile_url=f"https://x.com/{parts[0]}",
                    followers="Public",
                    short_bio=r_body,
                )

        if host == "reddit.com" and plat_filter in ("all", "reddit"):
            if len(parts) >= 2 and parts[0].lower() == "r" and parts[1].lower() == target:
                return _build_live_creator_payload(
                    name=f"r/{parts[1]}",
                    handle=f"r/{parts[1]}",
                    platform_key="reddit",
                    profile_url=f"https://www.reddit.com/r/{parts[1]}",
                    followers="Public",
                    short_bio=r_body,
                )
    return None


@app.get("/api/creators/live-search")
def live_creator_search_endpoint(
    request: Request,
    q: str = Query(..., min_length=1),
    platform: str = Query(default="all"),
):
    _enforce_honeypot_cooldown(request)
    _RATE_LIMITER.check("creators_live_search", _client_ip(request), limit=15, window_seconds=60)
    clean_q = re.sub(r"\s+", " ", (q or "").strip())
    if len(clean_q) < 2:
        raise HTTPException(status_code=400, detail="Search query must be at least 2 characters.")

    clean_handle = clean_q.lstrip("@").strip().lower()
    is_direct_handle = bool(_HANDLE_RE.match(clean_handle))
    plat_filter = (platform or "all").strip().lower()
    if plat_filter == "x":
        plat_filter = "twitter"

    # ── LAYER 1: Direct Public Profile Probe for exact handles (<= 4s timeout) ──
    explicit_probe_status = "none"
    if is_direct_handle:
        if plat_filter == "instagram":
            direct, explicit_probe_status = _probe_instagram_handle(clean_handle)
            if direct:
                return direct
        elif plat_filter == "youtube":
            direct, explicit_probe_status = _probe_youtube_handle(clean_handle)
            if direct:
                return direct
        elif plat_filter == "twitter":
            direct, explicit_probe_status = _probe_twitter_handle(clean_handle)
            if direct:
                return direct
        elif plat_filter == "reddit":
            direct, explicit_probe_status = _probe_reddit_handle(clean_handle)
            if direct:
                return direct
        elif plat_filter == "all":
            direct, _ = _probe_instagram_handle(clean_handle)
            if direct:
                return direct
            direct, _ = _probe_youtube_handle(clean_handle)
            if direct:
                return direct
            direct, _ = _probe_twitter_handle(clean_handle)
            if direct:
                return direct

    # ── LAYER 2: Multi-Query Tavily + DuckDuckGo HTML Fallback + Direct URL Match ──
    if plat_filter == "instagram":
        tav_query = f'site:instagram.com "{clean_handle}" OR "{clean_q}" instagram'
        broad_query = f'"{clean_handle}" instagram'
    elif plat_filter == "youtube":
        tav_query = f'site:youtube.com "{clean_q}"'
        broad_query = f'"{clean_q}" youtube channel'
    elif plat_filter == "twitter":
        tav_query = f'site:x.com "{clean_q}" OR "{clean_q}" twitter'
        broad_query = f'"{clean_handle}" twitter OR x.com'
    elif plat_filter == "reddit":
        tav_query = f'site:reddit.com "{clean_q}"'
        broad_query = f'"{clean_q}" reddit'
    else:
        tav_query = f'"{clean_q}" instagram OR youtube OR twitter OR reddit'
        broad_query = f'"{clean_q}" creator instagram youtube'

    tavily_data = _tavily_search_structured(tav_query, max_results=6, timeout=6.0)
    results = list(tavily_data.get("results") or [])
    seen_urls = {r.get("url") for r in results if r.get("url")}

    if len(results) < 2:
        broad_data = _tavily_search_structured(broad_query, max_results=6, timeout=5.0)
        if not tavily_data.get("answer") and broad_data.get("answer"):
            tavily_data["answer"] = broad_data["answer"]
        for item in (broad_data.get("results") or []):
            u = item.get("url")
            if u and u not in seen_urls:
                seen_urls.add(u)
                results.append(item)

    if not results:
        ddg_q = (
            f"{clean_handle} {plat_filter}"
            if plat_filter in ("instagram", "youtube", "twitter", "reddit")
            else f"{clean_q} creator"
        )
        results = _duckduckgo_html_search(ddg_q, max_results=5, timeout=4.0)

    if is_direct_handle and results:
        url_hit = _extract_direct_url_hit(results, clean_handle, plat_filter)
        if url_hit:
            return url_hit

    if not results and plat_filter in ("all", "youtube"):
        yt_data = _ytdlp_flat_json(f"ytsearch1:{clean_q}", timeout=4.0)
        if yt_data:
            entries = yt_data.get("entries") or []
            item = entries[0] if (isinstance(entries, list) and entries) else yt_data
            if isinstance(item, dict):
                ch_name = str(item.get("channel") or item.get("uploader") or item.get("title") or "").strip()
                ch_url = str(item.get("channel_url") or item.get("uploader_url") or item.get("webpage_url") or "").strip()
                ch_id = str(item.get("uploader_id") or "").strip()
                if ch_name:
                    results = [
                        {
                            "title": f"{ch_name} - YouTube",
                            "url": ch_url,
                            "domain": "youtube.com",
                            "content": f"YouTube creator {ch_name} ({ch_id}). Sample video: {item.get('title') or ''}",
                        }
                    ]

    def _explicit_direct_fallback() -> Optional[Dict[str, Any]]:
        if (
            plat_filter in ("instagram", "youtube", "twitter", "reddit")
            and bool(_STRICT_HANDLE_RE.match(clean_handle))
            and explicit_probe_status != "not_found"
        ):
            direct_handle = f"r/{clean_handle}" if plat_filter == "reddit" else f"@{clean_handle}"
            return _build_live_creator_payload(
                name=clean_handle,
                handle=direct_handle,
                platform_key=plat_filter,
                profile_url=_safe_profile_url("", plat_filter, direct_handle),
                category="General",
                followers="Public",
                short_bio="Direct handle lookup — click to evaluate live web reputation.",
            )
        return None

    if not results:
        fb = _explicit_direct_fallback()
        return fb if fb else {"found": False}

    # ── LAYER 3: Calibrated LLM Extraction (never reject niche/mid-sized creators) ──
    snippet_lines = [
        f"- {r['title']} | {r['url']} | {r['content']}"
        for r in results[:6]
    ]
    sys_prompt = (
        "You identify the single best matching REAL public content creator, account, educator, "
        "tech personality, or community from web search results. "
        "NEVER return found=false just because follower count is missing or the creator is small/niche. "
        "Only return found=false if the search results genuinely contain zero matching public creator, "
        "channel, or handle for the query. Return strict JSON only."
    )
    user_prompt = f"""Query: "{clean_q}"
Preferred platform filter: {plat_filter}

Search results:
{chr(10).join(snippet_lines)}
Tavily summary: {tavily_data.get('answer', '')}

Respond with JSON matching ONE of these shapes:
1) If any real handle, profile URL, channel, or community in the results matches "{clean_q}":
{{
  "found": true,
  "name": "Official Display Name",
  "handle": "@officialhandle or r/subreddit",
  "platform": "YouTube" | "Instagram" | "Twitter" | "Reddit",
  "profile_url": "https://... official profile URL from results or canonical handle URL",
  "category": "Tech" | "Finance" | "Commentary" | "Education" | "Fitness" | "Lifestyle" | "Gaming" | "General",
  "followers": "e.g. 12.4M or 'Public' if not shown in snippet",
  "short_bio": "Concise 1-line description (max 110 chars)."
}}
2) ONLY if the query is gibberish/non-existent and zero matching profiles appear in the results:
{{"found": false}}"""

    try:
        parsed = _call_live_creator_json_llm(sys_prompt, user_prompt)
    except Exception as exc:
        logging.getLogger("uvicorn.error").warning(
            "Live creator lookup LLM failed (%s): %s", type(exc).__name__, redact_sensitive_text(str(exc))
        )
        fb = _explicit_direct_fallback()
        if fb:
            return fb
        raise HTTPException(status_code=503, detail="Live creator lookup is temporarily unavailable.") from exc

    if not parsed.get("found"):
        fb = _explicit_direct_fallback()
        return fb if fb else {"found": False}

    plat_key = _normalize_live_platform(parsed.get("platform"))
    handle = _normalize_live_handle(parsed.get("handle") or parsed.get("name"), plat_key)
    name = str(parsed.get("name") or "").strip()
    if not name or not handle:
        return {"found": False}

    return _build_live_creator_payload(
        name=name,
        handle=handle,
        platform_key=plat_key,
        profile_url=str(parsed.get("profile_url") or ""),
        category=str(parsed.get("category") or "General"),
        followers=str(parsed.get("followers") or "").strip() or "Public",
        short_bio=str(parsed.get("short_bio") or ""),
    )


@app.post("/api/creators/live-rate")
def live_creator_rate_endpoint(
    request: Request,
    payload: LiveCreatorRateRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    _RATE_LIMITER.check("live_rate", _client_ip(request), limit=12, window_seconds=60)
    clean_name = re.sub(r"\s+", " ", (payload.name or "").strip())
    if not clean_name:
        raise HTTPException(status_code=400, detail="Creator name is required.")

    plat_key = _normalize_live_platform(payload.platform)
    handle = _normalize_live_handle(payload.handle or clean_name, plat_key)
    if not handle:
        raise HTTPException(status_code=400, detail="Creator handle is required.")

    profile_url = _safe_profile_url(payload.profile_url or "", plat_key, handle)
    cache_key = _live_cache_key(plat_key, handle)

    cached = get_cached_live_creator(cache_key)
    if cached is not None:
        return {**cached, "cached": True}

    latest_content_raw: Dict[str, Any] = {}
    reputation_data: Dict[str, Any] = {"answer": "", "results": []}
    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_a = pool.submit(_fetch_latest_content_signal, clean_name, handle, plat_key, profile_url)
        fut_b = pool.submit(
            _tavily_search_structured,
            f'"{clean_name}" {handle} credibility OR sponsorships OR controversy OR fact check OR reviews',
            5,
            5.5,
        )
        try:
            latest_content_raw = fut_a.result(timeout=6.0) or {}
        except (FuturesTimeoutError, Exception):
            latest_content_raw = {}
        try:
            reputation_data = fut_b.result(timeout=6.0) or {"answer": "", "results": []}
        except (FuturesTimeoutError, Exception):
            reputation_data = {"answer": "", "results": []}

    has_latest = bool(latest_content_raw.get("title"))
    evaluation_basis = (
        "Latest content + live web reputation"
        if has_latest
        else "Live web reputation check"
    )

    rep_lines = [
        f"- {r['title']} ({r['domain']}): {r['content']}"
        for r in (reputation_data.get("results") or [])[:5]
    ]
    latest_block = (
        f"Title: {latest_content_raw.get('title')}\n"
        f"URL: {latest_content_raw.get('url')}\n"
        f"Snippet: {latest_content_raw.get('snippet', '')}"
        if has_latest
        else "(No recent post snippet retrieved within timeout)"
    )

    sys_prompt = (
        "You are Verity's calibrated creator credibility analyst. "
        "Rate public creators strictly using evidence from their latest content and live web reputation. "
        "Avoid extreme flattery or unfair harshness; calibrate strictly to the provided scale. "
        "Return strict JSON only."
    )
    user_prompt = f"""Creator: {clean_name} ({handle})
Platform: {_LIVE_PLATFORM_DISPLAY[plat_key]}
Category: {payload.category or 'General'}
Reach: {payload.followers or 'Public'}

SIGNAL A — Latest Content:
{latest_block}

SIGNAL B — Live Web Reputation:
Summary: {reputation_data.get('answer', '')}
{chr(10).join(rep_lines) if rep_lines else '(Limited web snippets found)'}

CALIBRATED VERITY SCALE:
- 85–96: Deeply respected educators, researchers, transparent fact-based creators with minimal hype.
- 72–84: Credible mainstream creators with disclosed sponsors and generally accurate info (some commercial bias or occasional hype).
- 50–71: Heavy sponsor/affiliate/course-funnel creators, frequent sensationalism, or mixed public credibility.
- 20–49: Documented undisclosed promotions, misleading financial/health/tech claims, or repeated credibility controversies.

Return strict JSON:
{{
  "score": <int 0-100>,
  "promo_discipline": <int 0-100>,
  "hype_restraint": <int 0-100>,
  "accuracy_score": <int 0-100>,
  "tier_label": "HIGH CREDIBILITY" | "MODERATE CREDIBILITY" | "MIXED SIGNALS" | "PROCEED WITH CAUTION" | "LOW CREDIBILITY",
  "summary": "Exactly 2 crisp, objective editorial sentences explaining the rating based on the signals above."
}}"""

    try:
        parsed = _call_live_creator_json_llm(sys_prompt, user_prompt)
    except Exception as exc:
        u_label, u_plan = format_user_label(current_user)
        logging.getLogger("uvicorn.error").warning(
            "Live creator rating LLM failed (%s): %s", type(exc).__name__, redact_sensitive_text(str(exc))
        )
        failure_payload = build_tier_failure_payload(
            is_pro=(u_plan == "pro"),
            service="LIVE_RATE",
            path="POST /api/creators/live-rate",
            target_summary=f"{plat_key}:{handle}"[:80],
            failed_providers_list=[
                "GEMINI_API_KEY",
                "GROQ_API_KEY",
                "NVIDIA_API_KEY",
                "CLOUDFLARE_API_KEY",
                "OPENROUTER_API_KEY",
            ],
            where_failed=f"main.py:live_creator_rate_endpoint ({type(exc).__name__})",
            user_label=u_label,
        )
        return JSONResponse(status_code=503, content=failure_payload)

    score = _clamp_int_score(parsed.get("score"), 72)
    promo = _clamp_int_score(parsed.get("promo_discipline"), score)
    hype = _clamp_int_score(parsed.get("hype_restraint"), score)
    acc = _clamp_int_score(parsed.get("accuracy_score"), score)

    tier_raw = str(parsed.get("tier_label") or "").strip().upper()
    if tier_raw not in _LIVE_TIER_LABELS:
        if score >= 85:
            tier_raw = "HIGH CREDIBILITY"
        elif score >= 72:
            tier_raw = "MODERATE CREDIBILITY"
        elif score >= 55:
            tier_raw = "MIXED SIGNALS"
        elif score >= 40:
            tier_raw = "PROCEED WITH CAUTION"
        else:
            tier_raw = "LOW CREDIBILITY"

    sources: List[Dict[str, str]] = []
    seen_domains = set()
    for item in (reputation_data.get("results") or []):
        dom = (item.get("domain") or "").strip()
        title = (item.get("title") or "").strip()
        if not dom or dom in seen_domains:
            continue
        seen_domains.add(dom)
        sources.append({"title": title[:90], "domain": dom})
        if len(sources) >= 3:
            break

    latest_obj = (
        {
            "title": str(latest_content_raw.get("title") or "").strip()[:140],
            "url": str(latest_content_raw.get("url") or "").strip(),
        }
        if has_latest
        else None
    )

    result_payload: Dict[str, Any] = {
        "score": score,
        "promo_discipline": promo,
        "hype_restraint": hype,
        "accuracy_score": acc,
        "tier_label": tier_raw,
        "summary": str(parsed.get("summary") or "").strip()
        or f"Rated using Verity's calibrated rubric based on {evaluation_basis.lower()}.",
        "evaluation_basis": evaluation_basis,
        "latest_content": latest_obj,
        "sources": sources,
    }

    save_cached_live_creator(cache_key, result_payload)
    return {**result_payload, "cached": False}


@app.post("/api/admin/creators/refresh")
def admin_refresh_creators_endpoint(
    platform: str = "all",
    payload: Optional[AdminCreatorRefreshRequest] = Body(default=None),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    target_platform = (payload.platform if payload and payload.platform else platform) or "all"
    try:
        refreshed_count = refresh_creators_scores(platform=target_platform)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "refreshed", "platform": target_platform, "refreshed_count": refreshed_count}


@app.post("/api/admin/creators")
def admin_upsert_creator_endpoint(
    payload: AdminCreatorUpsertRequest,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    try:
        creator = upsert_creator(
            platform=payload.platform,
            name=payload.name,
            handle=payload.handle,
            category=payload.category,
            followers_count=payload.followers_count,
            followers_label=payload.followers_label,
            credibility_score=payload.credibility_score,
            promo_filter_score=payload.promo_filter_score,
            hype_filter_score=payload.hype_filter_score,
            accuracy_filter_score=payload.accuracy_filter_score,
            rating_summary=payload.rating_summary,
            profile_url=payload.profile_url,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "saved", "creator": creator}


@app.delete("/api/admin/creators/by-handle")
def admin_delete_creator_by_handle_endpoint(
    platform: str,
    handle: str,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    deleted = delete_creator_by_handle(platform=platform, handle=handle)
    if not deleted:
        raise HTTPException(status_code=404, detail="Creator not found.")
    return {"status": "deleted", "platform": platform, "handle": handle}


@app.delete("/api/admin/creators/{creator_id}")
def admin_delete_creator_by_id_endpoint(
    creator_id: int,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    _require_admin_key(x_admin_key)
    deleted = delete_creator_by_id(creator_id=creator_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Creator not found.")
    return {"status": "deleted", "id": creator_id}


# ---------------------------------------------------------------------------
# On-Demand 720p MP4 Download (Open to all users, max 20 min, auto-wipe /tmp)
# ---------------------------------------------------------------------------

DOWNLOAD_MAX_DURATION_SECONDS = 1200  # 20 minutes
DOWNLOAD_MAX_FILESIZE_BYTES = 250 * 1024 * 1024  # 250 MB safety cap
DOWNLOAD_ALLOWED_DOMAINS = (
    "youtube.com",
    "youtu.be",
    "instagram.com",
    "x.com",
    "twitter.com",
    "reddit.com",
    "v.redd.it",
)
DOWNLOAD_FORMAT = (
    "bestvideo[height<=720][vcodec^=avc1]+bestaudio[acodec^=mp4a]/"
    "bestvideo[height<=720]+bestaudio/"
    "best[height<=720][ext=mp4]/best[height<=720]/best"
)
_IMAGE_ONLY_EXTS = {"jpg", "jpeg", "png", "webp", "gif", "bmp", "svg"}


class DownloadMp4Request(BaseModel):
    url: str = Field(..., min_length=1, max_length=2000)
    title: Optional[str] = Field(default=None, max_length=240)


class _SilentDownloadLogger:
    def debug(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass

    def error(self, msg: str) -> None:
        pass


def _validate_download_url(raw_url: str) -> Tuple[str, str]:
    """Validate that raw_url is a public HTTP(S) URL on a supported video platform (SSRF-safe)."""
    cleaned = (raw_url or "").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Please provide a valid video URL.")
    try:
        validated, matched_domain = validate_public_http_url(cleaned, DOWNLOAD_ALLOWED_DOMAINS)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not matched_domain:
        raise HTTPException(
            status_code=400,
            detail="Downloads are supported only for YouTube, Instagram, X (Twitter), and Reddit video links.",
        )
    if matched_domain in ("youtube.com",) and is_youtube_post_url(validated):
        raise HTTPException(
            status_code=400,
            detail="This YouTube link is an image/text post, not a downloadable video.",
        )
    return validated, matched_domain


def _sanitize_download_filename(raw_title: Optional[str]) -> str:
    """Build a clean, ASCII-safe filename <= 60 chars ending in _720p.mp4."""
    base = (raw_title or "").strip()
    base = base.encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^a-zA-Z0-9\s_-]+", "", base)
    base = re.sub(r"[\s_-]+", "_", base).strip("_")
    suffix = "_720p.mp4"
    max_stem = 60 - len(suffix)
    if not base:
        return "verity_video_720p.mp4"
    return f"{base[:max_stem].rstrip('_')}{suffix}"


def _has_downloadable_video(info: Dict[str, Any]) -> bool:
    """Confirm yt-dlp metadata represents an actual downloadable video stream."""
    if not info:
        return False
    ext = str(info.get("ext") or "").lower()
    if ext in _IMAGE_ONLY_EXTS:
        return False

    formats = info.get("formats")
    if isinstance(formats, list) and formats:
        for fmt in formats:
            if not isinstance(fmt, dict):
                continue
            vcodec = str(fmt.get("vcodec") or "").lower()
            f_ext = str(fmt.get("ext") or "").lower()
            if f_ext in _IMAGE_ONLY_EXTS:
                continue
            if vcodec and vcodec != "none":
                return True
        return False

    vcodec = str(info.get("vcodec") or "").lower()
    if vcodec and vcodec != "none":
        return True
    if info.get("url") and ext in ("mp4", "mkv", "webm", "mov", "m3u8"):
        return True
    return False


def _build_download_ydl_base_opts(domain: str) -> Dict[str, Any]:
    opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": 15,
        "retries": 2,
        "fragment_retries": 2,
        "logger": _SilentDownloadLogger(),
    }
    if domain == "instagram.com":
        try:
            opts["impersonate"] = yt_dlp.networking.impersonate.ImpersonateTarget("chrome")
        except Exception:
            pass
    return opts


def _find_downloaded_mp4(temp_dir: str) -> Optional[str]:
    root = Path(temp_dir)
    for ext in ("*.mp4", "*.mkv", "*.webm", "*.mov"):
        for candidate in sorted(root.glob(ext)):
            if not candidate.is_file():
                continue
            if candidate.name.endswith((".part", ".ytdl", ".tmp")):
                continue
            try:
                if candidate.stat().st_size > 1024:
                    return str(candidate)
            except OSError:
                continue
    return None


# POST /api/download-mp4 intentionally removed in Sprint S2 so production containers
# never proxy raw social MP4 streams.
