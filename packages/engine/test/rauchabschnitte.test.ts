// Rauchabschnitte im notwendigen Flur (MBO §36 Abs. 4, Dok. 123 §2, 15.12.2026): kein Flurabschnitt länger als 30 m (+2 m Ausweichen
// vor Zimmertüren); an jeder Teilung eine Rauchschutztür über die Flurbreite. Büro und Beherbergung.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { officeBlockLayouts, pointInRing as pip, SMOKE_SECTION_MAX, type OfficeLayout } from '../src/officeRooms.js';
import { unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const R = (w: number, h: number) => P([[0, 0], [w, 0], [w, h], [0, h]]);
const regen = (poly: { x: number; y: number }[], use: string) => {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
  return r.plotraObjects.filter((o) => o.type === 'building');
};
const longSide = (ring: { x: number; y: number }[]) => Math.max(...ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length]!.x - p.x, ring[(i + 1) % ring.length]!.y - p.y)));

const check = (lays: OfficeLayout[]) => {
  let smoke = 0;
  for (const L of lays) {
    for (const r of L.rooms.filter((x) => x.kind === 'corridor' && x.ring.length === 4)) expect(longSide(r.ring), 'Flurabschnitt').toBeLessThanOrEqual(SMOKE_SECTION_MAX + 2.01);
    smoke += L.doors.filter((d) => d.smoke).length;
    for (const d of L.doors.filter((x) => x.smoke)) expect(d.width).toBeGreaterThanOrEqual(0.9);
    // keine Wand quer im Flur ohne Tür: jede Innenwand zwischen zwei Flurflächen trägt eine Rauchschutztür
    for (const w of L.walls.filter((x) => x.kind === 'innen')) {
      const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }, L2 = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), n = { x: -(w.b.y - w.a.y) / L2 * 0.3, y: (w.b.x - w.a.x) / L2 * 0.3 };
      const inC = (p: { x: number; y: number }) => L.rooms.some((r) => r.kind === 'corridor' && pip(p, r.ring));
      if (inC({ x: m.x + n.x, y: m.y + n.y }) && inC({ x: m.x - n.x, y: m.y - n.y })) expect(L.doors.some((d) => d.smoke && Math.hypot(d.at.x - m.x, d.at.y - m.y) < L2 / 2 + 0.1), 'Wand quer im Flur ohne Tür').toBe(true);
    }
    expect(unreachableRooms(L)).toEqual([]);
  }
  return smoke;
};

describe('Rauchabschnitte', () => {
  it('Bürozeile 90 × 13,5 m: Mittelflur in Abschnitte ≤ 30 m geteilt', () => {
    const lays = regen(R(90, 13.5), 'office').flatMap((b) => [...officeBlockLayouts(b.detailing.meshDatas as never, 1).values()]);
    expect(lays.length).toBeGreaterThan(0);
    const n = check(lays);
    console.log('Büro 90 m: Rauchschutztüren', n);
  });
  it('Bürozeile 60 × 16,2 m', () => {
    check(regen(R(60, 16.2), 'office').flatMap((b) => [...officeBlockLayouts(b.detailing.meshDatas as never, 1).values()]));
  });
  for (const use of ['hotel', 'student'])
    it(`${use} 90 × 16,5 m`, () => {
      const n = check(regen(R(90, 16.5), use).flatMap((b) => [...lodgingBlockLayouts(b.detailing.meshDatas as never, 1).values()]));
      console.log(use, '90 m: Rauchschutztüren', n);
    });
});
