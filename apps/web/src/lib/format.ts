// Display helpers. Amounts arrive as decimal shannon strings (1 CKB = 100,000,000 shannons) and are
// formatted with bigint arithmetic so no precision is lost.

const SHANNONS_PER_CKB = 100_000_000n;

/** "40000" shannons → "0.0004". Keeps at least `minDecimals` and trims trailing zeros beyond that. */
export function ckb(shannons: string | bigint, minDecimals = 4): string {
  const v = typeof shannons === 'bigint' ? shannons : BigInt(shannons);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / SHANNONS_PER_CKB;
  let frac = (abs % SHANNONS_PER_CKB).toString().padStart(8, '0');
  while (frac.length > minDecimals && frac.endsWith('0')) frac = frac.slice(0, -1);
  const wholeStr = whole.toLocaleString('en-US');
  return `${neg ? '-' : ''}${wholeStr}${frac.length > 0 ? `.${frac}` : ''}`;
}

/** Milli-watt-hours → watt-hours with two decimals: 1271 → "1.27". */
export function wh(mwh: number, decimals = 2): string {
  return (mwh / 1000).toFixed(decimals);
}

/** 0x-prefixed hex shortened for display: "0x9f3c…a1d2". */
export function shortHex(hex: string, head = 6, tail = 4): string {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length <= head + tail + 1) return hex;
  return `${hex.startsWith('0x') ? '0x' : ''}${h.slice(0, head)}…${h.slice(-tail)}`;
}

/** Whole seconds as "m:ss". */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A whole-minute duration for people: 600 → "10 min", 90 → "1:30 min". */
export function minutes(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return s % 60 === 0 ? `${s / 60} min` : `${clock(s)} min`;
}

/** Unix ms → local "HH:MM:SS". */
export function timeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { hour12: false });
}

/** Why a session ended, in plain words for the customer. */
export function stopReasonText(reason: string | null): string {
  switch (reason) {
    case null:
      return 'Still running.';
    case 'customer_stop':
      return 'You stopped charging.';
    case 'time_limit':
      return 'The demo time limit was reached, so the booth stopped by itself.';
    case 'cap_reached':
      return 'The session spending cap was reached.';
    case 'channel_balance_low':
      return 'The wallet ran out of spendable balance in the channel.';
    case 'payment_late':
      return 'A payment did not arrive in time, so the outlet was switched off.';
    case 'payment_failed':
      return 'A payment failed, so the outlet was switched off.';
    case 'channel_not_ready':
      return 'The payment channel was not ready.';
    case 'rate_limited':
      return 'Too many invoices in a short time; the session was stopped for safety.';
    case 'server_restarted':
      return 'The kiosk server restarted during the session. Only paid intervals were charged.';
    case 'server_shutdown':
      return 'The kiosk server was shut down. Only paid intervals were charged.';
    case 'internal_error':
      return 'The kiosk hit an error and stopped. Only paid intervals were charged.';
    default:
      return `Stopped (${reason}).`;
  }
}
