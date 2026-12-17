// In-memory stand-in for the kiosk + customer fnn pair, for unit tests only.
// Mimics the v0.10.1 behaviour seen live: hold invoice Open → Received (payment held) → Paid after
// settle_invoice; the payer's get_payment goes Created → Success with the preimage and its custom_records.
import { createHash } from 'node:crypto';
import type { FiberRpc, SendPaymentParams } from '../fiber/rpc.ts';
import { encodeCustomRecords } from '../fiber/rpc.ts';
import type { InvoiceStatus, PaymentStatus } from '../fiber/schemas.ts';

export const KIOSK_PUBKEY = `02${'aa'.repeat(32)}`;
export const CUSTOMER_PUBKEY = `03${'cc'.repeat(32)}`;
export const CHANNEL_ID = `0x${'5c'.repeat(32)}`;

/** How the fake customer node treats the next payments. */
export type PayBehaviour = 'ok' | 'fail' | 'never_arrives' | 'throws';

interface FakeInvoice {
  amount: bigint;
  status: InvoiceStatus;
  hashAlgorithm: string | undefined;
}
interface FakePayment {
  status: PaymentStatus;
  preimage: string | null;
  customRecords: Record<string, string>;
  failedError: string | null;
}

const sha256Hex = (hex: string) => `0x${createHash('sha256').update(Buffer.from(hex.slice(2), 'hex')).digest('hex')}`;

export function createFakeFiber(opts: { localBalance?: bigint } = {}) {
  const invoices = new Map<string, FakeInvoice>();
  const payments = new Map<string, FakePayment>();
  const calls: string[] = [];
  const state = { localBalance: opts.localBalance ?? 40_000_000_000n, behaviour: 'ok' as PayBehaviour, reachable: true, channelReady: true };

  const guard = (method: string) => {
    calls.push(method);
    if (!state.reachable) throw new Error('fiber rpc: request failed: connect ECONNREFUSED');
  };
  const invoiceResult = (hash: string, inv: FakeInvoice) => ({
    invoice_address: `fibt-fake-${hash.slice(2, 14)}`,
    invoice: { currency: 'Fibt' as const, amount: inv.amount, signature: null, data: { timestamp: 0n, payment_hash: hash, attrs: [] } },
    status: inv.status,
  });
  const paymentResult = (hash: string, p: FakePayment) => ({
    payment_hash: hash,
    payment_preimage: p.preimage,
    status: p.status,
    created_at: 0n,
    last_updated_at: 0n,
    failed_error: p.failedError,
    fee: 0n,
    custom_records: p.customRecords,
  });
  const nodeInfo = (pubkey: string) => async () => {
    guard('node_info');
    return { pubkey, version: '0.10.1' };
  };

  const kioskRpc = {
    nodeInfo: nodeInfo(KIOSK_PUBKEY),
    async newInvoice(p: { amount: bigint; paymentHash?: string; hashAlgorithm?: string }) {
      guard('new_invoice');
      const inv: FakeInvoice = { amount: p.amount, status: 'Open', hashAlgorithm: p.hashAlgorithm };
      invoices.set(p.paymentHash!, inv);
      return invoiceResult(p.paymentHash!, inv);
    },
    async getInvoice(hash: string) {
      guard('get_invoice');
      const inv = invoices.get(hash);
      if (!inv) throw new Error('fiber rpc get_invoice: invoice not found');
      return invoiceResult(hash, inv);
    },
    async settleInvoice(hash: string, preimage: string) {
      guard('settle_invoice');
      const inv = invoices.get(hash)!;
      if (inv.status !== 'Received') throw new Error(`cannot settle invoice in ${inv.status}`);
      if (sha256Hex(preimage) !== hash) throw new Error('preimage does not match payment hash');
      inv.status = 'Paid';
      state.localBalance -= inv.amount;
      const p = payments.get(hash)!;
      p.status = 'Success';
      p.preimage = preimage;
      return {};
    },
    async cancelInvoice(hash: string) {
      guard('cancel_invoice');
      const inv = invoices.get(hash)!;
      inv.status = 'Cancelled';
      const p = payments.get(hash);
      if (p && p.status !== 'Success') {
        p.status = 'Failed';
        p.failedError = 'invoice cancelled';
      }
      return invoiceResult(hash, inv);
    },
  };

  const customerRpc = {
    nodeInfo: nodeInfo(CUSTOMER_PUBKEY),
    async listChannels() {
      guard('list_channels');
      return {
        channels: [
          {
            channel_id: CHANNEL_ID,
            pubkey: KIOSK_PUBKEY,
            enabled: true,
            state: { state_name: state.channelReady ? 'ChannelReady' : 'ShuttingDown' },
            local_balance: state.localBalance,
            offered_tlc_balance: 0n,
            remote_balance: 0n,
            received_tlc_balance: 0n,
            pending_tlcs: [],
          },
        ],
      };
    },
    async sendPayment(p: SendPaymentParams) {
      guard('send_payment');
      if (state.behaviour === 'throws') throw new Error('fiber rpc send_payment: no path found');
      const hash = [...invoices.keys()].find((h) => p.invoice === `fibt-fake-${h.slice(2, 14)}`)!;
      const pay: FakePayment = {
        status: 'Created',
        preimage: null,
        customRecords: p.customRecords ? encodeCustomRecords(p.customRecords) : {},
        failedError: null,
      };
      payments.set(hash, pay);
      if (state.behaviour === 'ok') invoices.get(hash)!.status = 'Received';
      if (state.behaviour === 'fail') {
        pay.status = 'Failed';
        pay.failedError = 'Failed to build route';
      }
      return paymentResult(hash, pay);
    },
    async getPayment(hash: string) {
      guard('get_payment');
      const p = payments.get(hash);
      if (!p) throw new Error('fiber rpc get_payment: payment session not found');
      return paymentResult(hash, p);
    },
  };

  return {
    kioskRpc: kioskRpc as unknown as FiberRpc,
    customerRpc: customerRpc as unknown as FiberRpc,
    state,
    invoices,
    payments,
    calls,
  };
}

export type FakeFiber = ReturnType<typeof createFakeFiber>;
