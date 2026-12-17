import { beforeEach, describe, expect, it } from 'vitest';
import { createRepo, openDatabase, type Repo } from './repo.ts';
import { DEMO_KIOSK_ID, seedDemoData } from './seed.ts';

const SESSION = '0b7c4f2e-9a51-4d3c-8e6f-1a2b3c4d5e6f';
let repo: Repo;

beforeEach(() => {
  repo = createRepo(openDatabase(':memory:'));
  seedDemoData(repo, 5);
});

const newSession = () =>
  repo.insertSession({
    id: SESSION,
    kioskId: DEMO_KIOSK_ID,
    customerPubkey: '03'.padEnd(66, 'a'),
    channelId: `0x${'11'.repeat(32)}`,
    capShannons: 1_000_000_000n,
    startedAt: 1_000,
  });

const newInterval = (seq: number, hash: string) =>
  repo.insertInterval({
    sessionId: SESSION,
    seq,
    paymentHash: hash,
    recordHex: '0x01',
    nonceHex: '0x02',
    preimageHex: '0x03',
    energyMwh: 42,
    amountShannons: 42_000n,
    createdAt: 2_000,
  });

describe('repo', () => {
  it('seeds one demo solar booth, idempotently', () => {
    seedDemoData(repo, 5);
    const kiosks = repo.listKiosks();
    expect(kiosks).toHaveLength(1);
    expect(kiosks[0]).toMatchObject({ id: DEMO_KIOSK_ID, kind: 'solar_booth', is_demo: true, tariff_shannons_per_wh: 1_000_000n });
    expect(kiosks[0]!.name).toMatch(/demo/i);
  });

  it('stores a session and finds it as the kiosk’s active one', () => {
    newSession();
    expect(repo.activeSessionForKiosk(DEMO_KIOSK_ID)?.id).toBe(SESSION);
    repo.setSessionStatus(SESSION, 'active');
    repo.finishSession(SESSION, 'stopped', 'customer_stop', 9_000);
    expect(repo.activeSessionForKiosk(DEMO_KIOSK_ID)).toBeUndefined();
    expect(repo.getSession(SESSION)).toMatchObject({ status: 'stopped', stop_reason: 'customer_stop', stopped_at: 9_000 });
  });

  it('settles an interval once and adds it to the session totals', () => {
    newSession();
    newInterval(0, '0xaa');
    newInterval(1, '0xbb');
    repo.settleInterval('0xaa', 3_000);
    repo.settleInterval('0xaa', 3_001); // second call is a no-op
    repo.setIntervalStatus('0xbb', 'cancelled');
    expect(repo.getSession(SESSION)).toMatchObject({ total_mwh: 42, total_shannons: 42_000n });
    expect(repo.listIntervals(SESSION).map((i) => i.status)).toEqual(['settled', 'cancelled']);
    expect(repo.unsettledIntervals(SESSION)).toHaveLength(0);
  });

  it('rejects a duplicate seq or payment hash', () => {
    newSession();
    newInterval(0, '0xaa');
    expect(() => newInterval(0, '0xcc')).toThrow();
    expect(() => newInterval(1, '0xaa')).toThrow();
  });

  it('appends events and lists them after an id', () => {
    newSession();
    const a = repo.appendEvent(SESSION, 'session.started', { cap: 5n }, 1);
    repo.appendEvent(null, 'relay.changed', { state: 'on' }, 2);
    expect(a.payload).toEqual({ cap: '5' });
    expect(repo.listEvents({ sessionId: SESSION })).toHaveLength(1);
    expect(repo.listEvents({ afterId: a.id }).map((e) => e.type)).toEqual(['relay.changed']);
  });
});
