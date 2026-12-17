import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, createServices, SESSION_STARTS_PER_MIN } from '../app.ts';
import { createSimulatedMeter } from '../billing/meter.ts';
import { DEMO_KIOSK_ID } from '../db/seed.ts';
import { signEnvelope } from '../security/hmac.ts';
import { createFakeFiber } from '../testing/fakeFiber.ts';

const SECRET = 'r'.repeat(40);

function setup() {
  const fiber = createFakeFiber();
  fiber.state.behaviour = 'never_arrives'; // sessions stay at interval 0 until stopped
  const services = createServices(fiber.kioskRpc, fiber.customerRpc, {
    DATABASE_PATH: ':memory:',
    DAEMON_HMAC_SECRET: SECRET,
    SESSION_MAX_SHANNONS: 50_000_000_000n,
    INTERVAL_SECONDS: 5,
    INVOICE_RATE_LIMIT_PER_MIN: 30,
    PAYMENT_GRACE_SECONDS: 60,
    FIBER_CURRENCY: 'Fibt',
    meterFor: () => createSimulatedMeter({ ratedPowerW: 30, random: () => 0.5 }),
    pollMs: 5,
  });
  return { fiber, services, app: buildApp({ kioskRpc: fiber.kioskRpc, customerRpc: fiber.customerRpc, services }) };
}

let current: ReturnType<typeof setup> | undefined;
afterEach(async () => {
  await current?.app.close();
  current = undefined;
});

const relayReport = (sessionId: string | null) =>
  JSON.stringify({ type: 'relay.changed', kioskId: DEMO_KIOSK_ID, sessionId, from: 'off', to: 'on', reason: 'test', relayKind: 'simulated', at: Date.now() });

describe('session routes', () => {
  it('lists the seeded demo kiosk, labelled as demo with a simulated meter', async () => {
    current = setup();
    const res = await current.app.inject({ method: 'GET', url: '/api/kiosks' });
    expect(res.statusCode).toBe(200);
    expect(res.json().kiosks[0]).toMatchObject({ id: DEMO_KIOSK_ID, isDemo: true, meter: 'simulated', tariffShannonsPerWh: '1000000' });
  });

  it('starts, reads and stops a session, then serves its receipt', async () => {
    current = setup();
    const started = await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID, capShannons: '500000' } });
    expect(started.statusCode).toBe(201);
    const { id, capShannons, stopToken } = started.json();
    expect(stopToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(capShannons).toBe('500000');

    const busy = await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error).toBe('kiosk_busy');

    const got = await current.app.inject({ method: 'GET', url: `/api/sessions/${id}` });
    expect(got.json()).toMatchObject({ id, running: true });
    // An unsettled interval never exposes its preimage or nonce.
    for (const i of got.json().intervals) expect(i.preimageHex).toBeNull();
    // The stop token is only handed out once and never shown again.
    expect(got.json().stopToken).toBeUndefined();

    // Without the token, or with someone else's, nobody can stop the session.
    const noToken = await current.app.inject({ method: 'POST', url: `/api/sessions/${id}/stop` });
    expect(noToken.statusCode).toBe(403);
    const wrong = await current.app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'x-stop-token': 'A'.repeat(32) } });
    expect(wrong.statusCode).toBe(403);
    expect((await current.app.inject({ method: 'GET', url: `/api/sessions/${id}` })).json().running).toBe(true);

    const stopped = await current.app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'x-stop-token': stopToken } });
    expect(stopped.json()).toMatchObject({ status: 'stopped', running: false });
    const receipt = await current.app.inject({ method: 'GET', url: `/api/sessions/${id}/receipt` });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.json()).toMatchObject({ final: true, kiosk: { isDemo: true, meter: 'simulated' } });
  });

  it('validates input with zod', async () => {
    current = setup();
    const cases = [
      { method: 'POST' as const, url: '/api/sessions', payload: {} },
      { method: 'POST' as const, url: '/api/sessions', payload: { kioskId: 'Bad Id!' } },
      { method: 'POST' as const, url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID, capShannons: 5 } },
      { method: 'POST' as const, url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID, capShannons: '-1' } },
      { method: 'POST' as const, url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID, extra: 1 } },
      { method: 'GET' as const, url: '/api/sessions/not-a-uuid' },
      { method: 'POST' as const, url: '/api/sessions/not-a-uuid/stop' },
      { method: 'GET' as const, url: '/api/events?after=-3' },
    ];
    for (const c of cases) {
      const res = await current.app.inject(c);
      expect(res.statusCode, `${c.method} ${c.url} ${JSON.stringify(c.payload)}`).toBe(400);
      expect(res.json().error).toBe('invalid_request');
    }
  });

  it('answers 404 for an unknown session and kiosk', async () => {
    current = setup();
    const unknown = '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f';
    expect((await current.app.inject({ method: 'GET', url: `/api/sessions/${unknown}` })).statusCode).toBe(404);
    expect((await current.app.inject({ method: 'GET', url: `/api/sessions/${unknown}/receipt` })).statusCode).toBe(404);
    expect((await current.app.inject({ method: 'POST', url: `/api/sessions/${unknown}/stop` })).statusCode).toBe(404);
    expect((await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: 'no-such-kiosk' } })).statusCode).toBe(404);
  });

  it('rate-limits session starts per IP', async () => {
    current = setup();
    for (let i = 0; i < SESSION_STARTS_PER_MIN; i++) {
      await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: 'no-such-kiosk' } });
    }
    const res = await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } });
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('accepts a signed relay report once, and refuses bad signatures and replays', async () => {
    current = setup();
    const env = signEnvelope(SECRET, relayReport(null));
    const ok = await current.app.inject({ method: 'POST', url: '/api/daemon/report', payload: env });
    expect(ok.statusCode).toBe(202);
    const replay = await current.app.inject({ method: 'POST', url: '/api/daemon/report', payload: env });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().message).toBe('replay');
    const forged = signEnvelope('f'.repeat(40), relayReport(null));
    expect((await current.app.inject({ method: 'POST', url: '/api/daemon/report', payload: forged })).json().message).toBe('bad_signature');
    const types = current.services.repo.listEvents().map((e) => e.type);
    expect(types.filter((t) => t === 'relay.changed')).toHaveLength(1);
    expect(types).toContain('daemon.report_rejected');
  });

  it('refuses an unsigned daemon stream subscription', async () => {
    current = setup();
    const res = await current.app.inject({ method: 'GET', url: '/api/daemon/stream' });
    expect(res.statusCode).toBe(401);
  });
});

describe('kiosk status and event tail', () => {
  it('reports the live nodes, channel, cap and running session for the kiosk screen', async () => {
    current = setup();
    const before = await current.app.inject({ method: 'GET', url: `/api/kiosks/${DEMO_KIOSK_ID}/status` });
    expect(before.statusCode).toBe(200);
    const s = before.json();
    expect(s.kiosk).toMatchObject({ id: DEMO_KIOSK_ID, isDemo: true });
    expect(s.kioskNode.reachable).toBe(true);
    expect(s.customerWallet).toMatchObject({ kind: 'demo custodial (backend-run fnn)', reachable: true });
    expect(s.channel).toMatchObject({ state: 'ChannelReady', ready: true });
    expect(BigInt(s.channel.spendableShannons)).toBeGreaterThan(0n);
    expect(s.sessionCapShannons).toBe('1000000000');
    expect(s.activeSession).toBeNull();

    const started = (await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } })).json();
    const during = (await current.app.inject({ method: 'GET', url: `/api/kiosks/${DEMO_KIOSK_ID}/status` })).json();
    expect(during.activeSession).toMatchObject({ id: started.id });
    expect(during.activeSession.stopToken).toBeUndefined();
    expect((await current.app.inject({ method: 'GET', url: '/api/kiosks/no-such-kiosk/status' })).statusCode).toBe(404);
  });

  it('replays only the newest events when no position is given', async () => {
    current = setup();
    for (let i = 0; i < 5; i++) current.services.events.log(null, 'test.event', { i });
    const recent = current.services.repo.listRecentEvents(2);
    expect(recent.map((e) => (e.payload as { i: number }).i)).toEqual([3, 4]);
  });
});

describe('daemon link behind a proxy', () => {
  it('is not reachable through a proxy or tunnel', async () => {
    current = setup();
    const { app } = current;
    for (const headers of [{ 'x-forwarded-for': '203.0.113.9' }, { 'cf-connecting-ip': '203.0.113.9' }, { 'x-vercel-id': 'fra1::abc' }]) {
      const res = await app.inject({ method: 'GET', url: '/api/daemon/stream', headers });
      expect(res.statusCode).toBe(404);
    }
    const report = await app.inject({ method: 'POST', url: '/api/daemon/report', headers: { 'x-forwarded-for': '203.0.113.9' }, payload: {} });
    expect(report.statusCode).toBe(404);
    // Ordinary API routes still answer through a proxy.
    expect((await app.inject({ method: 'GET', url: '/api/health', headers: { 'x-forwarded-for': '203.0.113.9' } })).statusCode).toBe(200);
  });
});

describe('event log as JSON', () => {
  it('returns the newest events, then only newer ones after an id', async () => {
    current = setup();
    const { app } = current;
    const started = await app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } });
    expect(started.statusCode).toBe(201);
    const first = await app.inject({ method: 'GET', url: '/api/events/log?tail=3' });
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    const events = first.json().events as { id: number }[];
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThanOrEqual(3);
    const last = events.at(-1)!.id;
    const after = await app.inject({ method: 'GET', url: `/api/events/log?after=${last}` });
    for (const e of after.json().events as { id: number }[]) expect(e.id).toBeGreaterThan(last);
    expect((await app.inject({ method: 'GET', url: '/api/events/log?tail=5000' })).statusCode).toBe(400);
  });
});

describe('body-less POST through a proxy', () => {
  it('reaches the stop route when a proxy labels the empty body as a form', async () => {
    current = setup();
    const { app } = current;
    const started = await app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } });
    const { id, stopToken } = started.json() as { id: string; stopToken: string };
    for (const type of ['application/x-www-form-urlencoded', 'application/octet-stream', 'multipart/form-data; boundary=x', 'application/vnd.unknown']) {
      const noToken = await app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'content-type': type } });
      expect(noToken.statusCode).toBe(403); // reached the route; refused for the missing token
      const withBody = await app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'content-type': type, 'x-stop-token': stopToken }, payload: 'a=1' });
      expect(withBody.statusCode).toBe(415);
    }
    const stopped = await app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-stop-token': stopToken } });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json().running).toBe(false);
  });
});
