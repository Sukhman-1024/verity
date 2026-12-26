"""End-to-end live provider health and 429 failover verification suite for Verity."""

import importlib.util
import os
import struct
import sys
import tempfile
import time
import zlib
from pathlib import Path
from typing import Any, Callable, Dict, List, Tuple
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent
VENV_PYTHON = BACKEND_DIR / ".venv" / "bin" / "python"

# Ensure `python3 backend/test_providers.py` works seamlessly even when invoked
# with system python3 by re-execing into backend/.venv/bin/python if needed.
if (
    VENV_PYTHON.exists()
    and (
        importlib.util.find_spec("dotenv") is None
        or importlib.util.find_spec("groq") is None
        or importlib.util.find_spec("requests") is None
    )
    and Path(sys.executable).resolve() != VENV_PYTHON.resolve()
):
    os.execv(str(VENV_PYTHON), [str(VENV_PYTHON), str(Path(__file__).resolve()), *sys.argv[1:]])

import requests
from dotenv import load_dotenv
from google import genai
from google.genai import types
from groq import Groq

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import pipeline


def _make_sample_png(path: Path) -> Path:
    """Create a tiny valid PNG image file cleanly for multimodal frame testing."""
    def _chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack("!IIBBBBB", 4, 4, 8, 2, 0, 0, 0)
    raw_scanlines = b"".join(b"\x00" + b"\x12\x88\xee" * 4 for _ in range(4))
    idat = zlib.compress(raw_scanlines)
    png_bytes = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")
    path.write_bytes(png_bytes)
    return path


class SimulatedRateLimitError(Exception):
    """Simulated HTTP 429 rate-limit exception for failover verification."""


def _run_test(results: List[Tuple[str, bool, float, str]], name: str, fn: Callable[[], str]) -> None:
    t0 = time.monotonic()
    try:
        detail = fn()
        elapsed = time.monotonic() - t0
        results.append((name, True, elapsed, detail))
        print(f"PASS  [{elapsed:5.2f}s] {name}: {detail}")
    except Exception as exc:
        elapsed = time.monotonic() - t0
        results.append((name, False, elapsed, str(exc)))
        print(f"FAIL  [{elapsed:5.2f}s] {name}: {exc}")


# ---------------------------------------------------------------------------
# Part A — Individual Live Health Checks
# ---------------------------------------------------------------------------

def test_part_a_gemini() -> str:
    api_key = pipeline._get_optional_key("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing in backend/.env")

    client = genai.Client(api_key=api_key)
    checked: List[str] = []
    for model_id in pipeline.GEMINI_MODELS:
        resp = None
        for attempt in range(2):
            try:
                resp = client.models.generate_content(
                    model=model_id,
                    contents="Reply cleanly with just the word: OK",
                    config=types.GenerateContentConfig(
                        http_options=types.HttpOptions(timeout=20_000),
                    ),
                )
                break
            except Exception as exc:
                msg = str(exc).upper()
                if attempt == 0 and any(
                    tok in msg for tok in ("503", "504", "UNAVAILABLE", "DEADLINE_EXCEEDED", "TIMEOUT")
                ):
                    time.sleep(1.0)
                    continue
                raise
        txt = (getattr(resp, "text", None) or "").strip()
        if not txt:
            raise RuntimeError(f"Empty reply from Gemini {model_id}")
        checked.append(f"{model_id}={txt[:12]!r}")
    return ", ".join(checked)


def test_part_a_groq() -> str:
    api_key = pipeline._get_optional_key("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("GROQ_API_KEY missing in backend/.env")

    client = Groq(api_key=api_key)
    model_id = pipeline.GROQ_CHAT_MODELS[0]
    completion = client.chat.completions.create(
        model=model_id,
        messages=[{"role": "user", "content": "Reply with just the word OK."}],
        temperature=0.1,
        max_tokens=150,
    )
    txt = pipeline._strip_reasoning_tags(completion.choices[0].message.content or "")
    if not txt:
        raise RuntimeError(f"Empty reply from Groq {model_id}")
    return f"model={model_id}, reply={txt[:40]!r}"


def test_part_a_tavily() -> str:
    api_key = pipeline._get_optional_key("TAVILY_API_KEY")
    if not api_key:
        raise RuntimeError("TAVILY_API_KEY missing in backend/.env")

    resp = requests.post(
        "https://api.tavily.com/search",
        json={
            "api_key": api_key,
            "query": "Warren Buffett National Indemnity 1967",
            "search_depth": "basic",
            "max_results": 3,
            "include_answer": True,
        },
        timeout=15,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:200]}")
    payload = resp.json() or {}
    items = payload.get("results") or []
    if not items:
        raise RuntimeError("Tavily returned 0 search results")
    first_title = str(items[0].get("title") or "").strip()
    return f"HTTP 200, results={len(items)}, top={first_title[:45]!r}"


def test_part_a_nvidia() -> str:
    api_key = pipeline._get_optional_key("NVIDIA_API_KEY")
    if not api_key:
        raise RuntimeError("NVIDIA_API_KEY missing in backend/.env")

    details: List[str] = []
    for model_id in (pipeline.NVIDIA_VISION_MODELS[0], pipeline.NVIDIA_TEXT_MODEL):
        resp = requests.post(
            f"{pipeline.NVIDIA_BASE_URL}/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "messages": [{"role": "user", "content": "Reply concisely with: OK"}],
                "max_tokens": 512,
                "temperature": 0.1,
            },
            timeout=35,
        )
        if resp.status_code != 200:
            raise RuntimeError(f"{model_id} returned HTTP {resp.status_code}: {resp.text[:220]}")
        text = pipeline._extract_openai_message_text(resp.json() or {})
        if not text:
            raise RuntimeError(f"{model_id} returned empty assistant content")
        details.append(f"{model_id}=200({text[:20]!r})")
    return ", ".join(details)


def test_part_a_cloudflare() -> str:
    account_id = pipeline._get_optional_key("CLOUDFLARE_ACCOUNT_ID")
    api_token = pipeline._get_optional_key("CLOUDFLARE_API_TOKEN")
    if not account_id or not api_token:
        raise RuntimeError("CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN missing in backend/.env")

    model_id = pipeline.CLOUDFLARE_CHAT_MODEL
    resp = requests.post(
        f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model_id}",
        headers={
            "Authorization": f"Bearer {api_token}",
            "Content-Type": "application/json",
        },
        json={
            "messages": [{"role": "user", "content": "Reply with just: OK"}],
            "max_tokens": 180,
            "temperature": 0.1,
        },
        timeout=45,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:220]}")
    text = pipeline._extract_cloudflare_text(resp.json() or {})
    if not text:
        raise RuntimeError(f"Empty extracted text from Cloudflare {model_id}")
    return f"HTTP 200, model={model_id}, reply={text[:40]!r}"


def test_part_a_openrouter() -> str:
    api_key = pipeline._get_optional_key("OPENROUTER_API_KEY")
    if not api_key:
        raise RuntimeError("OPENROUTER_API_KEY missing in backend/.env")

    model_id = pipeline.OPENROUTER_FREE_MODELS[0]
    resp = requests.post(
        f"{pipeline.OPENROUTER_BASE_URL}/chat/completions",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "https://verity.app",
            "X-Title": "Verity Auditor",
        },
        json={
            "model": model_id,
            "messages": [{"role": "user", "content": "Reply cleanly with: OK"}],
            "max_tokens": 512,
            "temperature": 0.1,
        },
        timeout=35,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:220]}")
    payload = resp.json() or {}
    text = pipeline._extract_openai_message_text(payload)
    if not text:
        raise RuntimeError(f"Empty content from OpenRouter {model_id}")
    routed_model = payload.get("model") or model_id
    return f"HTTP 200, requested={model_id}, routed={routed_model}, reply={text[:35]!r}"


# ---------------------------------------------------------------------------
# Part B — Simulated 429 Rate Limit Failover Tests
# ---------------------------------------------------------------------------

def _assert_valid_verity_audit(audit: Dict[str, Any]) -> None:
    required_keys = {
        "creatorHandle",
        "promoShare",
        "disclosure",
        "claims",
        "redFlags",
        "finalVerdict",
        "transcript",
    }
    missing = required_keys - set(audit.keys())
    if missing:
        raise AssertionError(f"Audit response missing required keys: {sorted(missing)}")
    if not isinstance(audit["promoShare"].get("percentage"), int):
        raise AssertionError("promoShare.percentage must be an int")
    if not isinstance(audit["finalVerdict"].get("score"), int):
        raise AssertionError("finalVerdict.score must be an int")
    if not audit["finalVerdict"].get("worthTrusting"):
        raise AssertionError("finalVerdict.worthTrusting must be non-empty")


def test_part_b_audit_failover_429() -> str:
    tavily_calls: List[str] = []
    vision_hits: List[str] = []

    orig_search_tavily = pipeline._search_tavily
    orig_openai_chat = pipeline._call_openai_compat_chat
    orig_groq_cls = pipeline.Groq

    def _spy_tavily(query: str, max_results: int = 5) -> str:
        res = orig_search_tavily(query, max_results=max_results)
        tavily_calls.append(f"len={len(res)}")
        return res

    def _spy_openai_chat(**kwargs: Any) -> str:
        vision_hits.append(f"{kwargs.get('base_url')}|{kwargs.get('model')}")
        return orig_openai_chat(**kwargs)

    class SpyGroqClient:
        def __init__(self, **kwargs: Any) -> None:
            real_client = orig_groq_cls(**kwargs)
            orig_create = real_client.chat.completions.create

            def _wrapped_create(**c_kwargs: Any) -> Any:
                vision_hits.append(f"groq|{c_kwargs.get('model') or 'unknown'}")
                return orig_create(**c_kwargs)

            real_client.chat.completions.create = _wrapped_create
            self.chat = real_client.chat

    with tempfile.TemporaryDirectory() as tmp:
        frame_path = _make_sample_png(Path(tmp) / "frame_001.png")
        with (
            patch.object(pipeline, "_search_tavily", _spy_tavily),
            patch.object(pipeline, "_call_openai_compat_chat", _spy_openai_chat),
            patch.object(pipeline, "Groq", SpyGroqClient),
        ):
            audit = pipeline.audit_with_gemini(
                creator_handle="@FinanceFactCheck",
                video_title="Warren Buffett 1967 National Indemnity Breakdown",
                caption="Use code SAVE20 for my investing newsletter! Buffett bought National Indemnity in 1967.",
                duration_seconds=45.0,
                transcript_segments=[
                    {
                        "timestamp": "00:00",
                        "text": "In 1967 Berkshire Hathaway acquired National Indemnity Company for 8.6 million dollars.",
                        "isPromo": False,
                    },
                    {
                        "timestamp": "00:25",
                        "text": "Click my pinned link and use promo code SAVE20 for my course today.",
                        "isPromo": False,
                    },
                ],
                frame_paths=[frame_path],
                platform_label="YouTube",
            )

    _assert_valid_verity_audit(audit)
    if not tavily_calls:
        raise AssertionError("Tavily grounding was not invoked during Priority 1 audit")
    if not any("integrate.api.nvidia.com" in h or h.startswith("groq|") for h in vision_hits):
        raise AssertionError(f"Priority 1 Vision/Groq was not invoked ({vision_hits})")
    return (
        f"score={audit['finalVerdict']['score']}, "
        f"claims={len(audit['claims'])}, tavily={tavily_calls}, primary={vision_hits}"
    )


def test_part_b_audit_gemini_backup_429() -> str:
    tavily_calls: List[str] = []
    gemini_calls: List[str] = []
    orig_search_tavily = pipeline._search_tavily
    orig_gemini_client = pipeline.genai.Client

    def _spy_tavily(query: str, max_results: int = 5) -> str:
        res = orig_search_tavily(query, max_results=max_results)
        tavily_calls.append(f"len={len(res)}")
        return res

    class SpyGeminiClient:
        def __init__(self, **kwargs: Any) -> None:
            self._real_client = orig_gemini_client(**kwargs)
            orig_gen = self._real_client.models.generate_content

            def _wrapped_gen(**g_kwargs: Any) -> Any:
                gemini_calls.append(str(g_kwargs.get("model") or "unknown"))
                return orig_gen(**g_kwargs)

            self._real_client.models.generate_content = _wrapped_gen
            self.models = self._real_client.models

    class RateLimitedGroqCompletions:
        def create(self, **_kwargs: Any) -> Any:
            raise SimulatedRateLimitError("429 RateLimitError: simulated Groq rate limit")

    class RateLimitedGroqChat:
        def __init__(self) -> None:
            self.completions = RateLimitedGroqCompletions()

    class RateLimitedGroqClient:
        def __init__(self, **_kwargs: Any) -> None:
            self.chat = RateLimitedGroqChat()

    def _rate_limit_nvidia(**_kwargs: Any) -> str:
        raise SimulatedRateLimitError("429 RateLimitError: simulated NVIDIA rate limit")

    with tempfile.TemporaryDirectory() as tmp:
        frame_path = _make_sample_png(Path(tmp) / "frame_001.png")
        with (
            patch.object(pipeline.genai, "Client", SpyGeminiClient),
            patch.object(pipeline, "Groq", RateLimitedGroqClient),
            patch.object(pipeline, "_call_openai_compat_chat", _rate_limit_nvidia),
            patch.object(pipeline, "_search_tavily", _spy_tavily),
        ):
            audit = pipeline.audit_with_gemini(
                creator_handle="@FinanceFactCheck",
                video_title="Warren Buffett 1967 National Indemnity Breakdown",
                caption="Use code SAVE20 for my investing newsletter! Buffett bought National Indemnity in 1967.",
                duration_seconds=45.0,
                transcript_segments=[
                    {
                        "timestamp": "00:00",
                        "text": "In 1967 Berkshire Hathaway acquired National Indemnity Company for 8.6 million dollars.",
                        "isPromo": False,
                    },
                    {
                        "timestamp": "00:25",
                        "text": "Click my pinned link and use promo code SAVE20 for my course today.",
                        "isPromo": False,
                    },
                ],
                frame_paths=[frame_path],
                platform_label="YouTube",
            )

    _assert_valid_verity_audit(audit)
    if not tavily_calls:
        raise AssertionError("Tavily grounding was not invoked before Gemini backup")
    if not gemini_calls:
        raise AssertionError("Gemini Priority 2 backup was not invoked when Groq & NVIDIA hit 429")
    return (
        f"score={audit['finalVerdict']['score']}, "
        f"claims={len(audit['claims'])}, tavily={tavily_calls}, gemini={gemini_calls}"
    )


def test_part_b_chat_cascade_429() -> str:
    sample_context = {
        "platform": "YouTube",
        "creator": "@TechAuditor",
        "title": "Coffee & Longevity Claims Review",
        "duration": "00:45",
        "promotionalPercentage": 20,
        "promoWindow": "00:35 to 00:45",
        "disclosureStatus": "Explicitly Disclosed #ad",
        "trustScore": 84,
        "verdict": "Mostly Accurate",
        "summary": "Core historical fact is accurate; final 10s includes a disclosed sponsor read.",
        "claims": [
            {
                "timestamp": "00:05",
                "verdict": "Verified",
                "quote": "Berkshire acquired National Indemnity in 1967.",
                "explanation": "Historical Berkshire Hathaway filing confirms March 1967 acquisition.",
                "sourceNote": "Tavily / historical records",
            }
        ],
        "redFlags": [],
        "transcript": [
            {"timestamp": "00:05", "text": "Berkshire acquired National Indemnity in 1967.", "isPromo": False},
            {"timestamp": "00:35", "text": "This breakdown is sponsored by BeansCo, link below.", "isPromo": True},
        ],
    }

    class RateLimitedGroqCompletions:
        def create(self, **_kwargs: Any) -> Any:
            raise SimulatedRateLimitError("429 RateLimitError: simulated Groq daily limit")

    class RateLimitedGroqChat:
        def __init__(self) -> None:
            self.completions = RateLimitedGroqCompletions()

    class RateLimitedGroqClient:
        def __init__(self, **_kwargs: Any) -> None:
            self.chat = RateLimitedGroqChat()

    class RateLimitedGeminiModels:
        def generate_content(self, **_kwargs: Any) -> Any:
            raise SimulatedRateLimitError("429 RESOURCE_EXHAUSTED: simulated Gemini quota limit")

    class RateLimitedGeminiClient:
        def __init__(self, **_kwargs: Any) -> None:
            self.models = RateLimitedGeminiModels()

    orig_openai_chat = pipeline._call_openai_compat_chat
    orig_cloudflare = pipeline._call_cloudflare_workers_ai
    cascade_hits: List[str] = []

    # Step 1: Groq + Gemini 429 -> lands on NVIDIA NIM
    def _spy_nvidia_win(**kwargs: Any) -> str:
        cascade_hits.append(f"nvidia:{kwargs.get('model')}")
        return orig_openai_chat(**kwargs)

    with (
        patch.object(pipeline, "Groq", RateLimitedGroqClient),
        patch.object(pipeline.genai, "Client", RateLimitedGeminiClient),
        patch.object(pipeline, "_call_openai_compat_chat", _spy_nvidia_win),
    ):
        ans_nv = pipeline.chat_with_audit_context(
            audit_context=sample_context,
            history=[],
            question="Which sponsor was mentioned at 00:35?",
        )
    if not ans_nv.strip():
        raise AssertionError("NVIDIA failover reply was empty")

    # Step 2: Groq + Gemini + NVIDIA 429 -> lands on Cloudflare Workers AI
    def _fail_nv_with_429(**kwargs: Any) -> str:
        if "nvidia" in str(kwargs.get("base_url", "")):
            raise SimulatedRateLimitError("429 RateLimitError: simulated NVIDIA limit")
        return orig_openai_chat(**kwargs)

    def _spy_cloudflare_win(**kwargs: Any) -> str:
        cascade_hits.append(f"cloudflare:{kwargs.get('model')}")
        return orig_cloudflare(**kwargs)

    with (
        patch.object(pipeline, "Groq", RateLimitedGroqClient),
        patch.object(pipeline.genai, "Client", RateLimitedGeminiClient),
        patch.object(pipeline, "_call_openai_compat_chat", _fail_nv_with_429),
        patch.object(pipeline, "_call_cloudflare_workers_ai", _spy_cloudflare_win),
    ):
        ans_cf = pipeline.chat_with_audit_context(
            audit_context=sample_context,
            history=[],
            question="What trust score did this video earn?",
        )
    if not ans_cf.strip():
        raise AssertionError("Cloudflare failover reply was empty")

    # Step 3: Groq + Gemini + NVIDIA + Cloudflare 429 -> lands on OpenRouter
    def _fail_cf_with_429(**_kwargs: Any) -> str:
        raise SimulatedRateLimitError("429 RateLimitError: simulated Cloudflare limit")

    def _spy_or_win(**kwargs: Any) -> str:
        if "nvidia" in str(kwargs.get("base_url", "")):
            raise SimulatedRateLimitError("429 RateLimitError: simulated NVIDIA limit")
        cascade_hits.append(f"openrouter:{kwargs.get('model')}")
        return orig_openai_chat(**kwargs)

    with (
        patch.object(pipeline, "Groq", RateLimitedGroqClient),
        patch.object(pipeline.genai, "Client", RateLimitedGeminiClient),
        patch.object(pipeline, "_call_openai_compat_chat", _spy_or_win),
        patch.object(pipeline, "_call_cloudflare_workers_ai", _fail_cf_with_429),
    ):
        ans_or = pipeline.chat_with_audit_context(
            audit_context=sample_context,
            history=[],
            question="Summarize the disclosure status concisely.",
        )
    if not ans_or.strip():
        raise AssertionError("OpenRouter failover reply was empty")

    if len(cascade_hits) != 3:
        raise AssertionError(f"Expected all 3 fallback tiers to fire, saw: {cascade_hits}")

    return f"cascade={' -> '.join(cascade_hits)}"


def main() -> int:
    load_dotenv(BACKEND_DIR / ".env", override=True)
    results: List[Tuple[str, bool, float, str]] = []

    print("=== Part A: Individual Live Health Checks ===")
    _run_test(results, "1. Google Gemini", test_part_a_gemini)
    _run_test(results, "2. Groq", test_part_a_groq)
    _run_test(results, "3. Tavily Search", test_part_a_tavily)
    _run_test(results, "4. NVIDIA NIM", test_part_a_nvidia)
    _run_test(results, "5. Cloudflare Workers AI", test_part_a_cloudflare)
    _run_test(results, "6. OpenRouter", test_part_a_openrouter)

    print("\n=== Part B: Priority 1 & Simulated 429 Failover ===")
    _run_test(results, "B1. Audit Priority 1 (Tavily + Vision/Groq Fast Path)", test_part_b_audit_failover_429)
    _run_test(results, "B2. Audit Failover (Groq+NVIDIA 429 -> Tavily + Gemini Backup)", test_part_b_audit_gemini_backup_429)
    _run_test(results, "B3. Chat Failover (Groq/Gemini 429 -> NVIDIA -> Cloudflare -> OpenRouter)", test_part_b_chat_cascade_429)

    passed = sum(1 for _n, ok, _dt, _d in results if ok)
    total = len(results)
    print(f"\n=== Summary: {passed}/{total} checks PASSED ===")
    return 0 if passed == total else 1


if __name__ == "__main__":
    raise SystemExit(main())
