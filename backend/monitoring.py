"""Optional Sentry integration for Verity's FastAPI backend.

No-ops cleanly when SENTRY_DSN is unset. Enforces strict PII, header,
transcript, caption, credential, and URL redaction before events leave the process.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, Optional

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
REDACTED = "[REDACTED]"

_SENSITIVE_HEADERS = frozenset({
    "authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
})

_SENSITIVE_KEYS = frozenset({
    "transcript",
    "raw_transcript",
    "caption",
    "password",
    "otp",
    "token",
    "url",
})


def _redact_deep(value: Any, _seen: Optional[set[int]] = None) -> Any:
    if _seen is None:
        _seen = set()
    if isinstance(value, (dict, list)):
        obj_id = id(value)
        if obj_id in _seen:
            return "[CIRCULAR]"
        _seen.add(obj_id)

    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in value.items():
            key_lower = str(k).lower()
            if key_lower in _SENSITIVE_KEYS or any(
                s in key_lower for s in ("transcript", "password", "otp", "token", "api_key")
            ):
                cleaned[k] = REDACTED
            else:
                cleaned[k] = _redact_deep(v, _seen)
        return cleaned

    if isinstance(value, list):
        return [_redact_deep(item, _seen) for item in value]

    return value


def scrub_sentry_event(event: Any, hint: Any = None) -> Any:
    """Scrub headers, user identifiers, credentials, transcripts, and URLs."""
    if not isinstance(event, dict):
        return event

    user = event.get("user")
    if isinstance(user, dict):
        user.pop("email", None)
        user.pop("ip_address", None)

    request = event.get("request")
    if isinstance(request, dict):
        headers = request.get("headers")
        if isinstance(headers, dict):
            cleaned_headers: Dict[str, Any] = {}
            for k, v in headers.items():
                if str(k).lower() in _SENSITIVE_HEADERS:
                    cleaned_headers[k] = REDACTED
                else:
                    cleaned_headers[k] = v
            request["headers"] = cleaned_headers

        if "data" in request and request["data"] is not None:
            request["data"] = _redact_deep(request["data"])

    extra = event.get("extra")
    if isinstance(extra, dict):
        event["extra"] = _redact_deep(extra)

    contexts = event.get("contexts")
    if isinstance(contexts, dict):
        event["contexts"] = _redact_deep(contexts)

    return event


def init_sentry() -> bool:
    """Initialize Sentry only when SENTRY_DSN is configured. Returns True if enabled."""
    load_dotenv(BASE_DIR / ".env", override=False)
    dsn = os.getenv("SENTRY_DSN", "").strip()
    if not dsn:
        return False

    import sentry_sdk

    environment = os.getenv("SENTRY_ENVIRONMENT", "development").strip() or "development"
    try:
        traces_sample_rate = float(os.getenv("SENTRY_TRACES_SAMPLE_RATE", "0.2"))
    except ValueError:
        traces_sample_rate = 0.2

    sentry_sdk.init(
        dsn=dsn,
        environment=environment,
        send_default_pii=False,
        traces_sample_rate=traces_sample_rate,
        before_send=scrub_sentry_event,
        before_send_transaction=scrub_sentry_event,
    )
    return True
