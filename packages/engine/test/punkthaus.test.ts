/**
 * Punkthaus (17.11.2026): die Windmühle um den innenliegenden Kern steht am Eckkern mit Stichflur (6,75 m breit) – am Querkern
 * (5,125 m) hätte die Wohnung hinter Treppe und Aufzug keinen Eingang. Typ je Feld nach Fläche.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import type { Building, DetailedDetailing, Zone } from '../src/types.js';
import type { Teilung } from '../src/floorplan.js';

const zone = {
  id: 'zone-punkt', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 15 }, { x: -15, y: 15 }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
} as unknown as Zone;
const halfHalf = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 50 }, { name: '2-bed', percentage: 50 }, { name: '3-bed', percentage: 0 }, { name: '4-bed', percentage: 0 }] };

function pointTeilung(variant: 'pointHouse17m' | 'pointHouse18m'): Teilung {
  const res = generateOnParcel({
    generativeZone: zone, plotraObjects: [], seed: 1,
    inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: true, pointHouseVariant: variant, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5, targetUnitDistribution: halfHalf },
  } as never);
  const b = res.plotraObjects.filter((o) => o.type === 'building') as Building[];
  expect(b.length).toBe(1);
  const blocks = (b[0].detailing as DetailedDetailing).blocks;
  expect(blocks.length).toBe(1);
  const t = (blocks[0] as unknown as { teilung?: Teilung }).teilung;
  expect(t).toBeTruthy();
  return t as Teilung;
}
const bbox = (pts: { x: number; y: number }[]) => ({ x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) });

describe('Punkthaus: Teilung mit Eckkern und Stichflur', () => {
  for (const variant of ['pointHouse17m', 'pointHouse18m'] as const) {
    it(`${variant}: ein Kern 6,75 m breit innen, vier Felder, je Feld eine ganze Kernseite, größere Typen in den größeren Feldern`, () => {
      const t = pointTeilung(variant);
      expect(t.cores.length).toBe(1);
      expect(t.fields.length).toBe(4);
      const c = bbox(t.cores[0].rect);
      const dims = [c.x1 - c.x0, c.y1 - c.y0].sort((a, b) => a - b);
      expect(dims[1]).toBeCloseTo(6.75, 3);
      // Windmühle: jedes Feld liegt an genau einer Kernseite, über deren ganze Länge
      const sides = new Set<string>();
      const fields = t.fields.map((f) => {
        expect(f.rects.length).toBe(1);
        const r = bbox(f.rects[0]);
        const eq = (a: number, b: number) => Math.abs(a - b) < 1e-6;
        const side = eq(r.y1, c.y0) && r.x0 <= c.x0 + 1e-6 && r.x1 >= c.x1 - 1e-6 ? 'S'
          : eq(r.y0, c.y1) && r.x0 <= c.x0 + 1e-6 && r.x1 >= c.x1 - 1e-6 ? 'N'
          : eq(r.x1, c.x0) && r.y0 <= c.y0 + 1e-6 && r.y1 >= c.y1 - 1e-6 ? 'W'
          : eq(r.x0, c.x1) && r.y0 <= c.y0 + 1e-6 && r.y1 >= c.y1 - 1e-6 ? 'E' : '-';
        sides.add(side);
        return { type: f.unitType, area: (r.x1 - r.x0) * (r.y1 - r.y0), nominal: f.nominalAreaM2 };
      });
      expect([...sides].sort()).toEqual(['E', 'N', 'S', 'W']);
      // Typ nach Fläche: kein kleineres Feld trägt einen größeren Typ als ein größeres Feld
      for (const a of fields) for (const b of fields) if (a.area > b.area + 1e-6) expect(a.nominal).toBeGreaterThanOrEqual(b.nominal);
    });
  }
});
