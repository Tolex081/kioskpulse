// Operator console: the server's activity log streamed live from GET /api/events (SSE).
// Readable on a demo video: large type, one line per step, coloured and shaped by kind.
import { useEffect, useMemo, useState } from 'react';
import type { ServerEvent } from '../lib/api.ts';
import { describeEvent, openEventStream, type EventTone, type StreamStatus } from '../lib/events.ts';
import { timeOfDay } from '../lib/format.ts';

const FILTERS: { id: 'all' | EventTone; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'payment', label: 'Payments' },
  { id: 'relay', label: 'Relay' },
  { id: 'session', label: 'Sessions' },
  { id: 'security', label: 'Security' },
];

const TONE_MARK: Record<EventTone, string> = {
  payment: 'bg-marigold',
  relay: 'bg-leaf',
  session: 'bg-indigo',
  security: 'bg-vermilion',
  system: 'bg-ink-soft',
};

const MAX_EVENTS = 300;

export function useEventLog(sessionId?: string) {
  const [events, setEvents] = useState<ServerEvent[]>([]);
  const [status, setStatus] = useState<StreamStatus>('connecting');
  useEffect(() => {
    setEvents([]);
    return openEventStream({
      tail: 150,
      ...(sessionId ? { sessionId } : {}),
      onStatus: setStatus,
      onEvent: (e) => setEvents((list) => [e, ...list].slice(0, MAX_EVENTS)),
    });
  }, [sessionId]);
  return { events, status };
}

export function StreamBadge({ status }: { status: StreamStatus }) {
  const text = status === 'live' ? 'Live' : status === 'polling' ? 'Live · polling' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…';
  const ok = status === 'live' || status === 'polling';
  return (
    <span role="status" className={`inline-flex items-center gap-1.5 border-2 px-2 py-0.5 text-sm font-bold ${ok ? 'border-leaf bg-leaf-wash text-leaf' : 'border-ink bg-marigold-wash text-ink'}`}>
      <span className={`size-2.5 ${ok ? 'bg-leaf' : 'bg-ink'}`} aria-hidden="true" />
      {text}
    </span>
  );
}

export function EventFeed({ dense = false, sessionId }: { dense?: boolean; sessionId?: string }) {
  const { events, status } = useEventLog(sessionId);
  const [filter, setFilter] = useState<'all' | EventTone>('all');
  const lines = useMemo(
    () => events.map((e) => ({ e, d: describeEvent(e) })).filter(({ d }) => filter === 'all' || d.tone === filter),
    [events, filter],
  );

  return (
    <section aria-label="Operator console" className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink pb-2">
        <div role="tablist" aria-label="Filter events" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`border-2 px-2.5 py-1 text-sm font-bold ${filter === f.id ? 'border-indigo bg-indigo text-paper' : 'border-ink bg-paper text-ink hover:bg-indigo-wash'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <StreamBadge status={status} />
      </div>
      {status !== 'live' && events.length === 0 ? (
        <ol className="mt-2 space-y-2" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="h-12 animate-pulse bg-rule/60" />
          ))}
        </ol>
      ) : lines.length === 0 ? (
        <p className="mt-4 text-base text-ink-soft">
          {events.length === 0 ? 'No activity yet. Start a session and every invoice, payment, settlement and relay switch appears here as it happens.' : 'Nothing of this kind yet.'}
        </p>
      ) : (
        <ol className="mt-1 min-h-0 flex-1 overflow-y-auto" aria-live="polite" aria-relevant="additions">
          {lines.map(({ e, d }) => (
            <li key={e.id} className={`print-in grid grid-cols-[auto_1fr] gap-x-3 border-b border-rule ${dense ? 'py-1.5' : 'py-2.5'}`}>
              <span className={`mt-1.5 size-3 ${TONE_MARK[d.tone]} ${d.tone === 'security' ? 'rotate-45' : ''}`} aria-hidden="true" />
              <div className="min-w-0">
                <p className={`flex flex-wrap items-baseline gap-x-2 font-bold ${dense ? 'text-base' : 'text-lg'}`}>
                  <span>{d.title}</span>
                  <span className="tabular font-mono text-sm font-semibold text-ink-soft">{timeOfDay(e.at)}</span>
                </p>
                {d.detail && <p className={`tabular break-words text-ink-soft ${dense ? 'text-sm' : 'text-base'}`}>{d.detail}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
