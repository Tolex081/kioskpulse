// Activity log: every step is written to event_log and published to live subscribers
// (the SSE routes, and later the operator console overlay).
import type { EventLogEntry, Repo } from '../db/repo.ts';

export type EventListener = (event: EventLogEntry) => void;

export function createEventLog(repo: Repo, now: () => number = Date.now) {
  const listeners = new Set<EventListener>();
  return {
    log(sessionId: string | null, type: string, payload: Record<string, unknown> = {}): EventLogEntry {
      const entry = repo.appendEvent(sessionId, type, payload, now());
      for (const listener of listeners) {
        try {
          listener(entry);
        } catch {
          // A broken subscriber must not break billing.
        }
      }
      return entry;
    },
    subscribe(listener: EventListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type EventLog = ReturnType<typeof createEventLog>;
