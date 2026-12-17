import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, createServices } from '../../server/src/app.ts';
import { DEMO_KIOSK_ID } from '../../server/src/db/seed.ts';
import { signEnvelope } from '../../server/src/security/hmac.ts';
import { createFakeFiber } from '../../server/src/testing/fakeFiber.ts';
import { createRelayController, type RelayCommand } from './controller.ts';
import { createDaemon } from './daemon.ts';
import { createSimulatedRelay } from './relay.ts';
import { createServerLink, createSseParser } from './watcher.ts';

const SECRET = 'd'.repeat(40);
const cmd = (over: Partial<RelayCommand>): RelayCommand => ({
  type: 'relay.command',
  seq: 1,
  kioskId: 'k1',
  sessionId: null,
  state: 'on',
  paidUntil: 10_000,
  reason: 'interval 0 settled',
  ...over,
});

describe('relay controller', () => {
  function setup() {
    let t = 0;
    const timers: { fn: () => void; at: number }[] = [];
    const relay = createSimulatedRelay();
    const c = createRelayController({
      relay,
      kioskId: 'k1',
      graceMs: 500,
      now: () => t,
      setTimer: (fn, ms) => {
        const timer = { fn, at: t + ms };
        timers.push(timer);
        return timer;
      },
      clearTimer: (h) => timers.splice(timers.indexOf(h as (typeof timers)[number]), 1),
    });
    const advance = (to: number) => {
      t = to;
      for (const timer of [...timers]) if (timer.at <= t) {
        timers.splice(timers.indexOf(timer), 1);
        timer.fn();
      }
    };
    return { relay, c, advance };
  }

  it('switches on for the paid window and off by itself when it lapses', () => {
    const { relay, c, advance } = setup();
    expect(c.handle(cmd({}))).toBe('applied');
    expect(relay.state()).toBe('on');
    advance(10_400);
    expect(relay.state()).toBe('on'); // within grace
    advance(10_500);
    expect(relay.state()).toBe('off');
  });

  it('a newer settled interval extends the window', () => {
    const { relay, c, advance } = setup();
    c.handle(cmd({ seq: 1, paidUntil: 10_000 }));
    advance(9_000);
    c.handle(cmd({ seq: 2, paidUntil: 15_000 }));
    advance(12_000);
    expect(relay.state()).toBe('on');
    advance(15_500);
    expect(relay.state()).toBe('off');
  });

  it('ignores other kiosks, stale commands, and refuses an already-expired window', () => {
    const { relay, c, advance } = setup();
    expect(c.handle(cmd({ kioskId: 'k2' }))).toBe('other_kiosk');
    c.handle(cmd({ seq: 5 }));
    expect(c.handle(cmd({ seq: 4, state: 'off' }))).toBe('stale');
    expect(relay.state()).toBe('on');
    c.handle(cmd({ seq: 6, state: 'off', reason: 'customer_stop' }));
    expect(relay.state()).toBe('off');
    advance(20_000);
    expect(c.handle(cmd({ seq: 7, paidUntil: 19_000 }))).toBe('expired');
    expect(relay.state()).toBe('off');
    c.resetOrdering();
    expect(c.handle(cmd({ seq: 1, paidUntil: 30_000 }))).toBe('applied');
  });
});

describe('SSE parser', () => {
  it('reassembles frames split across chunks and skips comments', () => {
    const parse = createSseParser();
    expect(parse(': connected\n\nid: 3\nevent: relay.com')).toEqual([]);
    expect(parse('mand\ndata: {"a":1}\n\nevent: x\ndata: l1\ndata: l2\n\n')).toEqual([
      { event: 'relay.command', data: '{"a":1}', id: '3' },
      { event: 'x', data: 'l1\nl2' },
    ]);
  });
});

describe('server link (signed)', () => {
  /** A fetch that streams the given SSE frames and then ends. */
  const streamOf = (frames: string[]) =>
    (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const f of frames) controller.enqueue(new TextEncoder().encode(f));
            controller.close();
          },
        }),
      )) as unknown as typeof fetch;

  it('passes on verified commands and rejects forged, stale and replayed ones', async () => {
    const good = signEnvelope(SECRET, JSON.stringify(cmd({ seq: 1 })));
    const forged = { ...signEnvelope(SECRET, JSON.stringify(cmd({ seq: 2 }))), body: JSON.stringify(cmd({ seq: 2, state: 'off' })) };
    const stale = signEnvelope(SECRET, JSON.stringify(cmd({ seq: 3 })), { ts: Date.now() - 60_000 });
    const frame = (env: unknown) => `event: relay.command\ndata: ${JSON.stringify(env)}\n\n`;
    const received: RelayCommand[] = [];
    const rejected: string[] = [];
    const link = createServerLink({
      serverUrl: 'http://127.0.0.1:1',
      secret: SECRET,
      fetch: streamOf([frame(good), frame(forged), frame(stale), frame(good)]),
      onCommand: (c) => received.push(c),
      onRejected: (r) => rejected.push(r),
      onDisconnect: () => link.stop(),
      minBackoffMs: 1,
    });
    await link.run();
    expect(received.map((c) => c.seq)).toEqual([1]);
    expect(rejected).toEqual(['bad_signature', 'stale', 'replay']);
  });
});

describe('daemon ↔ server, end to end over HTTP (fake Fiber nodes)', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('switches the simulated relay on when an interval settles and off on stop, and the server logs both', async () => {
    const fiber = createFakeFiber();
    const services = createServices(fiber.kioskRpc, fiber.customerRpc, {
      DATABASE_PATH: ':memory:',
      DAEMON_HMAC_SECRET: SECRET,
      SESSION_MAX_SHANNONS: 50_000_000_000n,
      INTERVAL_SECONDS: 5,
      INVOICE_RATE_LIMIT_PER_MIN: 30,
      PAYMENT_GRACE_SECONDS: 5,
      FIBER_CURRENCY: 'Fibt',
      pollMs: 5,
    });
    const app = buildApp({ kioskRpc: fiber.kioskRpc, customerRpc: fiber.customerRpc, services });
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const relay = createSimulatedRelay();
    const lines: string[] = [];
    const daemon = createDaemon({ serverUrl: url, secret: SECRET, kioskId: DEMO_KIOSK_ID, relay, log: (l) => lines.push(l) });
    void daemon.run();
    close = async () => {
      daemon.stop();
      await app.close();
    };
    const until = async (cond: () => boolean) => {
      const deadline = Date.now() + 5_000;
      while (!cond()) {
        if (Date.now() > deadline) throw new Error(`timed out; daemon log: ${lines.join(' | ')}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    await until(() => services.hub.daemonCount() === 1);

    const session = await services.sessions.start({ kioskId: DEMO_KIOSK_ID, clientIp: '127.0.0.1' });
    await until(() => relay.state() === 'on');
    await services.sessions.stop(session.id);
    await until(() => relay.state() === 'off');
    const reported = () => services.repo.listEvents({ sessionId: session.id }).filter((e) => e.type === 'relay.changed');
    await until(() => reported().length === 2);

    expect(daemon.changes().map((c) => c.to)).toEqual(['on', 'off']);
    expect(reported().map((e) => (e.payload as { to: string }).to)).toEqual(['on', 'off']);
    expect(reported()[0]!.payload).toMatchObject({ relayKind: 'simulated', sessionId: session.id });
    expect(lines.some((l) => l.includes('SIMULATED relay ON'))).toBe(true);
  });
});
