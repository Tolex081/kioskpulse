// Receipt: every settled interval with the data anyone needs to verify it independently:
//   preimage == sha256(record || nonce)   and   sha256(preimage) == payment_hash
// Nonces and preimages of intervals that were never settled are not disclosed.
import { verifyLine } from '../billing/preimage.ts';
import { decodeRecord, type MeterRecord } from '../billing/records.ts';
import type { IntervalInvoice, Kiosk, Repo, Session } from '../db/repo.ts';
import { hexToBytes } from '../fiber/hex.ts';

export const RECEIPT_FORMULA = 'preimage = sha256(record || nonce); payment_hash = sha256(preimage)';

function decodeSafe(hex: string): MeterRecord | null {
  try {
    return decodeRecord(hexToBytes(hex));
  } catch {
    return null;
  }
}

function receiptLine(i: IntervalInvoice, sessionId: string) {
  const verification = verifyLine({ recordHex: i.record_hex, nonceHex: i.nonce_hex, preimageHex: i.preimage_hex, paymentHash: i.payment_hash });
  const record = decodeSafe(i.record_hex);
  const recordMatchesSession = record !== null && record.sessionId === sessionId && record.seq === i.seq && record.energyMwh === i.energy_mwh;
  return {
    seq: i.seq,
    energyMwh: i.energy_mwh,
    amountShannons: i.amount_shannons.toString(),
    feeShannons: i.fee_shannons?.toString() ?? null,
    paymentHash: i.payment_hash,
    recordHex: i.record_hex,
    record,
    nonceHex: i.nonce_hex,
    preimageHex: i.preimage_hex,
    settledAt: i.settled_at,
    payerConfirmed: i.payer_confirmed,
    verification: { ...verification, recordMatchesSession, ok: verification.ok && recordMatchesSession },
  };
}

export function buildReceipt(session: Session, kiosk: Kiosk, intervals: IntervalInvoice[]) {
  const settled = intervals.filter((i) => i.status === 'settled');
  const lines = settled.map((i) => receiptLine(i, session.id));
  const fees = settled.reduce((sum, i) => sum + (i.fee_shannons ?? 0n), 0n);
  return {
    receiptVersion: 1,
    final: session.status === 'stopped' || session.status === 'failed',
    session: {
      id: session.id,
      status: session.status,
      stopReason: session.stop_reason,
      startedAt: session.started_at,
      stoppedAt: session.stopped_at,
      channelId: session.channel_id,
      customerPubkey: session.customer_pubkey,
      customerWallet: 'demo custodial (backend-run fnn)',
      capShannons: session.cap_shannons.toString(),
    },
    kiosk: {
      id: kiosk.id,
      name: kiosk.name,
      kind: kiosk.kind,
      fiberPubkey: kiosk.fiber_pubkey,
      tariffShannonsPerWh: kiosk.tariff_shannons_per_wh.toString(),
      intervalS: kiosk.interval_s,
      isDemo: kiosk.is_demo,
      meter: 'simulated',
    },
    lines,
    notBilled: intervals
      .filter((i) => i.status !== 'settled')
      .map((i) => ({ seq: i.seq, paymentHash: i.payment_hash, status: i.status, amountShannons: i.amount_shannons.toString() })),
    totals: {
      intervals: lines.length,
      energyMwh: session.total_mwh,
      amountShannons: session.total_shannons.toString(),
      feeShannons: fees.toString(),
    },
    verification: {
      formula: RECEIPT_FORMULA,
      recordLayout: 'v1, 33 bytes BE: version u8 | session_id 16 | seq u32 | energy_mwh u32 | ts_ms u64',
      allLinesVerify: lines.every((l) => l.verification.ok),
      allPayerConfirmed: lines.every((l) => l.payerConfirmed === true),
    },
  };
}

export type Receipt = ReturnType<typeof buildReceipt>;

export function receiptFor(repo: Repo, sessionId: string): Receipt | undefined {
  const session = repo.getSession(sessionId);
  if (!session) return undefined;
  const kiosk = repo.getKiosk(session.kiosk_id)!;
  return buildReceipt(session, kiosk, repo.listIntervals(sessionId));
}
