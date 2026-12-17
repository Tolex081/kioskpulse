// Applies verified relay commands from the server to the relay.
// Fail-safe: an "on" command carries paid_until; if no newer settled interval extends it, the
// daemon switches the relay off by itself shortly after, even if the server link is down.
import { z } from 'zod';
import type { Relay } from './relay.ts';

export const relayCommandSchema = z.object({
  type: z.literal('relay.command'),
  seq: z.number().int().positive(),
  kioskId: z.string().min(1).max(64),
  sessionId: z.string().nullable(),
  state: z.enum(['on', 'off']),
  paidUntil: z.number().int().nullable(),
  reason: z.string().max(200),
});
export type RelayCommand = z.infer<typeof relayCommandSchema>;

export type CommandOutcome = 'applied' | 'other_kiosk' | 'stale' | 'expired';

export interface ControllerOptions {
  relay: Relay;
  kioskId: string;
  /** Extra time after paid_until before the watchdog switches off. */
  graceMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function createRelayController(o: ControllerOptions) {
  const now = o.now ?? Date.now;
  const graceMs = o.graceMs ?? 1_500;
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  let lastSeq = 0;
  let watchdog: unknown;
  let sessionId: string | null = null;

  const disarm = () => {
    if (watchdog !== undefined) clearTimer(watchdog);
    watchdog = undefined;
  };

  return {
    handle(cmd: RelayCommand): CommandOutcome {
      if (cmd.kioskId !== o.kioskId) return 'other_kiosk';
      if (cmd.seq <= lastSeq) return 'stale';
      lastSeq = cmd.seq;
      sessionId = cmd.sessionId;
      disarm();
      if (cmd.state === 'off') {
        o.relay.set('off', cmd.reason);
        return 'applied';
      }
      const remaining = (cmd.paidUntil ?? 0) - now();
      if (remaining <= 0) {
        o.relay.set('off', 'paid window already expired');
        return 'expired';
      }
      o.relay.set('on', cmd.reason);
      watchdog = setTimer(() => {
        watchdog = undefined;
        o.relay.set('off', 'paid window expired with no newer settled interval');
      }, remaining + graceMs);
      return 'applied';
    },
    /** A new server connection may come from a restarted server whose command seq starts again at 1. */
    resetOrdering(): void {
      lastSeq = 0;
    },
    currentSessionId: () => sessionId,
    dispose: disarm,
  };
}

export type RelayController = ReturnType<typeof createRelayController>;
