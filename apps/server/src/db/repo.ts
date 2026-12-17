// SQLite repository (node:sqlite, synchronous). Rows are validated with zod on the way out;
// shannon amounts are bigint in code and INTEGER in SQLite.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { z } from 'zod';

const SCHEMA = readFileSync(join(import.meta.dirname, 'schema.sql'), 'utf8');

const int = z.number().int();
const big = z.union([z.number().int(), z.bigint()]).transform((v) => BigInt(v));
const nullableInt = int.nullable();

export const SESSION_STATUSES = ['pending', 'active', 'stopped', 'failed'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const INVOICE_STATUSES = ['open', 'received', 'settled', 'cancelled', 'expired'] as const;
export type IntervalStatus = (typeof INVOICE_STATUSES)[number];

const kioskRow = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  fiber_pubkey: z.string().nullable(),
  tariff_shannons_per_wh: big,
  rated_power_w: z.number(),
  interval_s: int,
  max_session_shannons: big,
  is_demo: int.transform((v) => v === 1),
});
export type Kiosk = z.infer<typeof kioskRow>;

const sessionRow = z.object({
  id: z.string(),
  kiosk_id: z.string(),
  customer_pubkey: z.string(),
  channel_id: z.string(),
  status: z.enum(SESSION_STATUSES),
  stop_reason: z.string().nullable(),
  cap_shannons: big,
  started_at: int,
  stopped_at: nullableInt,
  total_mwh: int,
  total_shannons: big,
  stop_token_hash: z.string().nullable(),
});
export type Session = z.infer<typeof sessionRow>;

const intervalRow = z.object({
  id: int,
  session_id: z.string(),
  seq: int,
  payment_hash: z.string(),
  invoice_address: z.string().nullable(),
  record_hex: z.string(),
  nonce_hex: z.string(),
  preimage_hex: z.string(),
  energy_mwh: int,
  amount_shannons: big,
  status: z.enum(INVOICE_STATUSES),
  fee_shannons: big.nullable(),
  payer_confirmed: int.nullable().transform((v) => (v === null ? null : v === 1)),
  created_at: int,
  settled_at: nullableInt,
});
export type IntervalInvoice = z.infer<typeof intervalRow>;

const eventRow = z.object({
  id: int,
  session_id: z.string().nullable(),
  type: z.string(),
  payload_json: z.string(),
  at: int,
});
export interface EventLogEntry {
  id: number;
  sessionId: string | null;
  type: string;
  payload: unknown;
  at: number;
}
const toEvent = (row: unknown): EventLogEntry => {
  const r = eventRow.parse(row);
  return { id: r.id, sessionId: r.session_id, type: r.type, payload: JSON.parse(r.payload_json), at: r.at };
};

export interface NewKiosk {
  id: string;
  name: string;
  kind: string;
  tariffShannonsPerWh: bigint;
  ratedPowerW: number;
  intervalS: number;
  maxSessionShannons: bigint;
  isDemo: boolean;
}

export interface NewSession {
  id: string;
  kioskId: string;
  customerPubkey: string;
  channelId: string;
  capShannons: bigint;
  startedAt: number;
  /** sha256 (hex) of the stop token handed to the customer who started the session. */
  stopTokenHash?: string;
}

export interface NewInterval {
  sessionId: string;
  seq: number;
  paymentHash: string;
  recordHex: string;
  nonceHex: string;
  preimageHex: string;
  energyMwh: number;
  amountShannons: bigint;
  createdAt: number;
}

/** JSON.stringify that writes bigint as a decimal string. */
export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // WAL + synchronous NORMAL: no corruption on crash, and no fsync per commit (on Windows a
  // full fsync costs ~60-120 ms, which would add up on every interval step).
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Adds columns introduced after a database was created. Idempotent. */
function migrate(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(session)').all().map((c) => String((c as { name: unknown }).name));
  if (!cols.includes('stop_token_hash')) db.exec('ALTER TABLE session ADD COLUMN stop_token_hash TEXT');
}

export function createRepo(db: DatabaseSync) {
  const one = <T>(schema: z.ZodType<T>, sql: string, ...params: SQLInputValue[]): T | undefined => {
    const row = db.prepare(sql).get(...params);
    return row === undefined ? undefined : schema.parse(row);
  };
  const many = <T>(schema: z.ZodType<T>, sql: string, ...params: SQLInputValue[]): T[] =>
    db.prepare(sql).all(...params).map((r) => schema.parse(r));

  return {
    db,

    // ---- kiosk ----
    upsertKiosk(k: NewKiosk): void {
      db.prepare(
        `INSERT INTO kiosk (id, name, kind, tariff_shannons_per_wh, rated_power_w, interval_s, max_session_shannons, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind,
           tariff_shannons_per_wh = excluded.tariff_shannons_per_wh, rated_power_w = excluded.rated_power_w,
           interval_s = excluded.interval_s, max_session_shannons = excluded.max_session_shannons, is_demo = excluded.is_demo`,
      ).run(k.id, k.name, k.kind, k.tariffShannonsPerWh, k.ratedPowerW, k.intervalS, k.maxSessionShannons, k.isDemo ? 1 : 0);
    },
    getKiosk: (id: string) => one(kioskRow, 'SELECT * FROM kiosk WHERE id = ?', id),
    listKiosks: () => many(kioskRow, 'SELECT * FROM kiosk ORDER BY id'),
    setKioskPubkey(id: string, pubkey: string): void {
      db.prepare('UPDATE kiosk SET fiber_pubkey = ? WHERE id = ?').run(pubkey, id);
    },

    // ---- session ----
    insertSession(s: NewSession): Session {
      db.prepare(
        `INSERT INTO session (id, kiosk_id, customer_pubkey, channel_id, status, cap_shannons, started_at, stop_token_hash)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      ).run(s.id, s.kioskId, s.customerPubkey, s.channelId, s.capShannons, s.startedAt, s.stopTokenHash ?? null);
      return this.getSession(s.id)!;
    },
    getSession: (id: string) => one(sessionRow, 'SELECT * FROM session WHERE id = ?', id),
    listSessions: (limit = 50) => many(sessionRow, 'SELECT * FROM session ORDER BY started_at DESC LIMIT ?', limit),
    activeSessionForKiosk: (kioskId: string) =>
      one(sessionRow, `SELECT * FROM session WHERE kiosk_id = ? AND status IN ('pending', 'active')`, kioskId),
    unfinishedSessions: () => many(sessionRow, `SELECT * FROM session WHERE status IN ('pending', 'active')`),
    setSessionStatus(id: string, status: SessionStatus): void {
      db.prepare('UPDATE session SET status = ? WHERE id = ?').run(status, id);
    },
    finishSession(id: string, status: 'stopped' | 'failed', reason: string, at: number): void {
      db.prepare('UPDATE session SET status = ?, stop_reason = ?, stopped_at = ? WHERE id = ?').run(status, reason, at, id);
    },

    // ---- interval_invoice ----
    insertInterval(i: NewInterval): IntervalInvoice {
      db.prepare(
        `INSERT INTO interval_invoice
           (session_id, seq, payment_hash, record_hex, nonce_hex, preimage_hex, energy_mwh, amount_shannons, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      ).run(i.sessionId, i.seq, i.paymentHash, i.recordHex, i.nonceHex, i.preimageHex, i.energyMwh, i.amountShannons, i.createdAt);
      return this.getInterval(i.paymentHash)!;
    },
    getInterval: (paymentHash: string) => one(intervalRow, 'SELECT * FROM interval_invoice WHERE payment_hash = ?', paymentHash),
    listIntervals: (sessionId: string) =>
      many(intervalRow, 'SELECT * FROM interval_invoice WHERE session_id = ? ORDER BY seq', sessionId),
    unsettledIntervals: (sessionId: string) =>
      many(intervalRow, `SELECT * FROM interval_invoice WHERE session_id = ? AND status IN ('open', 'received')`, sessionId),
    setIntervalAddress(paymentHash: string, address: string): void {
      db.prepare('UPDATE interval_invoice SET invoice_address = ? WHERE payment_hash = ?').run(address, paymentHash);
    },
    setIntervalStatus(paymentHash: string, status: 'received' | 'cancelled' | 'expired'): void {
      db.prepare('UPDATE interval_invoice SET status = ? WHERE payment_hash = ?').run(status, paymentHash);
    },
    /** Marks an interval settled and adds it to the session totals, atomically. */
    settleInterval(paymentHash: string, at: number): void {
      db.exec('BEGIN');
      try {
        const row = this.getInterval(paymentHash);
        if (!row) throw new Error(`no interval ${paymentHash}`);
        if (row.status === 'settled') {
          db.exec('COMMIT');
          return;
        }
        db.prepare(`UPDATE interval_invoice SET status = 'settled', settled_at = ? WHERE payment_hash = ?`).run(at, paymentHash);
        db.prepare('UPDATE session SET total_mwh = total_mwh + ?, total_shannons = total_shannons + ? WHERE id = ?').run(
          row.energy_mwh,
          row.amount_shannons,
          row.session_id,
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    setPayerConfirmation(paymentHash: string, confirmed: boolean, feeShannons: bigint | null): void {
      db.prepare('UPDATE interval_invoice SET payer_confirmed = ?, fee_shannons = ? WHERE payment_hash = ?').run(
        confirmed ? 1 : 0,
        feeShannons,
        paymentHash,
      );
    },

    // ---- event_log ----
    appendEvent(sessionId: string | null, type: string, payload: unknown, at: number): EventLogEntry {
      const res = db
        .prepare('INSERT INTO event_log (session_id, type, payload_json, at) VALUES (?, ?, ?, ?)')
        .run(sessionId, type, toJson(payload), at);
      return { id: Number(res.lastInsertRowid), sessionId, type, payload: JSON.parse(toJson(payload)), at };
    },
    listEvents(opts: { sessionId?: string; afterId?: number; limit?: number } = {}): EventLogEntry[] {
      const limit = opts.limit ?? 500;
      const after = opts.afterId ?? 0;
      const rows = opts.sessionId
        ? db.prepare('SELECT * FROM event_log WHERE session_id = ? AND id > ? ORDER BY id LIMIT ?').all(opts.sessionId, after, limit)
        : db.prepare('SELECT * FROM event_log WHERE id > ? ORDER BY id LIMIT ?').all(after, limit);
      return rows.map(toEvent);
    },
    /** The newest `limit` events (optionally of one session), oldest first. */
    listRecentEvents(limit: number, sessionId?: string): EventLogEntry[] {
      const rows = sessionId
        ? db.prepare('SELECT * FROM (SELECT * FROM event_log WHERE session_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id').all(sessionId, limit)
        : db.prepare('SELECT * FROM (SELECT * FROM event_log ORDER BY id DESC LIMIT ?) ORDER BY id').all(limit);
      return rows.map(toEvent);
    },
    /** The newest event of one type, if any. */
    latestEvent(type: string): EventLogEntry | undefined {
      const row = db.prepare('SELECT * FROM event_log WHERE type = ? ORDER BY id DESC LIMIT 1').get(type);
      return row === undefined ? undefined : toEvent(row);
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
