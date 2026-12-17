// In-browser receipt check with Web Crypto. Uses no server code and trusts nothing the server
// computed: for every line it recomputes
//   preimage     == sha256(record || nonce)
//   payment_hash == sha256(preimage)
// and decodes the 33-byte record (v1, big-endian: version u8 | session_id 16 | seq u32 | energy_mwh u32 | ts_ms u64)
// to check it names this session, this line's sequence number and this line's energy.

export interface ReceiptLineInput {
  seq: number;
  energyMwh: number;
  paymentHash: string;
  recordHex: string;
  nonceHex: string;
  preimageHex: string;
}

export interface DecodedRecord {
  version: number;
  sessionId: string;
  seq: number;
  energyMwh: number;
  tsMs: number;
}

export interface LineCheck {
  seq: number;
  /** sha256(record || nonce) as computed here. */
  computedPreimage: string;
  /** sha256(preimage) as computed here. */
  computedHash: string;
  preimageMatches: boolean;
  hashMatches: boolean;
  record: DecodedRecord | null;
  recordMatches: boolean;
  ok: boolean;
}

const HEX = /^(0x)?([0-9a-fA-F]{2})*$/;

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!HEX.test(hex)) throw new Error(`not hex: ${hex.slice(0, 12)}`);
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '0x';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export const RECORD_LENGTH = 33;

/** Decodes a v1 meter record; null when the bytes are not one. */
export function decodeRecord(bytes: Uint8Array): DecodedRecord | null {
  if (bytes.length !== RECORD_LENGTH || bytes[0] !== 1) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hex = Array.from(bytes.subarray(1, 17), (b) => b.toString(16).padStart(2, '0')).join('');
  const sessionId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return {
    version: 1,
    sessionId,
    seq: view.getUint32(17),
    energyMwh: view.getUint32(21),
    tsMs: Number(view.getBigUint64(25)),
  };
}

const same = (a: string, b: string) => a.toLowerCase().replace(/^0x/, '') === b.toLowerCase().replace(/^0x/, '');

export async function checkLine(line: ReceiptLineInput, sessionId: string): Promise<LineCheck> {
  const record = hexToBytes(line.recordHex);
  const nonce = hexToBytes(line.nonceHex);
  const joined = new Uint8Array(record.length + nonce.length);
  joined.set(record, 0);
  joined.set(nonce, record.length);
  const preimage = await sha256(joined);
  const hash = await sha256(hexToBytes(line.preimageHex));
  const computedPreimage = bytesToHex(preimage);
  const computedHash = bytesToHex(hash);
  const decoded = decodeRecord(record);
  const preimageMatches = same(computedPreimage, line.preimageHex);
  const hashMatches = same(computedHash, line.paymentHash);
  const recordMatches =
    decoded !== null && decoded.sessionId === sessionId.toLowerCase() && decoded.seq === line.seq && decoded.energyMwh === line.energyMwh;
  return { seq: line.seq, computedPreimage, computedHash, preimageMatches, hashMatches, record: decoded, recordMatches, ok: preimageMatches && hashMatches && recordMatches };
}

export interface ReceiptCheck {
  lines: LineCheck[];
  ok: boolean;
  energyMwh: number;
}

/** Checks every line; `ok` only when there is at least one line and all of them pass. */
export async function checkReceipt(lines: ReceiptLineInput[], sessionId: string): Promise<ReceiptCheck> {
  const checked = await Promise.all(lines.map((l) => checkLine(l, sessionId)));
  return {
    lines: checked,
    ok: checked.length > 0 && checked.every((l) => l.ok),
    energyMwh: checked.reduce((sum, l) => sum + (l.record?.energyMwh ?? 0), 0),
  };
}
