# Deploying KioskPulse to a Linux VPS (Docker)

This puts the whole demo on one VPS: both fnn v0.10.1 testnet nodes, the API server, the IoT
daemon (simulated relay) and Caddy serving the PWA over HTTPS. Only Caddy (80/443) and the kiosk
node's Fiber P2P port (8228) are published. **fnn RPC (8227, 8237) is never exposed**: every
container shares one network namespace and talks to fnn over 127.0.0.1.

```
            internet
               │ 80/443                     8228 (Fiber P2P, optional)
        ┌──────┴──────────── shared localhost (service "net") ─────────────────┐
        │ caddy ──/api──► server:3000 ──RPC──► fnn-kiosk:8227                  │
        │   └─ PWA (/srv)      │      └─RPC──► fnn-customer:8237 (demo wallet) │
        │                      └─ signed SSE ◄─ daemon (simulated relay)        │
        └───────────────────────────────────────────────────────────────────────┘
```

## What you need

- A Linux VPS (x86_64; 1 vCPU / 1 GB RAM is enough; 2 GB is more comfortable) with Docker Engine and the Compose plugin.
- Optional but recommended: a domain or subdomain with an A record pointing at the VPS, so Caddy can get a Let's Encrypt certificate. Without one, use `SITE_ADDRESS=:80` and plain HTTP on the IP. Web Crypto, used by the in-browser receipt check, needs HTTPS or localhost.
- About 1,100 testnet CKB from the faucet (https://faucet.nervos.org/, captcha, claimed by hand): ~600 for the customer node (500 CKB channel + fees + reserve) and ~400 for the kiosk node (it co-funds 100 CKB when it accepts a channel).

## 1. Get the code onto the VPS

```sh
git clone <your private repo URL> kioskpulse && cd kioskpulse
cp infra/production.env.example infra/production.env
openssl rand -base64 32   # paste as FIBER_SECRET_KEY_PASSWORD
openssl rand -base64 32   # paste as DAEMON_HMAC_SECRET
nano infra/production.env # set SITE_ADDRESS and PUBLIC_WEB_ORIGIN to your domain
```

Back up `infra/production.env`: without `FIBER_SECRET_KEY_PASSWORD` the node keys cannot be decrypted.

## 2. Build and start

```sh
docker compose -f infra/docker-compose.yml up -d --build
docker compose -f infra/docker-compose.yml ps
docker compose -f infra/docker-compose.yml logs -f server
```

The first start writes a new CKB key for each node into its volume (`kiosk-node`, `customer-node`).

## 3. Fund the nodes and open the channel

```sh
docker compose -f infra/docker-compose.yml exec server node scripts/node-setup/status.ts
```

Claim faucet CKB for both printed `ckt1…` addresses (wait until each claim shows in the faucet's Claims list), then:

```sh
docker compose -f infra/docker-compose.yml exec server node scripts/open-channel.ts
```

It connects the customer node to the kiosk over localhost and opens a `SESSION_MAX_SHANNONS` (500 CKB) channel; `ChannelReady` takes about 1–2 minutes. Re-running it reuses a ready channel.

**Moving the existing local nodes instead (advanced):** you can copy `node-data/kiosk` and `node-data/customer` from the dev machine into the two volumes and reuse the same `FIBER_SECRET_KEY_PASSWORD`, keeping the funded channel. Stop the local nodes first and **never run the same node keys in two places at once**: two copies of one channel can lose funds. Fresh keys plus the faucet is the safer path.

## 4. Check it

- `https://<your domain>/` → the app; `/api/health` → `{"status":"ok"}`.
- `https://<your domain>/kiosk/demo-solar-booth-1` on a tablet, scan the QR with a phone, run a short session, open the receipt, press **Verify in this browser**.
- From outside the VPS, `curl http://<vps-ip>:8227` must fail (RPC not published).

## Staying up

- Every service has `restart: unless-stopped`, and the server has a health check.
- The production server runs without `--watch`. A restart (deploy, crash, reboot) still ends any running session as `failed / server_restarted`: the open invoice is cancelled (held funds return to the wallet), the relay is switched off (the daemon also switches off by itself 1.5 s after the paid window), and the receipt keeps every settled interval. `docker compose stop` sends SIGTERM, which stops sessions cleanly as `server_shutdown` first.
- `SESSION_MAX_SECONDS` (300 in the template) stops a forgotten demo session by itself, so a public visitor cannot drain the channel. At the demo tariff a 5-minute session costs about 0.025 CKB.
- Update: `git pull && docker compose -f infra/docker-compose.yml up -d --build` (avoid deploying in the middle of a recorded demo).
- Logs: `docker compose -f infra/docker-compose.yml logs --tail 200 fnn-kiosk` (or `fnn-customer`, `server`, `daemon`, `caddy`).

## Security notes

- fnn RPC binds 127.0.0.1 inside the shared namespace and is not published; the server also refuses non-localhost RPC URLs.
- `/api/daemon/*` is blocked at Caddy; the daemon reaches the server on localhost with HMAC-signed messages.
- `TRUST_PROXY=loopback` lets per-IP rate limits see the visitor's IP from Caddy's `X-Forwarded-For`.
- Secrets live only in `infra/production.env` (git-ignored) and the node volumes.
- The customer node is a **demo custodial wallet** run by the backend: anyone using the hosted demo spends the operator's testnet CKB. That is fine on testnet and is labelled in the UI; it is not how a mainnet deployment would work.
