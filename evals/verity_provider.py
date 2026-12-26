"""Promptfoo custom Python provider wrapping Verity's real audit pipeline.

Calls ``backend.pipeline.audit_with_gemini`` directly on synthetic/captured
metadata and transcript inputs (no external video downloads, no DB writes).
Never prints or returns API keys or secret environment values.
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv

EVALS_DIR = Path(__file__).resolve().parent
REPO_ROOT = EVALS_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"
BACKEND_ENV = BACKEND_DIR / ".env"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Load backend/.env silently without printing any values.
load_dotenv(BACKEND_ENV, override=True)

_PROVIDER_RE = re.compile(r"\[Audit Provider:\s*([^\]]+)\]")
_SECRET_PATTERNS = (
    re.compile(r"AIza[0-9A-Za-z_\-]{20,}"),
    re.compile(r"gsk_[0-9A-Za-z_\-]{20,}"),
    re.compile(r"nvapi-[0-9A-Za-z_\-]{20,}"),
    re.compile(r"sk-[0-9A-Za-z_\-]{20,}"),
    re.compile(r"tvly-[0-9A-Za-z_\-]{20,}"),
    re.compile(r"Bearer\s+[0-9A-Za-z._\-]{16,}"),
)


def _sanitize_error(msg: str) -> str:
    cleaned = str(msg or "Unknown error")
    for pat in _SECRET_PATTERNS:
        cleaned = pat.sub("[REDACTED]", cleaned)
    return cleaned[:400]


class _ProviderCaptureHandler(logging.Handler):
    """Captures the winning [Audit Provider: ...] label emitted by pipeline.py."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.provider_label: str = "unknown"

    def emit(self, record: logging.LogRecord) -> None:
        try:
            text = record.getMessage()
        except Exception:
            return
        match = _PROVIDER_RE.search(text)
        if match:
            self.provider_label = match.group(1).strip()


def _parse_transcript_segments(raw_transcript: Any) -> List[Dict[str, Any]]:
    if raw_transcript is None:
        return []
    if isinstance(raw_transcript, list):
        segments: List[Dict[str, Any]] = []
        for item in raw_transcript:
            if isinstance(item, dict) and item.get("text"):
                segments.append(
                    {
                        "timestamp": str(item.get("timestamp") or "00:00"),
                        "text": str(item.get("text")).strip(),
                    }
                )
            elif isinstance(item, str) and item.strip():
                segments.append({"timestamp": "00:00", "text": item.strip()})
        return segments

    text = str(raw_transcript).strip()
    if not text:
        return []

    segments = []
    line_re = re.compile(r"^\s*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.+)$")
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        m = line_re.match(line)
        if m:
            segments.append({"timestamp": m.group(1), "text": m.group(2).strip()})
        else:
            segments.append({"timestamp": "00:00", "text": line})
    return segments


def _extract_case_vars(prompt: str, context: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    vars_dict: Dict[str, Any] = {}
    if isinstance(context, dict) and isinstance(context.get("vars"), dict):
        vars_dict = dict(context["vars"])

    if not vars_dict and prompt:
        try:
            parsed = json.loads(prompt)
            if isinstance(parsed, dict):
                vars_dict = parsed
        except Exception:
            pass
    return vars_dict


def call_api(
    prompt: str,
    options: Optional[Dict[str, Any]] = None,
    context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Promptfoo Python provider entrypoint."""
    try:
        # Ensure backend/.env is loaded fresh (never printed).
        load_dotenv(BACKEND_ENV, override=True)
        from pipeline import audit_with_gemini  # local import after sys.path & dotenv setup
    except Exception as exc:
        return {"output": "", "error": f"Failed to import Verity pipeline: {_sanitize_error(str(exc))}"}

    case = _extract_case_vars(prompt, context)
    title = str(case.get("title") or "").strip()
    platform = str(case.get("platform") or "Instagram Reel").strip()
    creator = str(case.get("creator") or "@test_creator").strip()
    caption = str(case.get("caption") or "").strip()
    transcript_segments = _parse_transcript_segments(case.get("transcript"))
    is_non_video = bool(case.get("is_non_video", False))
    total_label_override = case.get("total_label_override")
    try:
        duration_seconds = float(case.get("duration_seconds", 0.0 if is_non_video else 60.0))
    except (TypeError, ValueError):
        duration_seconds = 0.0 if is_non_video else 60.0

    capture = _ProviderCaptureHandler()
    pipeline_logger = logging.getLogger("verity.pipeline")
    uvicorn_logger = logging.getLogger("uvicorn")
    pipeline_logger.addHandler(capture)
    uvicorn_logger.addHandler(capture)

    start = time.perf_counter()
    try:
        result = audit_with_gemini(
            creator_handle=creator,
            video_title=title,
            caption=caption,
            duration_seconds=duration_seconds,
            transcript_segments=transcript_segments,
            frame_paths=[],
            is_non_video=is_non_video,
            total_label_override=str(total_label_override) if total_label_override else None,
            platform_label=platform,
            progress_cb=None,
            prioritize_tool_finder=bool(case.get("prioritize_tool_finder", False)),
        )
        latency_ms = int(round((time.perf_counter() - start) * 1000))
        return {
            "output": json.dumps(result, ensure_ascii=False),
            "metadata": {
                "provider_used": capture.provider_label,
                "latency_ms": latency_ms,
                "case_id": str(case.get("case_id") or ""),
            },
        }
    except Exception as exc:
        latency_ms = int(round((time.perf_counter() - start) * 1000))
        return {
            "output": "",
            "error": _sanitize_error(str(exc)),
            "metadata": {
                "provider_used": capture.provider_label,
                "latency_ms": latency_ms,
                "case_id": str(case.get("case_id") or ""),
            },
        }
    finally:
        pipeline_logger.removeHandler(capture)
        uvicorn_logger.removeHandler(capture)
