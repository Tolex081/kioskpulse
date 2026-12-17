// Verifies a KioskPulse receipt independently of the server's own code.
//
//   npm run receipt:verify -- <session-id | receipt.json | http(s)://…/receipt> [--payer]
//
// With --payer it also asks the customer fnn (the payer) for each payment: status Success, the
// preimage it received on settlement, and the custom record it sent must all match the receipt.
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createFiberRpc, decodeCustomRecords } from '../apps/server/src/fiber/rpc.ts';
import { loadEnv } from './node-setup/lib.ts';
import { checkReceipt, receiptSchema } from './lib/receipt-verify.ts';

loadEnv();
const { values, positionals } = parseArgs({ allowPositionals: true, options: { payer: { type: 'boolean', default: false } } });
const target = positionals[0];
if (!target) {
  console.error('usage: npm run receipt:verify -- <session-id | receipt.json | url> [--payer]');
  process.exit(2);
}

async function loadReceipt(arg: string): Promise<unknown> {
  if (existsSync(arg)) return JSON.parse(readFileSync(arg, 'utf8'));
  const server = process.env.DAEMON_SERVER_URL ?? `http://127.0.0.1:${process.env.SERVER_PORT ?? 3000}`;
  const url = /^https?:\/\//.test(arg) ? arg : `${server}/api/sessions/${arg}/receipt`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return res.json();
}

const receipt = receiptSchema.parse(await loadReceipt(target));
const result = checkReceipt(receipt);
console.log(`session ${receipt.session.id} (${receipt.session.status}), kiosk ${receipt.kiosk.id}`);
for (const l of result.lines) console.log(`  seq ${l.seq}: ${l.problems.length === 0 ? 'ok' : l.problems.join('; ')}`);
console.log(`  totals: ${result.lines.length} intervals, ${result.energyMwh} mWh, ${result.sumShannons} shannons: ${result.totalsOk ? 'ok' : 'MISMATCH'}`);

let payerOk = true;
if (values.payer) {
  const payer = createFiberRpc({ url: process.env.CUSTOMER_FNN_RPC_URL ?? 'http://127.0.0.1:8237' });
  for (const line of receipt.lines) {
    const p = await payer.getPayment(line.paymentHash);
    const sent = p.custom_records ? decodeCustomRecords(p.custom_records).get(0x4b50) : undefined;
    const recordOk = sent !== undefined && Buffer.from(sent).toString('hex') === line.recordHex.slice(2).toLowerCase();
    const preimageOk = p.payment_preimage?.toLowerCase() === line.preimageHex.toLowerCase();
    const ok = p.status === 'Success' && recordOk && preimageOk;
    payerOk &&= ok;
    console.log(`  payer seq ${line.seq}: status ${p.status}, preimage ${preimageOk ? 'matches' : 'DIFFERS'}, record ${recordOk ? 'matches' : 'DIFFERS'}, fee ${p.fee}`);
  }
}

const ok = result.ok && payerOk;
console.log(ok ? 'RECEIPT VERIFIES' : 'RECEIPT DOES NOT VERIFY');
process.exitCode = ok ? 0 : 1;
