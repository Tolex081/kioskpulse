// Runs one real session through the running API (`npm run dev:server`) against the testnet nodes:
// start → N paid and settled intervals → stop → receipt, then prints the customer's channel balance.
// Run `npm run dev:daemon` alongside to see the SIMULATED relay switch ON and OFF.
//
//   npm run session:try -- [--intervals 3] [--kiosk demo-solar-booth-1]
import { parseArgs } from 'node:util';
import { createFiberRpc } from '../apps/server/src/fiber/rpc.ts';
import { loadEnv, sleep } from './node-setup/lib.ts';
import { checkReceipt, receiptSchema } from './lib/receipt-verify.ts';

loadEnv();
const { values } = parseArgs({
  options: { intervals: { type: 'string', default: '3' }, kiosk: { type: 'string', default: 'demo-solar-booth-1' } },
});
const wanted = Number(values.intervals);
if (!Number.isInteger(wanted) || wanted < 1 || wanted > 100) throw new Error('--intervals must be 1..100');
const server = `http://127.0.0.1:${process.env.SERVER_PORT ?? 3000}`;
const customer = createFiberRpc({ url: process.env.CUSTOMER_FNN_RPC_URL ?? 'http://127.0.0.1:8237' });
const CKB = 100_000_000n;
const ckb = (s: bigint) => `${s / CKB}.${(s % CKB).toString().padStart(8, '0')} CKB`;

async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${server}${path}`, {
    method,
    headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${json.error ?? ''} ${json.message ?? ''}`);
  return json;
}

async function spendable(): Promise<bigint> {
  const { channels } = await customer.listChannels();
  return channels.filter((c) => c.state.state_name === 'ChannelReady').reduce((s, c) => s + c.local_balance, 0n);
}

interface SessionView {
  id: string;
  status: string;
  stopReason: string | null;
  intervals: { seq: number; status: string }[];
}

const before = await spendable();
const started = await api<SessionView & { stopToken: string }>('POST', '/api/sessions', { kioskId: values.kiosk });
console.log(`started session ${started.id}`);
let view: SessionView = started;
const deadline = Date.now() + 30_000 + wanted * 10_000;
while (view.intervals.filter((i) => i.status === 'settled').length < wanted) {
  if (Date.now() > deadline) throw new Error('timed out waiting for settled intervals');
  await sleep(500);
  view = await api<SessionView>('GET', `/api/sessions/${started.id}`);
  if (view.status === 'stopped' || view.status === 'failed') throw new Error(`session ended early: ${view.stopReason}`);
}
view = await api<SessionView>('POST', `/api/sessions/${started.id}/stop`, undefined, { 'x-stop-token': started.stopToken });
console.log(`stopped: ${view.status} (${view.stopReason}); intervals ${view.intervals.map((i) => `${i.seq}:${i.status}`).join(' ')}`);

const receipt = receiptSchema.parse(await api('GET', `/api/sessions/${started.id}/receipt`));
const check = checkReceipt(receipt);
console.log(`receipt: ${receipt.totals.intervals} intervals, ${receipt.totals.energyMwh} mWh, ${receipt.totals.amountShannons} shannons → ${check.ok ? 'VERIFIES' : 'DOES NOT VERIFY'}`);
const after = await spendable();
console.log(`customer channel spendable: ${ckb(before)} → ${ckb(after)} (spent ${ckb(before - after)})`);
console.log(`check by hand: npm run receipt:verify -- ${started.id} --payer`);
process.exitCode = check.ok ? 0 : 1;
