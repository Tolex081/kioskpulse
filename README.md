# KioskPulse

**Pay-per-unit billing for unattended kiosks over Fiber Network payment channels on Nervos CKB (testnet).**

A solar charging booth, smart locker or laundry machine bills the customer every few seconds while it delivers. Each interval is one **hold invoice** on the kiosk's Fiber node, paid with the meter reading attached in `custom_records` and settled in about 0.3 s, with near-zero fees. The invoice's preimage is `sha256(meter_record || nonce)`, so every line of the receipt proves both the payment and the delivery, and anyone can check it in their own browser.

- **Live demo:** https://kioskpulse.vercel.app ([kiosk screen](https://kioskpulse.vercel.app/kiosk/demo-solar-booth-1) · [customer page](https://kioskpulse.vercel.app/k/demo-solar-booth-1) · [operator console](https://kioskpulse.vercel.app/console)). The web app is on Vercel; the Fiber nodes and API run on the team's machine behind a tunnel, so the live data is there only while that machine is on (see [Hosting](#hosting)).
- **Code:** https://github.com/Tolex081/kioskpulse
- **Hackathon:** "Show Me the Use Case: Fiber Network Product Hackathon" (Nervos Community Catalyst), 4–18 Dec 2026
- **Docs:** [docs/TECHNICAL.md](docs/TECHNICAL.md) (how it uses Fiber and CKB; live vs simulated table) · [docs/SUBMISSION.md](docs/SUBMISSION.md) · [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) · [infra/DEPLOY.md](infra/DEPLOY.md) · [docs/PLAN.md](docs/PLAN.md) (plan and phase log)

> **What is real and what is not.** The two Fiber nodes, the payment channel, every invoice, payment, settlement and receipt are real, on CKB testnet. The **meter** and the **relay** are simulated (software standing in for hardware), and the **customer wallet is a custodial demo wallet**: a second Fiber node run by the backend. The UI labels all three wherever they appear. No smart contracts are deployed by this project; it uses Fiber's own scripts already on testnet.

## The problem

Unattended, low-value services are hard to charge for fairly:

- **Card fees eat small sales.** At about 3% + $0.30 per card transaction, a $0.25 phone charge costs more in fees ($0.3075) than it earns. Operators respond with minimum charges and flat prepaid blocks, so customers overpay for what they use.
- **Prepaid credit and tokens** (coins, cards, top-ups) lock the customer's money in one operator, need cash handling or a ledger, and give no proof of what was delivered.
- **Disputes have no evidence.** When a locker or a charger misbehaves, neither side can show what was paid for and what was delivered.

KioskPulse bills in **metered micro-invoices** (one interval-based hold invoice every 5 s by default) over a Fiber payment channel. Off-chain settlement is instant and the routing fee on the direct channel was **0** in every measured interval. The outlet runs only while the next interval is paid, so neither side is exposed for more than one interval.

## How it works

```
Customer wallet (fnn)                 Kiosk backend + kiosk fnn                 IoT daemon (simulated relay)
 channel to the kiosk (500 CKB) ─────► accepts, ChannelReady
 POST /api/sessions        ──────────► meter → record_i (33 bytes) , nonce_i
                                       preimage_i = sha256(record_i || nonce_i)
                                       new_invoice(payment_hash = sha256(preimage_i), hash_algorithm sha256)  ← hold invoice
 send_payment(invoice_i, custom_records {0x4b50: record_i}) ──►  get_invoice → Received (TLC held)
                                       settle_invoice(preimage_i)  ── signed "relay ON until paid_until" ──► relay ON
 … every 5 s with i+1 …
 POST /api/sessions/:id/stop ────────► cancel any unsettled invoice ── signed "relay OFF" ──────────────────► relay OFF
 receipt: [record_i, nonce_i, preimage_i, payment_hash_i]   verify: sha256(sha256(record||nonce)) == payment_hash
```

Details, the record layout, and the security model are in [docs/TECHNICAL.md](docs/TECHNICAL.md).

## The app

| Screen | URL | For |
|---|---|---|
| Kiosk screen | `/kiosk/demo-solar-booth-1` | the booth's tablet (landscape): QR code, outlet state, the running session, an operator-console overlay |
| Customer onboarding | `/k/demo-solar-booth-1` (the QR target) | the live kiosk node ID and channel state, the demo wallet explained, available balance, price, cap, Start |
| Live session | `/s/<session-id>` | Wh delivered, CKB spent, intervals paid, outlet state, one printed "repeat" per paid interval, the payment feed, Stop |
| Receipt | `/r/<session-id>` | every paid line with record, nonce, preimage and payment hash; **Verify in this browser** (Web Crypto) and JSON download |
| Operator console | `/console` | the live event stream (`GET /api/events`, SSE) plus node, channel, relay and session health |

The web app is an installable PWA (manifest, icons, a service worker that caches only the app shell, never `/api`).

## Run it from scratch

Requirements: **Node.js 26** (it runs the TypeScript files directly; no build step for the server), npm 11, git, and about 2,000 testnet CKB from the faucet (claimed by hand). Both platforms run the same npm scripts.

### Windows

```powershell
git clone <repo-url> kioskpulse; cd kioskpulse
npm install
npm run nodes:download   # fnn v0.10.1 Windows binary from the GitHub release, SHA-256 checked
npm run nodes:init       # .env from .env.example with random secrets; a new CKB key per node
npm run nodes:start      # both fnn nodes in the background (kiosk RPC 8227, customer RPC 8237, localhost only)
npm run nodes:status     # prints both ckt1… addresses and balances
```

### Linux / macOS (x86_64 Linux binary; on macOS use Docker or build fnn yourself)

```sh
git clone <repo-url> kioskpulse && cd kioskpulse
npm install
sh scripts/node-setup/download-fnn.sh   # fnn v0.10.1 Linux portable binary, SHA-256 checked
npm run nodes:init && npm run nodes:start && npm run nodes:status
```

### Then, on either platform

1. Claim testnet CKB at https://faucet.nervos.org/ for **both** printed addresses (~1,000 CKB each is comfortable; wait until each claim shows in the faucet's Claims list).
2. `npm run channel:open` connects the customer node to the kiosk and opens a 500 CKB channel; it is `ChannelReady` in about 1–2 minutes.
3. In three terminals: `npm run dev:server` (API on 127.0.0.1:3000), `npm run dev:daemon` (simulated relay), `npm run dev:web` (Vite on http://localhost:5173, proxies `/api`).
4. Open http://localhost:5173/kiosk/demo-solar-booth-1 and http://localhost:5173/k/demo-solar-booth-1 (on a phone on the same network, use the PC's LAN address instead of localhost, and run Vite with `npm run dev:web -- --host`).

Command-line alternatives: `npm run session:try -- --intervals 3` runs a real session through the API; `npm run receipt:verify -- <session-id> --payer` checks a receipt independently, including against the payer node.

### Tests and checks

```sh
npm test            # Vitest: billing core, RPC client, security, routes, daemon, web logic, and a LIVE 3-interval testnet session (skipped when the nodes are down)
npm run typecheck   # tsc 7, strict, all workspaces and scripts
npm run build       # production build of the PWA (apps/web/dist)
npm run load:pulse -- --streams 50 --pulses 200   # load test of the billing core with the simulated meter
```

## Environment variables

Copy `.env.example` to `.env` (`npm run nodes:init` does it and fills the secrets). `.env` and `node-data/` are git-ignored; never commit them.

| Variable | Default | Meaning |
|---|---|---|
| `KIOSK_FNN_RPC_URL` | `http://127.0.0.1:8227` | kiosk node JSON-RPC (must be localhost; the server refuses anything else) |
| `CUSTOMER_FNN_RPC_URL` | `http://127.0.0.1:8237` | demo custodial wallet node JSON-RPC (localhost only) |
| `FIBER_SECRET_KEY_PASSWORD` | random (init) | encrypts both nodes' CKB keys; losing it makes the keys unreadable |
| `CKB_RPC_URL` | `https://testnet.ckbapp.dev/` | CKB testnet RPC, used for on-chain balances and by the node configs |
| `SERVER_HOST` / `SERVER_PORT` | `127.0.0.1` / `3000` | API listen address |
| `TRUST_PROXY` | empty | `loopback` behind a reverse proxy on the same host, so per-IP limits see the client IP |
| `DATABASE_PATH` | `./data/kioskpulse.sqlite` | SQLite file (relative to the repo root) |
| `DAEMON_HMAC_SECRET` | random (init) | 32+ characters; signs every server ↔ IoT daemon message |
| `SESSION_MAX_SHANNONS` | `50000000000` (500 CKB) | global per-session spend cap; also the channel funding amount used by `channel:open` |
| `SESSION_MAX_SECONDS` | `600` | a session stops by itself after this long (`time_limit`) |
| `INTERVAL_SECONDS` | `5` | metering interval of the seeded demo kiosk |
| `INVOICE_RATE_LIMIT_PER_MIN` | `30` | hold invoices per minute, per session and per client IP |
| `PAYMENT_GRACE_SECONDS` | `15` | time for an interval payment to be held before the session stops |
| `FIBER_CURRENCY` | `Fibt` | invoice currency (`Fibt` = testnet) |
| `PUBLIC_WEB_ORIGIN` | `http://localhost:5173` | public origin of the web app |
| `DAEMON_SERVER_URL` / `DAEMON_KIOSK_ID` | `http://127.0.0.1:3000` / `demo-solar-booth-1` | which server and kiosk the daemon drives the relay for |

## Testnet nodes and channel

| | Value |
|---|---|
| Network | CKB testnet (Fiber testnet config, fnn v0.10.1) |
| Kiosk node ID | `027979de1ce5e5f7a2d7e23c4b6497c1e5bcb0533d34d775c1c6c96fbfe28d5d21` |
| Customer (demo custodial wallet) node ID | `03ce8489150ebce5450a5adc017aec2a80b133c8b0db1f1d7fe6492b4ae1ef4735` |
| Channel | `0x804e29cd78b3e7639e9c5b44a2ade30bb9d7d27155b189007f706d86512bd193`, 500 CKB funded by the customer, `ChannelReady` since 17 Dec 2026 |
| Kiosk CKB address | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqf7a59fmhrgxvrcl4waxhegfnwxjhf6mkqzkdlvs` |
| Customer CKB address | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdswj6gph2dchl7g6lyvqnek69weq665mqdtzulq` |
| Contracts deployed | none (Fiber's FundingLock and CommitmentLock scripts are already deployed on testnet) |

These nodes and this channel back the live demo at https://kioskpulse.vercel.app. A VPS deployment would get its own nodes and channel, or move these (see [infra/DEPLOY.md](infra/DEPLOY.md); never run the same node keys in two places).

## Hosting

**Live now: Vercel for the web app, the API behind a tunnel.** Vercel cannot run the backend (two always-on fnn nodes with P2P, SQLite, long-lived streams, the IoT daemon), so it hosts only the static PWA and rewrites `/api/*` to the KioskPulse API, which runs on the team's machine next to the nodes and is reached through a Cloudflare quick tunnel. fnn RPC never leaves localhost; `/api/daemon/*` is blocked on Vercel and refused by the server for any proxied request.

```sh
npm run nodes:start   # the two fnn nodes, once per boot
npm run live:start    # API + IoT daemon + Cloudflare quick tunnel (detached, logs in node-data/logs/), then redeploys Vercel with the new tunnel URL
npm run live:stop     # stops what live:start started (not the nodes)
# by hand instead: cloudflared tunnel --protocol http2 --url http://127.0.0.1:3000, then npm run deploy:vercel -- --api https://<random>.trycloudflare.com
```

Limits of this setup: the demo works only while that machine, the nodes and the tunnel are running (after a reboot or sleep: `npm run nodes:start` then `npm run live:start`); a quick tunnel gets a new URL each time it starts (re-run `deploy:vercel` with it); quick tunnels and Vercel rewrites buffer Server-Sent Events, so the operator console falls back to polling `/api/events/log` ("Live · polling"). Visitors share the rate limits, because requests reach the API through the proxies. A few percent of requests through Vercel and the tunnel fail with a quick 502; the web app retries reads and Stop once, and pages keep their last data while polling.

**For a permanent deployment: Docker on a Linux VPS.** [infra/docker-compose.yml](infra/docker-compose.yml) runs both fnn nodes, the API, the IoT daemon and Caddy (HTTPS, static PWA, `/api` proxy). Only ports 80/443 and the kiosk's Fiber P2P port are published; fnn RPC stays on localhost. The images build and start (checked with Docker Desktop on 17 Dec 2026); no VPS exists yet. Step by step: [infra/DEPLOY.md](infra/DEPLOY.md).

A server restart ends a running session safely (open invoice cancelled, relay off, settled lines kept on the receipt) rather than resuming it; the production server runs without file watching, restarts automatically, and stops sessions cleanly on SIGTERM.

## Repository

```
apps/server   Fastify API: Fiber RPC client (zod-validated), billing core, interval loop, receipts, SSE, security
apps/daemon   IoT daemon: HMAC-signed relay commands → relay interface (simulated relay today)
apps/web      React 19 + Vite 8 + Tailwind 4 PWA
scripts       node setup, channel opening, session runner, receipt checker, load test, icon renderer
infra         fnn configs, Dockerfile, docker-compose, Caddyfile, deploy notes
docs          plan and phase log, technical breakdown, submission, demo script
```

Stack: fnn v0.10.1 · Node 26 · TypeScript (strict) · Fastify 5 + zod 4 · React 19 + Vite 8 + Tailwind 4 · SQLite (`node:sqlite`) · Vitest 5 · `qrcode` for the kiosk QR.

## Licence

No licence is granted: the code is public to read and review (for example by the hackathon judges), but all rights are reserved.
