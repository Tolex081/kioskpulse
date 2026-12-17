// Starts the kiosk and customer fnn nodes in the background and waits until both answer node_info.
// Logs: node-data/<node>/fnn.log   PIDs: node-data/<node>/fnn.pid
// Optional arg: a node name to start only that one (`npm run nodes:start -- kiosk`).
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { createFiberRpc } from '../../apps/server/src/fiber/rpc.ts';
import {
  NODES,
  REPO_ROOT,
  configPath,
  fnnBinary,
  isProcessAlive,
  keyPath,
  loadEnv,
  logPath,
  nodeDir,
  pidPath,
  requireEnv,
  rpcUrl,
  sleep,
  type NodeSpec,
} from './lib.ts';

const STARTUP_TIMEOUT_MS = 90_000;

function runningPid(node: NodeSpec): number | undefined {
  if (!existsSync(pidPath(node.name))) return undefined;
  const pid = Number(readFileSync(pidPath(node.name), 'utf8').trim());
  return Number.isInteger(pid) && isProcessAlive(pid) ? pid : undefined;
}

function startNode(node: NodeSpec, password: string): number {
  if (!existsSync(keyPath(node.name))) throw new Error(`${node.name}: no key; run \`npm run nodes:init\` first`);
  const log = openSync(logPath(node.name), 'a');
  const child = spawn(fnnBinary(), ['-c', configPath(node.name), '-d', nodeDir(node.name)], {
    cwd: nodeDir(node.name),
    env: { ...process.env, FIBER_SECRET_KEY_PASSWORD: password, RUST_LOG: process.env.RUST_LOG ?? 'info' },
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  if (child.pid === undefined) throw new Error(`${node.name}: failed to spawn ${fnnBinary()}`);
  child.unref();
  writeFileSync(pidPath(node.name), String(child.pid));
  return child.pid;
}

async function waitForNodeInfo(node: NodeSpec, pid: number) {
  const rpc = createFiberRpc({ url: rpcUrl(node), timeoutMs: 3_000 });
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastError = '';
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      throw new Error(`${node.name}: fnn exited during startup; see ${relative(REPO_ROOT, logPath(node.name))}`);
    }
    try {
      return await rpc.nodeInfo();
    } catch (err) {
      lastError = (err as Error).message;
      await sleep(1_000);
    }
  }
  throw new Error(`${node.name}: no node_info after ${STARTUP_TIMEOUT_MS / 1000}s (${lastError})`);
}

loadEnv();
const password = requireEnv('FIBER_SECRET_KEY_PASSWORD');
if (!existsSync(fnnBinary())) throw new Error(`fnn not found at ${fnnBinary()}; run \`npm run nodes:download\``);

const only = process.argv[2];
const selected = NODES.filter((n) => !only || n.name === only);
if (selected.length === 0) throw new Error(`unknown node "${only}"; use kiosk or customer`);

for (const node of selected) {
  const existing = runningPid(node);
  const pid = existing ?? startNode(node, password);
  console.log(`${node.name}: ${existing ? 'already running' : 'started'} (pid ${pid}), RPC ${rpcUrl(node)}`);
  const info = await waitForNodeInfo(node, pid);
  console.log(`${node.name}: node_info ok: fnn ${info.version}, pubkey ${info.pubkey}, peers ${info.peers_count}`);
}
console.log('\nnext: npm run nodes:status');
