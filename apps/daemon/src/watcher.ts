// The daemon's link to the server: subscribes to relay commands over Server-Sent Events, with the
// subscribe request itself signed; verifies every command's HMAC signature, timestamp and id
// (replays refused); and reports relay changes back in signed envelopes.
import {
  createVerifier,
  envelopeHeaders,
  signEnvelope,
  type SignedEnvelope,
} from '../../server/src/security/hmac.ts';
import { relayCommandSchema, type RelayCommand } from './controller.ts';

export const STREAM_PATH = '/api/daemon/stream';
export const REPORT_PATH = '/api/daemon/report';

export interface SseFrame {
  event: string;
  data: string;
  id?: string;
}

/** Incremental SSE parser: feed text chunks, get complete frames. Comments and retry lines are skipped. */
export function createSseParser() {
  let buffer = '';
  return (chunk: string): SseFrame[] => {
    buffer += chunk.replace(/\r\n/g, '\n');
    const frames: SseFrame[] = [];
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const frame: SseFrame = { event: 'message', data: '' };
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':') || line === '') continue;
        const i = line.indexOf(':');
        const field = i < 0 ? line : line.slice(0, i);
        const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
        if (field === 'event') frame.event = value;
        else if (field === 'data') data.push(value);
        else if (field === 'id') frame.id = value;
      }
      if (data.length === 0) continue;
      frame.data = data.join('\n');
      frames.push(frame);
    }
    return frames;
  };
}

export interface RelayReport {
  type: 'relay.changed';
  kioskId: string;
  sessionId: string | null;
  from: 'on' | 'off';
  to: 'on' | 'off';
  reason: string;
  relayKind: 'simulated' | 'physical';
  at: number;
}

export interface ServerLinkOptions {
  serverUrl: string;
  secret: string;
  onCommand: (cmd: RelayCommand) => void;
  onConnect?: () => void;
  onDisconnect?: (reason: string) => void;
  onRejected?: (reason: string) => void;
  fetch?: typeof fetch;
  /** Reconnect backoff bounds. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

export function createServerLink(o: ServerLinkOptions) {
  const doFetch = o.fetch ?? fetch;
  const verifier = createVerifier({ secret: o.secret });
  const stopper = new AbortController();
  const minBackoff = o.minBackoffMs ?? 500;
  const maxBackoff = o.maxBackoffMs ?? 10_000;

  function handleFrame(frame: SseFrame): void {
    if (frame.event !== 'relay.command') return;
    let env: unknown;
    try {
      env = JSON.parse(frame.data) as SignedEnvelope;
    } catch {
      return o.onRejected?.('malformed');
    }
    const verified = verifier.verify(env);
    if (!verified.ok) return o.onRejected?.(verified.reason);
    const parsed = relayCommandSchema.safeParse(JSON.parse(verified.body));
    if (!parsed.success) return o.onRejected?.('malformed');
    o.onCommand(parsed.data);
  }

  async function connectOnce(): Promise<void> {
    const auth = signEnvelope(o.secret, `GET ${STREAM_PATH}`);
    const res = await doFetch(new URL(STREAM_PATH, o.serverUrl), {
      headers: { accept: 'text/event-stream', ...envelopeHeaders(auth) },
      signal: stopper.signal,
    });
    if (!res.ok || !res.body) throw new Error(`stream refused: HTTP ${res.status}`);
    o.onConnect?.();
    const parse = createSseParser();
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      for (const frame of parse(decoder.decode(chunk, { stream: true }))) handleFrame(frame);
    }
    throw new Error('stream closed by server');
  }

  return {
    /** Connects and keeps reconnecting with backoff until stop(). */
    async run(): Promise<void> {
      let backoff = minBackoff;
      while (!stopper.signal.aborted) {
        const startedAt = Date.now();
        try {
          await connectOnce();
        } catch (err) {
          if (stopper.signal.aborted) break;
          o.onDisconnect?.((err as Error).message);
        }
        if (Date.now() - startedAt > 30_000) backoff = minBackoff;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, maxBackoff);
      }
    },

    async report(report: RelayReport): Promise<boolean> {
      const env = signEnvelope(o.secret, JSON.stringify(report));
      try {
        const res = await doFetch(new URL(REPORT_PATH, o.serverUrl), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(env),
          signal: AbortSignal.timeout(5_000),
        });
        return res.status === 202;
      } catch {
        return false;
      }
    },

    stop(): void {
      stopper.abort();
    },
  };
}

export type ServerLink = ReturnType<typeof createServerLink>;
