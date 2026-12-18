# KioskPulse — pre-build plan (Phase 0)

Status: Phases 0–3 done. Live demo at https://kioskpulse.vercel.app (PWA on Vercel, API and nodes on the team's machine via a Cloudflare tunnel); public repo github.com/Tolex081/kioskpulse. Left for the user: video, prose rewrite, team details, keeping the backend up during judging (or a VPS), submission. Each build phase runs in its own Claude Code session; this file plus `CLAUDE.md` is the hand-off between them. Update the "Phase log" at the bottom when a phase ends.

## 1. Product in five sentences

KioskPulse lets an unattended kiosk (a solar charging booth, a smart locker, a laundry or vending terminal) bill a customer per unit of service as it is delivered, over Fiber Network payment channels on Nervos CKB. The customer scans the kiosk's QR code, opens a channel to the kiosk's Fiber node, presses Start, and pays in small metered micro-invoices every few seconds while the service runs. Each micro-payment carries the kiosk's meter reading in Fiber `custom_records`, and each invoice's preimage is derived from that reading, so the receipt proves both payment and delivery. When the customer presses Stop (or funds run out) the last invoice settles and the relay switches off; fees are near-zero off-chain routing fees rather than card minimums. Operators get real-time settlement with no chargebacks; customers get a verifiable per-unit receipt.

**Positioning (revised from the brief, per judge feedback):** the flagship is **metered energy and access kiosks in emerging markets** (solar charging/battery-swap booths, smart lockers). EV charging is an expansion market, not the lead, because the hackathon brief already links an EV-charging Fiber demo. Language: "metered micro-invoices" / "interval-based hold invoices", never "streaming primitive"; "near-zero / sub-cent fees", never "fee-less".

## 2. MUST features to build

1. **Fiber channel setup** — guided onboarding: show kiosk node ID, connect peer, open channel with a session max cap, wait for `ChannelReady`.
2. **Metered micro-invoices** — while a session runs, the kiosk issues one hold invoice per interval (default 5 s) and the customer node pays it; the relay stays on only while the next interval is paid.
3. **Custom-record telemetry** — each payment carries a signed meter record (`session_id, seq, Wh_delivered, ts`) in `custom_records`; each hold invoice's preimage = `sha256(record || nonce)`, so `sha256(preimage) == payment_hash` binds telemetry to settlement.
4. SHOULD: **Instant session termination** — Stop settles the last interval, cancels any open invoice, issues the receipt; optional cooperative `shutdown_channel`.

## 3. How a session works (technically precise version)

```
Customer node                         Kiosk backend + kiosk fnn               IoT daemon (simulated relay)
 open_channel(kiosk_pubkey, cap) ───►  auto-accept / accept_channel
 POST /sessions/start          ───►  meter.read() → record_0, nonce_0
                                      preimage_0 = sha256(record_0||nonce_0)
                                      new_invoice(amount, payment_hash=sha256(preimage_0))   ← hold invoice
                               ◄───   invoice_0
 send_payment(invoice_0, custom_records{0x4b50: record_0})
                                      get_invoice → status Received (TLC held)
                                      settle_invoice(hash_0, preimage_0) ───────────► relay ON for interval
 … repeat every interval with seq+1 …
 POST /sessions/:id/stop       ───►  settle last, cancel_invoice on any Open one ───► relay OFF
                               ◄───   receipt: [record_i, nonce_i, preimage_i, payment_hash_i]
```

Anyone can check a receipt line by recomputing `sha256(sha256(record||nonce)) == payment_hash`.

**As built in Phase 2 (`apps/server/src/sessions/service.ts`):**
- **Prepaid intervals.** At the start of interval *i* the (simulated) meter reads the present power draw and allots the energy that load uses over the interval; that amount is invoiced, and the relay powers the outlet for the interval only once the invoice is settled. The next invoice goes out `min(interval/2, 2 s)` before the paid window ends, so the relay stays on without gaps while payments keep coming.
- **Record v1** (`billing/records.ts`), 33 bytes big-endian, custom record type `0x4b50`: `version u8 (=1) | session_id 16 (UUID) | seq u32 | energy_mwh u32 | ts_ms u64`. Integers only (milli-Wh), so the bytes are exact.
- **Price** = `ceil(energy_mwh × tariff_shannons_per_wh / 1000)` shannons.
- **Late or failed payment:** if the customer's payment is not held within `PAYMENT_GRACE_SECONDS`, or `send_payment` fails, the kiosk cancels the invoice (`cancel_invoice`), sends relay OFF and ends the session as `failed`. The daemon also switches off by itself 1.5 s after `paid_until` if no newer settled interval extends it, so the relay never runs unpaid even if the server link is down.
- **Stop** cancels any interval not yet settled (its energy was not delivered, so the held funds go back to the customer). Settled intervals are final; the receipt lists them, plus the not-billed ones by hash and status only (their nonce and preimage are never disclosed).
- **After settle**, the kiosk asks the payer's node (`get_payment`) whether it is `Success` with the same preimage and the same record in `custom_records`, and stores `payer_confirmed` and the routing fee per line. Fiber v0.10.1 exposes `custom_records` on the **payer's** `send_payment`/`get_payment` result, not on the receiver's `get_invoice`; the preimage commitment is what makes the kiosk side verifiable.

### 3a. custom_records: where they are visible (Phase 1 findings)

- **Hash algorithm (confirmed live):** `new_invoice` defaults to `hash_algorithm: ckb_hash` (blake2b). The receipt scheme needs `sha256(preimage) == payment_hash`, so every interval invoice must pass `hash_algorithm: "sha256"`. A hold invoice created that way reports `{"hash_algorithm":"sha256"}` in `invoice.data.attrs`.
- **Receiver side (from the v0.10.1 source, `crates/fiber-lib/src/fiber/channel.rs` ~L2147-2170):** when the final-hop TLC arrives, fnn writes the onion's `custom_records` to its store (`insert_payment_custom_records`) **only if it already has the preimage** (regular invoice or keysend). For a hold invoice the preimage is unknown at that moment, so the records are not stored. No v0.10.1 RPC reads that store on the receiving side either: `get_invoice` returns only `invoice_address`, `invoice`, `status`, and `get_payment` reads the payer's payment session. **Result: the kiosk cannot read the customer's custom_records through RPC.**
- **Live spike, 17 Dec 2026 (`npm run spike:custom-records`, run twice, fnn 0.10.1 testnet, direct channel `0x804e29cd…bd193`):** confirmed.
  - Receiver `get_invoice` in both `Received` (TLC held) and `Paid` has only `invoice_address`, `invoice` and `status`. No `custom_records` field, and the record bytes appear nowhere. The held TLC in the kiosk's `list_channels.pending_tlcs` carries no records either.
  - Payer `send_payment` (status `Created`) and `get_payment` (`Inflight`, then `Success`) return `custom_records: {"0x4b50": "0x…"}` with exactly the bytes sent.
  - After `settle_invoice` the payer's `get_payment.payment_preimage` equals the kiosk's preimage, and `sha256(preimage) == payment_hash` holds. Direct-channel fee was 0.
  - `settle_invoice` returns `{}` (not `null`); `connect_peer`/`shutdown_channel` return `null`. A hold invoice goes `Open → Received → Paid` on the kiosk; the payment goes `Created → Inflight → Success` on the customer.
  - Recorded responses are in `apps/server/src/fiber/__fixtures__/` and drive `rpc.test.ts`.
- **Channel reserve (live):** a channel funded with 500 CKB by the customer shows `local_balance` 400 CKB. About 100 CKB per side is locked as cell capacity, and the kiosk's 100 CKB auto-accept contribution shows as balance 0. Phase 2 caps spend at the channel's `local_balance`, not at `SESSION_MAX_SHANNONS`.
- **Payer side:** `send_payment` and `get_payment` return `custom_records` from the payer's own session (`session.request.custom_records`), i.e. what the customer attached.
- **Design consequence for Phase 2:** the kiosk is the source of truth for each record. It builds `record_i`, keeps `record_i`/`nonce_i`/`preimage_i` in SQLite and commits to them through `payment_hash_i = sha256(sha256(record_i||nonce_i))` in the hold invoice. The customer echoes `record_i` in `custom_records` (visible in its own `get_payment`), and settlement reveals `preimage_i` to the payer (`get_payment.payment_preimage`). The receipt verifies from either side without the kiosk reading the payer's records.

## 4. Assumptions (proceeding unless told otherwise)

- **Chain:** CKB **testnet**, Fiber testnet config (public CKB RPC, Fiber bootnodes). Funds come from the CKB testnet faucet — the user claims them by hand (faucet has a captcha).
- **"Fiber-compatible browser extension"** does not exist as a product. Customer node options are in open question Q2.
- **Hardware:** the relay is simulated (on-screen relay + console overlay + Node "pulse" script). A real USB/GPIO relay is optional and stays behind the same daemon interface. The brief's Python load script becomes a Node script (Python is not installed here); same behaviour.
- **Prices:** demo tariff in shannons per Wh, seeded and labelled as demo data.
- **Platform:** fnn runs from the official `x86_64-windows` release binary locally; the hosted demo runs the Linux binary in Docker.
- **Testing strategy kept:** unit tests for invoice/preimage/record logic, simulated pulse load test, integration test against two live testnet nodes.

## 5. Decisions and open questions

- Q1 Deadline — **decided (17 Dec):** the user has more time than the brief's 18 Dec date. Build the full blueprint scope: MUSTs first, then the SHOULD (session termination), then extras. Physical relay stays behind the daemon's relay interface and is built only if hardware is available.
- Q2 Customer node — **decided:** a second `fnn` run by the backend acts as a demo customer wallet, labelled custodial in UI and docs. In-browser `@nervosnetwork/fiber-js` is not in scope.
- Q3 Storage — **decided:** SQLite via Node's built-in `node:sqlite`. No PostgreSQL or Redis.
- Q4 Hosting — **decided (17 Dec):** Docker on a Linux VPS the user provides (Caddy for HTTPS, fnn RPC never published). Team name and members are still open (TODO in `docs/SUBMISSION.md`).
- Q5 Repo and AI — **decided (17 Dec):** private GitHub repository, the user invites the judges; the submission claims the AI-assistance allowance.
- Q6 Dependencies — **decided (17 Dec):** `qrcode` (+ `@types/qrcode`) approved for the kiosk QR. Testing Library/jsdom and Playwright were not approved: UI logic is tested as pure functions and the browser journey is run by hand.

## 6. Stack (versions checked 17 Dec 2026)

| Piece | Choice | Pinned |
|---|---|---|
| Fiber node | `fnn` official release | **v0.10.1** (stable; v0.11.0-rc2 is an RC, not used) |
| Fiber RPC | JSON-RPC 2.0 on `127.0.0.1:8227`: `node_info`, `connect_peer`, `open_channel`, `list_channels`, `new_invoice` (hold via `payment_hash`), `get_invoice`, `settle_invoice`, `cancel_invoice`, `send_payment` (+`custom_records`), `get_payment`, `shutdown_channel` | per v0.10.1 `crates/fiber-lib/src/rpc/README.md` |
| In-browser Fiber (if Q2 = browser) | `@nervosnetwork/fiber-js` | 0.10.1 |
| CKB wallet connect (address display / faucet link) | `@ckb-ccc/connector-react` | 2.3.2 |
| Runtime | Node.js | 26.x (installed: 26.15.0) |
| Backend | Fastify + zod | 5.12.10 / 4.6.7 |
| Frontend | React + Vite + Tailwind (`@tailwindcss/vite`), PWA manifest | 19.3.1 / 8.4.4 / 4.3.5 |
| Storage | `node:sqlite` (Q3 default) — or `pg` 8.23.1 + `ioredis` 6.2.0 | built-in |
| Tests | Vitest | 5.1.2 |
| Language | TypeScript, strict | **7.0.2** (checked in Phase 1: `tsc` typechecks all workspaces and catches errors; Vite 8 and Vitest 5 transform TS themselves and never load the TS compiler API, so TS 7 works with both) |
| Workspaces | npm workspaces (pnpm not installed) | npm 11 |
| Dev-only additions (approved 17 Dec) | `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`, `@types/node` | 6.3.1 / 19.3.4 / 19.3.0 / 26.6.12 |
| Running `.ts` | Node 26 type stripping (`node file.ts`); no tsx/ts-node, no server build step | built-in |

New dependencies beyond this table need the user's OK.

## 7. Repository layout

```
kioskpulse/
  CLAUDE.md
  README.md                     # Phase 3
  .env.example
  package.json                  # npm workspaces
  apps/
    web/                        # React PWA: kiosk screen + customer flow
      src/pages/{Scan,Onboard,Session,Receipt,OperatorConsole}.tsx
      src/lib/{api.ts,fiberClient.ts}
    server/                     # Fastify API (kiosk backend)
      src/fiber/rpc.ts          # typed JSON-RPC client, zod-validated responses
      src/billing/{meter.ts,interval.ts,preimage.ts,records.ts}
      src/sessions/{routes.ts,service.ts,receipt.ts,events.ts}
      src/db/{schema.sql,repo.ts,seed.ts}
      src/security/{rateLimit.ts,hmac.ts}
      src/iot/hub.ts            # server side of the signed daemon link
    daemon/                     # IoT service daemon: signed relay commands, drives the relay
      src/{relay.ts,controller.ts,watcher.ts,daemon.ts,index.ts}
  scripts/
    pulse-load.ts               # simulated meter / load test
    try-session.ts  verify-receipt.ts  lib/receipt-verify.ts
    node-setup/                 # fnn download, config, key init (Windows + Linux)
  infra/
    docker-compose.yml          # fnn (kiosk) [+ fnn customer] + server for hosting
    fnn/{kiosk,customer}/config.yml
  docs/
    PLAN.md  TECHNICAL.md  SUBMISSION.md
```

## 8. Data model (SQLite)

As built in Phase 2 (`apps/server/src/db/schema.sql`; amounts in shannons, energy in integer milli-Wh, times in unix ms):

- `kiosk(id, name, kind, fiber_pubkey, tariff_shannons_per_wh, rated_power_w, interval_s, max_session_shannons, is_demo)` — `rated_power_w` is the load the simulated meter draws around.
- `session(id, kiosk_id, customer_pubkey, channel_id, status[pending|active|stopped|failed], stop_reason, cap_shannons, started_at, stopped_at, total_mwh, total_shannons)` — `pending` until the first interval settles; totals count settled intervals only.
- `interval_invoice(id, session_id, seq, payment_hash, invoice_address, record_hex, nonce_hex, preimage_hex, energy_mwh, amount_shannons, status[open|received|settled|cancelled|expired], fee_shannons, payer_confirmed, created_at, settled_at)`
- `event_log(id, session_id, type, payload_json, at)` — activity log and console overlay feed, streamed at `GET /api/events` (SSE).
- Live state (running sessions, current seq, paid window) is in memory in the server; everything that matters for billing is written to SQLite at each step. On boot, sessions a previous process left running are failed (`server_restarted`) and their open invoices cancelled.
- Seed: one demo kiosk `demo-solar-booth-1` ("Demo solar charging booth (demo data)", `is_demo = 1`): 30 W rated, 0.01 CKB per Wh, 5 s intervals, 10 CKB cap per session. One 5 s interval ≈ 42 mWh ≈ 0.0004 CKB.

## 9. Environment variables (`.env.example`, no real values committed)

```
KIOSK_FNN_RPC_URL=http://127.0.0.1:8227
CUSTOMER_FNN_RPC_URL=http://127.0.0.1:8237      # only if Q2 = backend-run customer node
FIBER_SECRET_KEY_PASSWORD=                       # fnn key encryption password, never committed
CKB_RPC_URL=https://testnet.ckbapp.dev/
DATABASE_PATH=./data/kioskpulse.sqlite
DAEMON_HMAC_SECRET=                              # server ↔ IoT daemon message auth
SESSION_MAX_SHANNONS=50000000000                 # 500 CKB cap per session
INTERVAL_SECONDS=5
INVOICE_RATE_LIMIT_PER_MIN=30
PUBLIC_WEB_ORIGIN=http://localhost:5173
SERVER_HOST=127.0.0.1                            # added in Phase 1
SERVER_PORT=3000                                 # added in Phase 1
PAYMENT_GRACE_SECONDS=15                         # added in Phase 2: time to get a payment held
FIBER_CURRENCY=Fibt                              # added in Phase 2: testnet invoices
DAEMON_SERVER_URL=http://127.0.0.1:3000          # added in Phase 2: daemon → server
DAEMON_KIOSK_ID=demo-solar-booth-1               # added in Phase 2: kiosk the daemon's relay belongs to
SESSION_MAX_SECONDS=600                          # added in Phase 3: a session stops by itself after this long (time_limit)
TRUST_PROXY=                                     # added in Phase 3: "loopback" behind Caddy on the same host
```

`DAEMON_HMAC_SECRET` is required (32+ characters); the server refuses to start without it. Relative `DATABASE_PATH` resolves from the repo root.

`npm run nodes:init` creates `.env` from `.env.example` and fills `FIBER_SECRET_KEY_PASSWORD` and `DAEMON_HMAC_SECRET` with random values.

## 10. Security points (from the blueprint)

- Rate-limit invoice creation per session and per IP (`INVOICE_RATE_LIMIT_PER_MIN`).
- Channel funding and per-session spend capped (`SESSION_MAX_SHANNONS`); server refuses invoices past the cap.
- Server ↔ daemon messages HMAC-signed with a timestamp to stop replay; fnn RPC bound to localhost only.
- fnn keys and passwords only in env / node data dirs, both git-ignored.

Status after Phase 2: all four are implemented.
- Invoice rate limit: sliding window, `INVOICE_RATE_LIMIT_PER_MIN` per session **and** per client IP (`security/rateLimit.ts`); a session that hits it stops (`rate_limited`). Session starts are also limited to 10 per IP per minute (HTTP 429 with `Retry-After`).
- Spend: before every invoice the server refuses (and stops the session cleanly) if `spent + amount` would pass the session cap (`min(kiosk.max_session_shannons, SESSION_MAX_SHANNONS, requested capShannons)`) or `amount` exceeds the payer's channel `local_balance − offered_tlc_balance` read live from `list_channels`.
- Server ↔ daemon: every message is `{id, ts, body, sig = HMAC-SHA256(secret, id.ts.body)}`; the receiver refuses a bad signature, a timestamp off by more than 30 s, and any id it has already seen (`security/hmac.ts`). The daemon's subscribe request is signed too (headers `x-kp-id/ts/sig`).
- zod on every route (params, body, query; unknown body keys refused) and on every fnn RPC response; fnn RPC URLs must be localhost (config refuses others). Nonce and preimage of an unsettled interval are never returned by the API.
- ~~Known gap: the session id is the only credential for stop.~~ Closed in Phase 3: `POST /api/sessions` returns a one-time stop token (only its SHA-256 is stored) and stop needs it in `x-stop-token` (403 otherwise, logged as `security.stop_refused`). Reading a session or receipt stays public by id. `SESSION_MAX_SECONDS` bounds how long any session can run.

## 11. Phases

| Phase | Session | Done when |
|---|---|---|
| 1 Environment & nodes | new session | two testnet fnn nodes running, funded, channel opened between them via a script; typed RPC client + unit tests; monorepo skeleton runs |
| 2 Core payment loop | new session | start → N hold invoices paid with `custom_records` → settled → relay toggles → stop; receipt verifies; tests green |
| 3 UI, hosting, submission | new session | PWA flow end to end, operator console overlay, hosted URL, README, TECHNICAL.md (live vs mocked), SUBMISSION.md, demo-video script |

## Phase log

- Phase 0 (17 Dec 2026): plan written, versions checked. Decisions: full scope, backend-run customer fnn, SQLite. Awaiting go-ahead for Phase 1.
- Phase 1 (17 Dec 2026), environment and nodes.
  - **Works now:** npm-workspaces monorepo (TS 7.0.2 strict, Vitest 5, Node 26 type stripping, no build step for server/scripts). Fastify `/api/health` + `/api/nodes`; Vite/React/Tailwind shell showing both live nodes with loading/error/empty states. fnn v0.10.1 (Windows binary, SHA-256 checked) runs as two testnet nodes, `kiosk` (RPC 8227/P2P 8228) and `customer` (8237/8238, demo custodial wallet). Both are connected to the testnet bootnodes and answer `node_info`. Keys are generated locally and encrypted by fnn with `FIBER_SECRET_KEY_PASSWORD` from `.env` (git-ignored). Typed, zod-validated RPC client for the 12 methods, unit-tested against fixtures recorded from the live nodes. CKB testnet address + balance via the CKB indexer RPC. Bootnode-verified peer-id derivation, so the customer can `connect_peer` to the local kiosk.
  - **How to try:** `npm install && npm test`; `npm run nodes:download && npm run nodes:init && npm run nodes:start && npm run nodes:status`; `npm run dev:server` + `npm run dev:web`, open http://localhost:5173.
  - **Funded and live (17 Dec, 10:25):** both nodes funded from the faucet (10,000 CKB each). `npm run channel:open` connected customer→kiosk over localhost and opened a 500 CKB channel that was ChannelReady in about 90 s (`0x804e29cd78b3e7639e9c5b44a2ade30bb9d7d27155b189007f706d86512bd193`, customer 400 CKB spendable). `npm run spike:custom-records` ran the full hold-invoice loop twice (Success / Paid, fee 0). Findings are in section 3a: custom_records are visible only to the payer. `npm test`: 43 pass, 1 skipped (no `shutdown_channel` fixture yet, since the channel is kept open for Phase 2).
  - **Left for Phase 2:** record format and interval loop, SQLite, session cap from `local_balance`, rate limits, HMAC daemon link, `shutdown_channel` (record its fixture when first used). The faucet only registers a claim once the page shows it in its Claims list; the first claims silently never registered.
  - Notes: repo branch is `master` (no `main` exists). `.gitattributes` keeps `*.sh` LF. For Docker hosting, fnn RPC must stay reachable only over localhost (same container or shared network namespace). The server's config refuses non-localhost fnn RPC URLs.
- Phase 2 (17 Dec 2026), core payment integration.
  - **Works now (live on testnet):** a real session runs start → N interval-based hold invoices → stop against the two fnn v0.10.1 nodes over channel `0x804e29cd…bd193`. Each interval: simulated meter → 33-byte record → `preimage = sha256(record || nonce)` → kiosk `new_invoice(payment_hash, hash_algorithm sha256)` → customer `send_payment` with the record in `custom_records` (0x4b50) → kiosk sees `Received` → `settle_invoice` → payer `get_payment` confirms `Success`, same preimage, same record. One interval takes ~0.4 s from invoice to settle; fee 0 on the direct channel. The IoT daemon (separate process, `npm run dev:daemon`) gets HMAC-signed relay commands over SSE and switches the **simulated** relay ON at the first settled interval and OFF on stop, cap, failure, or a lapsed paid window, and reports each change back signed. Receipts verify three ways: the server's own check, an independent checker with no shared code (`scripts/lib/receipt-verify.ts`), and against the payer node (`--payer`). Checked by hand with `sha256sum` too.
  - Built: SQLite storage via `node:sqlite` (`apps/server/src/db/`, demo kiosk seeded and labelled demo); billing core (`billing/`: record, preimage + verifier, simulated meter, pricing, spend checks); interval loop and routes (`sessions/`): `GET /api/kiosks`, `POST /api/sessions`, `GET /api/sessions[/:id]`, `POST /api/sessions/:id/stop`, `GET /api/sessions/:id/receipt`, `GET /api/events` (SSE activity log, `?sessionId=&after=`), `GET /api/daemon/stream` + `POST /api/daemon/report` (signed daemon link); security per §10; `apps/daemon/` (relay interface, simulated relay, controller with paid-window watchdog, signed SSE link); `scripts/pulse-load.ts`, `try-session.ts`, `verify-receipt.ts`.
  - Tested: `npm test` 102 pass, 1 skipped (`shutdown_channel`, still not run). Unit tests cover record/preimage/verifier/meter/pricing/caps, rate limiter, HMAC (tamper, stale, replay), repo, the loop against a fake Fiber pair (success, failed and late payment, stop mid-interval, cap, channel balance, rate limit, restart recovery), routes (validation, 404, 429, signed reports), the daemon (watchdog, ordering, SSE parsing, forged/stale/replayed commands, a full HTTP round trip). `live.integration.test.ts` runs a 3-interval session on the real nodes (2 s intervals, 0.1 CKB test cap) and checks invoices `Paid` + sha256 on the kiosk, payments `Success` with record and preimage on the customer, relay on/off through the daemon; it skips when the nodes or channel are missing. Load test: 10,000 pulses in 2.5 s (~3,900/s in-memory DB, ~580/s file-backed, p99 0.5 ms), 0 errors, every tampered record caught.
  - **How to try:** nodes running (`npm run nodes:status`), then `npm run dev:server`, `npm run dev:daemon`, and `npm run session:try -- --intervals 3`; check the receipt with `npm run receipt:verify -- <session-id> --payer`. Raw API: `curl -X POST localhost:3000/api/sessions -H 'content-type: application/json' -d '{"kioskId":"demo-solar-booth-1"}'`, then `POST /api/sessions/<id>/stop` and `GET /api/sessions/<id>/receipt`; watch `curl -N localhost:3000/api/events`. `npm run load:pulse` for the load test.
  - **Channel after Phase 2:** customer spendable 399.9745 CKB (from 399.98; Phase 2's live runs spent ~0.0055 CKB in total). A demo minute costs ~0.005 CKB at the demo tariff.
  - **Left for Phase 3:** the web UI (start/stop, live meter, receipt view, operator console on `/api/events`), hosting (server + daemon + fnn in Docker, fnn RPC kept on localhost), docs. Optional later: physical USB/GPIO relay behind `apps/daemon/src/relay.ts`, a per-customer session token (today the session UUID is the only credential), `shutdown_channel` from the UI (record its fixture when first used; do not close the demo channel before the video).
  - Notes: `.env` needs no new keys (new ones have defaults). WAL with `synchronous = NORMAL`, because a full fsync on Windows cost 60–120 ms per write. A server restart (including `node --watch` reloads) ends any running session as `failed / server_restarted` and cancels its open invoice.
- Phase 3 (17 Dec 2026), UI, hosting setup, submission docs.
  - **Works now (live on testnet):** the React 19 PWA (`apps/web`, manifest, icons, shell-only service worker) runs the whole journey against the live nodes. **Kiosk screen** `/kiosk/demo-solar-booth-1` (tablet landscape): QR (`qrcode`), outlet state, the running session, an operator-console overlay. **Onboarding** `/k/:id`: live kiosk node ID, fnn version, channel state and balances, custodial demo wallet explained, price, cap, time limit, Start (blocked with a plain reason when a node is down, the channel is missing/not ready, the balance is 0 or the kiosk is busy). **Session** `/s/:id`: Wh, CKB spent, intervals, countdown to the time limit, outlet state from the daemon, the "selvedge" band (one printed repeat per settled interval), payment feed, Stop. **Receipt** `/r/:id`: every line with record/nonce/preimage/hash, "Verify in this browser" (Web Crypto sha256 + record decode), JSON download. **Console** `/console`: health tiles and the live `/api/events` feed with filters. Every screen has loading, empty and error states; meter, relay and wallet are labelled simulated/custodial. Design direction "wax-print selvedge" (`PRODUCT.md`, `apps/web/.impeccable/`), built for bright sun: high contrast, large figures.
  - Server additions: `GET /api/kiosks/:id/status` (node, channel, wallet, relay, daemon, active session), stop token (`x-stop-token`), `SESSION_MAX_SECONDS` auto-stop (`time_limit`), `endsAt` on sessions, `/api/events?tail=` replay, `TRUST_PROXY`, schema migration for `session.stop_token_hash`. Interval numbers shown to people count from 1 (records keep 0-based `seq`).
  - Hosting: `infra/Dockerfile`, `infra/docker-compose.yml` (both fnn nodes, server, daemon, Caddy in one network namespace; only 80/443 and the kiosk P2P port published; fnn RPC never), `infra/Caddyfile` (`/api/daemon/*` blocked, SSE unbuffered), `infra/production.env.example`, `infra/DEPLOY.md`. **Not built or run yet:** Docker was not running on the dev machine, and no VPS exists; the image and the compose file are unverified.
  - Restart gap: production runs without `--watch`, restarts automatically, SIGTERM stops sessions as `server_shutdown`; sessions left running are ended as `server_restarted` on boot (UI explains it); `SESSION_MAX_SECONDS` caps any forgotten session.
  - Tested: `npm test` 116 pass, 1 skipped (15 files; includes the live 3-interval testnet session). New web tests verify receipts in the browser code path against lines built by the server's own commit/record code, plus tampered variants, SSE parsing, event wording, formatting, session phases. `npm run typecheck` clean; `npm run build` OK (JS ~390 kB, gzip ~120 kB). **Browser journey run by hand** on the live nodes (in-app browser, 375/390 px phone and 1280×800 kiosk): onboarding → Start → intervals settling in 0.29–0.33 s, outlet ON via the daemon → Stop (outlet OFF) → receipt → "All 5 lines verify"; kiosk screen and console overlay during a live session; a stop without the token got 403. Settle times across 21 measured intervals: 274–428 ms; routing fee 0 on all.
  - Docs: `README.md`, `docs/TECHNICAL.md` (live/simulated/mocked table, measured numbers, security), `docs/SUBMISSION.md` (DRAFT prose + TODOs), `docs/DEMO_SCRIPT.md` (8 shots, ~3 min + pitch).
  - **Channel after Phase 3:** customer spendable 399.9609 CKB (Phase 3 test and browser runs spent ~0.014 CKB).
  - **Left (user only):** rent a VPS and point a domain, fund the VPS nodes (~1,100 faucet CKB) and open their channel (`infra/DEPLOY.md`), fill the hosted URL and node IDs into README/SUBMISSION; team name and members; rewrite every DRAFT section in your own words and check the "verify" market figures; record the video (`docs/DEMO_SCRIPT.md`); create the private GitHub repo, push, invite the judges; pick a licence; submit.
  - Optional later: real relay/meter behind the daemon interface, customer-held wallet (fiber-js or mobile), `shutdown_channel` from the UI.
- Phase 3b (17 Dec 2026), Docker check, GitHub, live demo on Vercel.
  - **Docker:** Docker Desktop started; both image targets build (`app` 520 MB with fnn v0.10.1 Linux, `caddy` 92 MB with the PWA). Checked: `fnn --version` in the image, the server boots in a container and serves `/api/health` and the seeded kiosk, `caddy validate` passes, `docker compose config` is valid. Not run as a full compose stack (that needs funded nodes on a VPS).
  - **GitHub:** repo https://github.com/Tolex081/kioskpulse, made private on 17 Dec 2026, then made public again on 18 Dec 2026 at the user's request; history scanned first, no secrets, keys, `.env` or node data ever committed. No licence, by the user's choice (18 Dec 2026): all rights reserved.
  - **Live demo:** decided with the user: PWA on Vercel (https://kioskpulse.vercel.app, account oyetoludan-9908, project `kioskpulse`), `/api` rewritten through a Cloudflare quick tunnel (cloudflared 2026.12.1, official binary, SHA-256 checked, in git-ignored `node-data/bin/`) to the API on this machine. `npm run deploy:vercel -- --api <https origin>` builds and deploys. Works only while this machine, the nodes, API, daemon and tunnel run; a new tunnel URL needs a redeploy.
  - Fixes found by testing through the proxies: SSE is buffered by quick tunnels and Vercel, so the console falls back to polling the new `GET /api/events/log` ("Live · polling"); Vercel gives a body-less POST its own content type and Stop got 415 (a public session ran until the 10-minute time limit stopped it), so the server now accepts any content type with an empty body; `/api/daemon/*` is refused for proxied requests and not forwarded by Vercel.
  - **Checked on the public URL in the browser:** onboarding → Start → intervals settle ~0.3 s, outlet ON → Stop → outlet OFF → receipt "All 5 lines verify"; console overlay "Live · polling" with real events; stop without token 403. `npm test` 123 pass, 1 skipped (16 files, live testnet test included); typecheck clean.
  - Channel after Phase 3b: customer 399.89 CKB spendable.
