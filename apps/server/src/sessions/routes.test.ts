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
    const { id, capShannons } = started.json();
    expect(capShannons).toBe('500000');

    const busy = await current.app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: DEMO_KIOSK_ID } });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error).toBe('kiosk_busy');

    const got = await current.app.inject({ method: 'GET', url: `/api/sessions/${id}` });
    expect(got.json()).toMatchObject({ id, running: true });
    // An unsettled interval never exposes its preimage or nonce.
    for (const i of got.json().intervals) expect(i.preimageHex).toBeNull();

    const stopped = await current.app.inject({ method: 'POST', url: `/api/sessions/${id}/stop` });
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
