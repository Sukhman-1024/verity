"""Cryptographic, compression, Argon2id hashing, blind-index, SSRF guard, and JWT helpers for Verity."""

import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import socket
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, Optional, Tuple
from urllib.parse import urlparse

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"

_BLOB_VERSION = b"\x01"
_NONCE_LEN = 12
_JWT_ALGORITHM = "HS256"
_JWT_TTL_DAYS = 14
_MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024  # 8 MB zip-bomb ceiling

_PASSWORD_HASHER = PasswordHasher(
    time_cost=2,
    memory_cost=19456,
    parallelism=1,
)

_CACHED_KEYS: Optional[Tuple[bytes, bytes, str]] = None

_BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
    "metadata.goog",
}

_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")

# Server-side authoritative plan pricing (paise / INR) for future payment verification
PLAN_PRICES_PAISE: Dict[str, Dict[str, int]] = {
    "pro": {
        "monthly": 29900,
        "annual": 238800,
    },
}


def harden_file_permissions(path: Path) -> None:
    """Apply owner-only 0o600 permissions to sensitive local files (.env, SQLite DB)."""
    try:
        if path.exists():
            os.chmod(path, 0o600)
    except OSError:
        pass


def is_production_env() -> bool:
    """Return True when running with VERITY_ENV/ENVIRONMENT=production or DEBUG=false."""
    verity_env = (os.getenv("VERITY_ENV") or os.getenv("ENVIRONMENT") or "").strip().lower()
    if verity_env in ("prod", "production"):
        return True
    debug_flag = (os.getenv("DEBUG") or "").strip().lower()
    if debug_flag in ("0", "false", "no"):
        return True
    return False


def validate_startup_env() -> None:
    """
    Validate required cryptographic keys on startup.
    In production (VERITY_ENV=production), fail fast without printing secret values.
    """
    load_dotenv(ENV_PATH, override=False)
    if is_production_env():
        missing = [
            name
            for name in ("DB_ENCRYPTION_KEY", "DB_HMAC_KEY", "JWT_SECRET_KEY", "ADMIN_API_KEY")
            if len((os.getenv(name) or "").strip()) < 16
        ]
        if missing:
            raise RuntimeError(
                f"Startup aborted: missing or weak required production environment variables: {', '.join(missing)}"
            )
    _ensure_security_keys()


def mask_email(addr: str) -> str:
    """Redact an email address safely for server logs."""
    clean = str(addr or "").strip()
    if "@" not in clean:
        return "***"
    local, domain = clean.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{domain}"


def redact_sensitive_text(text: str) -> str:
    """Redact emails and common bearer/key tokens from exception messages before logging."""
    raw = str(text or "")
    raw = _EMAIL_RE.sub(lambda m: mask_email(m.group(0)), raw)
    raw = re.sub(r"(Bearer\s+)[A-Za-z0-9._\-]+", r"\1[REDACTED]", raw, flags=re.IGNORECASE)
    return raw


def _ensure_security_keys() -> Tuple[bytes, bytes, str]:
    """
    Load DB_ENCRYPTION_KEY, DB_HMAC_KEY, and JWT_SECRET_KEY from backend/.env.
    Auto-generates and appends any missing 256-bit secret on first local run.
    """
    global _CACHED_KEYS
    if _CACHED_KEYS is not None:
        return _CACHED_KEYS

    load_dotenv(ENV_PATH, override=False)
    required = ("DB_ENCRYPTION_KEY", "DB_HMAC_KEY", "JWT_SECRET_KEY")
    missing: Dict[str, str] = {}
    for key_name in required:
        if not (os.getenv(key_name) or "").strip():
            missing[key_name] = secrets.token_urlsafe(32)

    if missing:
        if is_production_env():
            raise RuntimeError(
                f"Missing required production security keys: {', '.join(sorted(missing.keys()))}"
            )
        lines = []
        if ENV_PATH.exists():
            existing = ENV_PATH.read_text(encoding="utf-8")
            if existing and not existing.endswith("\n"):
                lines.append("")
        lines.append("# Auto-generated Verity security keys (do not commit)")
        for key_name, val in missing.items():
            lines.append(f"{key_name}={val}")
            os.environ[key_name] = val
        with open(ENV_PATH, "a", encoding="utf-8") as env_file:
            env_file.write("\n".join(lines) + "\n")

    harden_file_permissions(ENV_PATH)

    enc_raw = (os.getenv("DB_ENCRYPTION_KEY") or "").strip()
    hmac_raw = (os.getenv("DB_HMAC_KEY") or "").strip()
    jwt_secret = (os.getenv("JWT_SECRET_KEY") or "").strip()

    enc_key = hashlib.sha256(enc_raw.encode("utf-8")).digest()
    hmac_key = hashlib.sha256(hmac_raw.encode("utf-8")).digest()
    _CACHED_KEYS = (enc_key, hmac_key, jwt_secret)
    return _CACHED_KEYS


def _safe_zlib_decompress(data: bytes, max_bytes: int = _MAX_DECOMPRESSED_BYTES) -> bytes:
    """Decompress zlib payload with a strict output ceiling to prevent decompression bombs."""
    decomp = zlib.decompressobj()
    out = decomp.decompress(data, max_bytes + 1)
    if len(out) > max_bytes or not decomp.eof:
        raise ValueError("Decompressed payload exceeds safety limit.")
    return out


def strip_binary_fields(value: Any) -> Any:
    """Recursively drop oversized base64/data-URI payloads so stored audits stay lean JSON."""
    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in value.items():
            lk = str(k).lower()
            if lk in ("frames_base64", "frame_blobs", "raw_bytes", "audio_base64"):
                continue
            if isinstance(v, str) and (
                v.startswith("data:image/")
                or v.startswith("data:video/")
                or v.startswith("data:audio/")
            ):
                continue
            cleaned[k] = strip_binary_fields(v)
        return cleaned
    if isinstance(value, list):
        return [strip_binary_fields(item) for item in value]
    if isinstance(value, (bytes, bytearray)):
        return None
    return value


def pack_compressed_blob(payload_dict: Any) -> bytes:
    """Serialize compact JSON and compress with zlib level 9 (version-prefixed)."""
    lean = strip_binary_fields(payload_dict)
    raw = json.dumps(lean, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    compressed = zlib.compress(raw, level=9)
    return _BLOB_VERSION + compressed


def unpack_compressed_blob(blob: bytes) -> Any:
    """Decompress a version-prefixed zlib JSON blob with safety bounds."""
    if not blob:
        return {}
    if blob[:1] != _BLOB_VERSION:
        raise ValueError("Unsupported compressed blob version.")
    raw = _safe_zlib_decompress(blob[1:])
    return json.loads(raw.decode("utf-8"))


def pack_secure_blob(payload_dict: Any, aad: str) -> bytes:
    """Compress compact JSON with zlib level 9, then encrypt with AES-256-GCM + AAD."""
    enc_key, _, _ = _ensure_security_keys()
    lean = strip_binary_fields(payload_dict)
    raw = json.dumps(lean, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    compressed = zlib.compress(raw, level=9)
    nonce = os.urandom(_NONCE_LEN)
    ct = AESGCM(enc_key).encrypt(nonce, compressed, aad.encode("utf-8"))
    return _BLOB_VERSION + nonce + ct


def unpack_secure_blob(blob: bytes, aad: str) -> Any:
    """Verify AES-256-GCM tag (bound to AAD), decrypt, and safely decompress JSON payload."""
    if not blob:
        return {}
    if len(blob) < 1 + _NONCE_LEN + 16 or blob[:1] != _BLOB_VERSION:
        raise ValueError("Corrupted or unsupported encrypted blob.")
    enc_key, _, _ = _ensure_security_keys()
    nonce = blob[1 : 1 + _NONCE_LEN]
    ct = blob[1 + _NONCE_LEN :]
    compressed = AESGCM(enc_key).decrypt(nonce, ct, aad.encode("utf-8"))
    raw = _safe_zlib_decompress(compressed)
    return json.loads(raw.decode("utf-8"))


def encrypt_field(text: str, aad: str) -> bytes:
    """Encrypt a UTF-8 PII field with AES-256-GCM and a fresh 12-byte nonce."""
    enc_key, _, _ = _ensure_security_keys()
    nonce = os.urandom(_NONCE_LEN)
    ct = AESGCM(enc_key).encrypt(nonce, str(text or "").encode("utf-8"), aad.encode("utf-8"))
    return _BLOB_VERSION + nonce + ct


def decrypt_field(blob: bytes, aad: str) -> str:
    """Decrypt an AES-256-GCM field blob bound to aad."""
    if not blob:
        return ""
    if len(blob) < 1 + _NONCE_LEN + 16 or blob[:1] != _BLOB_VERSION:
        raise ValueError("Corrupted or unsupported encrypted field.")
    enc_key, _, _ = _ensure_security_keys()
    nonce = blob[1 : 1 + _NONCE_LEN]
    ct = blob[1 + _NONCE_LEN :]
    plain = AESGCM(enc_key).decrypt(nonce, ct, aad.encode("utf-8"))
    return plain.decode("utf-8")


def blind_index(value: str) -> str:
    """Deterministic keyed HMAC-SHA256 blind index for lookups without plaintext PII."""
    _, hmac_key, _ = _ensure_security_keys()
    normalized = str(value or "").strip().lower().encode("utf-8")
    return hmac.new(hmac_key, normalized, hashlib.sha256).hexdigest()


def hash_otp(otp_code: str, email: str, purpose: str = "signup") -> str:
    """Keyed HMAC-SHA256 digest of a 6-digit OTP bound strictly to email and purpose."""
    _, hmac_key, _ = _ensure_security_keys()
    clean_purpose = str(purpose or "signup").strip().lower()
    clean_email = str(email or "").strip().lower()
    clean_otp = str(otp_code or "").strip()
    msg = f"otp:{clean_purpose}:{clean_email}:{clean_otp}".encode("utf-8")
    return hmac.new(hmac_key, msg, hashlib.sha256).hexdigest()


def verify_otp_hash(
    stored_hash: Optional[str],
    candidate_otp: str,
    email: str,
    purpose: str = "signup",
) -> bool:
    """Constant-time verification of a 6-digit OTP against its stored purpose-bound HMAC digest."""
    if not stored_hash or not candidate_otp:
        return False
    expected = hash_otp(candidate_otp, email, purpose=purpose)
    return hmac.compare_digest(str(stored_hash), expected)


def hash_password(plain: str) -> str:
    """One-way OWASP Argon2id password hash."""
    return _PASSWORD_HASHER.hash(str(plain or ""))


def verify_password(stored_hash: str, plain: str) -> bool:
    """Verify plaintext password against a stored Argon2id hash."""
    if not stored_hash or not plain:
        return False
    try:
        return _PASSWORD_HASHER.verify(stored_hash, plain)
    except (VerifyMismatchError, InvalidHashError, Exception):
        return False


def password_needs_rehash(stored_hash: str) -> bool:
    """Check whether an Argon2id hash should be upgraded to current parameters."""
    try:
        return _PASSWORD_HASHER.check_needs_rehash(stored_hash)
    except Exception:
        return False


def create_access_token(*, user_id: int, plan: str = "free") -> str:
    """Sign a 14-day HS256 JWT containing only non-PII subject claims (sub, plan, iat, exp)."""
    _, _, jwt_secret = _ensure_security_keys()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(int(user_id)),
        "plan": (plan or "free").strip().lower(),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=_JWT_TTL_DAYS)).timestamp()),
    }
    return jwt.encode(payload, jwt_secret, algorithm=_JWT_ALGORITHM)


def decode_access_token(token: str) -> Dict[str, Any]:
    """Verify and decode a Bearer HS256 JWT."""
    _, _, jwt_secret = _ensure_security_keys()
    return jwt.decode(
        token,
        jwt_secret,
        algorithms=[_JWT_ALGORITHM],
        options={"require": ["sub", "exp", "iat"]},
    )


def url_sha256(canonical_url: str) -> str:
    """SHA-256 content key for deduplicating public URL audits in shared_audits."""
    return hashlib.sha256(str(canonical_url or "").strip().encode("utf-8")).hexdigest()


def _is_forbidden_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return bool(
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_http_url(
    raw_url: str,
    allowed_domains: Optional[Iterable[str]] = None,
    *,
    check_dns: bool = False,
) -> Tuple[str, Optional[str]]:
    """
    Strict SSRF validator for outbound URLs:
    - Allows only http:// or https:// with no embedded credentials
    - Blocks localhost, .local, .internal, link-local metadata, loopback, and RFC1918/IPv6 private IPs
    - Enforces exact hostname or subdomain match against allowed_domains (never substring `in`)
    Returns (cleaned_url, matched_domain).
    """
    cleaned = (raw_url or "").strip()
    if not cleaned:
        raise ValueError("Please provide a valid URL.")

    parsed = urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise ValueError("Only public HTTP/HTTPS URLs are supported.")
    if parsed.username or parsed.password:
        raise ValueError("URLs containing embedded credentials are not allowed.")

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        raise ValueError("URL must include a valid hostname.")

    if (
        host in _BLOCKED_HOSTNAMES
        or host.endswith(".local")
        or host.endswith(".internal")
        or host.endswith(".localhost")
    ):
        raise ValueError("Access to local or internal network addresses is not allowed.")

    # Reject literal private/loopback/link-local IP addresses (including IPv4-mapped IPv6)
    try:
        ip_obj = ipaddress.ip_address(host.strip("[]"))
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            ip_obj = ip_obj.ipv4_mapped
        if _is_forbidden_ip(ip_obj):
            raise ValueError("Access to private or internal IP addresses is not allowed.")
    except ValueError as ip_exc:
        if "not allowed" in str(ip_exc):
            raise

    matched_domain: Optional[str] = None
    if allowed_domains is not None:
        for domain in allowed_domains:
            d = domain.lower().lstrip(".")
            if host == d or host.endswith(f".{d}"):
                matched_domain = d
                break
        if matched_domain is None:
            raise ValueError("URL domain is not in Verity's supported platform list.")

    if check_dns:
        try:
            infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
            for info in infos:
                addr = info[4][0]
                ip_obj = ipaddress.ip_address(addr)
                if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
                    ip_obj = ip_obj.ipv4_mapped
                if _is_forbidden_ip(ip_obj):
                    raise ValueError("URL resolves to a forbidden internal network address.")
        except ValueError:
            raise
        except OSError:
            pass

    return cleaned, matched_domain


def get_server_plan_amount_paise(plan: str, billing_cycle: str) -> int:
    """Authoritative server-side price lookup (never trust client-sent amounts)."""
    p = (plan or "").strip().lower()
    cycle = (billing_cycle or "monthly").strip().lower()
    if p not in PLAN_PRICES_PAISE or cycle not in PLAN_PRICES_PAISE[p]:
        raise ValueError("Unsupported plan or billing cycle.")
    return PLAN_PRICES_PAISE[p][cycle]


def verify_webhook_signature(raw_body: bytes, provided_signature: str, secret: str) -> bool:
    """Constant-time HMAC-SHA256 webhook signature verifier (Razorpay/Stripe readiness)."""
    clean_secret = (secret or "").strip()
    clean_sig = (provided_signature or "").strip()
    if not clean_secret or not clean_sig or not raw_body:
        return False
    expected = hmac.new(clean_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, clean_sig)
