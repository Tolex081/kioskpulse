// Server entry point: `npm run dev:server` (Node runs this TypeScript file directly).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp, createServices } from './app.ts';
import { loadConfig, REPO_ROOT } from './config.ts';
import { createFiberRpc } from './fiber/rpc.ts';

const envFile = resolve(REPO_ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const kioskRpc = createFiberRpc({ url: config.KIOSK_FNN_RPC_URL, timeoutMs: 5_000 });
const customerRpc = createFiberRpc({ url: config.CUSTOMER_FNN_RPC_URL, timeoutMs: 5_000 });
const services = createServices(kioskRpc, customerRpc, config);
const app = buildApp({
  kioskRpc,
  customerRpc,
  services,
  logger: true,
  ...(config.TRUST_PROXY === 'loopback' ? { trustProxy: 'loopback' as const } : {}),
});

const recovered = await services.sessions.recover().catch((err: unknown) => {
  app.log.warn({ err }, 'could not recover sessions left by a previous run');
  return 0;
});
if (recovered > 0) app.log.info(`marked ${recovered} session(s) from a previous run as failed`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().finally(() => process.exit(0));
  });
}

await app.listen({ host: config.SERVER_HOST, port: config.SERVER_PORT });
