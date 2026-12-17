// Customer's live session: Wh delivered, CKB spent, intervals, outlet state, the selvedge of paid
// intervals, the payment feed, and Stop (only on the phone that started the session).
import { useCallback, useEffect, useState } from 'react';
import { OutletState, PaymentFeed, SessionFigures } from '../components/SessionLive.tsx';
import { Selvedge } from '../components/Selvedge.tsx';
import { Banner, Button, Icon, Label, Link, Skeleton, TopBar } from '../components/ui.tsx';
import { api, ApiError, errorText } from '../lib/api.ts';
import { ckb, stopReasonText, wh } from '../lib/format.ts';
import { sessionPhase, settledCount, stopTokenFor } from '../lib/session.ts';
import { dataOf, useApi } from '../lib/useApi.ts';
import { onLinkClick } from '../router.ts';

export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function SessionPage({ sessionId }: { sessionId: string }) {
  const [ended, setEnded] = useState(false);
  const loadSession = useCallback((signal: AbortSignal) => api.session(sessionId, signal), [sessionId]);
  const { state, reload } = useApi(loadSession, ended ? undefined : 1_000);
  const session = dataOf(state);
  const loadKiosk = useCallback((signal: AbortSignal) => api.kioskStatus(session?.kioskId ?? 'demo-solar-booth-1', signal), [session?.kioskId]);
  const kiosk = useApi(loadKiosk, ended ? 10_000 : 1_500);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const now = useNow();
  const token = stopTokenFor(sessionId);

  useEffect(() => {
    if (session && !session.running && (session.status === 'stopped' || session.status === 'failed')) setEnded(true);
  }, [session]);

  async function stop() {
    if (!token) return;
    setStopping(true);
    setStopError(null);
    try {
      await api.stopSession(sessionId, token);
      reload();
    } catch (err) {
      setStopError(errorText(err));
    } finally {
      setStopping(false);
    }
  }

  if (!session) {
    if (state.status === 'error') {
      const notFound = state.error instanceof ApiError && state.error.status === 404;
      return (
        <Shell>
          <Banner title={notFound ? 'No such session' : 'Cannot load this session'} action={!notFound && <Button size="md" tone="quiet" onClick={reload}>Try again</Button>}>
            {notFound ? 'The link may be wrong or from another booth.' : errorText(state.error)}
          </Banner>
        </Shell>
      );
    }
    return (
      <Shell>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-2 h-20 w-2/3" />
        <Skeleton className="mt-4 h-14" />
        <Skeleton className="mt-4 h-24" />
      </Shell>
    );
  }

  const phase = sessionPhase(session);
  const status = dataOf(kiosk.state);
  const running = phase === 'charging' || phase === 'waiting_first_payment';

  return (
    <Shell title={status?.kiosk.name}>
      {state.status === 'error' && (
        <Banner tone="warn" title="Connection to the booth lost">
          Showing the last known numbers. The outlet switches off by itself if payments stop, so you are never charged for power you do not get.
        </Banner>
      )}

      {(phase === 'ended' || phase === 'failed') && (
        <div className="mb-4">
          <Banner
            tone={phase === 'failed' ? 'error' : 'info'}
            title={phase === 'failed' ? 'Session ended early' : 'Charging finished'}
            action={
              <a href={`/r/${session.id}`} onClick={onLinkClick} className="inline-flex min-h-11 items-center gap-2 border-2 border-indigo bg-indigo px-4 text-base font-bold text-paper no-underline hover:bg-indigo-deep">
                <Icon name="shield" /> Open and verify the receipt
              </a>
            }
          >
            {stopReasonText(session.stopReason)} You paid {ckb(session.totalShannons)} CKB for {wh(session.totalMwh)} Wh over {settledCount(session)} intervals.
          </Banner>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Label tone="demo">Demo booth</Label>
        <Label>Simulated meter</Label>
        <Label>Custodial demo wallet</Label>
        {phase === 'charging' && <Label tone="live">Charging</Label>}
        {phase === 'waiting_first_payment' && <Label tone="demo">Starting</Label>}
      </div>

      <div className="mt-3">
        <SessionFigures
          session={session}
          now={now}
          band={
            <div className="-mx-4">
              <Selvedge sessionId={session.id} intervals={session.intervals} max={40} />
            </div>
          }
        />
      </div>
      <div className="mt-2">
        <OutletState relay={status?.relay} daemonConnected={status?.daemonConnected} active={running} />
      </div>

      <section className="mt-4" aria-labelledby="feed">
        <h2 id="feed" className="text-lg font-extrabold">Payments, newest first</h2>
        <PaymentFeed session={session} />
        <p className="mt-2 text-sm text-ink-soft">
          Each line is one interval-based hold invoice on the booth’s Fiber node, paid by the demo wallet with the meter record attached, then settled.{' '}
          <Link href={`/r/${session.id}`}>Receipt so far</Link>
        </p>
      </section>

      {running && (
        <div className="sticky bottom-0 -mx-4 mt-5 border-t-2 border-ink bg-cloth px-4 py-4">
          {stopError && (
            <div className="mb-3">
              <Banner title="Could not stop">{stopError}</Banner>
            </div>
          )}
          {token ? (
            <Button tone="stop" onClick={() => void stop()} busy={stopping}>
              {stopping ? 'Stopping… settling the last interval' : 'Stop charging'}
            </Button>
          ) : (
            <p className="text-base font-semibold">You are watching this session. Only the phone that started it can stop it.</p>
          )}
        </div>
      )}
      {phase === 'ending' && <p className="mt-4 text-base font-semibold">Finishing: cancelling any unpaid invoice and switching the outlet off…</p>}
    </Shell>
  );
}

function Shell({ title, children }: { title?: string | undefined; children: React.ReactNode }) {
  return (
    <>
      <TopBar title={title ?? 'Charging session'} />
      <main className="mx-auto max-w-2xl px-4 py-5">{children}</main>
    </>
  );
}
