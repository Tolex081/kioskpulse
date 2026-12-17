import { describe, expect, it } from 'vitest';
import { scriptToAddress } from './address.ts';

// Test vector from CKB RFC 0021 (full address format).
const SECP_LOCK = {
  code_hash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
  hash_type: 'type',
  args: '0xb39bbc0b3673c7d36450bc14cfcdad2d559c6c64',
} as const;

describe('scriptToAddress', () => {
  it('encodes the RFC 0021 mainnet full-format example', () => {
    expect(scriptToAddress(SECP_LOCK, 'mainnet')).toBe(
      'ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqxwquc4',
    );
  });

  it('uses the ckt prefix on testnet with the same payload', () => {
    const main = scriptToAddress(SECP_LOCK, 'mainnet');
    const test = scriptToAddress(SECP_LOCK, 'testnet');
    expect(test.startsWith('ckt1')).toBe(true);
    // Same data words; only the prefix and 6-char checksum differ.
    expect(test.slice(4, -6)).toBe(main.slice(4, -6));
    expect(test.slice(-6)).not.toBe(main.slice(-6));
  });

  it('rejects a code hash of the wrong length', () => {
    expect(() => scriptToAddress({ ...SECP_LOCK, code_hash: '0x00' }, 'testnet')).toThrow();
  });
});
