# KioskPulse: hackathon submission

"Show Me the Use Case: Fiber Network Product Hackathon" (Nervos Community Catalyst), submission window 4–18 Dec 2026.

> **Read this first.** The hackathon rules do not accept unedited AI-written content. Every prose section below marked **DRAFT** was drafted by Claude Code from the project's own facts and must be **rewritten in your own words** before you submit. Facts, numbers and links are checked against the code and the live testnet runs. `TODO` marks anything only you can fill in. Delete this box and the DRAFT/TODO markers once done.

---

## 1. Project summary

> **DRAFT: rewrite in your own words.**

KioskPulse lets unattended kiosks, such as solar phone-charging booths, smart lockers and laundry machines, charge per unit while they deliver. The customer scans the kiosk's QR code and presses Start. The kiosk then sends a Fiber hold invoice every 5 seconds, the customer's node pays each one, and the outlet stays on only while the next interval is paid. Each payment carries the meter reading. Each invoice's payment hash commits to that reading, so every receipt line proves what was paid and what was delivered, and the customer can verify the whole receipt in their own browser. On CKB testnet each interval settles in about 0.3 s with a routing fee of 0 on the direct channel.

One-liner (for forms with a short field): *Pay-as-you-go for unattended kiosks: one Fiber hold invoice per 5 seconds of service, with a receipt that proves payment and delivery.*

## 2. Target audience, market research, product-market fit, user acquisition

> **DRAFT: rewrite in your own words.** The numbers marked "verify" are commonly cited figures that need your own source and link before you submit; do not submit them unchecked.

**Who it is for**
- **Operators** of small unattended energy and access points in emerging markets: solar phone-charging and battery-swap booths, smart lockers, laundry and vending machines. They earn from many very small sales and lose a large share of each one to payment overhead.
- **Customers** who pay in small amounts, often without a card, and want to pay only for what they actually use.
- Later: **EV charging** operators (an expansion market; the hackathon brief already links an EV-charging Fiber demo, so it is not our lead).

**The problem in numbers**
- Card pricing of about **3% + $0.30** per transaction means a **$0.25** phone charge costs **$0.3075** in fees, more than the sale itself (123%). That is why small kiosks set minimum charges or sell fixed prepaid blocks.
- KioskPulse's measured cost per interval on the direct channel: **0 shannons** routing fee across 21 measured intervals; about **0.0004 CKB** charged per 5-second interval at the demo tariff.
- `TODO (verify):` people without electricity access worldwide (the IEA has cited roughly 750 million in recent years, most in sub-Saharan Africa), and how many rely on paid phone-charging services. Add the source.
- `TODO (verify):` size of the shared-locker / laundry / vending kiosk market in your target country. Add the source.

**Why now / product-market fit**
- Fiber makes per-interval payments cheap and instant enough to bill by the 5-second slice; on-chain payments per interval would not be.
- Hold invoices let the kiosk commit to the meter reading before payment, which turns every receipt into evidence. Neither prepaid tokens nor cards offer that.
- The operator never extends credit for more than one interval, and the customer never prepays more than one interval: there is no balance to steal or refund.
- `TODO:` evidence from real operators (interviews, a letter of interest, a pilot site), if you have any.

**User acquisition**
- Start with **operators, not consumers**: one booth operator brings every customer who walks up to the booth. Target solar-booth and locker operators through `TODO: named channels (operator associations, hardware vendors, mini-grid companies)`.
- Ship as a **retrofit**: a relay plus a small computer next to an existing outlet, driven by the same daemon interface that runs the simulated relay today.
- Customers onboard by scanning a QR code; no app install is needed in the demo. A real deployment needs a customer wallet (see roadmap).

## 3. Team

`TODO:` team name.
`TODO:` members: name, role, contact/GitHub for each.

## 4. Hosted URL

`TODO:` `https://<your-domain>/` once deployed.

- Kiosk screen (tablet, landscape): `https://<your-domain>/kiosk/demo-solar-booth-1`
- Customer page (the QR target): `https://<your-domain>/k/demo-solar-booth-1`
- Operator console: `https://<your-domain>/console`

Deployment is Docker on a VPS ([infra/DEPLOY.md](../infra/DEPLOY.md)). The VPS runs its own two testnet Fiber nodes and channel; `TODO:` paste their node IDs and channel ID here and in the README once the channel is ready. Until then, every feature runs locally against the development nodes listed in the README.

## 5. Demo video

`TODO:` link (YouTube unlisted or similar), about 3 minutes. Shot list: [docs/DEMO_SCRIPT.md](DEMO_SCRIPT.md).

## 6. Technical breakdown: live vs mocked

Full table and details: [docs/TECHNICAL.md](TECHNICAL.md). In short:

| Live on CKB testnet | Simulated (labelled in the UI) | Mocked |
|---|---|---|
| two fnn v0.10.1 nodes, the 500 CKB channel, every hold invoice, payment, settlement, `custom_records` meter record, receipt and its verification, the event stream, the signed server↔daemon link | the energy meter, the relay (outlet switch), the customer wallet (a custodial demo wallet: a second Fiber node run by the backend), demo kiosk data | nothing in the running app; mocks exist only in unit tests (a fake Fiber pair and fixtures recorded from the live nodes) |

No smart contracts were deployed; KioskPulse uses Fiber's own FundingLock and CommitmentLock scripts on testnet. Fiber RPC methods used: `node_info`, `list_peers`, `connect_peer`, `open_channel`, `list_channels`, `new_invoice`, `get_invoice`, `settle_invoice`, `cancel_invoice`, `send_payment`, `get_payment`.

## 7. Repository access

The repository is private on GitHub. `TODO:` create it, push `master`, and invite the judges' GitHub accounts (`TODO:` handles from the organisers) with read access. Repository URL: `TODO`.

## 8. Roadmap and go-to-market

> **DRAFT: rewrite in your own words.**

1. **Customer-held wallets.** Replace the custodial demo wallet with a customer-run node: `@nervosnetwork/fiber-js` in the browser or a mobile Fiber wallet that opens its own channel to the kiosk (or reaches it through a hub).
2. **Real hardware.** A USB/GPIO relay and an energy meter behind the existing daemon interface; first target is one solar charging booth.
3. **Pilot.** One operator, one site, `TODO:` location and dates. Measure sessions per day, revenue per session versus the operator's current payment method, and dispute rate.
4. **Stable pricing.** Settle in a stablecoin on Fiber (UDT) so tariffs are fixed in local value.
5. **Routing.** Customers pay any KioskPulse kiosk through a hub instead of opening one channel per kiosk.
6. **More kiosk types.** Lockers (per minute), laundry (per cycle stage), then EV charging.

Business model `TODO:` (for example a small share of each settled interval, or a monthly fee per kiosk).

## 9. AI allowance claim

We claim the AI-assistance allowance. Claude Code (Anthropic) was used throughout to plan, write code and tests, run the live testnet checks, and draft documentation. Drafted prose has been reviewed and rewritten by the team (`TODO:` confirm once you have done it). The design, the decisions recorded in `docs/PLAN.md`, and the final submission text are the team's.
