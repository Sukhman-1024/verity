def _probe_duration(media_path: Path) -> float:
    """Measure media duration in seconds using ffprobe."""
    ffprobe_bin = _find_binary("ffprobe")
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(media_path),
    ]
    _, stdout, _ = _run_subprocess_safe(cmd, step_name="ffprobe duration")
    try:
        return max(0.0, float(stdout.strip()))
    except ValueError:
        return 0.0


def _has_video_stream(media_path: Path) -> bool:
    ffprobe_bin = _find_binary("ffprobe")
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "csv=p=0",
        str(media_path),
    ]
    _, stdout, _ = _run_subprocess_safe(cmd, step_name="ffprobe video stream")
    return "video" in stdout.lower()


def _has_audio_stream(media_path: Path) -> bool:
    ffprobe_bin = _find_binary("ffprobe")
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "csv=p=0",
        str(media_path),
    ]
    _, stdout, _ = _run_subprocess_safe(cmd, step_name="ffprobe audio stream")
    return "audio" in stdout.lower()


def _sample_even_frames(frames: List[Path], limit: int = 8) -> List[Path]:
    """Pick up to `limit` evenly distributed frames across the full clip timeline."""
    if len(frames) <= limit:
        return frames
    step = (len(frames) - 1) / float(limit - 1)
    return [frames[int(round(i * step))] for i in range(limit)]


def _extract_audio_track(
    ffmpeg_bin: str,
    media_path: Path,
    audio_path: Path,
    duration: float,
) -> Path:
    """Extract a compressed 16kHz mono 32kbps MP3 audio track into audio_path with stdin detached."""
    audio_cmd = [
        ffmpeg_bin,
        "-y",
        "-threads",
        "2",
        "-protocol_whitelist",
        "file",
        "-i",
        str(media_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-acodec",
        "libmp3lame",
        "-b:a",
        "32k",
        str(audio_path),
    ]

    rc, _, stderr = _run_subprocess_safe(audio_cmd, step_name="ffmpeg audio extraction")
    if rc != 0 or not audio_path.exists() or os.path.getsize(audio_path) == 0:
        logger.warning("ffmpeg audio extraction failed (%s): %s", rc, stderr[:300])
        raise ValueError(
            "Unable to extract audio from this media file. Please upload a valid video or audio file."
        )
    return audio_path


_TOOL_CUE_PHRASES = (
    "this website",
    "head over to",
    "go to",
    "link",
    "dot com",
    "dot io",
    "dot ai",
    "dot app",
    "tool",
    "search for",
)


def _parse_timestamp_to_seconds_safe(raw_ts: Any) -> Optional[float]:
    """Parse MM:SS or HH:MM:SS or numeric timestamp into seconds."""
    if isinstance(raw_ts, (int, float)):
        return float(raw_ts) if raw_ts >= 0 else None
    text = str(raw_ts or "").strip()
    if not text:
        return None
    parts = text.split(":")
    try:
        if len(parts) == 2:
            return float(int(parts[0]) * 60 + float(parts[1]))
        if len(parts) == 3:
            return float(int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2]))
    except (ValueError, TypeError):
        return None
    return None


_SILENT_MARKER_RE = re.compile(
    r"^\s*(?:\([^)]*(?:silent|no\s+speech|music|instrumental|no\s+audio)[^)]*\)|\[[^\]]*(?:music|applause|laughter|silence|instrumental)[^\]]*\]|[♪♫\s]+)\s*$",
    re.IGNORECASE,
)


def count_spoken_words(transcript_segments: Optional[List[Dict[str, Any]]]) -> int:
    """Count meaningful spoken words across transcript segments, ignoring silent/music-only markers."""
    if not transcript_segments:
        return 0
    total = 0
    for seg in transcript_segments:
        if not isinstance(seg, dict):
            continue
        raw = str(seg.get("text") or "").strip()
        if not raw or _SILENT_MARKER_RE.match(raw):
            continue
        # Strip inline bracketed sound cues like [music] before counting words
        cleaned = re.sub(r"\[[^\]]*\]", " ", raw)
        cleaned = re.sub(r"\([^)]*(?:music|silent|no\s+speech)[^)]*\)", " ", cleaned, flags=re.IGNORECASE)
        words = re.findall(r"[A-Za-z0-9'\u0900-\u097F]+", cleaned)
        total += len(words)
    return total


def is_low_speech_transcript(
    transcript_segments: Optional[List[Dict[str, Any]]],
    *,
    had_audio: bool = True,
    word_threshold: int = 20,
) -> bool:
    """Return True when video has no audio track or fewer than 20 meaningful spoken words."""
    if not had_audio:
        return True
    return count_spoken_words(transcript_segments) < word_threshold


def deduplicate_near_identical_frames(
    frame_paths: List[Path],
    frame_timestamps: Optional[List[float]] = None,
    *,
    mad_threshold: float = 3.5,
    anchor_interval_sec: float = 5.0,
) -> List[Path]:
    """
    Drop near-identical consecutive frames using a lightweight PIL 32x18 grayscale MAD diff.
    Always preserves the first frame and keeps at least one visual anchor every ~5s
    so timeline continuity stays intact.
    """
    if len(frame_paths) <= 1:
        return list(frame_paths)
    try:
        from PIL import Image
    except ImportError:
        return list(frame_paths)

    def _thumb_bytes(path: Path) -> Optional[bytes]:
        try:
            with Image.open(path) as img:
                gray = img.convert("L").resize((32, 18))
                return gray.tobytes()
        except Exception:
            return None

    kept: List[Path] = []
    last_thumb: Optional[bytes] = None
    last_kept_ts: Optional[float] = None
    skipped_since_keep = 0

    for idx, path in enumerate(frame_paths):
        ts = frame_timestamps[idx] if (frame_timestamps and idx < len(frame_timestamps)) else None
        thumb = _thumb_bytes(path)
        if not kept or thumb is None or last_thumb is None:
            kept.append(path)
            last_thumb = thumb
            last_kept_ts = ts
            skipped_since_keep = 0
            continue

        # Compute Mean Absolute Difference (0..255)
        n = min(len(thumb), len(last_thumb))
        mad = sum(abs(thumb[i] - last_thumb[i]) for i in range(n)) / float(n) if n > 0 else 255.0

        anchor_due = (
            (ts is not None and last_kept_ts is not None and (ts - last_kept_ts) >= anchor_interval_sec)
            or (ts is None and skipped_since_keep >= 4)
        )
        if mad >= mad_threshold or anchor_due:
            kept.append(path)
            last_thumb = thumb
            last_kept_ts = ts
            skipped_since_keep = 0
        else:
            skipped_since_keep += 1

    return kept


def compute_frame_sample_timestamps(
    duration: float,
    transcript_segments: Optional[List[Dict[str, Any]]] = None,
    max_frames: int = 12,
    hard_cap: int = 16,
    low_speech: bool = False,
) -> List[float]:
    """
    CPU- & bandwidth-balanced adaptive frame sampling schedule:
    - Silent / Low-Speech (low_speech=True):
        * duration <= 60s -> ~1 frame per 4 seconds, capped at 16 frames.
        * duration > 60s  -> up to 16 frames evenly distributed.
    - Short Videos with Speech (duration <= 60s):
        * ~1 frame per 5 seconds (capped at 12), plus transcript-cue bonus frames within cap 12.
    - Longer Videos with Speech (duration > 60s):
        * evenly spaced + transcript-cue bonus frames, strictly capped at 12.
    """
    if duration <= 2.0:
        return []

    if low_speech:
        cap = min(hard_cap, 16)
        if duration <= 60.0:
            base_count = min(cap, max(4, int(round(duration / 4.0))))
        else:
            base_count = cap
        cue_cap = cap
    else:
        cap = min(max_frames, 12)
        if duration <= 60.0:
            base_count = min(cap, max(5, int(round(duration / 5.0))))
        else:
            base_count = cap
        cue_cap = cap

    start_sec = max(0.5, duration * 0.03)
    end_sec = max(start_sec, duration - max(0.5, duration * 0.03))
    if base_count <= 1 or end_sec <= start_sec:
        timestamps = [round(duration * 0.5, 2)]
    else:
        step = (end_sec - start_sec) / float(base_count - 1)
        timestamps = [round(start_sec + step * i, 2) for i in range(base_count)]

    # Transcript-cue bonus frames (+1.0s after cue, deduped within 1.2s, within cue_cap)
    if transcript_segments and len(timestamps) < cue_cap:
        for seg in transcript_segments:
            if len(timestamps) >= cue_cap:
                break
            if not isinstance(seg, dict):
                continue
            text_low = str(seg.get("text") or "").lower()
            if not text_low or not any(cue in text_low for cue in _TOOL_CUE_PHRASES):
                continue
            cue_sec = _parse_timestamp_to_seconds_safe(
                seg.get("start_sec") if seg.get("start_sec") is not None else seg.get("timestamp")
            )
            if cue_sec is None:
                continue
            bonus_sec = round(min(duration - 0.25, max(0.25, cue_sec + 1.0)), 2)
            if all(abs(bonus_sec - existing) >= 1.2 for existing in timestamps):
                timestamps.append(bonus_sec)

    return sorted(timestamps)[:cue_cap]


def _extract_video_keyframes(
    ffmpeg_bin: str,
    media_path: Path,
    frames_dir: Path,
    duration: float = 0.0,
    transcript_segments: Optional[List[Dict[str, Any]]] = None,
    low_speech: bool = False,
) -> List[Path]:
    """
    Extract adaptive high-density keyframes using fast input seeking (-ss BEFORE -i)
    at crisp OCR resolution (max width 960px, JPEG quality ~80 / -q:v 4), followed by
    near-duplicate consecutive frame removal with ~5s timeline anchors.
    """
    frames_dir.mkdir(parents=True, exist_ok=True)
    effective_duration = duration if duration > 0 else _probe_duration(media_path)

    def _seek_single_frame(idx: int, sec: float) -> Optional[Path]:
        out_path = frames_dir / f"frame_{idx:03d}.jpg"
        cmd = [
            ffmpeg_bin,
            "-y",
            "-threads",
            "2",
            "-ss",
            f"{max(0.0, sec):.2f}",
            "-protocol_whitelist",
            "file",
            "-i",
            str(media_path),
            "-frames:v",
            "1",
            "-vf",
            "scale='min(640,iw)':-2",
            "-q:v",
            "5",
            str(out_path),
        ]
        rc, _, _ = _run_subprocess_safe(cmd, step_name=f"ffmpeg seek keyframe {idx}")
        if rc == 0 and out_path.exists() and os.path.getsize(out_path) > 0:
            return out_path
        return None

    frames: List[Path] = []
    kept_ts: List[float] = []
    if effective_duration > 2.0:
        timestamps = compute_frame_sample_timestamps(
            effective_duration,
            transcript_segments=transcript_segments,
            max_frames=12,
            hard_cap=16,
            low_speech=low_speech,
        )
        # Keep FFmpeg worker concurrency at 2 so Render Free's shared vCPU never thrashes
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda args: _seek_single_frame(*args), enumerate(timestamps, start=1)))
        for sec, p in zip(timestamps, results):
            if p is not None:
                frames.append(p)
                kept_ts.append(sec)

    if not frames:
        # Very short clips (<2s) or unusual codecs fallback: pull up to 3 frames directly.
        fallback_cmd = [
            ffmpeg_bin,
            "-y",
            "-threads",
            "2",
            "-protocol_whitelist",
            "file",
            "-i",
            str(media_path),
            "-vf",
            "scale='min(640,iw)':-2",
            "-frames:v",
            "3",
            "-q:v",
            "5",
            str(frames_dir / "frame_%03d.jpg"),
        ]
        rc_fb, _, stderr_fb = _run_subprocess_safe(
            fallback_cmd, step_name="ffmpeg short-clip keyframe fallback"
        )
        frames = sorted(p for p in frames_dir.glob("frame_*.jpg") if p.is_file() and os.path.getsize(p) > 0)
        if not frames:
            logger.warning(
                "Keyframe extraction produced no frames (rc=%s): %s",
                rc_fb,
                stderr_fb[:300],
            )
            return []

    deduped = deduplicate_near_identical_frames(
        frames,
        frame_timestamps=kept_ts if len(kept_ts) == len(frames) else None,
        mad_threshold=3.5,
        anchor_interval_sec=5.0,
    )
    cap_limit = 16 if low_speech else 12
    return _sample_even_frames(deduped, limit=cap_limit)


def _probe_media_streams(media_path: Path) -> Tuple[float, bool, bool]:
    """Probe duration, has_audio, and has_video in a single ffprobe invocation."""
    ffprobe_bin = _find_binary("ffprobe")
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type",
        "-of",
        "json",
        str(media_path),
    ]
    rc, stdout, _ = _run_subprocess_safe(cmd, step_name="ffprobe streams")
    if rc == 0 and stdout:
        try:
            info = json.loads(stdout)
            raw_dur = (info.get("format") or {}).get("duration")
            duration = max(0.0, float(raw_dur)) if raw_dur is not None else 0.0
            codec_types = {
                str(s.get("codec_type") or "").lower()
                for s in (info.get("streams") or [])
                if isinstance(s, dict)
            }
            return duration, ("audio" in codec_types), ("video" in codec_types)
        except (ValueError, TypeError, json.JSONDecodeError):
            pass
    return _probe_duration(media_path), _has_audio_stream(media_path), _has_video_stream(media_path)


def extract_media_assets(
    media_path: Path,
    job_dir: Path,
    *,
    extract_audio: bool = True,
) -> Tuple[Optional[Path], List[Path], float]:
    """
    Extract audio.mp3 (optional) and dynamically capped keyframes (max 8 for <90s, max 12 for >=90s)
    cleanly in parallel using explicit file paths with stdin detached (never piping raw media bytes).
    """
    if not media_path.exists() or os.path.getsize(media_path) <= 0:
        raise ValueError("Media file is empty or missing before FFmpeg extraction.")

    ffmpeg_bin = _find_binary("ffmpeg")
    duration, has_audio, has_video = _probe_media_streams(media_path)

    if extract_audio and not has_audio and not has_video:
        raise ValueError(
            "Unable to extract audio or video streams from this media file."
        )

    should_extract_audio = bool(extract_audio and has_audio)
    should_extract_frames = bool(has_video)

    audio_target = job_dir / "audio.mp3"
    frames_dir = job_dir / "frames"

    if should_extract_audio and should_extract_frames:
        with ThreadPoolExecutor(max_workers=2) as pool:
            audio_future = pool.submit(
                _extract_audio_track, ffmpeg_bin, media_path, audio_target, duration
            )
            frames_future = pool.submit(
                _extract_video_keyframes, ffmpeg_bin, media_path, frames_dir, duration
            )
            audio_path = audio_future.result()
            try:
                frames = frames_future.result()
            except Exception as exc:
                logger.warning("Parallel keyframe worker failed cleanly: %s", exc)
                frames = []
        return audio_path, frames, duration

    audio_path: Optional[Path] = None
    if should_extract_audio:
        audio_path = _extract_audio_track(ffmpeg_bin, media_path, audio_target, duration)

    frames: List[Path] = []
    if should_extract_frames:
        try:
            frames = _extract_video_keyframes(ffmpeg_bin, media_path, frames_dir, duration)
        except Exception as exc:
            logger.warning("Keyframe extraction failed cleanly: %s", exc)
            frames = []

    return audio_path, frames, duration


def extract_frames_and_transcribe(
    media_path: Path,
    job_dir: Path,
    *,
    fallback_silent_text: str = "(Silent video without spoken audio track.)",
    require_groq_size_limit: bool = False,
    progress_cb: ProgressCallback = None,
) -> Tuple[List[Dict[str, Any]], List[Path], float, bool]:
    """
    Extract keyframes and run audio extraction + Whisper transcription concurrently
    via ThreadPoolExecutor. Skips audio/Whisper immediately when media is an image
    or has no audio stream.
    """
    if not media_path.exists() or os.path.getsize(media_path) <= 0:
        raise ValueError("Media file is empty or missing before FFmpeg extraction.")

    if media_path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
        if progress_cb:
            progress_cb(80, "Preparing multimodal audit...")
        return (
            [{"timestamp": "00:00", "text": fallback_silent_text, "isPromo": False}],
            [media_path],
            0.0,
            False,
        )

    ffmpeg_bin = _find_binary("ffmpeg")
    duration, has_audio, has_video = _probe_media_streams(media_path)

    if not has_audio and not has_video:
        raise ValueError(
            "Unable to extract audio or video streams from this media file."
        )

    audio_target = job_dir / "audio.mp3"
    frames_dir = job_dir / "frames"

    def _silent_segments() -> List[Dict[str, Any]]:
        return [{"timestamp": "00:00", "text": fallback_silent_text, "isPromo": False}]

    def _run_audio_and_whisper() -> Tuple[List[Dict[str, Any]], bool]:
        if not has_audio:
            return _silent_segments(), False
        audio_path = _extract_audio_track(ffmpeg_bin, media_path, audio_target, duration)
        if audio_path is None or not audio_path.exists():
            return _silent_segments(), False
        if require_groq_size_limit and audio_path.stat().st_size > MAX_GROQ_AUDIO_BYTES:
            return _silent_segments(), False
        if progress_cb:
            progress_cb(65, "Transcribing audio...")
        return transcribe_audio_groq(audio_path), True

    def _run_keyframes(segs: Optional[List[Dict[str, Any]]] = None, low_speech: bool = False) -> List[Path]:
        if not has_video:
            return []
        try:
            return _extract_video_keyframes(
                ffmpeg_bin,
                media_path,
                frames_dir,
                duration,
                transcript_segments=segs,
                low_speech=low_speech,
            )
        except Exception as exc:
            logger.warning("Parallel keyframe worker failed cleanly: %s", exc)
            return []

    if progress_cb:
        progress_cb(55, "Extracting audio & keyframes...")

    if has_audio and has_video:
        # Parallelize FFmpeg keyframe extraction concurrently with audio + Groq Whisper transcription
        with ThreadPoolExecutor(max_workers=2) as pool:
            audio_future = pool.submit(_run_audio_and_whisper)
            keyframes_future = pool.submit(_run_keyframes, None, False)
            transcript_segments, had_audio = audio_future.result()
            frame_paths = keyframes_future.result()
        low_speech = is_low_speech_transcript(transcript_segments, had_audio=had_audio)
        if low_speech and len(frame_paths) < 12 and duration > 0:
            # Low-speech visual-first reel: top up with higher-density sampling if needed
            frame_paths = _run_keyframes(transcript_segments, low_speech=True)
        if progress_cb:
            progress_cb(78, "Preparing multimodal audit...")
        return transcript_segments, frame_paths, duration, had_audio

    transcript_segments, had_audio = _run_audio_and_whisper()
    low_speech = is_low_speech_transcript(transcript_segments, had_audio=had_audio)
    frame_paths = _run_keyframes(transcript_segments, low_speech=low_speech)
    if progress_cb:
        progress_cb(80 if not had_audio else 78, "Preparing multimodal audit...")
    return transcript_segments, frame_paths, duration, had_audio


