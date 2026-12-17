# KioskPulse: technical breakdown

How KioskPulse uses Fiber Network and CKB, what is live and what is simulated, and how the security model works. Numbers are measured on CKB testnet with fnn v0.10.1 unless marked otherwise.

## 1. Live, simulated or mocked

| Part | Status | Where | Notes |
|---|---|---|---|
| Kiosk Fiber node (fnn v0.10.1) | **Live**, CKB testnet | `infra/fnn/kiosk/config.yml`, RPC 127.0.0.1:8227 | official release binary, SHA-256 checked; connected to the testnet bootnodes |
| Customer Fiber node | **Live**, but a **custodial demo wallet** run by the backend | `infra/fnn/customer/config.yml`, RPC 127.0.0.1:8237 | stands in for the customer's own wallet; labelled in the UI ("Custodial demo") |
| Payment channel | **Live** | `0x804e29cd…bd193`, 500 CKB, `ChannelReady` | opened on-chain by `npm run channel:open` (funding transaction on CKB testnet) |
| Hold invoices, payments, settlement | **Live** | `apps/server/src/sessions/service.ts` | real `new_invoice` / `send_payment` / `get_invoice` / `settle_invoice` / `cancel_invoice` / `get_payment` calls |
| Meter records in `custom_records` | **Live** | `apps/server/src/billing/records.ts` | sent on every payment under type `0x4b50`; visible on the payer node |
| Receipts and their verification | **Live** | `sessions/receipt.ts`, `apps/web/src/lib/receiptVerify.ts`, `scripts/verify-receipt.ts` | checked by the server, in the browser (Web Crypto), by an independent script, and against the payer node |
| Event stream / operator console | **Live** | `GET /api/events` (SSE), `GET /api/events/log` (JSON), `apps/web/src/components/EventFeed.tsx` | every step is written to SQLite and streamed; behind proxies that buffer SSE (the hosted demo) the console polls the JSON log |
| Hosting of the live demo | **Live** | `scripts/deploy-vercel.ts`, Cloudflare quick tunnel | PWA on Vercel (static); `/api` rewritten through a tunnel to the API next to the nodes on the team's machine |
| Server ↔ daemon link | **Live** | `security/hmac.ts`, `iot/hub.ts`, `apps/daemon/` | HMAC-signed, timestamped, replay-protected |
| Energy meter | **Simulated** | `billing/meter.ts` | draws around the kiosk's rated load (30 W) with jitter; labelled "Simulated meter" |
| Relay (outlet switch) | **Simulated** | `apps/daemon/src/relay.ts` | logs ON/OFF; a USB/GPIO relay would implement the same `Relay` interface; labelled "Simulated relay" |
| Demo kiosk, tariff, caps | **Demo data**, seeded on purpose | `db/seed.ts` | "Demo solar charging booth (demo data)", 0.01 CKB/Wh, 10 CKB cap, `is_demo = 1` |
| Smart contracts | **None deployed** by this project | | uses Fiber's FundingLock and CommitmentLock scripts already on testnet |
| Mocks | **Tests only** | `apps/server/src/testing/fakeFiber.ts`, recorded fixtures in `fiber/__fixtures__/` | the app never runs against mocks; the fixtures were recorded from the live nodes |

## 2. How a session uses Fiber

Billing model: **prepaid metered micro-invoices**. At the start of interval *i*:

1. The (simulated) meter reads the present power draw and allots the energy that load uses over the interval (`energy_mwh`, integer milli-watt-hours).
2. The kiosk builds a 33-byte **meter record** (v1, big-endian):
   `version u8 (=1) | session_id 16 bytes (UUID) | seq u32 | energy_mwh u32 | ts_ms u64`
3. It draws a random 32-byte nonce and computes `preimage_i = sha256(record_i || nonce_i)` and `payment_hash_i = sha256(preimage_i)`.
4. **Hold invoice** on the kiosk node: `new_invoice` with `payment_hash` (no preimage), `hash_algorithm: "sha256"` (the default is `ckb_hash`/blake2b, which would break the receipt check), amount `ceil(energy_mwh × tariff / 1000)` shannons, expiry grace + 60 s, currency `Fibt`.
5. The customer node pays: `send_payment` with the invoice and `custom_records: { "0x4b50": record_i }`, a timeout and a max fee.
6. The kiosk polls `get_invoice` until the status is `Received` (the TLC is held), then calls `settle_invoice(payment_hash_i, preimage_i)`. Settling releases the funds and reveals the preimage to the payer.
7. It sends the IoT daemon a signed "relay ON until `paid_until`" command (`paid_until` = previous paid window + interval).
8. It asks the payer's node (`get_payment`) whether the payment is `Success` with the same preimage and the same record in `custom_records`, and stores `payer_confirmed` and the routing fee.

The next invoice goes out `min(interval/2, 2 s)` before the paid window ends, so the outlet stays on without gaps while payments keep arriving.

**Stop** aborts the loop, `cancel_invoice`s any interval not yet settled (its funds go back to the customer; its nonce and preimage are never disclosed), sends relay OFF and finalises the receipt. **Failures** (payment failed, not held within `PAYMENT_GRACE_SECONDS`, channel not ready, spend over the cap, rate limit) cancel the open invoice, switch the relay off and end the session as `failed` or `stopped` with a reason.

### Why hold invoices

A hold invoice lets the kiosk commit to a payment hash before it reveals the preimage. KioskPulse derives that preimage from the meter record, so the hash in the invoice the customer pays **is a commitment to the meter reading**. After settlement the customer's own node holds the preimage, and anyone with the receipt can check:

```
sha256(record || nonce) == preimage      and      sha256(preimage) == payment_hash
```

The record bytes name the session, the interval number and the energy, so a line cannot be moved to another session or inflated.

### Where `custom_records` are visible (finding from Phase 1)

On fnn v0.10.1 the **receiver** does not expose a payment's `custom_records` over RPC for hold invoices: `get_invoice` returns only the invoice and its status, and fnn stores incoming records only when it already knows the preimage (regular invoices and keysend). The **payer**'s `send_payment` / `get_payment` do return them. KioskPulse therefore makes the kiosk the source of truth for each record and binds it to the payment through the preimage commitment, and confirms delivery of the same record from the payer side. Details and the live spike: `docs/PLAN.md` §3a.

### RPC methods used (all from the v0.10.1 RPC README)

`node_info`, `list_peers`, `connect_peer`, `open_channel`, `list_channels`, `new_invoice`, `get_invoice`, `settle_invoice`, `cancel_invoice`, `send_payment`, `get_payment`. `shutdown_channel` is implemented in the client but has not been run (the demo channel is kept open). Every response is validated with zod (`apps/server/src/fiber/schemas.ts`).

## 3. How it uses CKB

- **Channel funding is on-chain (L1).** `open_channel` from the customer node builds a funding transaction locked by Fiber's **FundingLock** script; the kiosk node auto-accepts and co-funds 100 CKB. The channel's commitment transactions use the **CommitmentLock** script. Both scripts are Fiber's own testnet deployments (`infra/fnn/*/config.yml`).
- **Every interval is off-chain.** Invoices, TLCs and settlements happen inside the channel; nothing touches the chain per interval. That is what makes a 5-second billing interval and sub-cent amounts practical.
- **Capacity and reserve.** A 500 CKB channel funded by the customer shows about 400 CKB spendable: roughly 100 CKB per side is locked as cell capacity. Spending is capped at the payer's live `local_balance − offered_tlc_balance`.
- **On-chain balances** of both node addresses are read from the CKB testnet indexer (`apps/server/src/ckb/indexer.ts`) for setup and status.
- A cooperative `shutdown_channel` would settle the final balances on-chain; it is not part of the demo flow.

## 4. Measured numbers

| What | Value | How measured |
|---|---|---|
| Invoice created → settled, per interval | **274–428 ms** (median about 0.3 s) | 21 intervals across 5 live sessions on 17 Dec 2026 (`interval_invoice.created_at` → `settled_at`) |
| Routing fee per interval (direct channel) | **0 shannons** on every interval | payer `get_payment.fee` |
| Amount per 5 s interval at the demo tariff | ~0.0004 CKB (40,000–48,000 shannons) | 30 W simulated load, 0.01 CKB/Wh |
| Demo session cost | ~0.005 CKB per minute | same |
| Billing core throughput (simulated meter, no Fiber) | ~3,900 pulses/s in memory, ~580/s file-backed, p99 0.5 ms, 0 errors | `npm run load:pulse` (Phase 2) |
| Card comparison | 3% + $0.30 on a $0.25 sale = $0.3075 in fees (123% of the sale) | typical card-not-present pricing; for comparison only |

Fiber channel throughput itself was not load-tested; the live loop runs one interval at a time per session by design.

## 5. Security model

- **fnn RPC stays on localhost.** The node configs bind RPC to 127.0.0.1, the server's config refuses non-localhost RPC URLs, and the Docker deployment shares one network namespace and publishes only Caddy and the kiosk's P2P port.
- **Spend limits.** Before every invoice the server refuses (and stops the session cleanly) if `spent + amount` would pass the session cap (`min(kiosk cap, SESSION_MAX_SHANNONS, requested cap)`) or if the amount exceeds what the payer can still spend in the channel, read live.
- **Rate limits.** Hold invoices per session and per client IP (`INVOICE_RATE_LIMIT_PER_MIN`); session starts limited to 10 per IP per minute (HTTP 429 with `Retry-After`). Behind Caddy, `TRUST_PROXY=loopback` makes the limits see the visitor's IP.
- **Time limit.** `SESSION_MAX_SECONDS` stops a session by itself after the last paid interval runs out, so a forgotten public demo cannot drain the channel.
- **Stop token.** `POST /api/sessions` returns a random stop token once; only its SHA-256 is stored. `POST /api/sessions/:id/stop` needs it in `x-stop-token` (403 otherwise), so a visitor who sees a session id on the kiosk screen cannot stop someone else's session. Reading a session or its receipt stays public by id.
- **Server ↔ daemon.** Every message is `{id, ts, body, sig = HMAC-SHA256(secret, id.ts.body)}`; the receiver refuses a bad signature, a timestamp more than 30 s off, and any id already seen. The daemon's subscribe request is signed too. `/api/daemon/*` is not exposed through Caddy.
- **Fail-safe relay.** The daemon switches the relay off by itself 1.5 s after `paid_until` if no newer settled interval extends it, so the outlet never runs unpaid even if the server or the link goes down.
- **Input validation.** zod on every route (params, body, query; unknown body keys refused), on every fnn RPC response, and on every API response in the web app.
- **Disclosure.** Nonce and preimage of an interval are returned only after it is settled; cancelled intervals are listed by hash and status only.
- **Secrets** (`FIBER_SECRET_KEY_PASSWORD`, `DAEMON_HMAC_SECRET`, node keys) live only in `.env` / `infra/production.env` and the node data dirs, all git-ignored.

## 6. Hosting

The live demo (https://kioskpulse.vercel.app) is a static PWA on Vercel whose `/api/*` is rewritten to the API through a Cloudflare quick tunnel. The API, the IoT daemon and both fnn nodes run together on one machine; fnn RPC stays on localhost. Two proxy effects are handled in code: Server-Sent Events are buffered by quick tunnels and Vercel rewrites, so the web client switches to polling `GET /api/events/log` when the stream sends no byte within 4 s; and Vercel labels a body-less POST (Stop) with its own content type, so the server accepts any content type with an empty body (a non-empty body of an unknown type is still 415). `/api/daemon/*` is not forwarded by Vercel and is refused by the server for any request carrying proxy headers. The Docker images for a VPS (`infra/`) build and start; see `infra/DEPLOY.md`.

## 7. Restarts

Live session state (current interval, paid window) is in server memory; everything that matters for billing is written to SQLite at each step. On boot, sessions a previous process left running are marked `failed / server_restarted` and their open invoices cancelled; the relay has already switched off by itself. A graceful shutdown (SIGTERM) stops sessions as `server_shutdown` first. The customer is never charged for an interval that was not settled, and the receipt keeps every settled line. Resuming a session across a restart is deliberately not done: a customer who walked away should not be billed by a recovering server. `npm run dev:server` uses `node --watch`, so editing server files during a demo ends the running session; the production container runs without watching.

## 8. Tests

`npm test` runs 124 tests in 16 files: 123 pass, 1 is skipped (`shutdown_channel`, never run on the demo channel):

- billing core: record encode/decode, preimage commitment and verifier, simulated meter, pricing, spend checks;
- Fiber RPC client against fixtures recorded from the live nodes; peer-id derivation; CKB address encoding;
- security: rate limiter, HMAC envelopes (tamper, stale, replay);
- the interval loop against a fake Fiber pair: success, failed and late payment, stop mid-interval, cap, channel balance, rate limit, time limit, restart recovery, stop tokens;
- routes: validation, 404, 429, 403 on stop without the token, kiosk status, event tail, signed daemon reports;
- the daemon: watchdog, ordering, SSE parsing, forged/stale/replayed commands, a full HTTP round trip;
- web logic: in-browser receipt verification against lines built by the server's own code (and tampered variants), SSE parsing, event wording, number formatting, session phases;
- **live**: a 3-interval session on the real testnet nodes, checking invoices `Paid` with sha256 on the kiosk, payments `Success` with record and preimage on the customer, and the relay switching through the daemon (skipped when the nodes or channel are missing).

The browser journey (Start → intervals → Stop → receipt → Verify in this browser, plus the kiosk screen and the console overlay during a live session) was run by hand against the live nodes on 17 Dec 2026; see `docs/PLAN.md`, Phase 3.

## 9. Limits and next steps

- The customer wallet is custodial for the demo. Next: a customer-run node (`@nervosnetwork/fiber-js` in the browser, or a mobile wallet) opening its own channel to the kiosk.
- The meter and relay are simulated. Next: a USB/GPIO relay and a real energy meter behind the existing daemon interface.
- One direct channel; multi-hop routing to kiosks the customer has no channel with is untested here.
- Stop needs the stop token; there are no customer accounts. Receipts are public by id.
- UDT payments (e.g. a stablecoin on Fiber) are not wired in; all amounts are CKB.
