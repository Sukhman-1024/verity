def _transcribe_with_local_faster_whisper(audio_path: Path) -> List[Dict[str, Any]]:
    """Optional local fallback using faster-whisper int8 if Groq Whisper fails or is unconfigured."""
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as exc:
        raise RuntimeError("faster-whisper is not installed") from exc

    model = WhisperModel("base", device="cpu", compute_type="int8")
    segments_iter, _ = model.transcribe(str(audio_path), vad_filter=True)
    segments: List[Dict[str, Any]] = []
    for seg in segments_iter:
        clean_text = (getattr(seg, "text", "") or "").strip()
        if clean_text:
            segments.append(
                {
                    "timestamp": _format_mm_ss(float(getattr(seg, "start", 0) or 0)),
                    "text": clean_text,
                    "isPromo": False,
                }
            )
    return segments


def transcribe_audio_groq(audio_path: Path) -> List[Dict[str, Any]]:
    """Prioritize Groq whisper-large-v3-turbo (timeout=8s), falling back to local faster-whisper."""
    api_key = (os.getenv("GROQ_API_KEY") or "").strip()
    if api_key and api_key != "your_groq_api_key_here":
        try:
            client = _get_groq_client(api_key, timeout=8.0)
            with open(audio_path, "rb") as audio_file:
                transcription = client.audio.transcriptions.create(
                    file=(audio_path.name, audio_file.read()),
                    model="whisper-large-v3-turbo",
                    response_format="verbose_json",
                    prompt=(
                        "Hinglish/English tech, AI, cryptography, security, and finance reel. "
                        "Common terms: Anthropic, Claude, OpenAI, Cloudflare, Matthew Prince, "
                        "lattice, post-quantum, cryptography, RSA, Shor's algorithm, NIST, "
                        "NVIDIA, Meta, Google, RBI, UPI, SEBI, ETF, SIP, GPU, LLM, benchmark, "
                        "sponsorship, affiliate, debunk."
                    ),
                )

            segments_raw = getattr(transcription, "segments", None)
            if segments_raw is None and isinstance(transcription, dict):
                segments_raw = transcription.get("segments")

            segments: List[Dict[str, Any]] = []
            if segments_raw:
                for seg in segments_raw:
                    start = seg["start"] if isinstance(seg, dict) else getattr(seg, "start", 0)
                    text = seg["text"] if isinstance(seg, dict) else getattr(seg, "text", "")
                    clean_text = (text or "").strip()
                    if clean_text:
                        segments.append(
                            {
                                "timestamp": _format_mm_ss(float(start or 0)),
                                "text": clean_text,
                                "isPromo": False,
                            }
                        )
            else:
                full_text = getattr(transcription, "text", None) or (
                    transcription.get("text") if isinstance(transcription, dict) else ""
                )
                if (full_text or "").strip():
                    segments.append(
                        {
                            "timestamp": "00:00",
                            "text": full_text.strip(),
                            "isPromo": False,
                        }
                    )
            return segments
        except Exception as groq_exc:
            logger.warning("Groq Whisper failed (%s); attempting local faster-whisper fallback.", str(groq_exc)[:180])
            try:
                return _transcribe_with_local_faster_whisper(audio_path)
            except Exception:
                raise groq_exc

    try:
        return _transcribe_with_local_faster_whisper(audio_path)
    except Exception as exc:
        raise ValueError(
            "GROQ_API_KEY is not configured in backend/.env. Add a valid Groq API key to transcribe speech."
        ) from exc


