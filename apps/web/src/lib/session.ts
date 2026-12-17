// Customer-side session state: which phase the session is in, the payment feed, and where the
// stop token for a session started on this phone is kept.
import type { Interval, IntervalStatus, Session } from './api.ts';

export type SessionPhase = 'waiting_first_payment' | 'charging' | 'ending' | 'ended' | 'failed';

export function sessionPhase(s: Session): SessionPhase {
  if (s.status === 'failed') return 'failed';
  if (s.status === 'stopped') return 'ended';
  if (!s.running) return 'ending';
  return s.status === 'pending' ? 'waiting_first_payment' : 'charging';
}

export interface FeedItem {
  seq: number;
  status: IntervalStatus;
  amountShannons: string;
  energyMwh: number;
  paymentHash: string;
  /** Invoice created → settled, in ms; null until settled. */
  settleMs: number | null;
  feeShannons: string | null;
  payerConfirmed: boolean | null;
}

/** Payment feed, newest first. */
export function feedFor(s: Session): FeedItem[] {
  return [...s.intervals]
    .sort((a, b) => b.seq - a.seq)
    .map((i: Interval) => ({
      seq: i.seq,
      status: i.status,
      amountShannons: i.amountShannons,
      energyMwh: i.energyMwh,
      paymentHash: i.paymentHash,
      settleMs: i.settledAt === null ? null : i.settledAt - i.createdAt,
      feeShannons: i.feeShannons,
      payerConfirmed: i.payerConfirmed,
    }));
}

export const settledCount = (s: Session) => s.intervals.filter((i) => i.status === 'settled').length;

// ---- stop tokens: only the phone that started a session can stop it ----

const KEY = 'kioskpulse.stopTokens';

function readTokens(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveStopToken(sessionId: string, token: string): void {
  const all = readTokens();
  all[sessionId] = token;
  // Keep the newest 20.
  const trimmed = Object.fromEntries(Object.entries(all).slice(-20));
  try {
    localStorage.setItem(KEY, JSON.stringify(trimmed));
  } catch {
    // Private mode: the token lives only for this page.
  }
}

export function stopTokenFor(sessionId: string): string | undefined {
  return readTokens()[sessionId];
}
