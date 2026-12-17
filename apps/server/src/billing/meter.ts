// SIMULATED meter. There is no physical meter in this demo: power draw is generated around the
// kiosk's rated load with random jitter. A real meter would implement the same Meter interface.
//
// Billing model (prepaid intervals): at the start of each interval the meter reads the present
// power draw and allots the energy that load uses over the interval; that allotment is invoiced,
// and the relay powers the outlet for the interval only once the invoice is settled.

export interface MeterReading {
  /** Present power draw in watts. */
  powerW: number;
  /** Energy for the interval at that draw, in milli-watt-hours (integer). */
  energyMwh: number;
}

export interface Meter {
  readonly simulated: boolean;
  readInterval(intervalMs: number): MeterReading;
}

export interface SimulatedMeterOptions {
  /** Average load in watts, e.g. 30 W for a few phones on a solar booth. */
  ratedPowerW: number;
  /** Relative jitter, 0..1 (0.2 = ±20 %). */
  jitter?: number;
  /** Injected in tests for deterministic readings. */
  random?: () => number;
}

/** W × ms / 3600 = mWh. */
export function energyMwh(powerW: number, intervalMs: number): number {
  return Math.round((powerW * intervalMs) / 3600);
}

export function createSimulatedMeter(options: SimulatedMeterOptions): Meter {
  const jitter = options.jitter ?? 0.2;
  const random = options.random ?? Math.random;
  if (!(options.ratedPowerW > 0)) throw new RangeError('ratedPowerW must be positive');
  if (jitter < 0 || jitter >= 1) throw new RangeError('jitter must be in [0, 1)');
  return {
    simulated: true,
    readInterval(intervalMs) {
      if (!(intervalMs > 0)) throw new RangeError('intervalMs must be positive');
      const factor = 1 + jitter * (random() * 2 - 1);
      const powerW = Math.round(options.ratedPowerW * factor * 100) / 100;
      return { powerW, energyMwh: energyMwh(powerW, intervalMs) };
    },
  };
}
