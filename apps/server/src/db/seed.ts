// DEMO DATA, seeded on purpose and labelled as demo (is_demo = 1).
// One solar charging booth with a demo tariff. Amounts are small so the testnet channel lasts:
// at ~30 W and 0.01 CKB per Wh, one 5 s interval costs about 0.0004 CKB and an hour about 3 CKB.
import type { NewKiosk, Repo } from './repo.ts';

export const DEMO_KIOSK_ID = 'demo-solar-booth-1';

export function demoKiosk(intervalS: number): NewKiosk {
  return {
    id: DEMO_KIOSK_ID,
    name: 'Demo solar charging booth (demo data)',
    kind: 'solar_booth',
    tariffShannonsPerWh: 1_000_000n, // 0.01 CKB per Wh (demo tariff)
    ratedPowerW: 30, // a few phones charging; the meter is SIMULATED around this load
    intervalS,
    maxSessionShannons: 1_000_000_000n, // 10 CKB per session (demo cap)
    isDemo: true,
  };
}

/** Inserts or refreshes the demo kiosk. Idempotent; never touches non-demo kiosks. */
export function seedDemoData(repo: Repo, intervalS: number): void {
  repo.upsertKiosk(demoKiosk(intervalS));
}
