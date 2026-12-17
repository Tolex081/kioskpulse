// Fastify app factory. Routes are kept small; dependencies are injected so tests can use fakes.
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.ts';
import { createRepo, openDatabase, type Repo } from './db/repo.ts';
import { seedDemoData } from './db/seed.ts';
import type { FiberRpc } from './fiber/rpc.ts';
import { createDaemonHub, type DaemonHub } from './iot/hub.ts';
import { getNodeStatus } from './nodes.ts';
import { createRateLimiter } from './security/rateLimit.ts';
import { createEventLog, type EventLog } from './sessions/events.ts';
import { registerSessionRoutes } from './sessions/routes.ts';
import { createSessionService, type SessionService, type SessionServiceDeps } from './sessions/service.ts';

/** Session starts allowed per client IP per minute. */
export const SESSION_STARTS_PER_MIN = 10;

export interface AppServices {
  repo: Repo;
  events: EventLog;
  hub: DaemonHub;
  sessions: SessionService;
}

export interface AppDeps {
  kioskRpc: FiberRpc;
  customerRpc: FiberRpc;
  logger?: boolean;
  /** "loopback": trust X-Forwarded-For from a proxy on 127.0.0.1/::1 (see TRUST_PROXY). */
  trustProxy?: 'loopback';
  /** Billing, sessions and the daemon link. Without it only health and node status are served. */
  services?: AppServices;
}

export type ServiceOptions = Pick<
  Config,
  'DATABASE_PATH' | 'DAEMON_HMAC_SECRET' | 'SESSION_MAX_SHANNONS' | 'INTERVAL_SECONDS' | 'INVOICE_RATE_LIMIT_PER_MIN' | 'PAYMENT_GRACE_SECONDS' | 'FIBER_CURRENCY'
> &
  Partial<Pick<Config, 'SESSION_MAX_SECONDS'>> &
  Partial<Pick<SessionServiceDeps, 'meterFor' | 'now' | 'pollMs'>>;

/** Opens the database, seeds the demo kiosk and wires the session service and daemon hub. */
export function createServices(kioskRpc: FiberRpc, customerRpc: FiberRpc, o: ServiceOptions): AppServices {
  const repo = createRepo(openDatabase(o.DATABASE_PATH));
  seedDemoData(repo, o.INTERVAL_SECONDS);
  const events = createEventLog(repo, o.now);
  const hub = createDaemonHub({ secret: o.DAEMON_HMAC_SECRET, events, ...(o.now ? { now: o.now } : {}) });
  const sessions = createSessionService({
    repo,
    kioskRpc,
    customerRpc,
    events,
    hub,
    invoiceLimiter: createRateLimiter({ limit: o.INVOICE_RATE_LIMIT_PER_MIN, windowMs: 60_000 }),
    globalMaxShannons: o.SESSION_MAX_SHANNONS,
    currency: o.FIBER_CURRENCY,
    paymentGraceMs: o.PAYMENT_GRACE_SECONDS * 1000,
    ...(o.SESSION_MAX_SECONDS ? { maxSessionMs: o.SESSION_MAX_SECONDS * 1000 } : {}),
    ...(o.meterFor ? { meterFor: o.meterFor } : {}),
    ...(o.now ? { now: o.now } : {}),
    ...(o.pollMs ? { pollMs: o.pollMs } : {}),
  });
  return { repo, events, hub, sessions };
}

const startedAt = Date.now();

const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'x-real-ip', 'x-vercel-id'];

/** True when a request was relayed by a proxy or tunnel rather than sent straight to this process. */
export function isProxied(headers: Record<string, unknown>): boolean {
  return PROXY_HEADERS.some((h) => headers[h] !== undefined);
}

export function buildApp(deps: AppDeps): FastifyInstance {
  // forceCloseConnections: open SSE streams (daemon, event log) must not block shutdown.
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: 16 * 1024,
    forceCloseConnections: true,
    ...(deps.trustProxy ? { trustProxy: deps.trustProxy } : {}),
  });

  // Proxies (Vercel rewrites among them) give a body-less POST such as Stop a content type of their
  // own. Any type without a parser is accepted only when the body is empty; anything else is 415.
  app.addContentTypeParser('*', { parseAs: 'string' }, (req, body, done) => {
    if (body === '') return done(null, undefined);
    req.log.warn({ contentType: req.headers['content-type'] }, 'refused body with unsupported content type');
    done(Object.assign(new Error('Unsupported Media Type'), { statusCode: 415 }), undefined);
  });

  // The daemon link is for the IoT daemon on this host only. A request that came through a proxy or a
  // tunnel (Caddy, Cloudflare, Vercel all add one of these headers) never reaches it, even though every
  // daemon message is HMAC-signed as well.
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/daemon/') && isProxied(req.headers)) {
      return reply.code(404).send({ error: 'not_found' });
    }
  });

  app.get('/api/health', async () => ({
    status: 'ok' as const,
    service: 'kioskpulse-server',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    time: new Date().toISOString(),
  }));

  app.get('/api/nodes', async () => {
    const nodes = await Promise.all([
      getNodeStatus('kiosk', deps.kioskRpc),
      getNodeStatus('customer', deps.customerRpc),
    ]);
    return { network: 'CKB testnet', nodes };
  });

  if (deps.services) {
    const { repo, sessions, events, hub } = deps.services;
    registerSessionRoutes(app, {
      kioskRpc: deps.kioskRpc,
      customerRpc: deps.customerRpc,
      repo,
      sessions,
      events,
      hub,
      startLimiter: createRateLimiter({ limit: SESSION_STARTS_PER_MIN, windowMs: 60_000 }),
    });
    app.addHook('onClose', async () => {
      await sessions.stopAll();
    });
  }

  return app;
}
