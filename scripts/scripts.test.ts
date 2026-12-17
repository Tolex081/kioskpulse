import { describe, expect, it } from 'vitest';
import { createSimulatedMeter } from '../apps/server/src/billing/meter.ts';
import { createRepo, openDatabase } from '../apps/server/src/db/repo.ts';
import { commit } from '../apps/server/src/billing/preimage.ts';
import { encodeRecord } from '../apps/server/src/billing/records.ts';
import { amountForEnergy } from '../apps/server/src/billing/interval.ts';
import { DEMO_KIOSK_ID, seedDemoData } from '../apps/server/src/db/seed.ts';
import { receiptFor } from '../apps/server/src/sessions/receipt.ts';
import { checkReceipt, receiptSchema } from './lib/receipt-verify.ts';
import { runPulseLoad } from './pulse-load.ts';

describe('pulse load test', () => {
  it('runs streams through the billing core with no errors and catches every tampered record', () => {
    const r = runPulseLoad({ streams: 5, pulses: 20, db: 'memory', limitPerMin: 0, tamperRate: 0.5 });
    expect(r.pulses).toBe(100);
    expect(r.settled).toBe(100);
    expect(r.errorCount).toBe(0);
    expect(r.tamper.detected).toBe(r.tamper.attempted);
    expect(r.throughputPerSec).toBeGreaterThan(0);
  });

  it('counts rate-limit and cap refusals instead of billing past them', () => {
    const limited = runPulseLoad({ streams: 2, pulses: 10, db: 'none', limitPerMin: 3, tamperRate: 0 });
    expect(limited.settled).toBe(6);
    expect(limited.refused.rateLimited).toBe(14);
    const capped = runPulseLoad({ streams: 1, pulses: 50, db: 'none', limitPerMin: 0, tamperRate: 0, capShannons: 100_000n });
    expect(capped.refused.capReached).toBe(1);
    expect(BigInt(capped.totalShannons)).toBeLessThanOrEqual(100_000n);
  });
});

describe('independent receipt check', () => {
  function makeReceipt() {
    const repo = createRepo(openDatabase(':memory:'));
    seedDemoData(repo, 5);
    const id = '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f';
    repo.insertSession({ id, kioskId: DEMO_KIOSK_ID, customerPubkey: 'c', channelId: 'ch', capShannons: 10n ** 9n, startedAt: 1 });
    const meter = createSimulatedMeter({ ratedPowerW: 30 });
    for (let seq = 0; seq < 3; seq++) {
      const { energyMwh } = meter.readInterval(5_000);
      const c = commit(encodeRecord({ sessionId: id, seq, energyMwh, tsMs: 1_000 + seq }));
      repo.insertInterval({ sessionId: id, seq, paymentHash: c.paymentHash, recordHex: c.recordHex, nonceHex: c.nonceHex, preimageHex: c.preimageHex, energyMwh, amountShannons: amountForEnergy(energyMwh, 1_000_000n), createdAt: 1 });
      repo.settleInterval(c.paymentHash, 2);
    }
    return JSON.parse(JSON.stringify(receiptFor(repo, id)));
  }

  it('agrees with the server that a genuine receipt verifies', () => {
    expect(checkReceipt(receiptSchema.parse(makeReceipt())).ok).toBe(true);
  });

  it('flags a changed amount, record or total', () => {
    const r = receiptSchema.parse(makeReceipt());
    r.lines[1]!.amountShannons = '1';
    const res = checkReceipt(r);
    expect(res.ok).toBe(false);
    expect(res.lines[1]!.priceOk).toBe(false);
    expect(res.totalsOk).toBe(false);

    const r2 = receiptSchema.parse(makeReceipt());
    r2.lines[0]!.energyMwh += 1;
    expect(checkReceipt(r2).lines[0]!.recordOk).toBe(false);

    const r3 = receiptSchema.parse(makeReceipt());
    r3.lines[2]!.preimageHex = r3.lines[1]!.preimageHex;
    expect(checkReceipt(r3).lines[2]!.problems).toEqual(expect.arrayContaining(['preimage != sha256(record || nonce)']));
  });
});
