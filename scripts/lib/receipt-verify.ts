// Independent receipt check. Deliberately shares no code with apps/server, so it is a second,
// separate implementation of the rules a third party would apply:
//   preimage == sha256(record || nonce)       sha256(preimage) == payment_hash
//   record (v1, 33 bytes BE) = version 1 | session_id 16 | seq u32 | energy_mwh u32 | ts_ms u64
import { createHash } from 'node:crypto';
import { z } from 'zod';

const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
export const receiptSchema = z.object({
  session: z.object({ id: z.string(), status: z.string() }),
  kiosk: z.object({ id: z.string(), tariffShannonsPerWh: z.string() }),
  lines: z.array(
    z.object({
      seq: z.number().int(),
      energyMwh: z.number().int(),
      amountShannons: z.string(),
      paymentHash: hex,
      recordHex: hex,
      nonceHex: hex,
      preimageHex: hex,
    }),
  ),
  totals: z.object({ intervals: z.number(), energyMwh: z.number(), amountShannons: z.string() }),
});
export type ReceiptInput = z.infer<typeof receiptSchema>;

const bytes = (h: string) => Buffer.from(h.slice(2), 'hex');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest();

export interface LineCheck {
  seq: number;
  preimageOk: boolean;
  hashOk: boolean;
  recordOk: boolean;
  priceOk: boolean;
  problems: string[];
}

function decodeRecord(b: Buffer) {
  if (b.length !== 33 || b[0] !== 1) return null;
  const id = b.subarray(1, 17).toString('hex');
  return {
    sessionId: `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`,
    seq: b.readUInt32BE(17),
    energyMwh: b.readUInt32BE(21),
    tsMs: Number(b.readBigUInt64BE(25)),
  };
}

export function checkReceipt(receipt: ReceiptInput) {
  const tariff = BigInt(receipt.kiosk.tariffShannonsPerWh);
  const lines: LineCheck[] = receipt.lines.map((l) => {
    const problems: string[] = [];
    const preimageOk = sha256(Buffer.concat([bytes(l.recordHex), bytes(l.nonceHex)])).equals(bytes(l.preimageHex));
    const hashOk = sha256(bytes(l.preimageHex)).equals(bytes(l.paymentHash));
    const rec = decodeRecord(bytes(l.recordHex));
    const recordOk = rec !== null && rec.sessionId === receipt.session.id && rec.seq === l.seq && rec.energyMwh === l.energyMwh;
    const expectedPrice = (BigInt(l.energyMwh) * tariff + 999n) / 1000n;
    const priceOk = expectedPrice === BigInt(l.amountShannons);
    if (!preimageOk) problems.push('preimage != sha256(record || nonce)');
    if (!hashOk) problems.push('sha256(preimage) != payment_hash');
    if (!recordOk) problems.push('record does not match the session, seq or energy');
    if (!priceOk) problems.push(`amount ${l.amountShannons} != ceil(energy × tariff) = ${expectedPrice}`);
    return { seq: l.seq, preimageOk, hashOk, recordOk, priceOk, problems };
  });
  const sum = receipt.lines.reduce((s, l) => s + BigInt(l.amountShannons), 0n);
  const energy = receipt.lines.reduce((s, l) => s + l.energyMwh, 0);
  const seqs = receipt.lines.map((l) => l.seq);
  const totalsOk =
    sum === BigInt(receipt.totals.amountShannons) && energy === receipt.totals.energyMwh && receipt.totals.intervals === receipt.lines.length;
  const seqUnique = new Set(seqs).size === seqs.length;
  return {
    lines,
    totalsOk,
    seqUnique,
    ok: lines.every((l) => l.problems.length === 0) && totalsOk && seqUnique,
    sumShannons: sum,
    energyMwh: energy,
  };
}
