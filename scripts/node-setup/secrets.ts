// Key and secret generation used by init-nodes.ts. Pure functions, unit-tested.
import { randomBytes } from 'node:crypto';

// secp256k1 group order n.
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** Valid secp256k1 secret key: 32 bytes, 0 < k < n. */
export function isValidSecretKey(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  const k = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
  return k > 0n && k < SECP256K1_N;
}

/** Random secp256k1 secret key as bare hex (no 0x), the plaintext format fnn's ckb/key expects. */
export function generateSecretKeyHex(random: (n: number) => Uint8Array = randomBytes): string {
  for (;;) {
    const bytes = random(32);
    if (isValidSecretKey(bytes)) return Buffer.from(bytes).toString('hex');
  }
}

export function generateSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Fills empty `KEY=` lines in a .env file body. Returns the new body and which keys were filled.
 * Lines that already have a value are left alone.
 */
export function fillEmptyEnvValues(body: string, values: Record<string, string>): { body: string; filled: string[] } {
  const filled: string[] = [];
  const out = body
    .split(/\r?\n/)
    .map((line) => {
      const m = /^([A-Z0-9_]+)=\s*$/.exec(line);
      const key = m?.[1];
      if (key && key in values) {
        filled.push(key);
        return `${key}=${values[key]}`;
      }
      return line;
    })
    .join('\n');
  return { body: out, filled };
}
