"""
Upstash Redis REST client (via httpx) with transparent in-memory local fallback.

Used strictly for:
1. Sliding-window rate limiting (INCR + EXPIRE)
2. Canonical URL-hash audit caching (24-72h TTL via AUDIT_CACHE_TTL_HOURS)
3. Live job & batch progress keys (job:{job_id}, batch:{batch_id})
"""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

UPSTASH_REDIS_REST_URL = (os.getenv("UPSTASH_REDIS_REST_URL") or "").strip().rstrip("/")
UPSTASH_REDIS_REST_TOKEN = (os.getenv("UPSTASH_REDIS_REST_TOKEN") or "").strip()
DEFAULT_CACHE_TTL_HOURS = int(os.getenv("AUDIT_CACHE_TTL_HOURS") or "48")


class RedisStore:
    def __init__(
        self,
        rest_url: str = "",
        rest_token: str = "",
    ) -> None:
        self.rest_url = (rest_url or UPSTASH_REDIS_REST_URL).strip().rstrip("/")
        self.rest_token = (rest_token or UPSTASH_REDIS_REST_TOKEN).strip()
        self._lock = threading.Lock()
        self._local_kv: Dict[str, tuple[str, float]] = {}
        self._local_counters: Dict[str, tuple[int, float]] = {}

    @property
    def is_remote(self) -> bool:
        return bool(self.rest_url and self.rest_token)

    def _exec(self, *command: Any) -> Any:
        resp = httpx.post(
            self.rest_url,
            headers={"Authorization": f"Bearer {self.rest_token}"},
            json=list(command),
            timeout=5.0,
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("result")

    def _purge_expired(self, now: float) -> None:
        expired_kv = [k for k, (_, exp) in self._local_kv.items() if exp and now >= exp]
        for k in expired_kv:
            self._local_kv.pop(k, None)
        expired_c = [k for k, (_, exp) in self._local_counters.items() if exp and now >= exp]
        for k in expired_c:
            self._local_counters.pop(k, None)

    def check_rate_limit(self, key: str, limit: int, window_seconds: int) -> bool:
        """Return True if allowed, False if limit exceeded (INCR + EXPIRE)."""
        rk = f"rl:{key}"
        if self.is_remote:
            try:
                count = int(self._exec("INCR", rk) or 0)
                if count == 1:
                    self._exec("EXPIRE", rk, int(window_seconds))
                return count <= int(limit)
            except Exception:
                pass
        now = time.monotonic()
        with self._lock:
            self._purge_expired(now)
            cur, exp = self._local_counters.get(rk, (0, 0.0))
            if cur == 0 or now >= exp:
                self._local_counters[rk] = (1, now + float(window_seconds))
                return 1 <= int(limit)
            next_val = cur + 1
            self._local_counters[rk] = (next_val, exp)
            return next_val <= int(limit)

    def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        encoded = json.dumps(value, default=str)
        if self.is_remote:
            try:
                self._exec("SET", key, encoded, "EX", int(ttl_seconds))
                return
            except Exception:
                pass
        now = time.monotonic()
        with self._lock:
            self._local_kv[key] = (encoded, now + float(ttl_seconds) if ttl_seconds > 0 else 0.0)

    def get_json(self, key: str) -> Optional[Any]:
        raw: Optional[str] = None
        if self.is_remote:
            try:
                res = self._exec("GET", key)
                raw = str(res) if res is not None else None
            except Exception:
                raw = None
        else:
            now = time.monotonic()
            with self._lock:
                self._purge_expired(now)
                entry = self._local_kv.get(key)
                raw = entry[0] if entry is not None else None
        if raw is None:
            return None
        try:
            return json.loads(raw)
        except (ValueError, TypeError):
            return None

    def delete(self, key: str) -> None:
        if self.is_remote:
            try:
                self._exec("DEL", key)
                return
            except Exception:
                pass
        with self._lock:
            self._local_kv.pop(key, None)

    def set_audit_cache(self, url_hash: str, payload: Dict[str, Any], ttl_hours: Optional[int] = None) -> None:
        hours = int(ttl_hours if ttl_hours is not None else DEFAULT_CACHE_TTL_HOURS)
        ttl_sec = max(3600, min(72 * 3600, hours * 3600))
        self.set_json(f"audit_cache:{url_hash}", payload, ttl_seconds=ttl_sec)

    def get_audit_cache(self, url_hash: str) -> Optional[Dict[str, Any]]:
        val = self.get_json(f"audit_cache:{url_hash}")
        return val if isinstance(val, dict) else None

    def set_job_progress(self, job_id: str, record: Dict[str, Any], ttl_seconds: int = 86400) -> None:
        self.set_json(f"job:{job_id}", record, ttl_seconds=ttl_seconds)

    def get_job_progress(self, job_id: str) -> Optional[Dict[str, Any]]:
        val = self.get_json(f"job:{job_id}")
        return val if isinstance(val, dict) else None

    def set_batch_progress(self, batch_id: str, record: Dict[str, Any], ttl_seconds: int = 86400) -> None:
        self.set_json(f"batch:{batch_id}", record, ttl_seconds=ttl_seconds)

    def get_batch_progress(self, batch_id: str) -> Optional[Dict[str, Any]]:
        val = self.get_json(f"batch:{batch_id}")
        return val if isinstance(val, dict) else None


redis_store = RedisStore()
