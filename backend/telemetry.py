"""
Privacy-Locked Observability Helpers for Verity (Sentry + Langfuse).

STRICT PRIVACY LOCK:
Recursively redacts/drops keys matching transcripts, private URLs, emails,
passwords, OTPs, tokens, authorization headers, cookies, and raw media bytes
before any payload leaves the backend.
"""

from __future__ import annotations

import os
from typing import Any, Dict, Optional

_REDACTED_KEYS = {
    "transcript",
    "raw_transcript",
    "url",
    "video_url",
    "source_url",
    "canonical_url",
    "email",
    "password",
    "password_hash",
    "otp",
    "otp_code",
    "token",
    "access_token",
    "relay_token",
    "authorization",
    "cookie",
    "cookies",
    "media_bytes",
}


def scrub_pii_payload(obj: Any) -> Any:
    """Recursively redact privacy-locked fields before sending telemetry externally."""
    if isinstance(obj, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in obj.items():
            kl = str(k).strip().lower()
            if kl in _REDACTED_KEYS or any(bad in kl for bad in ("transcript", "password", "cookie", "authorization")):
                cleaned[k] = "[REDACTED]"
            else:
                cleaned[k] = scrub_pii_payload(v)
        return cleaned
    if isinstance(obj, list):
        return [scrub_pii_payload(item) for item in obj]
    if isinstance(obj, tuple):
        return tuple(scrub_pii_payload(item) for item in obj)
    return obj


def _sentry_before_send(event: Dict[str, Any], _hint: Any) -> Dict[str, Any]:
    return scrub_pii_payload(event)


def _sentry_before_breadcrumb(crumb: Dict[str, Any], _hint: Any) -> Dict[str, Any]:
    return scrub_pii_payload(crumb)


def init_privacy_locked_sentry() -> bool:
    """Initialize Sentry ONLY when SENTRY_DSN is set, with send_default_pii=False + strict scrubbing."""
    dsn = (os.getenv("SENTRY_DSN") or "").strip()
    if not dsn:
        return False
    try:
        import sentry_sdk  # type: ignore

        sentry_sdk.init(
            dsn=dsn,
            environment=(os.getenv("SENTRY_ENVIRONMENT") or os.getenv("VERITY_ENV") or "development").strip(),
            send_default_pii=False,
            before_send=_sentry_before_send,
            before_breadcrumb=_sentry_before_breadcrumb,
            traces_sample_rate=float(os.getenv("SENTRY_TRACES_SAMPLE_RATE") or "0.2"),
        )
        return True
    except ImportError:
        return False


def log_langfuse_audit_trace(
    *,
    model_used: str,
    fallback_chain: Optional[list[str]] = None,
    latency_ms: int = 0,
    input_tokens: int = 0,
    output_tokens: int = 0,
    estimated_cost_usd: float = 0.0,
    estimated_cost_inr: float = 0.0,
    extra_meta: Optional[Dict[str, Any]] = None,
) -> bool:
    """Emit anonymized LLM trace metadata to Langfuse ONLY when configured (zero transcripts/URLs/emails)."""
    pub = (os.getenv("LANGFUSE_PUBLIC_KEY") or "").strip()
    sec = (os.getenv("LANGFUSE_SECRET_KEY") or "").strip()
    if not (pub and sec):
        return False
    safe_meta = scrub_pii_payload(extra_meta or {})
    try:
        from langfuse import Langfuse  # type: ignore

        lf = Langfuse(
            public_key=pub,
            secret_key=sec,
            host=(os.getenv("LANGFUSE_HOST") or "https://cloud.langfuse.com").strip(),
        )
        lf.trace(
            name="verity_audit",
            metadata={
                "model_used": model_used,
                "fallback_chain": list(fallback_chain or []),
                "latency_ms": int(latency_ms),
                "input_tokens": int(input_tokens),
                "output_tokens": int(output_tokens),
                "estimated_cost_usd": float(estimated_cost_usd),
                "estimated_cost_inr": float(estimated_cost_inr),
                **safe_meta,
            },
        )
        return True
    except ImportError:
        return False
