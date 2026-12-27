"""Permanent, append-only live activity & error monitor for Verity.

Writes strictly sanitized operational telemetry to backend/logs/verity_monitor.log:
- Never truncates or deletes existing log lines (always opened in append mode with flush).
- Never logs raw API keys, passwords, OTPs, JWTs, or private chat contents.
- Stamps every record with both IST (Asia/Kolkata) and UTC timestamps.
"""

from __future__ import annotations

import os
import re
import secrets
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from zoneinfo import ZoneInfo

    _IST_TZ = ZoneInfo("Asia/Kolkata")
except Exception:
    _IST_TZ = timezone(timedelta(hours=5, minutes=30), name="IST")

BASE_DIR = Path(__file__).resolve().parent
LOGS_DIR = BASE_DIR / "logs"
MONITOR_LOG_PATH = LOGS_DIR / "verity_monitor.log"
DEFAULT_SUPPORT_EMAIL = "verity.team.backend@gmail.com"

_LOCK = threading.Lock()

_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
_KEY_PATTERNS = (
    re.compile(r"AIza[0-9A-Za-z_\-]{12,}"),
    re.compile(r"gsk_[0-9A-Za-z]{12,}"),
    re.compile(r"tvly-[0-9A-Za-z_\-]{12,}"),
    re.compile(r"nvapi-[0-9A-Za-z_\-]{12,}"),
    re.compile(r"sk-or-[0-9A-Za-z_\-]{12,}"),
    re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]+", re.IGNORECASE),
)


def get_support_email() -> str:
    """Return configured Verity support email from env (never hardcoded secret)."""
    return (
        os.getenv("SUPPORT_EMAIL")
        or os.getenv("VERITY_SUPPORT_EMAIL")
        or DEFAULT_SUPPORT_EMAIL
    ).strip() or DEFAULT_SUPPORT_EMAIL


def new_incident_id() -> str:
    """Generate a compact, human-readable incident ID (VER-XXXXXX)."""
    return f"VER-{secrets.token_hex(3).upper()}"


def now_timestamps() -> Tuple[str, str]:
    """Return (ist_str, utc_iso_str) down to the second."""
    now_utc = datetime.now(timezone.utc)
    now_ist = now_utc.astimezone(_IST_TZ)
    return now_ist.strftime("%Y-%m-%d %H:%M:%S IST"), now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")


def mask_email(addr: str) -> str:
    clean = str(addr or "").strip()
    if "@" not in clean:
        return "***"
    local, domain = clean.split("@", 1)
    prefix = local[:3] if len(local) >= 4 else local[:1]
    return f"{prefix}***@{domain}"


def sanitize_log_text(text: Any, max_len: int = 240) -> str:
    """Strip newlines, emails, bearer tokens, and key-like fragments before writing logs."""
    raw = str(text or "").replace("\r", " ").replace("\n", " ").strip()
    raw = _EMAIL_RE.sub(lambda m: mask_email(m.group(0)), raw)
    for pat in _KEY_PATTERNS:
        if "Bearer" in pat.pattern:
            raw = pat.sub(r"\1[REDACTED]", raw)
        else:
            raw = pat.sub("[REDACTED_KEY]", raw)
    if len(raw) > max_len:
        raw = raw[: max_len - 3] + "..."
    return raw


def format_user_label(user: Optional[Dict[str, Any]]) -> Tuple[str, str]:
    """Return (user_label, plan) without exposing raw emails."""
    if not user or not isinstance(user, dict):
        return "anonymous", "free"
    uid = user.get("id")
    plan = str(user.get("plan") or "free").strip().lower()
    if plan not in ("pro", "free"):
        plan = "free"
    email = str(user.get("email") or "").strip()
    masked = mask_email(email) if email else "user"
    label = f"id:{uid} ({plan}, {masked})" if uid is not None else f"{masked} ({plan})"
    return label, plan


def _append_raw(text: str) -> None:
    """Append text safely to backend/logs/verity_monitor.log with 0o600 permissions and flush."""
    with _LOCK:
        try:
            LOGS_DIR.mkdir(parents=True, exist_ok=True)
            try:
                os.chmod(LOGS_DIR, 0o700)  # nosemgrep: python.lang.security.audit.insecure-file-permissions.insecure-file-permissions
            except OSError:
                pass
            line = text if text.endswith("\n") else text + "\n"
            with open(MONITOR_LOG_PATH, "a", encoding="utf-8") as fh:
                fh.write(line)
                fh.flush()
            try:
                os.chmod(MONITOR_LOG_PATH, 0o600)
            except OSError:
                pass
        except OSError:
            pass


def log_activity(
    user_label: str = "anonymous",
    plan: str = "free",
    service: str = "API",
    method: str = "GET",
    path: str = "/",
    detail: str = "",
    status_code: int = 200,
    duration_ms: int = 0,
    client_ip: str = "",
) -> None:
    """Append a single clean [ACTIVITY] line for normal user traffic."""
    ist_ts, utc_ts = now_timestamps()
    safe_user = sanitize_log_text(user_label or "anonymous", max_len=80)
    safe_plan = "pro" if str(plan or "").lower() == "pro" else "free"
    safe_service = sanitize_log_text(service or "API", max_len=32).upper()
    safe_method = sanitize_log_text(method or "GET", max_len=10).upper()
    safe_path = sanitize_log_text(path or "/", max_len=120)
    safe_detail = sanitize_log_text(detail, max_len=100)
    safe_ip = sanitize_log_text(client_ip, max_len=45)

    user_disp = safe_user if f"({safe_plan}" in safe_user else f"{safe_user} ({safe_plan})"
    parts = [
        f"[ACTIVITY] {ist_ts} | {utc_ts}",
        f"user={user_disp}",
        f"service={safe_service}",
        f"{safe_method} {safe_path}",
    ]
    if safe_detail:
        parts.append(f"target={safe_detail}")
    if safe_ip:
        parts.append(f"ip={safe_ip}")
    parts.append(f"status={int(status_code)}")
    parts.append(f"{max(0, int(duration_ms))}ms")
    _append_raw(" | ".join(parts))


def log_api_key_failure(
    provider: str,
    key_env_name: str,
    stage_location: str,
    reason: str,
    http_status: Optional[int] = None,
    user_label: str = "anonymous",
    plan: str = "free",
    incident_id: Optional[str] = None,
    action: str = "failover_next",
) -> str:
    """Immediately log an outbound API key/provider failure (by env-var name only, never value)."""
    ist_ts, utc_ts = now_timestamps()
    inc = incident_id or new_incident_id()
    safe_provider = sanitize_log_text(provider, max_len=40)
    safe_key = sanitize_log_text(key_env_name, max_len=48)
    safe_where = sanitize_log_text(stage_location, max_len=80)
    safe_reason = sanitize_log_text(reason, max_len=180)
    safe_user = sanitize_log_text(user_label or "anonymous", max_len=80)
    safe_plan = "pro" if str(plan or "").lower() == "pro" else "free"
    safe_action = sanitize_log_text(action, max_len=32)

    parts = [
        f"[API_KEY_ERROR] {ist_ts} | {utc_ts}",
        f"id={inc}",
        f"key={safe_key} ({safe_provider})",
        f"where={safe_where}",
    ]
    if http_status is not None:
        parts.append(f"status={http_status}")
    parts.extend([
        f"reason={safe_reason}",
        f"user={safe_user}" if f"({safe_plan}" in safe_user else f"user={safe_user} ({safe_plan})",
        f"action={safe_action}",
    ])
    _append_raw(" | ".join(parts))
    return inc


def log_provider_cooldown(
    provider: str,
    modality: str,
    cooldown_seconds: int = 900,
    reason: str = "",
) -> None:
    """Append a single concise [PROVIDER_COOLDOWN] entry when a (provider, modality) enters cooldown."""
    ist_ts, utc_ts = now_timestamps()
    safe_provider = sanitize_log_text(provider, max_len=40)
    safe_modality = sanitize_log_text(modality, max_len=20).lower()
    safe_reason = sanitize_log_text(reason, max_len=140)
    parts = [
        f"[PROVIDER_COOLDOWN] {ist_ts} | {utc_ts}",
        f"provider={safe_provider}",
        f"modality={safe_modality}",
        f"cooldown={int(cooldown_seconds)}s",
    ]
    if safe_reason:
        parts.append(f"reason={safe_reason}")
    _append_raw(" | ".join(parts))


def log_runtime_error(
    where: str,
    error_type: str,
    message: str,
    user_label: str = "anonymous",
    plan: str = "free",
    path: str = "",
    incident_id: Optional[str] = None,
) -> str:
    """Record an unexpected runtime/backend/scraper/DB error with exact location."""
    ist_ts, utc_ts = now_timestamps()
    inc = incident_id or new_incident_id()
    safe_where = sanitize_log_text(where, max_len=90)
    safe_type = sanitize_log_text(error_type, max_len=60)
    safe_msg = sanitize_log_text(message, max_len=240)
    safe_user = sanitize_log_text(user_label or "anonymous", max_len=80)
    safe_plan = "pro" if str(plan or "").lower() == "pro" else "free"
    safe_path = sanitize_log_text(path, max_len=120)

    parts = [
        f"[RUNTIME_ERROR] {ist_ts} | {utc_ts}",
        f"id={inc}",
        f"where={safe_where}",
        f"type={safe_type}",
    ]
    if safe_path:
        parts.append(f"path={safe_path}")
    parts.extend([
        f"user={safe_user}" if f"({safe_plan}" in safe_user else f"user={safe_user} ({safe_plan})",
        f"msg={safe_msg}",
    ])
    _append_raw(" | ".join(parts))
    return inc


def log_total_failure(
    incident_id: str,
    user_label: str,
    plan: str,
    service: str,
    path: str,
    target_summary: str,
    failed_providers_list: List[str],
    where_failed: str = "",
) -> None:
    """Record total exhaustion across primary + all backup APIs for a non-Pro request."""
    ist_ts, utc_ts = now_timestamps()
    chain = " -> ".join(sanitize_log_text(p, 48) for p in (failed_providers_list or [])) or "ALL_PROVIDERS"
    safe_where = sanitize_log_text(where_failed, 160) or "unspecified"
    _append_raw(
        f"[TOTAL_FAILURE] {ist_ts} | {utc_ts} | id={incident_id} | "
        f"user={sanitize_log_text(user_label, 80)} ({sanitize_log_text(plan, 12)}) | "
        f"service={sanitize_log_text(service, 32)} ({sanitize_log_text(path, 80)}) | "
        f"target={sanitize_log_text(target_summary, 90)} | "
        f"failed_chain={chain} | where={safe_where}"
    )


def log_pro_critical_failure(
    incident_id: str,
    user_label: str,
    service: str,
    path: str,
    target_summary: str,
    failed_providers_list: List[str],
    where_failed: str = "",
) -> None:
    """Write a visually highlighted block whenever a Pro user hits total provider failure."""
    ist_ts, utc_ts = now_timestamps()
    chain = " -> ".join(sanitize_log_text(p, 48) for p in (failed_providers_list or [])) or "ALL_PROVIDERS"
    safe_where = sanitize_log_text(where_failed, 240) or "all configured providers"
    block = "\n".join([
        "=" * 80,
        f"[!!! PRO_USER_CRITICAL_FAILURE !!!] {ist_ts} | {utc_ts}",
        f"Incident ID : {incident_id}",
        f"Pro User    : {sanitize_log_text(user_label, 80)}",
        f"Service     : {sanitize_log_text(service, 32)} ({sanitize_log_text(path, 80)})",
        f"Target      : {sanitize_log_text(target_summary, 120)}",
        f"Failed Chain: {chain}",
        f"Where Failed: {safe_where}",
        "=" * 80,
    ])
    _append_raw(block)


def build_tier_failure_payload(
    *,
    is_pro: bool,
    service: str,
    path: str,
    target_summary: str = "",
    failed_providers_list: Optional[List[str]] = None,
    where_failed: str = "",
    user_label: str = "anonymous",
    incident_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Build the exact structured tier-aware 503 failure payload AND append the right monitor entry.
    Never exposes raw tracebacks, API keys, or internal provider errors to the client.
    """
    inc = incident_id or new_incident_id()
    ist_ts, _ = now_timestamps()
    chain = list(failed_providers_list or [
        "GEMINI_API_KEY",
        "GROQ_API_KEY",
        "NVIDIA_API_KEY",
        "CLOUDFLARE_API_KEY",
        "OPENROUTER_API_KEY",
    ])
    if is_pro:
        log_pro_critical_failure(
            incident_id=inc,
            user_label=user_label,
            service=service,
            path=path,
            target_summary=target_summary or "unknown",
            failed_providers_list=chain,
            where_failed=where_failed,
        )
        return {
            "error_code": "PRO_SERVICE_INTERRUPTION",
            "user_tier": "pro",
            "incident_id": inc,
            "timestamp_ist": ist_ts,
            "support_email": get_support_email(),
            "detail": (
                "We encountered a temporary error while processing your Pro request. "
                "Our team has logged this incident — please email us so we can resolve it promptly."
            ),
        }

    log_total_failure(
        incident_id=inc,
        user_label=user_label,
        plan="free",
        service=service,
        path=path,
        target_summary=target_summary or "unknown",
        failed_providers_list=chain,
        where_failed=where_failed,
    )
    return {
        "error_code": "MODEL_HIGH_USAGE",
        "user_tier": "non_pro",
        "incident_id": inc,
        "timestamp_ist": ist_ts,
        "detail": (
            "Our models are currently experiencing high usage. "
            "Please upgrade to Verity Pro for priority access to our services."
        ),
    }


def log_security_warn(
    event: str,
    detail: str = "",
    client_ip: str = "",
    path: str = "",
) -> None:
    """Append a [SECURITY_WARN] entry for failed admin auth or suspicious probes."""
    ist_ts, utc_ts = now_timestamps()
    safe_event = sanitize_log_text(event, 60)
    safe_detail = sanitize_log_text(detail, 160)
    safe_ip = sanitize_log_text(client_ip, 45)
    safe_path = sanitize_log_text(path, 120)
    parts = [
        f"[SECURITY_WARN] {ist_ts} | {utc_ts}",
        f"event={safe_event}",
    ]
    if safe_path:
        parts.append(f"path={safe_path}")
    if safe_ip:
        parts.append(f"ip={safe_ip}")
    if safe_detail:
        parts.append(f"detail={safe_detail}")
    _append_raw(" | ".join(parts))


def _infer_plan_and_tier(user_str: str) -> Tuple[str, str]:
    low = (user_str or "").lower()
    if low.startswith("anonymous") or "anonymous" in low:
        return "free", "anonymous"
    if "(pro" in low:
        return "pro", "pro"
    return "free", "free"


def _split_key_provider(raw_key: str) -> Tuple[str, str]:
    s = (raw_key or "").strip()
    if "(" in s and s.endswith(")"):
        env_part, prov_part = s.split("(", 1)
        return env_part.strip(), prov_part[:-1].strip()
    return s, s


def parse_monitor_log(
    *,
    level: str = "ALL",
    tier: str = "ALL",
    search: str = "",
    limit: int = 200,
    resolved_map: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """
    Read-only parser over backend/logs/verity_monitor.log returning structured
    overview, Pro incidents, API key failure groups, service/user stats, and filtered feed.
    """
    from collections import Counter, defaultdict

    resolved_lookup = {
        str(k).strip().upper(): str(v)
        for k, v in (resolved_map or {}).items()
        if str(k).strip()
    }
    clean_level = (level or "ALL").strip().upper()
    clean_tier = (tier or "ALL").strip().lower()
    clean_search = (search or "").strip().lower()
    bounded_limit = max(1, min(1000, int(limit or 200)))

    if not MONITOR_LOG_PATH.exists():
        return {
            "overview": {
                "file_size_bytes": 0,
                "total_events": 0,
                "first_seen_ist": "",
                "last_seen_ist": "",
                "total_requests": 0,
                "ok_2xx": 0,
                "err_4xx_5xx": 0,
                "distinct_users": {"total": 0, "pro": 0, "free": 0, "anonymous": 0},
                "api_key_errors": 0,
                "non_pro_high_usage": 0,
                "pro_critical_count": 0,
                "pro_critical_active": 0,
                "pro_critical_resolved": 0,
                "pro_critical_total": 0,
                "runtime_errors": 0,
            },
            "pro_incidents": [],
            "api_key_failures": [],
            "service_stats": [],
            "user_stats": [],
            "events": [],
        }

    file_size_bytes = MONITOR_LOG_PATH.stat().st_size
    raw_lines = MONITOR_LOG_PATH.read_text(encoding="utf-8", errors="replace").splitlines()

    all_events: List[Dict[str, Any]] = []
    pro_incidents: List[Dict[str, Any]] = []
    api_key_groups: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {
            "key_env": "",
            "provider": "",
            "count": 0,
            "statuses": Counter(),
            "stages": Counter(),
            "reasons": Counter(),
            "last_failed_ist": "",
        }
    )
    svc_groups: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"service": "", "route": "", "calls": 0, "ok_2xx": 0, "err_4xx_5xx": 0, "ms_sum": 0}
    )
    usr_groups: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"user": "", "plan": "free", "tier": "anonymous", "requests": 0, "svcs": Counter(), "last_active_ist": ""}
    )

    total_requests = 0
    ok_2xx = 0
    err_4xx_5xx = 0
    api_key_errors = 0
    non_pro_high_usage = 0
    runtime_errors = 0
    first_seen = ""
    last_seen = ""

    i = 0
    n = len(raw_lines)
    while i < n:
        ln = raw_lines[i].strip()
        if not ln:
            i += 1
            continue

        if ln.startswith("=" * 20):
            block_lines = [ln]
            i += 1
            while i < n:
                cur = raw_lines[i].strip()
                block_lines.append(cur)
                i += 1
                if cur.startswith("=" * 20):
                    break
            raw_block = "\n".join(block_lines)
            if len(block_lines) >= 2 and "PRO_USER_CRITICAL_FAILURE" in block_lines[1]:
                ts_m = re.search(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST)", block_lines[1])
                ts = ts_m.group(1) if ts_m else ""
                if ts:
                    first_seen = first_seen or ts
                    last_seen = ts
                kv: Dict[str, str] = {}
                for bl in block_lines[2:]:
                    if bl.startswith("=" * 20):
                        continue
                    if ":" in bl:
                        k, v = bl.split(":", 1)
                        kv[k.strip()] = v.strip()
                inc_id = kv.get("Incident ID", "")
                res_at = resolved_lookup.get(inc_id.strip().upper())
                is_resolved = res_at is not None
                inc = {
                    "incident_id": inc_id,
                    "timestamp_ist": ts,
                    "user": sanitize_log_text(kv.get("Pro User", ""), 80),
                    "service": sanitize_log_text(kv.get("Service", ""), 80),
                    "target": sanitize_log_text(kv.get("Target", ""), 120),
                    "failed_chain": sanitize_log_text(kv.get("Failed Chain", ""), 200),
                    "where_failed": sanitize_log_text(kv.get("Where Failed", ""), 160),
                    "resolved": is_resolved,
                    "resolved_at": res_at,
                    "raw_block": raw_block,
                }
                pro_incidents.append(inc)
                all_events.append({
                    "timestamp_ist": ts,
                    "level": "PRO_CRITICAL",
                    "incident_id": inc["incident_id"],
                    "user": inc["user"],
                    "plan": "pro",
                    "tier": "pro",
                    "service_or_key": inc["service"],
                    "status": "503",
                    "latency_ms": None,
                    "detail": f"{inc['incident_id']} · {inc['where_failed']}",
                    "resolved": is_resolved,
                    "resolved_at": res_at,
                    "raw_line": raw_block,
                })
            continue

        if ln.startswith("[ACTIVITY]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[ACTIVITY]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            route = ""
            ms = 0
            for p in parts[2:]:
                if p.startswith(("GET ", "POST ", "PUT ", "DELETE ", "PATCH ")):
                    route = p
                elif p.endswith("ms") and p[:-2].isdigit():
                    ms = int(p[:-2])
                elif "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            user_str = sanitize_log_text(kv.get("user", "anonymous (free)"), 80)
            plan, tier_lbl = _infer_plan_and_tier(user_str)
            service = sanitize_log_text(kv.get("service", "API"), 32)
            status = int(kv["status"]) if kv.get("status", "").isdigit() else 0
            total_requests += 1
            if 200 <= status < 400:
                ok_2xx += 1
            else:
                err_4xx_5xx += 1

            skey = f"{service}::{route}"
            sg = svc_groups[skey]
            sg["service"] = service
            sg["route"] = route
            sg["calls"] += 1
            if 200 <= status < 400:
                sg["ok_2xx"] += 1
            else:
                sg["err_4xx_5xx"] += 1
            sg["ms_sum"] += ms

            ug = usr_groups[user_str]
            ug["user"] = user_str
            ug["plan"] = plan
            ug["tier"] = tier_lbl
            ug["requests"] += 1
            ug["svcs"][service] += 1
            ug["last_active_ist"] = ts

            all_events.append({
                "timestamp_ist": ts,
                "level": "ACTIVITY",
                "incident_id": "",
                "user": user_str,
                "plan": plan,
                "tier": tier_lbl,
                "service_or_key": f"{service} · {route}" if route else service,
                "status": str(status),
                "latency_ms": ms,
                "detail": f"{ms}ms",
                "raw_line": sanitize_log_text(ln, 600),
            })
        elif ln.startswith("[API_KEY_ERROR]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[API_KEY_ERROR]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            for p in parts[2:]:
                if "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            api_key_errors += 1
            raw_key = kv.get("key", "UNKNOWN_KEY")
            key_env, provider = _split_key_provider(raw_key)
            status_val = kv.get("status", "—")
            where_val = sanitize_log_text(kv.get("where", ""), 100)
            reason_val = sanitize_log_text(kv.get("reason", ""), 180)
            user_str = sanitize_log_text(kv.get("user", "anonymous (free)"), 80)
            plan, tier_lbl = _infer_plan_and_tier(user_str)

            kg = api_key_groups[raw_key]
            kg["key_env"] = key_env
            kg["provider"] = provider
            kg["count"] += 1
            kg["statuses"][status_val] += 1
            if where_val:
                kg["stages"][where_val] += 1
            if reason_val:
                kg["reasons"][reason_val] += 1
            st_clean = str(status_val).strip()
            r_low = reason_val.lower()
            if st_clean in ("502", "503", "504") or "upstream_outage" in r_low:
                kg["outage_count"] = kg.get("outage_count", 0) + 1
            elif st_clean in ("401", "403"):
                kg["auth_error_count"] = kg.get("auth_error_count", 0) + 1
            elif st_clean == "429":
                kg["rate_limit_count"] = kg.get("rate_limit_count", 0) + 1
            kg["last_failed_ist"] = ts

            all_events.append({
                "timestamp_ist": ts,
                "level": "API_KEY_ERROR",
                "incident_id": kv.get("id", ""),
                "user": user_str,
                "plan": plan,
                "tier": tier_lbl,
                "service_or_key": raw_key,
                "status": status_val,
                "latency_ms": None,
                "detail": f"{where_val} · {reason_val}" if where_val else reason_val,
                "raw_line": sanitize_log_text(ln, 600),
            })
        elif ln.startswith("[PROVIDER_COOLDOWN]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[PROVIDER_COOLDOWN]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            for p in parts[2:]:
                if "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            prov = sanitize_log_text(kv.get("provider", "provider"), 40)
            mod = sanitize_log_text(kv.get("modality", "any"), 20)
            cd = sanitize_log_text(kv.get("cooldown", "900s"), 16)
            rsn = sanitize_log_text(kv.get("reason", ""), 140)
            all_events.append({
                "timestamp_ist": ts,
                "level": "PROVIDER_COOLDOWN",
                "incident_id": "",
                "user": "system",
                "plan": "free",
                "tier": "anonymous",
                "service_or_key": f"{prov} ({mod})",
                "status": cd,
                "latency_ms": None,
                "detail": rsn or f"Paused for {cd}",
                "raw_line": sanitize_log_text(ln, 600),
            })
        elif ln.startswith("[RUNTIME_ERROR]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[RUNTIME_ERROR]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            for p in parts[2:]:
                if "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            runtime_errors += 1
            user_str = sanitize_log_text(kv.get("user", "anonymous (free)"), 80)
            plan, tier_lbl = _infer_plan_and_tier(user_str)
            where_val = sanitize_log_text(kv.get("where", ""), 100)
            msg_val = sanitize_log_text(kv.get("msg", ""), 200)
            all_events.append({
                "timestamp_ist": ts,
                "level": "RUNTIME_ERROR",
                "incident_id": kv.get("id", ""),
                "user": user_str,
                "plan": plan,
                "tier": tier_lbl,
                "service_or_key": where_val,
                "status": "500",
                "latency_ms": None,
                "detail": msg_val,
                "raw_line": sanitize_log_text(ln, 600),
            })
        elif ln.startswith("[TOTAL_FAILURE]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[TOTAL_FAILURE]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            for p in parts[2:]:
                if "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            non_pro_high_usage += 1
            user_str = sanitize_log_text(kv.get("user", "anonymous (free)"), 80)
            plan, tier_lbl = _infer_plan_and_tier(user_str)
            all_events.append({
                "timestamp_ist": ts,
                "level": "TOTAL_FAILURE",
                "incident_id": kv.get("id", ""),
                "user": user_str,
                "plan": plan,
                "tier": tier_lbl,
                "service_or_key": sanitize_log_text(kv.get("service", "MODEL_HIGH_USAGE"), 80),
                "status": "503",
                "latency_ms": None,
                "detail": sanitize_log_text(kv.get("target", ""), 120),
                "raw_line": sanitize_log_text(ln, 600),
            })
        elif ln.startswith("[SECURITY_WARN]"):
            parts = [p.strip() for p in ln.split("|")]
            ts = parts[0].replace("[SECURITY_WARN]", "").strip()
            if ts:
                first_seen = first_seen or ts
                last_seen = ts
            kv = {}
            for p in parts[2:]:
                if "=" in p:
                    k, v = p.split("=", 1)
                    kv[k.strip()] = v.strip()
            all_events.append({
                "timestamp_ist": ts,
                "level": "SECURITY_WARN",
                "incident_id": "",
                "user": sanitize_log_text(kv.get("ip", "unknown"), 60),
                "plan": "free",
                "tier": "anonymous",
                "service_or_key": sanitize_log_text(kv.get("event", "SECURITY"), 60),
                "status": "403",
                "latency_ms": None,
                "detail": sanitize_log_text(kv.get("detail", ""), 160),
                "raw_line": sanitize_log_text(ln, 600),
            })
        i += 1

    # Filter reverse-chronological event feed
    filtered_events: List[Dict[str, Any]] = []
    for ev in reversed(all_events):
        if clean_level != "ALL" and ev["level"] != clean_level:
            continue
        if clean_tier != "all" and ev["tier"] != clean_tier:
            continue
        if clean_search:
            hay = " ".join([
                ev.get("incident_id", ""),
                ev.get("user", ""),
                ev.get("service_or_key", ""),
                ev.get("detail", ""),
                ev.get("status", ""),
                ev.get("level", ""),
            ]).lower()
            if clean_search not in hay:
                continue
        filtered_events.append(ev)
        if len(filtered_events) >= bounded_limit:
            break

    pro_u = sum(1 for u in usr_groups.values() if u["tier"] == "pro")
    free_u = sum(1 for u in usr_groups.values() if u["tier"] == "free")
    anon_u = sum(1 for u in usr_groups.values() if u["tier"] == "anonymous")
    pro_resolved_cnt = sum(1 for inc in pro_incidents if inc.get("resolved"))
    pro_active_cnt = len(pro_incidents) - pro_resolved_cnt

    return {
        "overview": {
            "file_size_bytes": file_size_bytes,
            "total_events": len(all_events),
            "first_seen_ist": first_seen,
            "last_seen_ist": last_seen,
            "total_requests": total_requests,
            "ok_2xx": ok_2xx,
            "err_4xx_5xx": err_4xx_5xx,
            "distinct_users": {
                "total": len(usr_groups),
                "pro": pro_u,
                "free": free_u,
                "anonymous": anon_u,
            },
            "api_key_errors": api_key_errors,
            "non_pro_high_usage": non_pro_high_usage,
            "pro_critical_count": len(pro_incidents),
            "pro_critical_active": pro_active_cnt,
            "pro_critical_resolved": pro_resolved_cnt,
            "pro_critical_total": len(pro_incidents),
            "runtime_errors": runtime_errors,
        },
        "pro_incidents": list(reversed(pro_incidents)),
        "api_key_failures": [
            {
                "key_env": g["key_env"],
                "provider": g["provider"],
                "count": g["count"],
                "statuses": dict(g["statuses"]),
                "stages": [s for s, _ in g["stages"].most_common(3)],
                "top_reason": g["reasons"].most_common(1)[0][0] if g["reasons"] else "",
                "outage_count": g.get("outage_count", 0),
                "auth_error_count": g.get("auth_error_count", 0),
                "rate_limit_count": g.get("rate_limit_count", 0),
                "failure_kind": (
                    "auth_error"
                    if g.get("auth_error_count", 0) > 0
                    else (
                        "rate_limit"
                        if g.get("rate_limit_count", 0) > 0
                        else (
                            "upstream_outage"
                            if g.get("outage_count", 0) > 0
                            else "error"
                        )
                    )
                ),
                "last_failed_ist": g["last_failed_ist"],
            }
            for g in sorted(api_key_groups.values(), key=lambda x: -x["count"])
        ],
        "service_stats": [
            {
                "service": g["service"],
                "route": g["route"],
                "calls": g["calls"],
                "ok_2xx": g["ok_2xx"],
                "err_4xx_5xx": g["err_4xx_5xx"],
                "avg_latency_ms": round(g["ms_sum"] / max(1, g["calls"])),
            }
            for g in sorted(svc_groups.values(), key=lambda x: -x["calls"])
        ],
        "user_stats": [
            {
                "user": g["user"],
                "plan": g["plan"],
                "requests": g["requests"],
                "top_service": g["svcs"].most_common(1)[0][0] if g["svcs"] else "",
                "last_active_ist": g["last_active_ist"],
            }
            for g in sorted(usr_groups.values(), key=lambda x: -x["requests"])
        ],
        "events": filtered_events,
    }
