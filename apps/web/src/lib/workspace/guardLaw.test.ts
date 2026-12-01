import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUARD_LAW, guardLawOf } from './guardLaw';

type Railings = { requiredAboveFallHeight: number; windowSill?: { upTo12m: number; above12m: number }; otherRailing?: { '1to12m': number; above12m: number }; defaultsFromSN?: { windowSill: [number, number]; otherRailing: [number, number]; threshold: number } };

describe('Absturzsicherung je Land (Dok. 94 §4)', () => {
  it('gleiche Höhen wie die Landesprofile des Generators (state-profiles.json, railings)', () => {
    const sp = JSON.parse(readFileSync(new URL('../../../../../packages/floorplan/src/data/state-profiles.json', import.meta.url), 'utf8')) as Record<string, Record<string, { value?: Railings } | undefined>>;
    for (const [land, law] of Object.entries(GUARD_LAW)) {
      const r = sp[land]?.railings?.value;
      expect(r, land).toBeTruthy();
      expect(law.minFall, land).toBe(r!.requiredAboveFallHeight);
      const sill = r!.windowSill ? [r!.windowSill.upTo12m, r!.windowSill.above12m] : r!.defaultsFromSN!.windowSill;
      const rail = r!.otherRailing ? [r!.otherRailing['1to12m'], r!.otherRailing.above12m] : r!.defaultsFromSN!.otherRailing;
      expect(law.sill, land).toEqual(sill);
      expect(law.railing, land).toEqual(rail);
    }
  });
  it('ohne Land die Musterbauordnung', () => {
    expect(guardLawOf(null)).toBe(GUARD_LAW.MBO);
    expect(guardLawOf('XX')).toBe(GUARD_LAW.MBO);
    expect(guardLawOf('BW').sill).toEqual([0.9, 0.9]);
  });
});
