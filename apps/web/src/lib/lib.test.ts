// Unit tests for the web app's logic: receipt verification in the browser (Web Crypto), event
// stream parsing and wording, number formatting, and session state helpers.
import { afterEach, describe, expect, it, vi } from 'vitest';
// The server's own commitment code builds real lines; the browser check shares none of it.
import { commit } from '../../../server/src/billing/preimage.ts';
import { encodeRecord } from '../../../server/src/billing/records.ts';
import { createSseParser, describeEvent, openEventStream } from './events.ts';
import { ckb, clock, shortHex, stopReasonText, wh, minutes } from './format.ts';
import { checkLine, checkReceipt, decodeRecord, hexToBytes, type ReceiptLineInput } from './receiptVerify.ts';
import { feedFor, sessionPhase } from './session.ts';
import { fetchWithRetry, type Session } from './api.ts';

const SESSION = '7f2a91c0-3b4d-4e5f-8a9b-0c1d2e3f4a5b';

function line(seq: number, energyMwh: number, sessionId = SESSION): ReceiptLineInput {
  const c = commit(encodeRecord({ sessionId, seq, energyMwh, tsMs: 1_766_000_000_000 + seq }));
  return { seq, energyMwh, paymentHash: c.paymentHash, recordHex: c.recordHex, nonceHex: c.nonceHex, preimageHex: c.preimageHex };
}

describe('receipt verification in the browser', () => {
  it('accepts lines built by the kiosk: sha256(record||nonce) = preimage, sha256(preimage) = hash', async () => {
    const result = await checkReceipt([line(0, 42), line(1, 41), line(2, 43)], SESSION);
    expect(result.ok).toBe(true);
    expect(result.energyMwh).toBe(126);
    expect(result.lines[1]).toMatchObject({ preimageMatches: true, hashMatches: true, recordMatches: true });
    expect(result.lines[1]!.record).toMatchObject({ sessionId: SESSION, seq: 1, energyMwh: 41 });
  });

  it('catches a changed record, nonce, preimage, hash, or a line moved to another session', async () => {
    const good = line(0, 42);
    const flip = (hex: string) => hex.slice(0, -1) + (hex.endsWith('0') ? '1' : '0');
    expect((await checkLine({ ...good, recordHex: flip(good.recordHex) }, SESSION)).ok).toBe(false);
    expect((await checkLine({ ...good, nonceHex: flip(good.nonceHex) }, SESSION)).preimageMatches).toBe(false);
    expect((await checkLine({ ...good, preimageHex: flip(good.preimageHex) }, SESSION)).hashMatches).toBe(false);
    expect((await checkLine({ ...good, paymentHash: flip(good.paymentHash) }, SESSION)).hashMatches).toBe(false);
    // Claiming more energy than the record says.
    expect((await checkLine({ ...good, energyMwh: 999 }, SESSION)).recordMatches).toBe(false);
    // A valid line from someone else's session.
    expect((await checkLine(line(0, 42, '00000000-0000-4000-8000-000000000000'), SESSION)).recordMatches).toBe(false);
  });

  it('never calls an empty receipt verified', async () => {
    expect((await checkReceipt([], SESSION)).ok).toBe(false);
  });

  it('decodes only v1 records of 33 bytes', () => {
    expect(decodeRecord(new Uint8Array(32))).toBeNull();
    const bad = hexToBytes(line(0, 1).recordHex);
    bad[0] = 2;
    expect(decodeRecord(bad)).toBeNull();
    expect(() => hexToBytes('0xzz')).toThrow();
  });
});

describe('event stream', () => {
  it('parses SSE frames split across chunks, ignoring comments and heartbeats', () => {
    const parse = createSseParser();
    expect(parse(': connected\n\nid: 7\nevent: interval.settled\ndata: {"a"')).toEqual([]);
    expect(parse(':1}\n\n: ping\n\nid: 8\r\ndata: x\r\n\r\n')).toEqual([
      { id: '7', event: 'interval.settled', data: '{"a":1}' },
      { id: '8', data: 'x' },
    ]);
  });

  it('words every billing step for the operator console', () => {
    const at = Date.now();
    const settled = describeEvent({ id: 1, sessionId: SESSION, type: 'interval.settled', at, payload: { seq: 3, amountShannons: '40000', paymentHash: '0x' + 'ab'.repeat(32) } });
    expect(settled).toMatchObject({ tone: 'payment', title: 'Settled #4' }); // seq is 0-based, people count from 1
    expect(settled.detail).toContain('0.00040 CKB'); // per-interval amounts use a fixed 5 decimals so columns align
    expect(describeEvent({ id: 2, sessionId: null, type: 'relay.changed', at, payload: { to: 'on', relayKind: 'simulated', reason: 'interval 0 settled' } })).toMatchObject({
      tone: 'relay',
      title: 'Relay ON',
    });
    expect(describeEvent({ id: 3, sessionId: null, type: 'security.stop_refused', at, payload: { reason: 'wrong_token' } }).tone).toBe('security');
    expect(describeEvent({ id: 4, sessionId: null, type: 'something.new', at, payload: null }).title).toBe('something.new');
  });
});

describe('formatting', () => {
  it('formats shannons exactly with bigint maths', () => {
    expect(ckb('40000')).toBe('0.0004');
    expect(ckb('39997350000000')).toBe('399,973.5000');
    expect(ckb('100000000')).toBe('1.0000');
    expect(ckb('12345678901', 4)).toBe('123.45678901');
    expect(ckb(0n)).toBe('0.0000');
  });
  it('formats energy, hashes, clocks and stop reasons', () => {
    expect(wh(1271)).toBe('1.27');
    expect(shortHex('0x' + '9f3c'.repeat(16))).toBe('0x9f3c9f…9f3c');
    expect(clock(125)).toBe('2:05');
    expect(stopReasonText('server_restarted')).toMatch(/restarted/);
    expect(stopReasonText('weird')).toBe('Stopped (weird).');
  });
});

function session(over: Partial<Session> = {}): Session {
  return {
    id: SESSION,
    kioskId: 'demo-solar-booth-1',
    status: 'active',
    running: true,
    stopReason: null,
    channelId: '0x01',
    customerPubkey: '03aa',
    customerWallet: 'demo custodial (backend-run fnn)',
    capShannons: '1000000000',
    startedAt: 1000,
    stoppedAt: null,
    endsAt: null,
    totalMwh: 0,
    totalShannons: '0',
    intervals: [],
    ...over,
  };
}

const interval = (seq: number, status: Session['intervals'][number]['status'], settledAt: number | null = null) => ({
  seq,
  status,
  paymentHash: `0x${String(seq).padStart(64, '0')}`,
  energyMwh: 42,
  amountShannons: '42000',
  feeShannons: status === 'settled' ? '0' : null,
  recordHex: '0x01',
  nonceHex: null,
  preimageHex: null,
  payerConfirmed: status === 'settled' ? true : null,
  createdAt: 1000 + seq * 5000,
  settledAt,
});

describe('session state', () => {
  it('names the phase the customer is in', () => {
    expect(sessionPhase(session({ status: 'pending' }))).toBe('waiting_first_payment');
    expect(sessionPhase(session())).toBe('charging');
    expect(sessionPhase(session({ status: 'stopped', running: false, stopReason: 'customer_stop' }))).toBe('ended');
    expect(sessionPhase(session({ status: 'failed', running: false, stopReason: 'payment_late' }))).toBe('failed');
    expect(sessionPhase(session({ status: 'active', running: false }))).toBe('ending');
  });

  it('lists payments newest first with settle time', () => {
    const feed = feedFor(session({ intervals: [interval(0, 'settled', 1400), interval(1, 'settled', 6380), interval(2, 'open')] }));
    expect(feed.map((f) => f.seq)).toEqual([2, 1, 0]);
    expect(feed[0]).toMatchObject({ status: 'open', settleMs: null });
    expect(feed[2]).toMatchObject({ status: 'settled', settleMs: 400 });
  });
});

describe('minutes', () => {
  it('shows whole minutes plainly and keeps seconds otherwise', () => {
    expect(minutes(600)).toBe('10 min');
    expect(minutes(90)).toBe('1:30 min');
  });
});

describe('event stream behind a buffering proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  const ev = (id: number) => ({ id, sessionId: null, type: 'daemon.connected', payload: { daemons: 1 }, at: 1_700_000_000_000 + id });

  it('switches to polling the JSON log when the stream sends nothing', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      calls.push(input);
      if (input.startsWith('/api/events/log')) {
        const after = Number(new URL(input, 'http://x').searchParams.get('after') ?? 0);
        const events = after === 0 ? [ev(1), ev(2)] : after < 3 ? [ev(3)] : [];
        return new Response(JSON.stringify({ events }), { headers: { 'content-type': 'application/json' } });
      }
      // A stream whose bytes a proxy holds back: open, but silent until aborted.
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    });
    const seen: number[] = [];
    const statuses: string[] = [];
    const close = openEventStream({ tail: 2, firstByteMs: 30, pollMs: 10, onEvent: (e) => seen.push(e.id), onStatus: (s) => statuses.push(s) });
    await vi.waitFor(() => expect(seen).toEqual([1, 2, 3]), { timeout: 2000 });
    close();
    expect(statuses).toContain('polling');
    expect(statuses).not.toContain('live');
    expect(calls[0]).toBe('/api/events?tail=2');
    expect(calls.find((c) => c.startsWith('/api/events/log'))).toBe('/api/events/log?tail=2');
    expect(calls).toContain('/api/events/log?after=2');
  });

  it('stays on the stream when it flows', async () => {
    vi.stubGlobal('fetch', async () => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(': connected\n\nid: 7\nevent: daemon.connected\ndata: ' + JSON.stringify(ev(7)) + '\n\n'));
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    });
    const seen: number[] = [];
    const statuses: string[] = [];
    const close = openEventStream({ firstByteMs: 30, onEvent: (e) => seen.push(e.id), onStatus: (s) => statuses.push(s) });
    await vi.waitFor(() => expect(seen).toEqual([7]), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 80)); // past firstByteMs: must not fall back
    close();
    expect(statuses).toContain('live');
    expect(statuses).not.toContain('polling');
  });
});

describe('fetchWithRetry', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('repeats once after a gateway error, and only when asked to', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => new Response('', { status: ++calls === 1 ? 502 : 200 }));
    expect((await fetchWithRetry('/api/health', {}, true)).status).toBe(200);
    expect(calls).toBe(2);
    calls = 0;
    expect((await fetchWithRetry('/api/sessions', { method: 'POST' }, false)).status).toBe(502);
    expect(calls).toBe(1);
  });

  it('gives up after the second failure and passes other errors straight through', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      throw new TypeError('network down');
    });
    await expect(fetchWithRetry('/api/health', {}, true)).rejects.toThrow('network down');
    expect(calls).toBe(2);
    calls = 0;
    vi.stubGlobal('fetch', async () => new Response('', { status: ++calls === 1 ? 404 : 200 }));
    expect((await fetchWithRetry('/api/x', {}, true)).status).toBe(404);
    expect(calls).toBe(1);
  });
});
