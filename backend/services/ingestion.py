CHROME_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _extract_instagram_shortcode(url: str) -> Optional[Tuple[str, str, str]]:
    """
    Extract (kind, shortcode, canonical_url) from Instagram /p/, /reel/, or /reels/ URLs
    and strip tracking query parameters (?igsh=..., ?utm_source=...).
    """
    parsed = urlparse(url)
    match = re.match(
        r"^/(?:[^/]+/)?(p|reel|reels)/([A-Za-z0-9_-]+)",
        parsed.path,
        re.IGNORECASE,
    )
    if not match:
        return None
    raw_kind = match.group(1).lower()
    kind = "reel" if raw_kind == "reels" else raw_kind
    shortcode = match.group(2)
    canonical = f"https://www.instagram.com/{kind}/{shortcode}/"
    return kind, shortcode, canonical


def _ig_http_get(url: str, timeout: int = 15, stream: bool = False):
    """Fetch URL with curl_cffi Chrome TLS impersonation, falling back to requests."""
    try:
        from curl_cffi import requests as cffi_requests

        return cffi_requests.get(
            url,
            impersonate="chrome",
            timeout=timeout,
            stream=stream,
        )
    except ImportError:
        return requests.get(
            url,
            headers={"User-Agent": CHROME_USER_AGENT},
            timeout=timeout,
            stream=stream,
        )


def _decode_instagram_embed_url(raw_val: str) -> str:
    """Decode single- or double-escaped URLs extracted from Instagram /embed/captioned/ HTML."""
    cleaned = raw_val.rstrip("\\").strip()
    if not cleaned:
        return ""
    for _ in range(2):
        if "\\u" in cleaned or "\\/" in cleaned or "\\\\" in cleaned:
            try:
                cleaned = json.loads(f'"{cleaned}"')
            except Exception:
                cleaned = cleaned.replace("\\\\/", "/").replace("\\/", "/")
                break
        else:
            break
    cleaned = cleaned.replace("\\/", "/").strip()
    return html.unescape(cleaned)


def _extract_instagram_embed_field(page_html: str, field_name: str) -> str:
    """Extract and decode a media URL field (e.g. video_url or display_url) from embed HTML."""
    pattern = rf'(?:\\"|"){re.escape(field_name)}(?:\\"|")\s*:\s*(?:\\"|")([^"]+)(?:\\"|")'
    for match in re.finditer(pattern, page_html):
        decoded = _decode_instagram_embed_url(match.group(1))
        if decoded.startswith(("http://", "https://")):
            return decoded
    return ""


def _parse_instagram_embed_html(page_html: str) -> Dict[str, str]:
    """Extract video_url, display_url, caption, and creator handle from /embed/captioned/ HTML."""
    video_url = _extract_instagram_embed_field(page_html, "video_url")
    display_url = _extract_instagram_embed_field(page_html, "display_url")
    if not display_url:
        img_match = re.search(
            r'<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]+src="([^"]+)"',
            page_html,
            re.IGNORECASE,
        )
        if img_match:
            display_url = html.unescape(img_match.group(1)).strip()

    username = ""
    for u_pat in (
        r'class="[^"]*UsernameText[^"]*"[^>]*>([^<]+)<',
        r'class="[^"]*CaptionUsername[^"]*"[^>]*>([^<]+)<',
    ):
        u_match = re.search(u_pat, page_html, re.IGNORECASE)
        if u_match and u_match.group(1).strip():
            username = html.unescape(u_match.group(1)).strip()
            break

    caption = ""
    cap_match = re.search(
        r'<div[^>]+class="[^"]*\bCaption\b[^"]*"[^>]*>(.*?)<div[^>]+class="[^"]*CaptionComments',
        page_html,
        re.DOTALL | re.IGNORECASE,
    )
    if not cap_match:
        cap_match = re.search(
            r'<div[^>]+class="[^"]*\bCaption\b[^"]*"[^>]*>(.*?)</div>',
            page_html,
            re.DOTALL | re.IGNORECASE,
        )
    if cap_match:
        raw_cap = cap_match.group(1)
        raw_cap = re.sub(
            r'<a[^>]+class="[^"]*CaptionUsername[^"]*"[^>]*>.*?</a>',
            "",
            raw_cap,
            flags=re.DOTALL | re.IGNORECASE,
        )
        raw_cap = re.sub(r"<br\s*/?>", "\n", raw_cap, flags=re.IGNORECASE)
        raw_cap = re.sub(r"<[^>]+>", " ", raw_cap)
        raw_cap = html.unescape(raw_cap)
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw_cap.splitlines()]
        caption = "\n".join(ln for ln in lines if ln).strip()

    is_video_flag = bool(video_url) or bool(
        re.search(
            r'(?:\\"|")is_video(?:\\"|")\s*:\s*true'
            r'|(?:\\"|")__typename(?:\\"|")\s*:\s*(?:\\"|")GraphVideo(?:\\"|")'
            r'|(?:\\"|")product_type(?:\\"|")\s*:\s*(?:\\"|")clips(?:\\"|")'
            r'|(?:\\"|")video_duration(?:\\"|")\s*:\s*[1-9]'
            r'|class="[^"]*EmbeddedMediaVideo[^"]*"'
            r'|<video\b',
            page_html,
            re.IGNORECASE,
        )
    )

    return {
        "video_url": video_url,
        "display_url": display_url,
        "username": username,
        "caption": caption,
        "is_video": "true" if is_video_flag else "",
    }


def _try_apify_instagram(url: str, job_dir: Path, token: str) -> Optional[Dict[str, Any]]:
    """Attempt to download Reel video & metadata via Apify actor if token is configured."""
    endpoint = (
        "https://api.apify.com/v2/acts/apify~instagram-reel-scraper/"
        f"run-sync-get-dataset-items?token={token}"
    )
    try:
        resp = requests.post(
            endpoint,
            json={"username": [url], "resultsLimit": 1},
            timeout=90,
        )
        resp.raise_for_status()
        items = resp.json()
        if not isinstance(items, list) or not items:
            return None

        item = items[0]
        video_url = item.get("videoUrl") or item.get("video_url")
        if not video_url:
            return None

        video_path = job_dir / "source.mp4"
        with requests.get(video_url, stream=True, timeout=90) as dl:
            dl.raise_for_status()
            with open(video_path, "wb") as f:
                for chunk in dl.iter_content(chunk_size=65536):
                    if chunk:
                        f.write(chunk)

        owner = item.get("ownerUsername") or item.get("ownerFullName") or "instagram_creator"
        handle = owner if str(owner).startswith("@") else f"@{owner}"
        caption = item.get("caption") or ""
        duration = float(item.get("videoDuration") or 0)
        title = (caption.splitlines()[0] if caption else "").strip() or f"Instagram Reel by {handle}"

        return {
            "media_path": video_path,
            "creator_handle": handle,
            "video_title": title[:160],
            "caption": caption,
            "duration": duration,
        }
    except Exception:
        return None


def _try_instagram_ytdlp(clean_url: str, job_dir: Path) -> Optional[Dict[str, Any]]:
    """Extract Instagram Reel/video via yt-dlp with Chrome TLS impersonation and fast-fail timeouts."""
    ydl_opts = _build_ydl_opts(
        job_dir,
        for_download=True,
        format="best[height<=480][ext=mp4]/best[height<=720][ext=mp4]/best",
        socket_timeout=5,
        retries=0,
        fragment_retries=0,
        noplaylist=True,
        outtmpl=str(job_dir / "source.%(ext)s"),
    )
    try:
        ydl_opts["impersonate"] = yt_dlp.networking.impersonate.ImpersonateTarget("chrome")
    except Exception:
        pass

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(clean_url, download=True) or {}
    except Exception:
        for leftover in job_dir.glob("source.*"):
            leftover.unlink(missing_ok=True)
        return None

    media_path = _pick_downloaded_media_file(job_dir)
    if media_path is None or os.path.getsize(media_path) < 1024:
        for leftover in job_dir.glob("source.*"):
            leftover.unlink(missing_ok=True)
        return None

    uid = str(info.get("uploader_id") or "").strip()
    raw_handle = (
        info.get("channel")
        or (uid if uid and not uid.isdigit() else None)
        or info.get("uploader")
        or uid
        or "instagram_creator"
    )
    handle = str(raw_handle).strip()
    if handle and not handle.startswith("@"):
        handle = f"@{handle}"

    caption = (info.get("description") or "").strip()
    raw_title = (info.get("title") or "").strip()
    first_caption_line = (caption.splitlines()[0] if caption else "").strip()
    video_title = (
        raw_title
        if raw_title and not raw_title.lower().startswith("video by")
        else (first_caption_line or raw_title or f"Instagram Reel by {handle}")
    )

    return {
        "media_path": media_path,
        "creator_handle": handle,
        "video_title": video_title[:160],
        "caption": caption,
        "duration": float(info.get("duration") or 0),
    }


def _try_instagram_embed(
    shortcode: str,
    job_dir: Path,
    *,
    timeout: int = 8,
) -> Optional[Dict[str, Any]]:
    """Fetch public Instagram /embed/captioned/ page for video, carousel, or photo posts."""
    embed_url = f"https://www.instagram.com/p/{shortcode}/embed/captioned/"
    try:
        resp = _ig_http_get(embed_url, timeout=timeout)
        if getattr(resp, "status_code", 0) != 200 or not resp.text:
            return None
        meta = _parse_instagram_embed_html(resp.text)
    except Exception:
        return None

    username = (meta.get("username") or "instagram_creator").strip()
    handle = username if username.startswith("@") else f"@{username}"
    caption = (meta.get("caption") or "").strip()
    first_line = (caption.splitlines()[0] if caption else "").strip()

    video_url = meta.get("video_url") or ""
    if video_url:
        video_path = job_dir / "source.mp4"
        try:
            dl = _ig_http_get(video_url, timeout=15, stream=True)
            if getattr(dl, "status_code", 0) != 200:
                return None
            with open(video_path, "wb") as f:
                for chunk in dl.iter_content(chunk_size=65536):
                    if chunk:
                        f.write(chunk)
            if video_path.exists() and video_path.stat().st_size > 1024:
                return {
                    "kind": "video",
                    "media_path": video_path,
                    "creator_handle": handle,
                    "video_title": (first_line or f"Instagram Reel by {handle}")[:160],
                    "caption": caption,
                    "duration": 0.0,
                }
        except Exception:
            video_path.unlink(missing_ok=True)
            return None

    # If the embed HTML explicitly marks this post as a video without exposing a raw video_url,
    # do NOT misclassify its poster thumbnail as an image post — let Apify / yt-dlp fetch the stream.
    if meta.get("is_video") == "true":
        return {
            "kind": "video_metadata_only",
            "creator_handle": handle,
            "video_title": (first_line or f"Instagram Reel by {handle}")[:160],
            "caption": caption,
            "duration": 0.0,
        }

    # Collect display_url + any additional carousel display_url entries in embed HTML
    raw_display_urls: List[str] = []
    if meta.get("display_url"):
        raw_display_urls.append(meta["display_url"])
    for m in re.finditer(r'(?:\\"|")display_url(?:\\"|")\s*:\s*(?:\\"|")([^"]+)(?:\\"|")', resp.text):
        cand = _decode_instagram_embed_url(m.group(1))
        if cand.startswith(("http://", "https://")) and cand not in raw_display_urls:
            raw_display_urls.append(cand)
        if len(raw_display_urls) >= _INSTAGRAM_CAROUSEL_MAX_SLIDES:
            break

    image_paths: List[Path] = []
    for idx, img_url in enumerate(raw_display_urls[:_INSTAGRAM_CAROUSEL_MAX_SLIDES], start=1):
        image_path = job_dir / f"image_{idx:02d}.jpg"
        try:
            dl = _ig_http_get(img_url, timeout=8)
            if getattr(dl, "status_code", 0) == 200 and dl.content and len(dl.content) > 100:
                image_path.write_bytes(dl.content)
                image_paths.append(image_path)
        except Exception:
            image_path.unlink(missing_ok=True)

    if image_paths:
        return {
            "kind": "carousel" if len(image_paths) > 1 else "image",
            "image_path": image_paths[0],
            "image_paths": image_paths,
            "creator_handle": handle,
            "video_title": (first_line or f"Instagram Post by {handle}")[:160],
            "caption": caption,
            "duration": 0.0,
        }

    return None


def run_instagram_engine(
    url: str,
    job_dir: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Any]:
    """
    Analyze public Instagram /p/, /reel/, or /reels/ URLs cleanly:
    - Fast-path /p/ post/carousel URLs via lightweight curl_cffi embed fetcher FIRST (timeout=8s)
    - Apify actor (if APIFY_TOKEN is set)
    - yt-dlp with Chrome curl_cffi TLS impersonation & tight timeouts for Reels/videos
    - /embed/captioned/ fallback for Reels/videos
    """
    progress_lock = threading.Lock()
    highest_pct = 0

    def _report(pct: int, label: str) -> None:
        nonlocal highest_pct
        if not progress_cb:
            return
        with progress_lock:
            clamped = max(0, min(100, int(pct)))
            if clamped < highest_pct:
                return
            highest_pct = clamped
            progress_cb(clamped, label)

    _report(15, "Fetching Instagram metadata...")
    parsed_ig = _extract_instagram_shortcode(url)
    ig_kind = parsed_ig[0] if parsed_ig else None
    shortcode = parsed_ig[1] if parsed_ig else None
    clean_url = parsed_ig[2] if parsed_ig else url

    def _finish_non_video_post(embed_dl: Dict[str, Any]) -> Dict[str, Any]:
        _report(45, "Media ready for processing")
        _report(80, "Preparing multimodal audit...")
        imgs = embed_dl.get("image_paths") or [embed_dl["image_path"]]
        cap_text = embed_dl["caption"] or embed_dl["video_title"]
        is_carousel = len(imgs) > 1
        segments = [{"timestamp": "Caption", "text": cap_text[:1500], "isPromo": False}]
        if is_carousel:
            for idx in range(1, len(imgs) + 1):
                segments.append(
                    {
                        "timestamp": f"Slide {idx}",
                        "text": f"Instagram carousel image {idx} analyzed visually for overlays, promos, or claims.",
                        "isPromo": False,
                    }
                )
        else:
            segments.append(
                {
                    "timestamp": "Image",
                    "text": "Attached Instagram post image analyzed visually for overlays, promos, or claims.",
                    "isPromo": False,
                }
            )
        return {
            "platform_label": "Instagram Carousel" if is_carousel else "Instagram Post",
            "creator_handle": embed_dl["creator_handle"],
            "video_title": embed_dl["video_title"],
            "caption": embed_dl["caption"],
            "duration": 0.0,
            "duration_label_override": f"{len(imgs)} slides" if is_carousel else "Image Post",
            "is_non_video": True,
            "frame_paths": imgs,
            "transcript_segments": segments,
        }

    def _finish_video_post(
        media_path: Path,
        creator_handle: str,
        video_title: str,
        caption: str,
        duration_hint: float,
    ) -> Dict[str, Any]:
        _report(45, "Media ready for processing")
        transcript_segments, frame_paths, probed_duration, _ = extract_frames_and_transcribe(
            media_path,
            job_dir,
            fallback_silent_text=caption or "(Silent video without audio track.)",
            progress_cb=progress_cb,
        )
        duration = probed_duration or duration_hint or 1.0
        return {
            "platform_label": "Instagram Reel",
            "creator_handle": creator_handle,
            "video_title": video_title,
            "caption": caption,
            "duration": duration,
            "duration_label_override": None,
            "is_non_video": False,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Fast-path /embed/captioned/ for BOTH /p/ AND /reel/ URLs when Apify isn't configured:
    # avoids waiting 15-35s on yt-dlp when Instagram's embed HTML already exposes a direct video_url.
    deferred_image_embed: Optional[Dict[str, Any]] = None
    fallback_embed_meta: Optional[Dict[str, Any]] = None
    apify_token = (os.getenv("APIFY_TOKEN") or "").strip()
    if shortcode and (ig_kind == "p" or not apify_token):
        _report(30, "Downloading media stream...")
        fast_embed = _try_instagram_embed(shortcode, job_dir, timeout=5)
        if fast_embed:
            fallback_embed_meta = fast_embed
            if fast_embed["kind"] == "video":
                return _finish_video_post(
                    fast_embed["media_path"],
                    fast_embed["creator_handle"],
                    fast_embed["video_title"],
                    fast_embed["caption"],
                    0.0,
                )
            if fast_embed["kind"] == "carousel":
                return _finish_non_video_post(fast_embed)
            if fast_embed["kind"] == "image":
                # Fast-path static /p/ photo posts straight to image pipeline
                # (skips 10-18s yt-dlp video retries and audio/Whisper extraction).
                if ig_kind == "p" and not fast_embed.get("has_video_hint"):
                    return _finish_non_video_post(fast_embed)
                deferred_image_embed = fast_embed

    _report(30, "Downloading media stream...")
    video_dl: Optional[Dict[str, Any]] = None
    if apify_token:
        video_dl = _try_apify_instagram(clean_url, job_dir, apify_token)

    if not video_dl:
        video_dl = _try_instagram_ytdlp(clean_url, job_dir)

    if video_dl:
        # Clean up any deferred thumbnail poster files downloaded during embed probe
        if deferred_image_embed:
            for p in (deferred_image_embed.get("image_paths") or []):
                try:
                    Path(p).unlink(missing_ok=True)
                except Exception:
                    pass
        # Enrich with caption if yt-dlp omitted description and embed has one
        if not video_dl.get("caption"):
            if fallback_embed_meta and fallback_embed_meta.get("caption"):
                video_dl["caption"] = fallback_embed_meta["caption"]
            elif shortcode:
                try:
                    emb = _ig_http_get(
                        f"https://www.instagram.com/p/{shortcode}/embed/captioned/",
                        timeout=4,
                    )
                    if getattr(emb, "status_code", 0) == 200 and emb.text:
                        emb_meta = _parse_instagram_embed_html(emb.text)
                        if emb_meta.get("caption"):
                            video_dl["caption"] = emb_meta["caption"]
                except Exception:
                    pass

        return _finish_video_post(
            video_dl["media_path"],
            video_dl["creator_handle"],
            video_dl["video_title"],
            video_dl["caption"],
            video_dl["duration"],
        )

    # No video stream found: return genuine image-only /p/ post if we have it
    if deferred_image_embed:
        return _finish_non_video_post(deferred_image_embed)

    # Fallback: Public /embed/captioned/ for Reels/videos if yt-dlp failed
    if shortcode and ig_kind != "p":
        embed_dl = _try_instagram_embed(shortcode, job_dir, timeout=8)
        if embed_dl:
            if embed_dl["kind"] == "video":
                return _finish_video_post(
                    embed_dl["media_path"],
                    embed_dl["creator_handle"],
                    embed_dl["video_title"],
                    embed_dl["caption"],
                    0.0,
                )
            if embed_dl["kind"] in ("image", "carousel"):
                return _finish_non_video_post(embed_dl)

    raise ValueError(
        "Instagram blocked direct link access. Please download the Reel and upload the .mp4 file using the Upload File tab."
    )


def is_youtube_post_url(url: str) -> bool:
    """Return True for YouTube Community Post URLs (/post/<id> or /community?lb=<id>)."""
    raw = (url or "").strip()
    if not raw:
        return False
    normalized = raw if re.match(r"^https?://", raw, re.I) else f"https://{raw}"
    try:
        parsed = urlparse(normalized)
    except Exception:
        return False
    hostname = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    if hostname != "youtube.com":
        return False
    path_parts = [p for p in parsed.path.split("/") if p]
    if len(path_parts) >= 2 and path_parts[0].lower() == "post":
        return True
    if path_parts and path_parts[-1].lower() == "community":
        qs = parse_qs(parsed.query)
        if qs.get("lb") and qs["lb"][0].strip():
            return True
    return False


def canonicalize_youtube_post_url(url: str) -> Optional[str]:
    """Return canonical YouTube Community Post URL without tracking params (?si=...)."""
    raw = (url or "").strip()
    if not is_youtube_post_url(raw):
        return None
    normalized = raw if re.match(r"^https?://", raw, re.I) else f"https://{raw}"
    parsed = urlparse(normalized)
    path_parts = [p for p in parsed.path.split("/") if p]
    if len(path_parts) >= 2 and path_parts[0].lower() == "post":
        return f"https://www.youtube.com/post/{path_parts[1]}"
    qs = parse_qs(parsed.query)
    if path_parts and path_parts[-1].lower() == "community" and qs.get("lb"):
        lb = qs["lb"][0].strip()
        prefix = "/" + "/".join(path_parts)
        return f"https://www.youtube.com{prefix}?lb={lb}"
    return None


_YT_POST_ALLOWED_IMAGE_HOSTS = (
    "yt3.ggpht.com",
    "ggpht.com",
    "googleusercontent.com",
    "i.ytimg.com",
)
_INSTAGRAM_CAROUSEL_MAX_SLIDES = 12
_YT_POST_MAX_IMAGES = 12
_YT_POST_MAX_IMAGE_BYTES = 10 * 1024 * 1024


def _is_allowed_yt_post_image_url(img_url: str) -> bool:
    """SSRF-safe check: allow https:// only from Google/YouTube media CDN hosts."""
    clean = (img_url or "").strip()
    if not clean:
        return False
    try:
        parsed = urlparse(clean)
    except Exception:
        return False
    if (parsed.scheme or "").lower() != "https":
        return False
    if parsed.username or parsed.password:
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False
    try:
        ip_obj = ipaddress.ip_address(host.strip("[]"))
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            return False
    except ValueError:
        pass
    return any(host == d or host.endswith(f".{d}") for d in _YT_POST_ALLOWED_IMAGE_HOSTS)


def _detect_image_ext_from_magic(data: bytes) -> Optional[str]:
    """Validate image magic bytes and return safe file extension."""
    if not data or len(data) < 12:
        return None
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    return None


def _extract_yt_initial_data(page_html: str) -> Optional[Dict[str, Any]]:
    """Extract embedded ytInitialData JSON object from YouTube HTML."""
    if not page_html:
        return None
    for marker in ("var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "):
        idx = page_html.find(marker)
        if idx == -1:
            continue
        start = page_html.find("{", idx + len(marker))
        if start == -1:
            continue
        depth = 0
        in_str = False
        esc = False
        for pos in range(start, len(page_html)):
            ch = page_html[pos]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    try:
                        parsed = json.loads(page_html[start : pos + 1])
                        return parsed if isinstance(parsed, dict) else None
                    except Exception:
                        break
    return None


def _find_first_renderer(obj: Any, target_key: str) -> Optional[Dict[str, Any]]:
    """Recursively locate the first dict value for target_key inside ytInitialData."""
    if isinstance(obj, dict):
        if target_key in obj and isinstance(obj[target_key], dict):
            return obj[target_key]
        for v in obj.values():
            found = _find_first_renderer(v, target_key)
            if found is not None:
                return found
    elif isinstance(obj, list):
        for item in obj:
            found = _find_first_renderer(item, target_key)
            if found is not None:
                return found
    return None


def _runs_to_text(node: Any) -> str:
    if not isinstance(node, dict):
        return ""
    if isinstance(node.get("simpleText"), str):
        return node["simpleText"].strip()
    runs = node.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict)).strip()
    return ""


def _pick_largest_thumbnail_url(thumbs_container: Any) -> Optional[str]:
    if not isinstance(thumbs_container, dict):
        return None
    thumbs = thumbs_container.get("thumbnails")
    if not isinstance(thumbs, list) or not thumbs:
        return None
    best_url = None
    best_width = -1
    for t in thumbs:
        if not isinstance(t, dict):
            continue
        u = str(t.get("url") or "").strip()
        if u.startswith("//"):
            u = f"https:{u}"
        w = int(t.get("width") or 0)
        if u and _is_allowed_yt_post_image_url(u) and w >= best_width:
            best_width = w
            best_url = u
    return best_url


def _extract_yt_og_meta(page_html: str, prop_name: str) -> str:
    pat = re.compile(
        rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop_name)}["\'][^>]+content=["\']([^"\']*)["\']',
        re.IGNORECASE,
    )
    m = pat.search(page_html or "")
    if not m:
        pat_rev = re.compile(
            rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']{re.escape(prop_name)}["\']',
            re.IGNORECASE,
        )
        m = pat_rev.search(page_html or "")
    return html.unescape(m.group(1)).strip() if m else ""


def _download_yt_post_images(img_urls: List[str], target_dir: Path) -> List[Path]:
    """Download up to 4 SSRF-validated YouTube post images with magic-byte & 10 MB checks."""
    saved: List[Path] = []
    target_dir.mkdir(parents=True, exist_ok=True)
    headers = {
        "User-Agent": CHROME_USER_AGENT,
        "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
        "Referer": "https://www.youtube.com/",
    }
    seen = set()
    for raw_url in img_urls:
        if len(saved) >= _YT_POST_MAX_IMAGES:
            break
        u = (raw_url or "").strip()
        if u.startswith("//"):
            u = f"https:{u}"
        if not u or u in seen or not _is_allowed_yt_post_image_url(u):
            continue
        seen.add(u)
        try:
            resp = requests.get(u, headers=headers, timeout=10, stream=True)
            if resp.status_code != 200:
                continue
            buf = bytearray()
            too_big = False
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                buf.extend(chunk)
                if len(buf) > _YT_POST_MAX_IMAGE_BYTES:
                    too_big = True
                    break
            if too_big or not buf:
                continue
            data = bytes(buf)
            ext = _detect_image_ext_from_magic(data)
            if not ext:
                continue
            out_path = target_dir / f"yt_post_{len(saved) + 1}{ext}"
            out_path.write_bytes(data)
            saved.append(out_path)
        except Exception as exc:
            logger.warning("Failed downloading YouTube post image (%s)", type(exc).__name__)
            continue
    return saved


def fetch_youtube_post(url: str, temp_dir: Optional[Path] = None) -> Dict[str, Any]:
    """
    Lightweight extractor for YouTube Community Posts (text, image, multi-image, poll).
    Uses curl_cffi Chrome TLS impersonation (fallback requests) and ytInitialData -> OG fallback.
    """
    canon_url = canonicalize_youtube_post_url(url) or (url or "").strip()
    if not canon_url:
        raise ValueError("Unable to read this YouTube post. It may be private, members-only, or deleted.")

    headers = {
        "User-Agent": CHROME_USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+999",
    }

    page_html = ""
    try:
        from curl_cffi import requests as cffi_requests

        resp = cffi_requests.get(
            canon_url,
            headers=headers,
            impersonate="chrome",
            timeout=10,
            allow_redirects=True,
        )
        if resp.status_code == 200:
            page_html = resp.text or ""
    except Exception:
        page_html = ""

    if not page_html:
        try:
            resp = requests.get(canon_url, headers=headers, timeout=10, allow_redirects=True)
            if resp.status_code == 200:
                page_html = resp.text or ""
        except Exception:
            page_html = ""

    if not page_html:
        raise ValueError(
            "Unable to read this YouTube post. It may be private, members-only, or deleted."
        )

    author_name = ""
    author_handle = ""
    author_url = ""
    published_text = ""
    caption = ""
    like_count = ""
    poll_options: List[str] = []
    image_urls: List[str] = []
    attached_video_id = ""
    attached_video_title = ""

    initial_data = _extract_yt_initial_data(page_html)
    post_renderer = (
        _find_first_renderer(initial_data, "backstagePostRenderer")
        if initial_data
        else None
    )
    if post_renderer is None and initial_data:
        shared = _find_first_renderer(initial_data, "sharedPostRenderer")
        if shared:
            post_renderer = shared

    if isinstance(post_renderer, dict):
        author_name = _runs_to_text(post_renderer.get("authorText"))
        author_ep = post_renderer.get("authorEndpoint") or {}
        browse_ep = author_ep.get("browseEndpoint") or {}
        canonical_base = str(browse_ep.get("canonicalBaseUrl") or "").strip()
        if canonical_base:
            author_url = f"https://www.youtube.com{canonical_base}" if canonical_base.startswith("/") else canonical_base
            if canonical_base.startswith("/@"):
                author_handle = canonical_base.lstrip("/")
        published_text = _runs_to_text(post_renderer.get("publishedTimeText"))
        caption = _runs_to_text(post_renderer.get("contentText"))
        like_count = _runs_to_text(post_renderer.get("voteCount"))

        att = post_renderer.get("backstageAttachment") or {}
        if isinstance(att, dict):
            # Single image
            img_r = att.get("backstageImageRenderer")
            if isinstance(img_r, dict):
                best = _pick_largest_thumbnail_url(img_r.get("image"))
                if best:
                    image_urls.append(best)
            # Multi-image carousel
            multi_r = att.get("postMultiImageRenderer")
            if isinstance(multi_r, dict):
                for sub in (multi_r.get("images") or []):
                    sub_img = sub.get("backstageImageRenderer") if isinstance(sub, dict) else None
                    if isinstance(sub_img, dict):
                        best = _pick_largest_thumbnail_url(sub_img.get("image"))
                        if best:
                            image_urls.append(best)
            # Poll attachment
            poll_r = att.get("pollRenderer")
            if isinstance(poll_r, dict):
                for ch in (poll_r.get("choices") or []):
                    txt = _runs_to_text(ch.get("text")) if isinstance(ch, dict) else ""
                    if txt:
                        poll_options.append(txt)
            # Attached video fallback metadata
            vid_r = att.get("videoRenderer")
            if isinstance(vid_r, dict):
                attached_video_id = str(vid_r.get("videoId") or "").strip()
                attached_video_title = _runs_to_text(vid_r.get("title"))

    # OG fallback if ytInitialData missed caption or images
    if not caption:
        og_desc = _extract_yt_og_meta(page_html, "og:description")
        if og_desc:
            caption = og_desc
    if not author_name:
        og_title = _extract_yt_og_meta(page_html, "og:title")
        if og_title:
            cleaned_title = re.sub(r"\s*-\s*YouTube\s*$", "", og_title, flags=re.IGNORECASE).strip()
            author_name = cleaned_title
    if not image_urls:
        for meta_key in ("og:image", "twitter:image"):
            og_img = _extract_yt_og_meta(page_html, meta_key)
            if og_img and _is_allowed_yt_post_image_url(og_img):
                image_urls.append(og_img)
                break

    if not caption and not image_urls and not poll_options and not attached_video_id:
        raise ValueError(
            "Unable to read this YouTube post. It may be private, members-only, or deleted."
        )

    download_dir = temp_dir or Path(tempfile.mkdtemp(prefix="verity_ytpost_"))
    image_paths = _download_yt_post_images(image_urls, download_dir)

    return {
        "canonical_url": canon_url,
        "author_name": author_name or "YouTube Creator",
        "author_handle": author_handle or author_name or "YouTube Creator",
        "author_url": author_url,
        "published_text": published_text,
        "caption": caption,
        "like_count": like_count,
        "poll_options": poll_options,
        "image_urls": image_urls[:_YT_POST_MAX_IMAGES],
        "image_paths": image_paths,
        "attached_video_id": attached_video_id,
        "attached_video_title": attached_video_title,
        "media_type": "image" if image_paths else "text",
        "content_type": "image_post" if image_paths else "post",
        "is_video": False,
    }


def run_youtube_post_engine(
    url: str,
    job_dir: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Any]:
    """Fetch a YouTube Community Post and format it for Verity's multimodal Vision pipeline."""
    if progress_cb:
        progress_cb(22, "Fetching YouTube community post metadata...")
    post_dir = job_dir / "yt_post"
    post = fetch_youtube_post(url, temp_dir=post_dir)
    if progress_cb:
        progress_cb(
            58,
            f"Scanning {len(post['image_paths'])} post image(s) & caption..."
            if post["image_paths"]
            else "Scanning YouTube post text & context...",
        )

    creator_label = post["author_name"] or post["author_handle"] or "YouTube Creator"
    caption_text = (post["caption"] or "").strip()
    poll_lines = [f"- Poll option: {opt}" for opt in post["poll_options"]]
    meta_bits = []
    if post["published_text"]:
        meta_bits.append(f"Published: {post['published_text']}")
    if post["like_count"]:
        meta_bits.append(f"Likes: {post['like_count']}")
    if post["attached_video_title"]:
        meta_bits.append(f"Attached video: {post['attached_video_title']} ({post['attached_video_id']})")

    context_lines = [
        "[YouTube Community Post submitted for multimodal Vision & claim audit.",
        "Carefully inspect ALL embedded image text, overlaid numbers/labels, signs of edited/mismatched overlay text, and any internal math/age/timeline contradictions alongside the caption.",
        "Cross-check factual claims against live web evidence and report discrepancies clearly.]",
    ]
    if meta_bits:
        context_lines.append(" | ".join(meta_bits))
    if caption_text:
        context_lines.append(f"Post Caption: {caption_text}")
    if poll_lines:
        context_lines.extend(poll_lines)

    short_title = (
        caption_text[:90].strip()
        if caption_text
        else (post["attached_video_title"] or f"Community post by {creator_label}")
    )
    is_image_post = bool(post["image_paths"])
    return {
        "platform_label": "YouTube Post",
        "creator_handle": creator_label,
        "video_title": short_title,
        "caption": "\n".join([caption_text, *poll_lines]).strip(),
        "duration": 0,
        "is_non_video": True,
        "duration_label_override": "Image Post" if is_image_post else "Text Post",
        "frame_paths": post["image_paths"],
        "transcript_segments": [
            {
                "timestamp": "00:00",
                "text": "\n".join(context_lines),
            }
        ],
        "content_type": post["content_type"],
        "media_type": post["media_type"],
        "is_video": False,
    }


def _extract_youtube_video_id(url: str) -> Optional[str]:
    """Extract the 11-character YouTube video ID from watch, shorts, live, embed, or youtu.be URLs."""
    parsed = urlparse(url)
    hostname = (parsed.hostname or "").lower().removeprefix("www.")
    if hostname == "youtu.be":
        vid = parsed.path.lstrip("/").split("/")[0]
        return vid or None

    query_params = parse_qs(parsed.query)
    if "v" in query_params and query_params["v"]:
        return query_params["v"][0]

    path_parts = [p for p in parsed.path.split("/") if p]
    for prefix in ("shorts", "live", "embed", "v"):
        if prefix in path_parts:
            idx = path_parts.index(prefix)
            if idx + 1 < len(path_parts):
                return path_parts[idx + 1]
    return None


def _fetch_youtube_transcript_fallback(video_id: str) -> Tuple[List[Dict[str, Any]], float]:
    """Fetch timestamped YouTube captions via youtube-transcript-api (multi-language fallback)."""
    preferred_langs = ["en", "en-IN", "en-US", "en-GB", "en-orig", "hi"]
    if hasattr(YouTubeTranscriptApi, "get_transcript"):
        entries = YouTubeTranscriptApi.get_transcript(video_id, languages=preferred_langs)
    else:
        api = YouTubeTranscriptApi()
        try:
            entries = api.fetch(video_id, languages=preferred_langs)
        except Exception:
            transcript_list = api.list(video_id)
            chosen = None
            try:
                chosen = transcript_list.find_transcript(preferred_langs)
            except Exception:
                for tr in transcript_list:
                    chosen = tr
                    break
            if chosen is None:
                raise ValueError("No YouTube transcript tracks found.")
            if getattr(chosen, "is_translatable", False) and not str(getattr(chosen, "language_code", "")).startswith("en"):
                try:
                    chosen = chosen.translate("en")
                except Exception:
                    pass
            entries = chosen.fetch()

    segments: List[Dict[str, Any]] = []
    max_end_sec = 0.0
    for entry in entries:
        if isinstance(entry, dict):
            start = float(entry.get("start") or 0.0)
            dur = float(entry.get("duration") or 0.0)
            text = str(entry.get("text") or "")
        else:
            start = float(getattr(entry, "start", 0.0) or 0.0)
            dur = float(getattr(entry, "duration", 0.0) or 0.0)
            text = str(getattr(entry, "text", "") or "")

        clean_text = re.sub(r"\s+", " ", text).strip()
        if clean_text:
            segments.append(
                {
                    "timestamp": _format_mm_ss(start),
                    "text": clean_text,
                    "isPromo": False,
                }
            )
        max_end_sec = max(max_end_sec, start + dur)

    if not segments:
        raise ValueError("Transcript returned empty captions.")
    return segments, max_end_sec


def _parse_vtt_captions(vtt_text: str) -> Tuple[List[Dict[str, Any]], float]:
    """Parse WebVTT subtitle text into timestamped segments."""
    segments: List[Dict[str, Any]] = []
    max_end_sec = 0.0
    blocks = re.split(r"\r?\n\r?\n", vtt_text or "")
    ts_re = re.compile(
        r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})"
    )

    def _to_sec(h: Optional[str], m: str, s: str, ms: str) -> float:
        return int(h or 0) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0

    last_line = ""
    for blk in blocks:
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if not lines:
            continue
        ts_idx = next((i for i, ln in enumerate(lines) if "-->" in ln), None)
        if ts_idx is None:
            continue
        m = ts_re.search(lines[ts_idx])
        if not m:
            continue
        start_sec = _to_sec(m.group(1), m.group(2), m.group(3), m.group(4))
        end_sec = _to_sec(m.group(5), m.group(6), m.group(7), m.group(8))
        max_end_sec = max(max_end_sec, end_sec)
        raw_body = " ".join(lines[ts_idx + 1 :])
        clean_text = re.sub(r"<[^>]+>", "", html.unescape(raw_body))
        clean_text = re.sub(r"\s+", " ", clean_text).strip()
        if not clean_text or clean_text == last_line:
            continue
        last_line = clean_text
        segments.append(
            {
                "timestamp": _format_mm_ss(start_sec),
                "text": clean_text,
                "isPromo": False,
            }
        )
    return segments, max_end_sec


def _parse_srv1_captions(xml_text: str) -> Tuple[List[Dict[str, Any]], float]:
    """Parse YouTube srv1 XML captions into timestamped segments."""
    segments: List[Dict[str, Any]] = []
    max_end_sec = 0.0
    root = ET.fromstring(xml_text)
    for node in root.findall(".//text"):
        raw_text = "".join(node.itertext())
        clean_text = re.sub(r"\s+", " ", html.unescape(raw_text)).strip()
        if not clean_text:
            continue
        start_sec = float(node.attrib.get("start") or 0)
        dur_sec = float(node.attrib.get("dur") or 0)
        max_end_sec = max(max_end_sec, start_sec + dur_sec)
        segments.append(
            {
                "timestamp": _format_mm_ss(start_sec),
                "text": clean_text,
                "isPromo": False,
            }
        )
    return segments, max_end_sec


def _is_valid_youtube_captions(segments: Optional[List[Dict[str, Any]]]) -> bool:
    """Validate that captions have >= 80 chars of real text and aren't just [Music]/[Applause] tags."""
    if not segments:
        return False
    raw_text = " ".join(str(s.get("text") or "") for s in segments if isinstance(s, dict))
    non_tag_text = re.sub(r"\[[^\]]{1,40}\]|\([^\)]{1,40}\)", " ", raw_text)
    clean_non_tag = re.sub(r"\s+", " ", non_tag_text).strip()
    return len(clean_non_tag) >= 80


def _extract_captions_from_ytdlp_info(info: Dict[str, Any]) -> Tuple[Optional[List[Dict[str, Any]]], float]:
    """Extract YouTube subtitles/automatic_captions (en/en-orig/en-IN/hi in json3/srv1/vtt) via 5s fetch."""
    for source_key in ("subtitles", "automatic_captions"):
        tracks = info.get(source_key) or {}
        if not isinstance(tracks, dict):
            continue
        for lang in ("en", "en-orig", "en-IN", "en-US", "en-GB", "hi"):
            fmt_list = tracks.get(lang)
            if not isinstance(fmt_list, list):
                continue
            for ext_pref in ("json3", "srv1", "vtt"):
                entry = next(
                    (
                        item
                        for item in fmt_list
                        if isinstance(item, dict) and item.get("ext") == ext_pref and item.get("url")
                    ),
                    None,
                )
                if not entry:
                    continue
                try:
                    resp = _ig_http_get(entry["url"], timeout=5)
                    if getattr(resp, "status_code", 0) >= 400:
                        continue
                    segments: List[Dict[str, Any]] = []
                    max_end_sec = 0.0
                    if ext_pref == "json3":
                        payload = resp.json()
                        for ev in payload.get("events") or []:
                            segs = ev.get("segs")
                            if not isinstance(segs, list):
                                continue
                            text = "".join(str(s.get("utf8") or "") for s in segs if isinstance(s, dict))
                            clean_text = re.sub(r"\s+", " ", text).strip()
                            if not clean_text:
                                continue
                            start_sec = float(ev.get("tStartMs") or 0) / 1000.0
                            dur_sec = float(ev.get("dDurationMs") or 0) / 1000.0
                            max_end_sec = max(max_end_sec, start_sec + dur_sec)
                            segments.append(
                                {
                                    "timestamp": _format_mm_ss(start_sec),
                                    "text": clean_text,
                                    "isPromo": False,
                                }
                            )
                    elif ext_pref == "srv1":
                        segments, max_end_sec = _parse_srv1_captions(resp.text)
                    else:
                        segments, max_end_sec = _parse_vtt_captions(resp.text)

                    if _is_valid_youtube_captions(segments):
                        return segments, max_end_sec
                except Exception:
                    continue
    return None, 0.0


def _download_thumbnail(thumbnail_url: Optional[str], video_id: Optional[str], job_dir: Path) -> List[Path]:
    """Download video thumbnail as a fallback visual frame for Gemini."""
    candidates: List[str] = []
    if thumbnail_url:
        candidates.append(thumbnail_url)
    if video_id:
        candidates.append(f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg")

    thumb_path = job_dir / "thumbnail.jpg"
    for cand in candidates:
        try:
            resp = requests.get(cand, timeout=5)
            resp.raise_for_status()
            if resp.content:
                thumb_path.write_bytes(resp.content)
                return [thumb_path]
        except Exception:
            continue
    return []


def _extract_storyboard_frames(
    info: Dict[str, Any],
    job_dir: Path,
    ffmpeg_bin: Optional[str] = None,
) -> List[Path]:
    """
    Download 1-2 YouTube storyboard sprite sheets from info['formats'] and slice 4 evenly spaced
    512px-wide JPEGs (via Pillow if available, or ffmpeg crop fallback) without downloading any MP4.
    """
    formats = info.get("formats") or []
    sb_formats = [
        f
        for f in formats
        if isinstance(f, dict)
        and (
            str(f.get("format_note") or "").lower() == "storyboard"
            or str(f.get("vcodec") or "").lower() == "images"
        )
        and (f.get("fragments") or f.get("url"))
    ]
    if not sb_formats:
        return []

    sb_formats.sort(
        key=lambda f: (int(f.get("width") or 0) * int(f.get("height") or 0), len(f.get("fragments") or [])),
        reverse=True,
    )
    sb = sb_formats[0]
    rows = max(1, int(sb.get("rows") or 5))
    cols = max(1, int(sb.get("columns") or 5))
    cell_w = int(sb.get("width") or 0)
    cell_h = int(sb.get("height") or 0)

    fragments = sb.get("fragments") or []
    sheet_urls: List[str] = []
    if fragments:
        base_url = str(sb.get("fragment_base_url") or "")
        idxs = [0] if len(fragments) == 1 else [0, len(fragments) // 2]
        for idx in idxs:
            frag = fragments[idx]
            f_url = str(frag.get("url") or "") if isinstance(frag, dict) else ""
            if not f_url and isinstance(frag, dict) and frag.get("path") and base_url:
                f_url = base_url.rstrip("/") + "/" + str(frag["path"]).lstrip("/")
            if f_url and f_url not in sheet_urls:
                sheet_urls.append(f_url)
    elif sb.get("url"):
        sheet_urls.append(str(sb["url"]))

    if not sheet_urls:
        return []

    downloaded_sheets: List[Path] = []
    for idx, s_url in enumerate(sheet_urls[:2], start=1):
        sheet_path = job_dir / f"storyboard_{idx}.jpg"
        try:
            resp = _ig_http_get(s_url, timeout=5)
            if getattr(resp, "status_code", 0) == 200 and resp.content and len(resp.content) > 500:
                sheet_path.write_bytes(resp.content)
                downloaded_sheets.append(sheet_path)
        except Exception:
            continue

    if not downloaded_sheets:
        return []

    sliced_frames: List[Path] = []
    try:
        from PIL import Image  # type: ignore

        cells: List[Any] = []
        for s_path in downloaded_sheets:
            with Image.open(s_path) as img:
                img_rgb = img.convert("RGB")
                sw, sh = img_rgb.size
                cw = cell_w if (cell_w > 0 and cell_w <= sw) else max(1, sw // cols)
                ch = cell_h if (cell_h > 0 and cell_h <= sh) else max(1, sh // rows)
                n_cols = max(1, sw // cw)
                n_rows = max(1, sh // ch)
                for r in range(n_rows):
                    for c in range(n_cols):
                        box = (c * cw, r * ch, min(sw, (c + 1) * cw), min(sh, (r + 1) * ch))
                        crop = img_rgb.crop(box)
                        if crop.getbbox() is not None:
                            cells.append(crop)

        if cells:
            target_count = min(4, len(cells))
            step = (len(cells) - 1) / float(max(1, target_count - 1))
            picks = [cells[int(round(i * step))] for i in range(target_count)] if target_count > 1 else [cells[0]]
            for idx, frame_img in enumerate(picks, start=1):
                w, h = frame_img.size
                if w > 0 and w != 512:
                    new_h = max(2, int(round(h * (512.0 / w))))
                    frame_img = frame_img.resize((512, new_h), Image.Resampling.LANCZOS)
                out_path = job_dir / f"sb_frame_{idx:02d}.jpg"
                frame_img.save(out_path, format="JPEG", quality=80)
                sliced_frames.append(out_path)
            return sliced_frames
    except ImportError:
        pass
    except Exception as exc:
        logger.debug("Pillow storyboard slice fallback: %s", exc)

    ff_bin = ffmpeg_bin or _find_binary("ffmpeg")
    first_sheet = downloaded_sheets[0]
    if cell_w > 0 and cell_h > 0:
        sample_cells = [(0, 0), (max(0, cols // 2), 0), (0, max(0, rows // 2)), (max(0, cols - 1), max(0, rows // 2))]
        for idx, (cx_i, cy_i) in enumerate(sample_cells, start=1):
            out_path = job_dir / f"sb_frame_{idx:02d}.jpg"
            cmd = [
                ff_bin,
                "-y",
                "-threads",
                "2",
                "-protocol_whitelist",
                "file",
                "-i",
                str(first_sheet),
                "-vf",
                f"crop={cell_w}:{cell_h}:{cx_i * cell_w}:{cy_i * cell_h},scale=512:-2",
                "-q:v",
                "5",
                str(out_path),
            ]
            rc, _, _ = _run_subprocess_safe(cmd, step_name=f"ffmpeg storyboard crop {idx}")
            if rc == 0 and out_path.exists() and os.path.getsize(out_path) > 200:
                sliced_frames.append(out_path)
    return sliced_frames or downloaded_sheets[:2]


def _is_generic_youtube_creator(raw: Optional[str]) -> bool:
    cleaned = (raw or "").strip().lower().lstrip("@")
    return cleaned in {"", "youtube creator", "unknown", "unknown creator", "n/a", "none"}


def _extract_handle_from_youtube_author_url(author_url: str) -> str:
    if not author_url:
        return ""
    m = re.search(r"/@([^/?#]+)", author_url)
    if m:
        return f"@{m.group(1).strip()}"
    return ""


def fetch_youtube_oembed_metadata(video_id: str, timeout: float = 5.0) -> Dict[str, str]:
    """Fetch official YouTube oEmbed metadata (zero API key, zero rate-limit blocks)."""
    if not video_id:
        return {}
    try:
        resp = requests.get(
            "https://www.youtube.com/oembed",
            params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"},
            headers={"User-Agent": REDDIT_USER_AGENT},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return {}
        data = resp.json() if resp.content else {}
        if not isinstance(data, dict):
            return {}
        author_name = str(data.get("author_name") or "").strip()
        author_url = str(data.get("author_url") or "").strip()
        title = str(data.get("title") or "").strip()
        thumbnail_url = str(data.get("thumbnail_url") or "").strip()
        return {
            "author_name": author_name,
            "author_url": author_url,
            "author_handle": _extract_handle_from_youtube_author_url(author_url),
            "title": title,
            "thumbnail_url": thumbnail_url,
        }
    except Exception as exc:
        logger.debug("YouTube oEmbed lookup failed for %s: %s", video_id, exc)
        return {}


def _fetch_youtube_player_response_metadata(video_id: str, timeout: float = 7.0) -> Dict[str, Any]:
    """Extract ytInitialPlayerResponse.videoDetails JSON from YouTube watch HTML."""
    if not video_id:
        return {}
    try:
        resp = requests.get(
            f"https://www.youtube.com/watch?v={video_id}",
            headers={
                "User-Agent": REDDIT_USER_AGENT,
                "Accept-Language": "en-US,en;q=0.9",
            },
            timeout=timeout,
        )
        if resp.status_code != 200 or not resp.text:
            return {}
        marker = re.search(r"ytInitialPlayerResponse\s*=\s*\{", resp.text)
        if not marker:
            return {}
        brace_idx = resp.text.find("{", marker.start())
        if brace_idx == -1:
            return {}
        player_obj, _ = json.JSONDecoder().raw_decode(resp.text, brace_idx)
        if not isinstance(player_obj, dict):
            return {}
        vd = player_obj.get("videoDetails") or {}
        if not isinstance(vd, dict):
            return {}
        thumbs = (vd.get("thumbnail") or {}).get("thumbnails") or []
        thumb_url = ""
        if isinstance(thumbs, list) and thumbs:
            last_thumb = thumbs[-1]
            if isinstance(last_thumb, dict):
                thumb_url = str(last_thumb.get("url") or "").strip()
        length_sec = 0.0
        try:
            length_sec = float(vd.get("lengthSeconds") or 0)
        except (TypeError, ValueError):
            length_sec = 0.0
        caption_tracks = (
            (player_obj.get("captions") or {})
            .get("playerCaptionsTracklistRenderer", {})
            .get("captionTracks")
            or []
        )
        return {
            "author": str(vd.get("author") or "").strip(),
            "title": str(vd.get("title") or "").strip(),
            "short_description": str(vd.get("shortDescription") or "").strip(),
            "length_seconds": length_sec,
            "thumbnail_url": thumb_url,
            "caption_tracks": caption_tracks if isinstance(caption_tracks, list) else [],
        }
    except Exception as exc:
        logger.debug("YouTube ytInitialPlayerResponse parse failed for %s: %s", video_id, exc)
        return {}


def _is_ytdlp_bot_or_timeout_error(exc: Optional[Exception]) -> bool:
    """Detect datacenter bot-blocks, rate limits, or network timeouts to skip redundant yt-dlp retries."""
    if exc is None:
        return False
    if isinstance(exc, TimeoutError):
        return True
    msg = str(exc).lower()
    markers = (
        "sign in to confirm",
        "not a bot",
        "bot",
        "429",
        "too many requests",
        "timed out",
        "timeout",
        "requested format is not available",
        "http error 403",
        "forbidden",
    )
    return any(m in msg for m in markers)


def run_youtube_engine(
    url: str,
    job_dir: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Any]:
    """
    Analyze a YouTube video or Short with parallel fast-path racing:
    - Race lightweight HTTP (oEmbed + player_response + transcript) alongside yt-dlp (5s, 0 retries)
    - Fast-exit as soon as valid captions + frames exist (~6-12s total) without waiting on blocked yt-dlp
    - Skip redundant audio/video yt-dlp retries when datacenter bot-check / timeout is detected
    """
    progress_lock = threading.Lock()
    highest_pct = 0

    def _report(pct: int, label: str) -> None:
        nonlocal highest_pct
        if not progress_cb:
            return
        with progress_lock:
            clamped = max(0, min(100, int(pct)))
            if clamped < highest_pct:
                return
            highest_pct = clamped
            progress_cb(clamped, label)

    video_id = _extract_youtube_video_id(url)
    is_short = "/shorts/" in url.lower()
    platform_label = "YouTube Short" if is_short else "YouTube"

    base_ydl_opts = _build_ydl_opts(
        for_download=False,
        socket_timeout=5,
        retries=0,
        noplaylist=True,
        ignore_no_formats_error=True,
    )

    _report(20, "Fetching YouTube metadata...")
    info: Dict[str, Any] = {}
    metadata_error: Optional[Exception] = None
    oembed_meta: Dict[str, str] = {}
    player_meta: Dict[str, Any] = {}
    prefetched_transcript: Tuple[Optional[List[Dict[str, Any]]], float] = (None, 0.0)

    def _run_ytdlp_meta() -> Dict[str, Any]:
        with yt_dlp.YoutubeDL(base_ydl_opts) as ydl:
            return ydl.extract_info(url, download=False) or {}

    yt_pool = ThreadPoolExecutor(max_workers=4)
    try:
        fut_ydl = yt_pool.submit(_run_ytdlp_meta)
        fut_oembed = yt_pool.submit(fetch_youtube_oembed_metadata, video_id) if video_id else None
        fut_player = yt_pool.submit(_fetch_youtube_player_response_metadata, video_id) if video_id else None
        fut_transcript = yt_pool.submit(_fetch_youtube_transcript_fallback, video_id) if video_id else None

        # Single shared 6.0s wall-clock deadline across all 4 metadata/transcript workers
        # (replaces sequential 3s + 4s + 4s + 5.5s = 16.5s waits on 10-15m videos).
        meta_deadline = time.monotonic() + 6.0
        pending = {f for f in (fut_oembed, fut_player, fut_transcript, fut_ydl) if f is not None}
        while pending:
            remaining = meta_deadline - time.monotonic()
            if remaining <= 0:
                break
            done, pending = wait(pending, timeout=remaining, return_when=FIRST_COMPLETED)
            if not done:
                break
            if fut_oembed in done:
                try:
                    oembed_meta = fut_oembed.result() or {}
                except Exception:
                    oembed_meta = {}
            if fut_player in done:
                try:
                    player_meta = fut_player.result() or {}
                except Exception:
                    player_meta = {}
            if fut_transcript in done:
                try:
                    prefetched_transcript = fut_transcript.result()
                except Exception:
                    prefetched_transcript = (None, 0.0)
            if fut_ydl in done:
                try:
                    info = fut_ydl.result() or {}
                except Exception as exc:
                    metadata_error = exc

            # Early-exit if fast HTTP already gave us metadata + valid captions
            # (or captionTracks inside ytInitialPlayerResponse) so we don't stall on yt-dlp.
            has_http_meta = bool(oembed_meta or player_meta)
            has_http_caps = _is_valid_youtube_captions(prefetched_transcript[0]) or bool(
                player_meta.get("caption_tracks")
            )
            if has_http_meta and has_http_caps and fut_ydl in pending:
                # Give yt-dlp at most 0.4s grace if it's nearly done (for storyboards), then move on.
                if fut_ydl.done():
                    try:
                        info = fut_ydl.result() or {}
                    except Exception as exc:
                        metadata_error = exc
                    break
                if time.monotonic() > (meta_deadline - 3.5):
                    metadata_error = TimeoutError("Fast HTTP metadata & captions ready; skipped slow yt-dlp")
                    break

        if not info and fut_ydl in pending and metadata_error is None:
            metadata_error = TimeoutError("yt-dlp metadata exceeded 6.0s shared deadline")
    finally:
        # Critical: never block on a stuck yt-dlp thread (with-block calls shutdown(wait=True)!)
        yt_pool.shutdown(wait=False, cancel_futures=True)

    ytdlp_blocked = _is_ytdlp_bot_or_timeout_error(metadata_error)
    duration = float(info.get("duration") or player_meta.get("length_seconds") or 0)
    raw_handle = (
        info.get("uploader_id")
        or info.get("channel")
        or info.get("uploader")
        or oembed_meta.get("author_handle")
        or oembed_meta.get("author_name")
        or player_meta.get("author")
        or ""
    )
    raw_handle = str(raw_handle).strip()
    video_title = (
        info.get("title")
        or oembed_meta.get("title")
        or player_meta.get("title")
        or ""
    ).strip()
    description = (
        info.get("description")
        or player_meta.get("short_description")
        or ""
    )[:3500]
    thumbnail_url = (
        info.get("thumbnail")
        or oembed_meta.get("thumbnail_url")
        or player_meta.get("thumbnail_url")
    )

    if _is_generic_youtube_creator(raw_handle):
        creator_handle = "YouTube Creator"
    else:
        creator_handle = str(raw_handle).strip()
        if creator_handle and not creator_handle.startswith("@") and " " not in creator_handle:
            creator_handle = f"@{creator_handle}"

    if not video_title:
        video_title = f"YouTube Video ({video_id})" if video_id else "YouTube Video"

    # Zero-MP4 Fast Path: Instant Captions (>80 chars) + Storyboard Frames
    _report(32, "Fetching captions & storyboard frames...")
    caption_segments: Optional[List[Dict[str, Any]]] = None
    caption_end_sec = 0.0
    if info:
        try:
            caption_segments, caption_end_sec = _extract_captions_from_ytdlp_info(info)
        except Exception:
            caption_segments = None
    if caption_segments is None and prefetched_transcript[0]:
        caption_segments, caption_end_sec = prefetched_transcript

    if caption_segments is None and player_meta.get("caption_tracks"):
        for track in player_meta["caption_tracks"]:
            base_url = track.get("baseUrl") if isinstance(track, dict) else None
            if not base_url:
                continue
            try:
                resp = _ig_http_get(base_url, timeout=5)
                if getattr(resp, "status_code", 0) < 400 and resp.text:
                    segs, end_s = _parse_srv1_captions(resp.text)
                    if _is_valid_youtube_captions(segs):
                        caption_segments, caption_end_sec = segs, end_s
                        break
            except Exception:
                continue

    has_clean_captions = _is_valid_youtube_captions(caption_segments)

    # Extract storyboard frames (>= 2) or thumbnail before deciding whether any video download is needed
    _report(45, "Extracting storyboard keyframes...")
    storyboard_frames = _extract_storyboard_frames(info, job_dir) if info else []
    visual_frames = storyboard_frames if len(storyboard_frames) >= 2 else (
        storyboard_frames or _download_thumbnail(thumbnail_url, video_id, job_dir)
    )

    if has_clean_captions and visual_frames:
        _report(65, "Processing transcript...")
        _report(78, "Preparing multimodal audit...")
        return {
            "platform_label": platform_label,
            "creator_handle": creator_handle,
            "video_title": video_title[:160],
            "caption": description,
            "duration": duration or caption_end_sec or 0.0,
            "frame_paths": visual_frames,
            "transcript_segments": caption_segments,
        }

    # Fast-exit when Render's datacenter IP is already bot-blocked/timed out by YouTube:
    # skips 40-70s of doomed audio-only and video yt-dlp retries, auditing metadata + thumbnail immediately.
    if ytdlp_blocked:
        logger.warning("YouTube yt-dlp metadata bot-blocked/timed out — skipping redundant download retries")
        if visual_frames or description or video_title:
            _report(65, "Analyzing available video metadata & captions...")
            _report(78, "Preparing multimodal audit...")
            fallback_segs = caption_segments or (
                [{"timestamp": "00:00", "text": description[:1800], "isPromo": False}]
                if description.strip()
                else [{"timestamp": "00:00", "text": video_title, "isPromo": False}]
            )
            return {
                "platform_label": platform_label,
                "creator_handle": creator_handle,
                "video_title": video_title[:160],
                "caption": description,
                "duration": duration or caption_end_sec or 0.0,
                "frame_paths": visual_frames,
                "transcript_segments": fallback_segs,
            }

    # Audio-Only Fallback (bestaudio) when captions are missing/invalid but visual frames already exist
    if (
        not has_clean_captions
        and visual_frames
        and duration <= MAX_YOUTUBE_AUDIO_DURATION_SECONDS
    ):
        audio_ydl_opts = _build_ydl_opts(
            job_dir,
            for_download=True,
            format="bestaudio[ext=m4a]/bestaudio/worstaudio",
            socket_timeout=5,
            retries=0,
            fragment_retries=0,
            noplaylist=True,
        )
        # Do not force mp4 container on audio-only stream
        audio_ydl_opts.pop("merge_output_format", None)
        try:
            _report(32, "Downloading audio stream...")
            with yt_dlp.YoutubeDL(audio_ydl_opts) as ydl:
                dl_info = ydl.extract_info(url, download=True) or info
                duration = float(dl_info.get("duration") or duration or 0)
                if not description:
                    description = (dl_info.get("description") or "")[:3500]

            audio_source = _pick_downloaded_media_file(job_dir)
            if audio_source is not None:
                _report(65, "Transcribing audio...")
                ffmpeg_bin = _find_binary("ffmpeg")
                mp3_path = _extract_audio_track(ffmpeg_bin, audio_source, job_dir / "audio.mp3", duration)
                transcript_segments = transcribe_audio_groq(mp3_path)
                _report(78, "Preparing multimodal audit...")
                return {
                    "platform_label": platform_label,
                    "creator_handle": creator_handle,
                    "video_title": video_title[:160],
                    "caption": description,
                    "duration": duration or 0.0,
                    "frame_paths": visual_frames,
                    "transcript_segments": transcript_segments,
                }
        except Exception as exc:
            logger.warning("YouTube audio-only fallback failed, trying video fallback: %s", exc)
            for leftover in job_dir.glob("source.*"):
                leftover.unlink(missing_ok=True)
            if _is_ytdlp_bot_or_timeout_error(exc):
                ytdlp_blocked = True

    # Low-Res Video Fallback ONLY when both storyboards and thumbnail failed (or audio-only failed without bot-block)
    yt_format = (
        "worstvideo[height>=240][ext=mp4]+worstaudio[ext=m4a]"
        "/best[height<=360][ext=mp4]/best[height<=360]"
    )
    yt_extra_opts: Dict[str, Any] = {
        "format": yt_format,
        "socket_timeout": 5,
        "retries": 0,
        "fragment_retries": 0,
        "noplaylist": True,
    }
    range_fn = getattr(getattr(yt_dlp, "utils", None), "download_range_func", None)
    if callable(range_fn):
        yt_extra_opts["download_ranges"] = range_fn(None, [(0, 90)])

    dl_opts = _build_ydl_opts(job_dir, for_download=True, **yt_extra_opts)

    if not ytdlp_blocked and duration <= MAX_YOUTUBE_AUDIO_DURATION_SECONDS:
        try:
            _report(32, "Downloading capped media stream...")
            with yt_dlp.YoutubeDL(dl_opts) as ydl:
                dl_info = ydl.extract_info(url, download=True) or info
                duration = float(dl_info.get("duration") or duration or 0)
                if not description:
                    description = (dl_info.get("description") or "")[:3500]
                if not thumbnail_url:
                    thumbnail_url = dl_info.get("thumbnail")

            media_path = _pick_downloaded_media_file(job_dir)
            if media_path is not None:
                if has_clean_captions:
                    _report(45, "Extracting keyframes...")
                    _, frame_paths, probed_duration = extract_media_assets(
                        media_path,
                        job_dir,
                        extract_audio=False,
                    )
                    if not frame_paths:
                        frame_paths = _download_thumbnail(thumbnail_url, video_id, job_dir)
                    _report(65, "Processing transcript...")
                    _report(78, "Preparing multimodal audit...")
                    return {
                        "platform_label": platform_label,
                        "creator_handle": creator_handle,
                        "video_title": video_title[:160],
                        "caption": description,
                        "duration": probed_duration or duration or caption_end_sec or 1.0,
                        "frame_paths": frame_paths,
                        "transcript_segments": caption_segments,
                    }

                _report(45, "Extracting keyframes & audio...")
                (
                    transcript_segments,
                    frame_paths,
                    probed_duration,
                    had_audio,
                ) = extract_frames_and_transcribe(
                    media_path,
                    job_dir,
                    fallback_silent_text="(Audio silent or unavailable; auditing captions/metadata.)",
                    require_groq_size_limit=True,
                    progress_cb=progress_cb,
                )
                if not frame_paths:
                    frame_paths = visual_frames or _download_thumbnail(thumbnail_url, video_id, job_dir)

                if had_audio or description:
                    _report(78, "Preparing multimodal audit...")
                    return {
                        "platform_label": platform_label,
                        "creator_handle": creator_handle,
                        "video_title": video_title[:160],
                        "caption": description,
                        "duration": probed_duration or duration or 1.0,
                        "frame_paths": frame_paths,
                        "transcript_segments": transcript_segments,
                    }
        except Exception as exc:
            logger.warning("YouTube download/audio extraction failed: %s", exc)

    if has_clean_captions:
        _report(45, "Fetching fallback visual thumbnail...")
        frame_paths = visual_frames or _download_thumbnail(thumbnail_url, video_id, job_dir)
        _report(65, "Processing transcript...")
        _report(78, "Preparing multimodal audit...")
        return {
            "platform_label": platform_label,
            "creator_handle": creator_handle,
            "video_title": video_title[:160],
            "caption": description,
            "duration": duration or caption_end_sec or 1.0,
            "frame_paths": frame_paths,
            "transcript_segments": caption_segments,
        }

    if visual_frames and (description.strip() or not _is_generic_youtube_creator(creator_handle)):
        _report(65, "Processing metadata & visual frames...")
        _report(78, "Preparing multimodal audit...")
        return {
            "platform_label": platform_label,
            "creator_handle": creator_handle,
            "video_title": video_title[:160],
            "caption": description,
            "duration": duration or 1.0,
            "frame_paths": visual_frames,
            "transcript_segments": caption_segments
            or [
                {
                    "timestamp": "00:00",
                    "text": "(Captions/audio unavailable for this video; auditing title, description, and visual frames.)",
                    "isPromo": False,
                }
            ],
        }

    raise ValueError(
        "Unable to download this YouTube video or fetch its captions. The video may be private, members-only, or have captions disabled. You can upload the video file directly using the Upload File tab."
    )


REDDIT_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

REDDIT_HEADERS = {
    "User-Agent": "macos:verity-auditor:v1.0.0 (by /u/verity_dev)",
    "Accept": "application/json, application/atom+xml, text/html;q=0.9",
}


def _detect_image_mime(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    return "image/jpeg"


def _download_image_file(
    image_url: str,
    dest_path: Path,
    headers: Optional[Dict[str, str]] = None,
) -> Optional[Path]:
    clean_url = html.unescape(image_url).replace("&amp;", "&").strip()
    if not clean_url:
        return None
    try:
        lower_url = clean_url.lower()
        if "redd.it" in lower_url or "reddit.com" in lower_url or "redditmedia.com" in lower_url:
            resp = _reddit_http_get(
                clean_url,
                allow_redirects=True,
                timeout=15,
                extra_headers={"Referer": "https://www.reddit.com/"},
            )
        else:
            resp = requests.get(
                clean_url,
                headers=headers or {"User-Agent": REDDIT_USER_AGENT},
                timeout=15,
            )
        if getattr(resp, "status_code", 0) >= 400:
            return None
        if resp.content and len(resp.content) > 100:
            dest_path.write_bytes(resp.content)
            return dest_path
    except Exception:
        return None
    return None


def _html_to_plain_text(raw_html: str) -> str:
    """Convert Reddit RSS HTML fragments into clean readable text."""
    if not raw_html:
        return ""
    unescaped = html.unescape(raw_html)
    # Remove Reddit RSS footer ("submitted by /u/... [link] [comments]")
    unescaped = re.sub(
        r"<!--\s*SC_OFF\s*-->", "", unescaped, flags=re.IGNORECASE
    )
    unescaped = re.sub(
        r"<!--\s*SC_ON\s*-->", "", unescaped, flags=re.IGNORECASE
    )
    unescaped = re.sub(
        r"<br\s*/?>\s*submitted by\s*<a[^>]*>.*?</a>.*$",
        "",
        unescaped,
        flags=re.IGNORECASE | re.DOTALL,
    )
    text = re.sub(r"</?(p|div|li|blockquote|h[1-6])[^>]*>", "\n", unescaped, flags=re.I)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines()]
    cleaned = "\n".join(ln for ln in lines if ln)
    cleaned = re.sub(r"\s*\[link\]\s*\[comments\]\s*$", "", cleaned, flags=re.I)
    return cleaned.strip()


def _parse_reddit_rss(
    rss_xml: str, canonical_www_url: str
) -> Optional[Tuple[str, Dict[str, Any], List[Dict[str, Any]]]]:
    """Parse Reddit Atom XML (.rss) feed into post_data and comments_listing."""
    root = ET.fromstring(rss_xml)
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    entries = root.findall("atom:entry", ns) or root.findall("entry")
    if not entries:
        return None

    subreddit = ""
    cat_el = root.find("atom:category", ns) or root.find("category")
    if cat_el is not None:
        subreddit = (cat_el.attrib.get("term") or "").strip()

    def _child_text(parent: ET.Element, tag: str) -> str:
        el = parent.find(f"atom:{tag}", ns)
        if el is None:
            el = parent.find(tag)
        return (el.text or "").strip() if el is not None else ""

    def _entry_author(entry: ET.Element) -> str:
        author_el = entry.find("atom:author", ns) or entry.find("author")
        if author_el is None:
            return "reddit_user"
        name = _child_text(author_el, "name")
        return re.sub(r"^/?u/", "", name).strip() or "reddit_user"

    post_entry = entries[0]
    title = html.unescape(_child_text(post_entry, "title")) or "Reddit Post"
    author = _entry_author(post_entry)
    raw_content = _child_text(post_entry, "content")

    # Detect embedded images or v.redd.it / external links in RSS content
    decoded_html = html.unescape(raw_content)
    img_matches = re.findall(r'<img[^>]+src=["\']([^"\']+)["\']', decoded_html, flags=re.I)
    link_matches = re.findall(r'<a[^>]+href=["\']([^"\']+)["\']', decoded_html, flags=re.I)

    media_url = ""
    for candidate in img_matches + link_matches:
        lower = candidate.lower().split("?")[0]
        if (
            "i.redd.it/" in lower
            or "i.imgur.com/" in lower
            or "preview.redd.it/" in lower
            or lower.endswith((".jpg", ".jpeg", ".png", ".webp"))
        ):
            media_url = candidate.replace("&amp;", "&")
            break
        if "v.redd.it/" in lower:
            media_url = candidate.replace("&amp;", "&")
            break

    selftext = _html_to_plain_text(raw_content)
    is_video = "v.redd.it/" in media_url.lower()
    post_hint = "image" if (media_url and not is_video) else ""

    post_data: Dict[str, Any] = {
        "title": title,
        "author": author,
        "subreddit": subreddit,
        "selftext": selftext,
        "url_overridden_by_dest": media_url,
        "post_hint": post_hint,
        "is_video": is_video,
        "is_gallery": False,
    }

    comments_listing: List[Dict[str, Any]] = []
    for c_entry in entries[1:16]:
        c_author = _entry_author(c_entry)
        c_body = _html_to_plain_text(_child_text(c_entry, "content"))
        if not c_body or c_body in ("[deleted]", "[removed]"):
            continue
        comments_listing.append(
            {
                "kind": "t1",
                "data": {
                    "author": c_author,
                    "body": c_body,
                    "is_submitter": c_author == author and author != "[deleted]",
                },
            }
        )

    return canonical_www_url, post_data, comments_listing


def _reddit_http_get(
    url: str,
    *,
    allow_redirects: bool = True,
    timeout: int = 12,
    extra_headers: Optional[Dict[str, str]] = None,
):
    """Fetch Reddit URLs using curl_cffi Chrome TLS impersonation, falling back to requests."""
    browser_headers = {
        "Accept-Language": "en-US,en;q=0.9",
        **(extra_headers or {}),
    }
    try:
        from curl_cffi import requests as cffi_requests

        return cffi_requests.get(
            url,
            impersonate="chrome",
            headers=browser_headers,
            allow_redirects=allow_redirects,
            timeout=timeout,
        )
    except ImportError:
        return requests.get(
            url,
            headers={**REDDIT_HEADERS, **browser_headers},
            allow_redirects=allow_redirects,
            timeout=timeout,
        )


def _extract_reddit_post_id(raw_url: str) -> str:
    """Extract Reddit base36 post_id from /comments/<post_id> URLs, ignoring query params."""
    match = re.search(r"/comments/([a-z0-9]+)", raw_url or "", re.IGNORECASE)
    return match.group(1) if match else ""


def _extract_reddit_subreddit(raw_url: str) -> str:
    """Extract subreddit name from /r/<subreddit>/ in a URL if present."""
    match = re.search(r"/r/([A-Za-z0-9_]+)", raw_url or "", re.IGNORECASE)
    return match.group(1) if match else ""


def _is_reddit_challenge_html(text: str) -> bool:
    """Detect Reddit's ?solution= or network security bot challenge pages."""
    if not text:
        return False
    lower = text.lower()
    if "<shreddit-post" in lower or "redditmedia.com" in lower:
        return False
    return any(
        marker in lower
        for marker in (
            "?solution=",
            "blocked by network security",
            "whoa there, pardner",
            "prove you are human",
        )
    )


def _resolve_reddit_share_url_via_tavily(url: str) -> str:
    """Fallback resolver for /s/ or redd.it links when Reddit returns a ?solution= challenge."""
    api_key = _get_optional_key("TAVILY_API_KEY")
    if not api_key or not url:
        return ""
    try:
        resp = requests.post(
            "https://api.tavily.com/search",
            json={
                "api_key": api_key,
                "query": url,
                "max_results": 3,
            },
            timeout=8,
        )
        if resp.status_code != 200:
            return ""
        data = resp.json() or {}
        for item in data.get("results") or []:
            if not isinstance(item, dict):
                continue
            cand_url = str(item.get("url") or "").strip()
            if _extract_reddit_post_id(cand_url):
                return cand_url
    except Exception as exc:
        try:
            from monitor import log_api_key_failure

            log_api_key_failure(
                provider="Tavily",
                key_env_name="TAVILY_API_KEY",
                stage_location="pipeline.py:_resolve_reddit_share_link",
                reason=f"{type(exc).__name__}",
            )
        except Exception:
            pass
        logger.warning("Tavily Reddit share-link resolver failed: %s", type(exc).__name__)
    return ""


def _extract_html_attr(tag_attrs: str, attr_name: str) -> str:
    match = re.search(
        rf'\b{re.escape(attr_name)}\s*=\s*(?:"([^"]*)"|\'([^\']*)\')',
        tag_attrs,
        re.IGNORECASE,
    )
    if not match:
        return ""
    raw_val = match.group(1) if match.group(1) is not None else (match.group(2) or "")
    return html.unescape(raw_val).strip()


def _collect_reddit_image_urls(page_html: str, extra_urls: Optional[List[str]] = None) -> List[str]:
    """Collect and deduplicate i.redd.it / preview.redd.it image URLs, filtering icons/avatars."""
    # Unescape HTML entities (such as &quot; and &amp;) BEFORE extracting URLs so JSON-in-HTML
    # boundaries don't leak trailing `","translation_state` suffixes into extracted image URLs.
    normalized_html = html.unescape(page_html or "").replace("\\/", "/")
    raw_img_urls = re.findall(
        r'https://(?:i|preview)\.redd\.it/[^\s"\'<>\\,]+',
        normalized_html,
        re.IGNORECASE,
    )
    seen_imgs: set[str] = set()
    image_urls: List[str] = []

    def _add_img_candidate(candidate: str) -> None:
        raw_unescaped = html.unescape(candidate).replace("&amp;", "&").strip()
        cleaned = re.split(r'[\s"\'<>\\]', raw_unescaped, maxsplit=1)[0].rstrip(".,;:")
        lower = cleaned.lower()
        if not cleaned or cleaned in seen_imgs:
            return
        if any(
            skip in lower
            for skip in (
                "award_images",
                "snoo",
                "avatar",
                "emoji",
                "communityicon",
                "styles.redditmedia.com",
                "width=16",
                "width=32",
                "width=48",
                "width=64",
            )
        ):
            return
        seen_imgs.add(cleaned)
        image_urls.append(cleaned)

    for cand in extra_urls or []:
        if cand and any(host in cand.lower() for host in ("i.redd.it/", "preview.redd.it/", "i.imgur.com/")):
            _add_img_candidate(cand)
    for img_u in raw_img_urls:
        _add_img_candidate(img_u)
    return image_urls


def _parse_reddit_embed_html(
    page_html: str,
    canonical_www_url: str,
    fallback_subreddit: str = "",
) -> Optional[Tuple[str, Dict[str, Any], List[Dict[str, Any]]]]:
    """Parse www.redditmedia.com embed HTML (or <shreddit-post> HTML) when .json is blocked."""
    if not page_html or _is_reddit_challenge_html(page_html):
        return None

    shreddit_match = re.search(r"<shreddit-post\b([^>]*)>", page_html, re.IGNORECASE | re.DOTALL)
    attrs = shreddit_match.group(1) if shreddit_match else ""

    title = _extract_html_attr(attrs, "post-title")
    if not title:
        for pat in (
            r'<a[^>]*class=["\'][^"\']*\btitle\b[^"\']*["\'][^>]*>(.*?)</a>',
            r'<h[12][^>]*>(.*?)</h[12]>',
            r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
            r"<title[^>]*>(.*?)</title>",
        ):
            m = re.search(pat, page_html, re.IGNORECASE | re.DOTALL)
            if m:
                cand = _html_to_plain_text(m.group(1))
                cand = re.sub(r"\s*:\s*r/[^:]+$", "", cand).strip()
                if cand and cand.lower() not in ("reddit", "reddit.com"):
                    title = cand
                    break

    author = re.sub(r"^/?u/", "", _extract_html_attr(attrs, "author")).strip()
    if not author:
        for pat in (
            r'<a[^>]*class=["\'][^"\']*\bauthor\b[^"\']*["\'][^>]*>(.*?)</a>',
            r'href=["\']https?://(?:www\.)?reddit\.com/user/([A-Za-z0-9_-]+)',
            r"\bu/([A-Za-z0-9_-]+)",
        ):
            m = re.search(pat, page_html, re.IGNORECASE)
            if m:
                cand_a = _html_to_plain_text(m.group(1)).strip()
                if cand_a:
                    author = re.sub(r"^/?u/", "", cand_a)
                    break
    author = author or "reddit_user"

    subreddit = re.sub(r"^/?r/", "", _extract_html_attr(attrs, "subreddit-prefixed-name")).strip()
    if not subreddit:
        sub_m = re.search(r"\br/([A-Za-z0-9_]+)", page_html)
        subreddit = (sub_m.group(1) if sub_m else "") or fallback_subreddit

    content_href = _extract_html_attr(attrs, "content-href").replace("&amp;", "&")
    post_type = _extract_html_attr(attrs, "post-type").lower()

    selftext = ""
    for pat in (
        r'<div[^>]*slot=["\']text-body["\'][^>]*>(.*?)</div>',
        r'<div[^>]*class=["\'][^"\']*\busertext-body\b[^"\']*["\'][^>]*>(.*?)</div>',
        r'<div[^>]*class=["\'][^"\']*\bmd\b[^"\']*["\'][^>]*>(.*?)</div>',
    ):
        body_match = re.search(pat, page_html, re.IGNORECASE | re.DOTALL)
        if body_match:
            selftext = _html_to_plain_text(body_match.group(1))
            if selftext:
                break

    comments_listing: List[Dict[str, Any]] = []
    comment_blocks = re.finditer(
        r'<shreddit-comment\b([^>]*)>(.*?)</shreddit-comment>',
        page_html,
        re.IGNORECASE | re.DOTALL,
    )
    for c_match in comment_blocks:
        c_attrs = c_match.group(1)
        c_inner = c_match.group(2)
        c_author = re.sub(r"^/?u/", "", _extract_html_attr(c_attrs, "author")).strip() or "commenter"
        slot_match = re.search(
            r'<div[^>]*slot=["\']comment["\'][^>]*>(.*?)</div>',
            c_inner,
            re.IGNORECASE | re.DOTALL,
        )
        raw_comment_html = slot_match.group(1) if slot_match else "\n".join(
            re.findall(r"<p\b[^>]*>.*?</p>", c_inner, re.IGNORECASE | re.DOTALL)
        )
        c_body = _html_to_plain_text(raw_comment_html)
        if not c_body or c_body in ("[deleted]", "[removed]"):
            continue
        comments_listing.append(
            {
                "kind": "t1",
                "data": {
                    "author": c_author,
                    "body": c_body[:600],
                    "is_submitter": c_author == author and author != "[deleted]",
                },
            }
        )
        if len(comments_listing) >= 15:
            break

    image_urls = _collect_reddit_image_urls(page_html, extra_urls=[content_href] if content_href else None)

    unescaped_html = html.unescape(page_html or "")
    has_shreddit_player = "<shreddit-player" in unescaped_html.lower()
    hls_matches = re.findall(
        r'https://v\.redd\.it/[A-Za-z0-9]+/HLSPlaylist\.m3u8[^\s"\'<>\\]*',
        unescaped_html,
    )
    vredd_matches = re.findall(
        r'https://v\.redd\.it/[A-Za-z0-9]+',
        unescaped_html,
    )
    mp4_matches = re.findall(
        r'https://v\.redd\.it/[A-Za-z0-9]+/(?:DASH_\d+|CMAF_\d+)\.mp4[^\s"\'<>\\]*',
        unescaped_html,
    )
    hls_url = hls_matches[0] if hls_matches else ""
    v_redd_it_url = vredd_matches[0] if vredd_matches else ""
    fallback_mp4_url = mp4_matches[0] if mp4_matches else ""

    is_video = (
        "v.redd.it/" in content_href.lower()
        or post_type == "video"
        or has_shreddit_player
        or bool(hls_url)
        or bool(v_redd_it_url)
    )
    if not title and not selftext and not image_urls and not comments_listing and not is_video:
        return None

    title = title or "Reddit Post"
    is_gallery = (post_type == "gallery" or len(image_urls) > 1) and not is_video and bool(image_urls)

    post_data: Dict[str, Any] = {
        "title": title,
        "author": author,
        "subreddit": subreddit,
        "selftext": selftext,
        "url_overridden_by_dest": (v_redd_it_url or content_href or (image_urls[0] if image_urls else "")),
        "post_hint": "hosted:video" if is_video else ("image" if (image_urls and not is_gallery) else ""),
        "is_video": is_video,
        "is_gallery": is_gallery,
    }
    if is_video and (hls_url or fallback_mp4_url):
        post_data["media"] = {
            "reddit_video": {
                "hls_url": hls_url,
                "fallback_url": fallback_mp4_url,
            }
        }
    if is_gallery:
        media_metadata: Dict[str, Any] = {}
        gallery_items: List[Dict[str, str]] = []
        for idx, img_u in enumerate(image_urls[:8], start=1):
            mid = f"embed_{idx}"
            media_metadata[mid] = {"s": {"u": img_u}}
            gallery_items.append({"media_id": mid})
        post_data["media_metadata"] = media_metadata
        post_data["gallery_data"] = {"items": gallery_items}

    return canonical_www_url, post_data, comments_listing


def _fetch_reddit_via_tavily_extract(
    canonical_url: str,
    fallback_subreddit: str = "",
) -> Optional[Tuple[str, Dict[str, Any], List[Dict[str, Any]]]]:
    """Tier 4 fallback: use Tavily Extract API to retrieve post markdown and images."""
    api_key = _get_optional_key("TAVILY_API_KEY")
    if not api_key or not canonical_url:
        return None
    try:
        resp = requests.post(
            "https://api.tavily.com/extract",
            json={
                "api_key": api_key,
                "urls": [canonical_url],
                "include_images": True,
            },
            timeout=12,
        )
        if resp.status_code != 200:
            return None
        data = resp.json() or {}
        results = data.get("results") or []
        if not results or not isinstance(results[0], dict):
            return None

        entry = results[0]
        raw_content = str(entry.get("raw_content") or "").strip()
        raw_images = [str(u).strip() for u in (entry.get("images") or []) if u]
        image_urls = _collect_reddit_image_urls(raw_content, extra_urls=raw_images)

        if not raw_content and not image_urls:
            return None

        lines = [ln.strip() for ln in raw_content.splitlines() if ln.strip()]
        title = ""
        for ln in lines[:6]:
            cleaned_ln = re.sub(r"^#+\s*", "", ln).strip()
            if cleaned_ln and not cleaned_ln.startswith(("http://", "https://", "![")):
                title = cleaned_ln[:180]
                break
        title = title or "Reddit Post"

        author_m = re.search(r"\bu/([A-Za-z0-9_-]+)", raw_content)
        author = author_m.group(1) if author_m else "reddit_user"
        sub_m = re.search(r"\br/([A-Za-z0-9_]+)", raw_content)
        subreddit = (sub_m.group(1) if sub_m else "") or fallback_subreddit

        is_gallery = len(image_urls) > 1
        post_data: Dict[str, Any] = {
            "title": title,
            "author": author,
            "subreddit": subreddit,
            "selftext": raw_content[:2500],
            "url_overridden_by_dest": image_urls[0] if image_urls else "",
            "post_hint": "image" if (image_urls and not is_gallery) else "",
            "is_video": False,
            "is_gallery": is_gallery,
        }
        if is_gallery:
            media_metadata: Dict[str, Any] = {}
            gallery_items: List[Dict[str, str]] = []
            for idx, img_u in enumerate(image_urls[:8], start=1):
                mid = f"tavily_{idx}"
                media_metadata[mid] = {"s": {"u": img_u}}
                gallery_items.append({"media_id": mid})
            post_data["media_metadata"] = media_metadata
            post_data["gallery_data"] = {"items": gallery_items}

        return canonical_url, post_data, []
    except Exception as exc:
        logger.warning("Tavily Extract Reddit fallback failed: %s", exc)
        return None


def _fetch_reddit_post_data(
    url: str,
) -> Tuple[str, Dict[str, Any], List[Dict[str, Any]]]:
    """
    Resolve /s/ and redd.it share links (with Tavily Search fallback if ?solution= blocks redirect)
    and fetch Reddit post + images across 4 zero-challenge tiers:
      Tier 1: old.reddit.com/comments/{post_id}.json
      Tier 2: www.reddit.com/comments/{post_id}.json
      Tier 3: www.redditmedia.com embed HTML (bypasses ?solution= bot challenge)
      Tier 4: Tavily Extract API (urls=[canonical_url], include_images=True)
    """
    post_id = _extract_reddit_post_id(url)
    subreddit_hint = _extract_reddit_subreddit(url)
    parsed_in = urlparse(url)
    path_lower = parsed_in.path.lower()
    hostname = (parsed_in.hostname or "").lower().removeprefix("www.")
    resolved_url = url

    if not post_id and ("/s/" in path_lower or hostname == "redd.it"):
        try:
            res = _reddit_http_get(url, allow_redirects=True, timeout=12)
            final_url = getattr(res, "url", "") or ""
            body_text = getattr(res, "text", "") or ""
            post_id = _extract_reddit_post_id(final_url) or _extract_reddit_post_id(body_text)
            if post_id:
                resolved_url = final_url if _extract_reddit_post_id(final_url) else url
                subreddit_hint = subreddit_hint or _extract_reddit_subreddit(final_url)
        except Exception:
            pass

        if not post_id:
            tavily_resolved = _resolve_reddit_share_url_via_tavily(url)
            if tavily_resolved:
                resolved_url = tavily_resolved
                post_id = _extract_reddit_post_id(tavily_resolved)
                subreddit_hint = subreddit_hint or _extract_reddit_subreddit(tavily_resolved)

    if post_id:
        canonical_www_url = (
            f"https://www.reddit.com/r/{subreddit_hint}/comments/{post_id}/"
            if subreddit_hint
            else f"https://www.reddit.com/comments/{post_id}/"
        )
        json_candidates = [
            f"https://old.reddit.com/comments/{post_id}.json?limit=15&raw_json=1",
            f"https://www.reddit.com/comments/{post_id}.json?limit=15&raw_json=1",
        ]
        embed_candidates: List[str] = []
        if subreddit_hint:
            embed_candidates.append(
                f"https://www.redditmedia.com/r/{subreddit_hint}/comments/{post_id}/?ref_source=embed&ref=share&embed=true"
            )
        embed_candidates.append(
            f"https://www.redditmedia.com/comments/{post_id}/?ref_source=embed&ref=share&embed=true"
        )
        rss_candidates = [
            f"https://www.reddit.com/comments/{post_id}/.rss",
            f"https://old.reddit.com/comments/{post_id}/.rss",
        ]
    else:
        clean_path = parsed_in.path.rstrip("/")
        if clean_path.endswith(".json"):
            clean_path = clean_path[:-5]
        elif clean_path.endswith(".rss"):
            clean_path = clean_path[:-4]
        canonical_www_url = f"https://www.reddit.com{clean_path}/"
        json_candidates = [
            f"https://old.reddit.com{clean_path}.json?limit=15&raw_json=1",
            f"https://www.reddit.com{clean_path}.json?limit=15&raw_json=1",
        ]
        embed_candidates = [
            f"https://www.redditmedia.com{clean_path}/?ref_source=embed&ref=share&embed=true"
        ]
        rss_candidates = [
            f"https://www.reddit.com{clean_path}/.rss",
            f"https://old.reddit.com{clean_path}/.rss",
        ]

    # Race Tier 1 (old.reddit.com .json) + Tier 3 (www.redditmedia.com embed) concurrently
    # so blocked .json requests don't add sequential latency before embed parsing.
    def _try_json_url(json_url: str) -> Optional[Tuple[str, Dict[str, Any], List[Dict[str, Any]]]]:
        try:
            resp = _reddit_http_get(json_url, allow_redirects=True, timeout=8)
            if getattr(resp, "status_code", 0) == 200:
                payload = resp.json()
                if isinstance(payload, list) and payload:
                    post_listing = payload[0].get("data", {}).get("children", [])
                    if post_listing:
                        post_data = post_listing[0].get("data", {})
                        comments_listing = (
                            payload[1].get("data", {}).get("children", [])
                            if len(payload) > 1
                            else []
                        )
                        return canonical_www_url, post_data, comments_listing
        except Exception:
            return None
        return None

    def _try_embed_candidates() -> Optional[Tuple[str, Dict[str, Any], List[Dict[str, Any]]]]:
        for embed_url in embed_candidates:
            try:
                resp = _reddit_http_get(embed_url, allow_redirects=True, timeout=8)
                if getattr(resp, "status_code", 0) == 200 and getattr(resp, "text", ""):
                    parsed_embed = _parse_reddit_embed_html(
                        resp.text, canonical_www_url, fallback_subreddit=subreddit_hint
                    )
                    if parsed_embed is not None:
                        return parsed_embed
            except Exception:
                continue
        return None

    with ThreadPoolExecutor(max_workers=2) as r_pool:
        tier1_future = r_pool.submit(_try_json_url, json_candidates[0]) if json_candidates else None
        tier3_future = r_pool.submit(_try_embed_candidates) if embed_candidates else None
        if tier1_future is not None:
            tier1_res = tier1_future.result()
            if tier1_res is not None:
                return tier1_res
        if tier3_future is not None:
            tier3_res = tier3_future.result()
            if tier3_res is not None:
                return tier3_res

    # Tier 2 fallback: remaining .json candidates
    for json_url in json_candidates[1:]:
        tier2_res = _try_json_url(json_url)
        if tier2_res is not None:
            return tier2_res

    # Tier 4: Tavily Extract API fallback
    tavily_extracted = _fetch_reddit_via_tavily_extract(
        canonical_www_url, fallback_subreddit=subreddit_hint
    )
    if tavily_extracted is not None:
        return tavily_extracted

    # Safety net: Public .rss Atom feed fallback
    for rss_url in rss_candidates:
        try:
            resp = _reddit_http_get(rss_url, allow_redirects=True, timeout=12)
            if getattr(resp, "status_code", 0) == 200 and getattr(resp, "text", ""):
                parsed_rss = _parse_reddit_rss(resp.text, canonical_www_url)
                if parsed_rss is not None:
                    return parsed_rss
        except Exception:
            continue

    raise ValueError(
        "Unable to fetch this Reddit post (it may be private, deleted, or temporarily rate-limited). Try copying the full /comments/ URL from your browser."
    )


_REDDIT_ALLOWED_HOSTS = (
    "reddit.com",
    "redd.it",
    "redditmedia.com",
)


def _is_allowed_reddit_url(raw_url: str) -> bool:
    """SSRF-safe check: allow https:// only on Reddit page/media domains."""
    clean = (raw_url or "").strip()
    if not clean:
        return False
    try:
        parsed = urlparse(clean)
    except Exception:
        return False
    if (parsed.scheme or "").lower() != "https" or parsed.username or parsed.password:
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False
    try:
        ip_obj = ipaddress.ip_address(host.strip("[]"))
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            return False
    except ValueError:
        pass
    return any(host == d or host.endswith(f".{d}") for d in _REDDIT_ALLOWED_HOSTS)


def _resolve_reddit_redirect_ssrf_safe(raw_url: str, max_hops: int = 5) -> str:
    """Resolve Reddit /s/ share links step-by-step, verifying every hop against SSRF allowlist."""
    current = (raw_url or "").strip()
    if not current.startswith(("http://", "https://")):
        current = f"https://{current}"
    if current.startswith("http://"):
        current = "https://" + current[len("http://"):]
    if not _is_allowed_reddit_url(current):
        return current

    for _ in range(max_hops):
        try:
            resp = requests.get(
                current,
                headers={"User-Agent": CHROME_USER_AGENT},
                allow_redirects=False,
                timeout=6,
            )
            if resp.status_code not in (301, 302, 303, 307, 308):
                break
            loc = (resp.headers.get("Location") or "").strip()
            if not loc:
                break
            if loc.startswith("/"):
                parsed_cur = urlparse(current)
                loc = f"https://{parsed_cur.netloc}{loc}"
            if not _is_allowed_reddit_url(loc):
                break
            current = loc
            if "/comments/" in current:
                break
        except Exception:
            break
    return current


def _extract_reddit_video_urls_from_dict(post_dict: Dict[str, Any]) -> Dict[str, str]:
    """Inspect all Reddit video locations on a post dict (media, secure_media, preview, dest)."""
    if not isinstance(post_dict, dict):
        return {"hls_url": "", "fallback_url": "", "v_redd_it": ""}
    hls_url = ""
    fallback_url = ""
    v_redd_it = ""

    for container_key in ("secure_media", "media"):
        cont = post_dict.get(container_key)
        if isinstance(cont, dict):
            rv = cont.get("reddit_video")
            if isinstance(rv, dict):
                hls_url = hls_url or str(rv.get("hls_url") or "").strip()
                fallback_url = fallback_url or str(rv.get("fallback_url") or "").strip()

    preview = post_dict.get("preview")
    if isinstance(preview, dict):
        rvp = preview.get("reddit_video_preview")
        if isinstance(rvp, dict):
            hls_url = hls_url or str(rvp.get("hls_url") or "").strip()
            fallback_url = fallback_url or str(rvp.get("fallback_url") or "").strip()

    for key in ("url_overridden_by_dest", "url"):
        val = str(post_dict.get(key) or "").strip()
        if "v.redd.it" in val.lower():
            v_redd_it = v_redd_it or val
        elif val.lower().endswith(".m3u8"):
            hls_url = hls_url or val
        elif val.lower().endswith(".mp4"):
            fallback_url = fallback_url or val

    return {
        "hls_url": html.unescape(hls_url) if _is_allowed_reddit_url(html.unescape(hls_url)) else "",
        "fallback_url": html.unescape(fallback_url) if _is_allowed_reddit_url(html.unescape(fallback_url)) else "",
        "v_redd_it": v_redd_it if _is_allowed_reddit_url(v_redd_it) else "",
    }


def resolve_reddit_video_stream(raw_url: str) -> Dict[str, Any]:
    """
    Resolve a Reddit post/share/v.redd.it URL into direct signed stream metadata
    using the SSRF-checked redditmedia embed endpoint (zero auth cookies required).
    """
    resolved = _resolve_reddit_redirect_ssrf_safe(raw_url)
    post_id = _extract_reddit_post_id(resolved)
    subreddit = _extract_reddit_subreddit(resolved)

    out: Dict[str, Any] = {
        "canonical_url": resolved,
        "post_id": post_id,
        "subreddit": subreddit,
        "is_video": False,
        "hls_url": "",
        "fallback_url": "",
        "v_redd_it_url": "",
        "title": "",
    }

    parsed = urlparse(resolved)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    if host == "v.redd.it":
        out["is_video"] = True
        out["v_redd_it_url"] = resolved
        return out

    if not post_id:
        return out

    embed_url = (
        f"https://www.redditmedia.com/r/{subreddit}/comments/{post_id}/?ref_source=embed&ref=share&embed=true"
        if subreddit
        else f"https://www.redditmedia.com/comments/{post_id}/?ref_source=embed&ref=share&embed=true"
    )
    if not _is_allowed_reddit_url(embed_url):
        return out

    page_html = ""
    try:
        from curl_cffi import requests as cffi_requests

        r = cffi_requests.get(embed_url, impersonate="chrome", timeout=10, allow_redirects=True)
        if r.status_code == 200:
            page_html = r.text or ""
    except Exception:
        page_html = ""

    if not page_html:
        try:
            r = requests.get(embed_url, headers={"User-Agent": CHROME_USER_AGENT}, timeout=10)
            if r.status_code == 200:
                page_html = r.text or ""
        except Exception:
            page_html = ""

    if not page_html:
        return out

    unesc = html.unescape(page_html)
    hls_matches = re.findall(r'https://v\.redd\.it/[A-Za-z0-9]+/HLSPlaylist\.m3u8[^\s"\'<>\\]*', unesc)
    vredd_matches = re.findall(r'https://v\.redd\.it/[A-Za-z0-9]+', unesc)
    mp4_matches = re.findall(r'https://v\.redd\.it/[A-Za-z0-9]+/(?:DASH_\d+|CMAF_\d+)\.mp4[^\s"\'<>\\]*', unesc)
    has_player = "<shreddit-player" in unesc.lower()

    if hls_matches and _is_allowed_reddit_url(hls_matches[0]):
        out["hls_url"] = hls_matches[0]
    if mp4_matches and _is_allowed_reddit_url(mp4_matches[0]):
        out["fallback_url"] = mp4_matches[0]
    if vredd_matches and _is_allowed_reddit_url(vredd_matches[0]):
        out["v_redd_it_url"] = vredd_matches[0]
    if has_player or out["hls_url"] or out["v_redd_it_url"]:
        out["is_video"] = True

    title_m = re.search(r'post-title=["\']([^"\']+)["\']', unesc, re.IGNORECASE)
    if title_m:
        out["title"] = html.unescape(title_m.group(1)).strip()

    return out


def run_reddit_engine(
    url: str,
    job_dir: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Any]:
    """
    Analyze a Reddit post across all 4 formats:
    - Case A: Reddit Video (is_video or v.redd.it) -> yt-dlp 360p + fast FFmpeg keyframes + Groq Whisper
    - Case B: Multi-Image Gallery (is_gallery) -> download up to 8 slide images
    - Case C: Single Image (i.redd.it / post_hint=image / image ext) -> download image_01.jpg
    - Case D: Text-Only / Discussion Post -> title, selftext, external URL, top 6 + OP comments
    """
    progress_lock = threading.Lock()
    highest_pct = 0

    def _report(pct: int, label: str) -> None:
        nonlocal highest_pct
        if not progress_cb:
            return
        with progress_lock:
            clamped = max(0, min(100, int(pct)))
            if clamped < highest_pct:
                return
            highest_pct = clamped
            progress_cb(clamped, label)

    _report(15, "Fetching video stream & metadata...")
    parsed_input = urlparse(url)
    hostname = (parsed_input.hostname or "").lower().removeprefix("www.")

    # Direct v.redd.it video link shortcut
    if hostname == "v.redd.it":
        ydl_opts = _build_ydl_opts(job_dir, for_download=True)
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(url, download=True) or {}
        except Exception as exc:
            raise ValueError(
                "Unable to download this Reddit video. Please download the clip and upload it using the Upload File tab."
            ) from exc

        media_path = _pick_downloaded_media_file(job_dir)
        if media_path is None:
            raise ValueError("Unable to download this Reddit video stream.")

        _report(40, "Extracting keyframes & audio...")
        transcript_segments, frame_paths, probed_duration, _ = extract_frames_and_transcribe(
            media_path,
            job_dir,
            fallback_silent_text="(Silent Reddit video without audio track.)",
            progress_cb=progress_cb,
        )
        duration = probed_duration or float(info.get("duration") or 1.0)
        _report(65, "Processing transcript...")

        return {
            "platform_label": "Reddit Video",
            "creator_handle": f"u/{info.get('uploader') or 'reddit_user'}",
            "video_title": (info.get("title") or "Reddit Video")[:160],
            "caption": (info.get("description") or "")[:3500],
            "duration": duration,
            "duration_label_override": None,
            "is_non_video": False,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    canonical_url, post_data, comments_listing = _fetch_reddit_post_data(url)
    # Handle crossposts cleanly if parent holds media
    crossposts = post_data.get("crosspost_parent_list") or []
    media_source = (
        crossposts[0]
        if crossposts and not post_data.get("is_video") and not post_data.get("is_gallery")
        else post_data
    )

    title = (post_data.get("title") or "Reddit Post").strip()
    author = (post_data.get("author") or "reddit_user").strip()
    subreddit = (post_data.get("subreddit") or "").strip()
    creator_handle = f"u/{author}" + (f" • r/{subreddit}" if subreddit else "")
    selftext = (post_data.get("selftext") or media_source.get("selftext") or "").strip()
    dest_url = (
        media_source.get("url_overridden_by_dest") or media_source.get("url") or ""
    ).strip()

    # Extract top 6 comments (prioritizing OP comments)
    op_comments: List[Dict[str, str]] = []
    other_comments: List[Dict[str, str]] = []
    for child in comments_listing:
        if child.get("kind") != "t1":
            continue
        cdata = child.get("data") or {}
        body = (cdata.get("body") or "").strip()
        if not body or body in ("[deleted]", "[removed]"):
            continue
        c_author = (cdata.get("author") or "commenter").strip()
        is_op = bool(cdata.get("is_submitter")) or (c_author == author and author != "[deleted]")
        entry = {"author": c_author, "body": body[:600], "is_op": is_op}
        if is_op:
            op_comments.append(entry)
        else:
            other_comments.append(entry)

    top_comments = (op_comments + other_comments)[:6]
    comments_block = "\n".join(
        f"[{'OP ' if c['is_op'] else ''}u/{c['author']}]: {c['body']}"
        for c in top_comments
    )

    context_parts = [f"Subreddit: r/{subreddit}" if subreddit else "", f"Post Title: {title}"]
    if selftext:
        context_parts.append(f"Post Body:\n{selftext[:2500]}")
    if dest_url and dest_url != canonical_url:
        context_parts.append(f"External Link: {dest_url}")
    if comments_block:
        context_parts.append(f"Top / OP Comments:\n{comments_block}")
    combined_caption = "\n\n".join(part for part in context_parts if part)[:4500]

    # Case A: Reddit Video (check all video locations on post + crosspost parent)
    vid_info = _extract_reddit_video_urls_from_dict(media_source)
    if not vid_info["hls_url"] and not vid_info["fallback_url"]:
        parent_vid = _extract_reddit_video_urls_from_dict(post_data)
        for k, v in parent_vid.items():
            if not vid_info[k] and v:
                vid_info[k] = v

    post_hint = str(media_source.get("post_hint") or post_data.get("post_hint") or "").lower()
    is_video = (
        bool(media_source.get("is_video"))
        or bool(post_data.get("is_video"))
        or post_hint in ("hosted:video", "rich:video")
        or bool(vid_info["hls_url"])
        or bool(vid_info["fallback_url"])
        or bool(vid_info["v_redd_it"])
        or "v.redd.it" in dest_url.lower()
    )

    # Probe redditmedia embed before ever downgrading a post to TEXT POST
    if not is_video and not bool(media_source.get("is_gallery")):
        probed_vid = resolve_reddit_video_stream(canonical_url or url)
        if probed_vid.get("is_video"):
            is_video = True
            vid_info["hls_url"] = vid_info["hls_url"] or probed_vid.get("hls_url", "")
            vid_info["fallback_url"] = vid_info["fallback_url"] or probed_vid.get("fallback_url", "")
            vid_info["v_redd_it"] = vid_info["v_redd_it"] or probed_vid.get("v_redd_it_url", "")

    if is_video:
        ydl_opts = _build_ydl_opts(job_dir, for_download=True)
        candidates = [
            c
            for c in (
                vid_info["hls_url"],
                canonical_url,
                vid_info["v_redd_it"],
                vid_info["fallback_url"],
            )
            if c and _is_allowed_reddit_url(c)
        ]
        info: Dict[str, Any] = {}
        last_exc: Optional[Exception] = None
        for video_target in candidates:
            try:
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    info = ydl.extract_info(video_target, download=True) or {}
                if _pick_downloaded_media_file(job_dir) is not None:
                    break
            except Exception as exc:
                last_exc = exc
                continue

        media_path = _pick_downloaded_media_file(job_dir)
        if media_path is None:
            raise ValueError(
                "Unable to download this Reddit video. Please download the clip and upload it using the Upload File tab."
            ) from last_exc

        _report(40, "Extracting keyframes & audio...")
        transcript_segments, frame_paths, probed_duration, _ = extract_frames_and_transcribe(
            media_path,
            job_dir,
            fallback_silent_text=selftext or title or "(Silent Reddit video without audio track.)",
            progress_cb=progress_cb,
        )
        duration = probed_duration or float(info.get("duration") or 1.0)
        _report(65, "Processing transcript...")

        return {
            "platform_label": "Reddit Video",
            "creator_handle": creator_handle,
            "video_title": title[:160],
            "caption": combined_caption,
            "duration": duration,
            "duration_label_override": None,
            "is_non_video": False,
            "content_type": "video",
            "media_type": "video",
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Case B: Multi-Image Gallery
    is_gallery = bool(media_source.get("is_gallery")) and bool(media_source.get("media_metadata"))
    if is_gallery:
        _report(40, "Extracting keyframes & audio...")
        media_metadata = media_source.get("media_metadata") or {}
        gallery_items = (media_source.get("gallery_data") or {}).get("items") or []
        ordered_ids = [item.get("media_id") for item in gallery_items if item.get("media_id")]
        if not ordered_ids:
            ordered_ids = list(media_metadata.keys())

        frame_paths: List[Path] = []
        slide_captions: List[Tuple[str, str]] = []
        for idx, media_id in enumerate(ordered_ids[:8], start=1):
            meta = media_metadata.get(media_id) or {}
            source_obj = meta.get("s") or {}
            img_url = source_obj.get("u") or source_obj.get("gif") or ""
            saved = _download_image_file(
                img_url, job_dir / f"slide_{idx:02d}.jpg", headers=REDDIT_HEADERS
            )
            if saved:
                frame_paths.append(saved)
                item_cap = ""
                for g_item in gallery_items:
                    if g_item.get("media_id") == media_id and g_item.get("caption"):
                        item_cap = str(g_item["caption"]).strip()
                        break
                slide_captions.append((f"Slide {idx}", item_cap or f"Gallery image {idx} attached for visual inspection."))

        _report(65, "Processing transcript...")
        transcript_segments: List[Dict[str, Any]] = [
            {"timestamp": "Post", "text": f"{title}" + (f" — {selftext[:400]}" if selftext else ""), "isPromo": False}
        ]
        for label, cap_text in slide_captions:
            transcript_segments.append({"timestamp": label, "text": cap_text, "isPromo": False})
        for c in top_comments:
            tag = "OP Comment" if c["is_op"] else f"u/{c['author']}"
            transcript_segments.append({"timestamp": tag, "text": c["body"], "isPromo": False})

        slide_count = len(frame_paths)
        return {
            "platform_label": "Reddit Gallery",
            "creator_handle": creator_handle,
            "video_title": title[:160],
            "caption": combined_caption,
            "duration": 0.0,
            "duration_label_override": f"{slide_count} slides" if slide_count else "Gallery",
            "is_non_video": True,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Case C: Single Image
    post_hint = (media_source.get("post_hint") or "").lower()
    lower_dest = dest_url.lower().split("?")[0]
    is_single_image = (
        post_hint == "image"
        or "i.redd.it" in lower_dest
        or "i.imgur.com" in lower_dest
        or lower_dest.endswith((".jpg", ".jpeg", ".png", ".webp"))
    )
    if is_single_image and dest_url:
        _report(40, "Extracting keyframes & audio...")
        saved_img = _download_image_file(
            dest_url, job_dir / "image_01.jpg", headers=REDDIT_HEADERS
        )
        frame_paths = [saved_img] if saved_img else []
        _report(65, "Processing transcript...")
        transcript_segments = [
            {"timestamp": "Post", "text": f"{title}" + (f" — {selftext[:400]}" if selftext else ""), "isPromo": False},
        ]
        if saved_img:
            transcript_segments.append(
                {"timestamp": "Image", "text": "Attached post image analyzed visually for claims, charts, or promos.", "isPromo": False}
            )
        for c in top_comments:
            tag = "OP Comment" if c["is_op"] else f"u/{c['author']}"
            transcript_segments.append({"timestamp": tag, "text": c["body"], "isPromo": False})

        return {
            "platform_label": "Reddit Post",
            "creator_handle": creator_handle,
            "video_title": title[:160],
            "caption": combined_caption,
            "duration": 0.0,
            "duration_label_override": "Image Post",
            "is_non_video": True,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Case D: Text-Only / Discussion Post (skip yt-dlp/media completely)
    _report(40, "Extracting keyframes & audio...")
    _report(65, "Processing transcript...")
    transcript_segments = [
        {"timestamp": "Post Title", "text": title, "isPromo": False},
    ]
    if selftext:
        transcript_segments.append(
            {"timestamp": "Post Body", "text": selftext[:1500], "isPromo": False}
        )
    if dest_url and dest_url != canonical_url and not dest_url.startswith(canonical_url):
        transcript_segments.append(
            {"timestamp": "Link", "text": dest_url, "isPromo": False}
        )
    for c in top_comments:
        tag = "OP Comment" if c["is_op"] else f"u/{c['author']}"
        transcript_segments.append({"timestamp": tag, "text": c["body"], "isPromo": False})

    return {
        "platform_label": "Reddit Post",
        "creator_handle": creator_handle,
        "video_title": title[:160],
        "caption": combined_caption,
        "duration": 0.0,
        "duration_label_override": "Text Post",
        "is_non_video": True,
        "frame_paths": [],
        "transcript_segments": transcript_segments,
    }


def _parse_tweet_url(url: str) -> Tuple[str, str]:
    """Extract (username, tweet_id) from x.com / twitter.com / mobile.twitter.com status URLs."""
    parsed = urlparse(url)
    match = re.search(r"/([^/]+)/status/(\d+)", parsed.path)
    if match:
        return match.group(1), match.group(2)
    id_only = re.search(r"/status/(\d+)", parsed.path)
    if id_only:
        return "i", id_only.group(1)
    raise ValueError(
        "Invalid X (Twitter) post link. Please paste a direct status URL (e.g., https://x.com/user/status/123456)."
    )


def _fetch_twitter_metadata(user: str, tweet_id: str) -> Dict[str, Any]:
    """Fetch rich tweet metadata via FxTwitter API with VxTwitter fallback."""
    headers = {
        "User-Agent": REDDIT_USER_AGENT,
        "Accept": "application/json",
    }

    # Primary: FxTwitter
    fx_url = f"https://api.fxtwitter.com/{user}/status/{tweet_id}"
    try:
        resp = requests.get(fx_url, headers=headers, timeout=15)
        if resp.status_code == 200:
            data = resp.json()
            tweet = data.get("tweet") if isinstance(data, dict) else None
            if isinstance(tweet, dict) and (tweet.get("text") or tweet.get("media") or tweet.get("article")):
                author_obj = tweet.get("author") or {}
                screen_name = (author_obj.get("screen_name") or user or "x_user").strip()
                display_name = (author_obj.get("name") or screen_name).strip()

                article = tweet.get("article") or {}
                article_title = (article.get("title") or "").strip()
                article_preview = (article.get("preview_text") or "").strip()
                base_text = (tweet.get("text") or "").strip()
                if article_title or article_preview:
                    full_text = "\n\n".join(
                        p for p in (base_text, article_title, article_preview) if p
                    )
                else:
                    full_text = base_text

                media = tweet.get("media") or {}
                photo_urls = [
                    p.get("url")
                    for p in (media.get("photos") or [])
                    if isinstance(p, dict) and p.get("url")
                ]
                video_items = [
                    v
                    for v in (media.get("videos") or [])
                    if isinstance(v, dict) and v.get("url")
                ]
                video_urls = [v["url"] for v in video_items]
                video_duration = float(video_items[0].get("duration") or 0) if video_items else 0.0

                quote = tweet.get("quote") or {}
                quoted_author = ""
                quoted_text = ""
                if isinstance(quote, dict) and (quote.get("text") or quote.get("author")):
                    q_auth = quote.get("author") or {}
                    q_screen = (q_auth.get("screen_name") or "user").strip()
                    quoted_author = f"@{q_screen}"
                    quoted_text = (quote.get("text") or "").strip()
                    if not photo_urls and not video_urls:
                        q_media = quote.get("media") or {}
                        photo_urls = [
                            p.get("url")
                            for p in (q_media.get("photos") or [])
                            if isinstance(p, dict) and p.get("url")
                        ]
                        q_videos = [
                            v
                            for v in (q_media.get("videos") or [])
                            if isinstance(v, dict) and v.get("url")
                        ]
                        video_urls = [v["url"] for v in q_videos]
                        if q_videos and not video_duration:
                            video_duration = float(q_videos[0].get("duration") or 0)

                return {
                    "creator_handle": f"@{screen_name}",
                    "display_name": display_name,
                    "tweet_text": full_text,
                    "quoted_author": quoted_author,
                    "quoted_text": quoted_text,
                    "photo_urls": photo_urls[:4],
                    "video_urls": video_urls,
                    "video_duration": video_duration,
                }
    except Exception:
        pass

    # Fallback: VxTwitter
    vx_url = f"https://api.vxtwitter.com/{user}/status/{tweet_id}"
    try:
        resp = requests.get(vx_url, headers=headers, timeout=15)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and (data.get("text") or data.get("media_extended") or data.get("mediaURLs")):
                screen_name = (data.get("user_screen_name") or user or "x_user").strip()
                display_name = (data.get("user_name") or screen_name).strip()
                full_text = (data.get("text") or "").strip()

                photo_urls: List[str] = []
                video_urls: List[str] = []
                video_duration = 0.0
                for item in data.get("media_extended") or []:
                    if not isinstance(item, dict) or not item.get("url"):
                        continue
                    mtype = (item.get("type") or "").lower()
                    if mtype in ("video", "gif"):
                        video_urls.append(item["url"])
                        if not video_duration and item.get("duration_millis"):
                            video_duration = float(item["duration_millis"]) / 1000.0
                    elif mtype == "image":
                        photo_urls.append(item["url"])

                if not photo_urls and not video_urls:
                    for murl in data.get("mediaURLs") or []:
                        if str(murl).lower().split("?")[0].endswith(".mp4"):
                            video_urls.append(str(murl))
                        else:
                            photo_urls.append(str(murl))

                qrt = data.get("qrt") or {}
                quoted_author = ""
                quoted_text = ""
                if isinstance(qrt, dict) and qrt.get("text"):
                    q_screen = (qrt.get("user_screen_name") or "user").strip()
                    quoted_author = f"@{q_screen}"
                    quoted_text = (qrt.get("text") or "").strip()

                return {
                    "creator_handle": f"@{screen_name}",
                    "display_name": display_name,
                    "tweet_text": full_text,
                    "quoted_author": quoted_author,
                    "quoted_text": quoted_text,
                    "photo_urls": photo_urls[:4],
                    "video_urls": video_urls,
                    "video_duration": video_duration,
                }
    except Exception:
        pass

    raise ValueError(
        "Unable to fetch this X (Twitter) post. It may be private, deleted, or age-restricted. If you have the video file, you can upload it using the Upload File tab."
    )


def run_twitter_engine(
    url: str,
    job_dir: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Any]:
    """
    Analyze an X (Twitter) post across all 3 formats:
    - Case A: Video or GIF -> direct MP4 download or yt-dlp 360p + fast FFmpeg keyframes + Groq Whisper
    - Case B: 1 to 4 Photos -> download tweet_img_01.jpg..04.jpg for Gemini visual audit
    - Case C: Text-only (with optional Quote Tweet) -> pass full text & quoted context to Gemini
    """
    progress_lock = threading.Lock()
    highest_pct = 0

    def _report(pct: int, label: str) -> None:
        nonlocal highest_pct
        if not progress_cb:
            return
        with progress_lock:
            clamped = max(0, min(100, int(pct)))
            if clamped < highest_pct:
                return
            highest_pct = clamped
            progress_cb(clamped, label)

    _report(15, "Fetching video stream & metadata...")
    user, tweet_id = _parse_tweet_url(url)
    meta = _fetch_twitter_metadata(user, tweet_id)

    creator_handle = meta["creator_handle"]
    tweet_text = meta["tweet_text"]
    quoted_author = meta["quoted_author"]
    quoted_text = meta["quoted_text"]

    first_line = (tweet_text.splitlines()[0] if tweet_text else "").strip()
    video_title = first_line[:160] if first_line else f"Post by {creator_handle}"

    context_parts = [f"Author: {meta['display_name']} ({creator_handle})"]
    if tweet_text:
        context_parts.append(f"Tweet Text:\n{tweet_text}")
    if quoted_text:
        context_parts.append(f"[Quoted Tweet from {quoted_author}]: {quoted_text}")
    combined_caption = "\n\n".join(context_parts)[:4500]

    # Case A: Video or GIF
    if meta["video_urls"]:
        _report(40, "Extracting keyframes & audio...")
        video_path = job_dir / "source.mp4"
        downloaded = False
        try:
            with requests.get(
                meta["video_urls"][0],
                headers={"User-Agent": REDDIT_USER_AGENT},
                stream=True,
                timeout=45,
            ) as dl:
                dl.raise_for_status()
                with open(video_path, "wb") as out_f:
                    for chunk in dl.iter_content(chunk_size=65536):
                        if chunk:
                            out_f.write(chunk)
            downloaded = video_path.exists() and video_path.stat().st_size > 0
        except Exception:
            downloaded = False

        if not downloaded:
            ydl_opts = _build_ydl_opts(job_dir, for_download=True)
            try:
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    ydl.extract_info(url, download=True)
            except Exception as exc:
                raise ValueError(
                    "Unable to download this X (Twitter) video. Please download the clip and upload it using the Upload File tab."
                ) from exc

        media_path = _pick_downloaded_media_file(job_dir)
        if media_path is None:
            raise ValueError("Unable to download X (Twitter) video stream.")

        transcript_segments, frame_paths, probed_duration, had_audio = extract_frames_and_transcribe(
            media_path,
            job_dir,
            fallback_silent_text="(Silent video / animated GIF without spoken audio.)",
            progress_cb=progress_cb,
        )
        duration = probed_duration or meta["video_duration"] or 1.0
        _report(65, "Processing transcript...")
        if not had_audio:
            # Silent GIF / video without audio track
            transcript_segments = []
            if tweet_text:
                transcript_segments.append(
                    {"timestamp": "Tweet", "text": tweet_text, "isPromo": False}
                )
            if quoted_text:
                transcript_segments.append(
                    {"timestamp": "Quoted Tweet", "text": f"{quoted_author}: {quoted_text}", "isPromo": False}
                )
            if not transcript_segments:
                transcript_segments.append(
                    {"timestamp": "00:00", "text": "(Silent video / animated GIF without spoken audio.)", "isPromo": False}
                )

        return {
            "platform_label": "X Video",
            "creator_handle": creator_handle,
            "video_title": video_title,
            "caption": combined_caption,
            "duration": duration,
            "duration_label_override": None,
            "is_non_video": False,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Case B: Single or Multi-Image Tweet (1 to 4 photos)
    if meta["photo_urls"]:
        _report(40, "Extracting keyframes & audio...")
        frame_paths: List[Path] = []
        for idx, img_url in enumerate(meta["photo_urls"][:4], start=1):
            saved = _download_image_file(img_url, job_dir / f"tweet_img_{idx:02d}.jpg")
            if saved:
                frame_paths.append(saved)

        _report(65, "Processing transcript...")
        transcript_segments: List[Dict[str, Any]] = []
        if tweet_text:
            transcript_segments.append({"timestamp": "Tweet", "text": tweet_text, "isPromo": False})
        if quoted_text:
            transcript_segments.append(
                {"timestamp": "Quoted Tweet", "text": f"{quoted_author}: {quoted_text}", "isPromo": False}
            )
        for idx in range(1, len(frame_paths) + 1):
            transcript_segments.append(
                {
                    "timestamp": f"Image {idx}",
                    "text": f"Attached image {idx} analyzed visually for screenshots, claims, or promos.",
                    "isPromo": False,
                }
            )

        photo_count = len(frame_paths)
        return {
            "platform_label": "X (Twitter)",
            "creator_handle": creator_handle,
            "video_title": video_title,
            "caption": combined_caption,
            "duration": 0.0,
            "duration_label_override": f"{photo_count} image{'s' if photo_count != 1 else ''}" if photo_count else "Post",
            "is_non_video": True,
            "frame_paths": frame_paths,
            "transcript_segments": transcript_segments,
        }

    # Case C: Text-Only Tweet (with optional Quote Tweet)
    _report(40, "Extracting keyframes & audio...")
    _report(65, "Processing transcript...")
    transcript_segments = []
    if tweet_text:
        transcript_segments.append({"timestamp": "Tweet", "text": tweet_text, "isPromo": False})
    if quoted_text:
        transcript_segments.append(
            {"timestamp": "Quoted Tweet", "text": f"{quoted_author}: {quoted_text}", "isPromo": False}
        )

    return {
        "platform_label": "X (Twitter)",
        "creator_handle": creator_handle,
        "video_title": video_title,
        "caption": combined_caption,
        "duration": 0.0,
        "duration_label_override": "Post",
        "is_non_video": True,
        "frame_paths": [],
        "transcript_segments": transcript_segments,
    }


