"""
Cloudflare R2 ephemeral media storage helper (S3-compatible via boto3).

Zero-Persistent-Raw-Media Invariant:
- Direct uploads land under `uploads/<uuid>/<filename>`.
- Every worker MUST use `ephemeral_r2_object(...)` so explicit `s3.delete_object()`
  and local `/tmp` `shutil.rmtree()` ALWAYS run inside `finally:` even on exceptions.
- Crash-recovery backstop ONLY (never primary deletion):
    wrangler r2 bucket lifecycle add <R2_BUCKET> "expire-uploads-1d" "uploads/" --expire-days 1
  plus a 1-day AbortIncompleteMultipartUpload rule on the bucket.
"""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Optional, Tuple

R2_ACCOUNT_ID = (os.getenv("R2_ACCOUNT_ID") or "").strip()
R2_ACCESS_KEY_ID = (os.getenv("R2_ACCESS_KEY_ID") or "").strip()
R2_SECRET_ACCESS_KEY = (os.getenv("R2_SECRET_ACCESS_KEY") or "").strip()
R2_BUCKET = (os.getenv("R2_BUCKET") or "").strip()
R2_PUBLIC_URL = (os.getenv("R2_PUBLIC_URL") or "").strip().rstrip("/")


def is_r2_configured() -> bool:
    return bool(R2_ACCOUNT_ID and R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY and R2_BUCKET)


def build_upload_key(filename: str) -> str:
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename or "upload.bin").name)[:100]
    return f"uploads/{uuid.uuid4().hex}/{safe_name}"


def _create_s3_client() -> Any:
    import boto3  # type: ignore

    endpoint = f"https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=R2_ACCESS_KEY_ID,
        aws_secret_access_key=R2_SECRET_ACCESS_KEY,
        region_name="auto",
    )


def generate_presigned_upload_url(
    filename: str,
    content_type: str = "application/octet-stream",
    expires_in: int = 900,
    s3_client: Optional[Any] = None,
) -> Tuple[str, str]:
    """Generate a presigned PUT URL under uploads/<uuid>/<filename>."""
    key = build_upload_key(filename)
    client = s3_client or _create_s3_client()
    url = client.generate_presigned_url(
        "put_object",
        Params={"Bucket": R2_BUCKET, "Key": key, "ContentType": content_type},
        ExpiresIn=int(expires_in),
    )
    return key, str(url)


def delete_r2_object(key: str, *, bucket: Optional[str] = None, s3_client: Optional[Any] = None) -> None:
    if not key:
        return
    client = s3_client or _create_s3_client()
    client.delete_object(Bucket=bucket or R2_BUCKET, Key=key)


@contextmanager
def ephemeral_r2_object(
    key: str,
    *,
    bucket: Optional[str] = None,
    s3_client: Optional[Any] = None,
    suffix: str = "",
) -> Iterator[Path]:
    """
    Download an R2 object into an isolated /tmp directory and guarantee explicit
    s3.delete_object() + shutil.rmtree(tmp_dir) inside `finally:` even on error.
    """
    client = s3_client or _create_s3_client()
    target_bucket = bucket or R2_BUCKET
    tmp_dir = Path(tempfile.mkdtemp(prefix="verity_r2_"))
    local_path = tmp_dir / f"media{suffix or Path(key).suffix}"
    try:
        client.download_file(target_bucket, key, str(local_path))
        yield local_path
    finally:
        try:
            client.delete_object(Bucket=target_bucket, Key=key)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
