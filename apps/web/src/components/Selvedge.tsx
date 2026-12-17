// The signature move: the cloth's selvedge. One printed repeat per interval, in order:
// solid = settled (paid and delivered), dashed outline = invoice open or payment held, struck = cancelled.
// The inscription line names the latest paid repeat the way a selvedge names the cloth.
import type { Interval } from '../lib/api.ts';
import { ckb, shortHex } from '../lib/format.ts';
import { onLinkClick } from '../router.ts';

const STATE_WORDS: Record<Interval['status'], string> = {
  open: 'invoice open',
  received: 'payment held',
  settled: 'paid',
  cancelled: 'cancelled, not billed',
  expired: 'expired, not billed',
};

/** What the band needs of an interval; receipt lines map onto this too. */
export type Repeat = Pick<Interval, 'seq' | 'status' | 'amountShannons' | 'paymentHash' | 'feeShannons'>;

export function Selvedge({
  sessionId,
  intervals,
  size = 'md',
  max = 60,
  inPage = false,
}: {
  sessionId: string;
  intervals: Repeat[];
  size?: 'md' | 'lg';
  /** Newest repeats shown; older ones are summarised as a count. */
  max?: number;
  /** On the receipt itself: cells jump to the line on this page. */
  inPage?: boolean;
}) {
  const sorted = [...intervals].sort((a, b) => a.seq - b.seq);
  const shown = sorted.slice(-max);
  const hidden = sorted.length - shown.length;
  const lastPaid = [...sorted].reverse().find((i) => i.status === 'settled');
  const tile = size === 'lg' ? 'size-11' : 'size-8';

  return (
    <section aria-label="Interval repeats" className="border-y-[3px] border-ink bg-paper py-2">
      <p className="tabular flex flex-wrap gap-x-2 px-4 pb-2 text-sm font-bold tracking-wide">
        {lastPaid ? (
          <>
            <span>Paid repeat {lastPaid.seq + 1}</span>
            <span aria-hidden="true">·</span>
            <span>{ckb(lastPaid.amountShannons, 5)} CKB</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold">{shortHex(lastPaid.paymentHash)}</span>
            <span aria-hidden="true">·</span>
            <span>fee {lastPaid.feeShannons === null ? '…' : ckb(lastPaid.feeShannons, 5)}</span>
          </>
        ) : sorted.length > 0 ? (
          <>First invoice issued · waiting for the wallet’s payment</>
        ) : (
          <>No repeats yet · the first one prints when interval 1 is paid</>
        )}
      </p>
      <ol className="flex flex-wrap gap-1 px-4" aria-live="polite">
        {hidden > 0 && (
          <li className="flex flex-col items-center gap-0.5" title={`${hidden} earlier repeats`}>
            <span className={`${tile} tabular flex items-center justify-center border-2 border-ink bg-indigo-wash text-xs font-bold`}>+{hidden}</span>
            <span className="text-xs" aria-hidden="true">&nbsp;</span>
          </li>
        )}
        {shown.map((i) => {
          const label = `Interval ${i.seq + 1}: ${STATE_WORDS[i.status]}`;
          const body = <span className={`repeat ${tile} print-in`} data-state={i.status} data-alt={i.seq % 2 === 1} />;
          return (
            <li key={i.seq} title={label}>
              {i.status === 'settled' ? (
                <a
                  href={inPage ? `#line-${i.seq}` : `/r/${sessionId}#line-${i.seq}`}
                  onClick={inPage ? undefined : onLinkClick}
                  aria-label={`${label}. Open its receipt line`}
                  className="flex flex-col items-center gap-0.5 no-underline"
                >
                  {body}
                  <span className="tabular text-xs font-bold text-ink" aria-hidden="true">{i.seq + 1}</span>
                </a>
              ) : (
                <span role="img" aria-label={label} className="flex flex-col items-center gap-0.5">
                  {body}
                  <span className="tabular text-xs font-bold text-ink-soft" aria-hidden="true">{i.seq + 1}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
