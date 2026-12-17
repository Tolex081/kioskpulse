// zod schemas for Fiber (fnn v0.10.1) JSON-RPC results.
// Field names and encodings follow crates/fiber-lib/src/rpc/README.md and
// crates/fiber-json-types/src/*.rs at tag v0.10.1. Unknown extra fields are stripped,
// so a newer node that adds fields still parses.
import { z } from 'zod';

const UINT_HEX = /^0x[0-9a-fA-F]+$/;

/** u32/u64/u128 serialised as 0x-hex; parsed to bigint so u128 amounts never lose precision. */
export const hexUint = z
  .string()
  .regex(UINT_HEX, 'expected 0x-prefixed uint hex')
  .transform((v) => BigInt(v));

export const hash256 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'expected 0x-prefixed 32-byte hash');

/** Compressed secp256k1 pubkey, 33 bytes. fnn emits it without 0x. */
export const pubkey = z.string().regex(/^(0x)?[0-9a-fA-F]{66}$/, 'expected 33-byte pubkey hex');

export const hexBytes = z.string().regex(/^0x([0-9a-fA-F]{2})*$/, 'expected 0x-prefixed byte hex');

export const script = z.object({
  code_hash: hash256,
  hash_type: z.enum(['data', 'type', 'data1', 'data2']),
  args: hexBytes,
});
export type Script = z.infer<typeof script>;

// ---- Info -----------------------------------------------------------------

export const nodeInfoResult = z.object({
  version: z.string(),
  commit_hash: z.string(),
  pubkey,
  features: z.array(z.string()),
  node_name: z.string().nullish(),
  addresses: z.array(z.string()),
  chain_hash: hash256,
  open_channel_auto_accept_min_ckb_funding_amount: hexUint,
  auto_accept_channel_ckb_funding_amount: hexUint,
  default_funding_lock_script: script,
  tlc_expiry_delta: hexUint,
  tlc_min_value: hexUint,
  tlc_fee_proportional_millionths: hexUint,
  channel_count: hexUint,
  pending_channel_count: hexUint,
  peers_count: hexUint,
  udt_cfg_infos: z.unknown(),
});
export type NodeInfo = z.infer<typeof nodeInfoResult>;

// ---- Peer -----------------------------------------------------------------

export const listPeersResult = z.object({
  peers: z.array(z.object({ pubkey, address: z.string() })),
});
export type ListPeersResult = z.infer<typeof listPeersResult>;

/** Methods documented as "Returns: None" answer JSON-RPC `result: null`. */
export const noneResult = z.null();

// ---- Channel --------------------------------------------------------------

export const CHANNEL_STATE_NAMES = [
  'NegotiatingFunding',
  'CollaboratingFundingTx',
  'SigningCommitment',
  'AwaitingTxSignatures',
  'AwaitingChannelReady',
  'ChannelReady',
  'ShuttingDown',
  'Closed',
  'Stale',
] as const;
export type ChannelStateName = (typeof CHANNEL_STATE_NAMES)[number];

/** Adjacently tagged: `{ "state_name": "ChannelReady" }` or `{ "state_name": "...", "state_flags": ... }`. */
export const channelState = z.object({
  state_name: z.enum(CHANNEL_STATE_NAMES),
  state_flags: z.unknown().optional(),
});

/** Externally tagged enum: `{ "Outbound": "Committed" }` / `{ "Inbound": "Committed" }`. */
export const tlcStatus = z.union([
  z.object({ Outbound: z.string() }),
  z.object({ Inbound: z.string() }),
]);

export const htlc = z.object({
  id: hexUint,
  amount: hexUint,
  payment_hash: hash256,
  expiry: hexUint,
  forwarding_channel_id: hash256.nullish(),
  forwarding_tlc_id: hexUint.nullish(),
  status: tlcStatus,
});

export const channel = z.object({
  channel_id: hash256,
  is_public: z.boolean(),
  is_acceptor: z.boolean(),
  is_one_way: z.boolean(),
  channel_outpoint: hexBytes.nullish(),
  pubkey,
  funding_udt_type_script: script.nullish(),
  state: channelState,
  local_balance: hexUint,
  offered_tlc_balance: hexUint,
  remote_balance: hexUint,
  received_tlc_balance: hexUint,
  pending_tlcs: z.array(htlc),
  latest_commitment_transaction_hash: hash256.nullish(),
  created_at: hexUint,
  enabled: z.boolean(),
  tlc_expiry_delta: hexUint,
  tlc_fee_proportional_millionths: hexUint,
  shutdown_transaction_hash: hash256.nullish(),
  failure_detail: z.string().nullish(),
});
export type Channel = z.infer<typeof channel>;

export const openChannelResult = z.object({ temporary_channel_id: hash256 });
export const listChannelsResult = z.object({ channels: z.array(channel) });

// ---- Invoice --------------------------------------------------------------

export const currency = z.enum(['Fibb', 'Fibt', 'Fibd']);
export type Currency = z.infer<typeof currency>;

export const invoiceStatus = z.enum(['Open', 'Cancelled', 'Expired', 'Received', 'Paid']);
export type InvoiceStatus = z.infer<typeof invoiceStatus>;

/** Attributes are externally tagged, snake_case: `{ "description": "…" }`, `{ "hash_algorithm": "sha256" }`. */
export const invoiceAttribute = z.record(z.string(), z.unknown());

export const ckbInvoice = z.object({
  currency,
  amount: hexUint.nullish(),
  signature: z.string().nullish(),
  data: z.object({
    timestamp: hexUint,
    payment_hash: hash256,
    attrs: z.array(invoiceAttribute),
  }),
});
export type CkbInvoice = z.infer<typeof ckbInvoice>;

export const newInvoiceResult = z.object({
  invoice_address: z.string().min(1),
  invoice: ckbInvoice,
});
export type NewInvoiceResult = z.infer<typeof newInvoiceResult>;

export const getInvoiceResult = newInvoiceResult.extend({ status: invoiceStatus });
export type GetInvoiceResult = z.infer<typeof getInvoiceResult>;

/** Documented as "Returns: None"; the Rust type is an empty struct. Accept both encodings. */
export const settleInvoiceResult = z.union([z.null(), z.object({}).strict()]);

// ---- Payment --------------------------------------------------------------

export const paymentStatus = z.enum(['Created', 'Inflight', 'Success', 'Failed']);
export type PaymentStatus = z.infer<typeof paymentStatus>;

/** `{ "0x4b50": "0x0102…" }`: u32 key as uint hex, value as byte hex. */
export const customRecords = z.record(z.string().regex(UINT_HEX), hexBytes);

export const paymentResult = z.object({
  payment_hash: hash256,
  payment_preimage: hash256.nullish(),
  status: paymentStatus,
  created_at: hexUint,
  last_updated_at: hexUint,
  failed_error: z.string().nullish(),
  fee: hexUint,
  custom_records: customRecords.nullish(),
  // Only present in debug builds of fnn (`#[cfg(debug_assertions)]`).
  routers: z.array(z.unknown()).optional(),
});
export type PaymentResult = z.infer<typeof paymentResult>;

// ---- JSON-RPC envelope ----------------------------------------------------

export const rpcEnvelope = z.union([
  // Error branch first: a success branch with result: unknown would also match an error body.
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.number(), z.string(), z.null()]),
    error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }),
  }),
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.number(), z.string()]),
    result: z.unknown(),
  }),
]);
