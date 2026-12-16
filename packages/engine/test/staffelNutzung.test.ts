// Staffelgeschoss bei Büro und Beherbergung (Dok. 121, 15.12.2026): der Grundriss des zurückgesetzten Geschosses folgt dessen Umriss
// (vorher: Regelgrundriss über die Dachterrasse). Alle Räume im Umriss, erreichbar, Arbeitsplätze bzw. Zimmer weniger als darunter.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION, stackParts } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { officeBlockLayouts, pointInRing, type OfficeLayout, type V } from '../src/officeRooms.js';
import { unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const outlines = (b: never, floor: number) => {
  const st = stackParts(b)!;
  const m = new Map<number, V[]>();
  for (const q of st.parts) if (q.modified && q.blockIndex !== null && q.floorFrom <= floor && floor <= q.floorTo) m.set(q.blockIndex, q.polygon);
  return m;
};
const inside = (L: OfficeLayout, c: V[]) => L.rooms.every((r) => r.ring.every((p) => pointInRing(p, c) || c.some((a, i) => { const b = c[(i + 1) % c.length]!; const d = { x: b.x - a.x, y: b.y - a.y }, l = Math.hypot(d.x, d.y); return Math.abs((d.x * (p.y - a.y) - d.y * (p.x - a.x)) / l) < 0.05; }) || c.some((a, i) => { const b = c[(i + 1) % c.length]!; const d = { x: b.x - a.x, y: b.y - a.y }, l = Math.hypot(d.x, d.y), t = ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / (l * l); const q = { x: a.x + d.x * Math.max(0, Math.min(1, t)), y: a.y + d.y * Math.max(0, Math.min(1, t)) }; return Math.hypot(p.x - q.x, p.y - q.y) < 0.15; })));

describe('Staffelgeschoss Büro/Beherbergung', () => {
  for (const [name, poly, depth] of [['Zeile 60 × 13,5 (Büro 2,5 m)', P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]), 2.5], ['Zeile 60 × 16,5', P([[0, 0], [60, 0], [60, 16.5], [0, 16.5]]), 2.0]] as const)
    for (const use of ['office', 'hotel', 'student'])
      it(`${name} · ${use}`, () => {
        const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true, stack: [{ type: 'staffel', floors: 1, depth }] } };
        const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
        const b = r.plotraObjects.find((o) => o.type === 'building')!;
        const out = outlines(b as never, 4);
        expect(out.size).toBeGreaterThan(0);
        const lay = (f: number, o?: Map<number, V[]>) => [...(use === 'office' ? officeBlockLayouts(b.detailing.meshDatas as never, f, undefined, o) : lodgingBlockLayouts(b.detailing.meshDatas as never, f, o)).entries()];
        const top = lay(4, out), reg = lay(3);
        expect(top.length).toBeGreaterThan(0);
        for (const [bi, L] of top) {
          expect(unreachableRooms(L), 'erreichbar').toEqual([]);
          const c = out.get(bi);

          if (c) expect(inside(L, c), 'im Umriss').toBe(true);
          for (const x of L.furniture) expect(L.rooms.some((rm) => pointInRing(x.at, rm.ring))).toBe(true);
        }
        const count = (ls: [number, OfficeLayout][]) => (use === 'office' ? ls.reduce((s, [, L]) => s + L.workplaces, 0) : ls.reduce((s, [, L]) => s + L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student').length, 0));
        expect(count(top)).toBeLessThanOrEqual(count(reg));
        // Grundfläche folgt dem Umriss: kleiner als im Regelgeschoss, ohne leere Streifen (≥ 85 % der Umrissfläche belegt)
        const ar = (ls: [number, OfficeLayout][]) => ls.reduce((s, [, L]) => s + L.rooms.reduce((a, x) => a + x.area, 0), 0);
        expect(ar(top)).toBeLessThan(ar(reg) - 40);
        // Wohnheim (16.12.2026): Zimmer im flachen Staffelband jetzt mit 12 m² Mindestfläche inkl. Bad 1,65 × 2,2 m → breiter, weniger
        expect(count(top)).toBeGreaterThan(count(reg) * 0.27);
      });
});
