# Fiber node setup (fnn v0.10.1, CKB testnet)

Two `fnn` nodes run side by side:

| node | role | RPC (localhost only) | P2P | config | data dir (git-ignored) |
|---|---|---|---|---|---|
| `kiosk` | the kiosk's own node; issues hold invoices | 127.0.0.1:8227 | 8228 | `infra/fnn/kiosk/config.yml` | `node-data/kiosk/` |
| `customer` | **demo custodial customer wallet**, run by the backend | 127.0.0.1:8237 | 8238 | `infra/fnn/customer/config.yml` | `node-data/customer/` |

The configs are the official `config/testnet/config.yml` from fnn v0.10.1 with only the ports and
node name changed.

## Windows (local development)

```powershell
npm run nodes:download   # fnn_v0.10.1-x86_64-windows.tar.gz (23 MB) from the GitHub release, SHA-256 checked
npm run nodes:init       # .env from .env.example + random secrets; new CKB key per node
npm run nodes:start      # starts both in the background, waits for node_info
npm run nodes:status     # pubkeys, peers, channels, CKB testnet address + on-chain balance
npm run nodes:stop
```

- Keys: `node-data/<node>/ckb/key`. `init` writes a random secp256k1 key in plaintext hex; fnn
  encrypts it in place on first start with `FIBER_SECRET_KEY_PASSWORD` (from `.env`, never the repo).
  Losing `.env` makes the key unreadable, so back up `.env` and `node-data/` together if the nodes hold funds.
- Logs: `node-data/<node>/fnn.log`. PIDs: `node-data/<node>/fnn.pid`.
- `nodes:stop` terminates the process (abrupt on Windows). fnn's store survives it, but avoid
  stopping a node while a payment is in flight.

## Funding (manual)

The CKB testnet faucet (https://faucet.nervos.org/) has a captcha: claim by hand for both
addresses printed by `npm run nodes:status`. The customer needs a bit more than
`SESSION_MAX_SHANNONS` (default 500 CKB); the kiosk auto-accepts channels and co-funds
`auto_accept_channel_ckb_funding_amount` (100 CKB by default), so it needs a few hundred CKB too.

Then:

```powershell
npm run channel:open           # connect customer -> kiosk, open a SESSION_MAX_SHANNONS channel, wait for ChannelReady
npm run spike:custom-records   # one hold invoice paid with custom_records, settled; prints findings
```

## Linux / Docker (hosting)

```sh
sh scripts/node-setup/download-fnn.sh   # fnn_v0.10.1-x86_64-linux-portable.tar.gz, SHA-256 checked
npm run nodes:init && npm run nodes:start
```

The same Node scripts work on Linux (they pick `fnn` instead of `fnn.exe`). For a container
image, run `download-fnn.sh` at build time, mount `node-data/` as a volume so keys and channel
state survive restarts, pass `FIBER_SECRET_KEY_PASSWORD` as a secret/env var, and keep port
8227/8237 unpublished: the server must reach fnn RPC over localhost (same container or a shared
network namespace), never a public interface. The compose file lands in `infra/` in Phase 3.
