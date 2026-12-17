// Phase 1 live spike: one hold invoice paid with a custom record, then settled.
// Answers: where are `custom_records` visible in fnn v0.10.1, on the payer (send_payment /
// get_payment) or on the receiver (get_invoice)? Prints a findings report and records fixtures.
//
//   kiosk:    new_invoice(payment_hash = sha256(preimage), hash_algorithm sha256)   (hold invoice)
//   customer: send_payment(invoice, custom_records { 0x4b50: record })
//   kiosk:    get_invoice → Received (TLC held) → settle_invoice(preimage) → Paid
//   customer: get_payment → Success, payment_preimage, custom_records?
//
// preimage = sha256(record || nonce), so sha256(preimage) == payment_hash binds the record to the payment.
import { createHash, randomBytes } from 'node:crypto';
import { createFiberRpc, decodeCustomRecords } from '../apps/server/src/fiber/rpc.ts';
import type { InvoiceStatus } from '../apps/server/src/fiber/schemas.ts';
import { NODES, loadEnv, rpcUrl, sleep } from './node-setup/lib.ts';
import { createRecorder, type RecordedCall } from './lib/recorder.ts';

const RECORD_TYPE = 0x4b50; // "KP"
const AMOUNT = 1_000_000n; // 0.01 CKB
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString('hex')}`;

loadEnv();
const [kioskNode, customerNode] = NODES as [(typeof NODES)[0], (typeof NODES)[1]];
const rec = createRecorder();
const kiosk = createFiberRpc({ url: rpcUrl(kioskNode), fetch: rec.fetch });
const customer = createFiberRpc({ url: rpcUrl(customerNode), fetch: rec.fetch });

/**
 * Does a recorded raw response carry custom records? `key`: the result object has a
 * `custom_records` field (checked on the result's own keys, not free text such as an
 * invoice description); `value`: the record bytes appear anywhere in the response.
 */
function rawMentionsRecord(call: RecordedCall | undefined, recordHex: string): { key: boolean; value: boolean } {
  const result = (call?.response as { result?: unknown } | undefined)?.result;
  const key = typeof result === 'object' && result !== null && 'custom_records' in result;
  return { key, value: JSON.stringify(call?.response ?? null).includes(recordHex.slice(2)) };
}
const lastCall = (method: string, url: string) => rec.calls.findLast((c) => c.method === method && c.url === url);

async function waitForInvoice(paymentHash: string, wanted: InvoiceStatus, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const inv = await kiosk.getInvoice(paymentHash);
    if (inv.status === wanted) return inv;
    if (Date.now() > deadline) throw new Error(`invoice still ${inv.status}, wanted ${wanted}`);
    await sleep(500);
  }
}

async function waitForPayment(paymentHash: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const p = await customer.getPayment(paymentHash);
    if (p.status === 'Success' || p.status === 'Failed') return p;
    if (Date.now() > deadline) throw new Error(`payment still ${p.status}`);
    await sleep(500);
  }
}

const kioskInfo = await kiosk.nodeInfo();
const { channels } = await customer.listChannels({ pubkey: kioskInfo.pubkey });
const channel = channels.find((c) => c.state.state_name === 'ChannelReady');
if (!channel) throw new Error('no ChannelReady channel customer→kiosk; run `npm run channel:open` first');

// 1. Meter record, nonce, preimage, hash.
const record = Buffer.from(
  JSON.stringify({ v: 1, session: 'phase1-spike', seq: 0, wh: '0.010', ts: new Date().toISOString() }),
  'utf8',
);
const nonce = randomBytes(16);
const preimage = sha256(Buffer.concat([record, nonce]));
const paymentHash = hex(sha256(preimage));
const recordHex = hex(record);
console.log(`record   ${record.toString('utf8')}`);
console.log(`hash     ${paymentHash}`);

// 2. Hold invoice on the kiosk.
const created = await kiosk.newInvoice({
  amount: AMOUNT,
  currency: 'Fibt',
  description: 'kioskpulse phase1 spike',
  paymentHash,
  expiry: 600n,
  hashAlgorithm: 'sha256',
});
console.log(`invoice  ${created.invoice_address.slice(0, 32)}…`);

// 3. Customer pays with the record attached.
const sent = await customer.sendPayment({
  invoice: created.invoice_address,
  customRecords: new Map([[RECORD_TYPE, record]]),
  timeout: 60n,
});
rec.save('send_payment', 'send_payment.custom_records');
console.log(`sent     status ${sent.status}`);

// 4. Kiosk sees the held TLC.
const received = await waitForInvoice(paymentHash, 'Received');
rec.save('get_invoice', 'get_invoice.received');
const receivedRaw = rawMentionsRecord(lastCall('get_invoice', rpcUrl(kioskNode)), recordHex);
const inflight = await customer.getPayment(paymentHash);
const inflightRaw = rawMentionsRecord(lastCall('get_payment', rpcUrl(customerNode)), recordHex);
const kioskChannels = await kiosk.listChannels({ pubkey: (await customer.nodeInfo()).pubkey });
const pendingTlcRaw = rawMentionsRecord(lastCall('list_channels', rpcUrl(kioskNode)), recordHex);
console.log(`kiosk    invoice ${received.status}; payer status ${inflight.status}`);

// 5. Settle with the preimage, then confirm on both sides.
await kiosk.settleInvoice(paymentHash, hex(preimage));
rec.save('settle_invoice', 'settle_invoice');
const payment = await waitForPayment(paymentHash);
rec.save('get_payment', 'get_payment.success');
const paymentRaw = rawMentionsRecord(lastCall('get_payment', rpcUrl(customerNode)), recordHex);
const paid = await waitForInvoice(paymentHash, 'Paid');
rec.save('get_invoice', 'get_invoice.paid');
const paidRaw = rawMentionsRecord(lastCall('get_invoice', rpcUrl(kioskNode)), recordHex);

const payerRecord = payment.custom_records ? decodeCustomRecords(payment.custom_records).get(RECORD_TYPE) : undefined;
const sentRecord = sent.custom_records ? decodeCustomRecords(sent.custom_records).get(RECORD_TYPE) : undefined;
const findings = {
  fnn: kioskInfo.version,
  channel_id: channel.channel_id,
  payment_hash: paymentHash,
  final_payment_status: payment.status,
  final_invoice_status: paid.status,
  payment_fee_shannons: payment.fee.toString(),
  preimage_returned_to_payer_matches: payment.payment_preimage === hex(preimage),
  preimage_commitment_verifies: hex(sha256(Buffer.from((payment.payment_preimage ?? '0x').slice(2), 'hex'))) === paymentHash,
  payer_send_payment_has_record: sentRecord ? Buffer.from(sentRecord).equals(record) : false,
  payer_get_payment_inflight_has_record: inflightRaw.value,
  payer_get_payment_success_has_record: payerRecord ? Buffer.from(payerRecord).equals(record) : false,
  receiver_get_invoice_received_mentions_records: receivedRaw,
  receiver_get_invoice_paid_mentions_records: paidRaw,
  receiver_list_channels_pending_tlcs_mentions_records: pendingTlcRaw,
  receiver_pending_tlcs_while_held: kioskChannels.channels.flatMap((c) => c.pending_tlcs).length,
  payer_get_payment_raw_has_custom_records_key: paymentRaw.key,
};
console.log('\nFINDINGS');
console.log(JSON.stringify(findings, null, 2));
if (payment.status !== 'Success' || paid.status !== 'Paid') process.exitCode = 1;
