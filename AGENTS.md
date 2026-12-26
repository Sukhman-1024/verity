# AGENTS.md — Verity Engineering Constitution

This file defines non-negotiable engineering, security, privacy, and legal constraints for all agents working in `/Users/sukhman/Documents/verity`.

## 1. Passwords
- Use **only** one-way Argon2id via `pwdlib[argon2]` (`PasswordHash.recommended()` + `DUMMY_HASH` timing defense).
- **NEVER** use `Fernet`, AES, SHA-256, or `passlib` for password storage or verification.
- **NEVER** return passwords, password hashes, or password-derived tokens from any admin or user endpoint.

## 2. Secrets & Boot
- Zero hardcoded fallback secrets anywhere in the codebase.
- Remove `verity-admin-2026` wherever present.
- Application startup **MUST** fail fast if `ADMIN_API_KEY`, `JWT_SECRET`, or `DATABASE_URL` is missing or empty.

## 3. CORS
- **NEVER** use `allow_origins=["*"]`.
- Strictly parse the `ALLOWED_ORIGINS` environment variable into an explicit origin allowlist.

## 4. FFmpeg & SSRF
- Pin Docker FFmpeg to `>=7.1.4` or `>=8.0.2` (CVE-2026-107698).
- Validate upload magic bytes before invoking FFmpeg.
- Reject `#EXTM3U`, `concat:`, `subfile:`, `file://`, and `rtsp://` pre-exec.
- **ALWAYS** place `-protocol_whitelist file` **before** `-i` in every FFmpeg invocation.
- Block RFC1918 private ranges, loopback (`127.0.0.0/8`, `::1`), and link-local/metadata (`169.254.0.0/16`) on all outbound fetches.

## 5. AI Gateway
- **NEVER** install `litellm` (2026 PyPI/Docker credential-stealer compromises).
- Route Gemini and Groq through Cloudflare AI Gateway (BYOK, 0% markup) using `google-genai` `types.HttpOptions(base_url=...)`.

## 6. Zero Persistent Raw Media
- Delete uploaded media inside the worker `finally:` block via explicit R2 `delete_object()` plus local `/tmp` `shutil.rmtree()`.
- R2 `--expire-days 1` lifecycle policy is a crash-recovery backstop only, never the primary deletion mechanism.

## 7. Privacy Lock
- **NEVER** log or transmit raw transcripts, private URLs, uploaded media, emails, or auth tokens to Sentry, PostHog, or Langfuse.

## 8. Legal (India)
- No manual/subjective Top 500 score overrides.
- No `"Rank 500+ Not Recommended"` fallback labels.
- All creator metrics must be deterministic, evidence-linked, and display `"Insufficient Audited Sample"` below the minimum sample size.

## 9. Execution Discipline
- Always run `/plan` first and wait for artifact approval before editing more than 2 files.
- Execute **only** the current Sprint Packet (`S0`–`S6`).
- Run the sprint's mandatory verification gate and stop.
