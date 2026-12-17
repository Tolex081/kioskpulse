// LIVE integration test: a short real session against the two testnet fnn nodes
// (kiosk 127.0.0.1:8227, customer 127.0.0.1:8237) over the ChannelReady channel between them.
// Skips cleanly when the nodes or the channel are not there. Spends about 0.0005 CKB per run
// (3 intervals of ~17 mWh at the demo tariff); it never opens or closes a channel.
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDaemon } from '../../../daemon/src/daemon.ts';
import { createSimulatedRelay } from '../../../daemon/src/relay.ts';
import { checkReceipt, receiptSchema } from '../../../../scripts/lib/receipt-verify.ts';
import { buildApp, createServices } from '../app.ts';
import { createFiberRpc } from '../fiber/rpc.ts';

const KIOSK_URL = process.env.KIOSK_FNN_RPC_URL ?? 'http://127.0.0.1:8227';
const CUSTOMER_URL = process.env.CUSTOMER_FNN_RPC_URL ?? 'http://127.0.0.1:8237';
const kioskRpc = createFiberRpc({ url: KIOSK_URL, timeoutMs: 5_000 });
const customerRpc = createFiberRpc({ url: CUSTOMER_URL, timeoutMs: 5_000 });
const KIOSK_ID = 'it-solar-booth';
const INTERVALS = 3;

async function liveChannel(): Promise<string | null> {
  try {
    const kiosk = await kioskRpc.nodeInfo();
    const { channels } = await customerRpc.listChannels({ pubkey: kiosk.pubkey });
    return channels.find((c) => c.state.state_name === 'ChannelReady')?.channel_id ?? null;
  } catch {
    return null;
  }
}

const spendable = async () => {
  const { channels } = await customerRpc.listChannels();
  return channels.filter((c) => c.state.state_name === 'ChannelReady').reduce((s, c) => s + c.local_balance, 0n);
};

const channelId = await liveChannel();
const dbPath = join(tmpdir(), `kioskpulse-live-${process.pid}-${Date.now()}.sqlite`);

describe.skipIf(channelId === null)('LIVE testnet session (fnn kiosk + customer nodes)', () => {
  afterAll(() => {
    for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) rmSync(f, { force: true });
  });

  it(`runs start → ${INTERVALS} paid and settled intervals → stop, the relay follows, and the receipt verifies`, { timeout: 90_000 }, async () => {
    const secret = randomBytes(32).toString('hex');
    const services = createServices(kioskRpc, customerRpc, {
      DATABASE_PATH: dbPath,
      DAEMON_HMAC_SECRET: secret,
      SESSION_MAX_SHANNONS: 50_000_000_000n,
      INTERVAL_SECONDS: 5,
      INVOICE_RATE_LIMIT_PER_MIN: 60,
      PAYMENT_GRACE_SECONDS: 20,
      FIBER_CURRENCY: 'Fibt',
    });
    services.repo.upsertKiosk({
      id: KIOSK_ID,
      name: 'Integration-test solar booth (test data)',
      kind: 'solar_booth',
      tariffShannonsPerWh: 1_000_000n,
      ratedPowerW: 30,
      intervalS: 2,
      maxSessionShannons: 10_000_000n, // 0.1 CKB: a hard ceiling for this test
      isDemo: true,
    });
    const app = buildApp({ kioskRpc, customerRpc, services });
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const relay = createSimulatedRelay();
    const daemonLog: string[] = [];
    const daemon = createDaemon({ serverUrl: url, secret, kioskId: KIOSK_ID, relay, log: (l) => daemonLog.push(l) });
    void daemon.run();

    const until = async (what: string, cond: () => boolean, ms = 40_000) => {
      const deadline = Date.now() + ms;
      while (!cond()) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };

    try {
      await until('daemon to connect', () => services.hub.daemonCount() === 1, 5_000);
      const before = await spendable();

      const started = await app.inject({ method: 'POST', url: '/api/sessions', payload: { kioskId: KIOSK_ID } });
      expect(started.statusCode).toBe(201);
      const id = started.json().id as string;
      expect(started.json().channelId).toBe(channelId);

      const settledCount = () => services.repo.listIntervals(id).filter((i) => i.status === 'settled').length;
      await until(`${INTERVALS} settled intervals`, () => settledCount() >= INTERVALS);
      expect(relay.state()).toBe('on');

      const stopped = await app.inject({ method: 'POST', url: `/api/sessions/${id}/stop`, headers: { 'x-stop-token': started.json().stopToken } });
      expect(stopped.json()).toMatchObject({ status: 'stopped', stopReason: 'customer_stop', running: false });
      await until('relay off', () => relay.state() === 'off', 5_000);
      const relayReports = () => services.repo.listEvents({ sessionId: id }).filter((e) => e.type === 'relay.changed');
      await until('relay reports', () => relayReports().length >= 2, 5_000);

      // Receipt: the server's own verification and the independent checker agree.
      const receiptRes = await app.inject({ method: 'GET', url: `/api/sessions/${id}/receipt` });
      const receipt = receiptRes.json();
      expect(receipt.final).toBe(true);
      expect(receipt.lines.length).toBeGreaterThanOrEqual(INTERVALS);
      expect(receipt.verification).toMatchObject({ allLinesVerify: true, allPayerConfirmed: true });
      expect(checkReceipt(receiptSchema.parse(receipt)).ok).toBe(true);

      // On the nodes: each settled invoice is Paid, sha256-hashed; each payment Success with our record and preimage.
      for (const line of receipt.lines as { paymentHash: string; preimageHex: string; recordHex: string }[]) {
        const inv = await kioskRpc.getInvoice(line.paymentHash);
        expect(inv.status).toBe('Paid');
        expect(inv.invoice.data.attrs).toContainEqual({ hash_algorithm: 'sha256' });
        const pay = await customerRpc.getPayment(line.paymentHash);
        expect(pay.status).toBe('Success');
        expect(pay.payment_preimage).toBe(line.preimageHex);
        expect(pay.custom_records?.['0x4b50']).toBe(line.recordHex);
      }
      for (const nb of receipt.notBilled as { paymentHash: string; status: string }[]) {
        expect(nb.status).toBe('cancelled');
        expect((await kioskRpc.getInvoice(nb.paymentHash)).status).toBe('Cancelled');
      }

      // Relay: ON from the first settled interval, OFF on stop, both reported back over the signed link.
      expect(daemon.changes().map((c) => c.to)).toEqual(['on', 'off']);
      expect(relayReports().map((e) => (e.payload as { to: string }).to)).toEqual(['on', 'off']);

      // The channel paid at least what the receipt bills (another session may share the channel).
      const spent = before - (await spendable());
      expect(spent).toBeGreaterThanOrEqual(BigInt(receipt.totals.amountShannons));
      console.log(
        `[live] session ${id}: ${receipt.totals.intervals} intervals, ${receipt.totals.amountShannons} shannons, fee ${receipt.totals.feeShannons}; channel spent ${spent}`,
      );
    } finally {
      daemon.stop();
      await app.close();
      services.repo.db.close();
    }
  });
});
