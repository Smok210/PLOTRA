// Parken und Bestand (Nutzer 01.12.2026): gezeichnete Parkplätze in der Zone bleiben frei (keine Gebäude, keine weiteren
// Stellplätze, keine Bäume darauf), oberirdische Stellplätze liegen nicht unter stehenbleibenden Bestandsgebäuden.
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { generateOnParcel } from '../src/index.js';
import { buildingSolid } from '../src/abstandScenario.js';
import { makeZone, rect } from './helpers.js';

type P = { x: number; y: number };
function overlapArea(a: P[], b: P[]): number {
  const r = (q: P[]) => [q.map((v) => [v.x, v.y] as [number, number])];
  let area = 0;
  for (const pg of polygonClipping.intersection(r(a), r(b)))
    for (const [k, ring] of pg.entries()) {
      let s = 0;
      for (let i = 0; i + 1 < ring.length; i++) s += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
      area += (k === 0 ? 1 : -1) * Math.abs(s / 2);
    }
  return area;
}
const world = (o: any): P[] => o.footprint.polygon.map((p: P) => ({ x: p.x + o.transformation.position.x, y: p.y + o.transformation.position.y }));
const inputs = { plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 1, setbackRules: { enabled: false } } as any;
const zone = makeZone(rect(90, 70));

describe('gezeichnete Parkplätze und Bestand beim Generieren', () => {
  it('hält einen gezeichneten Parkplatz frei', () => {
    const drawnPoly = [{ x: -45, y: -35 }, { x: -15, y: -35 }, { x: -15, y: -15 }, { x: -45, y: -15 }];
    const drawn = { id: 'drawn', type: 'parking', footprint: { type: 'polygon', polygon: drawnPoly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: false, isVisible: true, type: 'ground-parking', name: 'Parking 1', areaPerParkingSpot: 25, drawn: true } };
    for (const seed of [1, 2, 3]) {
      const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [drawn as any], seed });
      expect(r.success).toBe(true);
      const buildings = r.plotraObjects.filter((o) => o.type === 'building');
      expect(buildings.length).toBeGreaterThan(0);
      for (const b of buildings) for (const part of buildingSolid(b as any)?.parts ?? []) expect(overlapArea(part.quad, drawnPoly)).toBeLessThan(0.5);
      for (const p of r.plotraObjects.filter((o) => o.type === 'parking' && o.properties.type === 'ground-parking')) expect(overlapArea(world(p), drawnPoly)).toBeLessThan(0.5);
    }
  });
  it('legt oberirdische Stellplätze nicht unter ein Bestandsgebäude', () => {
    const box = [{ x: 20, y: -30 }, { x: 34, y: -30 }, { x: 34, y: -18 }, { x: 20, y: -18 }];
    // L-förmig, schräg und mit mehr als vier Ecken wie ein LoD2-Bestand (vorher nur die ersten vier Ecken als Rechteck gewertet)
    const lShape = [{ x: 12, y: -6 }, { x: 20, y: -17 }, { x: 22, y: -20 }, { x: 28, y: -29 }, { x: 40, y: -21 }, { x: 31, y: -8 }, { x: 27, y: -11 }, { x: 23, y: 3 }];
    for (const house of [box, lShape])
    for (const seed of [1, 2, 3]) {
      const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: [{ id: 'h', polygon: house, height: 9 }] as any, seed });
      for (const p of r.plotraObjects.filter((o) => o.type === 'parking' && o.properties.type === 'ground-parking')) expect(overlapArea(world(p), house)).toBeLessThan(0.5);
    }
  });
});
