# AVBP foundation

AVBP is an Indonesian-language banking kiosk demo backed by a modular API and a separate AI service. It does not implement banking operations, transactions, real banking integrations, or external LLM calls.

## Requirements

- Node.js 24 LTS and Corepack
- Python 3.13 and uv
- MongoDB Atlas or an institution-approved managed MongoDB deployment
- Docker with Colima on macOS for local Redis

## Setup

1. Enable Corepack shims and activate the repository-pinned pnpm version: `corepack enable && corepack prepare pnpm@12.29.0 --activate`.
2. Create a Python environment: `cd services/ai-service && uv venv --python 3.13 && uv sync`.
3. From repository root, install JavaScript dependencies and create `pnpm-lock.yaml`: `pnpm install`.
4. Keep the online URI in ignored `.env` under `MONGO`; never overwrite an existing `.env`. For a fresh checkout only, copy `.env.example` when `.env` does not exist, then fill its placeholders. Keep `REDIS_PASSWORD` local.
5. Put `AI_SERVICE_TOKEN` and `TENANT_CONTEXT_SECRET` (each at least 32 random characters) in ignored `.env.local`, not in the existing `.env`. Generate them without printing with: `umask 077; printf 'AI_SERVICE_TOKEN=%s\nTENANT_CONTEXT_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env.local`.
6. Start Colima (`colima start`) and local Redis: `docker compose --env-file .env -f infra/compose/compose.yaml up -d`.
7. Run kiosk: `pnpm dev:kiosk`; API: `pnpm dev:api`; AI service from its folder: `uv run --env-file ../../.env --env-file ../../.env.local uvicorn app.main:app --host 0.0.0.0 --port 8000`.

## Kiosk demo

Open `http://localhost:5173`. By default, Vite proxies `/v1` and `/health` to the local API. Without a trusted host-provided tenant token, the kiosk clearly labels itself as a local demo and uses deterministic browser-side sample answers. For API-backed conversations, the kiosk host must set `window.AVBP_CONFIG.tenantToken` to a short-lived signed tenant-context token before loading the app. Set `VITE_API_BASE_URL` at build time to the public API origin for deployment, and configure that API's `KIOSK_ALLOWED_ORIGINS` to allow the deployed kiosk origin. Never put internal service credentials in `VITE_` variables.

## Prepare a public Vercel demo

The repository-root `vercel.json` configures the Vite framework preset, installs the pnpm workspace from the repository root, builds only `@avbp/kiosk-web`, serves `apps/kiosk-web/dist`, and rewrites SPA paths to `index.html`. In Vercel, import this repository and keep **Root Directory** at the repository root so the workspace manifest and lockfile remain available. The checked-in configuration supplies these values:

- Framework preset: **Vite**
- Install command: `pnpm install --frozen-lockfile`
- Build command: `pnpm --filter @avbp/kiosk-web build`
- Output directory: `apps/kiosk-web/dist`

For a backend-independent public demo, configure no Vercel environment variables and do not inject `window.AVBP_CONFIG.tenantToken`. The kiosk then uses deterministic local mock responses and does not require the API, AI service, MongoDB, or Redis. Keep `VITE_API_BASE_URL` empty or unset. If the app has a trusted tenant token and the API is unavailable, it displays an error and stays in API mode; it does not silently switch to local demo mode.

API mode is optional and requires an independently operated public API, its origin in `VITE_API_BASE_URL` at build time, an API CORS allowlist for the Vercel origin, and a trusted host integration that supplies a short-lived tenant-context token at runtime. The Vercel static frontend does not deploy or proxy the API or AI service. Do not put bearer tokens, tenant signing secrets, MongoDB URIs, Redis credentials, or other private values in Vercel `VITE_` variables: Vite bundles these public variables into browser assets. Never hardcode a tenant token in `window.AVBP_CONFIG`.

### Presence detection development page

While running Vite locally, open `http://localhost:5173/dev/presence` or use the development link on the kiosk welcome screen. The page requests camera access only after **Mulai kamera** is pressed. Webcam frames are transferred to a local Web Worker for MediaPipe Object Detector inference; frames and images are not uploaded or stored. The Vite development server serves the WASM files from the lockfile-pinned MediaPipe package on the same origin. It fetches the EfficientDet-Lite0 float32 model from a pinned LiteRT Community revision, verifies its size and SHA-256, then caches it in memory; the model binary is not vendored in this repository. The mirror's model card documents Apache-2.0 licensing and provenance to the byte-identical Google MediaPipe artifact. MediaPipe documents that its APIs send usage/performance metrics to Google; those metrics are separate from camera frames. Use the displayed privacy note when evaluating this development feature. Camera access requires a secure context such as HTTPS or localhost. Enable **Otomatis** to speak one Indonesian greeting after a stable interaction-zone entry; browser `SpeechSynthesis` prefers an `id-ID` voice and falls back to the browser's default voice if none is available. The development page provides mute, stop, and reset controls. Audio uses browser speech synthesis only; no microphone, speech recognition, external TTS, face recognition, or identity tracking is used. Proximity labels use bounding-box size as a relative heuristic and do not measure physical distance.

### Voice input and spoken responses

The conversation screen starts by speaking AVA's greeting, then reads assistant replies with browser `SpeechSynthesis` when available. Visitors can interrupt playback by starting voice input, mute speech, or stop playback. Voice input requests microphone access only after **Mulai mendengarkan** is pressed. It uses `SpeechRecognition` or `webkitSpeechRecognition` with `lang = id-ID` and requires `processLocally = true`; browsers that cannot guarantee on-device processing are rejected without a cloud fallback. The browser must also have a local Indonesian recognition pack available. Browser and operating-system support varies; see [MDN SpeechRecognition compatibility and local-processing notes](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) and [processLocally](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally). AVBP does not store raw audio. After recognition, the visitor reviews the text and chooses **Kirim transkrip**; only that text uses the existing conversation flow (API mode through Node API, or the deterministic local demo). The browser's speech engine and local language pack are managed by the browser/vendor; AVBP requires local recognition and does not send audio to an unapproved recognition service.

The API connects to online MongoDB at startup using `MONGO`. The AI service reads the same environment variable for PyMongo. Health routes do not return connection details. Review the target database and index plan before running `pnpm --filter @avbp/api db:indexes`.

## Checks

- `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check`
- `pnpm test` runs API and AI unit/security tests; `pnpm --filter @avbp/api test:integration` checks the live local API-to-AI path using in-memory fixtures.
- `curl http://localhost:3000/health` and `curl http://localhost:8000/health`
- `docker compose --env-file .env -f infra/compose/compose.yaml ps` checks local Redis.
- Verify online MongoDB access only under the institution-approved network and credential policy. Do not print connection URIs in logs or terminal output.
- Redis `PING` can be checked after Compose reports healthy.

## Architecture notes

See `docs/architecture/overview.md`, `docs/architecture/database-design.md`, and `docs/architecture/openapi.yaml`. Online MongoDB is primary; local Redis is cache/ephemeral state. Repository access is tenant-scoped. No core banking database or transaction execution is part of AVBP.
