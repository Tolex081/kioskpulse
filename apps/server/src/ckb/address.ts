// CKB address encoding (RFC 0021 "full" format, bech32m) for displaying a node's funding address.
// payload = 0x00 || code_hash (32 bytes) || hash_type (1 byte) || args
import { hexToBytes } from '../fiber/hex.ts';

export type CkbNetwork = 'mainnet' | 'testnet';
export interface CkbScript {
  code_hash: string;
  hash_type: 'data' | 'type' | 'data1' | 'data2';
  args: string;
}

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const HASH_TYPE_BYTE = { data: 0x00, type: 0x01, data1: 0x02, data2: 0x04 } as const;
const FULL_FORMAT = 0x00;

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    GENERATOR.forEach((g, i) => {
      if ((top >>> i) & 1) chk ^= g;
    });
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const codes = [...hrp].map((c) => c.charCodeAt(0));
  return [...codes.map((c) => c >>> 5), 0, ...codes.map((c) => c & 31)];
}

function toWords(bytes: Uint8Array): number[] {
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  return words;
}

export function bech32mEncode(hrp: string, data: Uint8Array): string {
  const words = toWords(data);
  const mod = polymod([...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ BECH32M_CONST;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join('')}`;
}

export function scriptToAddress(script: CkbScript, network: CkbNetwork): string {
  const codeHash = hexToBytes(script.code_hash);
  if (codeHash.length !== 32) throw new TypeError('code_hash must be 32 bytes');
  const args = hexToBytes(script.args);
  const payload = new Uint8Array(1 + 32 + 1 + args.length);
  payload[0] = FULL_FORMAT;
  payload.set(codeHash, 1);
  payload[33] = HASH_TYPE_BYTE[script.hash_type];
  payload.set(args, 34);
  return bech32mEncode(network === 'mainnet' ? 'ckb' : 'ckt', payload);
}
