// Read-only view of both Fiber nodes for the health/status screen.
import type { FiberRpc } from './fiber/rpc.ts';

export type NodeRole = 'kiosk' | 'customer';

export type NodeStatus =
  | {
      role: NodeRole;
      reachable: true;
      version: string;
      pubkey: string;
      nodeName: string | null;
      peers: number;
      channels: number;
      pendingChannels: number;
    }
  | { role: NodeRole; reachable: false; error: string };

export async function getNodeStatus(role: NodeRole, rpc: FiberRpc): Promise<NodeStatus> {
  try {
    const info = await rpc.nodeInfo();
    return {
      role,
      reachable: true,
      version: info.version,
      pubkey: info.pubkey,
      nodeName: info.node_name ?? null,
      peers: Number(info.peers_count),
      channels: Number(info.channel_count),
      pendingChannels: Number(info.pending_channel_count),
    };
  } catch (err) {
    return { role, reachable: false, error: (err as Error).message };
  }
}
