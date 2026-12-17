// Records live fnn responses that need no channel (node_info, peers, channels, a hold invoice's
// create/get/cancel, an RPC error) as fixtures for apps/server/src/fiber/rpc.test.ts.
// Channel and payment fixtures are recorded by open-channel.ts and spike-custom-records.ts.
import { createHash, randomBytes } from 'node:crypto';
import { createFiberRpc, FiberRpcError } from '../apps/server/src/fiber/rpc.ts';
import { NODES, loadEnv, rpcUrl } from './node-setup/lib.ts';
import { createRecorder } from './lib/recorder.ts';

loadEnv();
const kiosk = NODES[0]!;
const rec = createRecorder();
const rpc = createFiberRpc({ url: rpcUrl(kiosk), fetch: rec.fetch });

await rpc.nodeInfo();
rec.save('node_info', 'node_info');
await rpc.listPeers();
rec.save('list_peers', 'list_peers');
await rpc.listChannels();
rec.save('list_channels', 'list_channels');

const preimage = randomBytes(32);
const paymentHash = `0x${createHash('sha256').update(preimage).digest('hex')}`;
await rpc.newInvoice({
  amount: 100_000_000n,
  currency: 'Fibt',
  description: 'kioskpulse fixture hold invoice',
  paymentHash,
  expiry: 3600n,
  hashAlgorithm: 'sha256',
});
rec.save('new_invoice', 'new_invoice.hold');
await rpc.getInvoice(paymentHash);
rec.save('get_invoice', 'get_invoice.open');
await rpc.cancelInvoice(paymentHash);
rec.save('cancel_invoice', 'cancel_invoice');

try {
  await rpc.getInvoice(`0x${'00'.repeat(32)}`);
} catch (err) {
  if (!(err instanceof FiberRpcError)) throw err;
  rec.save('get_invoice', 'error.invoice_not_found');
}
console.log(`recorded ${rec.calls.length} calls`);
