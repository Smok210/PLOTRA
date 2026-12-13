import { describe, expect, it } from 'vitest';
import { adoptFloorplan } from '../src/adoptFloorplan.js';
import { dot, norm, polygonArea, sub, type V } from '../src/geometry.js';
import { coreSideEdges, floorOutlines, stackAdjustedMeshes, stackOps, stackParts, staffelCoreAtFacade, staffelKeepOp, staffelKeptEdges } from '../src/stack.js';
import { STAFFEL_BLOCK, STAFFEL_MIX, STAFFEL_MIX_SMALL, isStaffelBlock, staffelBlocks, staffelCenterline, staffelFloors, staffelMixFor, staffelPlanBuilding } from '../src/staffel.js';
import { generateOnParcel } from '../src/index.js';
import { FUGE_ID, KEIL_ID } from '../src/knot.js';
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

  it('Staffel rundum mit Kern an der Fassade: Kernseite bleibt bündig (Nutzerregel 13.12.2026), kein herausragender Kern', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]);
    const r = staffelBlocks(b)!;
    const s = r.blocks.find((x) => x.blockIndex === 0);
    expect(s).toBeTruthy();
    expect(s!.width).toBeCloseTo(11, 3);
    expect(s!.cores).toEqual([]);
    expect(s!.teilung.cores).toEqual(det0.blocks[0]!.teilung!.cores);
    expect(s!.teilung.fields.length).toBeGreaterThan(0);
    // dasselbe wie „Treppenhausseite bündig“
    const k = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }]))!.blocks.find((x) => x.blockIndex === 0)!;
    expect(polygonArea(s!.outline)).toBeCloseTo(polygonArea(k.outline), 6);
    // stackParts: derselbe Umriss in 3D
    const st = stackParts(b)!;
    const top = st.parts.find((p) => p.blockIndex === 0 && p.modified)!;
    expect(polygonArea(top.polygon)).toBeCloseTo(polygonArea(s!.outline), 1);
  });

  it('zu schmal: Abschnitt ohne Grundriss mit Grund', () => {
    const b = withStack(b0, [{ type: 'staffel', floors: 1, depth: 6 }]);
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

// Winkelbau aus dem Generator (Eckabschnitt mit Kern in der Innenecke, Dok. 118 §7)
/** letzte Stufe der Ersatzkette (nur Kerne) */
const lastAlt = (t: { alt?: unknown }): { fields: unknown[] } | undefined => {
  let c = t.alt as { alt?: unknown; fields: unknown[] } | undefined;
  while (c?.alt) c = c.alt as { alt?: unknown; fields: unknown[] };
  return c;
};
const winkel = (): Building => {
  const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: true, uShapedBuildings: false, oShapedBuildings: false };
  const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z' } };
  const res = generateOnParcel({ generativeZone: zone, inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, ...NONE }, plotraObjects: [], seed: 1, variation: 0.12 } as never);
  return res.plotraObjects.find((o) => o.type === 'building') as Building;
};

describe('Staffelgeschoss an Ecken und Verbindern (Dok. 118 §7)', () => {
  const b0 = winkel();
  const det0 = b0.detailing as Extract<Building['detailing'], { type: 'detailed' }>;
  const ci = det0.blocks.findIndex((bl) => bl.centerline.length === 3 && (bl.teilung?.cores.length ?? 0) === 1);

  it('Mittellinie des Staffelgeschosses aus dem Vieleck: zurückgesetzter Schenkel wird schmaler und rückt nach innen', () => {
    expect(ci).toBeGreaterThanOrEqual(0);
    const bl = det0.blocks[ci]!;
    const s = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }]))!.blocks.find((x) => x.blockIndex === ci)!;
    expect(s.mode).toBe('poly');
    const g = staffelCenterline(s.outline, bl.centerline, [b0.footprint.type === 'polyline' ? b0.footprint.width : 13])!;
    expect(g).toBeTruthy();
    expect(g.centerline.length).toBe(3);
    expect([...g.widths].sort()).toEqual([11, 13]);
  });

  it('Ecke mit Rücksprung auf einer Seite: Teilung nach dem Eckmodul, Kern bleibt; Seiten am Kern springen nicht zurück', () => {
    let planned = 0;
    for (const side of ['S', 'W', 'N', 'E']) {
      const r = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2, sides: [side] }]))!;
      const s = r.blocks.find((x) => x.blockIndex === ci);
      // Seite mit dem Kern an der Fassade: bleibt bündig (Nutzerregel 13.12.2026) – kein eigenes Staffelgeschoss
      if (!s) {
        expect(r.skipped.find((x) => x.blockIndex === ci)?.reason, side).toBe('no-staffel');
        continue;
      }
      planned++;
      expect(s.teilung.fields.length, side).toBeGreaterThanOrEqual(2);
      expect(s.teilung.cores[0]!.rect).toEqual(det0.blocks[ci]!.teilung!.cores[0]!.rect);
      expect(s.cores, side).toEqual([]);
      expect(lastAlt(s.teilung)?.fields).toEqual([]);
      // Felder liegen im Staffelvieleck (Toleranz Wandstärke)
      const area = s.teilung.fields.reduce((a, f) => a + f.rects.reduce((b, r) => b + polygonArea(r), 0), 0);
      expect(area).toBeLessThanOrEqual(polygonArea(s.outline) + 1);
    }
    expect(planned).toBeGreaterThanOrEqual(2);
  });

  it('Abschnitte ohne eigenen Kern gehören zum Nachbarn (covers) und werden nicht eigens geplant', () => {
    const r = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]))!;
    const covered = r.skipped.filter((x) => x.reason === 'covered').map((x) => x.blockIndex);
    for (const j of covered) expect(r.blocks.some((x) => x.covers.includes(j))).toBe(true);
  });

  it('Ecke rundum: Hofseiten am Eckkern bleiben bündig (Nutzerregel 13.12.2026), die Ecke bekommt Felder statt Grund', () => {
    const r = staffelBlocks(withStack(b0, [{ type: 'staffel', floors: 1, depth: 2 }]))!;
    expect(r.skipped.find((x) => x.blockIndex === ci)).toBeUndefined();
    const s = r.blocks.find((x) => x.blockIndex === ci)!;
    expect(s.cores).toEqual([]);
    expect(s.teilung.fields.length).toBeGreaterThanOrEqual(2);
  });

  it('Mix nach Fläche je Kern: kleine Staffelgeschosse bekommen kleinere Wohnungen', () => {
    const core = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 6 }, { x: 0, y: 6 }];
    const t = { cores: [{ id: 'k', rect: core }], fields: [] } as never;
    expect(staffelMixFor({ outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 9 }, { x: 0, y: 9 }], teilung: t })).toBe(STAFFEL_MIX_SMALL);
    expect(staffelMixFor({ outline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 11 }, { x: 0, y: 11 }], teilung: t })).toBe(STAFFEL_MIX);
  });
});

describe('Staffelgeschoss am Punkthaus', () => {
  it('rundum zurückgesetzt: um den Mittelkern bleiben < 4,5 m → Grund core-ring; an einer Seite: geplant', () => {
    const NONE = { pointHouseBuildings: true, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z' } };
    const res = generateOnParcel({ generativeZone: zone, inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, ...NONE }, plotraObjects: [], seed: 1, variation: 0.12 } as never);
    const p = res.plotraObjects.find((o) => o.type === 'building') as Building;
    const all = staffelBlocks(withStack(p, [{ type: 'staffel', floors: 1, depth: 2 }]))!;
    expect(all.skipped.map((x) => x.reason)).toContain('core-ring');
    const one = staffelBlocks(withStack(p, [{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }]))!;
    expect(one.blocks.length).toBeGreaterThan(0);
  });
});

describe('Staffelgeschoss: Treppenhausseite bündig (keepCoreSide, Dok. 118 §9)', () => {
  it('die Kernkante springt nicht zurück, die übrigen rundum schon; stackOps behält das Feld', () => {
    const poly = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
    const core = [{ x: 8, y: 7 }, { x: 12, y: 7 }, { x: 12, y: 10 }, { x: 8, y: 10 }];
    const keep = coreSideEdges(poly, [core]);
    expect(keep(poly[2]!, poly[3]!)).toBe(true);
    expect(keep(poly[0]!, poly[1]!)).toBe(false);
    const top = floorOutlines(poly, 3, [{ type: 'staffel', floors: 1, depth: 2 }], 0, keep).polygons[2]!;
    expect(Math.max(...top.map((p) => p.y))).toBeCloseTo(10);
    expect(Math.min(...top.map((p) => p.y))).toBeCloseTo(2);
    expect(stackOps({ properties: { stack: [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }] } })[0]).toMatchObject({ keepCoreSide: true });
  });
});

describe('Staffelgeschoss: Kern an der Fassade bleibt immer bündig (Nutzerregel 13.12.2026)', () => {
  const poly = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 12 }, { x: 0, y: 12 }];
  it('Kern an der Längsseite: auch ohne Schalter bündig', () => {
    const t = { cores: [{ rect: [{ x: 18, y: 0 }, { x: 22, y: 0 }, { x: 22, y: 6 }, { x: 18, y: 6 }] }] };
    expect(staffelCoreAtFacade(poly, t)).toBe(true);
    expect(staffelKeepOp({ type: 'staffel', floors: 1, depth: 2 }, poly, t)).toMatchObject({ keepCoreSide: true });
  });
  it('Laubengangkern 0,5 m hinter der Kante zählt als Fassadenkern', () => {
    const t = { cores: [{ rect: [{ x: 18, y: 0.5 }, { x: 22, y: 0.5 }, { x: 22, y: 6 }, { x: 18, y: 6 }] }] };
    expect(staffelCoreAtFacade(poly, t)).toBe(true);
  });
  it('frei stehender Kern (Punkthaus): Wahl bleibt, rundum möglich', () => {
    const t = { cores: [{ rect: [{ x: 18, y: 4 }, { x: 22, y: 4 }, { x: 22, y: 8 }, { x: 18, y: 8 }] }] };
    expect(staffelCoreAtFacade(poly, t)).toBe(false);
    expect(staffelKeepOp({ type: 'staffel', floors: 1, depth: 2 }, poly, t)).toBeNull();
  });
  it('Kern nur an der Trennwand zum Nachbarn: kein Fassadenkern', () => {
    const t = { cores: [{ rect: [{ x: 0, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 8 }, { x: 0, y: 8 }] }] };
    const party = (a: V, b: V) => a.x === 0 && b.x === 0;
    expect(staffelCoreAtFacade(poly, t, party)).toBe(false);
  });
});

describe('Staffelgeschoss bündig: Mittelkern, Endabschnitt und Knotenmodul (Dok. 119)', () => {
  const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
  const gen = (polygon: V[], typ: Record<string, boolean>) => {
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z' } };
    const res = generateOnParcel({ generativeZone: zone, inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, ...NONE, ...typ }, plotraObjects: [], seed: 1, variation: 0.12 } as never);
    return res.plotraObjects.filter((o) => o.type === 'building') as Building[];
  };
  const KEEP = [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }];

  it('Mittelkern (Punkthaus): nur zwei gegenüberliegende Seiten springen zurück – die mit der Südseite; drehen dreht mit', () => {
    const poly = [{ x: 0, y: 0 }, { x: 18, y: 0 }, { x: 18, y: 19 }, { x: 0, y: 19 }];
    const core = [{ x: 5, y: 5 }, { x: 13, y: 5 }, { x: 13, y: 14 }, { x: 5, y: 14 }];
    const op = { type: 'staffel' as const, floors: 1, depth: 2 };
    const keep = staffelKeptEdges(poly, { cores: [{ rect: core }] }, op, 0);
    // Süd (0→1) und Nord (2→3) springen zurück, Ost und West bleiben
    expect([0, 1, 2, 3].map((i) => keep(poly[i]!, poly[(i + 1) % 4]!))).toEqual([false, true, false, true]);
    const top = floorOutlines(poly, 3, [op], 0, keep).polygons[2]!;
    expect(polygonArea(top)).toBeCloseTo(18 * 15);
    const rot = staffelKeptEdges(poly, { cores: [{ rect: core }] }, op, 90);
    expect([0, 1, 2, 3].map((i) => rot(poly[i]!, poly[(i + 1) % 4]!))).toEqual([true, false, true, false]);
    // Kern an der Fassade: wie bisher nur die Kernseite
    const long = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 13 }, { x: 0, y: 13 }];
    const side = staffelKeptEdges(long, { cores: [{ rect: [{ x: 12, y: 7 }, { x: 17, y: 7 }, { x: 17, y: 12.5 }, { x: 12, y: 12.5 }] }] }, op, 0);
    expect([0, 1, 2, 3].map((i) => side(long[i]!, long[(i + 1) % 4]!))).toEqual([false, false, true, false]);
    // Kern nah am Giebel: dieser Giebel bleibt bündig (5 m − 2 m wären zu schmal für die Endwohnung), der ferne springt zurück
    const end = staffelKeptEdges(long, { cores: [{ rect: [{ x: 5, y: 7 }, { x: 10, y: 7 }, { x: 10, y: 12.5 }, { x: 5, y: 12.5 }] }] }, op, 0);
    expect([0, 1, 2, 3].map((i) => end(long[i]!, long[(i + 1) % 4]!))).toEqual([false, false, true, true]);
  });

  it('Punkthaus rundum mit „bündig“: Grundriss statt core-ring; 3D-Umriss und Plan-Umriss stimmen überein', () => {
    const p = withStack(gen([{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }], { pointHouseBuildings: true })[0]!, KEEP);
    const r = staffelBlocks(p)!;
    expect(r.skipped).toEqual([]);
    expect(r.blocks.length).toBe(1);
    const part = stackParts(p)!.parts.find((x) => x.modified)!;
    expect(polygonArea(part.polygon)).toBeCloseTo(polygonArea(r.blocks[0]!.outline), 1);
  });

  it('kurzer Endabschnitt mit Querkern (kleines Winkelgebäude): zur Kernseite bleibt die tiefste Seite bündig', () => {
    const b = withStack(gen([{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }], { lShapedBuildings: true })[0]!, KEEP);
    expect(staffelBlocks(b)!.skipped.map((x) => x.reason)).not.toContain('core-ring');
  });

  it('Knoten „Kern im Keil“: Keil und Fugenwohnung A bleiben Regelgeschoss, Fugenabschnitt B bekommt seine Wohnung im Rechteck', () => {
    const bs = gen([{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }], { lShapedBuildings: true });
    const b0 = bs.find((x) => x.detailing.type === 'detailed' && x.detailing.blocks.some((bl) => bl.typologyId === KEIL_ID))!;
    expect(b0).toBeTruthy();
    const b = withStack(b0, KEEP);
    if (b.detailing.type !== 'detailed') throw new Error('nicht detailliert');
    const blocks = b.detailing.blocks;
    const keil = blocks.findIndex((bl) => bl.typologyId === KEIL_ID);
    const fugeA = blocks.findIndex((bl) => bl.typologyId === FUGE_ID && bl.teilung?.knot);
    const fugeB = blocks.findIndex((bl) => bl.typologyId === FUGE_ID && !bl.teilung?.knot);
    const r = staffelBlocks(b)!;
    for (const i of [keil, fugeA]) expect(r.skipped.find((x) => x.blockIndex === i)?.reason).toBe('no-staffel');
    const sb = r.blocks.find((x) => x.blockIndex === fugeB)!;
    expect(sb.mode).toBe('rect');
    expect(sb.width).toBeCloseTo(11);
    expect(sb.teilung.fields.length).toBe(1);
    expect(sb.teilung.externalCores?.length).toBe(1);
    expect(sb.covers).toEqual([]);
    // 3D: Keil und Fugenwohnung A unverändert, Fugenabschnitt B verändert
    const fm = stackParts(b)!.firstModified;
    expect(fm.has(keil)).toBe(false);
    expect(fm.has(fugeA)).toBe(false);
    expect(fm.has(fugeB)).toBe(true);
    // kein Abschnitt hängt mehr als Vieleck am Keil
    expect(r.blocks.every((x) => !x.covers.length)).toBe(true);
  });
});

describe('Staffelgeschoss verfeinert: Ecke, Laubengang, Rücksprungtiefe (Dok. 119, 12.12. nachmittags)', () => {
  const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
  const gen = (polygon: V[], typ: Record<string, boolean>) => {
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z' } };
    const res = generateOnParcel({ generativeZone: zone, inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, ...NONE, ...typ }, plotraObjects: [], seed: 1, variation: 0.12 } as never);
    return res.plotraObjects.filter((o) => o.type === 'building') as Building[];
  };
  const keep = (depth: number) => [{ type: 'staffel', floors: 1, depth, keepCoreSide: true }];
  const GROSS = [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }];
  const KLEIN = [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }];

  it('Ecke bei 2 m: drei Felder um den Eckkern (kein U mit drei Rechtecken), kleine Felder als 1-Zimmer-Wohnung', () => {
    const b = winkel();
    const s = staffelBlocks(withStack(b, keep(2)))!.blocks.filter((x) => x.mode === 'poly');
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) {
      expect(x.teilung.fields.length).toBe(3);
      expect(x.teilung.fields.every((f) => f.rects.length <= 2)).toBe(true);
      for (const f of x.teilung.fields) {
        const gross = f.rects.reduce((a, r) => a + polygonArea(r), 0);
        if (gross < 55) expect(f.unitType).toBe('Studio');
      }
      // Ersatz bleibt die freie Suche um den Kern
      expect(lastAlt(x.teilung)?.fields).toEqual([]);
    }
  });

  it('Ecke bei 3 m: neben dem Eckkern bliebe zu wenig – die Ecke steht in voller Höhe, die Riegel springen zurück', () => {
    const b = winkel();
    const det = b.detailing as Extract<Building['detailing'], { type: 'detailed' }>;
    const corners = det.blocks.map((bl, i) => (bl.centerline.length > 2 ? i : -1)).filter((i) => i >= 0);
    expect(corners.length).toBeGreaterThan(0);
    const r = staffelBlocks(withStack(b, keep(3)))!;
    for (const ci of corners) {
      expect(r.blocks.some((x) => x.blockIndex === ci)).toBe(false);
      expect(r.skipped.find((x) => x.blockIndex === ci)?.reason).toBe('no-staffel');
    }
    expect(r.blocks.length).toBeGreaterThan(0);
    // 3D: die Ecke gilt nicht als verändert
    const parts = stackParts(withStack(b, keep(3)));
    for (const ci of corners) expect(parts!.firstModified.has(ci)).toBe(false);
  });

  it('kurzer Laubengang (leere erste Teilung, Kern in alt): geplant mit Feldern, beide Giebel bündig', () => {
    const bs = gen(KLEIN, { slabBuildings: true, laubengang: true });
    expect(bs.length).toBeGreaterThan(0);
    for (const b of bs) {
      const r = staffelBlocks(withStack(b, keep(2)))!;
      expect(r.skipped).toEqual([]);
      const s = r.blocks[0]!;
      expect(s.teilung.fields.length).toBeGreaterThanOrEqual(2);
      expect(s.teilung.cores.length).toBe(1);
      const len = Math.hypot(s.centerline[1].x - s.centerline[0].x, s.centerline[1].y - s.centerline[0].y);
      expect(len).toBeGreaterThan(15.9);
    }
  });

  it('Laubengang: bis 2,3 m Rücksprung geplant, bei 3 m Grund gallery-depth statt Generatorlauf ohne Ergebnis', () => {
    const b = gen(GROSS, { slabBuildings: true, laubengang: true })[0]!;
    expect(staffelBlocks(withStack(b, keep(2.3)))!.skipped).toEqual([]);
    const r = staffelBlocks(withStack(b, keep(3)))!;
    expect(r.blocks).toEqual([]);
    expect(r.skipped.every((x) => x.reason === 'gallery-depth' && /Laubengang/.test(x.reason_de))).toBe(true);
  });
});
