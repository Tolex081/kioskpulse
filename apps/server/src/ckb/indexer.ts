// Reads a lock script's on-chain CKB capacity via the CKB node's built-in indexer RPC
// (`get_cells_capacity`), so setup scripts can tell when a faucet claim has landed.
import { z } from 'zod';
import type { CkbScript } from './address.ts';

const cellsCapacityResult = z
  .object({
    capacity: z.string().regex(/^0x[0-9a-fA-F]+$/).transform((v) => BigInt(v)),
    block_number: z.string(),
  })
  .nullable();

const envelope = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

/** Returns the live capacity (shannons) held by cells with this lock script. */
export async function getLockCapacity(ckbRpcUrl: string, lock: CkbScript, fetchImpl: typeof fetch = fetch): Promise<bigint> {
  const res = await fetchImpl(ckbRpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'get_cells_capacity',
      params: [{ script: lock, script_type: 'lock', script_search_mode: 'exact' }],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`CKB RPC HTTP ${res.status}`);
  const body = envelope.parse(await res.json());
  if (body.error) throw new Error(`CKB RPC get_cells_capacity: ${body.error.message}`);
  return cellsCapacityResult.parse(body.result)?.capacity ?? 0n;
}

export function formatCkb(shannons: bigint): string {
  const whole = shannons / 100_000_000n;
  const frac = (shannons % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac} CKB` : `${whole} CKB`;
}
