// Reihenhaus mit Grundriss (unabhängige Paritätsprüfung 15.12.2026): Häuser je rund 6,25 m, EG Diele/WC/Küche/Wohnen, OG Zimmer/Bad/Flur
import { describe, expect, it } from 'vitest';
import { houseRow, houseWidths } from '../src/houseRooms.js';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { houseBlockLayouts } from '../src/houseRooms.js';

type P = { x: number; y: number };
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const area = (r: P[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

describe('Reihenhaus', () => {
  it('Hausbreiten', () => {
    expect(houseWidths(36).length).toBe(6);
    expect(houseWidths(8).length).toBe(1);
    expect(Math.min(...houseWidths(11))).toBeGreaterThanOrEqual(5);
  });
  for (const [L, D] of [[36, 10], [25, 9], [15, 12], [7.5, 10]] as const)
    for (const floor of [0, 1])
      it(`Reihe ${L} × ${D} m, Geschoss ${floor}`, () => {
        const quad = [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }];
        const lay = houseRow(quad, floor)!;
        expect(lay).not.toBeNull();
        const n = houseWidths(L).length;
        // Räume füllen die Reihe ohne Lücke und Überlappung
        expect(lay.rooms.reduce((s, r) => s + area(r.ring), 0)).toBeCloseTo(L * D, 3);
        // je Haus die Raumfolge
        const names = lay.rooms.map((r) => r.name);
        if (floor === 0) for (const k of ['Diele', 'WC', 'Küche', 'Wohnen/Essen', 'Treppe']) expect(names.filter((x) => x === k).length).toBe(n);
        else { expect(names.filter((x) => x === 'Bad').length).toBe(n); expect(names.filter((x) => x === 'Zimmer').length).toBeGreaterThanOrEqual(2 * n); }
        // Aufenthaltsräume mit Fenster und Möbeln
        for (const r of lay.rooms.filter((x) => ['WOHNEN', 'SCHLAFEN', 'ZIMMER'].includes(x.raumart ?? ''))) {
          expect(r.window).toBe(true);
          expect(lay.furniture.some((m) => inside(m.at, r.ring)), `${r.name} eingerichtet`).toBe(true);
        }
        // Kernausstattung je Raumart
        const need: Record<string, string[]> = { WC: ['wc'], KUECHE: ['kuechenzeile'], WOHNEN: ['esstisch', 'sofa'], BAD: ['dusche', 'wc', 'waschtisch'], SCHLAFEN: ['bett-doppel', 'kleiderschrank'], ZIMMER: ['bett-einzel', 'schreibtisch'] };
        for (const r of lay.rooms) for (const ty of need[r.raumart ?? ''] ?? []) expect(lay.furniture.some((m) => m.type === ty && inside(m.at, r.ring)), `${r.name}: ${ty}`).toBe(true);
        // jedes Möbel steht in einem Raum
        for (const m of lay.furniture) expect(lay.rooms.some((r) => inside(m.at, r.ring)), m.type).toBe(true);
        expect(lay.windows.length).toBeGreaterThanOrEqual(2 * n);
        expect(lay.walls.length).toBeGreaterThan(0);
      });
  it('Gebäude mit Nutzung Reihenhaus: Grundriss aus den Geschossflächen', () => {
    const poly = [[0, 0], [36, 0], [36, 10], [0, 10]].map(([x, y]) => ({ x: x!, y: y! }));
    const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 2 }, () => ({ height: 2.9, functionId: 'house' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
    const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
    const b = r.plotraObjects[0];
    for (const floor of [0, 1]) {
      const lays = houseBlockLayouts(b.detailing.meshDatas, floor, [0]);
      expect(lays.size).toBe(1);
      expect(lays.get(0)!.rooms.filter((x) => x.name === 'Treppe').length).toBe(6);
    }
  });
});
