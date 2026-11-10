import { describe, expect, it } from 'vitest';
import type { Room, Wall } from '@/model';
import { sDiele, sNassraeume, sNgf, sRoomTarget, sShaftCount, sUnitTarget, sZweiseitig, unitLight, wetClusters } from './matrix';

const room = (id: string, type: Room['type'], x0: number, y0: number, x1: number, y1: number): Room => ({
  id, type, axisRects: [{ x0, y0, x1, y1 }], areaNet: ((x1 - x0) * (y1 - y0)) / 1e6, habitable: type === 'SCHLAFEN' || type === 'WOHNEN',
} as unknown as Room);

describe('RFC 020 matrix figures', () => {
  it('Diele against the office target (≤ 6 m² up to 3 Zi, ≤ 8 m² from 4 Zi)', () => {
    expect(sDiele(6, '3Zi')).toBe(1);
    expect(sDiele(9, '3Zi')).toBeCloseTo(0.5, 9);
    expect(sDiele(8, '4Zi')).toBe(1);
    expect(sDiele(16, '4Zi')).toBe(0);
  });

  it('Zweiseitigkeit: durchgesteckt 1, über Eck 0,75, einseitig Süd/West 0,4, einseitig Nord 0', () => {
    expect(sZweiseitig(180, [0, 180])).toBe(1);
    expect(sZweiseitig(90, [90, 180])).toBe(0.75);
    expect(sZweiseitig(0, [180])).toBe(0.4);
    expect(sZweiseitig(0, [0])).toBe(0);
  });

  it('Belichtung: ≤ 4 m from the window 1, 4–6 m 0,6, beyond 0,2, a room without window 0', () => {
    // 3 m wide room, 8 m deep, window at the facade y = 0
    const r = room('r', 'SCHLAFEN', 0, 0, 3000, 8000);
    const wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 } } as Wall;
    const lit = unitLight([r], [{ roomId: 'r', center: { x: 1500, y: 0 }, roughWidth: 1000, wallId: 'w' }], new Map([['w', wall]]));
    expect(lit.s).toBeGreaterThan(0.6);
    expect(lit.s).toBeLessThan(0.85);
    const dark = unitLight([room('b', 'BAD', 0, 0, 2000, 2000)], [], new Map());
    expect(dark.s).toBe(0);
  });

  it('Schächte: adjoining wet rooms share one shaft', () => {
    const bad = room('b', 'BAD', 0, 0, 2000, 2000);
    const wc = room('w', 'WC', 2000, 0, 3000, 2000);
    const kue = room('k', 'KUECHE', 8000, 0, 10000, 3000);
    expect(wetClusters([bad, wc])).toBe(1);
    expect(wetClusters([bad, wc, kue])).toBe(2);
    expect(sShaftCount(1)).toBe(1);
    expect(sShaftCount(2)).toBeCloseTo(0.6, 9);
  });

  it('Raum- und Wohnungsgrößen with tolerance; NGF/BGF and wet rooms per 100 m² WF', () => {
    expect(sRoomTarget('SCHLAFEN', 15)).toBe(1);
    expect(sRoomTarget('SCHLAFEN', 27)).toBe(0);
    expect(sRoomTarget('ZIMMER', 8.8)).toBe(0);
    expect(sRoomTarget('WOHNEN', 40)).toBeNull();
    expect(sUnitTarget('3Zi', 85)).toBe(1);
    expect(sUnitTarget('3Zi', 97.75)).toBe(0);
    expect(sUnitTarget('4Zi', 108)).toBeCloseTo(1 - 3 / 15.75, 9);
    expect(sNgf(0.88)).toBe(1);
    expect(sNgf(0.8)).toBe(0);
    expect(sNassraeume(1.6)).toBe(1);
    expect(sNassraeume(3.2)).toBe(0);
  });
});
