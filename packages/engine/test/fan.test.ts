import { describe, expect, it } from 'vitest';
import { fanDivision, isCompactOutline } from '../src/fan.js';
import { polygonArea, pointInPolygon } from '../src/geometry.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/defaults.js';

const ngon = (n: number, r: number) => Array.from({ length: n }, (_, k) => ({ x: r * Math.cos((2 * Math.PI * k) / n), y: r * Math.sin((2 * Math.PI * k) / n) }));
const mix = DEFAULT_UNIT_DISTRIBUTION.targetDistribution;

describe('Fächerteilung Vieleck-Punkthaus (Dok. 68 Stufe 6)', () => {
  it('Achteck Ø 22 m: Kern innen, 3–6 Wohnungen, Flächen decken den Ring, Fassade je Wohnung ≥ 6 m', () => {
    const P = ngon(8, 11);
    expect(isCompactOutline(P)).toBe(true);
    const f = fanDivision(P, mix)!;
    expect(f).not.toBeNull();
    expect(f.units.length).toBeGreaterThanOrEqual(3);
    expect(f.units.length).toBeLessThanOrEqual(6);
    for (const q of f.core) expect(pointInPolygon(q, P)).toBe(true);
    const sum = f.units.reduce((s, u) => s + u.grossArea, 0);
    expect(sum).toBeCloseTo(polygonArea(P) - polygonArea(f.core), 0);
    for (const u of f.units) expect(u.facade).toBeGreaterThanOrEqual(6);
  });

  it('Rundbau Ø 24 m (24-Eck) und Quadrat 20 × 20 m: Teilung; Riegel 40 × 12 m: keine (nicht kompakt)', () => {
    expect(fanDivision(ngon(24, 12), mix)).not.toBeNull();
    const sq = [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 }];
    const f = fanDivision(sq, mix)!;
    expect(f.units.length).toBeGreaterThanOrEqual(3);
    expect(fanDivision([{ x: -20, y: -6 }, { x: 20, y: -6 }, { x: 20, y: 6 }, { x: -20, y: 6 }], mix)).toBeNull();
  });

  it('Typen aus dem Mix, Flächen ungefähr nach Nennmaß (±25 %)', () => {
    const f = fanDivision(ngon(10, 12), mix)!;
    const types = new Set(f.units.map((u) => u.unitType));
    expect([...types].every((t) => ['1-bed', '2-bed', '3-bed'].includes(t))).toBe(true);
    const nom: Record<string, number> = { '1-bed': 60, '2-bed': 76, '3-bed': 88 };
    const k = f.units.reduce((s, u) => s + u.netArea, 0) / f.units.reduce((s, u) => s + nom[u.unitType]!, 0);
    for (const u of f.units) expect(Math.abs(u.netArea / (nom[u.unitType]! * k) - 1)).toBeLessThan(0.25);
  });
});

import { DEFAULT_UNIT_DISTRIBUTION as MIX0, regenerateBuilding } from '../src/index.js';
import { buildingTotals } from '../src/statistics.js';
import { assembleBuilding } from '../src/building.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';

const polyBuilding = (poly: { x: number; y: number }[], floors = 6, stack?: unknown[]) => ({
  id: 'v', type: 'building', footprint: { type: 'polygon', polygon: poly },
  detailing: { type: 'basic', floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(MIX0) },
  properties: { isLocked: false, isVisible: true, ...(stack ? { stack } : {}) },
});
const regenP = (b: any) => regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any) as any;

describe('Einbindung der Fächerteilung', () => {
  it('Achteck: Typengrundrisse erzeugen gibt eine Fächerteilung, Kennzahlen zählen die Wohnungen der Wohngeschosse', () => {
    const r = regenP(polyBuilding(ngon(8, 13)));
    expect(r.success).toBe(true);
    const b = r.plotraObjects[0];
    expect(b.detailing.type).toBe('basic');
    const n = b.detailing.fan.units.length;
    expect(buildingTotals(b).units).toBe(n * 5);
  });

  it('Fächer mit Drehung behalten die Wohnungen; mit Staffelgeschoss fallen sie im obersten Geschoss weg', () => {
    const base = regenP(polyBuilding(ngon(8, 13))).plotraObjects[0];
    const n = base.detailing.fan.units.length;
    const twisted = { ...base, properties: { ...base.properties, stack: [{ type: 'drehung', degPerFloor: 4 }] } };
    expect(buildingTotals(twisted).units).toBe(n * 5);
    const staffel = { ...base, properties: { ...base.properties, stack: [{ type: 'staffel', floors: 1, depth: 2 }] } };
    expect(buildingTotals(staffel).units).toBe(n * 4);
  });

  it('veraltete Teilung (Umriss geändert) wird ignoriert', () => {
    const base = regenP(polyBuilding(ngon(8, 13))).plotraObjects[0];
    const moved = { ...base, footprint: { type: 'polygon', polygon: ngon(8, 15) } };
    expect(buildingTotals(moved).units).toBe(0);
  });

  it('verdrehter detaillierter Punkthaus-Turm behält seine Wohnungen (reine Drehung)', () => {
    const a = assembleBuilding({ id: 'p', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }], width: 18, blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], typologyId: 'AO4_a', startGable: true, endGable: true, corner: false, numberOfFloors: 8 }], firstFloorHeight: 4, floorHeight: 3, targetUnitDistribution: {} as any, cfg: DEFAULT_BLOCK_PLAN_CONFIG }).building;
    const plain = buildingTotals(a).units;
    a.properties = { ...a.properties, stack: [{ type: 'drehung', degPerFloor: 3 }] };
    expect(buildingTotals(a).units).toBe(plain);
  });
});
