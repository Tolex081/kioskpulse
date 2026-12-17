import { describe, expect, it } from 'vitest';
import { fillEmptyEnvValues, generateSecretKeyHex, isValidSecretKey } from './secrets.ts';

describe('secret key generation', () => {
  it('produces 64 hex chars without 0x', () => {
    const key = generateSecretKeyHex();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(isValidSecretKey(Buffer.from(key, 'hex'))).toBe(true);
  });

  it('rejects zero and values >= the curve order, retrying until valid', () => {
    expect(isValidSecretKey(new Uint8Array(32))).toBe(false);
    expect(isValidSecretKey(new Uint8Array(32).fill(0xff))).toBe(false);
    const draws = [new Uint8Array(32), new Uint8Array(32).fill(0xff), new Uint8Array(32).fill(0x01)];
    expect(generateSecretKeyHex(() => draws.shift()!)).toBe('01'.repeat(32));
  });
});

describe('fillEmptyEnvValues', () => {
  it('fills only empty keys it was given', () => {
    const body = 'A=\nB=keep\nC=\n# D=\n';
    const { body: out, filled } = fillEmptyEnvValues(body, { A: 'x', B: 'y', D: 'z' });
    expect(out).toBe('A=x\nB=keep\nC=\n# D=\n');
    expect(filled).toEqual(['A']);
  });
});
