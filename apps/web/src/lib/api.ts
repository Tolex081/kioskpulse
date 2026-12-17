// Typed client for the KioskPulse server. Responses are validated with zod at the boundary.
import { z } from 'zod';

const health = z.object({
  status: z.literal('ok'),
  service: z.string(),
  uptimeSeconds: z.number(),
  time: z.string(),
});
export type Health = z.infer<typeof health>;

const nodeStatus = z.discriminatedUnion('reachable', [
  z.object({
    role: z.enum(['kiosk', 'customer']),
    reachable: z.literal(true),
    version: z.string(),
    pubkey: z.string(),
    nodeName: z.string().nullable(),
    peers: z.number(),
    channels: z.number(),
    pendingChannels: z.number(),
  }),
  z.object({ role: z.enum(['kiosk', 'customer']), reachable: z.literal(false), error: z.string() }),
]);
const nodes = z.object({ network: z.string(), nodes: z.array(nodeStatus) });
export type NodeStatus = z.infer<typeof nodeStatus>;
export type NodesResponse = z.infer<typeof nodes>;

async function getJson<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, signal ? { signal } : {});
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`${path}: unexpected response`);
  return parsed.data;
}

export const api = {
  health: (signal?: AbortSignal) => getJson('/api/health', health, signal),
  nodes: (signal?: AbortSignal) => getJson('/api/nodes', nodes, signal),
};
