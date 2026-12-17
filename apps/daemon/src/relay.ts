// Relay interface for the IoT service daemon. The only implementation is a SIMULATED relay (an
// in-memory switch that the daemon logs as ON/OFF); a physical USB/GPIO relay would implement the
// same interface and be selected in index.ts. controller.ts drives it from HMAC-signed server commands.

export type RelayState = 'on' | 'off';

export interface Relay {
  readonly kind: 'simulated' | 'physical';
  state(): RelayState;
  set(state: RelayState, reason: string): void;
  onChange(listener: (event: RelayChange) => void): () => void;
}

export interface RelayChange {
  from: RelayState;
  to: RelayState;
  reason: string;
  at: Date;
}

export function createSimulatedRelay(now: () => Date = () => new Date()): Relay {
  let current: RelayState = 'off';
  const listeners = new Set<(event: RelayChange) => void>();
  return {
    kind: 'simulated',
    state: () => current,
    set(next, reason) {
      if (next === current) return;
      const event: RelayChange = { from: current, to: next, reason, at: now() };
      current = next;
      for (const listener of listeners) listener(event);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
