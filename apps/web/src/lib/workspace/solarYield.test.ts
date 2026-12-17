import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const g = globalThis as { self?: unknown; window?: unknown };
  g.self ??= globalThis;
  g.window ??= globalThis;
});
import { initSkeletonRoofs } from '../scene/skeletonRoof';
import type { BuildingObject, Roof } from '../types';
import { roofFacesOf, solarOf } from './solar';
import { approxKwh, orientationsFor, panelOrientations, shadedKwh, shadingOf, specificOf, yieldTable } from './solarYield';

beforeAll(async () => {
  await initSkeletonRoofs();
});

const house = (roof: Roof | undefined, x = 0): BuildingObject =>
  ({
    id: 'h',
    type: 'building',
    properties: { isLocked: false, isVisible: true },
    transformation: { position: { x, y: 0 }, rotation: 0 },
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12, alignment: 'center' },
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], typologyId: 't', variantId: 'v', numberOfFloors: 4, floorsBelowLevelZero: 0, firstFloorHeight: 3, floorHeight: 3, isFlipped: null, isMirrored: null, zOffset: 0, floorFunctionIds: ['apartments'], roof }]
    }
  }) as unknown as BuildingObject;

const gable: Roof = { type: 'gable', angle: 35, rotated: false } as unknown as Roof;
const opts = { lat: 52.5, lon: 13.4, year: 2026 };

describe('Ausrichtungen und Näherung', () => {
  it('Flachdach Ost-West: zwei Ausrichtungen zu je 50 %, Süd eine', () => {
    expect(panelOrientations({ kind: 'flat', tilt: 0, azimuth: 180 }, 'east-west')).toEqual([{ tilt: 10, azimuth: 90, weight: 0.5 }, { tilt: 10, azimuth: 270, weight: 0.5 }]);
    expect(panelOrientations({ kind: 'flat', tilt: 0, azimuth: 180 }, 'south')).toEqual([{ tilt: 15, azimuth: 180, weight: 1 }]);
  });
  it('Satteldach: zwei Ausrichtungen, gerundet', () => {
    const f = roofFacesOf(house(gable));
    expect(orientationsFor(f, 'east-west').sort((a, b) => a.azimuth - b.azimuth)).toEqual([{ tilt: 35, azimuth: 0 }, { tilt: 35, azimuth: 180 }]);
  });
  it('Näherung: Süden mehr als Norden, Süd 30° in Berlin um 1.000', () => {
    expect(approxKwh(52.5, 30, 180)).toBeGreaterThan(950);
    expect(approxKwh(52.5, 30, 180)).toBeLessThan(1100);
    expect(approxKwh(48, 30, 180)).toBeGreaterThan(approxKwh(54, 30, 180));
  });
  it('PVGIS-Wert hat Vorrang, fehlender Wert ist Näherung', () => {
    const [flat] = roofFacesOf(house(undefined));
    const table = yieldTable({ yields: [{ tilt: 10, azimuth: 90, kwhPerKwp: 900, monthly: [] }, { tilt: 10, azimuth: 270, kwhPerKwp: 920, monthly: [] }] });
    expect(specificOf(flat!, 'east-west', table, 52.5)).toEqual({ kwh: 910, approx: false });
    expect(specificOf(flat!, 'south', table, 52.5).approx).toBe(true);
  });
  it('Verschattung trifft nur den Direktanteil', () => {
    expect(shadedKwh(1000, 1)).toBe(1000);
    expect(shadedKwh(1000, 0)).toBe(450);
  });
});

describe('Verschattung', () => {
  it('frei stehend fast unverschattet, Hochhaus im Süden verschattet stark, Hochhaus im Norden kaum', () => {
    const faces = roofFacesOf(house(undefined));
    const free = shadingOf(faces, [], opts).get(faces[0]!.id)!;
    expect(free).toBeGreaterThan(0.97);
    const tower = (y0: number) => ({ polygon: [{ x: 0, y: y0 }, { x: 30, y: y0 }, { x: 30, y: y0 + 8 }, { x: 0, y: y0 + 8 }], height: 45 });
    const south = shadingOf(faces, [tower(-22)], opts).get(faces[0]!.id)!;
    const north = shadingOf(faces, [tower(14)], opts).get(faces[0]!.id)!;
    expect(south).toBeLessThan(0.75);
    expect(north).toBeGreaterThan(0.95);
  });
  it('Ertrag und Jahresenergie in der Belegung; „Sinnvoll“ lässt das Norddach weg', () => {
    const b = house(gable);
    const table = yieldTable({ yields: [{ tilt: 35, azimuth: 180, kwhPerKwp: 1050, monthly: [] }, { tilt: 35, azimuth: 0, kwhPerKwp: 560, monthly: [] }] });
    const r = solarOf([b], { coverage: 'sensible', kwhOf: (f) => specificOf(f, 'east-west', table, 52.5).kwh });
    expect(r.used).toHaveLength(1);
    expect(r.used[0]!.face.azimuth).toBe(180);
    expect(r.specific).toBe(1050);
    expect(r.kwhYear).toBeCloseTo(r.kwp * 1050, 3);
    const max = solarOf([b], { coverage: 'max', kwhOf: (f) => specificOf(f, 'east-west', table, 52.5).kwh });
    expect(max.specific!).toBeLessThan(1050);
    expect(solarOf([b]).kwhYear).toBeNull();
  });
  it('Dreiecke in Weltlage: verschobenes Haus liegt verschoben', () => {
    const a = roofFacesOf(house(undefined))[0]!.tris;
    const b = roofFacesOf(house(undefined, 100))[0]!.tris;
    expect(b[0]! - a[0]!).toBeCloseTo(100, 6);
    expect(b[2]).toBe(a[2]);
  });
});
