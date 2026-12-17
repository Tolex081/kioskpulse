# KioskPulse images for the VPS deployment (see infra/DEPLOY.md). Build from the repo root:
#   docker compose -f infra/docker-compose.yml build
# Targets:
#   app   - Node 26 + fnn v0.10.1 (Linux portable, SHA-256 checked). Runs the fnn nodes, the API server
#           and the IoT daemon (one process per container, chosen by the compose command).
#   caddy - Caddy 2 serving the built PWA and proxying /api to the server on localhost.

FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/daemon/package.json apps/daemon/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

FROM deps AS web
COPY tsconfig.base.json ./
COPY apps/web apps/web
RUN npm run build -w @kioskpulse/web

FROM node:26-bookworm-slim AS app
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# fnn binary: downloaded and checksum-verified at build time, kept outside the data volumes.
COPY scripts/node-setup/download-fnn.sh scripts/node-setup/download-fnn.sh
RUN sh scripts/node-setup/download-fnn.sh \
  && mkdir -p /opt/fnn && mv node-data/bin/fnn-v0.10.1/* /opt/fnn/ && rm -rf node-data
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/daemon/package.json apps/daemon/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund -w @kioskpulse/server -w @kioskpulse/daemon --include-workspace-root
COPY tsconfig.base.json .env.example ./
COPY apps/server apps/server
COPY apps/daemon apps/daemon
COPY scripts scripts
COPY infra/fnn infra/fnn
COPY infra/docker infra/docker
# Data dirs are volumes; create them owned by the unprivileged user so fnn and SQLite can write.
RUN mkdir -p node-data/kiosk node-data/customer node-data/bin data \
  && ln -s /opt/fnn node-data/bin/fnn-v0.10.1 \
  && chown -R node:node node-data data
USER node
ENV NODE_ENV=production
CMD ["node", "apps/server/src/index.ts"]

FROM caddy:2 AS caddy
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=web /app/apps/web/dist /srv
