// Fiber's P2P layer (tentacle) identifies peers by a multihash of the node's secp256k1 pubkey:
// base58( 0x12 0x20 || sha256(compressed pubkey) ). Needed to build a `/p2p/<id>` multiaddr
// for connect_peer when the target node announces no addresses (e.g. two local nodes).
import { createHash } from 'node:crypto';
import { hexToBytes } from './hex.ts';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SHA256_CODE = 0x12;
const SHA256_LEN = 0x20;

export function base58Encode(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export function peerIdFromPubkey(pubkeyHex: string): string {
  const pubkey = hexToBytes(pubkeyHex);
  if (pubkey.length !== 33) throw new TypeError('expected a 33-byte compressed pubkey');
  const digest = createHash('sha256').update(pubkey).digest();
  return base58Encode(Uint8Array.from([SHA256_CODE, SHA256_LEN, ...digest]));
}

export function localPeerAddress(pubkeyHex: string, p2pPort: number, host = '127.0.0.1'): string {
  return `/ip4/${host}/tcp/${p2pPort}/p2p/${peerIdFromPubkey(pubkeyHex)}`;
}
