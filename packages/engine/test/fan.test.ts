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

describe('Kreuzteilung (Dok. 69 §15)', () => {
  const oct = (a: number) => Array.from({ length: 8 }, (_, i) => { const t = (Math.PI / 8) * (2 * i + 1); const r = a / Math.cos(Math.PI / 8); return { x: r * Math.cos(t), y: r * Math.sin(t) }; });
  const mix = [{ name: '1-bed', percentage: 30 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 30 }];
  it('Achteck Ø 22 m: vier Wohnungen um je eine Kernecke, Trennwände senkrecht auf die Kantenmitten, Flächen decken den Ring', () => {
    const P = oct(11);
    const f = fanDivision(P, mix)!;
    expect(f.layout).toBe('cross');
    expect(f.coreLayout).toBeTruthy();
    expect(f.units).toHaveLength(4);
    const sum = f.units.reduce((s, u) => s + u.grossArea, 0) + polygonArea(f.core);
    expect(sum).toBeCloseTo(polygonArea(P), 0);
    for (const u of f.units) {
      const a = u.arm!;
      // im Rahmen der Wohnung (Ursprung Kernmitte) liegt sie in x ≥ 0, y ≥ 0 mit der Kerbe des Kernviertels (Kernecke als Ecke)
      const loc = u.polygon.map((p) => ({ x: (p.x - a.origin.x) * a.ex.x + (p.y - a.origin.y) * a.ex.y, y: (p.x - a.origin.x) * a.ey.x + (p.y - a.origin.y) * a.ey.y }));
      for (const q of loc) expect(Math.min(q.x, q.y)).toBeGreaterThan(-1e-6);
      expect(a.corner).toBe(true);
      expect(loc.some((q) => Math.abs(q.x - a.coreLen) < 1e-6 && Math.abs(q.y - a.coreDepth) < 1e-6)).toBe(true);
      // Trennwände treffen die Fassade rechtwinklig: die Punkte auf den Achsen (x = 0 bzw. y = 0) am Umriss
      expect(a.entries?.length).toBeGreaterThan(0);
      expect(u.facade).toBeGreaterThanOrEqual(6);
      expect(u.netArea).toBeLessThanOrEqual(115);
    }
    // Flächen gleichmäßig (±10 %)
    const g = f.units.map((u) => u.grossArea);
    expect((Math.max(...g) - Math.min(...g)) / (g.reduce((s, x) => s + x, 0) / 4)).toBeLessThan(0.1);
  });
  it('große Achtecke (Ø 28,6 m): Ring um ein Treppenhaus (Dok. 69 §23), vier Wohnungen wären über 115 m² groß', () => {
    const f = fanDivision(oct(14.3), mix);
    expect(f?.layout).toBe('ring');
    expect(f!.units.length).toBeGreaterThanOrEqual(5);
    expect(f!.hall?.stair.length).toBe(1);
  });
  it('Treppenhaus gedeckelt (Nutzer 25.11.2026): darüber offener Innenhof mit Laubengang, ohne Hof in der Geschossfläche', () => {
    const hex = (A: number) => { const a = Math.sqrt(A / (3 * Math.sqrt(3) / 2)); return Array.from({ length: 6 }, (_, i) => ({ x: a * Math.cos((Math.PI / 3) * i), y: a * Math.sin((Math.PI / 3) * i) })); };
    for (const P of [oct(15), hex(906), hex(1300)]) {
      const f = fanDivision(P, mix);
      expect(f?.layout).toBe('ring');
      expect(f!.hall?.court).toBe(true);
    }
    for (const P of [hex(560), hex(600)]) {
      const f = fanDivision(P, mix);
      expect(f?.layout).toBe('ring');
      expect(f!.hall?.court).toBeUndefined();
      expect(polygonArea(f!.core)).toBeLessThanOrEqual(110);
    }
    const P = hex(906);
    const b = (regenerateBuilding({ building: { id: 'h', type: 'building', footprint: { type: 'polygon', polygon: P }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(MIX0) }, properties: { isLocked: false, isVisible: true } } as never, blockPlanGenerationParamsList: [], options: { changedParameter: 'unit_mix' } } as never).plotraObjects[0]) as never as { detailing: { fan: { core: { x: number; y: number }[] } } };
    const gfa = buildingTotals(b as never).gfa;
    expect(gfa).toBeCloseTo(5 * (906 - polygonArea(b.detailing.fan.core)), 0);
  });
  it('durchgesteckt (Nutzer 26.11.2026): großer Ring mit belichtetem Hof – 8–11 m tief, Treppenhausseite zum Laubengang, große Wohnungen an den Ecken', () => {
    const hex = (A: number) => { const a = Math.sqrt(A / (3 * Math.sqrt(3) / 2)); return Array.from({ length: 6 }, (_, i) => ({ x: a * Math.cos((Math.PI / 3) * i), y: a * Math.sin((Math.PI / 3) * i) })); };
    // 6 Geschosse à 3 m: Hof mindestens 18 m weit
    const f = fanDivision(hex(2000), mix, Array.from({ length: 6 }, () => 3));
    expect(f?.layout).toBe('ring');
    expect(f!.hall?.through).toBe(true);
    expect(f!.hall?.court).toBe(true);
    expect(f!.units.every((u) => u.arm?.through)).toBe(true);
    // Wohnungstiefe 8–11 m: Abstand Fassade – Treppenhaus
    const depth = Math.sqrt(2000 / (3 * Math.sqrt(3) / 2)) * (Math.sqrt(3) / 2) - Math.sqrt(polygonArea(f!.core) / (3 * Math.sqrt(3) / 2)) * (Math.sqrt(3) / 2);
    expect(depth).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(depth).toBeLessThanOrEqual(11 + 1e-6);
    // Eckwohnungen größer als die übrigen
    const corner = (u: { polygon: { x: number; y: number }[] }) => hex(2000).some((c) => u.polygon.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 1e-3));
    const ca = f!.units.filter(corner).map((u) => u.grossArea);
    const sa = f!.units.filter((u) => !corner(u)).map((u) => u.grossArea);
    expect(Math.min(...ca)).toBeGreaterThan(Math.max(...sa));
    // Hof zu klein für die Höhe (12 Geschosse, 36 m): kein durchgesteckter Ring
    const g = fanDivision(hex(2000), mix, Array.from({ length: 12 }, () => 3));
    expect(g?.hall?.through).toBeUndefined();
  });
});
