import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { GRID_MM, type PrecheckResult } from '@/model';
import { containsRect, intersects } from '@/geom';
import { buildCoreBaustein, coreKindsFor, stairDims } from './coreBaustein';

const b5 = makeGenInput('G1-Z2-25x13').building;
const b6 = makeGenInput('G5-PH-22x22').building;
const onGrid = (x: number) => x % GRID_MM === 0;

describe('buildCoreBaustein', () => {
  it('stair2 SN: 18 risers, run 2,24 m, landing 1,50 (§ 34 Abs. 7 SächsBO) ⇒ 2,75 × 5,00', () => {
    const P = makeProfileView('SN');
    const st = stairDims(P, 3000);
    expect(st.risers).toBe(18);
    expect(st.run).toBe(2240);
    const cb = buildCoreBaustein('stair2', P, b5, 'standard');
    expect([cb.w, cb.d]).toEqual([2750, 5000]);
    expect(cb.flightWidth).toBe(1000);
    expect(cb.stair).toEqual({ x0: 0, y0: 0, x1: 2750, y1: 3500 });
    expect(cb.landing).toEqual({ x0: 0, y0: 3500, x1: 2750, y1: 5000 });
    expect(cb.lift).toBeUndefined();
    expect(cb.needsFacade).toBe(true);
    expect(cb.refs).toContain('A-16');
    expect(cb.refs.some((r) => r.includes('SächsBO'))).toBe(true);
  });

  it('stair2 BY: no landing duty ⇒ landing = door + reveals (1,125)', () => {
    const cb = buildCoreBaustein('stair2', makeProfileView('BY'), b5, 'standard');
    expect(cb.landing.y1 - cb.landing.y0).toBe(1125);
  });

  it('BF mode ⇒ landing ≥ 1,50', () => {
    const cb = buildCoreBaustein('stair2', makeProfileView('BY', 'BF'), b5, 'BF');
    expect(cb.landing.y1 - cb.landing.y0).toBe(1500);
  });

  it('lift kinds carry the stretcher car 1,10 × 2,10 and stay inside the footprint', () => {
    const P = makeProfileView('SN');
    for (const kind of ['stair2+lift', 'stair2+liftInEye', 'stair2+liftOpposite', 'stairPunkthaus'] as const) {
      const cb = buildCoreBaustein(kind, P, b6, 'standard');
      expect(cb.liftCar).toEqual([1100, 2100]);
      const box = { x0: 0, y0: 0, x1: cb.w, y1: cb.d };
      for (const r of [cb.stair, cb.landing, cb.lift!]) expect(containsRect(box, r)).toBe(true);
      expect(intersects(cb.lift!, cb.landing)).toBe(false);
      for (const v of [cb.w, cb.d, cb.stair.x1, cb.stair.y1, cb.landing.y0, cb.landing.y1]) expect(onGrid(v)).toBe(true);
    }
  });

  it('stair2+liftInEye: Schacht zwischen den Läufen, Zwischenpodest an der Rückwand hinter ihm', () => {
    const P = makeProfileView('SN');
    const cb = buildCoreBaustein('stair2+liftInEye', P, b6, 'standard');
    const st = stairDims(P, b6.storeyHeight);
    const l = cb.lift!;
    expect(l.y0).toBeGreaterThanOrEqual(st.coreWall + cb.flightWidth); // nicht im Zwischenpodest
    expect(l.y1).toBe(cb.landing.y0); // Tür zum Geschosspodest
    expect(l.x0).toBeGreaterThanOrEqual(cb.flightWidth); // nicht in einem Lauf
    expect(l.x1).toBeLessThanOrEqual(cb.w - cb.flightWidth);
    expect(cb.tread).toBe(st.tread);
  });

  it('stairPunkthaus: landing hall fits two entries on each side; inside core with smoke vent', () => {
    const cb = buildCoreBaustein('stairPunkthaus', makeProfileView('SN'), b6, 'standard');
    expect(cb.landing.y1 - cb.landing.y0).toBeGreaterThanOrEqual(2250);
    expect(cb.needsFacade).toBe(false);
    expect(cb.smokeVentTop).toBe(true);
  });

  it('stairLaubengang: landing at the facade side (gallery), no lift below 13 m', () => {
    const cb = buildCoreBaustein('stairLaubengang', makeProfileView('SN'), makeGenInput('G3-LG-40x11').building, 'standard');
    expect(cb.landing.y0).toBe(0);
    expect(cb.landing.y1).toBe(1500);
    expect(cb.lift).toBeUndefined();
  });
});

describe('coreKindsFor', () => {
  const pre = (liftRequired: boolean) => ({ liftRequired } as PrecheckResult);
  it('lift mandatory ⇒ only kinds with lift', () => {
    expect(coreKindsFor(pre(true), 'Zweispaenner')).toEqual(['stair2+lift', 'stair2+liftInEye', 'stair2+liftOpposite']);
    expect(coreKindsFor(pre(false), 'Zweispaenner')).toEqual(['stair2']);
    expect(coreKindsFor(pre(true), 'Punkthaus')).toEqual(['stairPunkthaus']);
    expect(coreKindsFor(pre(false), 'Laubengang')).toEqual(['stairLaubengang']);
    expect(coreKindsFor(pre(true), 'Laubengang')).toEqual(['stairLaubengang', 'stairLaubengang+liftOutside']);
    expect(coreKindsFor(pre(false), 'Mittelgang')).toEqual(['stair2']); // RFC 022 Giebelspänner
  });
});
