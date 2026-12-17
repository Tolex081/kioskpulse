// Operator console page: booth health at a glance plus the live event stream.
import { useCallback } from 'react';
import { EventFeed } from '../components/EventFeed.tsx';
import { Link, TopBar } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { ckb, shortHex } from '../lib/format.ts';
import { dataOf, useApi } from '../lib/useApi.ts';

const DEMO_KIOSK = 'demo-solar-booth-1';

function Health() {
  const load = useCallback((signal: AbortSignal) => api.kioskStatus(DEMO_KIOSK, signal), []);
  const { state } = useApi(load, 2_000);
  const s = dataOf(state);
  const cell = 'border-2 border-ink bg-paper px-3 py-2';
  if (!s) {
    return <p className="text-base text-ink-soft">{state.status === 'error' ? 'Cannot reach the server.' : 'Checking the booth…'}</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      <div className={cell}>
        <p className="text-sm font-bold text-indigo uppercase">Booth node</p>
        <p className={`font-mono text-base font-bold ${s.kioskNode.reachable ? '' : 'text-vermilion'}`}>{s.kioskNode.reachable ? shortHex(s.kioskNode.pubkey, 6, 4) : 'offline'}</p>
      </div>
      <div className={cell}>
        <p className="text-sm font-bold text-indigo uppercase">Channel</p>
        <p className={`text-base font-bold ${s.channel?.ready ? 'text-leaf' : 'text-vermilion'}`}>{s.channel?.state ?? 'none'}</p>
      </div>
      <div className={cell}>
        <p className="text-sm font-bold text-indigo uppercase">Wallet can spend</p>
        <p className="tabular text-base font-bold">{s.channel ? `${ckb(s.channel.spendableShannons, 2)} CKB` : '—'}</p>
      </div>
      <div className={cell}>
        <p className="text-sm font-bold text-indigo uppercase">Relay</p>
        <p className="text-base font-bold">
          {s.relay.state.toUpperCase()} · {s.daemonConnected ? 'daemon online' : <span className="text-vermilion">daemon offline</span>}
        </p>
      </div>
      <div className={cell}>
        <p className="text-sm font-bold text-indigo uppercase">Session</p>
        <p className="text-base font-bold">{s.activeSession ? <Link href={`/s/${s.activeSession.id}`}>{s.activeSession.status}</Link> : 'idle'}</p>
      </div>
    </div>
  );
}

export function ConsolePage() {
  return (
    <div className="flex h-dvh flex-col">
      <TopBar title="Operator console · live from /api/events" />
      <main className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-4">
        <Health />
        <div className="min-h-0 flex-1">
          <EventFeed />
        </div>
      </main>
    </div>
  );
}
