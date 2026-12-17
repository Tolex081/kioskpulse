# KioskPulse demo video: shot-by-shot script (about 3 minutes)

> **DRAFT: the narration is a starting point. Rewrite it in your own voice** (the hackathon does not accept unedited AI-written content). The shots match what the app does today; every number on screen comes from the live testnet run you record.

## Before recording

- Both nodes running and the channel `ChannelReady` (`npm run nodes:status`). Server, daemon and web running (`npm run dev:server`, `npm run dev:daemon`, `npm run dev:web -- --host`), or the hosted URL.
- **Do not edit server files while recording.** `dev:server` restarts on save, and a restart ends the running session (`server_restarted`).
- Two windows side by side: the **kiosk screen** at 1280×800 (`/kiosk/demo-solar-booth-1`) and a **phone** (a real phone on the same network, or a 390×844 browser window at `/k/demo-solar-booth-1`).
- A terminal with large font for the channel shot.
- Keep the session short (about 30 s). One demo minute costs about 0.005 CKB.
- Browser zoom so the kiosk's big numbers and the console are readable at 1080p.

## Shots

| # | Time | On screen | Narration (DRAFT) |
|---|---|---|---|
| 1 | 0:00–0:15 | Kiosk screen, idle: QR code, "Charge your phone. Pay only for what you use.", Outlet OFF, booth node and **ChannelReady** at the bottom left. | "This is a solar phone-charging booth. Booths like it sell power in very small amounts, and a card payment of a quarter loses more than a quarter in fees. KioskPulse bills by the 5-second slice over a Fiber payment channel instead." |
| 2 | 0:15–0:35 | Terminal: `npm run nodes:status`, showing both node IDs; then the channel `0x804e29cd…` in **ChannelReady** with the balances. Cut to the phone's onboarding page showing the same node ID and channel state. | "Two real Fiber nodes on CKB testnet: the booth's node and, for this demo, a wallet node that we run for the customer. It is labelled custodial everywhere. There is a 500 CKB channel between them, and the page reads its state live from the nodes." |
| 3 | 0:35–0:50 | Phone: scan the QR (or open the link). Onboarding: price 10 CKB per kWh, cap 10 CKB, time limit, the custodial-wallet explanation, available balance. | "The customer scans the code and sees the price, a spending cap and the wallet balance. No app to install for the demo." |
| 4 | 0:50–1:20 | Phone: press **Start charging**. The session page: Wh climbing, CKB spent, intervals paid, **Outlet ON · powered**, one printed repeat per paid interval, payments settling in about 0.3 s. Kiosk screen shows the same session on the right. | "Every 5 seconds the booth creates a hold invoice. The customer's node pays it with the meter reading attached, and the booth settles it, in about three tenths of a second, with zero routing fee on this channel. The outlet only stays on while the next slice is paid." |
| 5 | 1:20–1:50 | Kiosk screen: open **Operator console**. Event feed: Hold invoice #n, Wallet paid #n (meter record in custom_records), Payment held, Settled, Relay command ON (signed), Payer confirmed. Filter on Payments, then Relay. | "The operator sees each step as it happens: the invoice, the payment held, the settlement, and the signed command to the relay. The meter and the relay are simulated in this demo, and labelled as such. The payments are real." |
| 6 | 1:50–2:05 | Phone: press **Stop charging**. "Charging finished" banner with the total. Kiosk: Outlet OFF; console shows Relay command OFF, Session stopped. | "Stop cancels anything not yet settled and switches the outlet off. The customer paid only for the intervals delivered." |
| 7 | 2:05–2:35 | Phone: **Open and verify the receipt**. Totals, routing fees 0. Press **Verify in this browser**: "All N lines verify". Expand one line: record, nonce, preimage, payment hash. | "Here's the part a card can't do. Each invoice's hash was fixed before payment, from the meter reading. Your own browser recomputes sha256 of the record and nonce, checks it against the hash you paid, and reads the meter record back. No trust in our server." |
| 8 | 2:35–3:00 | Back to the kiosk screen, idle again with the QR. Title card: KioskPulse · metered micro-invoices on Fiber · github/`TODO` · `TODO` URL. | Final pitch (below). |

## Final pitch (DRAFT, about 20 s)

"KioskPulse turns any unattended kiosk into pay-as-you-go: interval-based hold invoices over Fiber, near-zero fees, about three tenths of a second per payment, and a receipt that proves both payment and delivery. Today it runs on two live testnet nodes with a simulated meter and relay. Next is a customer-held wallet and a real relay at our first solar booth."

## After recording

- Check the receipt from the recorded session with `npm run receipt:verify -- <session-id> --payer` and keep the output in case judges ask.
- Upload unlisted; put the link in `docs/SUBMISSION.md` §5 and the README.
