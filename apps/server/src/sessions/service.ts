// Session service: the interval loop.
//
// Billing model: prepaid intervals. For each interval i the kiosk
//   1. reads the (SIMULATED) meter, builds record_i, nonce_i, preimage_i = sha256(record_i || nonce_i)
//   2. issues a hold invoice on the kiosk fnn: new_invoice(payment_hash = sha256(preimage_i), hash_algorithm sha256)
//   3. has the backend-run customer fnn (demo custodial wallet) pay it: send_payment(custom_records {0x4b50: record_i})
//   4. waits until the kiosk sees the payment held (get_invoice → Received), then settle_invoice(preimage_i)
//   5. tells the IoT daemon to keep the relay on until paid_until = previous paid_until + interval.
// A payment that fails or is not held within the grace period cancels the invoice, switches the
// relay off and ends the session. Stop cancels any interval not yet settled (its energy was not
// delivered) and the receipt lists every settled interval.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { amountForEnergy, checkSpend, sessionCap } from '../billing/interval.ts';
import { createSimulatedMeter, type Meter } from '../billing/meter.ts';
import { commit } from '../billing/preimage.ts';
import { encodeRecord, RECORD_TYPE } from '../billing/records.ts';
import type { Kiosk, Repo, Session } from '../db/repo.ts';
import { decodeCustomRecords, FiberRpcError, type FiberRpc } from '../fiber/rpc.ts';
import { hexToBytes } from '../fiber/hex.ts';
import type { Channel, Currency } from '../fiber/schemas.ts';
import type { DaemonHub } from '../iot/hub.ts';
import type { RateLimiter } from '../security/rateLimit.ts';
import type { EventLog } from './events.ts';

export class ServiceError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface SessionServiceDeps {
  repo: Repo;
  kioskRpc: FiberRpc;
  customerRpc: FiberRpc;
  events: EventLog;
  hub: DaemonHub;
  /** Counts hold invoices per session and per client IP. */
  invoiceLimiter: RateLimiter;
  globalMaxShannons: bigint;
  currency: Currency;
  paymentGraceMs: number;
  meterFor?: (kiosk: Kiosk) => Meter;
  /** Longest a session may run before it stops by itself (reason time_limit). Unlimited when absent. */
  maxSessionMs?: number;
  now?: () => number;
  pollMs?: number;
}

export interface StartRequest {
  kioskId: string;
  capShannons?: bigint;
  clientIp: string;
}

type Finish = { status: 'stopped' | 'failed'; reason: string; detail?: string };
type IntervalOutcome = { kind: 'settled'; paidUntil: number } | { kind: 'aborted' } | ({ kind: 'finish' } & Finish);

interface Runner {
  session: Session;
  kiosk: Kiosk;
  kioskPubkey: string;
  clientIp: string;
  meter: Meter;
  abort: AbortController;
  stopReason: string;
  done: Promise<void>;
}

/** Sleeps, but wakes early (without throwing) when the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

/** A started session plus the secret the customer needs to stop it. Returned once, never stored in clear. */
export type StartedSession = Session & { stopToken: string };

export function createSessionService(deps: SessionServiceDeps) {
  const { repo, kioskRpc, customerRpc, events, hub } = deps;
  const now = deps.now ?? Date.now;
  const pollMs = deps.pollMs ?? 250;
  const meterFor = deps.meterFor ?? ((k: Kiosk) => createSimulatedMeter({ ratedPowerW: k.rated_power_w }));
  const runners = new Map<string, Runner>();

  // ---- channel helpers ----

  async function findChannel(kioskPubkey: string, channelId?: string): Promise<Channel | undefined> {
    const { channels } = await customerRpc.listChannels({ pubkey: kioskPubkey });
    const ready = channels.filter((c) => c.state.state_name === 'ChannelReady' && c.enabled);
    if (channelId) return ready.find((c) => c.channel_id === channelId);
    return ready.sort((a, b) => (b.local_balance > a.local_balance ? 1 : -1))[0];
  }

  /** What the payer can still send: its local_balance minus TLCs it has offered and not yet resolved. */
  const spendable = (c: Channel) => (c.local_balance > c.offered_tlc_balance ? c.local_balance - c.offered_tlc_balance : 0n);

  // ---- one interval ----

  async function cancelInterval(sessionId: string, paymentHash: string, reason: string): Promise<void> {
    try {
      await kioskRpc.cancelInvoice(paymentHash);
    } catch (err) {
      events.log(sessionId, 'interval.cancel_failed', { paymentHash, error: errorMessage(err) });
    }
    repo.setIntervalStatus(paymentHash, 'cancelled');
    events.log(sessionId, 'interval.cancelled', { paymentHash, reason });
  }

  /** Waits for the kiosk to see the payment held. */
  async function waitHeld(
    r: Runner,
    paymentHash: string,
    deadline: number,
  ): Promise<'held' | 'aborted' | { failed: string; late?: boolean }> {
    for (;;) {
      if (r.abort.signal.aborted) return 'aborted';
      const [invoice, payment] = await Promise.all([
        kioskRpc.getInvoice(paymentHash),
        customerRpc.getPayment(paymentHash).catch(() => undefined),
      ]);
      if (invoice.status === 'Received' || invoice.status === 'Paid') return 'held';
      if (invoice.status === 'Cancelled' || invoice.status === 'Expired') return { failed: `invoice ${invoice.status}` };
      if (payment?.status === 'Failed') return { failed: `payment failed: ${payment.failed_error ?? 'unknown error'}` };
      if (now() > deadline) return { failed: `payment not held within ${deps.paymentGraceMs} ms`, late: true };
      await sleep(pollMs, r.abort.signal);
    }
  }

  /** After settling: checks on the payer's node that it got the same preimage and sent the same record. */
  async function confirmPayer(r: Runner, paymentHash: string, preimageHex: string, recordHex: string): Promise<void> {
    const deadline = now() + 5_000;
    for (;;) {
      const p = await customerRpc.getPayment(paymentHash).catch(() => undefined);
      if (p?.status === 'Success') {
        const sent = p.custom_records ? decodeCustomRecords(p.custom_records).get(RECORD_TYPE) : undefined;
        const recordMatches = sent !== undefined && Buffer.from(sent).equals(Buffer.from(hexToBytes(recordHex)));
        const preimageMatches = p.payment_preimage?.toLowerCase() === preimageHex;
        const confirmed = recordMatches && preimageMatches;
        repo.setPayerConfirmation(paymentHash, confirmed, p.fee);
        events.log(r.session.id, confirmed ? 'interval.payer_confirmed' : 'interval.payer_mismatch', {
          paymentHash,
          feeShannons: p.fee,
          recordMatches,
          preimageMatches,
        });
        return;
      }
      if (p?.status === 'Failed' || now() > deadline) {
        events.log(r.session.id, 'interval.payer_unconfirmed', { paymentHash, payerStatus: p?.status ?? 'unknown' });
        return;
      }
      await sleep(pollMs);
    }
  }

  async function runInterval(r: Runner, seq: number, paidUntil: number): Promise<IntervalOutcome> {
    const sessionId = r.session.id;
    const intervalMs = r.kiosk.interval_s * 1000;

    const limit = deps.invoiceLimiter.take(`session:${sessionId}`, `ip:${r.clientIp}`);
    if (!limit.ok) {
      events.log(sessionId, 'security.rate_limited', { seq, retryAfterMs: limit.retryAfterMs });
      return { kind: 'finish', status: 'failed', reason: 'rate_limited' };
    }

    // Meter, price, and both spend limits before anything is issued.
    const reading = r.meter.readInterval(intervalMs);
    const amount = amountForEnergy(reading.energyMwh, r.kiosk.tariff_shannons_per_wh);
    const channel = await findChannel(r.kioskPubkey, r.session.channel_id);
    if (!channel) return { kind: 'finish', status: 'failed', reason: 'channel_not_ready' };
    const spent = repo.getSession(sessionId)!.total_shannons;
    const spend = checkSpend({ amount, spent, cap: r.session.cap_shannons, channelAvailable: spendable(channel) });
    if (!spend.ok) {
      events.log(sessionId, 'security.spend_refused', { seq, amount, spent, reason: spend.reason, detail: spend.detail });
      const reason = spend.reason === 'session_cap' ? 'cap_reached' : spend.reason === 'channel_balance' ? 'channel_balance_low' : 'zero_amount';
      return { kind: 'finish', status: spend.reason === 'zero_amount' ? 'failed' : 'stopped', reason, detail: spend.detail };
    }

    // Record and commitment.
    const createdAt = now();
    const record = encodeRecord({ sessionId, seq, energyMwh: reading.energyMwh, tsMs: createdAt });
    const c = commit(record);
    repo.insertInterval({ sessionId, seq, paymentHash: c.paymentHash, recordHex: c.recordHex, nonceHex: c.nonceHex, preimageHex: c.preimageHex, energyMwh: reading.energyMwh, amountShannons: amount, createdAt });

    // Hold invoice on the kiosk node.
    const graceS = Math.ceil(deps.paymentGraceMs / 1000);
    const invoice = await kioskRpc.newInvoice({
      amount,
      currency: deps.currency,
      description: `KioskPulse ${r.kiosk.id} session ${sessionId.slice(0, 8)} interval ${seq}`,
      paymentHash: c.paymentHash,
      hashAlgorithm: 'sha256',
      expiry: BigInt(graceS + 60),
    });
    repo.setIntervalAddress(c.paymentHash, invoice.invoice_address);
    events.log(sessionId, 'interval.invoice_created', {
      seq,
      paymentHash: c.paymentHash,
      amountShannons: amount,
      energyMwh: reading.energyMwh,
      powerW: reading.powerW,
      meter: r.meter.simulated ? 'simulated' : 'physical',
      recordHex: c.recordHex,
    });

    // Customer node pays with the record attached.
    try {
      const sent = await customerRpc.sendPayment({
        invoice: invoice.invoice_address,
        customRecords: new Map([[RECORD_TYPE, record]]),
        timeout: BigInt(graceS),
        maxFeeAmount: 1_000n + amount / 100n,
      });
      events.log(sessionId, 'interval.payment_sent', { seq, paymentHash: c.paymentHash, payerStatus: sent.status });
    } catch (err) {
      await cancelInterval(sessionId, c.paymentHash, 'payment_failed');
      return { kind: 'finish', status: 'failed', reason: 'payment_failed', detail: errorMessage(err) };
    }

    const held = await waitHeld(r, c.paymentHash, createdAt + deps.paymentGraceMs);
    if (held === 'aborted') {
      await cancelInterval(sessionId, c.paymentHash, 'stopped_before_settle');
      return { kind: 'aborted' };
    }
    if (held !== 'held') {
      await cancelInterval(sessionId, c.paymentHash, held.late ? 'payment_late' : 'payment_failed');
      return { kind: 'finish', status: 'failed', reason: held.late ? 'payment_late' : 'payment_failed', detail: held.failed };
    }
    repo.setIntervalStatus(c.paymentHash, 'received');
    events.log(sessionId, 'interval.held', { seq, paymentHash: c.paymentHash });
    if (r.abort.signal.aborted) {
      await cancelInterval(sessionId, c.paymentHash, 'stopped_before_settle');
      return { kind: 'aborted' };
    }

    // Settle: reveals the preimage to the payer and moves the funds.
    await kioskRpc.settleInvoice(c.paymentHash, c.preimageHex);
    const settledAt = now();
    repo.settleInterval(c.paymentHash, settledAt);
    const nextPaidUntil = Math.max(settledAt, paidUntil) + intervalMs;
    events.log(sessionId, 'interval.settled', {
      seq,
      paymentHash: c.paymentHash,
      amountShannons: amount,
      energyMwh: reading.energyMwh,
      paidUntil: nextPaidUntil,
    });
    if (seq === 0) repo.setSessionStatus(sessionId, 'active');
    hub.command({ kioskId: r.kiosk.id, sessionId, state: 'on', paidUntil: nextPaidUntil, reason: `interval ${seq + 1} settled (seq ${seq})` });
    await confirmPayer(r, c.paymentHash, c.preimageHex, c.recordHex);
    return { kind: 'settled', paidUntil: nextPaidUntil };
  }

  // ---- session lifecycle ----

  async function finish(r: Runner, f: Finish): Promise<void> {
    for (const open of repo.unsettledIntervals(r.session.id)) {
      await cancelInterval(r.session.id, open.payment_hash, f.reason);
    }
    hub.command({ kioskId: r.kiosk.id, sessionId: r.session.id, state: 'off', paidUntil: null, reason: f.reason });
    repo.finishSession(r.session.id, f.status, f.reason, now());
    const s = repo.getSession(r.session.id)!;
    events.log(r.session.id, f.status === 'stopped' ? 'session.stopped' : 'session.failed', {
      reason: f.reason,
      detail: f.detail,
      totalMwh: s.total_mwh,
      totalShannons: s.total_shannons,
      intervals: repo.listIntervals(s.id).filter((i) => i.status === 'settled').length,
    });
  }

  async function run(r: Runner): Promise<void> {
    const intervalMs = r.kiosk.interval_s * 1000;
    const leadMs = Math.min(intervalMs / 2, 2_000);
    let seq = 0;
    let paidUntil = now();
    try {
      while (!r.abort.signal.aborted) {
        if (deps.maxSessionMs !== undefined && now() - r.session.started_at >= deps.maxSessionMs) {
          // Let the last paid interval run out before switching off: it was paid for.
          await sleep(paidUntil - now(), r.abort.signal);
          if (r.abort.signal.aborted) break;
          return await finish(r, { status: 'stopped', reason: 'time_limit' });
        }
        const outcome = await runInterval(r, seq, paidUntil);
        if (outcome.kind === 'aborted') break;
        if (outcome.kind === 'finish') return await finish(r, outcome);
        paidUntil = outcome.paidUntil;
        seq += 1;
        await sleep(paidUntil - leadMs - now(), r.abort.signal);
      }
      await finish(r, { status: 'stopped', reason: r.stopReason });
    } catch (err) {
      const detail = err instanceof FiberRpcError ? err.message : errorMessage(err);
      events.log(r.session.id, 'session.error', { error: detail });
      await finish(r, { status: 'failed', reason: 'internal_error', detail }).catch(() => undefined);
    } finally {
      runners.delete(r.session.id);
    }
  }

  return {
    /** Longest a session may run, in ms (null = no limit). */
    maxSessionMs: deps.maxSessionMs ?? null,
    globalMaxShannons: deps.globalMaxShannons,

    async start(req: StartRequest): Promise<StartedSession> {
      const kiosk = repo.getKiosk(req.kioskId);
      if (!kiosk) throw new ServiceError('kiosk_not_found', 404, `no kiosk ${req.kioskId}`);
      if (repo.activeSessionForKiosk(kiosk.id)) throw new ServiceError('kiosk_busy', 409, 'this kiosk already has a session running');

      let kioskPubkey: string;
      let customerPubkey: string;
      let channel: Channel | undefined;
      try {
        const [kInfo, cInfo] = await Promise.all([kioskRpc.nodeInfo(), customerRpc.nodeInfo()]);
        kioskPubkey = kInfo.pubkey;
        customerPubkey = cInfo.pubkey;
        if (kiosk.fiber_pubkey !== kioskPubkey) repo.setKioskPubkey(kiosk.id, kioskPubkey);
        channel = await findChannel(kioskPubkey);
      } catch (err) {
        throw new ServiceError('node_unreachable', 503, `Fiber node unreachable: ${errorMessage(err)}`);
      }
      if (!channel) throw new ServiceError('no_channel', 409, 'no ChannelReady channel from the customer node to this kiosk');
      // Re-check after the awaits: a second start may have raced this one.
      if (repo.activeSessionForKiosk(kiosk.id)) throw new ServiceError('kiosk_busy', 409, 'this kiosk already has a session running');

      const cap = sessionCap(kiosk.max_session_shannons, deps.globalMaxShannons, req.capShannons);
      const stopToken = randomBytes(24).toString('base64url');
      const session = repo.insertSession({
        stopTokenHash: sha256Hex(stopToken),
        id: randomUUID(),
        kioskId: kiosk.id,
        customerPubkey,
        channelId: channel.channel_id,
        capShannons: cap,
        startedAt: now(),
      });
      events.log(session.id, 'session.started', {
        kioskId: kiosk.id,
        channelId: channel.channel_id,
        capShannons: cap,
        channelSpendableShannons: spendable(channel),
        tariffShannonsPerWh: kiosk.tariff_shannons_per_wh,
        intervalS: kiosk.interval_s,
        meter: 'simulated',
        customerWallet: 'demo custodial (backend-run fnn)',
      });
      const runner: Runner = {
        session,
        kiosk,
        kioskPubkey,
        clientIp: req.clientIp,
        meter: meterFor(kiosk),
        abort: new AbortController(),
        stopReason: 'customer_stop',
        done: Promise.resolve(),
      };
      runners.set(session.id, runner);
      runner.done = run(runner);
      return { ...session, stopToken };
    },

    /** True when `token` is the stop token handed out when this session started. */
    checkStopToken(sessionId: string, token: string | undefined): boolean {
      const hash = repo.getSession(sessionId)?.stop_token_hash;
      if (!hash || !token) return false;
      return timingSafeEqual(Buffer.from(sha256Hex(token), 'hex'), Buffer.from(hash, 'hex'));
    },

    /** Stops a session and resolves once it is finished. Idempotent. */
    async stop(sessionId: string, reason = 'customer_stop'): Promise<Session> {
      const session = repo.getSession(sessionId);
      if (!session) throw new ServiceError('session_not_found', 404, `no session ${sessionId}`);
      const r = runners.get(sessionId);
      if (r) {
        events.log(sessionId, 'session.stopping', { reason });
        r.stopReason = reason;
        r.abort.abort();
        await r.done;
      }
      return repo.getSession(sessionId)!;
    },

    get(sessionId: string): Session | undefined {
      return repo.getSession(sessionId);
    },

    isRunning: (sessionId: string) => runners.has(sessionId),

    /** On boot: sessions left running by a previous process are failed and their open invoices cancelled. */
    async recover(): Promise<number> {
      const orphans = repo.unfinishedSessions().filter((s) => !runners.has(s.id));
      for (const s of orphans) {
        for (const open of repo.unsettledIntervals(s.id)) await cancelInterval(s.id, open.payment_hash, 'server_restarted');
        hub.command({ kioskId: s.kiosk_id, sessionId: s.id, state: 'off', paidUntil: null, reason: 'server_restarted' });
        repo.finishSession(s.id, 'failed', 'server_restarted', now());
        events.log(s.id, 'session.failed', { reason: 'server_restarted' });
      }
      return orphans.length;
    },

    /** Stops every running session (process shutdown, tests). */
    async stopAll(reason = 'server_shutdown'): Promise<void> {
      await Promise.all([...runners.keys()].map((id) => this.stop(id, reason)));
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
