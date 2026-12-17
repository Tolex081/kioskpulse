// Shared paths and settings for the fnn node scripts.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
export const FNN_VERSION = 'v0.10.1';

export type NodeName = 'kiosk' | 'customer';
export interface NodeSpec {
  name: NodeName;
  rpcPort: number;
  p2pPort: number;
  /** Env var holding this node's RPC URL. */
  rpcEnv: 'KIOSK_FNN_RPC_URL' | 'CUSTOMER_FNN_RPC_URL';
}

export const NODES: readonly NodeSpec[] = [
  { name: 'kiosk', rpcPort: 8227, p2pPort: 8228, rpcEnv: 'KIOSK_FNN_RPC_URL' },
  { name: 'customer', rpcPort: 8237, p2pPort: 8238, rpcEnv: 'CUSTOMER_FNN_RPC_URL' },
];

export const nodeDir = (name: NodeName) => join(REPO_ROOT, 'node-data', name);
export const configPath = (name: NodeName) => join(REPO_ROOT, 'infra', 'fnn', name, 'config.yml');
export const keyPath = (name: NodeName) => join(nodeDir(name), 'ckb', 'key');
export const pidPath = (name: NodeName) => join(nodeDir(name), 'fnn.pid');
export const logPath = (name: NodeName) => join(nodeDir(name), 'fnn.log');
export const ENV_PATH = join(REPO_ROOT, '.env');

export function fnnBinary(): string {
  const exe = process.platform === 'win32' ? 'fnn.exe' : 'fnn';
  return join(REPO_ROOT, 'node-data', 'bin', `fnn-${FNN_VERSION}`, exe);
}

/** Loads .env into process.env (Node built-in); real env vars win. */
export function loadEnv(): void {
  if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run \`npm run nodes:init\` or set it in .env.`);
  return value;
}

export function rpcUrl(node: NodeSpec): string {
  return process.env[node.rpcEnv] ?? `http://127.0.0.1:${node.rpcPort}`;
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
