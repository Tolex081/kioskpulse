// Preimage commitment that ties each interval's meter record to its payment:
//   preimage     = sha256(record || nonce)
//   payment_hash = sha256(preimage)            (hold invoice created with hash_algorithm "sha256")
// Anyone holding a receipt line (record, nonce, preimage, payment_hash) can recompute both.
import { createHash, randomBytes } from 'node:crypto';
import { bytesToHex, hexToBytes } from '../fiber/hex.ts';

export const NONCE_BYTES = 16;

export const sha256 = (data: Uint8Array): Uint8Array => new Uint8Array(createHash('sha256').update(data).digest());

export function newNonce(): Uint8Array {
  return new Uint8Array(randomBytes(NONCE_BYTES));
}

export function preimageFor(record: Uint8Array, nonce: Uint8Array): Uint8Array {
  return sha256(Buffer.concat([record, nonce]));
}

export interface IntervalCommitment {
  recordHex: string;
  nonceHex: string;
  preimageHex: string;
  paymentHash: string;
}

/** Builds the full commitment for one interval: fresh nonce, preimage and payment hash. */
export function commit(record: Uint8Array, nonce: Uint8Array = newNonce()): IntervalCommitment {
  const preimage = preimageFor(record, nonce);
  return {
    recordHex: bytesToHex(record),
    nonceHex: bytesToHex(nonce),
    preimageHex: bytesToHex(preimage),
    paymentHash: bytesToHex(sha256(preimage)),
  };
}

export interface LineVerification {
  /** preimage == sha256(record || nonce) */
  preimageMatchesRecord: boolean;
  /** sha256(preimage) == payment_hash */
  hashMatchesPreimage: boolean;
  ok: boolean;
}

/** Verifies one receipt line. Malformed hex counts as a failed check, never a throw. */
export function verifyLine(line: IntervalCommitment): LineVerification {
  try {
    const record = hexToBytes(line.recordHex);
    const nonce = hexToBytes(line.nonceHex);
    const preimage = hexToBytes(line.preimageHex);
    const preimageMatchesRecord = bytesToHex(preimageFor(record, nonce)) === line.preimageHex.toLowerCase();
    const hashMatchesPreimage = bytesToHex(sha256(preimage)) === line.paymentHash.toLowerCase();
    return { preimageMatchesRecord, hashMatchesPreimage, ok: preimageMatchesRecord && hashMatchesPreimage };
  } catch {
    return { preimageMatchesRecord: false, hashMatchesPreimage: false, ok: false };
  }
}
