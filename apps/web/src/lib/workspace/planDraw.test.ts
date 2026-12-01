// Zeichenwerkzeuge (Dok. 57 E3): Zustandsmaschine, Geometrie, Wände aus Zügen und ihre Prüfung am Neustadt-Plan (1-Zi, Wohnen 33,3 m²).

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { drawBack, drawClick, drawEnter, drawMove, drawPreview, drawSegments, drawStart, polar, rectCorners, trimSegment, type DrawState } from './planDraw';
import { checkOps, drawGeomReason, drawOps, snapDrawPoint, wallEnds, wallRotateSubject } from './planDrawBind';
import { applyPlanOps, type PlanOp } from './planEdit';
import { snapGeometry } from './planSnapBind';
import { SNAP_KINDS } from './planSnap';
import type { FpModel, FpVariant } from './floorPlanDto';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const neustadt = load('planModel-zeile-neustadt');
const part = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
const clicks = (s: DrawState, pts: [number, number][]) => pts.reduce((acc, p) => drawClick(acc.state, p), { state: s, finish: null } as ReturnType<typeof drawClick>);
const ids = (k: number) => `nwt${k}`;

describe('Zustandsmaschine', () => {
  it('Polylinie: Punkte setzen, Rücktaste, Enter beendet ab einem Abschnitt; derselbe Punkt (Doppelklick) zählt nicht', () => {
    let s = drawStart('wall');
    expect(drawEnter(s)).toBeNull();
    s = clicks(s, [[0, 0], [2, 0], [2, 0], [2, 3]]).state;
    expect(s.pts).toEqual([[0, 0], [2, 0], [2, 3]]);
    s = drawBack(s);
    expect(s.pts).toEqual([[0, 0], [2, 0]]);
    expect(drawEnter(s)).toBe('open');
    expect(drawSegments(s, 'open')).toEqual([[[0, 0], [2, 0]]]);
    const pv = drawPreview(drawMove(s, [2, 1]));
    expect(pv.placed).toHaveLength(1);
    expect(pv.rubber).toEqual([[[2, 0], [2, 1]]]);
  });
  it('Polygon: schließt mit Klick auf den Startpunkt (ab drei Punkten) bzw. Enter; Schließlinie in der Vorschau', () => {
    const s = clicks(drawStart('polygon'), [[0, 0], [3, 0], [3, 2]]).state;
    expect(drawPreview(drawMove(s, [1, 2])).closing).toEqual([[1, 2], [0, 0]]);
    const r = drawClick(s, [0, 0]);
    expect(r.finish).toBe('closed');
    expect(drawSegments(r.state, 'closed')).toHaveLength(3);
    expect(drawEnter(s)).toBe('closed');
  });
  it('Rechteck: Kante, dann Tiefe; schief möglich, zu flach wird nicht gesetzt', () => {
    let r = clicks(drawStart('rect'), [[0, 0], [2, 1]]);
    expect(r.finish).toBeNull();
    expect(drawClick(r.state, [2.02, 0.98]).finish).toBeNull();
    r = drawClick(r.state, [1, 3]);
    expect(r.finish).toBe('closed');
    const segs = drawSegments(r.state, 'closed');
    expect(segs).toHaveLength(4);
    const c = rectCorners([0, 0], [2, 1], [1, 3])!;
    // rechte Winkel: Kante · Tiefe = 0
    const e = [c[1][0] - c[0][0], c[1][1] - c[0][1]], d = [c[3][0] - c[0][0], c[3][1] - c[0][1]];
    expect(e[0] * d[0] + e[1] * d[1]).toBeCloseTo(0, 9);
  });
  it('Hilfslinie und Messen: zwei Klicks', () => {
    expect(clicks(drawStart('guide'), [[0, 0], [1, 1]]).finish).toBe('open');
    expect(clicks(drawStart('measure'), [[0, 0]]).finish).toBeNull();
  });
  it('polar: Richtung auf 0,1°, Länge im Raster', () => {
    const p = polar([0, 0], [3.01, 0.2], 0.0625);
    const deg = (Math.atan2(p[1], p[0]) * 180) / Math.PI;
    expect(Math.round(deg * 10) / 10).toBeCloseTo(deg, 9);
    expect(Math.hypot(p[0], p[1]) / 0.0625).toBeCloseTo(Math.round(Math.hypot(p[0], p[1]) / 0.0625), 9);
  });
  it('Ausschneiden: Teile auf bestehenden Wänden (Achse oder Fläche) entfallen, Rest bleibt', () => {
    const walls = [{ a: [0, 0] as const, b: [4, 0] as const, thickness: 0.24 }];
    expect(trimSegment([0, 0], [4, 0], 0.1, walls)).toEqual([]);
    expect(trimSegment([0, 0.12], [3, 0.12], 0.1, walls)).toEqual([]);
    expect(trimSegment([-2, 0.12], [3, 0.12], 0.1, walls)).toEqual([[[-2, 0.12], [0, 0.12]]]);
    expect(trimSegment([0, 0.5], [3, 0.5], 0.1, walls)).toHaveLength(1);
  });
});

describe('Wände aus Zügen am Neustadt-Plan', () => {
  const p0 = part(neustadt);
  const wohnen = () => (v: FpVariant) => v.units.find((u) => u.index === 1)!;

  it('1-Zi → 2-Zi per L-Polylinie (Außenwand → Raum → Trennwand): ein Schritt, neuer Raum, Wohnungstyp 2-Zi', () => {
    const ops = drawOps(p0, [[[3, 0.175], [3, 3.2]], [[3, 3.2], [6.25, 3.2]]], 0.1, ids, true);
    expect(ops).toHaveLength(2);
    expect(ops.filter((o) => o.op === 'wall.draw' && o.door)).toHaveLength(1);
    expect(checkOps(neustadt, [], ops, p0)).toEqual([null, null]);
    const res = applyPlanOps(neustadt, ops);
    expect(res.skipped).toBe(0);
    const u = wohnen()(res.variant);
    expect(u.unitType).toBe('2Zi');
    expect(u.rooms).toHaveLength(5);
  });

  it('Rechteckraum in der Ecke: Kanten auf den Außenwänden entfallen, zwei Wände mit T-Stoß bilden den Abstellraum', () => {
    const r = clicks(drawStart('rect'), [[0.175, 0.175], [2, 0.175], [2, 1.8]]);
    expect(r.finish).toBe('closed');
    const ops = drawOps(p0, drawSegments(r.state, 'closed'), 0.1, ids, false);
    expect(ops).toHaveLength(2);
    const res = applyPlanOps(neustadt, ops);
    expect(res.skipped).toBe(0);
    const u = wohnen()(res.variant);
    expect(u.rooms).toHaveLength(5);
    const want = (2 - 0.35 - 0.05) * (1.8 - 0.35 - 0.05);
    const small = u.rooms.find((x) => Math.abs(x.areaM2 - want) < 0.05)!;
    expect(small.type).toBe('ABSTELL');
  });

  it('abgelehnt mit Grund: Kreuzung der Trennwand, Anschluss unter 15°, auf einer Wand', () => {
    expect(drawGeomReason(p0, [3, 3], [7, 3])).toBe('cross');
    const [op] = drawOps(p0, [[[3, 3], [7, 3]]], 0.1, ids, false);
    expect(checkOps(neustadt, [], [op!], p0)).toEqual(['cross']);
    // 10° an die Außenwand
    const t = Math.tan((10 * Math.PI) / 180);
    expect(drawGeomReason(p0, [1, 0.175], [4, 0.175 + 3 * t])).toBe('flat');
    expect(drawGeomReason(p0, [1, 0.175], [4, 0.175])).toBe('overlap');
  });

  it('Fang beim Zeichnen: Endpunkt der Wand, sonst polar im Raster', () => {
    const geom = snapGeometry(p0, neustadt.units);
    const o = { kinds: new Set(SNAP_KINDS.filter((k) => k !== 'step15')), scale: 0.02 };
    expect(snapDrawPoint({ geom, guides: [], pts: [], base: null }, [2.43, 6.16], o).kind).toBe('endpoint');
    const r = snapDrawPoint({ geom, guides: [], pts: [[3, 3]], base: [3, 3] }, [4.37, 4.11], { ...o, kinds: new Set(['grid'] as const) });
    expect(Math.hypot(r.point[0] - 3, r.point[1] - 3) / 0.0625).toBeCloseTo(Math.round(Math.hypot(r.point[0] - 3, r.point[1] - 3) / 0.0625), 6);
  });

  it('Wand drehen: um das Ende am T-Stoß, das freie Ende wandert als node.move; 7,5° ergibt 7,5°', () => {
    const draw: PlanOp = { op: 'wall.draw', id: 'nwr', a: [1.5, 6.15], b: [1.5, 4] };
    const r0 = applyPlanOps(neustadt, [draw]);
    expect(r0.skipped).toBe(0);
    const p1 = r0.parts![0]!;
    const ends = wallEnds(p1, 'nwr')!;
    const pivotEnd = ends[0].host ? 0 : 1;
    const sub = wallRotateSubject(p1, 'nwr', pivotEnd)!;
    expect(sub.fixedPivot).toBe(true);
    const op = sub.op(7.5, sub.center)!;
    expect(op.op).toBe('node.move');
    const res = applyPlanOps(neustadt, [draw, op]);
    expect(res.skipped).toBe(0);
    const w = res.parts![0]!.walls.find((x) => x.id === 'nwr')!;
    const deg = (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI;
    expect(Math.abs(Math.abs(deg) - 90)).toBeCloseTo(7.5, 2);
    // Winkelfang: 1° neben rechtwinklig zur Querwand rastet ein
    expect(sub.candidates(sub.center).some((c) => c.kind === 'parallel')).toBe(true);
    // B: anderes Ende als Drehpunkt
    expect(sub.swap!()!.center).toEqual(ends[1 - pivotEnd]!.p);
  });
});
