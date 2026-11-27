import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildingStoreyLevels, easeSpacing, levelsFrom, singleStorey, sliceByStorey, sliceSlab, splitSegmentsByStorey, storeyAt, storeyLift } from './explode';
import type { BuildingObject } from '../types';

/** Quader 10 × h × 10 (nicht indiziert) */
function box(h: number, y0 = 0): Float32Array {
  const g = new THREE.BoxGeometry(10, h, 10).toNonIndexed();
  g.translate(5, y0 + h / 2, 5);
  return g.getAttribute('position').array as Float32Array;
}
const yRange = (a: ArrayLike<number>) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < a.length; i += 3) (lo = Math.min(lo, a[i]!)), (hi = Math.max(hi, a[i]!));
  return [lo, hi];
};
/** Volumen eines geschlossenen Netzes (Divergenzsatz) – prüft, dass die Deckel den Körper schließen */
function volume(a: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 8 < a.length; i += 9) {
    const p = new THREE.Vector3(a[i], a[i + 1], a[i + 2]);
    const q = new THREE.Vector3(a[i + 3], a[i + 4], a[i + 5]);
    const r = new THREE.Vector3(a[i + 6], a[i + 7], a[i + 8]);
    v += p.dot(q.cross(r)) / 6;
  }
  return Math.abs(v);
}

const basic = (heights: number[]): BuildingObject =>
  ({
    id: 'b',
    type: 'building',
    footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] },
    detailing: { type: 'basic', floors: heights.map((h) => ({ height: h, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: {}
  }) as unknown as BuildingObject;

describe('Geschossgrenzen', () => {
  it('basic: Grenzen aus den Geschosshöhen', () => {
    const lv = buildingStoreyLevels(basic([4, 3, 3])).get(-1)!;
    expect(lv.z).toEqual([0, 4, 7, 10]);
    expect(lv.base).toBe(0);
  });

  it('volume: gleich hohe Geschosse zu etwa 3 m', () => {
    const b = { ...basic([3]), detailing: { type: 'volume', height: 12, functionId: 'apartments' } } as unknown as BuildingObject;
    expect(buildingStoreyLevels(b).get(-1)!.z).toEqual([0, 3, 6, 9, 12]);
  });

  it('detailed: je Abschnitt, Sockelabschnitte zählen ab ihrer Höhe weiter; −1 = höchster Abschnitt', () => {
    const bl = (n: number, zOffset = 0) => ({ centerline: [], numberOfFloors: n, firstFloorHeight: 4, floorHeight: 3, zOffset, floorFunctionIds: [], typologyId: '', variantId: '', floorsBelowLevelZero: 0, isFlipped: null, isMirrored: null });
    const b = { ...basic([3]), footprint: { type: 'polyline', points: [], width: 12 }, detailing: { type: 'detailed', blocks: [bl(3), bl(2, 7)] } } as unknown as BuildingObject;
    const lvs = buildingStoreyLevels(b);
    expect(lvs.get(0)!.z).toEqual([0, 4, 7, 10]);
    expect(lvs.get(1)!.z).toEqual([7, 11, 14]);
    expect(lvs.get(1)!.base).toBe(2); // round(7 / 3)
    expect(lvs.get(-1)).toBe(lvs.get(1)); // Oberkante 14 > 10
  });
});

describe('Geschoss einer Höhe und Anhebung', () => {
  const lv = levelsFrom(0, [4, 3, 3]);
  it('storeyAt klemmt unten und oben (Dach → oberstes Geschoss)', () => {
    expect(storeyAt(lv, -1)).toBe(0);
    expect(storeyAt(lv, 0)).toBe(0);
    expect(storeyAt(lv, 3.99)).toBe(0);
    expect(storeyAt(lv, 4)).toBe(1);
    expect(storeyAt(lv, 8)).toBe(2);
    expect(storeyAt(lv, 25)).toBe(2);
  });
  it('Anhebung = (Basis + Index) × Abstand', () => {
    expect(storeyLift(lv, 0, 5)).toBe(0);
    expect(storeyLift(lv, 2, 5)).toBe(10);
    expect(storeyLift({ ...lv, base: 2 }, 1, 2.5)).toBe(7.5);
  });
  it('singleStorey: Geschossblock ja, durchgehender Körper nein', () => {
    expect(singleStorey(lv, 4, 7)).toBe(1);
    expect(singleStorey(lv, 0, 10)).toBeNull();
  });
});

describe('Linien nach Geschossen', () => {
  const lv = levelsFrom(0, [3, 3]);
  it('senkrechte Kante wird an der Grenze geteilt, waagrechte Grenzkante gehört beiden Geschossen', () => {
    const m = splitSegmentsByStorey([0, 0, 0, 0, 6, 0, /* Grenze */ 0, 3, 0, 10, 3, 0, /* Dachkante */ 0, 6, 0, 10, 6, 0], lv);
    expect(m.get(0)).toEqual([0, 0, 0, 0, 3, 0, 0, 3, 0, 10, 3, 0]);
    expect(m.get(1)).toEqual([0, 3, 0, 0, 6, 0, 0, 3, 0, 10, 3, 0, 0, 6, 0, 10, 6, 0]);
  });
});

describe('Körper geschossweise schneiden', () => {
  it('Schicht mit Deckeln ist geschlossen (Volumen stimmt)', () => {
    const part = sliceSlab(box(9), 3, 6, true)!;
    expect(yRange(part)).toEqual([3, 6]);
    expect(volume(part)).toBeCloseTo(300, 3);
  });

  it('offene Netze (Wandschicht) ohne Deckel', () => {
    const closed = sliceSlab(box(9), 3, 6, true)!;
    const open = sliceSlab(box(9), 3, 6, false)!;
    expect(open.length).toBeLessThan(closed.length);
  });

  it('Innenhof bleibt beim Deckel offen', () => {
    // Ring 20 × 20 mit Hof 10 × 10, als Prisma mit Außen- und Hofwänden
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(20, 0), new THREE.Vector2(20, 20), new THREE.Vector2(0, 20)]);
    shape.holes.push(new THREE.Path([new THREE.Vector2(5, 5), new THREE.Vector2(5, 15), new THREE.Vector2(15, 15), new THREE.Vector2(15, 5)]));
    const g = new THREE.ExtrudeGeometry(shape, { depth: 6, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const part = sliceSlab(g.getAttribute('position').array as Float32Array, 0, 3, true)!;
    expect(volume(part)).toBeCloseTo((400 - 100) * 3, 2);
  });

  it('sliceByStorey: ein Stück je berührtem Geschoss, oberstes nimmt alles darüber', () => {
    const lv = levelsFrom(0, [3, 3, 3]);
    const m = sliceByStorey(box(10), lv, true);
    expect([...m.keys()].sort()).toEqual([0, 1, 2]);
    expect(yRange(m.get(0)!)).toEqual([0, 3]);
    expect(yRange(m.get(2)!)).toEqual([6, 10]);
    expect(volume(m.get(1)!)).toBeCloseTo(300, 3);
  });
});

describe('gleitender Abstand', () => {
  it('nähert sich an und rastet ein', () => {
    let v = 0;
    for (let i = 0; i < 5; i++) v = easeSpacing(v, 4, 16);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(4);
    for (let i = 0; i < 200; i++) v = easeSpacing(v, 4, 16);
    expect(v).toBe(4);
  });
});
