import { describe, expect, it } from 'vitest';
import { createSimulatedMeter } from '../billing/meter.ts';
import { createRepo, openDatabase } from '../db/repo.ts';
import { createDaemonHub, type RelayCommand } from '../iot/hub.ts';
import { createRateLimiter } from '../security/rateLimit.ts';
import { createFakeFiber, type PayBehaviour } from '../testing/fakeFiber.ts';
import { createEventLog } from './events.ts';
import { receiptFor } from './receipt.ts';
import { createSessionService } from './service.ts';

const SECRET = 'k'.repeat(40);
const KIOSK = 'test-kiosk';
// 30 W for 1 s = 8 mWh; at 1,000,000 shannons/Wh that is 8,000 shannons per interval.
const PER_INTERVAL = 8_000n;

interface SetupOptions {
  behaviour?: PayBehaviour;
  cap?: bigint;
  localBalance?: bigint;
  invoicesPerMin?: number;
  graceMs?: number;
  maxSessionMs?: number;
}

function setup(o: SetupOptions = {}) {
  const fiber = createFakeFiber(o.localBalance !== undefined ? { localBalance: o.localBalance } : {});
  fiber.state.behaviour = o.behaviour ?? 'ok';
  const repo = createRepo(openDatabase(':memory:'));
  repo.upsertKiosk({
    id: KIOSK,
    name: 'Unit-test kiosk',
    kind: 'solar_booth',
    tariffShannonsPerWh: 1_000_000n,
    ratedPowerW: 30,
    intervalS: 1,
    maxSessionShannons: 1_000_000n,
    isDemo: true,
  });
  const events = createEventLog(repo);
  const hub = createDaemonHub({ secret: SECRET, events });
  const commands: RelayCommand[] = [];
  hub.subscribe((env) => commands.push(JSON.parse(env.body) as RelayCommand));
  const sessions = createSessionService({
    repo,
    kioskRpc: fiber.kioskRpc,
    customerRpc: fiber.customerRpc,
    events,
    hub,
    invoiceLimiter: createRateLimiter({ limit: o.invoicesPerMin ?? 30, windowMs: 60_000 }),
    globalMaxShannons: o.cap ?? 50_000_000_000n,
    currency: 'Fibt',
    paymentGraceMs: o.graceMs ?? 2_000,
    meterFor: () => createSimulatedMeter({ ratedPowerW: 30, random: () => 0.5 }),
    pollMs: 5,
    ...(o.maxSessionMs !== undefined ? { maxSessionMs: o.maxSessionMs } : {}),
  });
  const types = (id: string) => repo.listEvents({ sessionId: id }).map((e) => e.type);
  return { fiber, repo, sessions, commands, types };
}

async function waitFor(cond: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const start = (s: ReturnType<typeof setup>) => s.sessions.start({ kioskId: KIOSK, clientIp: '127.0.0.1' });
const finished = (s: ReturnType<typeof setup>, id: string) => () => !s.sessions.isRunning(id);

describe('session interval loop', () => {
  it('issues sha256 hold invoices, settles them, keeps the relay on, and stops cleanly', async () => {
    const s = setup();
    const session = await start(s);
    expect(session.status).toBe('pending');
    await waitFor(() => s.repo.listIntervals(session.id).filter((i) => i.status === 'settled').length >= 2);
    const stopped = await s.sessions.stop(session.id);

    expect(stopped).toMatchObject({ status: 'stopped', stop_reason: 'customer_stop' });
    const settled = s.repo.listIntervals(session.id).filter((i) => i.status === 'settled');
    expect(settled.length).toBeGreaterThanOrEqual(2);
    expect(stopped.total_shannons).toBe(PER_INTERVAL * BigInt(settled.length));
    expect(settled.every((i) => i.payer_confirmed === true)).toBe(true);
    expect([...s.fiber.invoices.values()].every((i) => i.hashAlgorithm === 'sha256')).toBe(true);
    // Records reached the payer under type 0x4b50.
    expect([...s.fiber.payments.values()][0]!.customRecords).toHaveProperty('0x4b50');

    expect(s.commands.at(0)).toMatchObject({ state: 'on', sessionId: session.id });
    expect(s.commands.at(0)!.paidUntil).toBeGreaterThan(Date.now() - 5_000);
    expect(s.commands.at(-1)).toMatchObject({ state: 'off', reason: 'customer_stop' });
    expect(s.types(session.id)).toEqual(
      expect.arrayContaining(['session.started', 'interval.invoice_created', 'interval.held', 'interval.settled', 'session.stopped']),
    );

    const receipt = receiptFor(s.repo, session.id)!;
    expect(receipt.final).toBe(true);
    expect(receipt.verification).toMatchObject({ allLinesVerify: true, allPayerConfirmed: true });
    expect(receipt.lines[0]!.record).toMatchObject({ sessionId: session.id, seq: 0, energyMwh: 8 });
  });

  it('stops by itself at the time limit, after the last paid interval runs out', async () => {
    const s = setup({ maxSessionMs: 1_500 });
    const session = await start(s);
    expect(session.stopToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(s.sessions.checkStopToken(session.id, session.stopToken)).toBe(true);
    expect(s.sessions.checkStopToken(session.id, 'x'.repeat(32))).toBe(false);
    await waitFor(finished(s, session.id), 8_000);
    const done = s.repo.getSession(session.id)!;
    expect(done).toMatchObject({ status: 'stopped', stop_reason: 'time_limit' });
    expect(s.repo.listIntervals(session.id).every((i) => i.status === 'settled')).toBe(true);
    const lastOn = s.commands.filter((c) => c.state === 'on').at(-1)!;
    expect(done.stopped_at!).toBeGreaterThanOrEqual(lastOn.paidUntil! - 50);
    expect(s.commands.at(-1)).toMatchObject({ state: 'off', reason: 'time_limit' });
  });

  it('cancels the open invoice when stop arrives before settlement', async () => {
    const s = setup({ behaviour: 'never_arrives' });
    const session = await start(s);
    await waitFor(() => s.types(session.id).includes('interval.payment_sent'));
    await s.sessions.stop(session.id);
    const [only] = s.repo.listIntervals(session.id);
    expect(only).toMatchObject({ status: 'cancelled' });
    expect(s.fiber.calls).toContain('cancel_invoice');
    expect(receiptFor(s.repo, session.id)!.notBilled).toHaveLength(1);
    expect(s.commands.at(-1)).toMatchObject({ state: 'off' });
  });

  it('fails the session and switches the relay off when a payment fails', async () => {
    const s = setup({ behaviour: 'fail' });
    const session = await start(s);
    await waitFor(finished(s, session.id));
    expect(s.repo.getSession(session.id)).toMatchObject({ status: 'failed', stop_reason: 'payment_failed' });
    expect(s.repo.listIntervals(session.id)[0]!.status).toBe('cancelled');
    expect(s.commands.map((c) => c.state)).toEqual(['off']);
  });

  it('fails when send_payment itself errors', async () => {
    const s = setup({ behaviour: 'throws' });
    const session = await start(s);
    await waitFor(finished(s, session.id));
    expect(s.repo.getSession(session.id)).toMatchObject({ status: 'failed', stop_reason: 'payment_failed' });
  });

  it('fails when the payment is not held within the grace period', async () => {
    const s = setup({ behaviour: 'never_arrives', graceMs: 100 });
    const session = await start(s);
    await waitFor(finished(s, session.id));
    expect(s.repo.getSession(session.id)).toMatchObject({ status: 'failed', stop_reason: 'payment_late' });
    expect(s.fiber.calls).toContain('cancel_invoice');
  });

  it('stops at the session cap without issuing a further invoice', async () => {
    const s = setup({ cap: PER_INTERVAL * 2n });
    const session = await start(s);
    await waitFor(finished(s, session.id), 6_000);
    const after = s.repo.getSession(session.id)!;
    expect(after).toMatchObject({ status: 'stopped', stop_reason: 'cap_reached', total_shannons: PER_INTERVAL * 2n });
    expect(s.repo.listIntervals(session.id)).toHaveLength(2);
    expect(s.types(session.id)).toContain('security.spend_refused');
  });

  it('stops when the channel cannot cover the next interval', async () => {
    const s = setup({ localBalance: PER_INTERVAL + 1n });
    const session = await start(s);
    await waitFor(finished(s, session.id), 4_000);
    expect(s.repo.getSession(session.id)).toMatchObject({ status: 'stopped', stop_reason: 'channel_balance_low' });
    expect(s.repo.listIntervals(session.id)).toHaveLength(1);
  });

  it('stops the session when the invoice rate limit is hit', async () => {
    const s = setup({ invoicesPerMin: 1 });
    const session = await start(s);
    await waitFor(finished(s, session.id), 4_000);
    expect(s.repo.getSession(session.id)).toMatchObject({ status: 'failed', stop_reason: 'rate_limited' });
    expect(s.repo.listIntervals(session.id)).toHaveLength(1);
  });

  it('refuses a second session on a busy kiosk, an unknown kiosk, no channel, and an unreachable node', async () => {
    const s = setup({ behaviour: 'never_arrives' });
    const first = await start(s);
    await expect(start(s)).rejects.toMatchObject({ code: 'kiosk_busy', statusCode: 409 });
    await s.sessions.stop(first.id);
    await expect(s.sessions.start({ kioskId: 'nope', clientIp: 'x' })).rejects.toMatchObject({ statusCode: 404 });
    s.fiber.state.channelReady = false;
    await expect(start(s)).rejects.toMatchObject({ code: 'no_channel' });
    s.fiber.state.reachable = false;
    await expect(start(s)).rejects.toMatchObject({ code: 'node_unreachable', statusCode: 503 });
  });

  it('on boot, fails sessions a previous process left running and cancels their invoices', async () => {
    const s = setup();
    s.repo.insertSession({ id: '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f', kioskId: KIOSK, customerPubkey: 'c', channelId: 'ch', capShannons: 1n, startedAt: 1 });
    await s.fiber.kioskRpc.newInvoice({ amount: 1n, currency: 'Fibt', paymentHash: '0xabc' });
    s.repo.insertInterval({ sessionId: '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f', seq: 0, paymentHash: '0xabc', recordHex: '0x', nonceHex: '0x', preimageHex: '0x', energyMwh: 1, amountShannons: 1n, createdAt: 1 });
    expect(await s.sessions.recover()).toBe(1);
    expect(s.repo.getSession('0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f')).toMatchObject({ status: 'failed', stop_reason: 'server_restarted' });
    expect(s.repo.getInterval('0xabc')!.status).toBe('cancelled');
  });
});
