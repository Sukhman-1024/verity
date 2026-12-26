# Verity — Project Constitution (`GEMINI.md`)

Always consult `docs/VERITY_CONTEXT.md` before making major architectural, schema, pipeline, or UI changes.

## Environment & Development URLs
- **Repository:** `/Users/sukhman/Documents/verity` (not yet a Git repository as of `2026-12-25`).
- **Frontend:** React 18 + Vite 7 + Tailwind CSS 3 (`npm run dev -- --host 127.0.0.1 --port 5173` → `http://127.0.0.1:5173` / `http://localhost:5173`; build with `export PATH="$HOME/.local/node/bin:$PATH" && npm run build`).
  - Use `http://localhost:5173` when testing Google GSI or GitHub OAuth locally (`BACKEND_PUBLIC_URL=http://localhost:8000`).
- **Backend:** FastAPI + Uvicorn + Python 3.12 (`backend/.venv/bin/python -m uvicorn main:app --reload --reload-exclude "*.db*" --reload-exclude "logs/*" --host 127.0.0.1 --port 8000` → `http://127.0.0.1:8000`).
  - **Always** pass `--reload-exclude "*.db*" --reload-exclude "logs/*"` to prevent DB/log writes from restarting Uvicorn mid-request.
- **Health endpoint:** `GET http://127.0.0.1:8000/health`.
- **Private admin monitor:** `/admin/monitor` (hidden; zero public links; locked behind `X-Admin-Key` header in `sessionStorage` only).

## Architecture Snapshot
- **Frontend (`src/`):** `App.jsx` orchestrates landing hero (`HaloArchHero.jsx`), audit input (`SmartInputCard.jsx`), merged research + demo section (`EvidenceBrief.jsx` + `VerificationBrief.jsx`), lazy-loaded results (`AuditDashboard.jsx`), Tool Finder dark studio (`SignalSieveVisual.jsx`, `ParticleWaveBackground.jsx`, `ToolFinderScanner.jsx`, `ToolFinderCard.jsx`), and modals (`AuthModal`, `CreatorsIndexModal`, `AuditHistoryModal`, `ProUpgradeModal`, `AdminMonitor`).
- **Backend (`backend/`):** `main.py` (FastAPI routes, rate limits, job orchestration), `pipeline.py` (4-platform extraction, media handling, AI failover, AI Tool Finder), `database.py` (hardened SQLite WAL persistence), `security.py` (AES-256-GCM, Argon2id, HMAC blind indexes, JWT, SSRF guard), `oauth.py` (GitHub OAuth 2.0 + PKCE), `email_service.py` (OTP relay), `monitor.py` (append-only activity/error telemetry).
- **Existing global security skill:** `~/.gemini/config/skills/security-audit/SKILL.md` (do not duplicate or overwrite).

## Design & Product Locks
- **Standard Audit Mode (`toolFinderMode === false`):** Archival Light Mode (`#F6F4EF` paper, `#FFFFFF` cards, `#111318` ink). Never add global Tailwind `dark:` toggles.
- **AI Tool Finder Mode (`toolFinderMode === true`):** Dedicated dark obsidian studio (`#050608`) strictly scoped to `toolFinderMode === true`, keeping Light Mode untouched.
- **Typography:** `Newsreader` (display serif), `Geist` (UI sans), `Geist Mono` (technical mono, `tabular-nums`).
- **Geometry:** Concentric `rounded-full` matte capsules with soft surface elevation and minimal borders.
- **Product integrity:**
  - Separate creator stance from factual truth (never penalize accurate debunkers).
  - Never infer sponsorship solely from brand mentions; require evidence for undisclosed commercial relationships.
  - Preserve uncertainty when claims cannot be verified.
  - Never invent citations, statistics, or creator rankings.
  - Content authenticity auditing and Tool Finder resource extraction are distinct user journeys.
- **No unapproved global redesigns:** Never globally restyle or alter unrelated sections without explicit user approval.

## Non-Negotiable Safety & Security Locks
- **Database safety:** Create a timestamped backup of `backend/verity.db` (`0o600`) **before** any schema change or DB mutation. Never wipe or alter existing verified users (especially the existing verified Pro account) or audit history.
- **Parameterized SQL only:** Always use `?` placeholders in SQLite queries (never f-strings or string interpolation).
- **Append-only logs:** Never truncate, rewrite, clear, or delete lines in `backend/logs/verity_monitor.log`.
- **Zero secret leakage:** Never read/print `.env` contents, API keys, `ADMIN_API_KEY`, OAuth secrets, passwords, OTPs, JWTs, or unmasked emails in terminal output, code, or logs.
- **Zero disk bloat:** Never store raw video/audio/image bytes in SQLite; extract media only to isolated `/tmp` dirs and wipe inside `finally`.
- **SSRF protection:** Enforce `https://` allowlists and reject loopback/private IPs for outbound media/profile fetches.
- **Minimal scope:** Edit only the files and behavior requested; do not restart `vite` or `uvicorn` unless required.

## Engineering Discipline & Verification
- **Evidence before claims:** Separate confirmed facts, hypotheses, unverified claims, and known bugs. Never claim a fix or feature works without fresh runtime evidence (build output, HTTP check, log line, or browser check).
- **No invented diagnoses:** Reproduce and inspect actual code/logs/network responses before proposing a root cause.
- **Frontend verification:** `export PATH="$HOME/.local/node/bin:$PATH" && npm run build`, plus `playwright-cli` checks at `1440×900` and `390×844` when UI changes.
- **Backend verification:** `backend/.venv/bin/python -m py_compile backend/*.py`, plus targeted endpoint/unit checks (use temporary DB copies for destructive tests).
- **Project specialist skills (`.agents/skills/`):**
  - `verity-debug` — root-cause debugging and evidence-backed fixes.
  - `verity-ui-review` — live browser visual/motion/responsive review.
  - `verity-regression` — end-to-end regression suite across core journeys.
  - `verity-ai-evaluation` — golden audit quality, stance, promo, and citation evals.
  - `verity-release-check` — pre-deployment readiness checklist (paired with global `security-audit`).
