// Home: what KioskPulse is in one breath, the three screens of the demo, and recent receipts.
import { useCallback } from 'react';
import { Icon, Label, Link, Skeleton, TopBar } from '../components/ui.tsx';
import { api, errorText, sessionSchema } from '../lib/api.ts';
import { ckb, stopReasonText, timeOfDay, wh } from '../lib/format.ts';
import { useApi } from '../lib/useApi.ts';
import { onLinkClick } from '../router.ts';
import { z } from 'zod';

const DEMO_KIOSK = 'demo-solar-booth-1';
const sessionsSchema = z.object({ sessions: z.array(sessionSchema) });

async function recentSessions(signal: AbortSignal) {
  const res = await fetch('/api/sessions', { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return sessionsSchema.parse(await res.json()).sessions;
}

function Door({ href, title, text, icon }: { href: string; title: string; text: string; icon: 'qr' | 'bolt' | 'list' }) {
  return (
    <a href={href} onClick={onLinkClick} className="group flex items-start gap-3 border-2 border-ink bg-paper p-4 no-underline hover:bg-indigo-wash">
      <span className="flex size-11 shrink-0 items-center justify-center bg-indigo text-paper">
        <Icon name={icon} className="size-6" />
      </span>
      <span>
        <span className="flex items-center gap-1 text-xl font-extrabold text-ink group-hover:underline">
          {title} <Icon name="arrow" className="size-5" />
        </span>
        <span className="mt-0.5 block text-base text-ink-soft">{text}</span>
      </span>
    </a>
  );
}

function Recent() {
  const load = useCallback(recentSessions, []);
  const { state } = useApi(load, 5_000);
  if (state.status === 'loading') return <Skeleton className="h-24" />;
  if (state.status === 'error') return <p className="text-base text-vermilion">Could not load recent sessions: {errorText(state.error)}</p>;
  if (state.data.length === 0) return <p className="text-base text-ink-soft">No sessions yet. Open the kiosk screen and start one from your phone.</p>;
  return (
    <ul>
      {state.data.slice(0, 6).map((s) => (
        <li key={s.id} className="tabular flex flex-wrap items-baseline justify-between gap-x-3 border-b border-rule py-2 text-base">
          <span>
            {timeOfDay(s.startedAt)} · {wh(s.totalMwh)} Wh · {ckb(s.totalShannons)} CKB ·{' '}
            <span className="text-ink-soft">{s.running ? 'running' : stopReasonText(s.stopReason)}</span>
          </span>
          <Link href={s.running ? `/s/${s.id}` : `/r/${s.id}`}>{s.running ? 'Watch' : 'Receipt'}</Link>
        </li>
      ))}
    </ul>
  );
}

export function Home() {
  return (
    <>
      <TopBar title="Metered micro-invoices on Fiber" />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <div className="flex flex-wrap gap-2">
          <Label tone="live">CKB testnet · live Fiber nodes</Label>
          <Label>Simulated meter and relay</Label>
          <Label>Custodial demo wallet</Label>
        </div>
        <h1 className="mt-3 text-4xl leading-tight font-extrabold text-balance">A solar charging booth that bills every 5 seconds</h1>
        <p className="mt-3 max-w-prose text-lg">
          KioskPulse lets an unattended booth charge per unit as it delivers. Each interval is a hold invoice on the booth’s Fiber node,
          paid with the meter reading attached and settled in about half a second, with near-zero fees. Every receipt line proves both
          the payment and the energy.
        </p>
        <div className="mt-6 grid gap-3">
          <Door href={`/kiosk/${DEMO_KIOSK}`} icon="qr" title="Kiosk screen" text="The booth’s tablet: QR code, outlet state and the running session. Best in landscape." />
          <Door href={`/k/${DEMO_KIOSK}`} icon="bolt" title="Charge from your phone" text="What the QR opens: the live node and channel, the demo wallet, and Start." />
          <Door href="/console" icon="list" title="Operator console" text="Every invoice, payment, settlement and relay switch as it happens." />
        </div>
        <section aria-labelledby="recent" className="mt-8">
          <h2 id="recent" className="text-xl font-extrabold">Recent sessions</h2>
          <Recent />
        </section>
      </main>
    </>
  );
}
