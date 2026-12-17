// Kiosk status for the onboarding and kiosk screens: kiosk node, the demo custodial customer
// wallet, the channel between them, the session cap, the running session and the relay state.
// Everything comes from the live fnn nodes and the database; nothing here is made up.
import { sessionCap } from '../billing/interval.ts';
import type { Kiosk, Repo } from '../db/repo.ts';
import type { FiberRpc } from '../fiber/rpc.ts';
import type { Channel } from '../fiber/schemas.ts';
import type { DaemonHub } from '../iot/hub.ts';

export interface KioskStatusDeps {
  repo: Repo;
  kioskRpc: FiberRpc;
  customerRpc: FiberRpc;
  hub: DaemonHub;
  globalMaxShannons: bigint;
  maxSessionMs: number | null;
}

type NodePart = { reachable: true; pubkey: string; version: string; peers: number } | { reachable: false; error: string };

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function nodePart(rpc: FiberRpc): Promise<NodePart> {
  try {
    const info = await rpc.nodeInfo();
    return { reachable: true, pubkey: info.pubkey, version: info.version, peers: Number(info.peers_count) };
  } catch (err) {
    return { reachable: false, error: errorMessage(err) };
  }
}

/** Picks the customer's channel to the kiosk: a ready one with the most spendable balance, else any. */
export function pickChannel(channels: Channel[]): Channel | undefined {
  const ready = channels.filter((c) => c.state.state_name === 'ChannelReady' && c.enabled);
  const pool = ready.length > 0 ? ready : channels;
  return [...pool].sort((a, b) => (b.local_balance > a.local_balance ? 1 : b.local_balance < a.local_balance ? -1 : 0))[0];
}

function channelPart(c: Channel) {
  const spendable = c.local_balance > c.offered_tlc_balance ? c.local_balance - c.offered_tlc_balance : 0n;
  return {
    channelId: c.channel_id,
    state: c.state.state_name,
    ready: c.state.state_name === 'ChannelReady' && c.enabled,
    /** Customer side: what the demo custodial wallet can still pay. */
    spendableShannons: spendable,
    customerBalanceShannons: c.local_balance,
    kioskBalanceShannons: c.remote_balance,
  };
}

function relayPart(repo: Repo, kioskId: string) {
  const last = repo.latestEvent('relay.changed');
  const p = last?.payload as { kioskId?: string; to?: 'on' | 'off'; relayKind?: string } | undefined;
  if (!last || p?.kioskId !== kioskId) return { state: 'unknown' as const, at: null, relayKind: 'simulated' };
  return { state: p.to ?? ('unknown' as const), at: last.at, relayKind: p.relayKind ?? 'simulated' };
}

export async function kioskStatus(deps: KioskStatusDeps, kiosk: Kiosk) {
  const [kioskNode, customerNode] = await Promise.all([nodePart(deps.kioskRpc), nodePart(deps.customerRpc)]);
  let channel: ReturnType<typeof channelPart> | null = null;
  let channelError: string | null = null;
  if (kioskNode.reachable && customerNode.reachable) {
    try {
      const { channels } = await deps.customerRpc.listChannels({ pubkey: kioskNode.pubkey });
      const c = pickChannel(channels);
      channel = c ? channelPart(c) : null;
    } catch (err) {
      channelError = errorMessage(err);
    }
  }
  const active = deps.repo.activeSessionForKiosk(kiosk.id);
  return {
    network: 'CKB testnet',
    kioskNode,
    customerWallet: { kind: 'demo custodial (backend-run fnn)', ...customerNode },
    channel,
    channelError,
    sessionCapShannons: sessionCap(kiosk.max_session_shannons, deps.globalMaxShannons),
    maxSessionSeconds: deps.maxSessionMs === null ? null : Math.round(deps.maxSessionMs / 1000),
    activeSession: active ? { id: active.id, status: active.status, startedAt: active.started_at } : null,
    relay: relayPart(deps.repo, kiosk.id),
    daemonConnected: deps.hub.daemonCount() > 0,
  };
}
