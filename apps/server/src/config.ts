// Server configuration from environment variables, validated at startup.
import { z } from 'zod';

const localhostUrl = z
  .url()
  .refine((u) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname), 'fnn RPC must stay on localhost');

export const configSchema = z.object({
  KIOSK_FNN_RPC_URL: localhostUrl.default('http://127.0.0.1:8227'),
  CUSTOMER_FNN_RPC_URL: localhostUrl.default('http://127.0.0.1:8237'),
  CKB_RPC_URL: z.url().default('https://testnet.ckbapp.dev/'),
  SERVER_HOST: z.string().default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_WEB_ORIGIN: z.url().default('http://localhost:5173'),
  SESSION_MAX_SHANNONS: z.coerce.bigint().positive().default(50_000_000_000n),
});
export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) throw new Error(`invalid configuration:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
