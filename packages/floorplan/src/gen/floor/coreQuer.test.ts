import { describe, expect, it } from 'vitest';
import type { BuildingParams } from '@/model';
import { makeProfileView } from '../../../test/fixtures/builders';
import { buildCoreBaustein } from './coreBaustein';

/** 5 Geschosse: oberster Fußboden 12 m ≤ 13 m → kein Aufzug gefordert → barrierefreier Aufzug */
const low: BuildingParams = { storeys: 5, storeyHeight: 3000, slabThickness: 250 };
/** 6 Geschosse: oberster Fußboden 15 m > 13 m → Aufzug für Krankentragen */
const high: BuildingParams = { storeys: 6, storeyHeight: 3000, slabThickness: 250 };

describe('Büro-Kerne (Vorgabe 12.11.2026)', () => {
  for (const state of ['SN', 'BY'] as const) {
    const P = makeProfileView(state);
    it(`${state} Querkern mit Krankentragen-Aufzug: 5,125 × 5,75 m (Podest 1,50 m, Nutzer 13.11.2026)`, () => {
      const b = buildCoreBaustein('stairQuer+lift', P, high, 'standard', true);
      expect([b.w, b.d]).toEqual([5125, 5750]);
      expect(b.flightWidth).toBe(1200);
      expect(b.lift).toEqual({ x0: 0, y0: 875, x1: 2000, y1: 4000 });
      expect(b.stair).toEqual({ x0: 2000, y0: 0, x1: 5125, y1: 4000 });
      expect(b.landing).toEqual({ x0: 0, y0: 4000, x1: 5125, y1: 5750 });
      expect(b.shafts).toEqual([{ x0: 0, y0: 0, x1: 2000, y1: 875 }]);
      expect(b.liftCar).toEqual([1100, 2100]);
      expect(b.needsFacade).toBe(true);
    });
    it(`${state} Querkern mit barrierefreiem Aufzug: 5,125 × 5,5 m`, () => {
      const b = buildCoreBaustein('stairQuer+lift', P, low, 'standard', true);
      expect([b.w, b.d]).toEqual([5125, 5500]);
      expect(b.lift).toEqual({ x0: 0, y0: 1250, x1: 2000, y1: 3750 });
      expect(b.stair).toEqual({ x0: 2000, y0: 0, x1: 5125, y1: 3750 });
      expect(b.landing).toEqual({ x0: 0, y0: 3750, x1: 5125, y1: 5500 });
      expect(b.liftCar).toEqual([1100, 1400]);
    });
    it(`${state} Längskern: 3,125 m an der Fassade, 8,0 m (barrierefrei) bzw. 8,625 m (Krankentrage) tief`, () => {
      const s = buildCoreBaustein('stairLaengs+lift', P, low, 'standard', true);
      expect([s.w, s.d]).toEqual([3125, 8000]);
      expect(s.stair).toEqual({ x0: 0, y0: 0, x1: 3125, y1: 3750 });
      expect(s.landing).toEqual({ x0: 0, y0: 3750, x1: 3125, y1: 5500 });
      expect(s.lift).toEqual({ x0: 0, y0: 5500, x1: 2250, y1: 8000 });
      expect(s.shafts).toEqual([{ x0: 2250, y0: 5500, x1: 3125, y1: 8000 }]);
      expect(s.liftCar).toEqual([1100, 1400]);
      const h = buildCoreBaustein('stairLaengs+lift', P, high, 'standard', true);
      expect([h.w, h.d]).toEqual([3125, 8625]);
      expect(h.liftCar).toEqual([1100, 2100]);
    });
    it(`${state} Eckkern: 6,75 m breit, Tiefe wie der Querkern, ohne Fassade, Stichflur neben der Treppe`, () => {
      const b = buildCoreBaustein('stairEck+lift', P, high, 'standard', true);
      expect([b.w, b.d]).toEqual([6750, 5750]);
      expect(b.stair).toEqual({ x0: 2000, y0: 0, x1: 5125, y1: 4000 });
      expect(b.landingExt).toEqual({ x0: 5125, y0: 0, x1: 6750, y1: 4000 });
      expect(b.needsFacade).toBe(false);
      expect(buildCoreBaustein('stairEck+lift', P, low, 'standard', true).d).toBe(5500);
    });
  }
  it('die bisherigen Kernarten bleiben unverändert', () => {
    const b = buildCoreBaustein('stair2+lift', makeProfileView('SN'), low, 'standard', true);
    expect([b.w, b.d]).toEqual([4375, 5000]);
    // Nutzer 28.11.2026: die Restfläche hinter dem Aufzug (Treppe tiefer als der Aufzug) ist der Installationsschacht
    expect(b.shafts).toEqual([{ x0: 2750, y0: 0, x1: 4375, y1: 750 }]);
    expect(b.flightWidth).toBe(1000);
    expect(b.liftCar).toEqual([1100, 2100]);
    const o = buildCoreBaustein('stair2+liftOpposite', makeProfileView('SN'), low, 'standard', true);
    expect([o.w, o.d]).toEqual([2750, 7750]);
  });
});
