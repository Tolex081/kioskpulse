// Server entry point: `npm run dev:server` (Node runs this TypeScript file directly).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createFiberRpc } from './fiber/rpc.ts';

const envFile = resolve(import.meta.dirname, '..', '..', '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const app = buildApp({
  kioskRpc: createFiberRpc({ url: config.KIOSK_FNN_RPC_URL, timeoutMs: 5_000 }),
  customerRpc: createFiberRpc({ url: config.CUSTOMER_FNN_RPC_URL, timeoutMs: 5_000 }),
  logger: true,
});

await app.listen({ host: config.SERVER_HOST, port: config.SERVER_PORT });
