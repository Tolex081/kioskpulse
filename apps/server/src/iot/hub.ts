// Server side of the server ↔ IoT daemon link.
// Down: relay commands, each in an HMAC-signed, timestamped envelope, pushed to subscribed daemons.
// Up: the daemon reports relay changes in a signed envelope; replays and bad signatures are refused.
import { z } from 'zod';
import type { EventLog } from '../sessions/events.ts';
import { createVerifier, signEnvelope, type SignedEnvelope, type VerifyResult } from '../security/hmac.ts';

export type RelayState = 'on' | 'off';

export interface RelayCommand {
  type: 'relay.command';
  /** Monotonic per server process, so a daemon can ignore an older command that arrives late. */
  seq: number;
  kioskId: string;
  sessionId: string | null;
  state: RelayState;
  /** Unix ms until which the session has paid; the daemon switches off by itself after it. */
  paidUntil: number | null;
  reason: string;
}

export const relayReportSchema = z.object({
  type: z.literal('relay.changed'),
  kioskId: z.string().min(1).max(64),
  sessionId: z.uuid().nullable(),
  from: z.enum(['on', 'off']),
  to: z.enum(['on', 'off']),
  reason: z.string().max(200),
  relayKind: z.enum(['simulated', 'physical']),
  at: z.number().int(),
});
export type RelayReport = z.infer<typeof relayReportSchema>;

export interface DaemonHubOptions {
  secret: string;
  events: EventLog;
  now?: () => number;
}

export type Subscriber = (env: SignedEnvelope) => void;

export function createDaemonHub(options: DaemonHubOptions) {
  const now = options.now ?? Date.now;
  const subscribers = new Set<Subscriber>();
  const latest = new Map<string, RelayCommand>();
  const reportVerifier = createVerifier({ secret: options.secret, now });
  const subscribeVerifier = createVerifier({ secret: options.secret, now });
  let seq = 0;

  const sign = (cmd: RelayCommand) => signEnvelope(options.secret, JSON.stringify(cmd), { ts: now() });

  return {
    /** Sends a relay command to every connected daemon and logs it. */
    command(c: Omit<RelayCommand, 'type' | 'seq'>): RelayCommand {
      const cmd: RelayCommand = { type: 'relay.command', seq: ++seq, ...c };
      latest.set(c.kioskId, cmd);
      options.events.log(c.sessionId, 'relay.command', { ...cmd, daemons: subscribers.size });
      const env = sign(cmd);
      for (const sub of subscribers) sub(env);
      return cmd;
    },

    /** Checks a daemon's signed subscribe request (headers carry the envelope, body = "GET <path>"). */
    verifySubscribe: (env: unknown): VerifyResult => subscribeVerifier.verify(env),

    /** Adds a daemon and sends it the latest command per kiosk, freshly signed. */
    subscribe(sub: Subscriber): () => void {
      subscribers.add(sub);
      options.events.log(null, 'daemon.connected', { daemons: subscribers.size });
      for (const cmd of latest.values()) sub(sign(cmd));
      return () => {
        subscribers.delete(sub);
        try {
          options.events.log(null, 'daemon.disconnected', { daemons: subscribers.size });
        } catch {
          // The socket can close after shutdown has closed the database; nothing left to log to.
        }
      };
    },

    daemonCount: () => subscribers.size,

    /** Verifies and logs a relay report. Returns the reason on refusal. */
    report(env: unknown): { ok: true; report: RelayReport } | { ok: false; reason: string } {
      const verified = reportVerifier.verify(env);
      if (!verified.ok) {
        options.events.log(null, 'daemon.report_rejected', { reason: verified.reason });
        return { ok: false, reason: verified.reason };
      }
      let parsed: RelayReport;
      try {
        parsed = relayReportSchema.parse(JSON.parse(verified.body));
      } catch {
        return { ok: false, reason: 'malformed' };
      }
      options.events.log(parsed.sessionId, 'relay.changed', parsed);
      return { ok: true, report: parsed };
    },
  };
}

export type DaemonHub = ReturnType<typeof createDaemonHub>;
