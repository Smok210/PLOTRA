import { describe, expect, it } from 'vitest';
import { adoptFloorplan } from '../src/adoptFloorplan.js';
import { dot, norm, polygonArea, sub, type V } from '../src/geometry.js';
import { stackAdjustedMeshes, stackParts } from '../src/stack.js';
import { STAFFEL_BLOCK, isStaffelBlock, staffelBlocks, staffelFloors, staffelPlanBuilding } from '../src/staffel.js';
import type { Building } from '../src/types.js';
import { rect, run } from './helpers.js';

// Riegel 13 m aus dem Generator (Zweispänner, Kern an einer Längsseite)
const base = (): Building => {
  const r = run(rect(60, 30));
  const b = r.buildings.find((x) => x.detailing.type === 'detailed' && x.detailing.blocks.length && x.detailing.blocks.every((bl) => bl.centerline.length === 2 && bl.teilung));
  if (!b) throw new Error('kein gerader Riegel');
  return b;
};
const withStack = (b: Building, stack: unknown[]): Building => ({ ...b, properties: { ...b.properties, stack } as Building['properties'] });
const local = (bl: { centerline: V[] }) => {
  const [c0, c1] = bl.centerline as [V, V];
  const ex = norm(sub(c1, c0));
  const ey = { x: -ex.y, y: ex.x };
  return (p: V) => ({ u: dot(sub(p, c0), ex), v: dot(sub(p, c0), ey) });
};

describe('Staffelgeschoss mit Grundriss (Dok. 118)', () => {
  const b0 = base();
  const det0 = b0.detailing as Extract<Building['detailing'], { type: 'detailed' }>;

  it('Abschnittsnummern und Geschosse', () => {
    expect(isStaffelBlock(STAFFEL_BLOCK + 2)).toBe(true);
    expect(isStaffelBlock(1002)).toBe(false);
    expect(staffelFloors(5, 1)).toEqual([4]);
    expect(staffelFloors(5, 2)).toEqual([3, 4]);
    expect(staffelFloors(1, 1)).toEqual([]);
  });

  it('ohne Staffel kein Ergebnis', () => {
    expect(staffelBlocks(b0)).toBeNull();
  });

  it('Staffel auf der Seite ohne Kern: Rechteck, Kerne innen, Stufe A mit weniger Wohnungen und Ersatz B', () => {
    const bl = det0.blocks[0]!;
    const L = local(bl);
    const cv = bl.teilung!.cores[0]!.rect.map(L).reduce((s, q) => s + q.v, 0) / 4;
    // die Längsseite ohne Kern zeigt nach … (Drehung 0: Mittellinie in x → links = Norden)
    const sideNoCore = Math.abs(bl.centerline[1]!.x - bl.centerline[0]!.x) > 1 ? (cv > 0 ? 'S' : 'N') : cv > 0 ? 'E' : 'W';
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 2, sides: [sideNoCore] }]);
    const r = staffelBlocks(b)!;
    const s = r.blocks.find((x) => x.blockIndex === 0)!;
    expect(s).toBeTruthy();
    expect(s.width).toBeCloseTo(11, 3);
    expect(s.cores).toEqual([]);
    expect(s.floors).toEqual([bl.numberOfFloors - 1]);
    expect(s.teilung.cores).toEqual(bl.teilung!.cores);
    expect(s.teilung.fields.length).toBeGreaterThan(0);
    expect(s.teilung.fields.length).toBeLessThanOrEqual(bl.teilung!.fields.length);
    expect(s.teilung.alt?.fields).toEqual([]);
    // alle Felder im Rechteck
    const Ls = local({ centerline: s.centerline });
    for (const f of s.teilung.fields) for (const q of f.rects.flat().map(Ls)) expect(Math.abs(q.v)).toBeLessThanOrEqual(5.5 + 1e-6);
  });

  it('Staffel rundum: Kern ragt heraus → nur Kerne (freie Suche), Umriss = Rechteck ∪ Kern; 3D-Umriss ebenso', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]);
    const r = staffelBlocks(b)!;
    const s = r.blocks.find((x) => x.blockIndex === 0);
    expect(s).toBeTruthy();
    expect(s!.width).toBeCloseTo(9, 3);
    expect(s!.cores.length).toBe(1);
    expect(s!.teilung.fields).toEqual([]);
    expect(s!.teilung.alt).toBeUndefined();
    const rectArea = (Math.hypot(s!.centerline[1].x - s!.centerline[0].x, s!.centerline[1].y - s!.centerline[0].y)) * 9;
    expect(polygonArea(s!.outline)).toBeGreaterThan(rectArea + 1);
    // stackParts: der veränderte Teil von Abschnitt 0 enthält den Kern
    const st = stackParts(b)!;
    const top = st.parts.find((p) => p.blockIndex === 0 && p.modified)!;
    expect(polygonArea(top.polygon)).toBeCloseTo(polygonArea(s!.outline), 1);
  });

  it('zu schmal: Abschnitt ohne Grundriss mit Grund', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 3 }]);
    const r = staffelBlocks(b)!;
    expect(r.blocks.length).toBe(0);
    expect(r.skipped.some((x) => x.reason === 'too-small')).toBe(true);
  });

  it('weitere Stapel-Operationen: vorerst ohne Grundriss', () => {
    const r = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }, { type: 'drehung', degPerFloor: 3 }]))!;
    expect(r.blocks.length).toBe(0);
    expect(r.skipped.every((x) => x.reason === 'stack')).toBe(true);
  });

  it('Gebäude für den Grundrissdienst: Abschnitte mit Staffel-Mittellinie, Tiefe und Teilung', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]);
    const p = staffelPlanBuilding(b)!;
    const d = p.building.detailing as typeof det0;
    for (const s of p.blocks) {
      const bl = d.blocks[s.blockIndex]! as (typeof d.blocks)[number] & { staffelCores?: V[][] };
      expect(bl.widths).toEqual([s.width]);
      expect(bl.teilung).toBe(s.teilung);
      expect(bl.staffelCores).toEqual(s.cores);
    }
  });

  it('Übernahme: Staffelwohnungen nur im Staffelgeschoss, zählen trotz Stapel; Regelgrundriss danach lässt sie stehen', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]);
    const s = staffelBlocks(b)!.blocks.find((x) => x.blockIndex === 0)!;
    const ring = s.outline;
    const xs = ring.map((q) => q.x), ys = ring.map((q) => q.y);
    const unit = (x0: number, x1: number): V[] => [{ x: x0, y: Math.min(...ys) + 0.1 }, { x: x1, y: Math.min(...ys) + 0.1 }, { x: x1, y: Math.min(...ys) + 4 }, { x: x0, y: Math.min(...ys) + 4 }];
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    const a1 = adoptFloorplan({ building: b, blocks: [{ blockIndex: 0, key: 'st', floors: s.floors, units: [{ unitType: '3Zi', polygon: unit(Math.min(...xs) + 0.1, mid), woflvM2: 70 }, { unitType: '4Zi', polygon: unit(mid, Math.max(...xs) - 0.1), woflvM2: 90 }] }] });
    const b1 = a1.plotraObjects[0] as Building;
    const d1 = b1.detailing as typeof det0;
    expect(d1.blocks[0]!.staffelPlanKey).toBe('st');
    const top = s.floors[0]!;
    const aptsTop = d1.meshDatas!.filter((m) => m.properties.blockIndex === 0 && m.properties.type === 'apartment' && m.properties.floorIndex === top);
    expect(aptsTop.length).toBe(2);
    expect(aptsTop.every((m) => m.properties.stackPlan)).toBe(true);
    // Kennzahlen mit Stapel: die Staffelwohnungen bleiben, NIA des Staffels = ihre Wohnfläche
    const adj = stackAdjustedMeshes(b1, d1.meshDatas!);
    expect(adj.filter((m) => m.properties.blockIndex === 0 && m.properties.type === 'apartment' && m.properties.floorIndex === top).length).toBe(2);
    const niaTop = adj.filter((m) => m.properties.blockIndex === 0 && m.properties.type === 'NIA' && m.properties.floorIndex === top);
    expect(niaTop.reduce((x, m) => x + m.properties.netInternalArea, 0)).toBeCloseTo(160, 3);
    // Regelgrundriss danach: Staffelwohnungen bleiben, unteres Geschoss bekommt die Regelwohnungen
    const a2 = adoptFloorplan({ building: b1, blocks: [{ blockIndex: 0, key: 'rg', units: [{ unitType: '2Zi', polygon: unit(Math.min(...xs), mid) }] }] });
    const d2 = (a2.plotraObjects[0] as Building).detailing as typeof det0;
    expect(d2.blocks[0]!.floorplanKey).toBe('rg');
    expect(d2.blocks[0]!.staffelPlanKey).toBe('st');
    expect(d2.meshDatas!.filter((m) => m.properties.blockIndex === 0 && m.properties.type === 'apartment' && m.properties.floorIndex === top).length).toBe(2);
    expect(d2.meshDatas!.filter((m) => m.properties.blockIndex === 0 && m.properties.type === 'apartment' && m.properties.floorIndex === top - 1).length).toBe(1);
  });
});
