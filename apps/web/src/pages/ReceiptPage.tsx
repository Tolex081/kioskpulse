// Receipt: every settled interval with its meter record, nonce, preimage and payment hash, and a
// check that runs entirely in this browser (Web Crypto sha256): it trusts nothing the server computed.
import { useCallback, useEffect, useState } from 'react';
import { Banner, Button, CopyButton, Icon, Label, Link, Skeleton, Stat, TopBar } from '../components/ui.tsx';
import { api, ApiError, errorText, type Receipt } from '../lib/api.ts';
import { ckb, shortHex, stopReasonText, timeOfDay, wh } from '../lib/format.ts';
import { checkReceipt, type ReceiptCheck } from '../lib/receiptVerify.ts';
import { Selvedge } from '../components/Selvedge.tsx';
import { dataOf, useApi } from '../lib/useApi.ts';

type CheckState = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: ReceiptCheck } | { status: 'error'; message: string };

function Hex({ label, value, verdict }: { label: string; value: string; verdict?: boolean | undefined }) {
  return (
    <div className="grid gap-0.5 py-1 sm:grid-cols-[8.5rem_1fr] sm:gap-3">
      <dt className="flex items-center gap-1 text-sm font-bold text-indigo uppercase">
        {label}
        {verdict !== undefined && (
          <span className={verdict ? 'text-leaf' : 'text-vermilion'} aria-label={verdict ? 'matches' : 'does not match'}>
            <Icon name={verdict ? 'check' : 'cross'} className="size-4" />
          </span>
        )}
      </dt>
      <dd className="font-mono text-[0.8rem] leading-snug break-all">{value}</dd>
    </div>
  );
}

function download(receipt: Receipt) {
  const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kioskpulse-receipt-${receipt.session.id}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function ReceiptPage({ sessionId }: { sessionId: string }) {
  const load = useCallback((signal: AbortSignal) => api.receipt(sessionId, signal), [sessionId]);
  const [final, setFinal] = useState(false);
  const { state, reload } = useApi(load, final ? undefined : 3_000);
  const receipt = dataOf(state);
  const [check, setCheck] = useState<CheckState>({ status: 'idle' });

  useEffect(() => {
    if (receipt?.final) setFinal(true);
  }, [receipt?.final]);

  // Scroll to a line linked from the selvedge (#line-3) once it is on the page.
  useEffect(() => {
    if (!receipt || !location.hash.startsWith('#line-')) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'center' });
  }, [receipt]);

  async function verify(r: Receipt) {
    setCheck({ status: 'running' });
    try {
      if (!globalThis.crypto?.subtle) throw new Error('This browser has no Web Crypto here (it needs HTTPS or localhost).');
      setCheck({ status: 'done', result: await checkReceipt(r.lines, r.session.id) });
    } catch (err) {
      setCheck({ status: 'error', message: (err as Error).message });
    }
  }

  if (!receipt) {
    if (state.status === 'error') {
      const notFound = state.error instanceof ApiError && state.error.status === 404;
      return (
        <Shell>
          <Banner title={notFound ? 'No receipt for this link' : 'Cannot load the receipt'} action={!notFound && <Button size="md" tone="quiet" onClick={reload}>Try again</Button>}>
            {notFound ? 'There is no session with this id.' : errorText(state.error)}
          </Banner>
        </Shell>
      );
    }
    return (
      <Shell>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="mt-4 h-24" />
        <Skeleton className="mt-4 h-48" />
      </Shell>
    );
  }

  const byseq = new Map(check.status === 'done' ? check.result.lines.map((l) => [l.seq, l]) : []);

  return (
    <Shell>
      <div className="flex flex-wrap items-center gap-2">
        {receipt.kiosk.isDemo && <Label tone="demo">Demo booth</Label>}
        <Label>Simulated meter</Label>
        <Label>Custodial demo wallet</Label>
        {!receipt.final && <Label tone="live">Session running · updates live</Label>}
      </div>
      <h1 className="mt-3 text-3xl font-extrabold text-balance">Receipt · {receipt.kiosk.name}</h1>
      <p className="mt-1 text-base text-ink-soft">
        {timeOfDay(receipt.session.startedAt)}
        {receipt.session.stoppedAt && ` – ${timeOfDay(receipt.session.stoppedAt)}`} · {stopReasonText(receipt.session.stopReason)}
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Energy" value={wh(receipt.totals.energyMwh)} unit="Wh" />
        <Stat label="Paid" value={ckb(receipt.totals.amountShannons)} unit="CKB" />
        <Stat label="Intervals" value={receipt.totals.intervals} />
        <Stat label="Routing fees" value={ckb(receipt.totals.feeShannons, 5)} unit="CKB" />
      </div>

      <div className="-mx-4 mt-4">
        <Selvedge
          sessionId={receipt.session.id}
          intervals={[
            ...receipt.lines.map((l) => ({ ...l, status: 'settled' as const })),
            ...receipt.notBilled.map((n) => ({ ...n, feeShannons: null, status: n.status === 'expired' ? ('expired' as const) : ('cancelled' as const) })),
          ]}
          size="lg"
          max={Number.MAX_SAFE_INTEGER}
          inPage
        />
      </div>

      <section aria-labelledby="verify" className="mt-5 border-2 border-ink bg-paper p-4">
        <h2 id="verify" className="flex items-center gap-2 text-xl font-extrabold">
          <Icon name="shield" /> Check it yourself
        </h2>
        <p className="mt-1 max-w-prose text-base">
          Each line’s payment hash was fixed in the hold invoice <em>before</em> you paid. Your browser recomputes{' '}
          <code className="font-mono text-sm">preimage = sha256(record ‖ nonce)</code> and <code className="font-mono text-sm">payment_hash = sha256(preimage)</code>, and
          reads the meter record to confirm it names this session, this interval and this energy. Nothing the server computed is trusted.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="w-full sm:w-auto">
            <Button size="md" onClick={() => void verify(receipt)} busy={check.status === 'running'} disabled={receipt.lines.length === 0}>
              <Icon name="shield" /> {check.status === 'done' ? 'Verify again' : 'Verify in this browser'}
            </Button>
          </div>
          <button type="button" onClick={() => download(receipt)} className="inline-flex min-h-11 items-center gap-1.5 border-2 border-ink bg-paper px-3 font-bold hover:bg-indigo-wash">
            <Icon name="download" /> Download JSON
          </button>
        </div>
        {check.status === 'done' && (
          <div className="mt-3" role="status">
            {check.result.ok ? (
              <p className="flex items-center gap-2 border-2 border-leaf bg-leaf-wash p-3 text-lg font-bold text-leaf">
                <Icon name="check" className="size-6" /> All {check.result.lines.length} lines verify · {wh(check.result.energyMwh)} Wh read from the records
              </p>
            ) : (
              <p className="flex items-center gap-2 border-2 border-vermilion bg-vermilion-wash p-3 text-lg font-bold text-vermilion">
                <Icon name="cross" className="size-6" /> {check.result.lines.filter((l) => !l.ok).length} of {check.result.lines.length} lines do not verify
              </p>
            )}
          </div>
        )}
        {check.status === 'error' && <p className="mt-3 font-semibold text-vermilion">{check.message}</p>}
        <p className="mt-3 text-sm text-ink-soft">
          Server’s own check: {receipt.verification.allLinesVerify ? 'all lines verify' : 'some lines fail'} · payer node confirmed{' '}
          {receipt.verification.allPayerConfirmed ? 'every payment' : 'not every payment yet'}. Record layout: {receipt.verification.recordLayout}.
        </p>
      </section>

      <section aria-labelledby="lines" className="mt-6">
        <h2 id="lines" className="text-xl font-extrabold">Paid intervals</h2>
        {receipt.lines.length === 0 ? (
          <p className="mt-2 border-2 border-dashed border-ink-soft p-4 text-base">
            Nothing was billed: no interval was paid and settled in this session{receipt.final ? '' : ' yet'}.
          </p>
        ) : (
          <ol className="mt-2 space-y-3">
            {receipt.lines.map((l) => {
              const c = byseq.get(l.seq);
              return (
                <li key={l.seq} id={`line-${l.seq}`} className={`border-2 bg-paper p-3 target:border-marigold ${c ? (c.ok ? 'border-leaf' : 'border-vermilion') : 'border-ink'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-lg font-extrabold">
                      <span className="repeat size-6" data-state="settled" data-alt={l.seq % 2 === 1} aria-hidden="true" />
                      Interval {l.seq + 1}
                      {c && (
                        <span className={`inline-flex items-center gap-1 text-base ${c.ok ? 'text-leaf' : 'text-vermilion'}`}>
                          <Icon name={c.ok ? 'check' : 'cross'} className="size-5" /> {c.ok ? 'verified' : 'failed'}
                        </span>
                      )}
                    </p>
                    <p className="tabular text-base font-bold">
                      {wh(l.energyMwh, 3)} Wh · {ckb(l.amountShannons, 5)} CKB{l.feeShannons !== null && ` · fee ${ckb(l.feeShannons, 5)}`}
                    </p>
                  </div>
                  <dl className="mt-2">
                    <Hex label="Meter record" value={l.recordHex} verdict={c?.recordMatches} />
                    <Hex label="Nonce" value={l.nonceHex} />
                    <Hex label="Preimage" value={l.preimageHex} verdict={c?.preimageMatches} />
                    <Hex label="Payment hash" value={l.paymentHash} verdict={c?.hashMatches} />
                  </dl>
                  {c?.record && (
                    <p className="tabular mt-1 text-sm text-ink-soft">
                      Record says: session {shortHex(c.record.sessionId.replaceAll('-', ''), 6, 4)}, interval {c.record.seq + 1}, {c.record.energyMwh} mWh, metered at {timeOfDay(c.record.tsMs)}.
                    </p>
                  )}
                  <p className="mt-1 text-sm text-ink-soft">
                    {l.payerConfirmed ? 'The wallet’s node reported Success with the same preimage and record.' : 'Wallet node confirmation pending.'}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
        {receipt.notBilled.length > 0 && (
          <div className="mt-4">
            <h3 className="text-lg font-extrabold">Not billed</h3>
            <p className="text-sm text-ink-soft">Invoices cancelled before settlement: the held funds went back to the wallet. Their nonce and preimage are never disclosed.</p>
            <ul className="mt-1">
              {receipt.notBilled.map((n) => (
                <li key={n.paymentHash} className="tabular flex flex-wrap gap-x-3 border-b border-rule py-1.5 text-base">
                  <span className="repeat size-4 self-center" data-state={n.status} aria-hidden="true" />
                  Interval {n.seq + 1} · {n.status} · <code className="font-mono text-sm">{shortHex(n.paymentHash)}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-labelledby="parties" className="mt-6 border-t-2 border-ink pt-4">
        <h2 id="parties" className="text-lg font-extrabold">Parties and channel</h2>
        <dl className="mt-1">
          <Hex label="Session" value={receipt.session.id} />
          <Hex label="Booth node" value={receipt.kiosk.fiberPubkey ?? 'unknown'} />
          <Hex label="Wallet node" value={receipt.session.customerPubkey} />
          <Hex label="Channel" value={receipt.session.channelId} />
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <CopyButton text={location.href} label="Copy receipt link" />
          <Link href={`/k/${receipt.kiosk.id}`}>Back to the booth</Link>
        </div>
      </section>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TopBar title="Receipt" />
      <main className="mx-auto max-w-3xl px-4 py-5">{children}</main>
    </>
  );
}
