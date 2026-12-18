// Typed client for the KioskPulse server. Every response is validated with zod at the boundary.
// Shannon amounts arrive as decimal strings (u64 does not fit a JSON number).
import { z } from 'zod';

const shannons = z.string().regex(/^-?[0-9]+$/);
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);

const health = z.object({ status: z.literal('ok'), service: z.string(), uptimeSeconds: z.number(), time: z.string() });
export type Health = z.infer<typeof health>;

const nodeStatus = z.discriminatedUnion('reachable', [
  z.object({
    role: z.enum(['kiosk', 'customer']),
    reachable: z.literal(true),
    version: z.string(),
    pubkey: z.string(),
    nodeName: z.string().nullable(),
    peers: z.number(),
    channels: z.number(),
    pendingChannels: z.number(),
  }),
  z.object({ role: z.enum(['kiosk', 'customer']), reachable: z.literal(false), error: z.string() }),
]);
const nodes = z.object({ network: z.string(), nodes: z.array(nodeStatus) });
export type NodeStatus = z.infer<typeof nodeStatus>;

export const kioskSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  fiberPubkey: z.string().nullable(),
  tariffShannonsPerWh: shannons,
  intervalS: z.number(),
  maxSessionShannons: shannons,
  isDemo: z.boolean(),
  meter: z.enum(['simulated', 'physical']),
});
export type Kiosk = z.infer<typeof kioskSchema>;

const nodePart = z.discriminatedUnion('reachable', [
  z.object({ reachable: z.literal(true), pubkey: z.string(), version: z.string(), peers: z.number() }),
  z.object({ reachable: z.literal(false), error: z.string() }),
]);

export const kioskStatusSchema = z.object({
  kiosk: kioskSchema,
  network: z.string(),
  kioskNode: nodePart,
  customerWallet: z.intersection(z.object({ kind: z.string() }), nodePart),
  channel: z
    .object({
      channelId: hex,
      state: z.string(),
      ready: z.boolean(),
      spendableShannons: shannons,
      customerBalanceShannons: shannons,
      kioskBalanceShannons: shannons,
    })
    .nullable(),
  channelError: z.string().nullable(),
  sessionCapShannons: shannons,
  maxSessionSeconds: z.number().nullable(),
  activeSession: z.object({ id: z.string(), status: z.string(), startedAt: z.number() }).nullable(),
  relay: z.object({ state: z.enum(['on', 'off', 'unknown']), at: z.number().nullable(), relayKind: z.string() }),
  daemonConnected: z.boolean(),
});
export type KioskStatus = z.infer<typeof kioskStatusSchema>;

export const INTERVAL_STATUSES = ['open', 'received', 'settled', 'cancelled', 'expired'] as const;
export type IntervalStatus = (typeof INTERVAL_STATUSES)[number];

export const intervalSchema = z.object({
  seq: z.number(),
  status: z.enum(INTERVAL_STATUSES),
  paymentHash: hex,
  energyMwh: z.number(),
  amountShannons: shannons,
  feeShannons: shannons.nullable(),
  recordHex: hex,
  nonceHex: hex.nullable(),
  preimageHex: hex.nullable(),
  payerConfirmed: z.boolean().nullable(),
  createdAt: z.number(),
  settledAt: z.number().nullable(),
});
export type Interval = z.infer<typeof intervalSchema>;

export const SESSION_STATUSES = ['pending', 'active', 'stopped', 'failed'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const sessionSchema = z.object({
  id: z.uuid(),
  kioskId: z.string(),
  status: z.enum(SESSION_STATUSES),
  running: z.boolean(),
  stopReason: z.string().nullable(),
  channelId: z.string(),
  customerPubkey: z.string(),
  customerWallet: z.string(),
  capShannons: shannons,
  startedAt: z.number(),
  stoppedAt: z.number().nullable(),
  endsAt: z.number().nullable(),
  totalMwh: z.number(),
  totalShannons: shannons,
  intervals: z.array(intervalSchema),
});
export type Session = z.infer<typeof sessionSchema>;

const startedSchema = sessionSchema.extend({ stopToken: z.string() });

const receiptLine = z.object({
  seq: z.number(),
  energyMwh: z.number(),
  amountShannons: shannons,
  feeShannons: shannons.nullable(),
  paymentHash: hex,
  recordHex: hex,
  nonceHex: hex,
  preimageHex: hex,
  settledAt: z.number().nullable(),
  payerConfirmed: z.boolean().nullable(),
  verification: z.object({ ok: z.boolean() }).loose(),
});
export const receiptSchema = z.object({
  receiptVersion: z.literal(1),
  final: z.boolean(),
  session: z.object({
    id: z.uuid(),
    status: z.enum(SESSION_STATUSES),
    stopReason: z.string().nullable(),
    startedAt: z.number(),
    stoppedAt: z.number().nullable(),
    channelId: z.string(),
    customerPubkey: z.string(),
    customerWallet: z.string(),
    capShannons: shannons,
  }),
  kiosk: z.object({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
    fiberPubkey: z.string().nullable(),
    tariffShannonsPerWh: shannons,
    intervalS: z.number(),
    isDemo: z.boolean(),
    meter: z.string(),
  }),
  lines: z.array(receiptLine),
  notBilled: z.array(z.object({ seq: z.number(), paymentHash: hex, status: z.string(), amountShannons: shannons })),
  totals: z.object({ intervals: z.number(), energyMwh: z.number(), amountShannons: shannons, feeShannons: shannons }),
  verification: z.object({ formula: z.string(), recordLayout: z.string(), allLinesVerify: z.boolean(), allPayerConfirmed: z.boolean() }),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const eventSchema = z.object({
  id: z.number(),
  sessionId: z.string().nullable(),
  type: z.string(),
  payload: z.unknown(),
  at: z.number(),
});
export type ServerEvent = z.infer<typeof eventSchema>;

const errorBody = z.object({ error: z.string(), message: z.string().optional() });

/** An HTTP error with the server's error code (kiosk_busy, no_channel, forbidden, …). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Gateway errors a proxy on the way (Vercel, a tunnel) returns now and then without reaching the API. */
const TRANSIENT = new Set([502, 503, 504]);
export const RETRY_DELAY_MS = 400;

type RequestOpts = { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; retry?: boolean };

/**
 * One fetch, repeated once after a short pause on a network error or a gateway error when `retry`
 * is set. Only for requests that are safe to repeat: reads, and Stop (stopping twice is a no-op).
 */
export async function fetchWithRetry(path: string, init: RequestInit, retry: boolean): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = !retry || attempt === 1;
    try {
      const res = await fetch(path, init);
      if (last || !TRANSIENT.has(res.status)) return res;
    } catch (err) {
      if ((err as Error).name === 'AbortError' || last) throw err;
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, schema: z.ZodType<T>, opts: RequestOpts = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithRetry(
      path,
      {
        method,
        headers: { ...(opts.headers ?? {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      },
      opts.retry ?? method === 'GET',
    );
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'offline', 'Cannot reach the kiosk server. Check the connection and try again.');
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = errorBody.safeParse(json);
    throw new ApiError(res.status, e.success ? e.data.error : 'http_error', e.success ? (e.data.message ?? e.data.error) : `HTTP ${res.status}`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ApiError(res.status, 'bad_response', `${path}: unexpected response from the server`);
  return parsed.data;
}

export const api = {
  health: (signal?: AbortSignal) => request('GET', '/api/health', health, signal ? { signal } : {}),
  nodes: (signal?: AbortSignal) => request('GET', '/api/nodes', nodes, signal ? { signal } : {}),
  kioskStatus: (kioskId: string, signal?: AbortSignal) =>
    request('GET', `/api/kiosks/${encodeURIComponent(kioskId)}/status`, kioskStatusSchema, signal ? { signal } : {}),
  session: (id: string, signal?: AbortSignal) => request('GET', `/api/sessions/${encodeURIComponent(id)}`, sessionSchema, signal ? { signal } : {}),
  startSession: (kioskId: string) => request('POST', '/api/sessions', startedSchema, { body: { kioskId } }),
  stopSession: (id: string, stopToken: string) =>
    request('POST', `/api/sessions/${encodeURIComponent(id)}/stop`, sessionSchema, { headers: { 'x-stop-token': stopToken }, retry: true }),
  receipt: (id: string, signal?: AbortSignal) =>
    request('GET', `/api/sessions/${encodeURIComponent(id)}/receipt`, receiptSchema, signal ? { signal } : {}),
};

/** Plain-words message for an error shown to the customer. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'kiosk_busy':
        return 'Someone is already charging at this booth. Please wait until their session ends.';
      case 'no_channel':
        return 'The payment channel to this booth is not open yet.';
      case 'node_unreachable':
        return 'The booth’s Fiber node is not answering right now.';
      case 'rate_limited':
        return 'Too many attempts. Wait a minute and try again.';
      case 'forbidden':
        return 'Only the phone that started this session can stop it.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
