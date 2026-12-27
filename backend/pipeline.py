"""
Slim orchestration & compatibility facade for Verity's multimodal audit pipeline.

All implementation slices live in bounded modules under `backend/services/`:
- `_core.py`         : imports, constants, SSRF/yt-dlp/binary helpers, platform detection
- `ingestion.py`     : Instagram, YouTube, Reddit, X/Twitter engines (/p/ fast-path)
- `media_extract.py` : FFmpeg/ffprobe (-protocol_whitelist file before -i), parallel extraction
- `transcription.py` : Groq Whisper + local faster-whisper fallback
- `tool_finder.py`   : Tavily grounding, OCR domain ranking, Tool & Resource Finder
- `llm_audit.py`     : Gemini/Groq/NVIDIA/OpenRouter/Cloudflare audit & normalization
- `orchestrator.py`  : analyze_video() and chat_with_audit_context()

Every public & internal symbol imported by `main.py`, `worker.py`, `test_providers.py`,
and `evals/verity_provider.py` is re-exported identically from this module.
"""

from pathlib import Path

_SERVICES_DIR = Path(__file__).resolve().parent / "services"
_SLICE_ORDER = (
    "_core.py",
    "ingestion.py",
    "media_extract.py",
    "transcription.py",
    "tool_finder.py",
    "llm_audit.py",
    "orchestrator.py",
)

_ns = globals()
for _slice_name in _SLICE_ORDER:
    _slice_path = _SERVICES_DIR / _slice_name
    _code = compile(_slice_path.read_text(encoding="utf-8"), str(_slice_path), "exec")
    # Static allowlisted internal service modules under backend/services/ only (no user input)
    exec(_code, _ns)  # nosemgrep: python.lang.security.audit.exec-detected.exec-detected

del _slice_name, _slice_path, _code, _ns
