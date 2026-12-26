"""Unified server-side OAuth 2.0 Authorization Code engine for Verity (GitHub)."""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
from pathlib import Path
from typing import Any, Dict, Tuple
from urllib.parse import urlencode

import httpx
from dotenv import load_dotenv

ENV_PATH = Path(__file__).resolve().parent / ".env"
SUPPORTED_OAUTH_PROVIDERS = ("github",)


def _load_env() -> None:
    load_dotenv(ENV_PATH, override=True)


def _is_configured(val: str) -> bool:
    clean = (val or "").strip()
    if not clean:
        return False
    low = clean.lower()
    return not low.startswith(("your_", "replace_", "changeme"))


def get_frontend_url() -> str:
    _load_env()
    return (os.getenv("FRONTEND_URL") or "http://localhost:5173").strip().rstrip("/")


def get_backend_public_url() -> str:
    _load_env()
    return (os.getenv("BACKEND_PUBLIC_URL") or "http://localhost:8000").strip().rstrip("/")


def get_provider_availability() -> Dict[str, bool]:
    """Return non-secret boolean availability flags for each OAuth provider."""
    _load_env()
    google_ok = _is_configured(os.getenv("GOOGLE_CLIENT_ID", ""))
    github_ok = _is_configured(os.getenv("GITHUB_CLIENT_ID", "")) and _is_configured(
        os.getenv("GITHUB_CLIENT_SECRET", "")
    )
    return {
        "google": google_ok,
        "github": github_ok,
    }


def _get_provider_creds(provider: str) -> Tuple[str, str]:
    _load_env()
    p = (provider or "").strip().lower()
    if p == "github":
        cid = (os.getenv("GITHUB_CLIENT_ID") or "").strip()
        sec = (os.getenv("GITHUB_CLIENT_SECRET") or "").strip()
    else:
        raise ValueError(f"Unsupported OAuth provider: {provider}")
    if not _is_configured(cid) or not _is_configured(sec):
        raise RuntimeError(f"{p.title()} Sign-In is not configured on this server.")
    return cid, sec


def make_pkce_pair() -> Tuple[str, str]:
    """Generate (code_verifier, S256 code_challenge)."""
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_authorize_url(provider: str, state: str, code_challenge: str) -> str:
    """Build the provider's official OAuth 2.0 authorization redirect URL."""
    p = (provider or "").strip().lower()
    cid, _ = _get_provider_creds(p)
    redirect_uri = f"{get_backend_public_url()}/api/auth/oauth/{p}/callback"

    if p == "github":
        params = {
            "client_id": cid,
            "redirect_uri": redirect_uri,
            "scope": "read:user user:email",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return f"https://github.com/login/oauth/authorize?{urlencode(params)}"

    raise ValueError(f"Unsupported OAuth provider: {provider}")


async def exchange_provider_code_for_profile(
    *,
    provider: str,
    code: str,
    code_verifier: str = "",
) -> Dict[str, Any]:
    """
    Exchange authorization code server-side for access token & verified profile.
    Returns {"provider_user_id": str, "email": str, "name": str}.
    Raises ValueError("email_required") if no verified email is available.
    """
    p = (provider or "").strip().lower()
    cid, sec = _get_provider_creds(p)
    redirect_uri = f"{get_backend_public_url()}/api/auth/oauth/{p}/callback"

    async with httpx.AsyncClient(timeout=10.0) as client:
        if p == "github":
            tok_resp = await client.post(
                "https://github.com/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": cid,
                    "client_secret": sec,
                    "code": code,
                    "redirect_uri": redirect_uri,
                    **({"code_verifier": code_verifier} if code_verifier else {}),
                },
            )
            tok_resp.raise_for_status()
            access_token = str((tok_resp.json() or {}).get("access_token") or "").strip()
            if not access_token:
                raise RuntimeError("GitHub token exchange failed.")

            auth_headers = {
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/vnd.github+json",
                "User-Agent": "Verity-App",
            }
            user_resp = await client.get("https://api.github.com/user", headers=auth_headers)
            user_resp.raise_for_status()
            user_data = user_resp.json() or {}
            gh_id = str(user_data.get("id") or "").strip()
            gh_name = str(user_data.get("name") or user_data.get("login") or "").strip()

            emails_resp = await client.get("https://api.github.com/user/emails", headers=auth_headers)
            emails_resp.raise_for_status()
            emails_list = emails_resp.json() or []

            chosen_email = ""
            for entry in emails_list:
                if isinstance(entry, dict) and entry.get("primary") and entry.get("verified"):
                    chosen_email = str(entry.get("email") or "").strip().lower()
                    break
            if not chosen_email:
                for entry in emails_list:
                    if isinstance(entry, dict) and entry.get("verified"):
                        chosen_email = str(entry.get("email") or "").strip().lower()
                        break

            if not gh_id:
                raise RuntimeError("GitHub profile missing user ID.")
            if not chosen_email or "@" not in chosen_email:
                raise ValueError("email_required")

            return {
                "provider_user_id": gh_id,
                "email": chosen_email,
                "name": gh_name or chosen_email.split("@")[0],
            }

    raise ValueError(f"Unsupported OAuth provider: {provider}")
