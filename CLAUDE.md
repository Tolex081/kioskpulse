# KioskPulse

Pay-per-unit billing for unattended kiosks (solar charging booths, smart lockers, vending/laundry; EV charging is a later market) over Fiber Network channels on Nervos CKB testnet. The kiosk issues one hold invoice per metering interval; the customer node pays it with the meter reading in `custom_records`; the invoice preimage is `sha256(record || nonce)`, so every receipt line proves payment and delivery. Hackathon: "Show Me the Use Case: Fiber Network Product Hackathon", window 4–18 Dec 2026.

Full plan, data model, env vars and phase log: `docs/PLAN.md`. Product/design truth: `PRODUCT.md`. Docs for judges: `README.md`, `docs/TECHNICAL.md`, `docs/SUBMISSION.md`, `docs/DEMO_SCRIPT.md`. Read it at the start of every session and update its Phase log at the end.

## Stack
fnn v0.10.1 (JSON-RPC :8227) · Node 26 · TypeScript strict · Fastify 5 + zod 4 · React 19 + Vite 8 + Tailwind 4 (PWA) · SQLite via `node:sqlite` · Vitest 5 · npm workspaces (`apps/web`, `apps/server`, `apps/daemon`).

## Commands
Keep current. Node 26 runs the `.ts` files directly (type stripping): no build step for server/scripts.
- install: `npm install`
- run: `npm run dev:server` (API on 127.0.0.1:3000) · `npm run dev:daemon` (IoT daemon, SIMULATED relay) · `npm run dev:web` (Vite on :5173, proxies `/api`)
- test: `npm test` (Vitest, all workspaces + scripts; includes a LIVE testnet session test that skips when the nodes are down)
- lint/typecheck: `npm run typecheck` (tsc 7, strict; no separate linter yet)
- build web: `npm run build`
- Fiber nodes: `npm run nodes:download` (Windows) · `nodes:init` · `nodes:start` · `nodes:status` · `nodes:stop` — see `scripts/node-setup/README.md`
- channel + spike: `npm run channel:open` · `npm run spike:custom-records`
- real session via the API: `npm run session:try -- --intervals 3` · check a receipt: `npm run receipt:verify -- <session-id> --payer`
- load test (billing core, simulated meter): `npm run load:pulse -- --streams 50 --pulses 200`
- web: kiosk `/kiosk/demo-solar-booth-1`, customer `/k/demo-solar-booth-1`, session `/s/:id`, receipt `/r/:id`, console `/console`. Stopping a session needs the stop token from `POST /api/sessions` in header `x-stop-token` (the browser keeps it in localStorage).
- PWA icons: `node scripts/make-icons.ts` (renders `apps/web/public/icon-*.png`)
- hosting: `docker compose -f infra/docker-compose.yml up -d --build` on a VPS, with `infra/production.env` (see `infra/DEPLOY.md`; never run the same node keys in two places)
- live demo: PWA on Vercel, API through a tunnel: `npm run start -w @kioskpulse/server`, `npm run start -w @kioskpulse/daemon`, `node-data/bin/cloudflared-2026.12.1/cloudflared.exe tunnel --protocol http2 --url http://127.0.0.1:3000`, then `npm run deploy:vercel -- --api https://<tunnel-host>` (new tunnel URL = redeploy). Repo: github.com/Tolex081/kioskpulse (private; judges invited as collaborators).
- new env in Phase 3: `SESSION_MAX_SECONDS` (auto-stop), `TRUST_PROXY=loopback` behind Caddy
- Imports between TS files use the `.ts` extension; only erasable TS syntax (no enums, no parameter properties).

## Rules
- Working MVP, not mock screens: every visible feature works end to end on real data paths. Anything simulated (relay, meter) is labelled as such in UI and docs.
- Only real libraries and real Fiber RPC methods; check docs (v0.10.1 `crates/fiber-lib/src/rpc/README.md`) before using one. No invented endpoints.
- Secrets (fnn keys, passwords, HMAC secrets) never in client code or the repo; `.env` and node data dirs are git-ignored.
- Small verifiable steps; project stays runnable. After each task run the app and tests and fix failures.
- Every screen handles loading, empty and error states. Validate input at every boundary (forms, API routes, RPC responses via zod).
- Small, well-named functions. Tests for core logic (invoice/preimage/record, rate limits, caps).
- Security: invoice rate limiting, per-session spend cap, HMAC-signed server↔daemon messages, fnn RPC on localhost only.
- Demo data only when seeded on purpose and labelled as demo.
- Ask before adding a dependency or paid service not listed in `docs/PLAN.md`.
- Wording: "metered micro-invoices" / "interval-based hold invoices", "near-zero fees" — never "streaming primitive" or "fee-less".
- End each phase with a short report (works now / how to try / what's left), update the Phase log, and commit.
