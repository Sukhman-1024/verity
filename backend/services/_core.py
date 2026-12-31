import base64
import html
import ipaddress
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from scoring import (
    build_analysis_coverage,
    compute_reliability_breakdown,
    normalize_claim_entry,
    normalize_promotional_timeline,
)

logger = logging.getLogger("verity.pipeline")


def _log_provider(kind: str, provider_label: str) -> None:
    """Log the winning audit or chat provider visibly to backend/uvicorn console logs."""
    msg = f"[{kind} Provider: {provider_label}]"
    uvicorn_logger = logging.getLogger("uvicorn")
    if uvicorn_logger.handlers:
        uvicorn_logger.info(msg)
    else:
        logger.warning(msg)


def _get_optional_key(env_name: str) -> str:
    """Return an optional API key/token from env, ignoring empty or template placeholders."""
    val = (os.getenv(env_name) or "").strip()
    if not val or val.lower().startswith("your_"):
        return ""
    return val

ProgressCallback = Optional[Callable[[int, str], None]]

TEMP_JOBS_ROOT = Path(tempfile.gettempdir()) / "reel_auditor_jobs"
TEMP_UPLOADS_ROOT = Path(tempfile.gettempdir()) / "reel_auditor_uploads"

import requests
from dotenv import load_dotenv
from google import genai
from google.genai import types
from groq import Groq
import yt_dlp
from youtube_transcript_api import YouTubeTranscriptApi

# Load .env from backend directory
BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env", override=True)

# Ensure Deno (for yt-dlp YouTube JS challenges) and FFmpeg are discoverable on macOS
for _extra_bin in (
    "/opt/homebrew/bin",
    "/usr/local/bin",
    str(Path.home() / ".local" / "bin"),
    str(Path.home() / ".deno" / "bin"),
):
    if _extra_bin not in os.environ.get("PATH", "").split(os.pathsep):
        os.environ["PATH"] = f"{_extra_bin}{os.pathsep}{os.environ.get('PATH', '')}"

YOUTUBE_DOMAINS = (
    "youtube.com",
    "youtu.be",
)

REDDIT_DOMAINS = (
    "reddit.com",
    "redd.it",
    "v.redd.it",
)

TWITTER_DOMAINS = (
    "x.com",
    "twitter.com",
)

COMING_SOON_DOMAINS: Tuple[str, ...] = ()

MAX_YOUTUBE_AUDIO_DURATION_SECONDS = 3000
MAX_GROQ_AUDIO_BYTES = 24 * 1024 * 1024


_SDK_CLIENTS_LOCK = threading.Lock()
_GENAI_CLIENTS: Dict[str, Any] = {}
_GROQ_CLIENTS: Dict[Tuple[str, float], Any] = {}


def _get_genai_client(api_key: str) -> Any:
    """Reuse thread-safe singleton google-genai Client per API key."""
    key = (api_key or "").strip()
    client = _GENAI_CLIENTS.get(key)
    if client is not None:
        return client
    with _SDK_CLIENTS_LOCK:
        client = _GENAI_CLIENTS.get(key)
        if client is None:
            client = genai.Client(api_key=key)
            _GENAI_CLIENTS[key] = client
        return client


def _reset_genai_client(api_key: str) -> Any:
    """Replace a cached genai.Client after a socket/pipe error."""
    key = (api_key or "").strip()
    with _SDK_CLIENTS_LOCK:
        client = genai.Client(api_key=key)
        _GENAI_CLIENTS[key] = client
        return client


def _get_groq_client(api_key: str, timeout: float = 20.0) -> Any:
    """Reuse thread-safe singleton Groq Client per (api_key, timeout)."""
    cache_key = ((api_key or "").strip(), float(timeout))
    client = _GROQ_CLIENTS.get(cache_key)
    if client is not None:
        return client
    with _SDK_CLIENTS_LOCK:
        client = _GROQ_CLIENTS.get(cache_key)
        if client is None:
            client = Groq(api_key=cache_key[0], timeout=cache_key[1])
            _GROQ_CLIENTS[cache_key] = client
        return client


def _find_binary(name: str) -> str:
    """Locate ffmpeg/ffprobe in PATH or ~/.local/bin."""
    found = shutil.which(name)
    if found:
        return found
    local_candidate = Path.home() / ".local" / "bin" / name
    if local_candidate.exists():
        return str(local_candidate)
    raise RuntimeError(
        f"'{name}' binary not found. Please install ffmpeg and ensure it is on PATH."
    )


SAFE_YDL_FORMAT = (
    "best[height<=480][ext=mp4]/bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/"
    "best[height<=480]/best"
)
SAFE_YDL_VIDEO_ONLY_FORMAT = (
    "bestvideo[height<=480][ext=mp4]/best[height<=480][ext=mp4]/best[height<=480]/best"
)


class _QuietYdlLogger:
    """Suppress yt-dlp stdout/stderr writes so background daemons never hit broken stdio pipes."""

    def debug(self, _msg: str) -> None:
        return None

    def warning(self, _msg: str) -> None:
        return None

    def error(self, msg: str) -> None:
        logger.debug("yt-dlp error: %s", msg)


def _build_ydl_opts(
    job_dir: Optional[Path] = None,
    *,
    for_download: bool = True,
    **extra: Any,
) -> Dict[str, Any]:
    """Build quiet, progress-free yt-dlp options that prioritize progressive single-file MP4s."""
    opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": 30,
        "logger": _QuietYdlLogger(),
    }
    if for_download:
        opts["format"] = SAFE_YDL_FORMAT
        opts["merge_output_format"] = "mp4"
        opts["postprocessor_args"] = {"ffmpeg": ["-nostdin"]}
        if job_dir is not None:
            opts["paths"] = {"home": str(job_dir), "temp": str(job_dir)}
            opts["outtmpl"] = str(job_dir / "source.%(ext)s")
    opts.update(extra)

    # Sprint S3: Optional proxy & loopback-only POT sidecar + zero cloud cookies in prod
    proxy_url = (os.getenv("EXTRACTION_PROXY_URL") or "").strip()
    if proxy_url:
        opts["proxy"] = proxy_url
    pot_url = (os.getenv("POT_PROVIDER_URL") or "").strip()
    if pot_url:
        from services.ai_gateway import validate_pot_provider_url

        safe_pot = validate_pot_provider_url(pot_url)
        if safe_pot:
            ext_args = dict(opts.get("extractor_args") or {})
            ext_args["youtubepot-bgutilhttp"] = {"base_url": [safe_pot]}
            opts["extractor_args"] = ext_args
    try:
        from security import is_production_env
        from services.ai_gateway import enforce_zero_cloud_cookies

        enforce_zero_cloud_cookies(opts, is_production=is_production_env())
    except Exception:
        pass
    return opts


def _pick_downloaded_media_file(job_dir: Path) -> Optional[Path]:
    """Return the non-empty downloaded media file from job_dir, ignoring partial artifacts."""
    for candidate in sorted(job_dir.glob("source.*")):
        if not candidate.is_file():
            continue
        if candidate.name.endswith((".part", ".ytdl", ".tmp")):
            continue
        try:
            if os.path.getsize(candidate) > 0:
                return candidate
        except OSError:
            continue
    return None


def _run_subprocess_safe(
    cmd: List[str],
    *,
    step_name: str,
    check: bool = False,
) -> Tuple[int, str, str]:
    """
    Execute a subprocess with stdin disconnected (DEVNULL) and explicit file paths,
    catching pipe or exit errors cleanly and logging stderr instead of crashing.
    """
    try:
        res = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            check=check,
        )
        if res.returncode != 0 and res.stderr:
            logger.debug("%s exited %s: %s", step_name, res.returncode, res.stderr.strip()[:400])
        return res.returncode, res.stdout or "", res.stderr or ""
    except BrokenPipeError as exc:
        logger.warning("%s hit BrokenPipeError: %s", step_name, exc)
        return 32, "", str(exc)
    except subprocess.CalledProcessError as exc:
        err_out = (exc.stderr or str(exc)).strip()
        logger.warning("%s failed (%s): %s", step_name, exc.returncode, err_out[:400])
        return exc.returncode, exc.stdout or "", err_out
    except OSError as exc:
        logger.warning("%s OS failure: %s", step_name, exc)
        return 1, "", str(exc)


def _format_mm_ss(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    mins, secs = divmod(total, 60)
    return f"{mins:02d}:{secs:02d}"


def _parse_mm_ss(label: str) -> Optional[int]:
    parts = [p.strip() for p in str(label or "").strip().split(":")]
    if len(parts) == 2 and all(p.isdigit() for p in parts):
        return int(parts[0]) * 60 + int(parts[1])
    if len(parts) == 3 and all(p.isdigit() for p in parts):
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    return None


def _matches_domain(hostname: str, target: str) -> bool:
    return hostname == target or hostname.endswith(f".{target}")


def detect_platform(raw_url: str) -> Tuple[str, str]:
    """Normalize URL and route supported vs coming-soon vs unsupported domains."""
    trimmed = (raw_url or "").strip()
    if not trimmed:
        raise ValueError("Please provide a video URL or upload a media file.")

    normalized = trimmed if re.match(r"^https?://", trimmed, re.I) else f"https://{trimmed}"
    parsed = urlparse(normalized)
    hostname = (parsed.hostname or "").lower().removeprefix("www.")

    if not hostname or "." not in hostname:
        raise ValueError(
            "Unsupported link. Please paste an Instagram Reel, YouTube, Reddit, or X (Twitter) link, or upload a media file."
        )

    if _matches_domain(hostname, "instagram.com"):
        return "instagram", normalized

    if any(_matches_domain(hostname, domain) for domain in YOUTUBE_DOMAINS):
        return "youtube", normalized

    if any(_matches_domain(hostname, domain) for domain in REDDIT_DOMAINS):
        return "reddit", normalized

    if any(_matches_domain(hostname, domain) for domain in TWITTER_DOMAINS):
        return "x", normalized

    raise ValueError(
        "Unsupported link. Please paste an Instagram Reel, YouTube, Reddit, or X (Twitter) link, or upload a media file."
    )


