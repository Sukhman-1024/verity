"""
Sprint S3 AI Gateway, Tiered Model Router, Canonical URL-Hash Helper,
POT Loopback Validator, Post-5K Tavily Cutoff, and Unit-Economics Calculator.

Zero `litellm`: routes Gemini & Groq through Cloudflare AI Gateway (BYOK, 0% markup)
using native `google-genai` `types.HttpOptions(base_url=...)` and standard HTTPS headers.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=False)

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_DEEP_MODEL = "gemini-4-hydrogen"
DEFAULT_NEON_MODEL = "gemini-4-neon"
DEFAULT_GROQ_FALLBACK_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"

_TRACKING_PARAM_PREFIXES = ("utm_", "fbclid", "gclid", "igsh", "igshid", "si", "ref", "feature", "s", "t")
_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

# Approximate blended unit prices (USD) per 1M tokens / audio minute
_MODEL_PRICING_USD: Dict[str, Dict[str, float]] = {
    "gemini-3.5-flash-lite": {"in": 0.10, "cached": 0.025, "out": 0.40, "audio_per_min": 0.000},
    "gemini-4-hydrogen": {"in": 0.30, "cached": 0.075, "out": 1.20, "audio_per_min": 0.000},
    "gemini-4-neon": {"in": 0.60, "cached": 0.150, "out": 2.40, "audio_per_min": 0.000},
    "meta-llama/llama-4-scout-17b-16e-instruct": {"in": 0.11, "cached": 0.055, "out": 0.34, "audio_per_min": 0.000},
    "whisper-large-v3-turbo": {"in": 0.0, "cached": 0.0, "out": 0.0, "audio_per_min": 0.00067},
}


def get_usd_to_inr_rate() -> float:
    try:
        val = float((os.getenv("USD_TO_INR_RATE") or "92.39").strip())
        return val if val > 0 else 92.39
    except ValueError:
        return 92.39


def get_monthly_deep_credit_limit() -> int:
    try:
        val = int((os.getenv("PRO_DEEP_FORENSIC_CREDITS_MONTHLY") or "25").strip())
        return max(0, val)
    except ValueError:
        return 25


def get_google_grounding_free_limit() -> int:
    try:
        val = int((os.getenv("GOOGLE_GROUNDING_FREE_MONTHLY_LIMIT") or "5000").strip())
        return max(0, val)
    except ValueError:
        return 5000


def get_cache_ttl_hours() -> int:
    try:
        raw = int((os.getenv("AUDIT_CACHE_TTL_HOURS") or "48").strip())
    except ValueError:
        raw = 48
    return max(24, min(72, raw))


def validate_pot_provider_url(raw_url: str) -> str:
    """
    Validate optional bgutil-ytdlp-pot-provider sidecar URL.
    STRICTLY loopback-only (127.0.0.1:4416 / localhost:4416) because the sidecar is unauthenticated.
    """
    clean = (raw_url or "").strip().rstrip("/")
    if not clean:
        return ""
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("POT_PROVIDER_URL must use http:// or https://.")
    host = (parsed.hostname or "").lower()
    if host not in _LOOPBACK_HOSTS:
        raise ValueError(
            f"POT_PROVIDER_URL host '{host}' rejected: must be loopback-only (127.0.0.1 or localhost)."
        )
    if parsed.port not in (None, 4416):
        raise ValueError(f"POT_PROVIDER_URL port '{parsed.port}' rejected: expected 4416.")
    return clean


def enforce_zero_cloud_cookies(ydl_opts: Dict[str, Any], *, is_production: bool) -> Dict[str, Any]:
    """Never risk personal YouTube/Instagram browser cookies on production cloud VMs."""
    if is_production:
        ydl_opts.pop("cookiefile", None)
        ydl_opts.pop("cookiesfrombrowser", None)
    return ydl_opts


def get_cf_gateway_config() -> Optional[Dict[str, str]]:
    acct = (os.getenv("CF_ACCOUNT_ID") or "").strip()
    gw = (os.getenv("CF_AIG_GATEWAY_ID") or "").strip()
    token = (os.getenv("CF_AIG_TOKEN") or "").strip()
    if not (acct and gw and token):
        return None
    return {"account_id": acct, "gateway_id": gw, "token": token}


def build_gemini_http_options() -> Optional[Any]:
    """
    Return google-genai `types.HttpOptions` routed through Cloudflare AI Gateway (BYOK, 0% markup)
    when CF_ACCOUNT_ID, CF_AIG_GATEWAY_ID, and CF_AIG_TOKEN are set. Returns None for local direct API.
    """
    cfg = get_cf_gateway_config()
    if not cfg:
        return None
    base_url = (
        f"https://gateway.ai.cloudflare.com/v1/{cfg['account_id']}/{cfg['gateway_id']}/google-ai-studio"
    )
    headers = {"cf-aig-authorization": f"Bearer {cfg['token']}"}
    try:
        from google.genai import types  # type: ignore

        return types.HttpOptions(base_url=base_url, headers=headers)
    except ImportError:
        return {"base_url": base_url, "headers": headers}


def build_groq_gateway_config() -> Optional[Dict[str, Any]]:
    """Return Cloudflare AI Gateway /groq base URL + auth header when configured."""
    cfg = get_cf_gateway_config()
    if not cfg:
        return None
    return {
        "base_url": f"https://gateway.ai.cloudflare.com/v1/{cfg['account_id']}/{cfg['gateway_id']}/groq",
        "headers": {"cf-aig-authorization": f"Bearer {cfg['token']}"},
    }


def sanitize_gemini_config(kwargs: Dict[str, Any]) -> Dict[str, Any]:
    """
    Strict invariant: NEVER combine tools=[{"google_search": {}}] with
    response_mime_type="application/json" (prevents hangs/errors on Gemini grounding).
    """
    out = dict(kwargs or {})
    tools = out.get("tools") or []
    has_google_search = any(
        isinstance(t, dict) and "google_search" in t for t in tools
    )
    if has_google_search and out.get("response_mime_type") == "application/json":
        out.pop("response_mime_type", None)
    return out


def canonicalize_social_url(raw_url: str) -> str:
    """Normalize social URL by stripping tracking params, mobile subdomains, and trailing slash."""
    clean = (raw_url or "").strip()
    if not clean:
        return ""
    parsed = urlparse(clean)
    scheme = (parsed.scheme or "https").lower()
    host = (parsed.hostname or "").lower()
    for prefix in ("www.", "m.", "mobile."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    path = (parsed.path or "").rstrip("/")
    kept_params = []
    for k, v in parse_qsl(parsed.query, keep_blank_values=False):
        kl = k.lower()
        if any(kl == p or (p.endswith("_") and kl.startswith(p)) for p in _TRACKING_PARAM_PREFIXES):
            continue
        kept_params.append((k, v))
    kept_params.sort()
    query = urlencode(kept_params)
    return urlunparse((scheme, host, path, "", query, ""))


def canonical_url_hash(raw_url: str) -> str:
    canon = canonicalize_social_url(raw_url)
    if not canon:
        return ""
    return hashlib.sha256(canon.encode("utf-8")).hexdigest()


def select_audit_model(*, mode: str = "standard", prefer_neon: bool = False) -> Tuple[str, str]:
    """
    Tiered model routing protecting ₹299/mo Pro margins:
    - standard: gemini-3.5-flash-lite (primary) + meta-llama/llama-4-scout-17b-16e-instruct (fallback)
    - deep: gemini-4-hydrogen (or gemini-4-neon when requested) gated by monthly credits
    """
    default_model = (os.getenv("GEMINI_DEFAULT_MODEL") or DEFAULT_GEMINI_MODEL).strip()
    fallback_model = (os.getenv("GROQ_FALLBACK_MODEL") or DEFAULT_GROQ_FALLBACK_MODEL).strip()
    deep_model = (os.getenv("GEMINI_DEEP_MODEL") or DEFAULT_DEEP_MODEL).strip()
    neon_model = (os.getenv("GEMINI_NEON_MODEL") or DEFAULT_NEON_MODEL).strip()
    if (mode or "standard").strip().lower() == "deep":
        return (neon_model if prefer_neon else deep_model), fallback_model
    return default_model, fallback_model


def choose_search_provider(monthly_google_count: int, *, tavily_configured: Optional[bool] = None) -> str:
    """
    Automatically switch from Google Search Grounding to Tavily ($0.008/credit vs $0.014/req)
    once monthly grounded calls reach GOOGLE_GROUNDING_FREE_MONTHLY_LIMIT (default 5,000).
    """
    limit = get_google_grounding_free_limit()
    has_tavily = (
        bool(tavily_configured)
        if tavily_configured is not None
        else bool((os.getenv("TAVILY_API_KEY") or "").strip())
    )
    if int(monthly_google_count) >= limit and has_tavily:
        return "tavily"
    return "google_search"


def estimate_audit_cost(
    *,
    model_used: str,
    input_tokens: int = 0,
    cached_tokens: int = 0,
    output_tokens: int = 0,
    audio_seconds: float = 0.0,
    cache_hit: bool = False,
) -> Dict[str, float]:
    if cache_hit:
        return {"usd": 0.0, "inr": 0.0}
    rates = _MODEL_PRICING_USD.get(model_used, _MODEL_PRICING_USD[DEFAULT_GEMINI_MODEL])
    in_cost = (max(0, int(input_tokens)) / 1_000_000.0) * rates["in"]
    cached_cost = (max(0, int(cached_tokens)) / 1_000_000.0) * rates["cached"]
    out_cost = (max(0, int(output_tokens)) / 1_000_000.0) * rates["out"]
    audio_cost = (max(0.0, float(audio_seconds)) / 60.0) * _MODEL_PRICING_USD["whisper-large-v3-turbo"]["audio_per_min"]
    usd = round(in_cost + cached_cost + out_cost + audio_cost, 6)
    inr = round(usd * get_usd_to_inr_rate(), 4)
    return {"usd": usd, "inr": inr}
