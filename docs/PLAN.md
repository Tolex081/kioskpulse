# KioskPulse — pre-build plan (Phase 0)

Status: **awaiting go-ahead**. Each build phase runs in its own Claude Code session; this file plus `CLAUDE.md` is the hand-off between them. Update the "Phase log" at the bottom when a phase ends.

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

Anyone can check a receipt line by recomputing `sha256(sha256(record||nonce)) == payment_hash`. Fiber v0.10.1 exposes `custom_records` on the **payer's** `send_payment`/`get_payment` result, not on the receiver's `get_invoice`; the preimage commitment is what makes the kiosk side verifiable. Phase 1 must confirm this on a live node.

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
- Q4 Open: team name and members, hosting target for the live URL — needed for Phase 3, not blocking.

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
      src/sessions/{routes.ts,service.ts}
      src/db/{schema.sql,repo.ts}
      src/security/{rateLimit.ts,hmac.ts}
    daemon/                     # IoT service daemon: watches invoices, drives relay
      src/{relay.ts,watcher.ts}
  scripts/
    pulse-load.ts               # simulated meter / load test
    node-setup/                 # fnn download, config, key init (Windows + Linux)
  infra/
    docker-compose.yml          # fnn (kiosk) [+ fnn customer] + server for hosting
    fnn/{kiosk,customer}/config.yml
  docs/
    PLAN.md  TECHNICAL.md  SUBMISSION.md
```

## 8. Data model (SQLite)

- `kiosk(id, name, kind, fiber_pubkey, tariff_shannons_per_wh, interval_s, max_session_shannons, is_demo)`
- `session(id, kiosk_id, customer_pubkey, channel_id, status[pending|active|stopped|failed], cap_shannons, started_at, stopped_at, total_wh, total_shannons)`
- `interval_invoice(id, session_id, seq, payment_hash, record_hex, nonce_hex, preimage_hex, amount_shannons, status[open|received|settled|cancelled|expired], created_at, settled_at)`
- `event_log(id, session_id, type, payload_json, at)` — activity log and console overlay feed
- Live state (active channel, current seq, relay on/off) kept in memory in the server with a snapshot in SQLite; Redis only if Q3 = Postgres+Redis.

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
```

`npm run nodes:init` creates `.env` from `.env.example` and fills `FIBER_SECRET_KEY_PASSWORD` and `DAEMON_HMAC_SECRET` with random values.

## 10. Security points (from the blueprint, all to be implemented)

- Rate-limit invoice creation per session and per IP (`INVOICE_RATE_LIMIT_PER_MIN`).
- Channel funding and per-session spend capped (`SESSION_MAX_SHANNONS`); server refuses invoices past the cap.
- Server ↔ daemon messages HMAC-signed with a timestamp to stop replay; fnn RPC bound to localhost only.
- fnn keys and passwords only in env / node data dirs, both git-ignored.

## 11. Phases

| Phase | Session | Done when |
|---|---|---|
| 1 Environment & nodes | new session | two testnet fnn nodes running, funded, channel opened between them via a script; typed RPC client + unit tests; monorepo skeleton runs |
| 2 Core payment loop | new session | start → N hold invoices paid with `custom_records` → settled → relay toggles → stop; receipt verifies; tests green |
| 3 UI, hosting, submission | new session | PWA flow end to end, operator console overlay, hosted URL, README, TECHNICAL.md (live vs mocked), SUBMISSION.md, demo-video script |

## Phase log

- Phase 0 (17 Dec 2026): plan written, versions checked. Decisions: full scope, backend-run customer fnn, SQLite. Awaiting go-ahead for Phase 1.
