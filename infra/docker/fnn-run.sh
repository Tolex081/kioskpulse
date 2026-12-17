#!/bin/sh
# Runs one fnn node in the foreground inside the app image: `sh infra/docker/fnn-run.sh kiosk|customer`.
# On first start it writes a fresh CKB key into the node's data volume; fnn encrypts it with
# FIBER_SECRET_KEY_PASSWORD. RPC listens on 127.0.0.1 only (see infra/fnn/<node>/config.yml).
set -eu
NODE="${1:?usage: fnn-run.sh kiosk|customer}"
case "$NODE" in kiosk|customer) ;; *) echo "unknown node $NODE" >&2; exit 2 ;; esac
: "${FIBER_SECRET_KEY_PASSWORD:?FIBER_SECRET_KEY_PASSWORD must be set}"
node scripts/node-setup/ensure-key.ts "$NODE"
export RUST_LOG="${RUST_LOG:-info}"
exec /opt/fnn/fnn -c "infra/fnn/$NODE/config.yml" -d "node-data/$NODE"
