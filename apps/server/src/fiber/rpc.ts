// Typed JSON-RPC client for a Fiber node (fnn v0.10.1).
// Only methods and fields from crates/fiber-lib/src/rpc/README.md at tag v0.10.1 are used.
// Every response is validated with zod; numbers that fnn sends as hex strings come back as bigint.
import { z } from 'zod';
import { toHexUint } from './hex.ts';
import {
  getInvoiceResult,
  listChannelsResult,
  listPeersResult,
  newInvoiceResult,
  nodeInfoResult,
  noneResult,
  openChannelResult,
  paymentResult,
  rpcEnvelope,
  settleInvoiceResult,
  type Currency,
  type Script,
} from './schemas.ts';

export class FiberRpcError extends Error {
  readonly method: string;
  readonly code: number | undefined;
  readonly data: unknown;

  constructor(method: string, message: string, code?: number, data?: unknown) {
    super(`fiber rpc ${method}: ${message}`);
    this.name = 'FiberRpcError';
    this.method = method;
    this.code = code;
    this.data = data;
  }
}

export interface FiberRpcOptions {
  /** e.g. http://127.0.0.1:8227 */
  url: string;
  timeoutMs?: number;
  /** Injected in tests; defaults to global fetch. */
  fetch?: typeof fetch;
}

/** Custom records to attach to a payment: u32 record type (0..65535) → raw bytes. */
export type CustomRecordsInput = ReadonlyMap<number, Uint8Array> | Record<number, Uint8Array>;

export interface ConnectPeerParams {
  address?: string;
  pubkey?: string;
  save?: boolean;
}

export interface OpenChannelParams {
  pubkey: string;
  fundingAmount: bigint;
  public?: boolean;
  oneWay?: boolean;
  shutdownScript?: Script;
  tlcExpiryDelta?: bigint;
  tlcMinValue?: bigint;
  maxTlcValueInFlight?: bigint;
  maxTlcNumberInFlight?: bigint;
}

export interface ListChannelsParams {
  pubkey?: string;
  includeClosed?: boolean;
  onlyPending?: boolean;
}

export interface ShutdownChannelParams {
  channelId: string;
  closeScript?: Script;
  feeRate?: bigint;
  force?: boolean;
}

export interface NewInvoiceParams {
  amount: bigint;
  currency: Currency;
  description?: string;
  /** Hold invoice: give the hash, keep the preimage, settle later with settle_invoice. */
  paymentHash?: string;
  /** Regular invoice with a known preimage. Mutually exclusive with paymentHash. */
  paymentPreimage?: string;
  /** Seconds. */
  expiry?: bigint;
  /** Milliseconds; fnn requires 16 h ≤ value ≤ 14 days. */
  finalExpiryDelta?: bigint;
  hashAlgorithm?: 'ckb_hash' | 'sha256';
  allowMpp?: boolean;
}

export interface SendPaymentParams {
  invoice?: string;
  targetPubkey?: string;
  amount?: bigint;
  paymentHash?: string;
  keysend?: boolean;
  /** Seconds. */
  timeout?: bigint;
  maxFeeAmount?: bigint;
  customRecords?: CustomRecordsInput;
  dryRun?: boolean;
}

const MAX_CUSTOM_RECORD_TYPE = 0xffff;
/** send_payment_with_router documents a 2048-byte cap on the summed record values; apply it here too. */
const MAX_CUSTOM_RECORDS_BYTES = 2048;

/** Encodes custom records into fnn's `{ "0x<type>": "0x<bytes>" }` wire format, enforcing documented limits. */
export function encodeCustomRecords(records: CustomRecordsInput): Record<string, string> {
  const entries: [number, Uint8Array][] =
    records instanceof Map
      ? [...records.entries()]
      : Object.entries(records).map(([k, v]) => [Number(k), v] as [number, Uint8Array]);
  let total = 0;
  const out: Record<string, string> = {};
  for (const [type, bytes] of entries) {
    if (!Number.isInteger(type) || type < 0 || type > MAX_CUSTOM_RECORD_TYPE) {
      throw new RangeError(`custom record type must be an integer in 0..65535, got ${type}`);
    }
    total += bytes.length;
    out[toHexUint(type)] = `0x${Buffer.from(bytes).toString('hex')}`;
  }
  if (total > MAX_CUSTOM_RECORDS_BYTES) {
    throw new RangeError(`custom records total ${total} bytes, limit is ${MAX_CUSTOM_RECORDS_BYTES}`);
  }
  return out;
}

/** Decodes fnn's custom records map back to record type → bytes. */
export function decodeCustomRecords(records: Record<string, string>): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (const [key, value] of Object.entries(records)) {
    out.set(Number(BigInt(key)), new Uint8Array(Buffer.from(value.slice(2), 'hex')));
  }
  return out;
}

type Params = Record<string, unknown>;

/** Drops undefined fields and turns bigint into 0x-hex, the encoding fnn expects for u64/u128. */
function toWireParams(params: Params): Params {
  const out: Params = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    out[key] = typeof value === 'bigint' ? toHexUint(value) : value;
  }
  return out;
}

export function createFiberRpc(options: FiberRpcOptions) {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  let nextId = 1;

  async function call<S extends z.ZodType>(method: string, params: Params | null, schema: S): Promise<z.output<S>> {
    const id = nextId++;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params: params ? [toWireParams(params)] : [] });
    let response: Response;
    try {
      response = await doFetch(options.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new FiberRpcError(method, `request failed: ${(err as Error).message}`);
    }
    if (!response.ok) {
      throw new FiberRpcError(method, `HTTP ${response.status} ${response.statusText}`);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new FiberRpcError(method, 'response is not JSON');
    }
    const envelope = rpcEnvelope.safeParse(json);
    if (!envelope.success) {
      throw new FiberRpcError(method, `malformed JSON-RPC envelope: ${z.prettifyError(envelope.error)}`);
    }
    if ('error' in envelope.data) {
      const { code, message, data } = envelope.data.error;
      throw new FiberRpcError(method, message, code, data);
    }
    const parsed = schema.safeParse(envelope.data.result);
    if (!parsed.success) {
      throw new FiberRpcError(method, `unexpected result shape: ${z.prettifyError(parsed.error)}`);
    }
    return parsed.data;
  }

  return {
    nodeInfo: () => call('node_info', null, nodeInfoResult),

    connectPeer: (p: ConnectPeerParams) => {
      if (!p.address && !p.pubkey) throw new TypeError('connectPeer needs address or pubkey');
      return call('connect_peer', { address: p.address, pubkey: p.pubkey, save: p.save }, noneResult);
    },

    listPeers: () => call('list_peers', null, listPeersResult),

    openChannel: (p: OpenChannelParams) =>
      call(
        'open_channel',
        {
          pubkey: p.pubkey,
          funding_amount: p.fundingAmount,
          public: p.public,
          one_way: p.oneWay,
          shutdown_script: p.shutdownScript,
          tlc_expiry_delta: p.tlcExpiryDelta,
          tlc_min_value: p.tlcMinValue,
          max_tlc_value_in_flight: p.maxTlcValueInFlight,
          max_tlc_number_in_flight: p.maxTlcNumberInFlight,
        },
        openChannelResult,
      ),

    listChannels: (p: ListChannelsParams = {}) =>
      call(
        'list_channels',
        { pubkey: p.pubkey, include_closed: p.includeClosed, only_pending: p.onlyPending },
        listChannelsResult,
      ),

    shutdownChannel: (p: ShutdownChannelParams) =>
      call(
        'shutdown_channel',
        { channel_id: p.channelId, close_script: p.closeScript, fee_rate: p.feeRate, force: p.force },
        noneResult,
      ),

    newInvoice: (p: NewInvoiceParams) => {
      if (p.paymentHash && p.paymentPreimage) {
        throw new TypeError('newInvoice: give paymentHash (hold invoice) or paymentPreimage, not both');
      }
      return call(
        'new_invoice',
        {
          amount: p.amount,
          currency: p.currency,
          description: p.description,
          payment_hash: p.paymentHash,
          payment_preimage: p.paymentPreimage,
          expiry: p.expiry,
          final_expiry_delta: p.finalExpiryDelta,
          hash_algorithm: p.hashAlgorithm,
          allow_mpp: p.allowMpp,
        },
        newInvoiceResult,
      );
    },

    getInvoice: (paymentHash: string) => call('get_invoice', { payment_hash: paymentHash }, getInvoiceResult),

    settleInvoice: (paymentHash: string, paymentPreimage: string) =>
      call('settle_invoice', { payment_hash: paymentHash, payment_preimage: paymentPreimage }, settleInvoiceResult),

    cancelInvoice: (paymentHash: string) => call('cancel_invoice', { payment_hash: paymentHash }, getInvoiceResult),

    sendPayment: (p: SendPaymentParams) =>
      call(
        'send_payment',
        {
          invoice: p.invoice,
          target_pubkey: p.targetPubkey,
          amount: p.amount,
          payment_hash: p.paymentHash,
          keysend: p.keysend,
          timeout: p.timeout,
          max_fee_amount: p.maxFeeAmount,
          custom_records: p.customRecords ? encodeCustomRecords(p.customRecords) : undefined,
          dry_run: p.dryRun,
        },
        paymentResult,
      ),

    getPayment: (paymentHash: string) => call('get_payment', { payment_hash: paymentHash }, paymentResult),
  };
}

export type FiberRpc = ReturnType<typeof createFiberRpc>;
