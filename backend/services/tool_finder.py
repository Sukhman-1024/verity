def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    """Parse JSON from AI response, stripping <think> blocks, markdown fences, and trailing commas."""
    text = re.sub(r"<think>.*?</think>", "", raw_text or "", flags=re.S | re.I).strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fence_match:
        text = fence_match.group(1)
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        cleaned = re.sub(r",\s*([}\]])", r"\1", text)
        parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("AI response was not a JSON object.")
    return parsed


def _safe_float(value: Any, default: float = 0.0) -> float:
    """Safely parse numeric values even if LLM returns strings like '38%' or '~45'."""
    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return float(value)
    match = re.search(r"-?\d+(?:\.\d+)?", str(value))
    if match:
        try:
            return float(match.group(0))
        except ValueError:
            return default
    return default


GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
]

GROQ_VISION_MODEL = "qwen/qwen3.8-27b"
GROQ_VISION_MAX_IMAGES = 3

GROQ_AUDIT_MODELS = [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-20b",
]

NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
NVIDIA_VISION_MODELS = [
    "nvidia/nemotron-3.5-super-vl-120b-a12b",
]
NVIDIA_TEXT_MODEL = "qwen/qwen4-35b-a3b"

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
_IS_PROD_S3 = (os.getenv("VERITY_ENV") or os.getenv("ENVIRONMENT") or "").strip().lower() == "production"
# Sprint S3: Retire unreliable OpenRouter :free endpoints in production.
OPENROUTER_FREE_MODELS = (
    []
    if _IS_PROD_S3
    else [
        "openrouter/free",
        "google/gemma-4-26b-a4b-it:free",
    ]
)

CLOUDFLARE_CHAT_MODEL = "@cf/openai/gpt-oss-120b"

# Thread-safe in-memory circuit breaker keyed by (provider, modality)
_CIRCUIT_LOCK = threading.Lock()
_CIRCUIT_STATE: Dict[Tuple[str, str], Dict[str, Any]] = {}
CIRCUIT_FAIL_THRESHOLD = 2
CIRCUIT_COOLDOWN_SECONDS = 900.0

_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_INLINE_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
_INLINE_SECRET_RE = re.compile(
    r"(AIza[0-9A-Za-z_\-]{12,}|gsk_[0-9A-Za-z]{12,}|tvly-[0-9A-Za-z_\-]{12,}|nvapi-[0-9A-Za-z_\-]{12,}|sk-or-[0-9A-Za-z_\-]{12,}|Bearer\s+[A-Za-z0-9._\-]+)",
    re.IGNORECASE,
)


def _sanitize_upstream_error(
    raw_text: Any,
    status_code: Optional[int] = None,
    max_len: int = 140,
) -> str:
    """Extract a clean single-line upstream error snippet (<= 140 chars) with secrets/URLs/PII stripped."""
    msg = ""
    raw_str = str(raw_text or "").strip()
    if raw_str.startswith("{"):
        try:
            data = json.loads(raw_str)
            if isinstance(data, dict):
                err_obj = data.get("error")
                if isinstance(err_obj, dict):
                    msg = str(err_obj.get("message") or err_obj.get("detail") or err_obj.get("type") or "")
                elif isinstance(err_obj, str):
                    msg = err_obj
                else:
                    msg = str(data.get("detail") or data.get("message") or "")
        except Exception:
            msg = ""
    if not msg:
        msg = raw_str
    msg = re.sub(r"\s+", " ", msg).strip()
    msg = _URL_RE.sub("[url]", msg)
    msg = _INLINE_EMAIL_RE.sub("[email]", msg)
    msg = _INLINE_SECRET_RE.sub("[redacted]", msg)

    prefix = ""
    if status_code is not None:
        if int(status_code) in (502, 503, 504):
            prefix = f"upstream_outage: HTTP {int(status_code)}"
        else:
            prefix = f"HTTP {int(status_code)}"
    if prefix and msg:
        if msg.lower().startswith(f"http {int(status_code)}"):
            combined = f"upstream_outage: {msg}" if int(status_code) in (502, 503, 504) else msg
        else:
            combined = f"{prefix}: {msg}"
    else:
        combined = prefix or msg or "unknown upstream error"
    if len(combined) > max_len:
        combined = combined[: max_len - 3].rstrip() + "..."
    return combined


def _is_outage_or_timeout_error(err: Any, http_status: Optional[int] = None) -> bool:
    """Return True for 502/503/504 upstream outages or network/read timeouts."""
    if http_status in (502, 503, 504):
        return True
    if isinstance(err, (TimeoutError, requests.exceptions.Timeout)):
        return True
    low = str(err or "").lower()
    return any(
        tok in low
        for tok in (
            "502",
            "503",
            "504",
            "upstream_outage",
            "timeout",
            "timed out",
            "readtimeout",
            "connecttimeout",
            "service unavailable",
            "bad gateway",
            "gateway timeout",
        )
    )


def _circuit_is_eligible(
    provider: str,
    modality: str,
    bypass_cooldown: bool = False,
) -> bool:
    """Return True if (provider, modality) is healthy or ready for a half-open probe."""
    if bypass_cooldown:
        return True
    key = (provider.upper(), modality.lower())
    now = time.monotonic()
    with _CIRCUIT_LOCK:
        st = _CIRCUIT_STATE.get(key)
        if not st:
            return True
        until = float(st.get("cooldown_until") or 0.0)
        return until <= 0.0 or now >= until


def _circuit_record_success(provider: str, modality: str) -> None:
    """Reset consecutive failure count and clear cooldown on a successful call."""
    key = (provider.upper(), modality.lower())
    with _CIRCUIT_LOCK:
        _CIRCUIT_STATE.pop(key, None)


def _circuit_record_failure(
    provider: str,
    modality: str,
    err: Any,
    http_status: Optional[int] = None,
) -> bool:
    """
    Record an outage/timeout failure for (provider, modality).
    Enters a 15-minute cooldown after 2 consecutive outages/timeouts and logs once.
    Returns True if this failure triggered entering cooldown.
    """
    if not _is_outage_or_timeout_error(err, http_status=http_status):
        return False
    key = (provider.upper(), modality.lower())
    now = time.monotonic()
    entered_cooldown = False
    with _CIRCUIT_LOCK:
        st = _CIRCUIT_STATE.setdefault(key, {"failures": 0, "cooldown_until": 0.0})
        was_half_open = float(st.get("cooldown_until") or 0.0) > 0.0 and now >= float(st.get("cooldown_until") or 0.0)
        st["failures"] = int(st.get("failures") or 0) + 1
        if was_half_open or st["failures"] >= CIRCUIT_FAIL_THRESHOLD:
            st["cooldown_until"] = now + CIRCUIT_COOLDOWN_SECONDS
            entered_cooldown = True
    if entered_cooldown:
        try:
            from monitor import log_provider_cooldown

            log_provider_cooldown(
                provider=provider.upper(),
                modality=modality.lower(),
                cooldown_seconds=int(CIRCUIT_COOLDOWN_SECONDS),
                reason=_sanitize_upstream_error(err, status_code=http_status),
            )
        except Exception:
            pass
    return entered_cooldown


def _all_circuits_cooling(candidates: List[Tuple[str, str]]) -> bool:
    """Safety valve: return True only if every candidate in the chain is currently cooling down."""
    if not candidates:
        return False
    return all(not _circuit_is_eligible(p, m) for p, m in candidates)


def _reset_circuit_breaker() -> None:
    """Clear all circuit breaker state (for tests)."""
    with _CIRCUIT_LOCK:
        _CIRCUIT_STATE.clear()


def _search_tavily(query: str, max_results: int = 2, timeout: float = 5.5) -> str:
    """Run a lightweight Tavily web search for claim verification or source lookup fallbacks."""
    api_key = _get_optional_key("TAVILY_API_KEY")
    clean_query = re.sub(r"\s+", " ", (query or "").strip())
    if not api_key or not clean_query:
        return ""

    try:
        resp = requests.post(
            "https://api.tavily.com/search",
            json={
                "api_key": api_key,
                "query": clean_query[:380],
                "search_depth": "basic",
                "max_results": max_results,
                "include_answer": True,
            },
            timeout=timeout,
        )
        if resp.status_code != 200:
            logger.warning("Tavily search returned HTTP %s", resp.status_code)
            return ""
        data = resp.json() or {}
        lines: List[str] = []
        answer = str(data.get("answer") or "").strip()
        if answer:
            lines.append(f"Summary: {answer[:500]}")
        for item in (data.get("results") or [])[:max_results]:
            if not isinstance(item, dict):
                continue
            r_title = str(item.get("title") or "").strip()
            r_url = str(item.get("url") or "").strip()
            r_body = re.sub(r"\s+", " ", str(item.get("content") or "")).strip()[:280]
            if r_title or r_url or r_body:
                lines.append(f"- {r_title} ({r_url}): {r_body}")
        return "\n".join(lines)
    except Exception as exc:
        logger.warning("Tavily search skipped: %s", exc)
        return ""


def _extract_search_entities(
    video_title: str,
    creator_handle: str,
    transcript_segments: List[Dict[str, Any]],
) -> List[str]:
    """Extract 3-5 targeted entity/date/topic Tavily search queries from full transcript + metadata."""
    ignore_markers = (
        "uploaded image submitted",
        "silent uploaded video",
        "no spoken speech detected",
        "image analyzed visually",
        "carousel image",
    )
    today_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    current_year = today_date[:4]

    full_parts: List[str] = []
    for seg in transcript_segments:
        if not isinstance(seg, dict):
            continue
        txt = str(seg.get("text") or "").strip()
        if not txt or any(m in txt.lower() for m in ignore_markers):
            continue
        cleaned_txt = re.sub(r"\[[^\]]{1,60}\]", " ", txt).strip()
        if cleaned_txt:
            full_parts.append(cleaned_txt)

    full_text = " ".join(full_parts)
    clean_title = (video_title or "").strip()
    is_filename_title = bool(
        re.match(r"^[^\s]+\.(?:mp4|mov|webm|mp3|jpg|jpeg|png|webp)$", clean_title, re.IGNORECASE)
    )
    if is_filename_title and not full_text:
        return []

    clean_creator = (creator_handle or "").strip()
    if clean_creator in ("Uploaded Video", "Uploaded Image"):
        clean_creator = ""

    combined = f"{clean_title} {full_text}".strip()
    if len(combined) < 8:
        return []

    queries: List[str] = []

    # 1. Core metadata / topic query anchored with live year
    base_parts: List[str] = []
    if clean_title and not is_filename_title:
        base_parts.append(clean_title[:120])
    if clean_creator:
        base_parts.append(clean_creator)
    if full_text and len(" ".join(base_parts)) < 60:
        base_parts.append(full_text[:140])
    if base_parts:
        queries.append(f"{' '.join(base_parts).strip()} {current_year}")

    # 2. Extract proper-noun / capitalized entity phrases (people, orgs, papers, events)
    stop_words = {
        "the", "this", "that", "and", "for", "with", "from", "what", "when", "where",
        "why", "how", "but", "not", "you", "your", "are", "was", "were", "have", "has",
        "had", "will", "would", "can", "could", "just", "like", "very", "also", "then",
        "bhai", "yaar", "dekho", "matlab", "lekin", "kya", "hai", "nahi", "aur", "mein",
        "video", "reel", "link", "bio", "comment", "follow", "subscribe", "check", "full",
    }
    entity_matches = re.findall(
        r"\b(?:[A-Z][a-zA-Z0-9.-]{1,}(?:\s+[A-Z][a-zA-Z0-9.-]{1,}){0,2}|@[A-Za-z0-9_.-]{2,30}|[A-Z]{2,8})\b",
        combined,
    )
    seen_entities: List[str] = []
    seen_lower = set()
    for ent in entity_matches:
        e_clean = ent.strip(" .,!?;:\"'()")
        e_low = e_clean.lower()
        if len(e_clean) < 2 or e_low in stop_words or e_low in seen_lower:
            continue
        seen_lower.add(e_low)
        seen_entities.append(e_clean)

    # Extract explicit month/year or date markers
    date_matches = re.findall(
        r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+20\d{2}\b|\b20\d{2}\b",
        combined,
        re.IGNORECASE,
    )
    date_hint = date_matches[0] if date_matches else current_year

    # Group top entities into 2-3 targeted verification queries
    if len(seen_entities) >= 2:
        q_ent1 = " ".join(seen_entities[:4])
        queries.append(f"{q_ent1} {date_hint}".strip())
    if len(seen_entities) >= 5:
        q_ent2 = " ".join(seen_entities[4:8])
        queries.append(f"{q_ent2} {date_hint}".strip())

    # 3. Extract technical/fact-checkable window from mid-transcript
    if len(full_text) > 220:
        mid_start = len(full_text) // 3
        mid_chunk = full_text[mid_start:mid_start + 150].strip()
        queries.append(f"{mid_chunk} fact check {current_year}")

    # 4. If late transcript mentions specific quote/announcement/ban/study, query it
    if len(full_text) > 520:
        late_chunk = full_text[-380:-120].strip()
        if late_chunk:
            queries.append(f"{late_chunk[:130]} {current_year}")

    # Deduplicate and cap at 5 queries
    deduped: List[str] = []
    seen_q = set()
    for q in queries:
        q_norm = re.sub(r"\s+", " ", q).strip()
        if len(q_norm) >= 8 and q_norm.lower() not in seen_q:
            seen_q.add(q_norm.lower())
            deduped.append(q_norm)
        if len(deduped) >= 5:
            break
    return deduped


def _build_audit_tavily_context(
    video_title: str,
    creator_handle: str,
    transcript_segments: List[Dict[str, Any]],
) -> str:
    """Gather multi-query live web verification context from Tavily anchored to today's UTC date."""
    today_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    queries = _extract_search_entities(video_title, creator_handle, transcript_segments)
    if not queries:
        return ""

    # Run 3-5 targeted queries in parallel
    results_lines: List[str] = []
    seen_lines = set()
    with ThreadPoolExecutor(max_workers=min(5, len(queries))) as pool:
        futures = [pool.submit(_search_tavily, q, 3) for q in queries]
        for fut in futures:
            try:
                res = fut.result(timeout=4.5)
            except Exception:
                res = ""
            if not res:
                continue
            for line in res.splitlines():
                clean_line = line.strip()
                if clean_line and clean_line not in seen_lines:
                    seen_lines.add(clean_line)
                    results_lines.append(clean_line)
                    if len(results_lines) >= 12:
                        break
            if len(results_lines) >= 12:
                break

    if not results_lines:
        return ""
    header = f"[Live Web Search Date (UTC): {today_date} | Queries run: {len(queries)}]"
    return header + "\n" + "\n".join(results_lines)


TOOL_FINDER_SUBCATEGORIES = (
    "comment_gated_tech_tool",
    "tech_tool_showcase",
    "general",
)

TOOL_FINDER_MAX_TOOLS = 25

TOOL_FINDER_EXCLUDED_DOMAINS = [
    "instagram.com",
    "tiktok.com",
    "facebook.com",
    "pinterest.com",
    "threads.net",
]

TOOL_FINDER_AGGREGATOR_DOMAINS = (
    "aisotools.com",
    "freetierfinder.com",
    "alternativeto.net",
    "g2.com",
    "capterra.com",
    "trustradius.com",
    "softwareadvice.com",
    "saasworthy.com",
    "toolify.ai",
    "theresanaiforthat.com",
    "futurepedia.io",
    "futuretools.io",
    "topai.tools",
    "saasaitools.com",
    "aikernel.org",
    "slant.co",
    "stackshare.io",
    "sourceforge.net",
    "slashdot.org",
    "softonic.com",
    "uptodown.com",
    "cnet.com",
    "getapp.com",
    "crozdesk.com",
    "selecthub.com",
    "peerspot.com",
)

_AGGREGATOR_HOST_MARKERS = (
    "pricing",
    "freetier",
    "free-tier",
    "aitools",
    "aisotools",
    "coupon",
    "discount",
    "deal",
    "directory",
    "alternativeto",
)

_GITHUB_DATASET_PATH_MARKERS = (
    "dataset",
    "datasets",
    "awesome-",
    "free-for-dev",
    "free-tier",
    "pricing",
    "directory",
    "curated-list",
)

TOOL_FINDER_OFFICIAL_DOMAINS = [
    "github.com",
    "developers.cloudflare.com",
    "aws.amazon.com",
    "docs.aws.amazon.com",
    "cloud.google.com",
    "huggingface.co",
]

_TOOL_FINDER_CLUE_RESOURCE_TYPES = {
    "github_repo": "github_repo",
    "github": "github_repo",
    "repo": "github_repo",
    "repository": "github_repo",
    "github repo": "github_repo",
    "cloud_feature": "cloud_feature",
    "cloud feature": "cloud_feature",
    "cloud": "cloud_feature",
    "web_tool": "web_tool",
    "web tool": "web_tool",
    "website": "web_tool",
    "tool": "web_tool",
    "app": "web_tool",
    "ai_model": "ai_model",
    "ai model": "ai_model",
    "model": "ai_model",
    "free_guide": "free_guide",
    "free guide": "free_guide",
    "official guide": "free_guide",
    "guide": "free_guide",
    "docs": "free_guide",
    "documentation": "free_guide",
    "youtube_video": "youtube_video",
    "youtube video": "youtube_video",
    "youtube": "youtube_video",
    "video": "youtube_video",
    "tutorial": "youtube_video",
    "course": "course",
    "book": "book",
    "article": "article",
    "blog": "article",
    "podcast": "podcast",
}

_TOOL_FINDER_DISPLAY_RESOURCE_TYPES = {
    "github_repo": "GitHub Repo",
    "github repo": "GitHub Repo",
    "github": "GitHub Repo",
    "repo": "GitHub Repo",
    "cloud_feature": "Cloud Feature",
    "cloud feature": "Cloud Feature",
    "web_tool": "Web Tool",
    "web tool": "Web Tool",
    "website": "Web Tool",
    "ai_model": "AI Model",
    "ai model": "AI Model",
    "free_guide": "Official Guide",
    "official guide": "Official Guide",
    "guide": "Official Guide",
    "youtube_video": "YouTube Video",
    "youtube video": "YouTube Video",
    "youtube": "YouTube Video",
    "video": "YouTube Video",
    "course": "Course",
    "book": "Book",
    "article": "Article",
    "podcast": "Podcast",
}

_VAGUE_TOOL_HINT_MARKERS = (
    "secret tool",
    "hidden tool",
    "unnamed",
    "this tool",
    "that tool",
    "free tool",
    "this website",
    "that website",
    "secret website",
    "this app",
    "secret repo",
    "this repo",
    "unknown tool",
    "open-source tool",
    "open source tool",
    "ai tool",
)


def _normalize_content_subcategory(raw_val: Any) -> str:
    cleaned = str(raw_val or "").strip().lower()
    if cleaned in TOOL_FINDER_SUBCATEGORIES:
        return cleaned
    return "general"


def _is_safe_tool_url(url: str) -> Tuple[bool, str]:
    """Validate strict https:// scheme, non-social domain, and return normalized domain."""
    clean = str(url or "").strip()
    if not clean or not clean.startswith("https://"):
        return False, ""
    try:
        parsed = urlparse(clean)
    except Exception:
        return False, ""
    if (parsed.scheme or "").lower() != "https" or parsed.username or parsed.password:
        return False, ""
    hostname = (parsed.hostname or "").lower().rstrip(".")
    if not hostname or "." not in hostname:
        return False, ""
    domain = hostname.removeprefix("www.")
    if any(_matches_domain(domain, blocked) for blocked in TOOL_FINDER_EXCLUDED_DOMAINS):
        return False, ""
    return True, domain


def _empty_tool_finder_payload(
    *,
    content_subcategory: str = "general",
    is_comment_gated: bool = False,
    bait_cta_quote: Optional[str] = None,
    prioritize_tool_finder: bool = False,
) -> Dict[str, Any]:
    return {
        "detected": False,
        "subcategory": _normalize_content_subcategory(content_subcategory),
        "is_comment_gated": bool(is_comment_gated),
        "bait_cta_quote": bait_cta_quote or None,
        "headline": "",
        "prioritized": bool(prioritize_tool_finder),
        "tools": [],
    }


def _normalize_tool_clues(
    parsed: Dict[str, Any],
    content_subcategory: str,
    prioritize_tool_finder: bool = False,
) -> Dict[str, Any]:
    """Normalize extracted tool_clues safely, returning empty clues for non-prioritized general posts."""
    subcat = _normalize_content_subcategory(content_subcategory)
    if subcat == "general" and not prioritize_tool_finder:
        return {
            "is_comment_gated": False,
            "bait_cta_quote": None,
            "tools_mentioned": [],
        }

    raw_clues = parsed.get("tool_clues") if isinstance(parsed, dict) else None
    if not isinstance(raw_clues, dict):
        raw_clues = {}

    raw_quote = raw_clues.get("bait_cta_quote")
    bait_cta_quote = (
        str(raw_quote).strip()[:240]
        if isinstance(raw_quote, str) and raw_quote.strip()
        else None
    )

    tools_mentioned: List[Dict[str, Any]] = []
    seen_hint_names: set = set()
    raw_tools = raw_clues.get("tools_mentioned")
    if isinstance(raw_tools, list):
        for item in raw_tools:
            if not isinstance(item, dict):
                continue
            name_or_hint = re.sub(r"\s+", " ", str(item.get("name_or_hint") or "")).strip()[:120]
            raw_org = item.get("provider_or_org")
            provider_or_org = (
                re.sub(r"\s+", " ", str(raw_org)).strip()[:80]
                if isinstance(raw_org, str) and raw_org.strip()
                else None
            )
            raw_rt = str(item.get("resource_type") or "").strip().lower()
            resource_type = _TOOL_FINDER_CLUE_RESOURCE_TYPES.get(raw_rt, "web_tool")
            problem_solved = re.sub(r"\s+", " ", str(item.get("problem_solved") or "")).strip()[:200]
            exact_q = re.sub(r"\s+", " ", str(item.get("exact_search_query") or "")).strip()[:220]
            alt_q = re.sub(r"\s+", " ", str(item.get("alternative_search_query") or "")).strip()[:220]

            if not (name_or_hint or problem_solved or exact_q):
                continue
            if not exact_q:
                exact_q = " ".join(
                    part for part in (provider_or_org or "", name_or_hint or problem_solved) if part
                ).strip()[:220]
            if not alt_q:
                alt_q = f"free open source {problem_solved or name_or_hint}".strip()[:220]
            if not name_or_hint:
                name_or_hint = (problem_solved or exact_q)[:120]

            dedupe_key = name_or_hint.strip().lower()
            if dedupe_key in seen_hint_names:
                continue
            seen_hint_names.add(dedupe_key)

            tools_mentioned.append(
                {
                    "name_or_hint": name_or_hint,
                    "provider_or_org": provider_or_org,
                    "resource_type": resource_type,
                    "problem_solved": problem_solved,
                    "exact_search_query": exact_q,
                    "alternative_search_query": alt_q,
                }
            )
            if len(tools_mentioned) >= TOOL_FINDER_MAX_TOOLS:
                break

    is_comment_gated = bool(raw_clues.get("is_comment_gated")) or (
        subcat == "comment_gated_tech_tool"
    )
    if subcat == "general" and not tools_mentioned:
        is_comment_gated = False
        bait_cta_quote = None

    raw_ocr_domains = raw_clues.get("ocr_domains")
    ocr_domains: List[str] = []
    if isinstance(raw_ocr_domains, list):
        seen_dom: set = set()
        for d in raw_ocr_domains[:10]:
            dom = re.sub(r"^https?://", "", str(d or "").strip().lower()).split("/")[0].removeprefix("www.")
            if dom and "." in dom and " " not in dom and dom not in seen_dom:
                seen_dom.add(dom)
                ocr_domains.append(dom[:120])

    raw_ocr_brands = raw_clues.get("ocr_brands")
    ocr_brands: List[str] = []
    if isinstance(raw_ocr_brands, list):
        seen_br: set = set()
        for b in raw_ocr_brands[:15]:
            br = re.sub(r"\s+", " ", str(b or "")).strip()[:80]
            if br and br.lower() not in seen_br:
                seen_br.add(br.lower())
                ocr_brands.append(br)

    raw_ocr_media = raw_clues.get("ocr_media_items")
    ocr_media_items: List[Dict[str, str]] = []
    if isinstance(raw_ocr_media, list):
        seen_media: set = set()
        for m in raw_ocr_media[:TOOL_FINDER_MAX_TOOLS]:
            if not isinstance(m, dict):
                continue
            m_title = re.sub(r"\s+", " ", str(m.get("title") or m.get("name") or "")).strip()[:160]
            if not m_title or m_title.lower() in seen_media:
                continue
            seen_media.add(m_title.lower())
            m_creator = re.sub(r"\s+", " ", str(m.get("creator") or m.get("channel") or m.get("author") or "")).strip()[:80]
            m_duration = str(m.get("duration") or "").strip()[:24]
            m_ts = str(m.get("timestamp") or "").strip()[:24]
            m_rt_raw = str(m.get("resource_type") or "youtube_video").strip().lower()
            m_rt = _TOOL_FINDER_CLUE_RESOURCE_TYPES.get(m_rt_raw, "youtube_video")
            ocr_media_items.append(
                {
                    "title": m_title,
                    "creator": m_creator,
                    "duration": m_duration,
                    "timestamp": m_ts,
                    "resource_type": m_rt,
                }
            )
            # Promote extracted OCR media items into tools_mentioned so they are never dropped
            if m_title.lower() not in seen_hint_names and len(tools_mentioned) < TOOL_FINDER_MAX_TOOLS:
                seen_hint_names.add(m_title.lower())
                q_parts = [f'"{m_title}"']
                if m_creator:
                    q_parts.append(f'"{m_creator}"')
                if m_rt == "youtube_video":
                    q_parts.append("site:youtube.com/watch")
                tools_mentioned.append(
                    {
                        "name_or_hint": m_title,
                        "provider_or_org": m_creator or None,
                        "resource_type": m_rt,
                        "problem_solved": f"Shown on screen{f' at {m_ts}' if m_ts else ''}",
                        "exact_search_query": " ".join(q_parts),
                        "alternative_search_query": f"{m_title} {m_creator}".strip(),
                    }
                )

    return {
        "is_comment_gated": is_comment_gated,
        "bait_cta_quote": bait_cta_quote,
        "tools_mentioned": tools_mentioned,
        "ocr_domains": ocr_domains,
        "ocr_brands": ocr_brands,
        "ocr_media_items": ocr_media_items,
    }


_LOCALIZED_PATH_RE = re.compile(
    r"/(?:de-de|fr-fr|es-es|pt-br|ja-jp|zh-cn|zh-tw|ko-kr|it-it|ru-ru|nl-nl|pl-pl)(?:/|$)",
    re.IGNORECASE,
)

_TOOL_NAME_STOPWORDS = {
    "the", "and", "for", "with", "from", "this", "that", "tool", "tools", "free",
    "open", "source", "opensource", "app", "web", "website", "guide", "docs",
    "documentation", "official", "repo", "repository", "github", "secret", "hidden",
    "unnamed", "unknown", "mystery", "best", "new", "local", "locally", "mac",
    "macos", "windows", "linux", "cloud", "feature", "model", "pdf", "audio",
    "podcast", "overview", "video", "image", "text", "voice", "cli", "api", "sdk",
    "pro", "plus", "mini", "lite", "studio", "hub", "lab", "labs", "main", "readme",
    "blob", "tree", "com", "org", "dev", "pages", "how", "preview", "quick",
    "using", "zero", "convert", "converts", "clean", "any", "into", "your",
}

_CREATOR_HIDES_TOOL_NAME_RE = re.compile(
    r"\b(?:secret|hidden|unnamed|mystery|underrated|unmentioned|nobody talks about|won't tell)\s+(?:\S+\s+){0,4}(?:tool|repo|repository|website|site|app|ai|utility|github)\b",
    re.IGNORECASE,
)


def _is_vague_tool_hint(hint: Dict[str, Any]) -> bool:
    name_low = str(hint.get("name_or_hint") or "").strip().lower()
    provider_low = str(hint.get("provider_or_org") or "").strip().lower()
    if not name_low:
        return True
    if provider_low:
        return False
    if any(m in name_low for m in _VAGUE_TOOL_HINT_MARKERS):
        return True
    if re.search(r"\b(secret|hidden|unnamed|mystery|unknown|unmentioned)\b", name_low):
        return True
    return False


def _is_aggregator_domain(domain: str, name_low: str = "") -> bool:
    """Return True for third-party SEO aggregators, pricing scrapers, and review directories."""
    clean = (domain or "").lower().removeprefix("www.")
    if not clean:
        return False
    if any(_matches_domain(clean, agg) for agg in TOOL_FINDER_AGGREGATOR_DOMAINS):
        return True
    host_label = clean.split(".")[0]
    for marker in _AGGREGATOR_HOST_MARKERS:
        if marker in host_label and marker not in (name_low or ""):
            return True
    return False


def _is_unrelated_github_dataset(
    url: str,
    domain: str,
    hint: Optional[Dict[str, Any]] = None,
) -> bool:
    """Detect unrelated GitHub dataset/awesome-list repos when the user asked for a product/tool."""
    if (domain or "").lower().removeprefix("www.") != "github.com":
        return False
    parsed = urlparse(str(url or ""))
    path_low = (parsed.path or "").lower()
    hint_dict = hint or {}
    r_type = str(hint_dict.get("resource_type") or "").strip().lower()
    name_low = str(hint_dict.get("name_or_hint") or "").strip().lower()
    problem_low = str(hint_dict.get("problem_solved") or "").strip().lower()
    hint_blob = f"{name_low} {problem_low}"
    if r_type == "github_repo" or any(k in hint_blob for k in ("dataset", "github", "repo", "awesome")):
        return False
    return any(marker in path_low for marker in _GITHUB_DATASET_PATH_MARKERS)


def _domain_matches_tool_hint(domain: str, hint: Optional[Dict[str, Any]]) -> bool:
    """Return True when the domain's primary label closely matches the tool or provider name."""
    if not domain or not hint:
        return False
    clean_domain = domain.lower().removeprefix("www.")
    if _is_aggregator_domain(clean_domain, str(hint.get("name_or_hint") or "").lower()):
        return False
    labels = [lbl for lbl in clean_domain.split(".") if lbl]
    if not labels:
        return False
    # Handle subdomains like developers.cloudflare.com / docs.aws.amazon.com / app.posthog.com
    primary_label = labels[-2] if len(labels) >= 2 else labels[0]
    if len(labels) >= 3 and labels[-1] in ("uk", "in", "au", "jp", "de", "fr", "io", "co"):
        if primary_label in ("co", "com", "org", "net", "ac"):
            primary_label = labels[-3]
    primary_compact = re.sub(r"[^a-z0-9]", "", primary_label)
    if len(primary_compact) < 3:
        return False

    raw_name = str(hint.get("name_or_hint") or "").strip().lower()
    raw_provider = str(hint.get("provider_or_org") or "").strip().lower()
    name_compact = re.sub(r"[^a-z0-9]", "", raw_name)
    provider_compact = re.sub(r"[^a-z0-9]", "", raw_provider)

    if name_compact and (
        primary_compact == name_compact
        or (len(primary_compact) >= 4 and name_compact.startswith(primary_compact))
        or (len(name_compact) >= 4 and primary_compact.startswith(name_compact))
    ):
        return True
    if provider_compact and (
        primary_compact == provider_compact
        or (len(primary_compact) >= 4 and provider_compact.startswith(primary_compact))
    ):
        return True

    tokens = [
        tok
        for tok in re.findall(r"[a-z0-9]{3,}", f"{raw_provider} {raw_name}")
        if tok not in _TOOL_NAME_STOPWORDS
    ]
    return any(tok == primary_compact for tok in tokens)


_BLOG_OR_ARTICLE_PATH_RE = re.compile(
    r"/(?:blog|blogs|news|article|articles|review|reviews|roundup|compare|listicle)(?:/|$)",
    re.IGNORECASE,
)


def _score_tool_url_candidate(
    item: Dict[str, str],
    hint: Optional[Dict[str, Any]] = None,
) -> Tuple[int, int, int, int, int, int]:
    """
    Deterministic URL ranker (lower tuple = better):
      tier 0: Official primary product domain matching the tool name, OR official cloud docs/repo
              for cloud_feature/github_repo hints.
      tier 1: Official docs domain (non-matching primary) or relevant GitHub repo.
      tier 2: Other clean non-aggregator, non-social HTTPS product page.
      tier 3: Unrelated GitHub repo (non-dataset) when hint is a web_tool.
      tier 4: Personal *.github.io pages or third-party /blog/ review articles.
      tier 5: Third-party aggregators, pricing scrapers, or unrelated GitHub dataset/list repos.
    """
    raw_url = str(item.get("url") or "")
    parsed = urlparse(raw_url)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    path = parsed.path or ""
    path_depth = len([p for p in path.split("/") if p])
    r_type = str((hint or {}).get("resource_type") or "").strip().lower()
    name_low = str((hint or {}).get("name_or_hint") or "").strip().lower()

    is_aggregator = _is_aggregator_domain(host, name_low)
    is_dataset_gh = _is_unrelated_github_dataset(raw_url, host, hint)
    is_official_docs = host in (
        "developers.cloudflare.com",
        "docs.aws.amazon.com",
        "aws.amazon.com",
        "cloud.google.com",
        "huggingface.co",
    )
    is_github_repo = host == "github.com"
    is_personal_gh_pages = host.endswith(".github.io")
    is_localized = bool(_LOCALIZED_PATH_RE.search(path))
    is_raw_md = path.lower().endswith(".md")
    is_blog_article = bool(_BLOG_OR_ARTICLE_PATH_RE.search(path))
    has_ref_query = bool(parsed.query)
    matches_hint = _domain_matches_tool_hint(host, hint)

    is_youtube_watch = (
        (host in ("youtube.com", "m.youtube.com") and path.startswith("/watch") and "v=" in (parsed.query or ""))
        or (host == "youtu.be" and len(path.strip("/")) >= 6)
    )
    cand_title_low = str(item.get("title") or "").lower()
    hint_tokens = [
        t for t in re.findall(r"[a-z0-9]{3,}", name_low) if t not in _TOOL_NAME_STOPWORDS
    ]
    title_overlap = (
        sum(1 for t in hint_tokens if t in cand_title_low) / float(len(hint_tokens))
        if hint_tokens and cand_title_low
        else 0.0
    )

    if is_aggregator or is_dataset_gh:
        tier = 5
    elif r_type == "youtube_video":
        if is_youtube_watch and title_overlap >= 0.4:
            tier = 0
        elif is_youtube_watch:
            tier = 1
        elif is_blog_article or is_personal_gh_pages:
            tier = 4
        else:
            tier = 3
    elif is_personal_gh_pages:
        tier = 4
    elif is_blog_article and not matches_hint:
        tier = 4
    elif matches_hint and not is_github_repo:
        tier = 1 if is_blog_article else 0
    elif is_official_docs:
        tier = 0 if r_type in ("cloud_feature", "ai_model", "free_guide") else 1
    elif is_github_repo:
        if r_type == "github_repo":
            tier = 0
        elif hint and _domain_matches_tool_hint(host, hint):
            tier = 1
        elif path_depth >= 2 and name_low:
            repo_slug = path.strip("/").split("/")[1].lower()
            name_tokens = [
                t for t in re.findall(r"[a-z0-9]{3,}", name_low) if t not in _TOOL_NAME_STOPWORDS
            ]
            tier = 1 if (name_tokens and any(t in repo_slug for t in name_tokens)) else 3
        else:
            tier = 3
    else:
        tier = 2

    return (tier, int(is_localized), int(is_raw_md), int(has_ref_query), path_depth, len(path))


def _tool_url_sort_key(item: Dict[str, str]) -> Tuple[int, int, int, int, int, int]:
    """Rank clean English official docs/repos ahead of localized blogs, raw .md, and *.github.io."""
    return _score_tool_url_candidate(item, hint=None)


def _rank_tool_candidates(
    hint: Optional[Dict[str, Any]],
    candidates: List[Dict[str, str]],
) -> List[Dict[str, str]]:
    """Return candidates deterministically sorted so official product domains always beat aggregators."""
    return sorted(list(candidates), key=lambda it: _score_tool_url_candidate(it, hint=hint))


def _verify_exact_match_allowed(
    *,
    name: str,
    url: str,
    domain: str,
    tool_clues: Dict[str, Any],
    post_text_low: str,
) -> bool:
    """
    HARD GUARDRAIL: 'exact_match' is ONLY allowed when the tool's name or domain
    explicitly appears in observed post evidence (transcript, caption, description,
    or extracted frame OCR domains/brands). NEVER self-validate an LLM-guessed
    hint name (e.g., 'Rosebud AI') that was not directly observed in the post.
    """
    ocr_domains = [
        str(d or "").strip().lower().removeprefix("www.")
        for d in (tool_clues.get("ocr_domains") or [])
        if str(d or "").strip()
    ]
    ocr_brands = [
        str(b or "").strip().lower()
        for b in (tool_clues.get("ocr_brands") or [])
        if str(b or "").strip()
    ]
    ocr_media_titles = [
        f"{m.get('title') or ''} {m.get('creator') or ''}".strip().lower()
        for m in (tool_clues.get("ocr_media_items") or [])
        if isinstance(m, dict) and str(m.get("title") or "").strip()
    ]
    observed_evidence_low = (
        f"{post_text_low} {' '.join(ocr_domains)} {' '.join(ocr_brands)} {' '.join(ocr_media_titles)}"
    ).strip()
    observed_compact = re.sub(r"[^a-z0-9]", "", observed_evidence_low)

    clean_domain = str(domain or "").strip().lower().removeprefix("www.")
    # For YouTube videos, verify title overlap against OCR/transcript rather than trusting bare youtube.com
    is_yt_domain = clean_domain in ("youtube.com", "m.youtube.com", "youtu.be")
    if clean_domain and not is_yt_domain and (clean_domain in observed_evidence_low or clean_domain in ocr_domains):
        return True

    parsed = urlparse(url)
    path_parts = [p for p in (parsed.path or "").split("/") if p]

    if clean_domain == "github.com" and len(path_parts) >= 2:
        full_slug = f"{path_parts[0]}/{path_parts[1]}".lower()
        if full_slug in observed_evidence_low:
            return True
        repo_slug = path_parts[1].lower()
        repo_compact = re.sub(r"[^a-z0-9]", "", repo_slug)
        if len(repo_compact) >= 5 and repo_compact in observed_compact:
            return True
        return False

    name_compact = re.sub(r"[^a-z0-9]", "", name.lower())
    if len(name_compact) >= 4 and name_compact in observed_compact:
        return True

    name_tokens = [
        tok
        for tok in re.findall(r"[a-z0-9]{4,}", name.lower())
        if tok not in _TOOL_NAME_STOPWORDS
    ]
    if not name_tokens:
        return False
    return all(tok in observed_evidence_low for tok in name_tokens)


def _run_tavily_tool_search(
    query: str,
    api_key: str,
    *,
    include_domains: Optional[List[str]] = None,
    prefer_include_domains: bool = False,
    timeout: float = 5.0,
    hint: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    """Run one Tavily search for Tool Finder, returning only safe non-social https:// results."""
    clean_query = re.sub(r"\s+", " ", (query or "").strip())[:380]
    if not api_key or not clean_query:
        return []

    payload: Dict[str, Any] = {
        "api_key": api_key,
        "query": clean_query,
        "search_depth": "basic",
        "max_results": 6,
        "exclude_domains": list(TOOL_FINDER_EXCLUDED_DOMAINS) + list(TOOL_FINDER_AGGREGATOR_DOMAINS),
    }
    if include_domains:
        payload["include_domains"] = list(include_domains)
        if prefer_include_domains:
            payload["include_domains_mode"] = "prefer"

    try:
        resp = requests.post(
            "https://api.tavily.com/search",
            json=payload,
            timeout=timeout,
        )
        if resp.status_code in (400, 422) and "include_domains_mode" in payload:
            retry_payload = dict(payload)
            retry_payload.pop("include_domains_mode", None)
            resp = requests.post(
                "https://api.tavily.com/search",
                json=retry_payload,
                timeout=timeout,
            )
        if resp.status_code != 200:
            logger.warning("Tool Finder Tavily search returned HTTP %s", resp.status_code)
            return []
        data = resp.json() or {}
    except Exception as exc:
        logger.warning("Tool Finder Tavily search skipped: %s", _sanitize_upstream_error(exc))
        return []

    out: List[Dict[str, str]] = []
    seen_urls: set = set()
    for item in (data.get("results") or [])[:6]:
        if not isinstance(item, dict):
            continue
        r_url = str(item.get("url") or "").strip()
        is_safe, _ = _is_safe_tool_url(r_url)
        if not is_safe or r_url in seen_urls:
            continue
        seen_urls.add(r_url)
        r_title = re.sub(r"\s+", " ", str(item.get("title") or "")).strip()[:200]
        r_body = re.sub(r"\s+", " ", str(item.get("content") or "")).strip()[:400]
        out.append({"title": r_title, "url": r_url, "content": r_body})

    # Prefer non-localized, non-raw-markdown official pages when alternatives exist
    non_localized = [it for it in out if not _LOCALIZED_PATH_RE.search(urlparse(it["url"]).path or "")]
    if non_localized:
        out = non_localized
    non_md = [it for it in out if not (urlparse(it["url"]).path or "").lower().endswith(".md")]
    if non_md:
        out = non_md
    return _rank_tool_candidates(hint, out)


def _has_credible_tool_match(hint: Dict[str, Any], candidates: List[Dict[str, str]]) -> bool:
    """Return True when Pass 1 candidates look like a credible official/exact match."""
    if not candidates:
        return False
    name_low = str(hint.get("name_or_hint") or "").strip().lower()
    provider_low = str(hint.get("provider_or_org") or "").strip().lower()
    if not name_low:
        return False
    is_vague = any(m in name_low for m in _VAGUE_TOOL_HINT_MARKERS) and not provider_low
    if is_vague:
        return False

    stop_tokens = {
        "the", "and", "for", "with", "from", "this", "that", "tool", "free", "open",
        "source", "app", "web", "website", "guide", "repo", "github", "secret",
        "hidden", "unnamed", "unknown", "best", "new", "local", "locally", "mac",
        "windows", "linux", "using", "converts", "convert", "any", "into", "your",
        "gives", "you", "zero", "official", "docs", "cloud", "feature", "model",
    }
    raw_tokens = re.findall(r"[a-z0-9]{3,}", f"{provider_low} {name_low}")
    tokens = []
    for tok in raw_tokens:
        if tok not in stop_tokens and tok not in tokens:
            tokens.append(tok)
    if not tokens:
        return False
    if any(w in name_low for w in ("secret", "hidden", "unnamed")) and len(tokens) < 2 and not provider_low:
        return False

    for cand in candidates:
        url_low = str(cand.get("url") or "").lower()
        title_low = str(cand.get("title") or "").lower()
        haystack = f"{url_low} {title_low}"
        is_safe, domain = _is_safe_tool_url(cand.get("url") or "")
        if not is_safe:
            continue
        matched_tokens = sum(1 for tok in tokens if tok in haystack)
        on_official = any(_matches_domain(domain, d) for d in TOOL_FINDER_OFFICIAL_DOMAINS)
        provider_hit = bool(provider_low) and any(
            pt in haystack for pt in re.findall(r"[a-z0-9]{3,}", provider_low)
        )
        if len(tokens) == 1:
            if matched_tokens == 1 and (on_official or provider_hit or hint.get("resource_type") == "web_tool"):
                return True
        elif matched_tokens >= 2 and (on_official or provider_hit):
            return True
        elif matched_tokens >= 2 and hint.get("resource_type") not in ("github_repo", "cloud_feature"):
            return True
    return False


def _select_tools_with_llm(
    *,
    tool_clues: Dict[str, Any],
    candidates_by_tool: List[Dict[str, Any]],
    video_title: str,
    caption: str,
    transcript_excerpt: str,
) -> Optional[List[Dict[str, Any]]]:
    """Select verified tool entries from raw Tavily candidates via Groq gpt-oss-120b -> Gemini 3.5 Flash-Lite."""
    selector_prompt = f"""You are Verity's Tool Finder verifier. Select ALL verified REAL tools/resources (up to {TOOL_FINDER_MAX_TOOLS}) from `tavily_candidates` that match EVERY tech tool mentioned, shown, or hinted in the social media post. Do NOT artificially cap the list at 3.

STRICT RULES:
1. EVERY `url` you output MUST be copied EXACTLY character-for-character (verbatim) from `tavily_candidates`. NEVER modify, shorten, or invent any URL.
2. NEVER pick social media posts (`instagram.com`, `tiktok.com`, `facebook.com`, `pinterest.com`, `threads.net`).
3. STRONGLY prefer **official primary product homepages** matching the tool name (e.g. `figma.com`, `stripe.com`, `posthog.com`, `vercel.com`, `supabase.com`, `clerk.com`, `resend.com`, `sentry.io`, `kit.com`), official documentation (`developers.cloudflare.com`, `docs.aws.amazon.com`, `cloud.google.com`, `huggingface.co`), or official GitHub repos (`github.com/<org>/<repo>`) ONLY when the tool itself is an open-source repo. REJECT third-party SEO aggregators, pricing-scraper sites (`aisotools.com`, `freetierfinder.com`, `alternativeto.net`, `g2.com`, `capterra.com`, `toolify.ai`), localized non-English paths (`/de-de/`, `/fr-fr/`, `/es-es/`), raw `.md` files, third-party `*.github.io` blogs, and unrelated GitHub dataset repos.
4. Set `match_type` accurately:
   - `"exact_match"` ONLY when the post names or unambiguously identifies this exact official tool/feature/repo.
   - `"similar_alternative"` when the creator kept the tool unnamed/vague (e.g., "this secret tool") or when the exact tool wasn't confirmed and this is the closest free/open-source alternative solving the same problem.
5. Set `resource_type` strictly to one of: `"GitHub Repo"`, `"Cloud Feature"`, `"Web Tool"`, `"AI Model"`, `"Official Guide"`.
6. Return ONLY valid JSON (no markdown fences):
{{
  "tools": [
    {{
      "name": "Short clean tool/feature name",
      "url": "https://verbatim-url-from-tavily-candidates",
      "resource_type": "GitHub Repo",
      "match_type": "exact_match",
      "summary": "1 concise sentence explaining what the tool does.",
      "pricing_note": "e.g. Free tier, Open source, or Check official pricing",
      "why_it_matches": "1 concise sentence explaining why this matches the post."
    }}
  ]
}}

POST CONTEXT:
- Title: {(video_title or '')[:180]}
- Caption: {(caption or '')[:400]}
- Transcript excerpt: {(transcript_excerpt or '')[:600]}

TOOL CLUES:
{json.dumps(tool_clues, ensure_ascii=False)}

TAVILY CANDIDATES:
{json.dumps(candidates_by_tool, ensure_ascii=False)}
""".strip()

    selector_timeout = 15.0 if len(candidates_by_tool) > 5 else 8.0
    selector_max_tokens = 4096

    groq_key = _get_optional_key("GROQ_API_KEY")
    if groq_key:
        groq_model = "openai/gpt-oss-120b"
        groq_messages = [
            {
                "role": "system",
                "content": (
                    "You select only verbatim verified URLs from provided search candidates. "
                    "Respond with strictly valid JSON only."
                ),
            },
            {"role": "user", "content": selector_prompt},
        ]
        try:
            groq_client = _get_groq_client(groq_key, timeout=selector_timeout)
            kwargs: Dict[str, Any] = {
                "model": groq_model,
                "messages": groq_messages,
                "temperature": 0.0,
                "max_tokens": selector_max_tokens,
                "response_format": {"type": "json_object"},
                "reasoning_effort": "low",
                "timeout": selector_timeout,
            }
            try:
                completion = groq_client.chat.completions.create(**kwargs)
            except Exception as exc:
                err_l = str(exc).lower()
                if any(k in err_l for k in ("reasoning_effort", "response_format")):
                    kwargs.pop("reasoning_effort", None)
                    if "response_format" in err_l:
                        kwargs.pop("response_format", None)
                    completion = groq_client.chat.completions.create(**kwargs)
                else:
                    raise
            raw_text = (
                completion.choices[0].message.content
                if completion and completion.choices
                else ""
            )
            cleaned = _strip_reasoning_tags(raw_text or "")
            if cleaned:
                parsed = _extract_json_object(cleaned)
                if isinstance(parsed.get("tools"), list):
                    return parsed["tools"]
        except Exception as exc:
            logger.warning("Tool Finder Groq selector failed: %s", _sanitize_upstream_error(exc))

    gemini_key = _get_optional_key("GEMINI_API_KEY")
    if gemini_key:
        gem_model = "gemini-3.5-flash-lite"
        gem_pool = ThreadPoolExecutor(max_workers=1)
        try:
            client = _get_genai_client(gemini_key)
            fut = gem_pool.submit(
                client.models.generate_content,
                model=gem_model,
                contents=selector_prompt,
                config=types.GenerateContentConfig(
                    temperature=0.0,
                    max_output_tokens=selector_max_tokens,
                    response_mime_type="application/json",
                    http_options=types.HttpOptions(timeout=int(selector_timeout * 1000)),
                ),
            )
            response = fut.result(timeout=selector_timeout + 0.5)
            cleaned = _strip_reasoning_tags(getattr(response, "text", None) or "")
            if cleaned:
                parsed = _extract_json_object(cleaned)
                if isinstance(parsed.get("tools"), list):
                    return parsed["tools"]
        except Exception as exc:
            logger.warning("Tool Finder Gemini selector failed: %s", _sanitize_upstream_error(exc))
        finally:
            gem_pool.shutdown(wait=False, cancel_futures=True)

    return None


def _resolve_tech_tools_with_tavily(
    *,
    tool_clues: Dict[str, Any],
    content_subcategory: str,
    prioritize_tool_finder: bool = False,
    caption: str = "",
    video_title: str = "",
    transcript_segments: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Resolve up to 25 hinted tech tools via bounded concurrent Tavily search with hard verbatim URL verification."""
    subcat = _normalize_content_subcategory(content_subcategory)
    is_comment_gated = bool(
        tool_clues.get("is_comment_gated") or subcat == "comment_gated_tech_tool"
    )
    bait_cta_quote = tool_clues.get("bait_cta_quote")
    base_payload = _empty_tool_finder_payload(
        content_subcategory=subcat,
        is_comment_gated=is_comment_gated,
        bait_cta_quote=bait_cta_quote,
        prioritize_tool_finder=prioritize_tool_finder,
    )

    api_key = _get_optional_key("TAVILY_API_KEY")
    if not api_key:
        return base_payload

    hints = list(tool_clues.get("tools_mentioned") or [])[:TOOL_FINDER_MAX_TOOLS]
    if not hints:
        return base_payload

    allowed_urls: set = set()
    pass1_results: List[List[Dict[str, str]]] = [[] for _ in hints]

    # Pass 1 (Exact Match) — bounded concurrent Tavily queries (max 5 workers, timeout=5s each)
    max_workers = min(5, max(1, len(hints)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        pass1_futures = []
        for hint in hints:
            r_type = hint.get("resource_type") or "web_tool"
            use_official = r_type in ("github_repo", "cloud_feature")
            pass1_query = (hint.get("exact_search_query") or hint.get("name_or_hint") or "").strip()
            if r_type == "cloud_feature" and pass1_query and "doc" not in pass1_query.lower():
                pass1_query = f"{pass1_query} official docs"
            elif r_type == "youtube_video":
                v_title = str(hint.get("name_or_hint") or "").strip()
                v_chan = str(hint.get("provider_or_org") or "").strip()
                q_parts = [f'"{v_title}"'] if v_title else [pass1_query]
                if v_chan:
                    q_parts.append(f'"{v_chan}"')
                q_parts.append("site:youtube.com/watch")
                pass1_query = " ".join(q_parts)
            elif r_type == "web_tool" and pass1_query and "official" not in pass1_query.lower():
                pass1_query = f"{pass1_query} official website"
            # Use strict include_domains on Pass 1 because Tavily REST weakens domain filtering
            # when include_domains_mode="prefer" is passed (returning localized/personal blogs).
            # Pass 2 runs unrestricted without include_domains whenever Pass 1 lacks a credible match.
            pass1_futures.append(
                pool.submit(
                    _run_tavily_tool_search,
                    pass1_query,
                    api_key,
                    include_domains=TOOL_FINDER_OFFICIAL_DOMAINS if use_official else None,
                    prefer_include_domains=False,
                    timeout=5.0,
                    hint=hint,
                )
            )
        for idx, fut in enumerate(pass1_futures):
            try:
                res = fut.result(timeout=5.5)
            except Exception:
                res = []
            pass1_results[idx] = res
            for item in res:
                allowed_urls.add(item["url"])

    # Pass 2 (Closest Free Alternative Fallback) — only for hints without credible official match
    pass2_indices = [
        idx
        for idx, hint in enumerate(hints)
        if not _has_credible_tool_match(hint, pass1_results[idx])
        and (hint.get("alternative_search_query") or "").strip()
    ]
    pass2_results: Dict[int, List[Dict[str, str]]] = {}
    if pass2_indices:
        with ThreadPoolExecutor(max_workers=min(5, len(pass2_indices))) as pool:
            pass2_futures = {
                idx: pool.submit(
                    _run_tavily_tool_search,
                    hints[idx]["alternative_search_query"],
                    api_key,
                    include_domains=None,
                    prefer_include_domains=False,
                    timeout=5.0,
                    hint=hints[idx],
                )
                for idx in pass2_indices
            }
            for idx, fut in pass2_futures.items():
                try:
                    res = fut.result(timeout=5.5)
                except Exception:
                    res = []
                pass2_results[idx] = res
                for item in res:
                    allowed_urls.add(item["url"])

    if not allowed_urls:
        return base_payload

    candidates_by_tool: List[Dict[str, Any]] = []
    for idx, hint in enumerate(hints):
        combined: List[Dict[str, str]] = []
        seen_local: set = set()
        for item in pass1_results[idx]:
            if item["url"] not in seen_local:
                seen_local.add(item["url"])
                combined.append({**item, "search_pass": "exact"})
        for item in pass2_results.get(idx, []):
            if item["url"] not in seen_local:
                seen_local.add(item["url"])
                combined.append({**item, "search_pass": "alternative"})
        combined = _rank_tool_candidates(hint, combined)
        candidates_by_tool.append(
            {
                "hint": hint,
                "tavily_candidates": combined,
            }
        )

    transcript_excerpt = " ".join(
        str(seg.get("text") or "").strip()
        for seg in (transcript_segments or [])
        if isinstance(seg, dict) and str(seg.get("text") or "").strip()
    )[:700]

    selected_raw = _select_tools_with_llm(
        tool_clues=tool_clues,
        candidates_by_tool=candidates_by_tool,
        video_title=video_title,
        caption=caption,
        transcript_excerpt=transcript_excerpt,
    )
    if not isinstance(selected_raw, list):
        return base_payload

    # Hard Python guard: strictly https://, verbatim in live Tavily URLs, non-social domain,
    # swap aggregator/dataset URLs to a matching higher-ranked official candidate when available,
    # and downgrade 'exact_match' to 'similar_alternative' when the post never named that tool/repo.
    post_text_low = f"{video_title or ''} {caption or ''} {transcript_excerpt or ''}".lower()
    verified_tools: List[Dict[str, Any]] = []
    seen_verified_urls: set = set()
    seen_verified_names: set = set()
    for item in selected_raw:
        if not isinstance(item, dict):
            continue
        raw_url = str(item.get("url") or "").strip()
        if not raw_url.startswith("https://") or raw_url not in allowed_urls:
            continue
        is_safe, domain = _is_safe_tool_url(raw_url)
        if not is_safe:
            continue

        name = re.sub(r"\s+", " ", str(item.get("name") or "")).strip()[:100]
        if not name:
            name = domain

        # If the LLM selected an aggregator/pricing-scraper/unrelated GitHub dataset URL,
        # deterministically upgrade it to the highest-ranked official candidate for that tool.
        matching_entry = None
        name_low = name.lower()
        for entry in candidates_by_tool:
            h_name = str(entry["hint"].get("name_or_hint") or "").strip().lower()
            if h_name and (h_name == name_low or h_name in name_low or name_low in h_name):
                matching_entry = entry
                break
        if matching_entry is not None:
            current_score = _score_tool_url_candidate({"url": raw_url}, hint=matching_entry["hint"])
            if current_score[0] >= 3 and matching_entry["tavily_candidates"]:
                best_cand = matching_entry["tavily_candidates"][0]
                best_url = str(best_cand.get("url") or "").strip()
                best_score = _score_tool_url_candidate({"url": best_url}, hint=matching_entry["hint"])
                if best_url.startswith("https://") and best_url in allowed_urls and best_score[0] < current_score[0]:
                    is_best_safe, best_domain = _is_safe_tool_url(best_url)
                    if is_best_safe:
                        raw_url = best_url
                        domain = best_domain

        if raw_url in seen_verified_urls or name.lower() in seen_verified_names:
            continue
        seen_verified_urls.add(raw_url)
        seen_verified_names.add(name.lower())

        rt_raw = str(item.get("resource_type") or "").strip().lower()
        resource_type_label = _TOOL_FINDER_DISPLAY_RESOURCE_TYPES.get(rt_raw, "Web Tool")
        mt_raw = str(item.get("match_type") or "").strip().lower()
        match_type = "exact_match" if mt_raw == "exact_match" else "similar_alternative"
        if match_type == "exact_match" and not _verify_exact_match_allowed(
            name=name,
            url=raw_url,
            domain=domain,
            tool_clues=tool_clues,
            post_text_low=post_text_low,
        ):
            match_type = "similar_alternative"

        summary = re.sub(r"\s+", " ", str(item.get("summary") or "")).strip()[:240]
        pricing_note = re.sub(r"\s+", " ", str(item.get("pricing_note") or "")).strip()[:100] or "Check official pricing"
        why_it_matches = re.sub(r"\s+", " ", str(item.get("why_it_matches") or "")).strip()[:240]

        verified_tools.append(
            {
                "name": name,
                "url": raw_url,
                "domain": domain,
                "resource_type": resource_type_label,
                "match_type": match_type,
                "summary": summary,
                "pricing_note": pricing_note,
                "why_it_matches": why_it_matches,
            }
        )
        if len(verified_tools) >= TOOL_FINDER_MAX_TOOLS:
            break

    # Deterministically inject OCR-extracted exact domains (e.g. webild.io from browser bar) at #1
    ocr_priority_tools: List[Dict[str, Any]] = []
    for raw_dom in (tool_clues.get("ocr_domains") or []):
        dom = str(raw_dom or "").strip().lower().removeprefix("www.")
        if not dom or "." not in dom:
            continue
        canonical_url = f"https://{dom}"
        is_safe, checked_domain = _is_safe_tool_url(canonical_url)
        if not is_safe or _is_aggregator_domain(checked_domain, dom):
            continue
        if canonical_url in seen_verified_urls:
            continue
        seen_verified_urls.add(canonical_url)
        display_name = checked_domain
        seen_verified_names.add(display_name.lower())
        ocr_priority_tools.append(
            {
                "name": display_name,
                "url": canonical_url,
                "domain": checked_domain,
                "resource_type": "Web Tool",
                "match_type": "exact_match",
                "summary": f"Directly observed domain `{checked_domain}` in sampled video frame OCR (browser bar / overlay).",
                "pricing_note": "Check official site",
                "why_it_matches": f"Exact domain `{checked_domain}` captured on screen.",
            }
        )
    if ocr_priority_tools:
        # Remove any lower-ranked duplicate domain entries selected by the LLM
        ocr_dom_set = {t["domain"] for t in ocr_priority_tools}
        verified_tools = [t for t in verified_tools if t.get("domain") not in ocr_dom_set]
        verified_tools = (ocr_priority_tools + verified_tools)[:TOOL_FINDER_MAX_TOOLS]

    if not verified_tools:
        return base_payload

    has_exact = any(t["match_type"] == "exact_match" for t in verified_tools)
    headline = (
        "Skip the comment. Here's the direct link."
        if has_exact
        else "Exact tool wasn't named. Here's the closest free match."
    )
    return {
        "detected": True,
        "subcategory": subcat,
        "is_comment_gated": is_comment_gated,
        "bait_cta_quote": bait_cta_quote,
        "headline": headline,
        "prioritized": bool(prioritize_tool_finder),
        "tools": verified_tools,
    }


def _finalize_audit_with_tool_finder(
    *,
    parsed: Dict[str, Any],
    total_seconds: int,
    total_label: str,
    transcript_segments: List[Dict[str, Any]],
    fallback_creator: str,
    is_direct_upload: bool,
    has_spoken_or_written_substance: bool,
    prioritize_tool_finder: bool = False,
    video_title: str = "",
    caption: str = "",
    progress_cb: Optional[Callable[[int, str], None]] = None,
) -> Dict[str, Any]:
    """Normalize audit JSON, conditionally run Tool Finder on tech/tool posts only, then emit 96%."""
    normalized = _normalize_audit_payload(
        parsed=parsed,
        total_seconds=max(1, total_seconds),
        total_label=total_label,
        transcript_segments=transcript_segments,
        fallback_creator=fallback_creator,
        is_direct_upload=is_direct_upload,
        has_spoken_or_written_substance=has_spoken_or_written_substance,
        prioritize_tool_finder=prioritize_tool_finder,
    )
    content_subcategory = _normalize_content_subcategory(normalized.get("content_subcategory"))
    tool_clues = _normalize_tool_clues(
        parsed,
        content_subcategory,
        prioritize_tool_finder=prioritize_tool_finder,
    )
    should_run_tool_finder = bool(tool_clues["tools_mentioned"]) and (
        content_subcategory in ("comment_gated_tech_tool", "tech_tool_showcase")
        or prioritize_tool_finder
    )
    if should_run_tool_finder:
        if progress_cb:
            progress_cb(94, "Unlocking direct tool links from the web...")
        try:
            normalized["tool_finder"] = _resolve_tech_tools_with_tavily(
                tool_clues=tool_clues,
                content_subcategory=content_subcategory,
                prioritize_tool_finder=prioritize_tool_finder,
                caption=caption,
                video_title=video_title,
                transcript_segments=transcript_segments,
            )
        except Exception as exc:
            logger.warning("Tool Finder skipped cleanly: %s", _sanitize_upstream_error(exc))
            normalized["tool_finder"] = _empty_tool_finder_payload(
                content_subcategory=content_subcategory,
                is_comment_gated=bool(tool_clues.get("is_comment_gated")),
                bait_cta_quote=tool_clues.get("bait_cta_quote"),
                prioritize_tool_finder=prioritize_tool_finder,
            )
    else:
        normalized["tool_finder"] = _empty_tool_finder_payload(
            content_subcategory=content_subcategory,
            is_comment_gated=bool(tool_clues.get("is_comment_gated")),
            bait_cta_quote=tool_clues.get("bait_cta_quote"),
            prioritize_tool_finder=prioritize_tool_finder,
        )

    if progress_cb:
        progress_cb(96, "Finalizing audit verdict...")
    return normalized


def _encode_frames_data_uris(frame_paths: List[Path], limit: int = 4) -> List[str]:
    """Encode extracted keyframe files into base64 data URIs for OpenAI-compatible vision APIs."""
    uris: List[str] = []
    for frame_path in frame_paths[:limit]:
        try:
            if not frame_path.exists():
                continue
            raw_bytes = frame_path.read_bytes()
            if not raw_bytes:
                continue
            mime = _detect_image_mime(raw_bytes)
            b64 = base64.b64encode(raw_bytes).decode("ascii")
            uris.append(f"data:{mime};base64,{b64}")
        except Exception:
            continue
    return uris


