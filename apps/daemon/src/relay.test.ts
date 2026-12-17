import { describe, expect, it } from 'vitest';
import { createSimulatedRelay, type RelayChange } from './relay.ts';

describe('simulated relay', () => {
  it('starts off, labels itself simulated, and reports changes', () => {
    const relay = createSimulatedRelay(() => new Date(0));
    const events: RelayChange[] = [];
    relay.onChange((e) => events.push(e));
    expect(relay.kind).toBe('simulated');
    expect(relay.state()).toBe('off');
    relay.set('on', 'interval 0 settled');
    relay.set('on', 'duplicate');
    relay.set('off', 'session stopped');
    expect(events.map((e) => `${e.from}->${e.to}:${e.reason}`)).toEqual([
      'off->on:interval 0 settled',
      'on->off:session stopped',
    ]);
  });

  it('stops notifying after unsubscribe', () => {
    const relay = createSimulatedRelay();
    let count = 0;
    const off = relay.onChange(() => count++);
    off();
    relay.set('on', 'x');
    expect(count).toBe(0);
  });
});
