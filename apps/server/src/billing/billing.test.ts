import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { encodeCustomRecords } from '../fiber/rpc.ts';
import { bytesToHex } from '../fiber/hex.ts';
import { amountForEnergy, checkSpend, sessionCap } from './interval.ts';
import { createSimulatedMeter, energyMwh } from './meter.ts';
import { commit, preimageFor, verifyLine } from './preimage.ts';
import { decodeRecord, encodeRecord, RECORD_BYTES, RECORD_TYPE, type MeterRecord } from './records.ts';

const SESSION = '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f';
const sample: MeterRecord = { sessionId: SESSION, seq: 7, energyMwh: 41_667, tsMs: 1_797_500_000_123 };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('meter record', () => {
  it('round-trips through the 33-byte binary layout', () => {
    const bytes = encodeRecord(sample);
    expect(bytes.length).toBe(RECORD_BYTES);
    expect(bytes[0]).toBe(1);
    expect(decodeRecord(bytes)).toEqual(sample);
  });

  it('puts fields at the documented offsets, big-endian', () => {
    const hex = Buffer.from(encodeRecord(sample)).toString('hex');
    expect(hex.slice(2, 34)).toBe(SESSION.replaceAll('-', ''));
    expect(hex.slice(34, 42)).toBe('00000007');
    expect(hex.slice(42, 50)).toBe((41_667).toString(16).padStart(8, '0'));
    expect(BigInt(`0x${hex.slice(50)}`)).toBe(1_797_500_000_123n);
  });

  it('fits Fiber custom_records under type 0x4b50', () => {
    const wire = encodeCustomRecords(new Map([[RECORD_TYPE, encodeRecord(sample)]]));
    expect(Object.keys(wire)).toEqual(['0x4b50']);
  });

  it('rejects bad input', () => {
    expect(() => encodeRecord({ ...sample, sessionId: 'nope' })).toThrow(/UUID/);
    expect(() => encodeRecord({ ...sample, seq: -1 })).toThrow(RangeError);
    expect(() => encodeRecord({ ...sample, energyMwh: 1.5 })).toThrow(RangeError);
    expect(() => encodeRecord({ ...sample, seq: 2 ** 32 })).toThrow(RangeError);
    expect(() => decodeRecord(new Uint8Array(32))).toThrow(/33 bytes/);
    const wrongVersion = encodeRecord(sample);
    wrongVersion[0] = 2;
    expect(() => decodeRecord(wrongVersion)).toThrow(/version/);
  });
});

describe('preimage commitment', () => {
  it('preimage = sha256(record || nonce), payment_hash = sha256(preimage)', () => {
    const record = encodeRecord(sample);
    const nonce = new Uint8Array(16).fill(9);
    const c = commit(record, nonce);
    const expectedPreimage = sha(Buffer.concat([record, nonce]));
    expect(c.preimageHex).toBe(`0x${expectedPreimage}`);
    expect(c.paymentHash).toBe(`0x${sha(Buffer.from(expectedPreimage, 'hex'))}`);
    expect(c.recordHex).toBe(bytesToHex(record));
    expect(c.nonceHex).toBe(`0x${'09'.repeat(16)}`);
  });

  it('uses a fresh 16-byte nonce each time', () => {
    const record = encodeRecord(sample);
    const a = commit(record);
    const b = commit(record);
    expect(a.nonceHex).toHaveLength(2 + 32);
    expect(a.nonceHex).not.toBe(b.nonceHex);
    expect(a.paymentHash).not.toBe(b.paymentHash);
  });

  it('verifies a genuine line', () => {
    expect(verifyLine(commit(encodeRecord(sample)))).toEqual({
      preimageMatchesRecord: true,
      hashMatchesPreimage: true,
      ok: true,
    });
  });

  it('catches a changed record, nonce, preimage or hash', () => {
    const good = commit(encodeRecord(sample));
    const otherRecord = bytesToHex(encodeRecord({ ...sample, energyMwh: sample.energyMwh + 1 }));
    expect(verifyLine({ ...good, recordHex: otherRecord })).toMatchObject({ preimageMatchesRecord: false, ok: false });
    expect(verifyLine({ ...good, nonceHex: `0x${'00'.repeat(16)}` }).ok).toBe(false);
    const forgedPreimage = bytesToHex(preimageFor(encodeRecord(sample), new Uint8Array(16)));
    expect(verifyLine({ ...good, preimageHex: forgedPreimage })).toMatchObject({ hashMatchesPreimage: false, ok: false });
    expect(verifyLine({ ...good, paymentHash: `0x${'ab'.repeat(32)}` })).toMatchObject({ hashMatchesPreimage: false });
    expect(verifyLine({ ...good, recordHex: '0xzz' }).ok).toBe(false);
  });

  it('accepts upper-case hex from other tools', () => {
    const good = commit(encodeRecord(sample));
    expect(verifyLine({ ...good, preimageHex: good.preimageHex.toUpperCase().replace('0X', '0x') }).ok).toBe(true);
  });
});

describe('simulated meter', () => {
  it('converts W over ms to mWh', () => {
    expect(energyMwh(30, 5_000)).toBe(42); // 30 W × 5 s = 0.0417 Wh
    expect(energyMwh(3_600, 1_000)).toBe(1_000);
  });

  it('reads the rated load at mid jitter and stays within the jitter band', () => {
    const flat = createSimulatedMeter({ ratedPowerW: 30, random: () => 0.5 });
    expect(flat.simulated).toBe(true);
    expect(flat.readInterval(5_000)).toEqual({ powerW: 30, energyMwh: 42 });
    const low = createSimulatedMeter({ ratedPowerW: 30, jitter: 0.2, random: () => 0 });
    const high = createSimulatedMeter({ ratedPowerW: 30, jitter: 0.2, random: () => 0.9999999 });
    expect(low.readInterval(5_000).powerW).toBe(24);
    expect(high.readInterval(5_000).powerW).toBe(36);
  });

  it('rejects bad options', () => {
    expect(() => createSimulatedMeter({ ratedPowerW: 0 })).toThrow();
    expect(() => createSimulatedMeter({ ratedPowerW: 10, jitter: 1 })).toThrow();
    expect(() => createSimulatedMeter({ ratedPowerW: 10 }).readInterval(0)).toThrow();
  });
});

describe('interval pricing and spend checks', () => {
  it('prices energy from the tariff, rounding up', () => {
    expect(amountForEnergy(1_000, 1_000_000n)).toBe(1_000_000n); // 1 Wh at 0.01 CKB/Wh
    expect(amountForEnergy(42, 1_000_000n)).toBe(42_000n);
    expect(amountForEnergy(1, 1n)).toBe(1n); // 0.001 shannon rounds up to 1
    expect(amountForEnergy(0, 5n)).toBe(0n);
    expect(() => amountForEnergy(-1, 5n)).toThrow();
    expect(() => amountForEnergy(1, 0n)).toThrow();
  });

  it('takes the smallest cap', () => {
    expect(sessionCap(10n, 50n)).toBe(10n);
    expect(sessionCap(60n, 50n)).toBe(50n);
    expect(sessionCap(60n, 50n, 5n)).toBe(5n);
    expect(sessionCap(10n, 50n, 99n)).toBe(10n);
  });

  it('refuses past the session cap', () => {
    expect(checkSpend({ amount: 10n, spent: 90n, cap: 100n, channelAvailable: 1_000n })).toEqual({ ok: true });
    expect(checkSpend({ amount: 11n, spent: 90n, cap: 100n, channelAvailable: 1_000n })).toMatchObject({
      ok: false,
      reason: 'session_cap',
    });
  });

  it('refuses past the channel balance', () => {
    expect(checkSpend({ amount: 10n, spent: 0n, cap: 100n, channelAvailable: 9n })).toMatchObject({
      ok: false,
      reason: 'channel_balance',
    });
  });

  it('refuses a zero amount', () => {
    expect(checkSpend({ amount: 0n, spent: 0n, cap: 100n, channelAvailable: 100n })).toMatchObject({ reason: 'zero_amount' });
  });
});
