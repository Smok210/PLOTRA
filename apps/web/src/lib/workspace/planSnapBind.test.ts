import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, clampDoorT, furnitureBack, placeFurniture } from './planEdit';
import { WALL_GRID_M, roomDepths, wallChain, wallMoveRange } from './planWall';
import { openingPiers, wallStretch } from './planOpening';
import { canAddWall } from './planRoomEdit';
import { SNAP_KINDS, type SnapKind } from './planSnap';
import {
  furnitureDims, furnitureFromDims, modelDirOf, openingDims, openingTFromDim, snapFurnitureDrag, snapGeometry, snapOpeningDrag,
  snapWallDrag, snapWallInsertDrag, viewDeg, viewMapOf, viewSense, wallAddDims, wallAddFromDims, wallDeltaFromDim, wallDims, type SnapOpts
} from './planSnapBind';
import type { FpModel, FpModelFurniture, FpModelPt, FpVariant } from './floorPlanDto';

const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (): FpModel => (base.model as FpModel[])[0]!;
const ALL = new Set<SnapKind>(SNAP_KINDS);
// üblicher Maßstab (1 cm je Bildpunkt): Raster 62,5 mm; stärker vergrößert wird es feiner (gridStepFor, planPrecision.test.ts)
const GRID: SnapOpts = { kinds: new Set<SnapKind>(['grid']), scale: 0.01 };
const rooms = () => base.units.flatMap((u) => u.rooms.map((r) => r.polygon));
/** Ansicht wie das Blatt: y nach oben (Modell = Ansicht) */
const VIEW = viewMapOf((p) => [p[0], -p[1]]);

/** kleines Modell: Raum 4 × 4 m (Achsen), Außenwände 0,2 m, eine Wand um 7° geneigt, ein Bett an der Südwand */
function box(): { part: FpModel; units: FpVariant['units'] } {
  const w = (id: string, a: FpModelPt, b: FpModelPt) => ({ id, a, b, thickness: 0.2, kind: 'aussen' as const, tragend: true });
  const bed: FpModelFurniture = { id: 'f1', type: 'bett', roomId: 'r1', refWallId: 's', t: 2, offset: 0.1, rotation: 0, w: 1, d: 2 };
  const part: FpModel = {
    frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
    walls: [w('s', [0, 0], [4, 0]), w('o', [4, 0], [4, 4]), w('n', [4, 4], [0, 4]), w('wst', [0, 4], [0, 0]), w('k', [5, 0], [5 + 3 * Math.cos(0.1222), 3 * Math.sin(0.1222)])],
    doors: [], windows: [], furniture: [bed], balconies: [],
    rooms: [{ id: 'r1', type: 'ZIMMER', unitId: 'u1', wallIds: ['s', 'o', 'n', 'wst'], at: [2, 2], areaM2: 14.44 }]
  };
  const units = [{ index: 0, unitType: '1Zi', areaM2: 14.44, rooms: [{ type: 'ZIMMER', label: 'Zimmer', areaM2: 14.44, polygon: [{ x: 0.1, y: 0.1 }, { x: 3.9, y: 0.1 }, { x: 3.9, y: 3.9 }, { x: 0.1, y: 3.9 }] }] }] as unknown as FpVariant['units'];
  return { part, units };
}

describe('snapGeometry', () => {
  it('Wandachsen und Raumkanten; die gezogene Kette und ihre Flächen fehlen', () => {
    const p = part();
    const all = snapGeometry(p, base.units);
    expect(all.segments.some((s) => s.id === 'w28')).toBe(true);
    expect(all.segments.filter((s) => s.role === 'face').length).toBeGreaterThan(20);
    const g = snapGeometry(p, base.units, { chain: wallChain(p, 'w28') });
    expect(g.segments.some((s) => s.id === 'w28')).toBe(false);
    // Flächenkanten auf y = 6,1 bzw. 6,2 längs w28 (x 0,35 … 2,375) sind weg
    const onW28 = (s: { a: readonly number[]; b: readonly number[] }) => [s.a, s.b].every((q) => Math.abs(q[1]! - 6.15) <= 0.07 && q[0]! >= 0.2 && q[0]! <= 2.5);
    expect(all.segments.filter((s) => s.role === 'face' && onW28(s)).length).toBeGreaterThan(0);
    expect(g.segments.filter((s) => s.role === 'face' && onW28(s))).toEqual([]);
    expect(g.facadeDeg.sort((a, b) => a - b)).toEqual([0, 90]);
  });
  it('schiefe Fassade: Fassadenwinkel und Fluchtrichtungen', () => {
    const { part: p, units } = box();
    const g = snapGeometry(p, units);
    expect(g.facadeDeg.some((d) => Math.abs(d - 7.0016) < 0.01)).toBe(true);
    expect(g.trackDirs.length).toBe(4);
  });
});

describe('Wand verschieben (w28)', () => {
  const p = part();
  const chain = wallChain(p, 'w28')!;
  const geom = snapGeometry(p, base.units, { chain });
  const p0: FpModelPt = [1.3, 6.17];
  const at = (raw: number): FpModelPt => [p0[0] + chain.n[0] * raw, p0[1] + chain.n[1] * raw];
  it('nur Raster: Versatz in Vielfachen von 62,5 mm wie bisher', () => {
    expect(snapWallDrag({ part: p, chain, geom, p0 }, at(-0.47), GRID).delta).toBeCloseTo(-0.5, 6);
  });
  it('Alt: frei auf den Millimeter, Shift: nur Raster', () => {
    expect(snapWallDrag({ part: p, chain, geom, p0 }, at(-0.4712), { kinds: ALL, scale: 0.01, free: true }).delta).toBeCloseTo(-0.471, 6);
    const d = snapWallDrag({ part: p, chain, geom, p0 }, at(-0.47), { kinds: ALL, scale: 0.05, objectOff: true }).delta;
    expect((d / WALL_GRID_M) % 1).toBeCloseTo(0, 6);
  });
  it('Objektfang: die Wandfläche fängt am Endpunkt einer Wand daneben (Flucht), Kette und eigene Raumkanten zählen nicht', () => {
    const { part: b, units } = box();
    b.walls.push({ id: 'i1', a: [0, 2], b: [4, 2], thickness: 0.1, kind: 'innen', tragend: false }, { id: 'i2', a: [5, 3], b: [7, 3], thickness: 0.1, kind: 'innen', tragend: false });
    const ch = wallChain(b, 'i1')!;
    expect(ch).not.toBeNull();
    const g = snapGeometry(b, units, { chain: ch });
    const q0: FpModelPt = [2, 2.02];
    const r = snapWallDrag({ part: b, chain: ch, geom: g, p0: q0 }, [2, 2.02 + 0.97 * ch.n[1]], { kinds: ALL, scale: 0.01 });
    expect(['endpoint', 'extension']).toContain(r.snap.kind);
    expect(r.snap.handle).not.toBe(0);
    // obere Fläche (Achse + 0,05) liegt auf y = 3
    expect(2 + r.delta * ch.n[1] + 0.05 * Math.sign(ch.n[1])).toBeCloseTo(3, 6);
    expect(r.snap.guides.length).toBeGreaterThan(0);
  });
  it('begrenzt auf die Mindestlichte', () => {
    expect(snapWallDrag({ part: p, chain, geom, p0 }, at(40), { kinds: ALL, scale: 0.01 }).delta).toBeCloseTo(wallMoveRange(p, chain)[1], 4);
  });
  it('Maßeingabe: Tiefe links/rechts und Versatz ergeben den Versatz; Ergebnis stimmt nach dem Anwenden', () => {
    const label = (id: string) => id;
    const f0 = wallDims(p, base.units, chain, 0, label);
    expect(f0.map((f) => f.key)).toEqual(['offset', 'depthLeft', 'depthRight']);
    const left0 = f0[1]!.value, right0 = f0[2]!.value;
    const delta = wallDeltaFromDim(p, base.units, chain, 'depthLeft', left0 - 0.25);
    expect(delta).toBeCloseTo(0.25, 3);
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta }]);
    const dep = roomDepths(res.parts![0]!, res.variant.units, 'w28');
    expect(dep.left!.depth).toBeCloseTo(left0 - 0.25, 2);
    expect(dep.right!.depth).toBeCloseTo(right0 + 0.25, 2);
    expect(wallDeltaFromDim(p, base.units, chain, 'depthRight', right0 + 0.5)).toBeCloseTo(0.5, 3);
    expect(wallDeltaFromDim(p, base.units, chain, 'offset', -0.3)).toBeCloseTo(-0.3, 3);
    // Felder während des Ziehens folgen dem Versatz
    const f1 = wallDims(p, base.units, chain, 0.25, label);
    expect(f1[1]!.value).toBeCloseTo(left0 - 0.25, 3);
  });
});

describe('Wand einfügen', () => {
  const { part: p, units } = box();
  const ctx = { part: p, units, roomId: 'r1', angle: 90, geom: snapGeometry(p, units) };
  it('nur Raster: lichter Abstand zur näheren Raumkante in Rasterschritten', () => {
    const r = snapWallInsertDrag(ctx, [1.33, 2], GRID);
    expect(r.p).not.toBeNull();
    const d = wallAddDims(ctx, r.p!, VIEW)!;
    expect(d.fields[0]!.key).toBe('distance');
    expect(d.fields[0]!.value).toBeCloseTo(1.1875, 3);
    expect(d.fields[1]!.value).toBeCloseTo(90, 6);
    expect(canAddWall(p, units, { id: 'nw', roomId: 'r1', p: r.p!, angle: 90 })).toBe(true);
  });
  it('Objektfang: Fläche der neuen Wand in der Flucht der schiefen Außenwand-Ecke bzw. Raummitte', () => {
    const r = snapWallInsertDrag(ctx, [2.01, 2.4], { kinds: ALL, scale: 0.01 });
    expect(r.snap.kind).toBe('midpoint');
    expect(r.p![0]).toBeCloseTo(2, 6);
  });
  it('Alt: frei', () => {
    const r = snapWallInsertDrag(ctx, [1.333, 2], { kinds: ALL, scale: 0.01, free: true });
    expect(r.p![0]).toBeCloseTo(1.333, 4);
  });
  it('Maßeingabe Abstand und Winkel: die Wand steht im eingegebenen Abstand', () => {
    const q: FpModelPt = [1.2, 2];
    const d0 = wallAddDims(ctx, q, VIEW)!;
    // Bezugskante ist die nähere (links, x = 0,1)
    expect(d0.fields[0]!.value).toBeCloseTo(1.2 - 0.1 - 0.05, 6);
    const r = wallAddFromDims(ctx, q, VIEW, d0.ref, 1.5, 90);
    expect(r.angle).toBeCloseTo(90, 6);
    expect(wallAddDims({ ...ctx, angle: r.angle }, r.p!, VIEW, d0.ref)!.fields[0]!.value).toBeCloseTo(1.5, 3);
    // Ausdruck und Winkel 0° (waagerecht): Abstand von der unteren Kante
    const h = wallAddFromDims(ctx, q, VIEW, wallAddDims({ ...ctx, angle: 0 }, q, VIEW)!.ref, 1.2 + 0.3, 0);
    expect(h.angle).toBeCloseTo(0, 6);
    expect(h.p![1]).toBeCloseTo(0.1 + 1.5 + 0.05, 6);
    expect(canAddWall(p, units, { id: 'nw', roomId: 'r1', p: h.p!, angle: h.angle })).toBe(true);
  });
});

describe('Möbel ziehen', () => {
  it('nur Raster: Weg in Rasterschritten ab dem Start, Wandklemmung bleibt', () => {
    const { part: p, units } = box();
    const f = p.furniture[0]!;
    const back0 = furnitureBack(p, f)!;
    const ctx = { part: p, f, geom: snapGeometry(p, units), rooms: units[0]!.rooms.map((r) => r.polygon), back0 };
    const r = snapFurnitureDrag(ctx, f, [back0[0] + 0.13, back0[1]], 0, { ...GRID, kinds: new Set<SnapKind>(['grid', 'face']) });
    expect(r.snap.kind).toBe('face');
    expect(r.pl.t).toBeCloseTo(2.125, 6);
    expect(r.pl.refWallId).toBe('s');
  });
  it('Ecke fängt an der Raumecke (Endpunkt), danach steht das Bett in der Ecke', () => {
    const { part: p, units } = box();
    const f = p.furniture[0]!;
    const back0 = furnitureBack(p, f)!;
    const ctx = { part: p, f, geom: snapGeometry(p, units), rooms: units[0]!.rooms.map((r) => r.polygon), back0 };
    const r = snapFurnitureDrag(ctx, f, [0.63, 0.12], 0, { kinds: ALL, scale: 0.005 });
    expect(r.snap.kind).toBe('endpoint');
    expect(r.pl.t).toBeCloseTo(0.6, 3);
    expect(r.pl.offset).toBeCloseTo(0.1, 3);
  });
  it('Fangart Wandfläche aus: kein Fang an der Wand, aber auch nicht in die Wand hinein', () => {
    const { part: p, units } = box();
    const f = p.furniture[0]!;
    const back0 = furnitureBack(p, f)!;
    const ctx = { part: p, f, geom: snapGeometry(p, units), rooms: units[0]!.rooms.map((r) => r.polygon), back0 };
    const away = snapFurnitureDrag(ctx, f, [2, 0.3], 0, { kinds: new Set<SnapKind>(['endpoint']), scale: 0.001 });
    expect(away.pl.snapped).toBe(false);
    expect(away.pl.offset).toBeCloseTo(0.3, 3);
    const into = snapFurnitureDrag(ctx, f, [2, 0.02], 0, { kinds: new Set<SnapKind>(['endpoint']), scale: 0.001 });
    expect(into.pl.offset).toBeGreaterThanOrEqual(0.1 - 1e-3);
  });
  it('Maßeingabe Länge, Richtung, Drehung', () => {
    const { part: p, units } = box();
    const f = p.furniture[0]!;
    const rs = units[0]!.rooms.map((r) => r.polygon);
    const pl = furnitureFromDims(p, f, rs, VIEW, { length: 0.5, direction: 90, rotate: 0 })!;
    expect(pl.offset).toBeCloseTo(0.6, 3);
    expect(pl.t).toBeCloseTo(2, 3);
    const back = furnitureBack(p, { ...f, ...pl })!;
    const dims = furnitureDims(VIEW, furnitureBack(p, f)!, f, { back, rotation: pl.rotation });
    expect(dims.map((d) => [d.key, d.value])).toEqual([['length', 0.5], ['direction', 90], ['rotate', 0]]);
    const turned = furnitureFromDims(p, f, rs, VIEW, { length: 0, direction: 0, rotate: 90 })!;
    expect(turned.rotation).toBe(90);
  });
  it('Fixture Neustadt: Gruppenglied (Stuhl) lässt sich mit Raster ziehen', () => {
    const p = part();
    const chair = p.furniture.find((x) => x.group && x.group !== x.id && x.refWallId);
    if (!chair) return;
    const back0 = furnitureBack(p, chair)!;
    const ctx = { part: p, f: chair, geom: snapGeometry(p, base.units), rooms: rooms(), back0 };
    const r = snapFurnitureDrag(ctx, chair, [back0[0] + 0.07, back0[1]], chair.rotation, GRID);
    const plain = placeFurniture(p, chair, [back0[0] + 0.0625, back0[1]], chair.rotation, { turn: true, rooms: rooms(), faceSnap: false });
    expect(r.pl.t).toBeCloseTo(plain.t, 6);
  });
});

describe('Türen und Fenster', () => {
  const p = part();
  const d = p.doors.find((x) => x.id === 'd2')!;
  const geom = snapGeometry(p, base.units);
  it('nur Raster: Pfeiler auf Seite a in Rasterschritten', () => {
    const ctx = { part: p, wallId: d.wallId, width: d.width, geom, t0: d.t, exclude: new Set([d.id]) };
    const r = snapOpeningDrag(ctx, d.t + 0.21, GRID);
    const st = wallStretch(p, d.wallId, d.t)!;
    expect(((r.t - d.width / 2 - st[0]) / WALL_GRID_M) % 1).toBeCloseTo(0, 6);
  });
  it('Objektfang an einer Querwand bzw. Raumecke', () => {
    const ctx = { part: p, wallId: d.wallId, width: d.width, geom, t0: d.t, exclude: new Set([d.id]) };
    const r = snapOpeningDrag(ctx, d.t + 0.3, { kinds: ALL, scale: 0.02 });
    expect(r.snap.kind).not.toBeNull();
  });
  it('Maßeingabe Pfeiler und Versatz', () => {
    const ex = new Set([d.id]);
    const t = openingTFromDim(p, d.wallId, d.t, d.width, ex, VIEW, 'pierA', 0.5)!;
    expect(openingPiers(p, d.wallId, clampDoorT(p, d, t), d.width, ex)!.left).toBeCloseTo(0.5, 3);
    const dims = openingDims(p, d.wallId, d.t, t, d.width, ex, VIEW);
    expect(dims[0]!.key).toBe('offset');
    expect(dims.find((x) => x.key === 'pierA')!.value).toBeCloseTo(0.5, 3);
    const t2 = openingTFromDim(p, d.wallId, d.t, d.width, ex, VIEW, 'offset', 0.2)!;
    expect(Math.abs(t2 - d.t)).toBeCloseTo(0.2, 6);
  });
});

describe('Ansicht', () => {
  it('Winkel und Drehsinn auch bei gedrehtem und gespiegeltem Blatt', () => {
    const c = Math.cos(0.6), s = Math.sin(0.6);
    // gedreht, SVG-y nach unten (gespiegelt gegenüber dem Modell)
    const m = viewMapOf((p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]);
    for (const deg of [0, 33, 90, 200]) {
      const v = modelDirOf(m, deg);
      expect(((viewDeg(m, v) - deg + 540) % 360) - 180).toBeCloseTo(0, 6);
    }
    expect(viewSense(m)).toBe(-1);
    expect(viewSense(VIEW)).toBe(1);
  });
});
