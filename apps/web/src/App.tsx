// Phase 1 shell: shows the server health and both Fiber nodes from live data.
// The kiosk and customer flows (Scan, Onboard, Session, Receipt, Operator console) arrive in Phase 3.
import { api, type NodeStatus } from './lib/api.ts';
import { useApi } from './lib/useApi.ts';

function NodeCard({ node }: { node: NodeStatus }) {
  const label = node.role === 'kiosk' ? 'Kiosk node' : 'Customer node (demo custodial wallet)';
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{label}</h3>
        <span
          className={`rounded-full px-2 py-0.5 text-xs ${node.reachable ? 'bg-emerald-900 text-emerald-300' : 'bg-rose-900 text-rose-300'}`}
        >
          {node.reachable ? 'online' : 'offline'}
        </span>
      </div>
      {node.reachable ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-slate-400">fnn</dt>
          <dd>{node.version}</dd>
          <dt className="text-slate-400">pubkey</dt>
          <dd className="truncate font-mono text-xs leading-5" title={node.pubkey}>
            {node.pubkey}
          </dd>
          <dt className="text-slate-400">peers</dt>
          <dd>{node.peers}</dd>
          <dt className="text-slate-400">channels</dt>
          <dd>
            {node.channels}
            {node.pendingChannels > 0 && ` (+${node.pendingChannels} pending)`}
          </dd>
        </dl>
      ) : (
        <p className="mt-3 text-sm text-rose-300">{node.error}</p>
      )}
    </div>
  );
}

function Nodes() {
  const { state, reload } = useApi(api.nodes, 10_000);
  if (state.status === 'loading') return <p className="text-slate-400">Checking Fiber nodes…</p>;
  if (state.status === 'error')
    return (
      <p className="text-rose-300">
        Could not load node status: {state.error}{' '}
        <button className="underline" onClick={reload}>
          Retry
        </button>
      </p>
    );
  if (state.data.nodes.length === 0) return <p className="text-slate-400">No nodes configured.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {state.data.nodes.map((n) => (
        <NodeCard key={n.role} node={n} />
      ))}
    </div>
  );
}

function ServerHealth() {
  const { state, reload } = useApi(api.health, 10_000);
  if (state.status === 'loading') return <span className="text-slate-400">checking server…</span>;
  if (state.status === 'error')
    return (
      <span className="text-rose-300">
        server unreachable ({state.error}){' '}
        <button className="underline" onClick={reload}>
          Retry
        </button>
      </span>
    );
  return <span className="text-emerald-300">server ok · up {state.data.uptimeSeconds}s</span>;
}

export function App() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">KioskPulse</h1>
        <ServerHealth />
      </header>
      <p className="text-slate-300">
        Metered micro-invoices for unattended kiosks over Fiber Network channels on CKB testnet. Environment check:
      </p>
      <Nodes />
    </main>
  );
}
