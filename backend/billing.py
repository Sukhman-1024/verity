"""
Dual Payments & Hardened Webhook Verification for Verity (Sprint S6).

- India (INR ₹299/mo + UPI AutoPay): Razorpay Subscriptions (raw-bytes Hex HMAC-SHA256).
- Global (USD $5/mo Merchant of Record): Dodo Payments (standardwebhooks spec, 300s replay window).
- Paddle adapter slot reserved for future MoR expansion.
- ZERO Stripe India SDK. All raw merchant-facing error_message fields are suppressed;
  only customer-safe error_code strings are ever returned.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import time
from typing import Any, Dict, Optional, Tuple

WEBHOOK_REPLAY_WINDOW_SECONDS = 300

_CUSTOMER_SAFE_ERRORS: Dict[str, str] = {
    "insufficient_funds": "Your payment method has insufficient funds. Please try another method.",
    "card_declined": "Your card was declined by your bank. Please retry or use a different card.",
    "authentication_required": "Additional bank verification is required to complete this payment.",
    "expired_card": "Your card has expired. Please update your payment method.",
    "payment_failed": "Payment could not be completed. Please retry with another payment method.",
}


def map_customer_safe_error(error_code: Optional[str]) -> Dict[str, str]:
    """Map payment failure codes to safe customer copy (never leaks raw fraud-engine internals)."""
    code = (error_code or "payment_failed").strip().lower()
    safe_code = code if code in _CUSTOMER_SAFE_ERRORS else "payment_failed"
    return {
        "error_code": safe_code,
        "message": _CUSTOMER_SAFE_ERRORS[safe_code],
    }


def is_razorpay_configured() -> bool:
    return bool(
        (os.getenv("RAZORPAY_KEY_ID") or "").strip()
        and (os.getenv("RAZORPAY_KEY_SECRET") or "").strip()
        and (os.getenv("RAZORPAY_PLAN_ID_PRO") or "").strip()
    )


def is_dodo_configured() -> bool:
    return bool(
        (os.getenv("DODO_API_KEY") or "").strip()
        and (os.getenv("DODO_PRODUCT_ID_PRO") or "").strip()
    )


def verify_razorpay_signature(raw_body: bytes, signature_header: str, secret: str) -> bool:
    """Verify Razorpay X-Razorpay-Signature using constant-time Hex HMAC-SHA256 over exact raw bytes."""
    clean_secret = (secret or "").strip()
    clean_sig = (signature_header or "").strip()
    if not clean_secret or not clean_sig:
        return False
    expected = hmac.new(clean_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, clean_sig)


def _decode_whsec_key(secret: str) -> bytes:
    clean = (secret or "").strip()
    if clean.startswith("whsec_"):
        clean = clean[len("whsec_"):]
    try:
        return base64.b64decode(clean, validate=True)
    except Exception:
        return clean.encode("utf-8")


def verify_dodo_standardwebhook(
    raw_body: bytes,
    *,
    webhook_id: str,
    webhook_timestamp: str,
    webhook_signature: str,
    secret: str,
    now_ts: Optional[int] = None,
    max_skew_seconds: int = WEBHOOK_REPLAY_WINDOW_SECONDS,
) -> Tuple[bool, str]:
    """
    Verify Dodo Payments webhook per `standardwebhooks` spec:
    HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{raw_body}` with strict 300s replay window.
    """
    clean_secret = (secret or "").strip()
    if not clean_secret:
        return False, "webhook_secret_unset"
    if not (webhook_id and webhook_timestamp and webhook_signature):
        return False, "missing_headers"
    try:
        ts_int = int(str(webhook_timestamp).strip())
    except ValueError:
        return False, "invalid_timestamp"

    current_ts = int(now_ts if now_ts is not None else time.time())
    if abs(current_ts - ts_int) > int(max_skew_seconds):
        return False, "timestamp_out_of_window"

    key_bytes = _decode_whsec_key(clean_secret)
    signed_content = f"{webhook_id}.{webhook_timestamp}.".encode("utf-8") + raw_body
    expected_b64 = base64.b64encode(
        hmac.new(key_bytes, signed_content, hashlib.sha256).digest()
    ).decode("ascii")

    # standardwebhooks header format: "v1,<sig1> v1,<sig2>"
    candidates = []
    for part in str(webhook_signature).split():
        if part.startswith("v1,"):
            candidates.append(part[3:])
        elif part.startswith("v1="):
            candidates.append(part[3:])
        else:
            candidates.append(part)
    if any(hmac.compare_digest(expected_b64, c) for c in candidates if c):
        return True, "ok"
    return False, "signature_mismatch"


def map_razorpay_event_to_status(event_type: str) -> Optional[str]:
    return {
        "subscription.activated": "active",
        "subscription.charged": "active",
        "subscription.halted": "on_hold",
        "subscription.cancelled": "cancelled",
    }.get((event_type or "").strip().lower())


def map_dodo_event_to_status(event_type: str) -> Optional[str]:
    return {
        "subscription.active": "active",
        "subscription.past_due": "past_due",
        "subscription.on_hold": "on_hold",
        "subscription.cancelled": "cancelled",
    }.get((event_type or "").strip().lower())
