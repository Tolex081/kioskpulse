// Prints each node's identity, peers, channels, CKB testnet funding address and on-chain balance.
import { scriptToAddress } from '../../apps/server/src/ckb/address.ts';
import { formatCkb, getLockCapacity } from '../../apps/server/src/ckb/indexer.ts';
import { createFiberRpc } from '../../apps/server/src/fiber/rpc.ts';
import { NODES, loadEnv, rpcUrl } from './lib.ts';

loadEnv();
const ckbRpc = process.env.CKB_RPC_URL ?? 'https://testnet.ckbapp.dev/';
let failures = 0;

for (const node of NODES) {
  const rpc = createFiberRpc({ url: rpcUrl(node), timeoutMs: 5_000 });
  try {
    const info = await rpc.nodeInfo();
    const address = scriptToAddress(info.default_funding_lock_script, 'testnet');
    let balance: string;
    try {
      balance = formatCkb(await getLockCapacity(ckbRpc, info.default_funding_lock_script));
    } catch (err) {
      balance = `unknown (${(err as Error).message})`;
    }
    const { channels } = await rpc.listChannels();
    console.log(`\n[${node.name}] ${rpcUrl(node)}`);
    console.log(`  fnn         ${info.version} (${info.commit_hash})`);
    console.log(`  pubkey      ${info.pubkey}`);
    console.log(`  addresses   ${info.addresses.join(', ') || '(none announced)'}`);
    console.log(`  peers       ${info.peers_count}   channels ${info.channel_count} (+${info.pending_channel_count} pending)`);
    console.log(`  CKB address ${address}`);
    console.log(`  on-chain    ${balance}`);
    for (const ch of channels) {
      console.log(
        `  channel     ${ch.channel_id} ${ch.state.state_name} local ${formatCkb(ch.local_balance)} remote ${formatCkb(ch.remote_balance)}`,
      );
    }
  } catch (err) {
    failures++;
    console.log(`\n[${node.name}] ${rpcUrl(node)}: NOT REACHABLE (${(err as Error).message})`);
  }
}
process.exitCode = failures ? 1 : 0;
