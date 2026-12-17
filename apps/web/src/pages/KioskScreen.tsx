// Kiosk screen: the booth's tablet in landscape. Left: QR to the customer page, price, live node
// and channel state. Right: the running session (or an invitation when idle). The operator console
// slides in over the right side for the demo video.
import { useCallback, useState } from 'react';
import { EventFeed } from '../components/EventFeed.tsx';
import { Qr } from '../components/Qr.tsx';
import { OutletState, PaymentFeed, SessionFigures } from '../components/SessionLive.tsx';
import { Selvedge } from '../components/Selvedge.tsx';
import { Banner, Button, Icon, Label, Skeleton, TopBar } from '../components/ui.tsx';
import { api, errorText, type KioskStatus } from '../lib/api.ts';
import { ckb, shortHex } from '../lib/format.ts';
import { dataOf, useApi } from '../lib/useApi.ts';
import { useNow } from './SessionPage.tsx';

function LiveSession({ sessionId, status }: { sessionId: string; status: KioskStatus }) {
  const load = useCallback((signal: AbortSignal) => api.session(sessionId, signal), [sessionId]);
  const { state } = useApi(load, 1_000);
  const session = dataOf(state);
  const now = useNow();
  if (!session) {
    return state.status === 'error' ? <Banner title="Cannot load the running session">{errorText(state.error)}</Banner> : <Skeleton className="h-64" />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SessionFigures
        session={session}
        now={now}
        big
        band={
          <div className="-mx-5">
            <Selvedge sessionId={session.id} intervals={session.intervals} size="lg" max={36} />
          </div>
        }
      />
      <OutletState relay={status.relay} daemonConnected={status.daemonConnected} active={session.running} />
      <div className="min-h-0 flex-1 overflow-hidden">
        <PaymentFeed session={session} limit={4} />
      </div>
    </div>
  );
}

function Idle({ status }: { status: KioskStatus }) {
  const last = status.relay;
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col justify-center gap-8">
      <OutletState relay={last} daemonConnected={status.daemonConnected} active={false} />
      <div>
        <h2 className="text-5xl leading-[1.05] font-extrabold tracking-tight text-balance text-indigo">Charge your phone. Pay only for what you use.</h2>
        <ol className="mt-6 space-y-4 text-2xl">
          <li className="flex items-baseline gap-3">
            <span className="tabular w-10 shrink-0 bg-indigo py-1 text-center font-extrabold text-paper">1</span> Scan the code with your phone.
          </li>
          <li className="flex items-baseline gap-3">
            <span className="tabular w-10 shrink-0 bg-indigo py-1 text-center font-extrabold text-paper">2</span> Press Start. The outlet powers on once the first {status.kiosk.intervalS}-second interval is paid.
          </li>
          <li className="flex items-baseline gap-3">
            <span className="tabular w-10 shrink-0 bg-indigo py-1 text-center font-extrabold text-paper">3</span> Press Stop and check your receipt in your own browser.
          </li>
        </ol>
      </div>
    </div>
  );
}

export function KioskScreen({ kioskId }: { kioskId: string }) {
  const load = useCallback((signal: AbortSignal) => api.kioskStatus(kioskId, signal), [kioskId]);
  const { state, reload } = useApi(load, 1_500);
  const status = dataOf(state);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const customerUrl = `${location.origin}/k/${kioskId}`;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <TopBar title={status?.kiosk.name ?? 'Kiosk screen'}>
        <button
          type="button"
          onClick={() => setConsoleOpen((o) => !o)}
          aria-expanded={consoleOpen}
          aria-controls="console-panel"
          className={`inline-flex min-h-11 items-center gap-2 border-2 px-3 font-bold ${consoleOpen ? 'border-marigold bg-marigold text-ink' : 'border-paper text-paper hover:bg-indigo-deep'}`}
        >
          <Icon name="list" /> Operator console
        </button>
      </TopBar>

      {!status ? (
        <main className="flex flex-1 items-center justify-center p-6">
          {state.status === 'error' ? (
            <Banner title="This booth cannot reach its server" action={<Button size="md" tone="quiet" onClick={reload}>Try again</Button>}>
              {errorText(state.error)}
            </Banner>
          ) : (
            <Skeleton className="h-96 w-full max-w-5xl" />
          )}
        </main>
      ) : (
        <main className="relative grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(18rem,26rem)_1fr]">
          <section aria-label="Scan to charge" className="flex min-h-0 flex-col gap-3 overflow-y-auto border-b-2 border-ink bg-paper p-5 md:border-r-2 md:border-b-0">
            <div className="flex flex-wrap gap-1.5">
              {status.kiosk.isDemo && <Label tone="demo">Demo booth</Label>}
              <Label>Simulated meter</Label>
              <Label>Simulated relay</Label>
            </div>
            <h1 className="text-2xl font-extrabold">Scan to charge</h1>
            <Qr url={customerUrl} className="w-full max-w-80 self-center" />
            <p className="text-center font-mono text-sm break-all">{customerUrl.replace(/^https?:\/\//, '')}</p>
            <p className="tabular text-lg font-bold">
              {ckb(BigInt(status.kiosk.tariffShannonsPerWh) * 1000n, 2)} CKB per kWh · billed every {status.kiosk.intervalS} s
            </p>
            <dl className="mt-auto space-y-1 border-t-2 border-ink pt-3 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="font-bold text-indigo uppercase">Booth node</dt>
                <dd className={`font-mono ${status.kioskNode.reachable ? '' : 'font-bold text-vermilion'}`}>
                  {status.kioskNode.reachable ? shortHex(status.kioskNode.pubkey, 8, 6) : 'offline'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="font-bold text-indigo uppercase">Channel</dt>
                <dd className={`font-bold ${status.channel?.ready ? 'text-leaf' : 'text-vermilion'}`}>{status.channel?.state ?? 'none'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="font-bold text-indigo uppercase">Network</dt>
                <dd>{status.network}</dd>
              </div>
            </dl>
          </section>

          <section aria-label="Booth state" className="min-h-0 overflow-hidden p-5">
            {state.status === 'error' && (
              <div className="mb-3">
                <Banner tone="warn" title="Server connection lost">The outlet switches off by itself if payments stop.</Banner>
              </div>
            )}
            {status.activeSession ? <LiveSession key={status.activeSession.id} sessionId={status.activeSession.id} status={status} /> : <Idle status={status} />}
          </section>

          {consoleOpen && (
            <aside
              id="console-panel"
              aria-label="Operator console"
              className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col border-l-[3px] border-ink bg-cloth p-4 shadow-[-12px_0_24px_rgb(17_17_17/0.18)]"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xl font-extrabold">Operator console</h2>
                <button type="button" onClick={() => setConsoleOpen(false)} className="inline-flex size-11 items-center justify-center border-2 border-ink bg-paper hover:bg-indigo-wash" aria-label="Close the operator console">
                  <Icon name="cross" />
                </button>
              </div>
              <div className="min-h-0 flex-1">
                <EventFeed dense />
              </div>
            </aside>
          )}
        </main>
      )}
    </div>
  );
}
