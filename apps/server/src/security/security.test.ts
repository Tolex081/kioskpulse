import { describe, expect, it } from 'vitest';
import { createVerifier, envelopeFromHeaders, envelopeHeaders, signEnvelope } from './hmac.ts';
import { createRateLimiter } from './rateLimit.ts';

const SECRET = 'x'.repeat(48);

describe('rate limiter', () => {
  it('allows up to the limit per window, then reports when to retry', () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t });
    expect(rl.take('ip:a')).toEqual({ ok: true, remaining: 2 });
    rl.take('ip:a');
    rl.take('ip:a');
    t = 10_000;
    expect(rl.take('ip:a')).toEqual({ ok: false, retryAfterMs: 50_000 });
    expect(rl.take('ip:b').ok).toBe(true);
    t = 60_001;
    expect(rl.take('ip:a').ok).toBe(true);
  });

  it('checks every key and counts none when one is over', () => {
    const rl = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => 0 });
    expect(rl.take('session:1', 'ip:a').ok).toBe(true);
    expect(rl.take('session:2', 'ip:a').ok).toBe(false); // ip over
    expect(rl.take('session:2', 'ip:b').ok).toBe(true); // session:2 was not counted above
  });

  it('rejects bad options', () => {
    expect(() => createRateLimiter({ limit: 0, windowMs: 1 })).toThrow();
    expect(() => createRateLimiter({ limit: 1, windowMs: 0 })).toThrow();
  });
});

describe('HMAC envelopes', () => {
  it('accepts a fresh, correctly signed message once', () => {
    let t = 1_000_000;
    const v = createVerifier({ secret: SECRET, now: () => t });
    const env = signEnvelope(SECRET, '{"state":"on"}', { ts: t });
    expect(v.verify(env)).toEqual({ ok: true, body: '{"state":"on"}' });
    expect(v.verify(env)).toEqual({ ok: false, reason: 'replay' });
    t += 31_000;
    expect(v.verify(signEnvelope(SECRET, 'x', { ts: t })).ok).toBe(true);
  });

  it('rejects a tampered body, wrong secret, stale or future timestamp', () => {
    const t = 1_000_000;
    const v = createVerifier({ secret: SECRET, now: () => t });
    const env = signEnvelope(SECRET, '{"state":"on"}', { ts: t });
    expect(v.verify({ ...env, body: '{"state":"off"}' })).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify(signEnvelope('y'.repeat(48), 'a', { ts: t }))).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify(signEnvelope(SECRET, 'a', { ts: t - 31_000 }))).toEqual({ ok: false, reason: 'stale' });
    expect(v.verify(signEnvelope(SECRET, 'a', { ts: t + 31_000 }))).toEqual({ ok: false, reason: 'stale' });
  });

  it('rejects malformed envelopes', () => {
    const v = createVerifier({ secret: SECRET });
    expect(v.verify(null)).toEqual({ ok: false, reason: 'malformed' });
    expect(v.verify({ id: 'a', ts: 'now', body: '', sig: '00' })).toEqual({ ok: false, reason: 'malformed' });
    expect(v.verify({ ...signEnvelope(SECRET, 'a'), sig: 'zz' })).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a short secret', () => {
    expect(() => signEnvelope('short', 'a')).toThrow(/at least/);
    expect(() => createVerifier({ secret: 'short' })).toThrow();
  });

  it('round-trips through HTTP headers', () => {
    const env = signEnvelope(SECRET, 'GET /api/daemon/stream');
    const back = envelopeFromHeaders(envelopeHeaders(env), 'GET /api/daemon/stream');
    expect(createVerifier({ secret: SECRET }).verify(back).ok).toBe(true);
  });
});
