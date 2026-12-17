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

Anyone can check a receipt line by recomputing `sha256(sha256(record||nonce)) == payment_hash`. Fiber v0.10.1 exposes `custom_records` on the **payer's** `send_payment`/`get_payment` result, not on the receiver's `get_invoice`; the preimage commitment is what makes the kiosk side verifiable.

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
- Phase 1 (17 Dec 2026), environment and nodes.
  - **Works now:** npm-workspaces monorepo (TS 7.0.2 strict, Vitest 5, Node 26 type stripping, no build step for server/scripts). Fastify `/api/health` + `/api/nodes`; Vite/React/Tailwind shell showing both live nodes with loading/error/empty states. fnn v0.10.1 (Windows binary, SHA-256 checked) runs as two testnet nodes, `kiosk` (RPC 8227/P2P 8228) and `customer` (8237/8238, demo custodial wallet). Both are connected to the testnet bootnodes and answer `node_info`. Keys are generated locally and encrypted by fnn with `FIBER_SECRET_KEY_PASSWORD` from `.env` (git-ignored). Typed, zod-validated RPC client for the 12 methods, unit-tested against fixtures recorded from the live nodes. CKB testnet address + balance via the CKB indexer RPC. Bootnode-verified peer-id derivation, so the customer can `connect_peer` to the local kiosk.
  - **How to try:** `npm install && npm test`; `npm run nodes:download && npm run nodes:init && npm run nodes:start && npm run nodes:status`; `npm run dev:server` + `npm run dev:web`, open http://localhost:5173.
  - **Funded and live (17 Dec, 10:25):** both nodes funded from the faucet (10,000 CKB each). `npm run channel:open` connected customer→kiosk over localhost and opened a 500 CKB channel that was ChannelReady in about 90 s (`0x804e29cd78b3e7639e9c5b44a2ade30bb9d7d27155b189007f706d86512bd193`, customer 400 CKB spendable). `npm run spike:custom-records` ran the full hold-invoice loop twice (Success / Paid, fee 0). Findings are in section 3a: custom_records are visible only to the payer. `npm test`: 43 pass, 1 skipped (no `shutdown_channel` fixture yet, since the channel is kept open for Phase 2).
  - **Left for Phase 2:** record format and interval loop, SQLite, session cap from `local_balance`, rate limits, HMAC daemon link, `shutdown_channel` (record its fixture when first used). The faucet only registers a claim once the page shows it in its Claims list; the first claims silently never registered.
  - Notes: repo branch is `master` (no `main` exists). `.gitattributes` keeps `*.sh` LF. For Docker hosting, fnn RPC must stay reachable only over localhost (same container or shared network namespace). The server's config refuses non-localhost fnn RPC URLs.
