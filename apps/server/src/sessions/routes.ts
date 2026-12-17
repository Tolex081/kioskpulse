// Session, event-stream and daemon-link routes. Every input is validated with zod.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { toJson, type IntervalInvoice, type Kiosk, type Repo, type Session } from '../db/repo.ts';
import type { FiberRpc } from '../fiber/rpc.ts';
import type { DaemonHub } from '../iot/hub.ts';
import { envelopeFromHeaders } from '../security/hmac.ts';
import type { RateLimiter } from '../security/rateLimit.ts';
import { openSse } from '../sse.ts';
import type { EventLog } from './events.ts';
import { kioskStatus } from './kioskStatus.ts';
import { receiptFor } from './receipt.ts';
import { ServiceError, type SessionService } from './service.ts';

export interface SessionRouteDeps {
  kioskRpc: FiberRpc;
  customerRpc: FiberRpc;
  repo: Repo;
  sessions: SessionService;
  events: EventLog;
  hub: DaemonHub;
  /** Session starts per client IP. */
  startLimiter: RateLimiter;
}

export const DAEMON_STREAM_PATH = '/api/daemon/stream';

const idParams = z.object({ id: z.uuid() });
const kioskParams = z.object({ id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/) });
/** Header carrying the secret handed out by POST /api/sessions; needed to stop that session. */
export const STOP_TOKEN_HEADER = 'x-stop-token';
const stopToken = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);
const startBody = z
  .object({
    kioskId: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
    /** Optional lower cap, decimal shannons as a string (u64 does not fit a JSON number). */
    capShannons: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .transform((v) => BigInt(v))
      .optional(),
  })
  .strict();
const eventsQuery = z.object({
  sessionId: z.uuid().optional(),
  after: z.coerce.number().int().min(0).optional(),
  /** Without `after` (or Last-Event-ID): how many of the newest events to replay first. */
  tail: z.coerce.number().int().min(0).max(1000).default(100),
});

function sendJson(reply: FastifyReply, status: number, body: unknown) {
  return reply.code(status).type('application/json; charset=utf-8').send(toJson(body));
}

function parse<T>(schema: z.ZodType<T>, value: unknown, reply: FastifyReply): T | undefined {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  void sendJson(reply, 400, { error: 'invalid_request', message: z.prettifyError(r.error) });
  return undefined;
}

export function kioskView(k: Kiosk) {
  return {
    id: k.id,
    name: k.name,
    kind: k.kind,
    fiberPubkey: k.fiber_pubkey,
    tariffShannonsPerWh: k.tariff_shannons_per_wh,
    intervalS: k.interval_s,
    maxSessionShannons: k.max_session_shannons,
    isDemo: k.is_demo,
    meter: 'simulated' as const,
  };
}

/** Public view of an interval. Nonce and preimage stay hidden until the interval is settled. */
function intervalView(i: IntervalInvoice) {
  const settled = i.status === 'settled';
  return {
    seq: i.seq,
    status: i.status,
    paymentHash: i.payment_hash,
    energyMwh: i.energy_mwh,
    amountShannons: i.amount_shannons,
    feeShannons: i.fee_shannons,
    recordHex: i.record_hex,
    nonceHex: settled ? i.nonce_hex : null,
    preimageHex: settled ? i.preimage_hex : null,
    payerConfirmed: i.payer_confirmed,
    createdAt: i.created_at,
    settledAt: i.settled_at,
  };
}

export function sessionView(s: Session, intervals: IntervalInvoice[], running: boolean, maxSessionMs: number | null = null) {
  return {
    id: s.id,
    kioskId: s.kiosk_id,
    status: s.status,
    running,
    stopReason: s.stop_reason,
    channelId: s.channel_id,
    customerPubkey: s.customer_pubkey,
    customerWallet: 'demo custodial (backend-run fnn)',
    capShannons: s.cap_shannons,
    startedAt: s.started_at,
    stoppedAt: s.stopped_at,
    /** When the session stops by itself (time limit), unix ms; null when there is no limit. */
    endsAt: maxSessionMs === null ? null : s.started_at + maxSessionMs,
    totalMwh: s.total_mwh,
    totalShannons: s.total_shannons,
    intervals: intervals.map(intervalView),
  };
}

export function registerSessionRoutes(app: FastifyInstance, deps: SessionRouteDeps): void {
  const { repo, sessions, events, hub } = deps;
  const view = (s: Session) => sessionView(s, repo.listIntervals(s.id), sessions.isRunning(s.id), sessions.maxSessionMs);

  const handleError = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ServiceError) return sendJson(reply, err.statusCode, { error: err.code, message: err.message });
    throw err;
  };

  app.get('/api/kiosks', async (_req, reply) => sendJson(reply, 200, { kiosks: repo.listKiosks().map(kioskView) }));

  app.get('/api/kiosks/:id/status', async (req, reply) => {
    const params = parse(kioskParams, req.params, reply);
    if (!params) return reply;
    const kiosk = repo.getKiosk(params.id);
    if (!kiosk) return sendJson(reply, 404, { error: 'kiosk_not_found', message: `no kiosk ${params.id}` });
    const status = await kioskStatus(
      { repo, hub, kioskRpc: deps.kioskRpc, customerRpc: deps.customerRpc, globalMaxShannons: sessions.globalMaxShannons, maxSessionMs: sessions.maxSessionMs },
      kiosk,
    );
    return sendJson(reply, 200, { kiosk: kioskView(kiosk), ...status });
  });

  app.get('/api/sessions', async (_req, reply) =>
    sendJson(reply, 200, { sessions: repo.listSessions(20).map(view) }),
  );

  app.post('/api/sessions', async (req, reply) => {
    const body = parse(startBody, req.body ?? {}, reply);
    if (!body) return reply;
    const limit = deps.startLimiter.take(`ip:${req.ip}`);
    if (!limit.ok) {
      events.log(null, 'security.rate_limited', { route: 'POST /api/sessions', retryAfterMs: limit.retryAfterMs });
      reply.header('retry-after', Math.ceil(limit.retryAfterMs / 1000));
      return sendJson(reply, 429, { error: 'rate_limited', message: 'too many session starts, try again later' });
    }
    try {
      const session = await sessions.start({
        kioskId: body.kioskId,
        clientIp: req.ip,
        ...(body.capShannons !== undefined ? { capShannons: body.capShannons } : {}),
      });
      // The stop token is returned once, to whoever started the session; only its hash is stored.
      return sendJson(reply, 201, { ...view(session), stopToken: session.stopToken });
    } catch (err) {
      return handleError(reply, err);
    }
  });

  app.get('/api/sessions/:id', async (req, reply) => {
    const params = parse(idParams, req.params, reply);
    if (!params) return reply;
    const s = sessions.get(params.id);
    if (!s) return sendJson(reply, 404, { error: 'session_not_found', message: `no session ${params.id}` });
    return sendJson(reply, 200, view(s));
  });

  app.post('/api/sessions/:id/stop', async (req, reply) => {
    const params = parse(idParams, req.params, reply);
    if (!params) return reply;
    if (!sessions.get(params.id)) return sendJson(reply, 404, { error: 'session_not_found', message: `no session ${params.id}` });
    const token = stopToken.safeParse(req.headers[STOP_TOKEN_HEADER]);
    if (!token.success || !sessions.checkStopToken(params.id, token.data)) {
      events.log(params.id, 'security.stop_refused', { reason: token.success ? 'wrong_token' : 'missing_token' });
      return sendJson(reply, 403, { error: 'forbidden', message: 'only the customer who started this session can stop it' });
    }
    try {
      return sendJson(reply, 200, view(await sessions.stop(params.id)));
    } catch (err) {
      return handleError(reply, err);
    }
  });

  app.get('/api/sessions/:id/receipt', async (req, reply) => {
    const params = parse(idParams, req.params, reply);
    if (!params) return reply;
    const receipt = receiptFor(repo, params.id);
    if (!receipt) return sendJson(reply, 404, { error: 'session_not_found', message: `no session ${params.id}` });
    return sendJson(reply, 200, receipt);
  });

  /** Activity log as Server-Sent Events: backlog after `after` (or Last-Event-ID), then live. */
  app.get('/api/events', async (req: FastifyRequest, reply) => {
    const query = parse(eventsQuery, req.query, reply);
    if (!query) return reply;
    const lastId = Number(req.headers['last-event-id']);
    const after = query.after ?? (Number.isInteger(lastId) ? lastId : 0);
    const stream = openSse(req, reply);
    const matches = (sessionId: string | null) => !query.sessionId || sessionId === query.sessionId;
    let sentUpTo = after;
    const unsubscribe = events.subscribe((e) => {
      if (e.id > sentUpTo && matches(e.sessionId)) {
        sentUpTo = e.id;
        stream.send(e.type, toJson(e), e.id);
      }
    });
    stream.onClose(unsubscribe);
    const resuming = query.after !== undefined || Number.isInteger(lastId);
    const backlog = resuming
      ? repo.listEvents({ afterId: after, limit: 1000, ...(query.sessionId ? { sessionId: query.sessionId } : {}) })
      : repo.listRecentEvents(query.tail, query.sessionId);
    for (const e of backlog) {
      if (e.id > sentUpTo) {
        sentUpTo = e.id;
        stream.send(e.type, toJson(e), e.id);
      }
    }
    return reply;
  });

  /**
   * The same activity log as plain JSON, for clients behind proxies that buffer Server-Sent Events
   * (Cloudflare quick tunnels, Vercel rewrites). The web app falls back to polling this.
   */
  app.get('/api/events/log', async (req: FastifyRequest, reply) => {
    const query = parse(eventsQuery, req.query, reply);
    if (!query) return reply;
    const list =
      query.after !== undefined
        ? repo.listEvents({ afterId: query.after, limit: 1000, ...(query.sessionId ? { sessionId: query.sessionId } : {}) })
        : repo.listRecentEvents(query.tail, query.sessionId);
    return sendJson(reply.header('cache-control', 'no-store'), 200, { events: list });
  });

  /** IoT daemon subscribes here. The request itself must carry a fresh signed envelope in headers. */
  app.get(DAEMON_STREAM_PATH, async (req, reply) => {
    const verified = hub.verifySubscribe(envelopeFromHeaders(req.headers, `GET ${DAEMON_STREAM_PATH}`));
    if (!verified.ok) {
      events.log(null, 'daemon.subscribe_rejected', { reason: verified.reason });
      return sendJson(reply, 401, { error: 'unauthorized', message: verified.reason });
    }
    const stream = openSse(req, reply);
    stream.onClose(hub.subscribe((env) => stream.send('relay.command', JSON.stringify(env))));
    return reply;
  });

  /** IoT daemon reports a relay change in a signed envelope. */
  app.post('/api/daemon/report', async (req, reply) => {
    const result = hub.report(req.body);
    if (!result.ok) return sendJson(reply, 401, { error: 'unauthorized', message: result.reason });
    return sendJson(reply, 202, { accepted: true });
  });
}
