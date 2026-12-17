# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Customer (primary):** someone at an unattended solar charging booth who wants to charge a phone or battery and pay only for the energy actually delivered. Uses their own phone after scanning the booth's QR code. On testnet the payer is a backend-run demo custodial wallet, not the customer's own node.
- **Kiosk screen (second):** the booth's tablet, landscape, mounted at the booth. Shows the QR code, whether the outlet is powered, and the running session.
- **Operator (third):** the booth owner watching payments, relay changes and security events arrive in real time.
- **Hackathon judges** see all three through a ~3-minute demo video and the hosted URL; every screen must read clearly when recorded.

## Product Purpose

Pay-per-unit billing for unattended kiosks over Fiber Network payment channels on Nervos CKB testnet. The kiosk issues one hold invoice per metering interval (5 s); the customer node pays it with the meter reading in `custom_records`; the invoice preimage is `sha256(record || nonce)`, so every receipt line proves both payment and delivery. Success: a customer starts, sees energy and CKB tick up interval by interval, stops, and holds a receipt they can verify themselves.

## Positioning

Metered micro-invoices settled in ~0.4 s with near-zero fees (fee 0 measured on the direct channel), where card payments cost 3% + $0.30 and make a $0.25 charge lose money. The receipt binds each meter reading to its payment cryptographically. Lead market: metered energy and access kiosks in emerging markets (solar charging and battery-swap booths, smart lockers, laundry/vending). EV charging is an expansion market only.

## Operating Context

- Booth screen and phones are used **outdoors in bright sun**: high contrast, large type, no thin low-contrast text.
- Customer arrives, scans QR, starts, waits minutes, stops, leaves with a receipt.
- Operator and demo viewer watch the live event stream.

## Capabilities and Constraints

- Live: two fnn v0.10.1 testnet nodes, one ChannelReady channel, hold-invoice interval loop, SSE event stream, receipts.
- Simulated and must be labelled wherever shown: the **meter**, the **relay**, and the **custodial customer wallet**.
- Wording: "metered micro-invoices" / "interval-based hold invoices", "near-zero fees"; never "streaming primitive" or "fee-less".
- Demo data only when seeded and labelled as demo (the seeded "Demo solar charging booth").
- One running session per kiosk. The session id is the only credential for stop and receipt (known gap).

## Brand Commitments

Name "KioskPulse" only. No logo, palette or font committed.

## Evidence on Hand

Measured on testnet: settle ~0.4 s per interval, routing fee 0 on the direct channel, ~0.0004 CKB per 5 s interval at the demo tariff (0.01 CKB/Wh, 30 W). No customers, testimonials or pilots exist; do not invent any.

## Product Principles

1. Show the proof, not a claim: every number on screen comes from the live nodes or the database.
2. Honest labels: simulated parts say so where they appear.
3. The money is never ambiguous: what was paid, what was delivered, and whether the outlet is on are always visible.
4. Readable at arm's length in sunlight and on video.

## Accessibility & Inclusion

High contrast for outdoor use; status never conveyed by colour alone.
