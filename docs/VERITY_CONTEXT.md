# Verity — Architecture & Context Source of Truth

Last inspected: `2026-12-25` (read-only repository inspection).
Status labels: `LOCKED` · `CURRENT` · `VERIFIED` · `UNVERIFIED` · `PENDING` · `DEPRECATED`

---

## 1. Product Definition & Target Users
- **Product (`LOCKED`):** Verity — multimodal authenticity, sponsorship/affiliate disclosure, fact-check, and AI tool extraction platform for short-form and social content.
- **Target users (`CURRENT`):** Viewers, tech builders, researchers, and skeptics checking Instagram Reels/Posts, YouTube videos/Shorts/Community Posts, Reddit posts/videos, X/Twitter posts, and uploaded media files.
- **Two distinct user journeys (`LOCKED`):**
  1. **Content Authenticity Audit (Light Mode):** Evaluates commercial intent, undisclosed promos, creator stance vs. factual truth, claims, and credibility score.
  2. **AI Tool Finder / "Skip the Comment" (Dark Obsidian Mode):** Identifies tech tools, GitHub repos, cloud features, and free alternatives from comment-gated or showcase posts and resolves direct `https://` links via live web search without requiring comments or follows.

## 2. Current Frontend Architecture (`CURRENT`)
- **Stack:** React `18.3.1`, Vite `7.3.8`, Tailwind CSS `3.4.17`, Three.js `0.187.0`, `lucide-react` `0.468.0` (`package.json`).
- **Scripts:** `npm run dev`, `npm run build`, `npm run preview`.
- **Entry & Routing (`src/App.jsx`):**
  - `/` — main app (`VerityMainApp`).
  - `/admin/monitor` — hidden, read-only admin monitor behind `X-Admin-Key` (`sessionStorage` only; zero public links).
- **Code Splitting (`CURRENT`):** `React.lazy` + `Suspense` splits `AuditDashboard`, `CreatorsIndexModal`, `AdminMonitor`, `AuthModal`, `AuditHistoryModal`, and `ProUpgradeModal`.
- **Key Components (`src/components/`):**
  - `HaloArchHero.jsx` — Three.js 3D rotating reel arch + Leica-inspired Verity Vision optical lens + Light Mode `Expose` bar + Dark Mode widescreen Tool Finder deck (`1380px`). Includes `visibilitychange` + `IntersectionObserver` `rAF` pause.
  - `Header.jsx` — symmetric 3-column sticky header (`grid-cols-[1fr_auto_1fr]`) exporting shared `AccountControls` (unified `PRO`/`FREE` capsule + dropdown popover for both hero and sticky headers).
  - `SmartInputCard.jsx` — main audit `rounded-full` capsule (`Paste URL` / `Upload File` / `Analyze`) + `Quick / Recent` history chips.
  - `EvidenceBrief.jsx` + `VerificationBrief.jsx` — merged inside a single `<section id="how-it-works">` (`96% / 93% / 88% / 43%` research ledger + `TRY A CLAIM` interactive card). `React.memo`-wrapped; hidden in Tool Finder mode.
  - `SignalSieveVisual.jsx` — panoramic 3-zone Dark Mode SVG waveguide pipeline (9 converging waveguides → `1:100` optical slit → top-lit machined payload panel cycling 4 real tech endpoints).
  - `ParticleWaveBackground.jsx` — Dark Mode `#050608` engineering coordinate grid (`64px`) + `+` crosshairs + 7 undulating vector ribbons (`z-0 pointer-events-none`, `dpr <= 1.5`, paused on `visibilitychange`/`IntersectionObserver`).
  - `ToolFinderScanner.jsx` — obsidian loading card synced to real backend `progress`/`step_label`.
  - `ToolFinderCard.jsx` — renders unlocked direct `https://` links (supports `darkMode` and Light Mode).
  - `AuditDashboard.jsx`, `NoBsBriefView.jsx`, `FollowUpAssistant.jsx`, `CreatorCredibilityModal.jsx`, `AuditReceiptModal.jsx`, `CreatorsIndexModal.jsx`, `AuditHistoryModal.jsx`, `AuthModal.jsx`, `ProUpgradeModal.jsx`, `TierErrorCard.jsx`, `ErrorBoundary.jsx`, `LoadingPipeline.jsx`, `PlatformGlyph.jsx`, `SpotlightSurface.jsx`.
- **Services & Utils:** `src/services/auditService.js` (API client + `AbortController` polling + `verity_access_token` persistence), `src/utils/platformDetection.js`, `src/utils/smoothScroll.js` (click-only glide; yields to manual input), `src/utils/verdictSemantics.js`.

## 3. Current Backend Architecture (`CURRENT`)
- **Stack (`backend/requirements.txt`):** FastAPI `>=0.115.0`, Uvicorn `[standard] >=0.32.0`, `python-multipart`, `yt-dlp[default,curl-cffi] >=2026.1.1`, `curl_cffi >=0.7.0`, `youtube-transcript-api >=0.6.3`, `requests >=2.32.0`, `groq >=0.15.0`, `google-genai >=1.0.0`, `python-dotenv`, `cryptography >=43.0.0`, `argon2-cffi >=23.1.0`, `PyJWT >=2.9.0`, `google-auth >=2.35.0`.
- **Dockerfile (`backend/Dockerfile`):** `python:3.12-slim` with `ffmpeg`, `curl`, `unzip`, `ca-certificates`, and `deno` (for yt-dlp JS challenges). Exposes `8000`.
- **Modules (`backend/`):**
  - `main.py` — HTTP API, rate limiting, CORS, job lifecycle, SQLite job status fallback, MP4 download endpoint.
  - `pipeline.py` — platform detection/extraction, `ffmpeg` (`-threads 2`), thread-safe singleton SDK clients (`_get_genai_client`, `_get_groq_client`), multi-provider failover, circuit breaker, AI Tool Finder resolver.
  - `database.py` — hardened SQLite persistence (WAL, `synchronous=NORMAL`, `busy_timeout=5000`, `auto_vacuum=INCREMENTAL`, `foreign_keys=ON`, `temp_store=MEMORY`).
  - `security.py` — AES-256-GCM field/blob encryption, Argon2id password hashing (`time_cost=2`, `memory_cost=19456`, `parallelism=1`), HMAC blind indexes, HS256 JWT (`14d` TTL), zlib bomb cap (`8 MB`), SSRF guards, `0o600` file hardening, production env validation.
  - `oauth.py` — server-side OAuth 2.0 Authorization Code + S256 PKCE engine (`SUPPORTED_OAUTH_PROVIDERS = ("github",)`).
  - `email_service.py` — OTP email delivery.
  - `monitor.py` — append-only sanitized telemetry writer (`backend/logs/verity_monitor.log`, IST + UTC timestamps, masked emails, redacted key patterns).
  - `creators_seed.py` — Top 500 creators seed data.
  - `db_backup.py` — backup helper utility.
  - `test_providers.py` — live provider health & 429 failover test suite.
- **API Routes (`backend/main.py`):**
  - System: `GET /`, `GET /health`.
  - Audits & Jobs: `POST /api/audit`, `POST /api/analyze`, `GET /api/audits/recent`, `GET /api/status/{job_id}`, `GET /api/jobs/{job_id}`, `POST /api/chat`, `POST /api/download-mp4`.
  - History (JWT): `GET /api/history`, `GET /api/history/{history_id}`, `DELETE /api/history/{history_id}`.
  - Auth & OAuth: `POST /api/auth/signup`, `POST /api/auth/verify-otp`, `POST /api/auth/login`, `POST /api/auth/google`, `GET /api/auth/providers`, `GET /api/auth/oauth/{provider}/start`, `GET /api/auth/oauth/{provider}/callback`, `POST /api/auth/oauth/exchange`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/me`.
  - Creators Index: `GET /api/creators`, `POST /api/creator-credibility`, `GET /api/creators/live-search`, `POST /api/creators/live-rate`.
  - Admin (`X-Admin-Key`): `GET /api/admin/users`, `GET /api/admin/monitor`, `POST /api/admin/monitor/incidents/resolve`, `DELETE /api/admin/monitor/incidents/{incident_id}/resolve`, `POST /api/admin/update-user`, `POST /api/admin/creators/refresh`, `POST /api/admin/creators`, `DELETE /api/admin/creators/by-handle`, `DELETE /api/admin/creators/{creator_id}`, `POST /api/email/test`.

## 4. AI Providers & Actual Fallback Order (`CURRENT`)
Model constants confirmed in `backend/pipeline.py`:
- **Gemini (`GEMINI_MODELS`):** `gemini-3.5-flash-lite` → `gemini-3.8-flash`.
- **Groq Vision (`GROQ_VISION_MODEL`):** `qwen/qwen3.8-27b` (`GROQ_VISION_MAX_IMAGES = 3`).
- **Groq Audit Text (`GROQ_AUDIT_MODELS`):** `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`.
- **Groq Follow-Up Chat (`GROQ_CHAT_MODELS`):** `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`.
- **NVIDIA NIM:** Vision `nvidia/nemotron-3.5-super-vl-120b-a12b` (guarded by in-memory circuit breaker: `CIRCUIT_FAIL_THRESHOLD = 2`, `CIRCUIT_COOLDOWN_SECONDS = 900.0`); Text `qwen/qwen4-35b-a3b`.
- **OpenRouter (`OPENROUTER_FREE_MODELS`):** `openrouter/free` → `google/gemma-4-26b-a4b-it:free`.
- **Cloudflare Workers AI (`CLOUDFLARE_CHAT_MODEL`):** `@cf/openai/gpt-oss-120b`.
- **Live Web Search:** Tavily (`TAVILY_API_KEY`).
- **Optional Scraper:** Apify (`APIFY_TOKEN`, optional).
- **Transcription:** Groq `whisper-large-v3-turbo` (`timeout=8.0s`), fallback to local `faster-whisper` if installed.
- **Vision/Multimodal Priority:** Gemini (`3.5-flash-lite` → `3.8-flash`) → Groq Vision (`qwen/qwen3.8-27b`) → OpenRouter / NVIDIA Vision (circuit-breaker guarded).
- **AI Tool Finder (`TOOL_FINDER_OFFICIAL_DOMAINS`):** Strict `include_domains` Tavily pass + alternative fallback; `facebook.com` remains intentionally blocked in `pipeline.py` (`L4402`, `L4858`) so Tool Finder never returns Facebook posts as tool links.
- **Env var names (from `backend/.env.example`, no values):** `GROQ_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `APIFY_TOKEN`, `TAVILY_API_KEY`, `NVIDIA_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `OPENROUTER_API_KEY`, `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM_NAME`, `FRONTEND_URL`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `HTTPS_EMAIL_RELAY_URL`, `ADMIN_API_KEY`, `DB_ENCRYPTION_KEY`, `DB_HMAC_KEY`, `JWT_SECRET_KEY`, `GOOGLE_CLIENT_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `BACKEND_PUBLIC_URL`. Root `.env.example`: `VITE_GOOGLE_CLIENT_ID`.

## 5. Authentication & Database Architecture (`CURRENT`)
- **Auth methods:** Email/Password + 6-digit OTP signup/reset, Google Sign-In (GIS ID token verified server-side via `google-auth`), GitHub OAuth 2.0 (Authorization Code + S256 PKCE via `backend/oauth.py`).
- **OAuth host parity:** `GET /api/auth/providers` returns `google`, `github`, and `oauth_base_url` (use `http://localhost:5173` locally so the `verity_oauth_state` `SameSite=Lax` cookie matches `BACKEND_PUBLIC_URL=http://localhost:8000`).
- **SQLite tables (`backend/database.py`):** `users`, `creators_index`, `shared_audits`, `user_history`, `live_creator_cache`, `schema_migrations` (v1–v6: `hardened_aes_argon2`, `security_audit_v2`, `google_oauth_gis`, `unified_oauth_github`, `admin_resolved_incidents`, `audit_jobs_persistence`), `idempotency_keys`, `oauth_accounts`, `oauth_pending_states`, `oauth_exchange_codes`, `admin_resolved_incidents`, `audit_jobs`.
- **Storage & encryption:** Public URL audits deduplicated in `shared_audits` (zlib + compact JSON); PII (`email_enc`, `name_enc`, `source_url_enc`) encrypted with AES-256-GCM + AAD; lookups via HMAC blind indexes; passwords hashed with Argon2id; raw media never stored in SQLite.

## 6. Four-Platform Extraction & Download Logic (`CURRENT`)
- **Supported sources:** Instagram (Reels/Posts), YouTube (Videos, Shorts, Community Posts), Reddit (text/image posts & videos via HLS/fallback resolution), X/Twitter (posts/video), plus direct media uploads (`.mp4`, `.mov`, `.webm`, `.mp3`, `.jpg`, `.jpeg`, `.png`, `.webp`).
- **Download MP4 (`POST /api/download-mp4`):** Open to all users (no auth/Pro gate), capped at `720p` and `< 20 min` (`1200s`), rate-limited (`12/60s`), streams from isolated `/tmp` dir wiped after streaming or on error.

## 7. Forensic Analysis Methodology (`LOCKED`)
- Separate creator stance from factual truth (debunking/sarcasm/critique must not be scored as endorsing misinformation).
- Never infer sponsorship solely from brand mentions; require concrete evidence for undisclosed commercial relationships.
- Preserve uncertainty when sources are missing, conflicting, or unverified.
- Never invent citations, statistics, timestamps, or creator rankings.
- Top 500 `verityRank` (`#1–#500`) is global across the master dataset and must never re-index filtered subsets.

## 8. Design System (`LOCKED`)
- **Standard Audit Mode:** Archival Light Mode (`#F6F4EF` paper, `#FFFFFF` cards, `#111318` ink, subtle shadows). Zero global `dark:` toggles.
- **AI Tool Finder Mode:** Dedicated Dark Obsidian Studio (`#050608` canvas, `#1B1C20` matte graphite command capsule, `#090B0F` payload panel) scoped strictly to `toolFinderMode === true`.
- **Typography:** `Newsreader` (display serif, `tracking-[-0.03em]`), `Geist` (`400;500;600`, UI sans, `tracking-[-0.012em]`), `Geist Mono` (`400;500`, technical mono, `tabular-nums`).
- **Geometry:** Concentric `rounded-full` matte capsules (ChatGPT/Gemini style) elevated via soft surface contrast and diffused shadow rather than harsh grey borders.
- **Motion:** GPU-composited `transform`/`opacity` only, `prefers-reduced-motion` respected, `visibilitychange` + `IntersectionObserver` pauses on canvas/`rAF` loops.

## 9. Existing Tests & Verification Commands (`CURRENT`)
- Frontend build: `export PATH="$HOME/.local/node/bin:$PATH" && npm run build`
- Backend syntax: `backend/.venv/bin/python -m py_compile backend/*.py`
- Live provider & 429 failover suite: `backend/.venv/bin/python backend/test_providers.py`
- Health check: `curl -sf http://127.0.0.1:8000/health`
- Browser QA: `playwright-cli` at `1440×900` and `390×844` (Light + Tool Finder Dark).

## 10. Status Matrix
| Area | Status | Notes |
|---|---|---|
| Core Light Mode UI, Hero, Unified `#how-it-works`, Concentric Capsules | `CURRENT` | Active in `src/`. Title strictly `Verity`. |
| Tool Finder Dark Obsidian Widescreen Console | `CURRENT` | Strictly scoped to `toolFinderMode === true`; `ESC` / nav toggle exits cleanly. |
| Unified `PRO` / `FREE` Account Capsule & Dropdown | `CURRENT` | Shared `AccountControls` in `Header.jsx`. |
| `backend/test_providers.py` Live API Failover Suite | `UNVERIFIED` | Script present; not re-run in this documentation-only pass. |
| End-to-end 4-platform live audits, MP4 downloads, OTP email delivery | `UNVERIFIED` | Implemented in code; must be verified live before release. |
| Git repository initialization & commit history | `PENDING` | `.git` is not present in `/Users/sukhman/Documents/verity`. |
| Production deployment (HTTPS, persistent DB/logs volume, external uptime monitoring, strict prod CORS) | `PENDING` | Required before public launch. |
| Global Dark Mode toggle / `dark:*` classes | `DEPRECATED` | Permanently replaced by Light Audit Mode + scoped Tool Finder Dark Mode. |
| Facebook OAuth | `DEPRECATED` | Permanently removed from `oauth.py`, `main.py`, `database.py`, `AuthModal.jsx`, `Header.jsx`, `.env*`, and `verity.db`. Only `facebook.com` remains in `pipeline.py` Tool Finder domain blocklist. |
| Lenis smooth-scroll hijacking | `DEPRECATED` | Removed from `package.json` and `src/`; native 1:1 scroll restored. |
| `RealityScrollBridge` (`240vh` sticky bridge) | `DEPRECATED` | Removed; replaced by compact normal-flow `#how-it-works` section. |
| `gemini-2.5-flash` / `gemini-2.5-flash-lite` / `gemini-4-hydrogen` | `DEPRECATED` | Removed from `pipeline.py` candidates; replaced by `gemini-3.5-flash-lite` & `gemini-3.8-flash`. |
| Boxed `10×10` Tool Finder dot grid & polka-dot dark backdrop | `DEPRECATED` | Replaced by panoramic `SignalSieveVisual` + `ParticleWaveBackground` telemetry waves. |
| Redundant `AI Tool Finder Active · Exit` floating pill | `DEPRECATED` | Removed; navbar `[• Tool Finder]` and `ESC to exit` replace it. |

## 11. Known Gaps & Unresolved Notes
- **No `.git` directory:** Release-time secret/Git-history scanning cannot run until Git is initialized and version history exists.
- **`backend/pipeline.py` scale:** `~7,690` lines in one module; monitor carefully during edits and avoid unrelated refactors.
- **Unverified runtime behavior:** This document reflects static repository inspection on `2026-12-25` and does not assert that live upstream providers, OAuth callbacks, email relays, or all 4 platform extractors are currently healthy without running `verity-regression` / `test_providers.py`.
- **Google GSI local origin:** On `127.0.0.1:5173`, Google GSI logs an origin-allowlist `403` because local origin allowlisting targets `http://localhost:5173`.
