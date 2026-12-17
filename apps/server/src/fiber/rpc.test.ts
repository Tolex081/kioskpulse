import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFiberRpc, decodeCustomRecords, encodeCustomRecords, FiberRpcError } from './rpc.ts';

// Fixtures are raw request/response pairs recorded from live fnn v0.10.1 testnet nodes
// (scripts/record-fixtures.ts, scripts/open-channel.ts, scripts/spike-custom-records.ts).
interface Fixture {
  request: { method: string; params: unknown[] };
  response: unknown;
}
const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__');
const fixtureNames = readdirSync(FIXTURE_DIR).map((f) => f.replace(/\.json$/, ''));
const fixture = (name: string): Fixture => JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf8'));
const hasFixture = (name: string) => fixtureNames.includes(name);

/** A fetch that answers with a recorded response and remembers what the client sent. */
function replay(fx: Fixture) {
  const sent: { method: string; params: unknown[] }[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(fx.response), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { rpc: createFiberRpc({ url: 'http://127.0.0.1:8227', fetch: fetchImpl }), sent };
}

function respondWith(body: unknown, status = 200) {
  const fetchImpl: typeof fetch = async () => new Response(JSON.stringify(body), { status });
  return createFiberRpc({ url: 'http://127.0.0.1:8227', fetch: fetchImpl });
}

describe('fiber rpc: request encoding', () => {
  it('sends JSON-RPC 2.0 with empty params for no-arg methods', async () => {
    const { rpc, sent } = replay(fixture('node_info'));
    await rpc.nodeInfo();
    expect(sent[0]).toMatchObject({ jsonrpc: '2.0', method: 'node_info', params: [] });
  });

  it('encodes amounts as 0x-hex and omits unset optional fields', async () => {
    const fx = fixture('new_invoice.hold');
    const { rpc, sent } = replay(fx);
    const recorded = fx.request.params[0] as Record<string, string>;
    await rpc.newInvoice({
      amount: 100_000_000n,
      currency: 'Fibt',
      description: 'kioskpulse fixture hold invoice',
      paymentHash: recorded.payment_hash!,
      expiry: 3600n,
      hashAlgorithm: 'sha256',
    });
    expect(sent[0]!.params).toEqual([recorded]);
    expect(recorded).toMatchObject({ amount: '0x5f5e100', expiry: '0xe10' });
    expect(recorded).not.toHaveProperty('payment_preimage');
  });

  it('refuses a hold invoice that also carries a preimage', () => {
    const { rpc } = replay(fixture('new_invoice.hold'));
    expect(() =>
      rpc.newInvoice({ amount: 1n, currency: 'Fibt', paymentHash: `0x${'11'.repeat(32)}`, paymentPreimage: `0x${'22'.repeat(32)}` }),
    ).toThrow(TypeError);
  });

  it('refuses connect_peer without address or pubkey', () => {
    const { rpc } = replay(fixture('node_info'));
    expect(() => rpc.connectPeer({})).toThrow(TypeError);
  });
});

describe('fiber rpc: recorded responses', () => {
  it('parses node_info, turning hex numbers into bigint', async () => {
    const info = await replay(fixture('node_info')).rpc.nodeInfo();
    expect(info.version).toBe('0.10.1');
    expect(info.pubkey).toMatch(/^[0-9a-f]{66}$/);
    expect(info.auto_accept_channel_ckb_funding_amount).toBe(10_000_000_000n);
    expect(info.default_funding_lock_script.hash_type).toBe('type');
    expect(typeof info.peers_count).toBe('bigint');
  });

  it('parses list_peers', async () => {
    const { peers } = await replay(fixture('list_peers')).rpc.listPeers();
    expect(peers.length).toBeGreaterThan(0);
    expect(peers[0]!.address).toContain('/p2p/');
  });

  it('parses list_channels', async () => {
    const { channels } = await replay(fixture('list_channels')).rpc.listChannels();
    expect(Array.isArray(channels)).toBe(true);
  });

  it('parses a hold invoice from new_invoice and get_invoice', async () => {
    const created = await replay(fixture('new_invoice.hold')).rpc.newInvoice({ amount: 100_000_000n, currency: 'Fibt' });
    expect(created.invoice_address).toMatch(/^fibt/);
    expect(created.invoice.amount).toBe(100_000_000n);
    expect(created.invoice.data.attrs).toContainEqual({ hash_algorithm: 'sha256' });

    const got = await replay(fixture('get_invoice.open')).rpc.getInvoice(created.invoice.data.payment_hash);
    expect(got.status).toBe('Open');
    expect(got.invoice.data.payment_hash).toBe(created.invoice.data.payment_hash);
  });

  it('parses cancel_invoice', async () => {
    const res = await replay(fixture('cancel_invoice')).rpc.cancelInvoice(`0x${'00'.repeat(32)}`);
    expect(res.status).toBe('Cancelled');
  });

  it('turns a JSON-RPC error into FiberRpcError with code and message', async () => {
    const err = await replay(fixture('error.invoice_not_found'))
      .rpc.getInvoice(`0x${'00'.repeat(32)}`)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FiberRpcError);
    expect(err).toMatchObject({ method: 'get_invoice', code: -32000 });
    expect((err as Error).message).toContain('invoice not found');
  });

  // Recorded once a funded channel exists (scripts/open-channel.ts, scripts/spike-custom-records.ts).
  it.runIf(hasFixture('list_channels.ready'))('parses a ready channel with hex balances', async () => {
    const { channels } = await replay(fixture('list_channels.ready')).rpc.listChannels();
    const ready = channels.find((c) => c.state.state_name === 'ChannelReady');
    expect(ready).toBeDefined();
    expect(typeof ready!.local_balance).toBe('bigint');
  });

  it.runIf(hasFixture('open_channel'))('parses open_channel', async () => {
    const res = await replay(fixture('open_channel')).rpc.openChannel({ pubkey: '02'.padEnd(66, '0'), fundingAmount: 1n });
    expect(res.temporary_channel_id).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it.runIf(hasFixture('connect_peer'))('parses connect_peer (null result)', async () => {
    await expect(replay(fixture('connect_peer')).rpc.connectPeer({ address: '/ip4/127.0.0.1/tcp/8228' })).resolves.toBeNull();
  });

  it.runIf(hasFixture('send_payment.custom_records'))('parses send_payment with custom_records', async () => {
    const fx = fixture('send_payment.custom_records');
    const res = await replay(fx).rpc.sendPayment({ invoice: 'fibt1' });
    expect(['Created', 'Inflight', 'Success', 'Failed']).toContain(res.status);
    expect(typeof res.fee).toBe('bigint');
  });

  it.runIf(hasFixture('get_payment.success'))('parses get_payment after settlement', async () => {
    const res = await replay(fixture('get_payment.success')).rpc.getPayment(`0x${'00'.repeat(32)}`);
    expect(res.status).toBe('Success');
    expect(res.payment_preimage).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it.runIf(hasFixture('get_invoice.received'))('parses a held (Received) invoice', async () => {
    const res = await replay(fixture('get_invoice.received')).rpc.getInvoice(`0x${'00'.repeat(32)}`);
    expect(res.status).toBe('Received');
  });

  it.runIf(hasFixture('settle_invoice'))('parses settle_invoice', async () => {
    await expect(
      replay(fixture('settle_invoice')).rpc.settleInvoice(`0x${'00'.repeat(32)}`, `0x${'11'.repeat(32)}`),
    ).resolves.not.toBeUndefined();
  });

  it.runIf(hasFixture('shutdown_channel'))('parses shutdown_channel (null result)', async () => {
    await expect(replay(fixture('shutdown_channel')).rpc.shutdownChannel({ channelId: `0x${'00'.repeat(32)}` })).resolves.toBeNull();
  });
});

describe('fiber rpc: transport and validation failures', () => {
  it('rejects a result that does not match the schema', async () => {
    const rpc = respondWith({ jsonrpc: '2.0', id: 1, result: { version: '0.10.1' } });
    await expect(rpc.nodeInfo()).rejects.toThrow(/unexpected result shape/);
  });

  it('rejects a non-hex number where fnn promises hex', async () => {
    const good = fixture('node_info').response as { result: Record<string, unknown> };
    const rpc = respondWith({ ...good, result: { ...good.result, channel_count: 3 } });
    await expect(rpc.nodeInfo()).rejects.toThrow(FiberRpcError);
  });

  it('rejects HTTP errors', async () => {
    await expect(respondWith({}, 500).nodeInfo()).rejects.toThrow(/HTTP 500/);
  });

  it('rejects a malformed envelope', async () => {
    await expect(respondWith({ hello: 'world' }).nodeInfo()).rejects.toThrow(/malformed JSON-RPC envelope/);
  });

  it('wraps network failures', async () => {
    const rpc = createFiberRpc({
      url: 'http://127.0.0.1:1',
      fetch: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    await expect(rpc.listPeers()).rejects.toThrow(/request failed: ECONNREFUSED/);
  });
});

describe('custom records encoding', () => {
  it('encodes record types as uint hex keys and bytes as 0x-hex', () => {
    const encoded = encodeCustomRecords(new Map([[0x4b50, Uint8Array.from([1, 2, 255])]]));
    expect(encoded).toEqual({ '0x4b50': '0x0102ff' });
  });

  it('accepts a plain object and round-trips through decode', () => {
    const encoded = encodeCustomRecords({ 1: Uint8Array.from([0xde, 0xad]) });
    const decoded = decodeCustomRecords(encoded);
    expect([...decoded.get(1)!]).toEqual([0xde, 0xad]);
  });

  it('rejects types outside 0..65535', () => {
    expect(() => encodeCustomRecords(new Map([[65536, new Uint8Array(1)]]))).toThrow(RangeError);
    expect(() => encodeCustomRecords(new Map([[-1, new Uint8Array(1)]]))).toThrow(RangeError);
  });

  it('rejects more than 2048 bytes in total', () => {
    expect(() =>
      encodeCustomRecords(new Map([[1, new Uint8Array(1024)], [2, new Uint8Array(1025)]])),
    ).toThrow(/2048/);
  });
});
