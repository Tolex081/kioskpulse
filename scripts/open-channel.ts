// Connects the customer node to the kiosk node, opens a channel funded with SESSION_MAX_SHANNONS
// by the customer, and polls until both sides report ChannelReady. Safe to re-run: an existing
// ready channel is reused, and a pending one is waited on.
import { scriptToAddress } from '../apps/server/src/ckb/address.ts';
import { formatCkb, getLockCapacity } from '../apps/server/src/ckb/indexer.ts';
import { localPeerAddress } from '../apps/server/src/fiber/peerId.ts';
import { createFiberRpc, type FiberRpc } from '../apps/server/src/fiber/rpc.ts';
import type { Channel } from '../apps/server/src/fiber/schemas.ts';
import { NODES, loadEnv, rpcUrl, sleep } from './node-setup/lib.ts';
import { createRecorder } from './lib/recorder.ts';

const POLL_MS = 5_000;
const READY_TIMEOUT_MS = 30 * 60_000;
/** On-chain headroom the customer needs above the channel amount (cell reserve + tx fee), rough. */
const FEE_HEADROOM = 1_00000000n;

loadEnv();
const capRaw = process.env.SESSION_MAX_SHANNONS ?? '50000000000';
if (!/^\d+$/.test(capRaw) || BigInt(capRaw) <= 0n) throw new Error(`SESSION_MAX_SHANNONS must be a positive integer, got "${capRaw}"`);
const cap = BigInt(capRaw);
const [kioskNode, customerNode] = NODES as [(typeof NODES)[0], (typeof NODES)[1]];
const ckbRpc = process.env.CKB_RPC_URL ?? 'https://testnet.ckbapp.dev/';

const rec = createRecorder();
const kiosk = createFiberRpc({ url: rpcUrl(kioskNode), fetch: rec.fetch });
const customer = createFiberRpc({ url: rpcUrl(customerNode), fetch: rec.fetch });

async function channelsWith(rpc: FiberRpc, peer: string): Promise<Channel[]> {
  const { channels } = await rpc.listChannels({ pubkey: peer });
  return channels;
}

async function ensureConnected(kioskPubkey: string): Promise<void> {
  const isPeer = async () => (await customer.listPeers()).peers.some((p) => p.pubkey === kioskPubkey);
  if (await isPeer()) return;
  const address = localPeerAddress(kioskPubkey, kioskNode.p2pPort);
  console.log(`connecting customer -> kiosk at ${address}`);
  await customer.connectPeer({ address, save: true });
  rec.save('connect_peer', 'connect_peer');
  for (let i = 0; i < 30; i++) {
    if (await isPeer()) return;
    await sleep(1_000);
  }
  throw new Error('customer did not see the kiosk as a peer within 30s');
}

async function waitUntilReady(kioskPubkey: string, customerPubkey: string): Promise<Channel> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let lastState = '';
  while (Date.now() < deadline) {
    const [mine] = await channelsWith(customer, kioskPubkey);
    const state = mine?.state.state_name ?? '(not listed yet)';
    if (state !== lastState) {
      console.log(`${new Date().toISOString()} channel state: ${state}`);
      lastState = state;
    }
    if (mine?.failure_detail) throw new Error(`channel opening failed: ${mine.failure_detail}`);
    if (mine?.state.state_name === 'Closed') throw new Error('channel closed while waiting');
    if (mine?.state.state_name === 'ChannelReady') {
      const theirs = (await channelsWith(kiosk, customerPubkey)).find((c) => c.channel_id === mine.channel_id);
      if (theirs?.state.state_name === 'ChannelReady') return mine;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`channel not ready after ${READY_TIMEOUT_MS / 60_000} min`);
}

const [kioskInfo, customerInfo] = await Promise.all([kiosk.nodeInfo(), customer.nodeInfo()]);
console.log(`kiosk    ${kioskInfo.pubkey}`);
console.log(`customer ${customerInfo.pubkey}`);
console.log(`channel cap (SESSION_MAX_SHANNONS) ${formatCkb(cap)}`);

const existing = (await channelsWith(customer, kioskInfo.pubkey)).find((c) => c.state.state_name !== 'Closed');
if (existing?.state.state_name === 'ChannelReady') {
  console.log(`channel already ready: ${existing.channel_id}`);
} else {
  if (!existing) {
    const balance = await getLockCapacity(ckbRpc, customerInfo.default_funding_lock_script);
    if (balance < cap + FEE_HEADROOM) {
      const address = scriptToAddress(customerInfo.default_funding_lock_script, 'testnet');
      console.error(`customer has ${formatCkb(balance)} on-chain; needs about ${formatCkb(cap + FEE_HEADROOM)}.`);
      console.error(`Claim testnet CKB for ${address} at https://faucet.nervos.org/ and re-run.`);
      process.exit(2);
    }
    await ensureConnected(kioskInfo.pubkey);
    const { temporary_channel_id } = await customer.openChannel({ pubkey: kioskInfo.pubkey, fundingAmount: cap });
    rec.save('open_channel', 'open_channel');
    console.log(`open_channel sent, temporary id ${temporary_channel_id}; waiting for funding tx to confirm…`);
  } else {
    console.log(`channel ${existing.channel_id} is ${existing.state.state_name}; waiting…`);
  }
  await waitUntilReady(kioskInfo.pubkey, customerInfo.pubkey);
}

await customer.listChannels({ pubkey: kioskInfo.pubkey });
rec.save('list_channels', 'list_channels.ready');
const [ready] = await channelsWith(customer, kioskInfo.pubkey);
console.log(`\nChannelReady ${ready?.channel_id}`);
console.log(`customer local ${formatCkb(ready?.local_balance ?? 0n)}  kiosk ${formatCkb(ready?.remote_balance ?? 0n)}`);
