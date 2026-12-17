// Customer onboarding (the page the kiosk QR opens): the booth's live Fiber node, the channel from
// the demo custodial wallet to it, what the wallet can spend, the price and the session cap. Start.
import { useCallback, useState } from 'react';
import { Banner, Button, CopyButton, Icon, Label, Link, Skeleton, TopBar } from '../components/ui.tsx';
import { api, errorText, type KioskStatus } from '../lib/api.ts';
import { ckb, minutes, shortHex } from '../lib/format.ts';
import { saveStopToken, stopTokenFor } from '../lib/session.ts';
import { dataOf, useApi } from '../lib/useApi.ts';
import { navigate } from '../router.ts';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 border-b border-rule py-2.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-sm font-bold text-indigo uppercase">{label}</dt>
      <dd className="min-w-0 text-base">{children}</dd>
    </div>
  );
}

/** Why Start is not possible right now, in plain words; null when it is. */
export function startBlocker(s: KioskStatus): string | null {
  if (!s.kioskNode.reachable) return 'The booth’s Fiber node is not answering. Try again in a moment.';
  if (!s.customerWallet.reachable) return 'The demo wallet node is not answering. Try again in a moment.';
  if (!s.channel) return 'There is no payment channel from the demo wallet to this booth yet.';
  if (!s.channel.ready) return `The payment channel is not ready yet (state: ${s.channel.state}).`;
  if (BigInt(s.channel.spendableShannons) === 0n) return 'The demo wallet has nothing left to spend in this channel.';
  if (s.activeSession) return 'Someone is charging at this booth right now. It frees up when their session ends.';
  return null;
}

export function Onboard({ kioskId }: { kioskId: string }) {
  const load = useCallback((signal: AbortSignal) => api.kioskStatus(kioskId, signal), [kioskId]);
  const { state, reload } = useApi(load, 4_000);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const status = dataOf(state);

  async function start() {
    setStarting(true);
    setStartError(null);
    try {
      const s = await api.startSession(kioskId);
      saveStopToken(s.id, s.stopToken);
      navigate(`/s/${s.id}`);
    } catch (err) {
      setStartError(errorText(err));
      reload();
    } finally {
      setStarting(false);
    }
  }

  if (state.status === 'error' && !status) {
    return (
      <Page title="Charging booth">
        <Banner title="Cannot load this booth" action={<Button size="md" tone="quiet" onClick={reload}>Try again</Button>}>
          {errorText(state.error)}
        </Banner>
      </Page>
    );
  }
  if (!status) {
    return (
      <Page title="Charging booth">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="mt-4 h-40" />
        <Skeleton className="mt-4 h-16" />
      </Page>
    );
  }

  const blocker = startBlocker(status);
  const mine = status.activeSession && stopTokenFor(status.activeSession.id);
  const k = status.kiosk;

  return (
    <Page title={k.name}>
      {state.status === 'error' && <Banner tone="warn" title="Connection lost, showing the last known state">{errorText(state.error)}</Banner>}

      <div className="flex flex-wrap items-center gap-2">
        {k.isDemo && <Label tone="demo">Demo booth</Label>}
        <Label>Simulated meter</Label>
        <Label>Simulated relay</Label>
        <Label tone="live">{status.network}</Label>
      </div>
      <h1 className="mt-3 text-3xl leading-tight font-extrabold text-balance">Pay only for the energy you get</h1>
      <p className="mt-2 max-w-prose text-lg">
        This booth bills every {k.intervalS} seconds over a Fiber payment channel. Each interval is a small hold invoice that is
        paid before the outlet powers that interval, and every payment carries the meter reading.
      </p>

      <section aria-labelledby="price" className="mt-5 grid grid-cols-3 border-2 border-ink bg-paper">
        <h2 id="price" className="sr-only">Price and limits</h2>
        <div className="border-r-2 border-ink p-3">
          <p className="text-sm font-bold text-indigo uppercase">Price</p>
          <p className="tabular text-xl font-extrabold">{ckb(BigInt(k.tariffShannonsPerWh) * 1000n, 2)}</p>
          <p className="text-sm">CKB per kWh</p>
        </div>
        <div className="border-r-2 border-ink p-3">
          <p className="text-sm font-bold text-indigo uppercase">Session cap</p>
          <p className="tabular text-xl font-extrabold">{ckb(status.sessionCapShannons, 0)}</p>
          <p className="text-sm">CKB at most</p>
        </div>
        <div className="p-3">
          <p className="text-sm font-bold text-indigo uppercase">Time limit</p>
          <p className="tabular text-xl font-extrabold">{status.maxSessionSeconds ? minutes(status.maxSessionSeconds) : 'none'}</p>
          <p className="text-sm">per session</p>
        </div>
      </section>

      <section aria-labelledby="wallet" className="mt-5 border-2 border-indigo bg-indigo-wash p-4">
        <h2 id="wallet" className="flex items-center gap-2 text-xl font-extrabold">
          <Icon name="wallet" className="size-6 shrink-0" /> Your wallet in this demo
          <Label>Custodial demo</Label>
        </h2>
        <p className="mt-2 max-w-prose text-base">
          On this testnet demo you do not need to install anything. The payments come from a <strong>demo wallet that the booth
          operator runs for you</strong>: a second Fiber node with its own channel to the booth. It holds testnet CKB, not real
          money. In a real deployment your own Fiber wallet would pay, and the booth would never hold your keys.
        </p>
        <p className="mt-3 text-sm font-bold text-indigo uppercase">Available to spend</p>
        <p className="tabular text-4xl font-extrabold">
          {status.channel ? ckb(status.channel.spendableShannons, 2) : '—'}
          <span className="ml-2 text-xl">CKB</span>
        </p>
      </section>

      <section aria-labelledby="live" className="mt-5">
        <h2 id="live" className="flex items-center gap-2 text-xl font-extrabold">
          <Icon name="node" className="size-6 shrink-0" /> Live on the Fiber network
        </h2>
        <dl className="mt-1">
          <Row label="Booth node ID">
            {status.kioskNode.reachable ? (
              <span className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-sm break-all">{status.kioskNode.pubkey}</code>
                <CopyButton text={status.kioskNode.pubkey} />
              </span>
            ) : (
              <span className="font-semibold text-vermilion">Not answering: {status.kioskNode.error}</span>
            )}
          </Row>
          {status.kioskNode.reachable && (
            <Row label="Node software">
              fnn {status.kioskNode.version.split(' ')[0]} · {status.kioskNode.peers} peers
            </Row>
          )}
          <Row label="Channel">
            {status.channel ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className={`font-bold ${status.channel.ready ? 'text-leaf' : 'text-ink'}`}>{status.channel.state}</span>
                <code className="font-mono text-sm">{shortHex(status.channel.channelId, 8, 6)}</code>
              </span>
            ) : (
              <span className="font-semibold text-vermilion">{status.channelError ?? 'No channel to this booth'}</span>
            )}
          </Row>
          {status.channel && (
            <Row label="Channel balance">
              <span className="tabular">
                wallet {ckb(status.channel.customerBalanceShannons, 2)} CKB · booth {ckb(status.channel.kioskBalanceShannons, 4)} CKB
              </span>
            </Row>
          )}
          <Row label="Demo wallet node">
            {status.customerWallet.reachable ? (
              <code className="font-mono text-sm break-all">{shortHex(status.customerWallet.pubkey, 10, 8)}</code>
            ) : (
              <span className="font-semibold text-vermilion">Not answering</span>
            )}
          </Row>
        </dl>
      </section>

      <div className="sticky bottom-0 -mx-4 mt-6 border-t-2 border-ink bg-cloth px-4 py-4">
        {startError && (
          <div className="mb-3">
            <Banner title="Could not start">{startError}</Banner>
          </div>
        )}
        {mine && status.activeSession ? (
          <Button onClick={() => navigate(`/s/${status.activeSession!.id}`)}>
            Back to your session <Icon name="arrow" />
          </Button>
        ) : blocker ? (
          <>
            <p className="mb-3 text-base font-semibold">{blocker}</p>
            {status.activeSession ? (
              <Link href={`/s/${status.activeSession.id}`}>Watch the running session</Link>
            ) : (
              <Button size="md" tone="quiet" onClick={reload}>
                Check again
              </Button>
            )}
          </>
        ) : (
          <Button onClick={() => void start()} busy={starting}>
            <Icon name="bolt" /> {starting ? 'Starting…' : 'Start charging'}
          </Button>
        )}
      </div>
    </Page>
  );
}

function Page({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <TopBar title={title} />
      <main className="mx-auto max-w-2xl px-4 py-5">{children}</main>
    </>
  );
}
