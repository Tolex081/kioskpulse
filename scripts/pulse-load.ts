// Load test for the billing core: SIMULATED meter pulse streams, no Fiber nodes involved.
// Each stream is one kiosk session; each pulse runs the per-interval billing path:
//   rate limit → simulated meter → price → spend check (cap + channel) → record → preimage/hash
//   → persist (SQLite: interval row, settle, event) → verify the receipt line.
// Reports throughput, latency percentiles and errors. Optional tampering checks that the verifier
// catches altered records.
//
//   npm run load:pulse -- [--streams 50] [--pulses 200] [--db memory|file|none]
//                         [--limit-per-min 0] [--tamper-rate 0.01] [--json]
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { amountForEnergy, checkSpend } from '../apps/server/src/billing/interval.ts';
import { createSimulatedMeter } from '../apps/server/src/billing/meter.ts';
import { commit, verifyLine } from '../apps/server/src/billing/preimage.ts';
import { decodeRecord, encodeRecord } from '../apps/server/src/billing/records.ts';
import { createRepo, openDatabase, type Repo } from '../apps/server/src/db/repo.ts';
import { DEMO_KIOSK_ID, seedDemoData } from '../apps/server/src/db/seed.ts';
import { bytesToHex, hexToBytes } from '../apps/server/src/fiber/hex.ts';
import { createRateLimiter } from '../apps/server/src/security/rateLimit.ts';

export interface PulseLoadOptions {
  streams: number;
  pulses: number;
  db: 'memory' | 'file' | 'none';
  /** Invoices per minute per stream; 0 disables the limiter. */
  limitPerMin: number;
  tamperRate: number;
  intervalMs?: number;
  /** Per-stream cap in shannons. */
  capShannons?: bigint;
}

export interface PulseLoadReport {
  options: Omit<PulseLoadOptions, 'capShannons'> & { capShannons: string };
  pulses: number;
  settled: number;
  durationMs: number;
  throughputPerSec: number;
  latencyMs: { p50: number; p95: number; p99: number; max: number };
  refused: { rateLimited: number; capReached: number };
  tamper: { attempted: number; detected: number };
  errors: Record<string, number>;
  errorCount: number;
  totalShannons: string;
}

const percentile = (sorted: number[], p: number) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
const round = (n: number) => Math.round(n * 1000) / 1000;

export function runPulseLoad(o: PulseLoadOptions): PulseLoadReport {
  const intervalMs = o.intervalMs ?? 5_000;
  const cap = o.capShannons ?? 1_000_000_000n;
  const dbFile = o.db === 'file' ? join(tmpdir(), `kioskpulse-load-${process.pid}-${Date.now()}.sqlite`) : null;
  const repo: Repo | null = o.db === 'none' ? null : createRepo(openDatabase(dbFile ?? ':memory:'));
  if (repo) seedDemoData(repo, intervalMs / 1000);
  const tariff = 1_000_000n;
  const limiter = o.limitPerMin > 0 ? createRateLimiter({ limit: o.limitPerMin, windowMs: 60_000 }) : null;

  const streams = Array.from({ length: o.streams }, () => {
    const id = randomUUID();
    repo?.insertSession({ id, kioskId: DEMO_KIOSK_ID, customerPubkey: 'load-test', channelId: 'load-test', capShannons: cap, startedAt: Date.now() });
    return { id, seq: 0, spent: 0n, channel: 40_000_000_000n, meter: createSimulatedMeter({ ratedPowerW: 30 }), done: false };
  });

  const errors: Record<string, number> = {};
  const fail = (kind: string) => (errors[kind] = (errors[kind] ?? 0) + 1);
  const latencies: number[] = [];
  const refused = { rateLimited: 0, capReached: 0 };
  const tamper = { attempted: 0, detected: 0 };
  let settled = 0;
  let total = 0n;
  let pulses = 0;
  let ts = Date.now();

  const started = performance.now();
  for (let round = 0; round < o.pulses; round++) {
    for (const s of streams) {
      if (s.done) continue;
      pulses++;
      const t0 = performance.now();
      try {
        if (limiter && !limiter.take(`session:${s.id}`).ok) {
          refused.rateLimited++;
          continue;
        }
        const reading = s.meter.readInterval(intervalMs);
        const amount = amountForEnergy(reading.energyMwh, tariff);
        const spend = checkSpend({ amount, spent: s.spent, cap, channelAvailable: s.channel });
        if (!spend.ok) {
          refused.capReached++;
          s.done = true;
          continue;
        }
        ts += 1;
        const record = encodeRecord({ sessionId: s.id, seq: s.seq, energyMwh: reading.energyMwh, tsMs: ts });
        const c = commit(record);
        if (repo) {
          repo.insertInterval({ sessionId: s.id, seq: s.seq, paymentHash: c.paymentHash, recordHex: c.recordHex, nonceHex: c.nonceHex, preimageHex: c.preimageHex, energyMwh: reading.energyMwh, amountShannons: amount, createdAt: ts });
          repo.settleInterval(c.paymentHash, ts);
          repo.appendEvent(s.id, 'interval.settled', { seq: s.seq, amountShannons: amount }, ts);
        }
        if (!verifyLine(c).ok) fail('verify_failed');
        const back = decodeRecord(hexToBytes(c.recordHex));
        if (back.sessionId !== s.id || back.seq !== s.seq || back.energyMwh !== reading.energyMwh) fail('record_roundtrip');
        if (o.tamperRate > 0 && Math.random() < o.tamperRate) {
          tamper.attempted++;
          const bad = hexToBytes(c.recordHex);
          bad[21] = bad[21]! ^ 0x01; // flip one bit of energy_mwh
          if (!verifyLine({ ...c, recordHex: bytesToHex(bad) }).ok) tamper.detected++;
          else fail('tamper_missed');
        }
        s.seq++;
        s.spent += amount;
        s.channel -= amount;
        total += amount;
        settled++;
      } catch (err) {
        fail(`exception: ${(err as Error).message.slice(0, 80)}`);
      } finally {
        latencies.push(performance.now() - t0);
      }
    }
  }
  const durationMs = performance.now() - started;

  if (repo && settled > 0) {
    const sums = repo.db.prepare('SELECT COUNT(*) AS n, SUM(total_shannons) AS s FROM session').get() as { n: number; s: number };
    if (BigInt(sums.s ?? 0) !== total) fail('db_totals_mismatch');
  }
  repo?.db.close();
  if (dbFile) for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });

  latencies.sort((a, b) => a - b);
  const errorCount = Object.values(errors).reduce((a, b) => a + b, 0);
  return {
    options: { ...o, capShannons: cap.toString() },
    pulses,
    settled,
    durationMs: round(durationMs),
    throughputPerSec: Math.round((pulses / durationMs) * 1000),
    latencyMs: { p50: round(percentile(latencies, 50)), p95: round(percentile(latencies, 95)), p99: round(percentile(latencies, 99)), max: round(latencies.at(-1) ?? 0) },
    refused,
    tamper,
    errors,
    errorCount,
    totalShannons: total.toString(),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      streams: { type: 'string', default: '50' },
      pulses: { type: 'string', default: '200' },
      db: { type: 'string', default: 'memory' },
      'limit-per-min': { type: 'string', default: '0' },
      'tamper-rate': { type: 'string', default: '0.01' },
      json: { type: 'boolean', default: false },
    },
  });
  const db = values.db;
  if (db !== 'memory' && db !== 'file' && db !== 'none') throw new Error('--db must be memory, file or none');
  const report = runPulseLoad({
    streams: Number(values.streams),
    pulses: Number(values.pulses),
    db,
    limitPerMin: Number(values['limit-per-min']),
    tamperRate: Number(values['tamper-rate']),
  });
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('KioskPulse pulse load test (SIMULATED meter, billing core only, no Fiber nodes)');
    console.log(`  streams ${report.options.streams} × pulses ${report.options.pulses}, db ${report.options.db}`);
    console.log(`  pulses ${report.pulses}, settled ${report.settled} in ${report.durationMs} ms → ${report.throughputPerSec} pulses/s`);
    console.log(`  latency ms: p50 ${report.latencyMs.p50}  p95 ${report.latencyMs.p95}  p99 ${report.latencyMs.p99}  max ${report.latencyMs.max}`);
    console.log(`  refused: rate-limited ${report.refused.rateLimited}, cap reached ${report.refused.capReached}`);
    console.log(`  tampered records: ${report.tamper.detected}/${report.tamper.attempted} caught by the verifier`);
    console.log(`  errors: ${report.errorCount}${report.errorCount ? ` ${JSON.stringify(report.errors)}` : ''}`);
  }
  process.exitCode = report.errorCount === 0 ? 0 : 1;
}
