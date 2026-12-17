// Shared building blocks: authored icons (one 2px stroke family), labels, buttons, banners, skeletons.
import type { ReactNode } from 'react';
import { onLinkClick } from '../router.ts';

type IconName = 'bolt' | 'check' | 'cross' | 'plug' | 'off' | 'link' | 'qr' | 'list' | 'shield' | 'copy' | 'download' | 'arrow' | 'wallet' | 'node';

const PATHS: Record<IconName, ReactNode> = {
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  check: <path d="m4 12 5 5L20 6" />,
  cross: <path d="M6 6l12 12M18 6 6 18" />,
  plug: <path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" />,
  off: (
    <>
      <path d="M12 3v9" />
      <path d="M6.3 7.3a8 8 0 1 0 11.4 0" />
    </>
  ),
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  qr: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  shield: <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" />,
  copy: <path d="M9 9h11v11H9zM5 15H4V4h11v1" />,
  download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  wallet: <path d="M4 7h15v12H4zM4 7l11-3v3M15 13h2" />,
  node: (
    <>
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="m8.3 11 7.4-3.8M8.3 13l7.4 3.8" />
    </>
  ),
};

export function Icon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      {PATHS[name]}
    </svg>
  );
}

/** Marks anything that is not live: simulated meter or relay, demo data, custodial demo wallet. */
export function Label({ children, tone = 'sim' }: { children: ReactNode; tone?: 'sim' | 'demo' | 'live' }) {
  const cls =
    tone === 'live'
      ? 'border-leaf text-leaf bg-leaf-wash'
      : tone === 'demo'
        ? 'border-ink text-ink bg-marigold-wash'
        : 'border-indigo text-indigo bg-paper';
  return (
    <span className={`inline-flex items-center gap-1 border-2 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase ${cls}`}>
      {children}
    </span>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  tone = 'primary',
  size = 'lg',
  type = 'button',
  busy,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'stop' | 'quiet';
  size?: 'lg' | 'md';
  type?: 'button' | 'submit';
  busy?: boolean;
}) {
  const tones = {
    primary: 'bg-indigo text-paper border-indigo hover:bg-indigo-deep active:bg-indigo-deep',
    stop: 'bg-vermilion text-paper border-vermilion hover:bg-vermilion-deep active:bg-vermilion-deep',
    quiet: 'bg-paper text-ink border-ink hover:bg-indigo-wash active:bg-indigo-wash',
  } as const;
  const sizes = { lg: 'min-h-16 px-6 text-xl', md: 'min-h-11 px-4 text-base' } as const;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`inline-flex w-full items-center justify-center gap-2 border-2 font-bold transition-colors duration-150 disabled:border-rule disabled:bg-rule disabled:text-ink-soft ${tones[tone]} ${sizes[size]}`}
    >
      {children}
    </button>
  );
}

export function Link({ href, children, className = '' }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} onClick={onLinkClick} className={`font-bold text-indigo underline hover:text-indigo-deep ${className}`}>
      {children}
    </a>
  );
}

/** A problem and what to do about it. */
export function Banner({ tone = 'error', title, children, action }: { tone?: 'error' | 'warn' | 'info'; title: string; children?: ReactNode; action?: ReactNode }) {
  const cls = tone === 'error' ? 'border-vermilion bg-vermilion-wash' : tone === 'warn' ? 'border-ink bg-marigold-wash' : 'border-indigo bg-indigo-wash';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`border-2 p-4 ${cls}`}>
      <p className="text-lg font-bold">{title}</p>
      {children && <div className="mt-1 text-base text-ink">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse bg-rule/60 ${className}`} />;
}

/** Indigo shell bar shared by every screen. */
export function TopBar({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="bg-indigo text-paper">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <a href="/" onClick={onLinkClick} className="flex shrink-0 items-center gap-2 no-underline" aria-label="KioskPulse home">
            <span className="repeat size-7" aria-hidden="true" />
            <span className="text-lg font-extrabold tracking-tight">KioskPulse</span>
          </a>
          <span className="line-clamp-2 text-base leading-snug font-semibold text-indigo-wash">{title}</span>
        </div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </header>
  );
}

/** A labelled figure: the label names it, the value carries it. */
export function Stat({ label, value, unit, note }: { label: string; value: ReactNode; unit?: string; note?: ReactNode }) {
  return (
    <div className="border-2 border-ink bg-paper px-3 py-2.5">
      <p className="text-sm font-bold text-indigo uppercase">{label}</p>
      <p className="tabular text-2xl leading-tight font-extrabold break-words sm:text-3xl">
        {value}
        {unit && <span className="ml-1 inline-block text-base font-bold sm:text-lg">{unit}</span>}
      </p>
      {note && <p className="mt-0.5 text-sm text-ink-soft">{note}</p>}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text)}
      className="inline-flex items-center gap-1 border-2 border-ink bg-paper px-2 py-1 text-sm font-bold hover:bg-indigo-wash"
      aria-label={`${label}: ${text}`}
    >
      <Icon name="copy" className="size-4" />
      {label}
    </button>
  );
}
