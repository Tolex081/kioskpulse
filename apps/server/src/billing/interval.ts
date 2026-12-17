// Pricing and spend limits for one interval.

/** Shannons for an energy amount at a tariff in shannons per Wh, rounded up (the kiosk never under-bills). */
export function amountForEnergy(energyMwh: number, tariffShannonsPerWh: bigint): bigint {
  if (!Number.isInteger(energyMwh) || energyMwh < 0) throw new RangeError('energyMwh must be a non-negative integer');
  if (tariffShannonsPerWh <= 0n) throw new RangeError('tariff must be positive');
  const milli = BigInt(energyMwh) * tariffShannonsPerWh;
  return (milli + 999n) / 1000n;
}

/** The smallest of the configured caps: kiosk's own, global SESSION_MAX_SHANNONS, and the customer's request. */
export function sessionCap(kioskMax: bigint, globalMax: bigint, requested?: bigint): bigint {
  let cap = kioskMax < globalMax ? kioskMax : globalMax;
  if (requested !== undefined && requested < cap) cap = requested;
  return cap;
}

export type SpendDecision =
  | { ok: true }
  | { ok: false; reason: 'session_cap' | 'channel_balance' | 'zero_amount'; detail: string };

export interface SpendCheck {
  amount: bigint;
  /** Shannons already settled in this session. */
  spent: bigint;
  cap: bigint;
  /** What the payer can still send over the channel right now (its local_balance minus TLCs in flight). */
  channelAvailable: bigint;
}

/** Refuses an invoice that would pass the session cap or the channel's spendable balance. */
export function checkSpend(c: SpendCheck): SpendDecision {
  if (c.amount <= 0n) return { ok: false, reason: 'zero_amount', detail: 'interval amount is zero' };
  if (c.spent + c.amount > c.cap) {
    return { ok: false, reason: 'session_cap', detail: `spent ${c.spent} + ${c.amount} would pass the cap of ${c.cap} shannons` };
  }
  if (c.amount > c.channelAvailable) {
    return {
      ok: false,
      reason: 'channel_balance',
      detail: `interval needs ${c.amount} shannons, channel has ${c.channelAvailable} spendable`,
    };
  }
  return { ok: true };
}
