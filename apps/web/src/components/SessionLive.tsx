// The live view of one session: energy, spend, intervals, outlet (relay) state, the selvedge and
// the per-interval payment feed. Used on the customer's phone and on the kiosk screen.
import type { ReactNode } from 'react';
import type { KioskStatus, Session } from '../lib/api.ts';
import { ckb, clock, shortHex, wh } from '../lib/format.ts';
import { feedFor, sessionPhase, settledCount } from '../lib/session.ts';
import { Selvedge } from './Selvedge.tsx';
import { Icon, Label, Stat } from './ui.tsx';

export function OutletState({ relay, daemonConnected, active }: { relay: KioskStatus['relay'] | undefined; daemonConnected: boolean | undefined; active: boolean }) {
  const on = relay?.state === 'on';
  const unknown = !relay || relay.state === 'unknown';
  return (
    <div className="border-2 border-ink bg-paper px-3 py-2.5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-indigo uppercase">Outlet</p>
          <Label>Simulated relay</Label>
        </div>
        <p className={`flex items-center gap-2 text-2xl font-extrabold ${on ? 'text-leaf' : 'text-ink'}`}>
          <Icon name={on ? 'plug' : 'off'} className="size-6" />
          {unknown ? 'State unknown' : on ? 'ON · powered' : 'OFF'}
        </p>
        {daemonConnected === false && <p className="text-sm font-semibold text-vermilion">Relay daemon offline: the outlet cannot switch.</p>}
        {active && on && <p className="text-sm text-ink-soft">Stays on only while the next interval is paid.</p>}
      </div>
    </div>
  );
}

export function PaymentFeed({ session, limit = 8 }: { session: Session; limit?: number }) {
  const feed = feedFor(session).slice(0, limit);
  if (feed.length === 0) {
    return <p className="border-2 border-dashed border-ink-soft p-4 text-base text-ink-soft">The first hold invoice appears here as soon as the booth issues it.</p>;
  }
  const word = { open: 'invoice open', received: 'payment held', settled: 'settled', cancelled: 'cancelled', expired: 'expired' } as const;
  return (
    <table className="tabular w-full border-collapse text-base">
      <caption className="sr-only">Per-interval payments, newest first</caption>
      <thead>
        <tr className="border-b-2 border-ink text-left text-sm text-indigo uppercase">
          <th className="py-1 pr-2 font-bold">#</th>
          <th className="py-1 pr-2 font-bold">Status</th>
          <th className="hidden py-1 pr-2 font-bold sm:table-cell">Payment hash</th>
          <th className="py-1 text-right font-bold">CKB</th>
        </tr>
      </thead>
      <tbody>
        {feed.map((f) => (
          <tr key={f.seq} className="border-b border-rule">
            <td className="py-2 pr-2 font-bold">{f.seq + 1}</td>
            <td className="py-2 pr-2">
              <span className="flex items-center gap-1.5">
                <span className="repeat size-4 shrink-0" data-state={f.status} data-alt={f.seq % 2 === 1} aria-hidden="true" />
                {word[f.status]}
                {f.settleMs !== null && <span className="text-ink-soft">in {(f.settleMs / 1000).toFixed(2)} s</span>}
              </span>
            </td>
            <td className="hidden py-2 pr-2 font-mono text-sm sm:table-cell">{shortHex(f.paymentHash)}</td>
            <td className="py-2 text-right font-semibold">{ckb(f.amountShannons, 5)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SessionFigures({ session, now, big = false, band }: { session: Session; now: number; big?: boolean; band?: ReactNode }) {
  const phase = sessionPhase(session);
  const left = session.endsAt !== null && session.running ? (session.endsAt - now) / 1000 : null;
  return (
    <div>
      <p className="text-base font-bold text-indigo uppercase">Energy delivered</p>
      <p className={`tabular font-extrabold tracking-tight text-indigo ${big ? 'text-figure' : 'text-figure-sm'}`}>
        {wh(session.totalMwh)}
        <span className="ml-2 text-3xl font-bold">Wh</span>
      </p>
      <p className="mt-1 text-sm text-ink-soft">
        Metered by the <strong className="text-ink">simulated meter</strong> and paid interval by interval.
        {phase === 'waiting_first_payment' && ' Waiting for the first payment to settle…'}
      </p>
      {band && <div className="mt-3">{band}</div>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="CKB spent" value={ckb(session.totalShannons)} note={`cap ${ckb(session.capShannons, 0)} CKB`} />
        <Stat label="Intervals paid" value={settledCount(session)} note={left !== null ? `stops by itself in ${clock(left)}` : undefined} />
      </div>
    </div>
  );
}

export { Selvedge };
