/**
 * Selbstblockade des Baukörper-Generators (19.11.2026, Cotta, Flurstück 536 + Zufahrtsstreifen): mit Abstandsflächen
 * blieb die Zone fast leer, obwohl Platz war. Drei Ursachen, je ein Test:
 *  1. die 6 m breite Ausbuchtung der Zone (Zufahrt) ließ das Einrücken entarten → removeEars
 *  2. Punkthäuser wurden nur gierig von den Ecken her gesetzt → Reihen-Packung
 *  3. je Höhenstufe wurde nur das bestbewertete Layout geprüft, und zwar mit überstehenden Rechtecken statt der
 *     gehrten Baukörper → Phantomverstöße an schiefen Ecken verwarfen das größte Layout
 */
import { describe, expect, it } from 'vitest';
import { polygonArea, polygonInside, removeEars, type V } from '../src/geometry.js';
import { generateOnParcel } from '../src/index.js';
import { makeZone, run } from './helpers.js';

// Zone in Zonenkoordinaten: rund 137 × 53 m, links abgeschrägt, oben eine 6 × 6 m große Ausbuchtung (Zufahrt zur Straße)
const COTTA: V[] = [
  { x: -68.446, y: 26.563 },
  { x: -68.539, y: -26.59 },
  { x: 63.03, y: -26.602 },
  { x: 68.539, y: 13.122 },
  { x: 16.845, y: 16.657 },
  { x: 17.202, y: 22.436 },
  { x: 11.19, y: 22.829 },
  { x: 10.793, y: 16.726 },
  { x: -36.319, y: 19.398 },
  { x: -42.373, y: 26.602 },
];
const SETBACKS = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };
const ONLY_POINT = { pointHouseBuildings: true, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const ALL = { pointHouseBuildings: true, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true };
const FIVE = { averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5, maxHeight: 20, targetFloorAreaRatio: 2.1 };

describe('Selbstblockade des Generators', () => {
  it('removeEars schneidet die schmale Ausbuchtung ab, bleibt in der Zone und lässt breite Flügel stehen', () => {
    const cut = removeEars(COTTA, 15);
    expect(cut.length).toBe(8);
    expect(polygonInside(cut, COTTA, 0.01)).toBe(true);
    expect(polygonArea(COTTA) - polygonArea(cut)).toBeLessThan(60);
    // L-förmige Zone: der 20 m breite Flügel ist keine Ausbuchtung
    const L: V[] = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 50 }, { x: 0, y: 50 }];
    expect(removeEars(L, 15).length).toBe(6);
    // Rechteck: unverändert
    expect(removeEars([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }], 15).length).toBe(4);
  });

  it('Punkthäuser, 5 Geschosse: vier Häuser statt zwei, und die Meldung nennt Typologie und Geschosse als Grund', () => {
    const r = run(COTTA, { ...SETBACKS, ...ONLY_POINT, ...FIVE }, { rotation: 68.87 });
    expect(r.buildings.length).toBe(4);
    expect(r.far).toBeGreaterThan(1.05);
    const msgs = r.result.messages.map((m) => m.message);
    expect(msgs.some((m) => /still violate/.test(m))).toBe(false);
    expect(msgs.some((m) => /^The target FAR cannot be reached with the selected typologies and storeys on this zone: about [\d.]+ without Abstandsflächen, [\d.]+ with them\.$/.test(m))).toBe(true);
  });

  it('alle Typologien, 5 Geschosse: das große U ohne Abstandsflächen-Verstoß (vorher GFZ 1,4 mit Verstößen)', () => {
    const r = run(COTTA, { ...SETBACKS, ...ALL, ...FIVE }, { rotation: 68.87 });
    expect(r.result.messages.some((m) => /still violate/.test(m.message))).toBe(false);
    expect(r.far).toBeGreaterThan(1.55);
  });

  it('Überbauung wirkt, sobald das Ziel erreichbar ist: wenig → weniger Grundfläche und mehr Geschosse', () => {
    const band = { ...SETBACKS, ...ALL, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 25, targetFloorAreaRatio: 1.5, contextHeights: false };
    const low = run(COTTA, { ...band, coverage: 0 }, { rotation: 68.87 });
    const high = run(COTTA, { ...band, coverage: 1 }, { rotation: 68.87 });
    const maxFloors = (x: typeof low) => Math.max(...x.buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : [0])));
    expect(maxFloors(low)).toBeGreaterThan(maxFloors(high));
    for (const x of [low, high]) expect(Math.abs(x.far - 1.5)).toBeLessThan(0.15);
  });

  it('Tiefgarage: kein Abbruch der Generierung, wenn polygon-clipping an fast gleichen Punkten scheitert („Unable to find segment … in SweepLine tree“)', () => {
    const inputs = { ...SETBACKS, pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5, maxHeight: 20, targetFloorAreaRatio: 1.4, plannedParking: true, parkingSolution: ['undergroundParking' as const], targetParkingRatio: 1 };
    let garages = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const zone = makeZone(COTTA, 68.87);
      const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed: seed * 7919, variation: 0.12 });
      expect(r.success).toBe(true);
      if (r.plotraObjects.some((o) => o.type === 'parking')) garages++;
    }
    expect(garages).toBeGreaterThanOrEqual(10);
  });
});
