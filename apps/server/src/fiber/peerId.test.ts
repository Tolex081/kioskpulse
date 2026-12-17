import { describe, expect, it } from 'vitest';
import listPeers from './__fixtures__/list_peers.json' with { type: 'json' };
import { base58Encode, localPeerAddress, peerIdFromPubkey } from './peerId.ts';

describe('peerIdFromPubkey', () => {
  // The testnet bootnodes' pubkeys and /p2p/ ids, as reported by a live fnn's list_peers.
  const peers = (listPeers.response as { result: { peers: { pubkey: string; address: string }[] } }).result.peers;

  it.each(peers)('matches the /p2p/ id fnn reports for $pubkey', ({ pubkey, address }) => {
    const reported = address.split('/p2p/')[1];
    expect(peerIdFromPubkey(pubkey)).toBe(reported);
  });

  it('builds a local multiaddr', () => {
    const { pubkey, address } = peers[0]!;
    expect(localPeerAddress(pubkey, 8228)).toBe(`/ip4/127.0.0.1/tcp/8228/p2p/${address.split('/p2p/')[1]}`);
  });

  it('rejects non-33-byte keys', () => {
    expect(() => peerIdFromPubkey('02ab')).toThrow();
  });

  it('keeps leading zero bytes as 1s in base58', () => {
    expect(base58Encode(Uint8Array.from([0, 0, 1]))).toBe('112');
  });
});
