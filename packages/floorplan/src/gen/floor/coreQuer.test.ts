import { describe, expect, it } from 'vitest';
import type { BuildingParams } from '@/model';
import { makeProfileView } from '../../../test/fixtures/builders';
import { buildCoreBaustein } from './coreBaustein';

const building: BuildingParams = { storeys: 5, storeyHeight: 3000, slabThickness: 250 };

describe("Kernart 'stairQuer+lift' (Büro-Vorgabe 12.11.2026)", () => {
  for (const state of ['SN', 'BY'] as const) {
    it(`${state}: 5,125 m an der Fassade × 6,0 m tief, Aufzug links, Treppe rechts, Podest davor`, () => {
      const b = buildCoreBaustein('stairQuer+lift', makeProfileView(state), building, 'standard', true);
      expect([b.w, b.d]).toEqual([5125, 6000]);
      expect(b.flightWidth).toBe(1200);
      expect(b.lift).toEqual({ x0: 0, y0: 875, x1: 2000, y1: 4000 });
      expect(b.stair).toEqual({ x0: 2000, y0: 0, x1: 5125, y1: 4000 });
      expect(b.landing).toEqual({ x0: 0, y0: 4000, x1: 5125, y1: 6000 });
      expect(b.shafts).toEqual([{ x0: 0, y0: 0, x1: 2000, y1: 875 }]);
      expect(b.liftCar).toEqual([1100, 2100]);
      expect(b.needsFacade).toBe(true);
      for (const v of [b.w, b.d, b.lift!.y0, b.stair.x0]) expect(v % 125).toBe(0);
    });
  }
  it('die bisherigen Kernarten bleiben unverändert', () => {
    const b = buildCoreBaustein('stair2+lift', makeProfileView('SN'), building, 'standard', true);
    expect([b.w, b.d]).toEqual([4375, 5000]);
    expect(b.shafts).toEqual([]);
    expect(b.flightWidth).toBe(1000);
  });
});
