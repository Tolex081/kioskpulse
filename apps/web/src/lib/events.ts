// Server-Sent Events from GET /api/events, read with fetch so every event name (= event type)
// arrives without registering listeners per type, and reconnects resume after the last id seen.
import { z } from 'zod';
import { eventSchema, type ServerEvent } from './api.ts';
import { ckb, shortHex, wh } from './format.ts';

export interface SseFrame {
  id?: string;
  event?: string;
  data: string;
}

/** Incremental SSE parser: feed it chunks, it returns the complete frames so far. */
export function createSseParser() {
  let buffer = '';
  return (chunk: string): SseFrame[] => {
    buffer += chunk.replace(/\r\n?/g, '\n');
    const frames: SseFrame[] = [];
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const frame: SseFrame = { data: '' };
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line === '' || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'data') data.push(value);
        else if (field === 'id') frame.id = value;
        else if (field === 'event') frame.event = value;
      }
      if (data.length === 0) continue;
      frame.data = data.join('\n');
      frames.push(frame);
    }
    return frames;
  };
}

/** 'polling': a proxy on the way buffers the stream, so the log is fetched as JSON every few seconds. */
export type StreamStatus = 'connecting' | 'live' | 'polling' | 'reconnecting';

export interface StreamOptions {
  sessionId?: string;
  /** Newest events to replay on first connect. */
  tail?: number;
  onEvent: (e: ServerEvent) => void;
  onStatus: (s: StreamStatus) => void;
  /** No byte from the stream within this long means a buffering proxy: switch to polling. */
  firstByteMs?: number;
  pollMs?: number;
}

const logSchema = z.object({ events: z.array(z.unknown()) });

/** Opens the event stream and keeps it open (backoff 1 s → 10 s). Returns a function that closes it. */
export function openEventStream(o: StreamOptions): () => void {
  const controller = new AbortController();
  let lastId: number | undefined;
  let backoff = 1000;

  const firstByteMs = o.firstByteMs ?? 4000;
  const pollMs = o.pollMs ?? 1500;
  let buffered = false;

  const url = (path: string) => {
    const q = new URLSearchParams();
    if (o.sessionId) q.set('sessionId', o.sessionId);
    if (lastId !== undefined) q.set('after', String(lastId));
    else if (o.tail !== undefined) q.set('tail', String(o.tail));
    const s = q.toString();
    return `${path}${s ? `?${s}` : ''}`;
  };

  const deliver = (json: unknown) => {
    const e = eventSchema.safeParse(json);
    if (!e.success) return;
    if (lastId !== undefined && e.data.id <= lastId) return;
    lastId = e.data.id;
    o.onEvent(e.data);
  };

  async function connectOnce(): Promise<void> {
    // One attempt; aborted by the outer controller or when no byte arrives in time.
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    controller.signal.addEventListener('abort', stop);
    const timer = setTimeout(() => {
      buffered = true;
      attempt.abort();
    }, firstByteMs);
    try {
      const res = await fetch(url('/api/events'), { signal: attempt.signal, headers: { accept: 'text/event-stream' } });
      if (!res.ok || !res.body) throw new Error(`events: HTTP ${res.status}`);
      const parse = createSseParser();
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let first = true;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        if (first) {
          // The server writes ": connected" at once, so the first chunk proves the stream flows.
          first = false;
          clearTimeout(timer);
          o.onStatus('live');
          backoff = 1000;
        }
        for (const frame of parse(value)) {
          try {
            deliver(JSON.parse(frame.data));
          } catch {
            // not JSON: ignore the frame
          }
        }
      }
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', stop);
    }
  }

  async function pollOnce(): Promise<void> {
    const res = await fetch(url('/api/events/log'), { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`events log: HTTP ${res.status}`);
    const body = logSchema.parse(await res.json());
    for (const e of body.events) deliver(e);
  }

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  void (async () => {
    o.onStatus('connecting');
    while (!controller.signal.aborted && !buffered) {
      try {
        await connectOnce();
      } catch {
        // fall through to reconnect, or to polling when the stream was buffered
      }
      if (controller.signal.aborted || buffered) break;
      o.onStatus('reconnecting');
      await wait(backoff);
      backoff = Math.min(backoff * 2, 10_000);
    }
    while (!controller.signal.aborted) {
      try {
        await pollOnce();
        o.onStatus('polling');
        backoff = 1000;
        await wait(pollMs);
      } catch {
        if (controller.signal.aborted) return;
        o.onStatus('reconnecting');
        await wait(backoff);
        backoff = Math.min(backoff * 2, 10_000);
      }
    }
  })();

  return () => controller.abort();
}

export type EventTone = 'payment' | 'relay' | 'security' | 'session' | 'system';

export interface EventLine {
  tone: EventTone;
  title: string;
  detail: string;
}

type P = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));
const amt = (v: unknown, decimals = 4) => (typeof v === 'string' && /^[0-9]+$/.test(v) ? `${ckb(v, decimals)} CKB` : '');
const hash = (v: unknown) => (typeof v === 'string' ? shortHex(v) : '');

/** One readable console line per event. Unknown types still render, by name. */
export function describeEvent(e: ServerEvent): EventLine {
  const p = (e.payload && typeof e.payload === 'object' ? e.payload : {}) as P;
  switch (e.type) {
    case 'session.started':
      return { tone: 'session', title: 'Session started', detail: `cap ${amt(p.capShannons)} · channel ${hash(p.channelId)} · meter ${str(p.meter)}` };
    case 'interval.invoice_created':
      return {
        tone: 'payment',
        title: `Hold invoice #${num(p.seq) + 1}`,
        detail: `${amt(p.amountShannons, 5)} for ${wh(num(p.energyMwh), 3)} Wh at ${num(p.powerW).toFixed(1)} W · hash ${hash(p.paymentHash)}`,
      };
    case 'interval.payment_sent':
      return { tone: 'payment', title: `Wallet paid #${num(p.seq) + 1}`, detail: `meter record in custom_records 0x4b50 · ${str(p.payerStatus)}` };
    case 'interval.held':
      return { tone: 'payment', title: `Payment held #${num(p.seq) + 1}`, detail: `kiosk sees the TLC (invoice Received)` };
    case 'interval.settled':
      return { tone: 'payment', title: `Settled #${num(p.seq) + 1}`, detail: `${amt(p.amountShannons, 5)} · preimage revealed · hash ${hash(p.paymentHash)}` };
    case 'interval.payer_confirmed':
      return { tone: 'payment', title: 'Payer confirmed', detail: `same preimage and record on the wallet node · fee ${amt(p.feeShannons, 5) || '0 CKB'}` };
    case 'interval.payer_mismatch':
    case 'interval.payer_unconfirmed':
      return { tone: 'security', title: 'Payer not confirmed', detail: `${hash(p.paymentHash)} ${str(p.payerStatus)}` };
    case 'interval.cancelled':
      return { tone: 'payment', title: 'Invoice cancelled', detail: `${hash(p.paymentHash)} · ${str(p.reason)} · held funds return to the wallet` };
    case 'interval.cancel_failed':
      return { tone: 'security', title: 'Cancel failed', detail: `${hash(p.paymentHash)} · ${str(p.error)}` };
    case 'relay.command':
      return { tone: 'relay', title: `Relay command ${str(p.state).toUpperCase()}`, detail: `${str(p.reason)} · signed · ${num(p.daemons)} daemon(s)` };
    case 'relay.changed':
      return { tone: 'relay', title: `Relay ${str(p.to).toUpperCase()}`, detail: `${str(p.relayKind)} relay · ${str(p.reason)}` };
    case 'session.stopping':
      return { tone: 'session', title: 'Stopping', detail: str(p.reason) };
    case 'session.stopped':
    case 'session.failed':
      return {
        tone: e.type === 'session.failed' ? 'security' : 'session',
        title: e.type === 'session.failed' ? 'Session failed' : 'Session stopped',
        detail: `${str(p.reason)} · ${num(p.intervals)} intervals · ${wh(num(p.totalMwh), 3)} Wh · ${amt(p.totalShannons)}`,
      };
    case 'security.stop_refused':
      return { tone: 'security', title: 'Stop refused', detail: `${str(p.reason).replace('_', ' ')}: only the phone that started a session can stop it` };
    case 'security.spend_refused':
      return { tone: 'security', title: 'Spend refused', detail: `${str(p.reason)} · ${str(p.detail)}` };
    case 'security.rate_limited':
      return { tone: 'security', title: 'Rate limited', detail: str(p.route) || `interval ${num(p.seq) + 1}` };
    case 'session.error':
      return { tone: 'security', title: 'Session error', detail: str(p.error) };
    case 'daemon.connected':
    case 'daemon.disconnected':
      return { tone: 'system', title: e.type === 'daemon.connected' ? 'IoT daemon connected' : 'IoT daemon disconnected', detail: `${num(p.daemons)} connected` };
    default:
      if (e.type.startsWith('security.') || e.type.endsWith('_rejected')) {
        return { tone: 'security', title: e.type, detail: str(p.reason ?? p.route ?? '') };
      }
      return { tone: 'system', title: e.type, detail: '' };
  }
}
