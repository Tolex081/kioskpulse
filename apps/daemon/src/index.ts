// IoT service daemon entry point: `npm run dev:daemon`.
// Drives the kiosk's relay from HMAC-signed server commands. The relay is SIMULATED (it logs ON/OFF);
// a physical USB/GPIO relay would implement the Relay interface in relay.ts.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { createDaemon } from './daemon.ts';
import { createSimulatedRelay } from './relay.ts';

const envFile = resolve(import.meta.dirname, '..', '..', '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = z
  .object({
    DAEMON_SERVER_URL: z.url().default('http://127.0.0.1:3000'),
    DAEMON_HMAC_SECRET: z.string().min(32, 'DAEMON_HMAC_SECRET must be at least 32 characters'),
    DAEMON_KIOSK_ID: z.string().min(1).default('demo-solar-booth-1'),
  })
  .parse(process.env);

const relay = createSimulatedRelay();
const daemon = createDaemon({
  serverUrl: config.DAEMON_SERVER_URL,
  secret: config.DAEMON_HMAC_SECRET,
  kioskId: config.DAEMON_KIOSK_ID,
  relay,
});

console.log(`KioskPulse IoT daemon: kiosk ${config.DAEMON_KIOSK_ID}, relay is SIMULATED (logs ON/OFF only), starts OFF`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    relay.set('off', 'daemon shutting down');
    daemon.stop();
    setTimeout(() => process.exit(0), 300);
  });
}
await daemon.run();
