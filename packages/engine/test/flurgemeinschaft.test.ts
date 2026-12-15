// Wohnheim als Flurgemeinschaft (Dok. 121, 15.12.2026): je Gruppe von bis zu 6 Zimmern eine Gruppenküche mit Esstisch, die Zimmer der
// Gruppe ohne eigene Pantry (Garderobe im Vorraum), barrierefreie Apartments behalten ihre Küche
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { pointInRing } from '../src/officeRooms.js';

const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
function layouts(poly: { x: number; y: number }[], group?: number) {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.0, functionId: 'student' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
  const b = r.plotraObjects.find((o) => o.type === 'building' && o.detailing.type === 'detailed');
  return [...lodgingBlockLayouts(b.detailing.meshDatas, 2, undefined, group ? { group } : undefined).values()];
}
const count = (Ls: ReturnType<typeof layouts>) => {
  let rooms = 0, kitchens = 0, pantries = 0, wardrobes = 0, findings = 0;
  for (const L of Ls) {
    findings += L.findings.length;
    for (const g of L.rooms.filter((x) => x.kind === 'student' && !x.name)) {
      rooms++;
      const unit = L.rooms.filter((x) => x.unit === g.unit);
      if (L.furniture.some((m) => m.type === 'kuechenzeile' && unit.some((u) => pointInRing(m.at, u.ring)))) pantries++;
      if (L.furniture.some((m) => m.type === 'kleiderschrank' && unit.some((u) => pointInRing(m.at, u.ring)))) wardrobes++;
    }
    kitchens += L.rooms.filter((x) => x.kind === 'common' && L.furniture.some((m) => m.type === 'kuechenzeile' && pointInRing(m.at, x.ring)) && L.furniture.some((m) => m.type === 'esstisch' && pointInRing(m.at, x.ring))).length;
  }
  return { rooms, kitchens, pantries, wardrobes, findings };
};

describe('Wohnheim Flurgemeinschaft', () => {
  for (const [name, poly] of [['Zeile 48 × 14', R([[0, 0], [48, 0], [48, 14], [0, 14]])], ['Winkel', R([[0, 0], [50, 0], [50, 14], [14, 14], [14, 40], [0, 40]])]] as const)
    it(name, () => {
      const base = count(layouts(poly));
      const grp = count(layouts(poly, 6));
      console.log(name, JSON.stringify(base), JSON.stringify(grp));
      // je höchstens 6 Zimmer eine Gruppenküche mit Küchenzeile und Esstisch
      expect(grp.kitchens).toBeGreaterThanOrEqual(Math.ceil(grp.rooms / 6.5));
      expect(grp.kitchens).toBeGreaterThan(base.kitchens);
      // Regelzimmer ohne Pantry, jedes Zimmer mit Schrank; höchstens ein Zimmer je Küche weniger als die Apartment-Variante
      expect(grp.pantries).toBeLessThan(base.pantries + 1);
      expect(grp.wardrobes).toBe(grp.rooms);
      expect(grp.rooms).toBeGreaterThanOrEqual(base.rooms - (grp.kitchens - base.kitchens));
      expect(grp.findings).toBe(0);
    }, 600_000);
});
