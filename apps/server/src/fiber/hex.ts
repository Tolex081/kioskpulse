// Hex helpers for the Fiber JSON-RPC wire format.
// fnn serialises u32/u64/u128 as 0x-prefixed lowercase hex strings ("0x2540be400"),
// hashes as 0x-prefixed 32-byte hex, and pubkeys as 33-byte hex WITHOUT 0x.

const UINT_HEX = /^0x[0-9a-fA-F]+$/;

export function toHexUint(value: bigint | number): string {
  const n = typeof value === 'number' ? BigInt(value) : value;
  if (n < 0n) throw new RangeError(`cannot encode negative number ${n} as uint hex`);
  return `0x${n.toString(16)}`;
}

export function fromHexUint(hex: string): bigint {
  if (!UINT_HEX.test(hex)) throw new TypeError(`not a 0x-prefixed uint hex string: ${hex}`);
  return BigInt(hex);
}

export function isHexUint(value: string): boolean {
  return UINT_HEX.test(value);
}

/** Bytes → 0x-prefixed lowercase hex (the `SliceHex` format used for custom record values). */
export function bytesToHex(bytes: Uint8Array): string {
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

/** 0x-prefixed (or bare) hex → bytes. Throws on odd length or non-hex characters. */
export function hexToBytes(hex: string): Uint8Array {
  const body = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (body.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(body)) {
    throw new TypeError(`not an even-length hex string: ${hex}`);
  }
  return new Uint8Array(Buffer.from(body, 'hex'));
}
