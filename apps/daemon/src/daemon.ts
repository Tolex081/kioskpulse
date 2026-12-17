// Wires the server link, the controller and the relay together: verified commands drive the relay,
// and every relay change is logged and reported back to the server (signed).
import { createRelayController } from './controller.ts';
import type { Relay, RelayChange } from './relay.ts';
import { createServerLink } from './watcher.ts';

export interface DaemonOptions {
  serverUrl: string;
  secret: string;
  kioskId: string;
  relay: Relay;
  log?: (line: string) => void;
  watchdogGraceMs?: number;
}

export function createDaemon(o: DaemonOptions) {
  const log = o.log ?? ((line: string) => console.log(`${new Date().toISOString()} ${line}`));
  const label = o.relay.kind === 'simulated' ? 'SIMULATED relay' : 'relay';
  const controller = createRelayController({
    relay: o.relay,
    kioskId: o.kioskId,
    ...(o.watchdogGraceMs !== undefined ? { graceMs: o.watchdogGraceMs } : {}),
  });
  const changes: RelayChange[] = [];

  const link = createServerLink({
    serverUrl: o.serverUrl,
    secret: o.secret,
    onConnect: () => {
      controller.resetOrdering();
      log(`connected to ${o.serverUrl} (kiosk ${o.kioskId})`);
    },
    onDisconnect: (reason) => log(`server link down: ${reason}; reconnecting`),
    onRejected: (reason) => log(`REJECTED a server message: ${reason}`),
    onCommand: (cmd) => {
      const outcome = controller.handle(cmd);
      if (outcome !== 'applied') log(`command #${cmd.seq} ${cmd.state} ignored: ${outcome}`);
    },
  });

  const unsubscribe = o.relay.onChange((change) => {
    changes.push(change);
    log(`${label} ${change.to.toUpperCase()} (${change.reason})`);
    void link
      .report({
        type: 'relay.changed',
        kioskId: o.kioskId,
        sessionId: controller.currentSessionId(),
        from: change.from,
        to: change.to,
        reason: change.reason,
        relayKind: o.relay.kind,
        at: change.at.getTime(),
      })
      .then((ok) => {
        if (!ok) log('could not report the relay change to the server');
      });
  });

  return {
    run: () => link.run(),
    stop(): void {
      link.stop();
      controller.dispose();
      unsubscribe();
    },
    /** Relay changes seen since start (for tests and the status line). */
    changes: (): readonly RelayChange[] => changes,
  };
}
