// Server configuration from environment variables, validated at startup.
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { MIN_SECRET_LENGTH } from './security/hmac.ts';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

const localhostUrl = z
  .url()
  .refine((u) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname), 'fnn RPC must stay on localhost');

export const configSchema = z.object({
  KIOSK_FNN_RPC_URL: localhostUrl.default('http://127.0.0.1:8227'),
  CUSTOMER_FNN_RPC_URL: localhostUrl.default('http://127.0.0.1:8237'),
  CKB_RPC_URL: z.url().default('https://testnet.ckbapp.dev/'),
  SERVER_HOST: z.string().default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Behind a reverse proxy on the same host (Caddy in infra/), set to "loopback" so rate limits see the client's IP. */
  TRUST_PROXY: z.enum(['', 'loopback']).default(''),
  PUBLIC_WEB_ORIGIN: z.url().default('http://localhost:5173'),
  /** Relative paths resolve from the repo root. */
  DATABASE_PATH: z
    .string()
    .min(1)
    .default('./data/kioskpulse.sqlite')
    .transform((p) => (p === ':memory:' || isAbsolute(p) ? p : resolve(REPO_ROOT, p))),
  DAEMON_HMAC_SECRET: z.string().min(MIN_SECRET_LENGTH, `DAEMON_HMAC_SECRET must be at least ${MIN_SECRET_LENGTH} characters`),
  SESSION_MAX_SHANNONS: z.coerce.bigint().positive().default(50_000_000_000n),
  /** Interval length for the seeded demo kiosk. */
  INTERVAL_SECONDS: z.coerce.number().int().min(1).max(3600).default(5),
  /** Hold invoices per minute, per session and per client IP. */
  INVOICE_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(30),
  /** How long the customer has to get an interval payment held before the session stops. */
  PAYMENT_GRACE_SECONDS: z.coerce.number().int().min(1).max(300).default(15),
  FIBER_CURRENCY: z.enum(['Fibb', 'Fibt', 'Fibd']).default('Fibt'),
  /** A session stops by itself after this many seconds (reason time_limit), so a forgotten demo cannot drain the channel. */
  SESSION_MAX_SECONDS: z.coerce.number().int().min(10).max(86_400).default(600),
});
export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) throw new Error(`invalid configuration:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
