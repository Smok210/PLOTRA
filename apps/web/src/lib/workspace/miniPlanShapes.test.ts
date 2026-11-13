import { describe, expect, it } from 'vitest';
import type { PlotraObject } from '../types';
import { buildingPolygon, mergedBuildings, multiPolygonPath } from './miniPlanShapes';

const line = (id: string, points: { x: number; y: number }[], width = 10, position = { x: 0, y: 0 }) =>
  ({ id, type: 'building', footprint: { type: 'polyline', points, width, alignment: 'center' }, transformation: { position, rotation: 0 }, detailing: { type: 'volume' } }) as unknown as PlotraObject;
const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone' } } as unknown as PlotraObject;

const area = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);

describe('Mini-Grundriss: verschnittene Baukörper', () => {
  it('vereinigt aneinanderstoßende Gebäude zu einer Fläche ohne Trennlinie', () => {
    // zwei Riegel 0–20 und 20–40 (Breite 10) stoßen bei x = 20 aneinander
    const mp = mergedBuildings([line('a', [{ x: 0, y: 0 }, { x: 20, y: 0 }]), line('b', [{ x: 20, y: 0 }, { x: 40, y: 0 }]), zone]);
    expect(mp).toHaveLength(1);
    expect(mp[0]).toHaveLength(1);
    expect(area(mp[0][0])).toBeCloseTo(400, 6);
    // kein Punkt auf der Stoßfuge x = 20 – die Trennlinie ist weg
    expect(mp[0][0].some(([x]) => Math.abs(x - 20) < 1e-6)).toBe(false);
  });

  it('getrennte Gebäude bleiben getrennte Flächen; Zonen zählen nicht', () => {
    const mp = mergedBuildings([line('a', [{ x: 0, y: 0 }, { x: 20, y: 0 }]), line('b', [{ x: 0, y: 0 }, { x: 20, y: 0 }], 10, { x: 0, y: 30 }), zone]);
    expect(mp).toHaveLength(2);
  });

  it('geschlossener Ring (O) behält den Hof als Loch', () => {
    const o = line('o', [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }, { x: 0, y: 0 }]);
    const p = buildingPolygon(o)!;
    expect(p).toHaveLength(2);
    expect(area(p[0])).toBeCloseTo(50 * 50, 6);
    expect(area(p[1])).toBeCloseTo(30 * 30, 6);
    const mp = mergedBuildings([o]);
    expect(mp).toHaveLength(1);
    expect(mp[0]).toHaveLength(2);
    expect(multiPolygonPath(mp).match(/M/g)).toHaveLength(2);
  });

  it('ohne Gebäude leer', () => {
    expect(mergedBuildings([zone])).toEqual([]);
  });
});
