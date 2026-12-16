/**
 * Ringteilung (Dok. 124, 16.12.2026): Hotel-/Wohnheim-Vielecke mit Zentralkern als lückenlose Zerlegung statt zusammengesetzter Riegel
 * (Nutzer: „Lücken und Löcher an den Ecken … aus mehreren Riegeln zusammengebastelt“).
 */
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';

type P = { x: number; y: number };
const mm = (r: readonly P[]): [number, number][][] => [r.map((q) => [Math.round(q.x * 1e3) / 1e3, Math.round(q.y * 1e3) / 1e3] as [number, number])];
const area = (r: readonly P[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
const ccw = (r: P[]) => (r.reduce((t, a, i) => { const b = r[(i + 1) % r.length]!; return t + a.x * b.y - b.x * a.y; }, 0) < 0 ? [...r].reverse() : r);
const FORMS: Record<string, P[]> = {
  'Fünfeck 454 m²': [{ x: 16.2, y: 4.1 }, { x: 5.7, y: 13 }, { x: -10.3, y: 9.5 }, { x: -8.1, y: -8.2 }, { x: 4.3, y: -13.1 }],
  'Fünfeck spitz 479 m²': [{"x":13,"y":-1.1},{"x":1.3,"y":10.5},{"x":-13.7,"y":12.4},{"x":-13.7,"y":-13.8},{"x":5.3,"y":-8.8}],
};
function building(poly: P[], use: string) {
  const p = ccw(poly);
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: p }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.0, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: p } } } as never) as { plotraObjects: { detailing: { type: string; meshDatas: never[] } }[] };
  return r.plotraObjects.find((o) => o.detailing?.type === 'detailed')!;
}

describe('Ringteilung Vieleck mit Zentralkern', () => {
  for (const [name, poly] of Object.entries(FORMS))
    for (const use of ['hotel', 'student'] as const)
      it(`${name} ${use}`, () => {
        const b = building(poly, use);
        const lays = lodgingBlockLayouts(b.detailing.meshDatas, 2);
        // ein Grundriss für das ganze Geschoss, keine Befunde
        expect(lays.size).toBe(1);
        const L = [...lays.values()][0]!;
        expect(L.findings).toEqual([]);
        // keine Überdeckung von Räumen
        let ov = 0;
        for (let i = 0; i < L.rooms.length; i++)
          for (let j = i + 1; j < L.rooms.length; j++)
            for (const p of polygonClipping.intersection([L.rooms[i]!.ring.map((q) => [q.x, q.y] as [number, number])], [L.rooms[j]!.ring.map((q) => [q.x, q.y] as [number, number])])) ov += area(p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
        expect(ov).toBeLessThan(0.05);
        // lückenlos: Räume + Kern füllen den Umriss (konvexe Hülle der Räume = Fassade), ohne weitere Löcher als den Kern
        const pts = L.rooms.flatMap((r) => r.ring).sort((p, q) => p.x - q.x || p.y - q.y);
        const half = (ps: P[]) => ps.reduce<P[]>((h, p) => { while (h.length >= 2 && (h[h.length - 1]!.x - h[h.length - 2]!.x) * (p.y - h[h.length - 2]!.y) - (h[h.length - 1]!.y - h[h.length - 2]!.y) * (p.x - h[h.length - 2]!.x) <= 0) h.pop(); h.push(p); return h; }, []);
        const hull = [...half(pts).slice(0, -1), ...half([...pts].reverse()).slice(0, -1)];
        const u = polygonClipping.union(...L.rooms.map((r) => mm(r.ring)));
        const holes = u.flatMap((poly) => poly.slice(1)).map((h) => area(h.slice(0, -1).map(([x, y]) => ({ x, y })))).filter((x) => x > 0.01);
        expect(holes.length, 'nur der Kern als Loch').toBe(1);
        const sum = L.rooms.reduce((t, r) => t + area(r.ring), 0);
        expect(Math.abs(sum + holes[0]! - area(hull))).toBeLessThan(0.1);
        // Flur zusammenhängend, jedes Zimmer mit eigenem Bad
        const corr = L.rooms.filter((r) => r.kind === 'corridor');
        expect(polygonClipping.union(...corr.map((r) => mm(r.ring))).length).toBe(1);
        const guests = L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student');
        expect(guests.length).toBeGreaterThanOrEqual(11);
        for (const g of guests) expect(L.rooms.some((r) => r.kind === 'bath' && r.unit === g.unit)).toBe(true);
      });
});
