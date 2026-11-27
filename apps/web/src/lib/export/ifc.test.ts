import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const g = globalThis as { self?: unknown; window?: unknown };
  g.self ??= globalThis;
  g.window ??= globalThis;
});
import { ifcGuid, ifcString, scenarioToIfc } from './ifc';
import { initSkeletonRoofs } from '../scene/skeletonRoof';
import type { BuildingObject, PlotraObject } from '../types';

const base = { properties: { isLocked: false, isVisible: true }, transformation: { position: { x: 100, y: 50 }, rotation: 0 } };

const lineBuilding: BuildingObject = {
  ...base,
  id: 'b-line',
  type: 'building',
  footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12, alignment: 'center' },
  detailing: {
    type: 'detailed',
    facadeAlignment: 'center',
    blocks: [
      {
        centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }],
        typologyId: 't',
        variantId: 'v',
        numberOfFloors: 3,
        floorsBelowLevelZero: 0,
        firstFloorHeight: 4,
        floorHeight: 3,
        isFlipped: null,
        isMirrored: null,
        zOffset: 0,
        floorFunctionIds: ['commercial', 'apartments', 'apartments'],
        roof: { type: 'gable', angle: 40, rotated: false }
      }
    ],
    meshDatas: [
      {
        // eine Wohnung 10 × 6 m im 1. OG (Quader: 8 Ecken, 12 Dreiecke)
        mesh: {
          positions: [0, -6, 4, 10, -6, 4, 10, 0, 4, 0, 0, 4, 0, -6, 7, 10, -6, 7, 10, 0, 7, 0, 0, 7],
          indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
        },
        properties: { type: 'apartment', unitTypeName: '2-room', floorIndex: 1, blockIndex: 0 }
      }
    ]
  }
} as unknown as BuildingObject;

const pointHouse: BuildingObject = {
  ...base,
  id: 'b-point',
  type: 'building',
  footprint: { type: 'polygon', polygon: [{ x: 50, y: 0 }, { x: 66, y: 0 }, { x: 66, y: 16 }, { x: 50, y: 16 }] },
  detailing: { type: 'volume', height: 9, functionId: 'apartments', roof: { type: 'hip', angle: 35 } }
} as unknown as BuildingObject;

beforeAll(async () => {
  await initSkeletonRoofs();
});

describe('IFC4-Export', () => {
  it('Zeichenketten und GlobalIds', () => {
    expect(ifcString("Haus 'A'")).toBe("'Haus ''A'''");
    expect(ifcString('Grünau')).toBe("'Gr\\X2\\00FC\\X0\\nau'");
    const g = ifcGuid('x');
    expect(g).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
    expect(ifcGuid('x')).toBe(g);
    expect(ifcGuid('y')).not.toBe(g);
  });

  it('schreibt Projekt, Gebäude, Geschosse, Volumen, Wohnungen und Dächer mit gültigen Verweisen', () => {
    const ifc = scenarioToIfc([lineBuilding, pointHouse] as PlotraObject[], { projectName: 'Test', lonLat: [13.4, 52.52], isoNow: '2026-11-27T12:00:00Z' });
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'));");
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    const count = (k: string) => (ifc.match(new RegExp(`=${k}\\(`, 'g')) ?? []).length;
    expect(count('IFCPROJECT')).toBe(1);
    expect(count('IFCSITE')).toBe(1);
    expect(count('IFCBUILDING')).toBe(2);
    // Riegel: 3 Geschosse; Punkthaus (Volumen): 1
    expect(count('IFCBUILDINGSTOREY')).toBe(4);
    expect(count('IFCBUILDINGELEMENTPROXY')).toBe(4);
    expect(count('IFCSPACE')).toBe(1);
    expect(count('IFCROOF')).toBe(2);
    expect(ifc).toContain('.GABLE_ROOF.');
    expect(ifc).toContain('.HIP_ROOF.');
    // Breite/Länge als Gradangabe
    expect(ifc).toContain('(52,31,12,0),(13,24,0,0)');
    // jeder Verweis zeigt auf eine definierte Instanz
    const defined = new Set([...ifc.matchAll(/^(#\d+)=/gm)].map((m) => m[1]));
    const used = new Set([...ifc.matchAll(/(#\d+)/g)].map((m) => m[1]));
    for (const r of used) expect(defined.has(r)).toBe(true);
    // GlobalIds eindeutig
    const guids = [...ifc.matchAll(/\('([0-3][0-9A-Za-z_$]{21})'/g)].map((m) => m[1]);
    expect(new Set(guids).size).toBe(guids.length);
    // Platzierung in Weltkoordinaten: Transformation des Gebäudes (x + 100, y + 50)
    expect(ifc).toContain('IFCCARTESIANPOINT((100.,44.))');
  });
});
