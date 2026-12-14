import { describe, expect, it } from 'vitest';
import type { PlotraObject } from '../types';
import { orphanedGarages } from './garageOrphans';

const sq = (id: string, type: string, x: number, y: number, w: number, h: number, props: Record<string, unknown> = {}) =>
  ({
    id,
    type,
    footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] },
    transformation: { position: { x, y }, rotation: 0 },
    properties: { isLocked: false, isVisible: true, ...props }
  }) as unknown as PlotraObject;

describe('Tiefgarage mit dem letzten Gebäude löschen (Nutzer 14.12.2026)', () => {
  const tg = sq('tg', 'parking', 0, 0, 40, 20, { type: 'underground-parking' });
  const surface = sq('p', 'parking', 0, 0, 40, 20, { type: 'parking' });
  const a = sq('a', 'building', 5, 5, 12, 10);
  const b = sq('b', 'building', 22, 5, 12, 10);
  const far = sq('far', 'building', 100, 100, 10, 10);

  it('einziges Gebäude auf der Garage: Garage geht mit, ebenerdige Stellplätze bleiben', () => {
    expect(orphanedGarages([tg, surface, a, far], new Set(['a']))).toEqual(['tg']);
  });
  it('steht noch ein Gebäude darauf, bleibt die Garage', () => {
    expect(orphanedGarages([tg, a, b], new Set(['a']))).toEqual([]);
    expect(orphanedGarages([tg, a, b], new Set(['a', 'b']))).toEqual(['tg']);
  });
  it('Gebäude ohne Bezug zur Garage und gesperrte Garagen bleiben unberührt', () => {
    expect(orphanedGarages([tg, a, far], new Set(['far']))).toEqual([]);
    const locked = sq('tg2', 'parking', 0, 0, 40, 20, { type: 'underground-parking', isLocked: true });
    expect(orphanedGarages([locked, a], new Set(['a']))).toEqual([]);
  });
});
