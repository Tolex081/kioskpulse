// Meter record: the bytes the customer attaches to each interval payment as a Fiber custom record,
// and the input to the hold invoice's preimage (preimage = sha256(record || nonce)).
//
// Binary layout, version 1 (33 bytes, big-endian), well inside fnn's 2048-byte custom_records cap:
//   offset  size  field
//   0       1     version (= 1)
//   1       16    session_id (UUID bytes)
//   17      4     seq (u32): interval number within the session, from 0
//   21      4     energy_mwh (u32): energy for this interval in milli-watt-hours
//   25      8     ts_ms (u64): unix time in milliseconds when the record was made
// Integers only, so encoding is exact and the same bytes always hash the same.

/** Fiber custom record type the record travels under: 0x4b50, "KP". */
export const RECORD_TYPE = 0x4b50;
export const RECORD_VERSION = 1;
export const RECORD_BYTES = 33;

const U32_MAX = 0xffff_ffff;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MeterRecord {
  sessionId: string;
  seq: number;
  energyMwh: number;
  tsMs: number;
}

function uuidToBytes(uuid: string): Uint8Array {
  if (!UUID_RE.test(uuid)) throw new TypeError(`session id must be a UUID, got ${uuid}`);
  return new Uint8Array(Buffer.from(uuid.replaceAll('-', ''), 'hex'));
}

function bytesToUuid(bytes: Uint8Array): string {
  const h = Buffer.from(bytes).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function assertU32(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > U32_MAX) {
    throw new RangeError(`${name} must be an integer in 0..${U32_MAX}, got ${value}`);
  }
}

export function encodeRecord(record: MeterRecord): Uint8Array {
  assertU32('seq', record.seq);
  assertU32('energyMwh', record.energyMwh);
  if (!Number.isSafeInteger(record.tsMs) || record.tsMs < 0) throw new RangeError(`tsMs must be a non-negative safe integer`);
  const buf = Buffer.alloc(RECORD_BYTES);
  buf.writeUInt8(RECORD_VERSION, 0);
  buf.set(uuidToBytes(record.sessionId), 1);
  buf.writeUInt32BE(record.seq, 17);
  buf.writeUInt32BE(record.energyMwh, 21);
  buf.writeBigUInt64BE(BigInt(record.tsMs), 25);
  return new Uint8Array(buf);
}

export function decodeRecord(bytes: Uint8Array): MeterRecord {
  if (bytes.length !== RECORD_BYTES) throw new RangeError(`record must be ${RECORD_BYTES} bytes, got ${bytes.length}`);
  const buf = Buffer.from(bytes);
  const version = buf.readUInt8(0);
  if (version !== RECORD_VERSION) throw new RangeError(`unsupported record version ${version}`);
  const ts = buf.readBigUInt64BE(25);
  if (ts > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('record timestamp out of range');
  return {
    sessionId: bytesToUuid(bytes.subarray(1, 17)),
    seq: buf.readUInt32BE(17),
    energyMwh: buf.readUInt32BE(21),
    tsMs: Number(ts),
  };
}
