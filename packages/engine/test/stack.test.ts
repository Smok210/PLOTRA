import { describe, expect, it } from 'vitest';
import { assembleBuilding } from '../src/building.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import { buildingSolid } from '../src/abstandScenario.js';
import { checkSetbacks, setbackAreas } from '../src/abstand.js';
import { polygonArea } from '../src/geometry.js';
import { buildingTotals } from '../src/statistics.js';
import { edgeCompass, stackOps, stackParts, type StackOp } from '../src/stack.js';
import type { Building } from '../src/types.js';

// Baukörper 20 × 12 m (Polygon, lokale Koordinaten um den Ursprung), 5 Geschosse à 3 m
const box = (stack: StackOp[], rotation = 0): Building => ({
  id: 'b1',
  type: 'building',
  footprint: { type: 'polygon', polygon: [{ x: -10, y: -6 }, { x: 10, y: -6 }, { x: 10, y: 6 }, { x: -10, y: 6 }] },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0 }, rotation },
  properties: { isLocked: false, isVisible: true, stack },
});

describe('Geschossstapel (Dok. 68)', () => {
  it('ohne Operationen kein Stapel, ungültige Einträge entfallen', () => {
    expect(stackParts(box([]))).toBeNull();
    expect(stackOps({ properties: { stack: [{ type: 'staffel', floors: 0, depth: 2 }, { type: 'quatsch' }, { type: 'ruecksprung', fromFloor: 2, depth: 1.5 }] } })).toEqual([{ type: 'ruecksprung', fromFloor: 2, depth: 1.5, sides: undefined }]);
  });

  it('Staffelgeschoss rundum: oberstes Geschoss 16 × 8 m, BGF entsprechend', () => {
    const b = box([{ type: 'staffel', floors: 1, depth: 2 }]);
    const s = stackParts(b)!;
    expect(s.parts).toHaveLength(2);
    expect(s.parts[0]).toMatchObject({ floorFrom: 0, floorTo: 3, z0: 0, z1: 12, modified: false });
    expect(s.parts[1]).toMatchObject({ floorFrom: 4, floorTo: 4, z0: 12, z1: 15, modified: true });
    expect(polygonArea(s.parts[1].polygon)).toBeCloseTo(128, 3);
    const t = buildingTotals(b);
    expect(t.gfa).toBeCloseTo(4 * 240 + 128, 3);
    expect(t.footprint).toBeCloseTo(240, 3);
    // Fassade: 4 Geschosse am Grundumriss (64 m × 12 m) + Staffel (48 m × 3 m)
    expect(t.facade).toBeCloseTo(64 * 12 + 48 * 3, 3);
  });

  it('Seitenwahl nach Himmelsrichtung, abhängig von der Drehung des Objekts', () => {
    const south = stackParts(box([{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }]))!;
    const top = south.parts[1].polygon;
    expect(polygonArea(top)).toBeCloseTo(20 * 10, 3);
    expect(Math.min(...top.map((p) => p.y))).toBeCloseTo(-4, 3);
    // um 90° gedreht: die lokale Südkante (y = −6) zeigt nach Osten
    expect(edgeCompass({ x: -10, y: -6 }, { x: 10, y: -6 }, 90)).toBe('E');
    const rotated = stackParts(box([{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }], 90))!;
    // jetzt springt die lokale Kante x = −10 (Außennormale −x, um 90° gedreht: −y = Süden) zurück
    expect(Math.min(...rotated.parts[1].polygon.map((p) => p.x))).toBeCloseTo(-8, 3);
    expect(Math.max(...rotated.parts[1].polygon.map((p) => p.x))).toBeCloseTo(10, 3);
  });

  it('Rücksprung und Auskragung wirken ab ihrem Geschoss und addieren sich', () => {
    const s = stackParts(box([{ type: 'auskragung', fromFloor: 1, depth: 1, sides: ['N'] }, { type: 'staffel', floors: 1, depth: 3, sides: ['N'] }]))!;
    const area = (k: number) => polygonArea(s.parts.find((p) => p.floorFrom <= k && k <= p.floorTo)!.polygon);
    expect(area(0)).toBeCloseTo(240, 3);
    expect(area(2)).toBeCloseTo(20 * 13, 3);
    expect(area(4)).toBeCloseTo(20 * 10, 3);
  });

  it('Drehung: jedes Geschoss um den Schwerpunkt weiter gedreht, Fläche bleibt', () => {
    const s = stackParts(box([{ type: 'drehung', degPerFloor: 6 }]))!;
    expect(s.parts).toHaveLength(5);
    expect(s.parts[0].modified).toBe(false);
    for (const p of s.parts) expect(polygonArea(p.polygon)).toBeCloseTo(240, 3);
    // Geschoss 4: 24° gedreht – die Ecke (10, 6) liegt woanders
    const c = s.parts[4].polygon;
    expect(c.some((p) => Math.abs(p.x - 10) < 0.01 && Math.abs(p.y - 6) < 0.01)).toBe(false);
  });

  it('zu tiefer Rücksprung: Umriss bleibt, Warnung', () => {
    const s = stackParts(box([{ type: 'staffel', floors: 1, depth: 7 }]))!;
    expect(s.parts).toHaveLength(1);
    expect(s.warnings.length).toBe(1);
  });

  it('Abstandsflächen: die Staffelwand bekommt ihre eigene Abstandsfläche mit voller Höhe', () => {
    const solid = buildingSolid(box([{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }]))!;
    expect(solid.parts).toHaveLength(2);
    const areas = setbackAreas([solid], { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 });
    const southWalls = areas.filter((a) => a.normal.y < -0.9);
    // Südwand unten (H 12) und zurückgesetzte Staffelwand (H 15) – beide vorhanden
    expect(southWalls.map((a) => Math.round(a.height)).sort()).toEqual([12, 15]);
    const stf = southWalls.find((a) => Math.round(a.height) === 15)!;
    expect(stf.depth).toBeCloseTo(6, 3);
    expect(Math.min(...stf.polygon.map((p) => p.y))).toBeCloseTo(-4 - 6, 3);
  });

  it('Abstandsfläche der Staffelwand über dem eigenen Dach ist kein Konflikt', () => {
    const solid = buildingSolid(box([{ type: 'staffel', floors: 1, depth: 2 }]))!;
    const plot = { polygon: [{ x: -40, y: -40 }, { x: 40, y: -40 }, { x: 40, y: 40 }, { x: -40, y: 40 }] };
    const res = checkSetbacks([solid], plot, { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 });
    expect(res.violations).toBe(0);
    expect(res.areas.filter((a) => a.base === 12)).toHaveLength(4);
  });

  it('gedrehte Geschosse und Auskragung erzeugen keine Konflikte mit dem eigenen Gebäude', () => {
    const plot = { polygon: [{ x: -40, y: -40 }, { x: 40, y: -40 }, { x: 40, y: 40 }, { x: -40, y: 40 }] };
    const rules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };
    for (const stack of [[{ type: 'drehung', degPerFloor: 3 }], [{ type: 'staffel', floors: 1, depth: 2 }, { type: 'drehung', degPerFloor: 3, fromFloor: 1 }], [{ type: 'auskragung', fromFloor: 2, depth: 1.5 }]] as StackOp[][]) {
      const res = checkSetbacks([buildingSolid(box(stack))!], plot, rules);
      expect(res.violations).toBe(0);
    }
  });

  it('ohne Stapel bleiben die Abstandsflächen wie bisher', () => {
    const solid = buildingSolid(box([]))!;
    expect(solid.parts).toHaveLength(1);
    expect(solid.parts[0].base).toBeUndefined();
  });

  it('detailliertes Gebäude: veränderte Geschosse ohne Wohnungen, Fuge zwischen Abschnitten bleibt stehen', () => {
    const a = assembleBuilding({
      id: 'd',
      points: [{ x: 0, y: 0 }, { x: 60, y: 0 }],
      width: 12,
      blocks: [
        { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], typologyId: 'AO4_a', startGable: true, endGable: false, corner: false, numberOfFloors: 5 },
        { centerline: [{ x: 30, y: 0 }, { x: 60, y: 0 }], typologyId: 'AO4_a', startGable: false, endGable: true, corner: false, numberOfFloors: 5 },
      ],
      firstFloorHeight: 3,
      floorHeight: 3,
      targetUnitDistribution: {} as any,
      cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    }).building;
    const plain = buildingTotals(a);
    a.properties = { ...a.properties, stack: [{ type: 'staffel', floors: 1, depth: 2 }] };
    const s = stackParts(a)!;
    expect(s.firstModified.get(0)).toBe(4);
    expect(s.firstModified.get(1)).toBe(4);
    // Gebäude zentriert, Fuge bei x = 0: der Staffelumriss von Abschnitt 0 reicht bis zur Fuge, am Giebel um 2 m zurück
    const top0 = s.parts.find((p) => p.blockIndex === 0 && p.modified)!.polygon;
    expect(Math.max(...top0.map((p) => p.x))).toBeCloseTo(0, 2);
    expect(Math.min(...top0.map((p) => p.x))).toBeCloseTo(-28, 2);
    const stacked = buildingTotals(a);
    expect(plain.units).toBeGreaterThan(0);
    expect(stacked.units).toBeLessThan(plain.units);
    // BGF: oberstes Geschoss jetzt 2 × (28 × 8) und die Treppenkerne, die über den Staffelumriss hinausragen (Dok. 118: die Treppe
    // läuft bis ins Staffelgeschoss durch)
    const coreOut = s.parts.filter((p) => p.modified).reduce((x, p) => x + polygonArea(p.polygon), 0) - 2 * 28 * 8;
    expect(coreOut).toBeGreaterThan(0);
    expect(coreOut).toBeLessThan(2 * 40);
    expect(stacked.gfa).toBeCloseTo((plain.gfa * 4) / 5 + 2 * 28 * 8 + coreOut, 0);
    // Drehung: beide Abschnitte drehen um den gemeinsamen Schwerpunkt, die Fuge bleibt deckungsgleich
    a.properties = { ...a.properties, stack: [{ type: 'drehung', degPerFloor: 10 }] };
    const tw = stackParts(a)!;
    const f4 = (bi: number) => tw.parts.find((p) => p.blockIndex === bi && p.floorFrom === 4)!.polygon;
    const joint0 = f4(0).filter((p) => f4(1).some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6));
    expect(joint0.length).toBe(2);
  });
});
