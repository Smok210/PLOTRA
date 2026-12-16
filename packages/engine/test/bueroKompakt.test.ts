/**
 * Bürokörper kompakt (Nutzer 15.12.2026): A/V stark gewichtet, kein Wohn-Punkthaus als Bürohaus – das Büro-Punkthaus ist ein großes
 * Rechteck 40,50 × 24,30 m mit innenliegendem Kern.
 */
import { describe, expect, it } from 'vitest';
import { computeStatistics, generateOnParcel } from '../src/index.js';
import { envelopeRatio, OFFICE_POINT } from '../src/layout.js';
import { makeZone } from './helpers.js';

const R = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const POINT_ONLY = { pointHouseBuildings: true, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const gen = (Z: { x: number; y: number }[], use: string, extra: Record<string, unknown> = {}) =>
  generateOnParcel({ generativeZone: makeZone(Z), inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 8, maxHeight: 100, use, ...extra } as never, plotraObjects: [], seed: 3 })
    .plotraObjects.filter((o) => o.type === 'building');
/** A/V aus Fassadenfläche + 2 × Grundfläche je Bauvolumen (BGF × 3,6 m) */
const av = (objs: unknown[]) => {
  const s = computeStatistics(objs as never);
  const g = (n: string) => s.find((x) => x.name === n)?.value ?? 0;
  return (g('FACADE_AREA') + 2 * g('FOOTPRINT_AREA')) / (g('GFA') * 3.6);
};

describe('Bürokörper kompakt (A/V)', () => {
  it('Hülle je Volumen: ein großer Körper schlägt drei kleine', () => {
    const one = { buildings: [{ shape: 'point', points: [{ x: 0, y: 0 }, { x: 40.5, y: 0 }], closed: false, width: 24.3, blocks: [], parts: [], perFloor: 984 }] };
    const three = { buildings: [0, 1, 2].map(() => ({ shape: 'point', points: [{ x: 0, y: 0 }, { x: 19, y: 0 }], closed: false, width: 18, blocks: [], parts: [], perFloor: 342 })) };
    const h = { firstFloorHeight: 4.5, floorHeight: 3.75 };
    expect(envelopeRatio(one as never, [6], h)).toBeLessThan(envelopeRatio(three as never, [6, 6, 6], h));
  });
  for (const [name, Z] of [['120 × 90', R(120, 90)], ['160 × 110', R(160, 110)]] as const) {
    it(`${name}: Büro-Punkthäuser sind große Rechtecke, weniger und kompakter als Wohnhäuser`, () => {
      const office = gen(Z, 'office', POINT_ONLY), flats = gen(Z, 'apartments', POINT_ONLY);
      expect(office.length).toBeLessThan(flats.length);
      for (const b of office) {
        const s = computeStatistics([b] as never);
        const gfa = s.find((x) => x.name === 'GFA')!.value, fp = s.find((x) => x.name === 'FOOTPRINT_AREA')!.value;
        expect(fp).toBeGreaterThan(OFFICE_POINT.length * OFFICE_POINT.width * 0.9);
        expect(gfa / fp).toBeGreaterThanOrEqual(3);
      }
      expect(av(office)).toBeLessThan(av(flats) - 0.05);
    });
    it(`${name}: alle Formen – Büro kompakter als Wohnen`, () => {
      expect(av(gen(Z, 'office'))).toBeLessThan(av(gen(Z, 'apartments')));
    });
  }
  // Lichthof-Bürohaus (Dok. 121, 15.12.2026): Außenmaß = 2 × Tiefe + Hof 12–24 m – kein Blockrand-Ring mit Innenhof von 40 m
  for (const [w, h] of [[70, 60], [90, 70], [60, 60]] as const)
    it(`${w} × ${h}: Ring im Büro ist ein Atriumhaus mit Lichthof 12–24 m`, () => {
      const objs = gen(R(w, h), 'office', { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, targetFloorAreaRatio: 1.2, averageNumberOfFloorsMin: 2, averageNumberOfFloorsMax: 4 }) as unknown as { footprint: { points: { x: number; y: number }[]; width: number } }[];
      expect(objs.length).toBeGreaterThan(0);
      for (const b of objs) {
        const xs = b.footprint.points.map((p) => p.x), ys = b.footprint.points.map((p) => p.y);
        // Mittellinie des Rings: lichter Hof = Mittelmaß − Tiefe
        for (const d of [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]) {
          expect(d - b.footprint.width).toBeGreaterThanOrEqual(12 - 0.2);
          expect(d - b.footprint.width).toBeLessThanOrEqual(24 + 0.2);
        }
      }
    });
});
