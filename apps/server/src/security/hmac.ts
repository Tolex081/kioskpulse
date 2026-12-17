// HMAC-signed, timestamped messages between the server and the IoT daemon.
//   sig = hex(HMAC-SHA256(secret, `${id}.${ts}.${body}`))
// The receiver rejects a bad signature, a timestamp outside the allowed skew, and any id it has
// already accepted within that window (replay). Shared by apps/server and apps/daemon.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export interface SignedEnvelope {
  /** Unique message id (UUID). */
  id: string;
  /** Sender's clock, unix ms. */
  ts: number;
  /** The payload, already serialised as a string (usually JSON). */
  body: string;
  sig: string;
}

export const MIN_SECRET_LENGTH = 32;
export const DEFAULT_MAX_SKEW_MS = 30_000;

function assertSecret(secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) throw new Error(`HMAC secret must be at least ${MIN_SECRET_LENGTH} characters`);
}

export function computeSignature(secret: string, id: string, ts: number, body: string): string {
  return createHmac('sha256', secret).update(`${id}.${ts}.${body}`).digest('hex');
}

export function signEnvelope(secret: string, body: string, opts: { id?: string; ts?: number } = {}): SignedEnvelope {
  assertSecret(secret);
  const id = opts.id ?? randomUUID();
  const ts = opts.ts ?? Date.now();
  return { id, ts, body, sig: computeSignature(secret, id, ts, body) };
}

export type VerifyResult =
  | { ok: true; body: string }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'stale' | 'replay' };

export interface VerifierOptions {
  secret: string;
  maxSkewMs?: number;
  now?: () => number;
}

export function createVerifier(options: VerifierOptions) {
  assertSecret(options.secret);
  const maxSkewMs = options.maxSkewMs ?? DEFAULT_MAX_SKEW_MS;
  const now = options.now ?? Date.now;
  /** id → time after which it can be forgotten (its ts can no longer pass the skew check). */
  const seen = new Map<string, number>();

  function prune(t: number): void {
    for (const [id, forgetAt] of seen) if (forgetAt < t) seen.delete(id);
  }

  return {
    verify(env: unknown): VerifyResult {
      if (typeof env !== 'object' || env === null) return { ok: false, reason: 'malformed' };
      const { id, ts, body, sig } = env as Record<string, unknown>;
      if (typeof id !== 'string' || id.length === 0 || id.length > 100) return { ok: false, reason: 'malformed' };
      if (typeof ts !== 'number' || !Number.isSafeInteger(ts)) return { ok: false, reason: 'malformed' };
      if (typeof body !== 'string' || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) {
        return { ok: false, reason: 'malformed' };
      }
      const expected = Buffer.from(computeSignature(options.secret, id, ts, body), 'hex');
      if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return { ok: false, reason: 'bad_signature' };
      const t = now();
      if (Math.abs(t - ts) > maxSkewMs) return { ok: false, reason: 'stale' };
      prune(t);
      if (seen.has(id)) return { ok: false, reason: 'replay' };
      seen.set(id, ts + maxSkewMs);
      return { ok: true, body };
    },
  };
}

export type Verifier = ReturnType<typeof createVerifier>;

/** Header names used when a signed envelope rides on an HTTP request instead of in its body. */
export const SIGNED_HEADERS = { id: 'x-kp-id', ts: 'x-kp-ts', sig: 'x-kp-sig' } as const;

export function envelopeHeaders(env: SignedEnvelope): Record<string, string> {
  return { [SIGNED_HEADERS.id]: env.id, [SIGNED_HEADERS.ts]: String(env.ts), [SIGNED_HEADERS.sig]: env.sig };
}

export function envelopeFromHeaders(headers: Record<string, unknown>, body: string): unknown {
  const ts = Number(headers[SIGNED_HEADERS.ts]);
  return { id: headers[SIGNED_HEADERS.id], ts: Number.isFinite(ts) ? ts : undefined, body, sig: headers[SIGNED_HEADERS.sig] };
}
