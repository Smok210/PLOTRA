import { describe, expect, it } from 'vitest';
import type { SlotContext } from '@/model';
import { NOISE_SLEEP_COST, QUIET_SIDE_FACTOR, noiseCost } from '@/rules';
import { makeProfileView, makeSlotContext3Zi } from '../../../../test/fixtures/builders';
import { NOISE_QUIET_TERM, patternSleepNoiseCost, sleepNoiseCost } from '../noise';
import { frameOf } from './frame';
import { unitParams } from './params';
import { roomEval } from './roomCost';

/** 3-Zi-Slot (G1) mit ruhiger Tagseite S und lauter Nordfassade, falls `quiet`, sonst nur laut. */
function ctxWithNoise(quiet: boolean): SlotContext {
  const c = makeSlotContext3Zi();
  return {
    ...c,
    labels: c.labels.map((l) => l.kind !== 'FACADE' ? l : l.side === 'N' ? { ...l, tags: ['noisy'] } : l.side === 'S' && quiet ? { ...l, tags: ['quiet'] } : l),
  };
}

/** Schlafraum 3,5 × 4,5 m an der Nordfassade (laut) des Musterrahmens. */
function bedroomCosts(quiet: boolean) {
  const f = frameOf(ctxWithNoise(quiet), 'pattern');
  const north = f.facades.find((l) => l.noise === 'loud');
  expect(north).toBeDefined();
  const n = north!;
  // Rahmenrichtung des Lärmrands: Raum innen an der Linie, 3,5 m entlang, 4,5 m tief
  const x0 = n.side === 'N' || n.side === 'S' ? n.lo : n.side === 'E' ? n.c - 4500 : n.c;
  const y0 = n.side === 'E' || n.side === 'W' ? n.lo : n.side === 'N' ? n.c - 4500 : n.c;
  const along = n.side === 'N' || n.side === 'S';
  const r = { x0, y0, x1: x0 + (along ? 3500 : 4500), y1: y0 + (along ? 4500 : 3500) };
  const ev = roomEval('SCHLAFEN', r, f, unitParams(makeProfileView('SN')), { zimmer: 3, partial: false, lenient: true });
  expect(ev.ok).toBe(true);
  return ev.ok ? ev.terms : {};
}

describe('UMW-L1 in der Musterableitung (roomEval)', () => {
  it('Schlafraum am Lärm bei ruhiger Fassade: einfache Stärke im Term noiseQuiet (keine Verdopplung)', () => {
    const t = bedroomCosts(true);
    expect(t[NOISE_QUIET_TERM]).toBeCloseTo(NOISE_SLEEP_COST.SCHLAFEN, 9);
    expect(t['acoustic'] ?? 0).toBeLessThan(NOISE_SLEEP_COST.SCHLAFEN);
  });

  it('ohne ruhige Fassade: gleiche Stärke im Term acoustic', () => {
    const t = bedroomCosts(false);
    expect(t[NOISE_QUIET_TERM]).toBeUndefined();
    expect(t['acoustic']).toBeGreaterThanOrEqual(NOISE_SLEEP_COST.SCHLAFEN);
  });

  it('Zonen-Suche verdoppelt bei ruhiger Fassade, die Musterableitung nicht', () => {
    expect(QUIET_SIDE_FACTOR).toBeGreaterThan(1);
    expect(sleepNoiseCost('SCHLAFEN', ['loud'], true)).toBe(noiseCost('SCHLAFEN', 'loud', true));
    expect(patternSleepNoiseCost('SCHLAFEN', ['quiet', 'loud'])).toBe(noiseCost('SCHLAFEN', 'loud', false));
    expect(patternSleepNoiseCost('ZIMMER', ['very_loud'])).toBe(noiseCost('ZIMMER', 'very_loud', false));
    // mit ruhiger Fassade: mäßig wie laut, aber ohne Verdopplung
    expect(patternSleepNoiseCost('SCHLAFEN', ['moderate'], true)).toBe(noiseCost('SCHLAFEN', 'loud', false));
    expect(patternSleepNoiseCost('SCHLAFEN', ['moderate'], false)).toBe(noiseCost('SCHLAFEN', 'moderate', false));
  });
});
