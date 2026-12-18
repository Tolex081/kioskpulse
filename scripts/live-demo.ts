// Brings the hosted demo back after a reboot or sleep, in one command:
//
//   npm run nodes:start      # the two fnn nodes (once per boot)
//   npm run live:start       # API + IoT daemon + Cloudflare quick tunnel, then redeploy Vercel
//   npm run live:stop        # stops what live:start started (not the nodes)
//
// API, daemon and tunnel run as detached processes, so they outlive the terminal that started them.
// Logs go to node-data/logs/, process ids to node-data/live-demo.json (both git-ignored). A quick
// tunnel gets a new URL each start, so the Vercel deployment is rebuilt with it every time.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const root = join(import.meta.dirname, '..');
const logs = join(root, 'node-data', 'logs');
const stateFile = join(root, 'node-data', 'live-demo.json');
const cloudflared = join(root, 'node-data', 'bin', 'cloudflared-2026.12.1', 'cloudflared.exe');
const API = 'http://127.0.0.1:3000';
const PUBLIC_URL = 'https://kioskpulse.vercel.app';

type State = { pids: Record<string, number>; tunnelUrl?: string; startedAt: string };

/** First https://<name>.trycloudflare.com in cloudflared's log, if any. */
export function findTunnelUrl(log: string): string | undefined {
  return /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(log)?.[0];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

async function waitFor<T>(what: string, probe: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe();
    if (v !== undefined) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1500);
  }
}

function startDetached(name: string, cmd: string, args: string[]): number {
  mkdirSync(logs, { recursive: true });
  const out = openSync(join(logs, `${name}.log`), 'a');
  const child = spawn(cmd, args, { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.unref();
  if (child.pid === undefined) throw new Error(`could not start ${name}`);
  console.log(`${name}: started (pid ${child.pid}), log node-data/logs/${name}.log`);
  return child.pid;
}

async function kioskStatus(): Promise<{ daemonConnected?: boolean; kioskNode?: { reachable?: boolean } } | undefined> {
  return (await getJson(`${API}/api/kiosks/demo-solar-booth-1/status`)) as never;
}

async function start(): Promise<void> {
  const pids: Record<string, number> = {};

  const nodes = await kioskStatus();
  if (nodes && nodes.kioskNode?.reachable === false) throw new Error('the kiosk fnn node is down: run `npm run nodes:start` first');

  if ((await getJson(`${API}/api/health`)) === undefined) {
    pids.server = startDetached('server', process.execPath, ['apps/server/src/index.ts']);
    await waitFor('the API on :3000', () => getJson(`${API}/api/health`), 30_000);
  } else {
    console.log('server: already running on :3000');
  }
  const status = await kioskStatus();
  if (status?.kioskNode?.reachable === false) throw new Error('the kiosk fnn node is down: run `npm run nodes:start` first');

  if (!status?.daemonConnected) {
    pids.daemon = startDetached('daemon', process.execPath, ['apps/daemon/src/index.ts']);
    await waitFor('the IoT daemon to connect', async () => ((await kioskStatus())?.daemonConnected ? true : undefined), 30_000);
  } else {
    console.log('daemon: already connected');
  }

  if (!existsSync(cloudflared)) throw new Error(`cloudflared not found at ${cloudflared} (see README, Hosting)`);
  const tunnelLog = join(logs, 'cloudflared.log');
  rmSync(tunnelLog, { force: true });
  mkdirSync(logs, { recursive: true });
  pids.tunnel = startDetached('tunnel', cloudflared, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--logfile', tunnelLog, '--url', API]);
  const tunnelUrl = await waitFor('the tunnel URL', async () => (existsSync(tunnelLog) ? findTunnelUrl(readFileSync(tunnelLog, 'utf8')) : undefined), 60_000);
  console.log(`tunnel: ${tunnelUrl}`);

  writeFileSync(stateFile, `${JSON.stringify({ pids, tunnelUrl, startedAt: new Date().toISOString() } satisfies State, null, 2)}\n`);

  const deployed = spawnSync(process.execPath, ['scripts/deploy-vercel.ts', '--api', tunnelUrl], { cwd: root, stdio: 'inherit' });
  if (deployed.status !== 0) throw new Error('Vercel deploy failed');

  // New quick-tunnel hostnames can take a little while to resolve at the edge.
  await waitFor('the public site to reach the API', () => getJson(`${PUBLIC_URL}/api/health`), 120_000);
  console.log(`\nLive: ${PUBLIC_URL} (kiosk ${PUBLIC_URL}/kiosk/demo-solar-booth-1)`);
}

function stop(): void {
  if (!existsSync(stateFile)) {
    console.log('nothing recorded in node-data/live-demo.json');
    return;
  }
  const state = JSON.parse(readFileSync(stateFile, 'utf8')) as State;
  for (const [name, pid] of Object.entries(state.pids)) {
    try {
      process.kill(pid);
      console.log(`${name}: stopped (pid ${pid})`);
    } catch {
      console.log(`${name}: not running (pid ${pid})`);
    }
  }
  rmSync(stateFile, { force: true });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { stop: { type: 'boolean', default: false } } });
  try {
    if (values.stop) stop();
    else await start();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
