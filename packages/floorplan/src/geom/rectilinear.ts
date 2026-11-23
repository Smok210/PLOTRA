import type { Mm, Polygon, Rect } from '@/model';
import { InvariantError } from '@/core';
import {
  cellAt, cellsToPolygons, emptyGrid, gridFromPolygon, gridToRects, paintRect, prefixCounts, uniqSorted,
  type CellGrid,
} from './cells';
import { isRectilinear, polygonBBox } from './polygon';
import { aspect, areaMm2, expandRect, intersection } from './rect';

function assertRectilinear(p: Polygon, fn: string): void {
  if (!isRectilinear(p)) throw new InvariantError(`${fn}: Polygon ist nicht rechtwinklig`);
}

function largestOrEmpty(ps: Polygon[]): Polygon {
  return ps[0] ?? { outer: [] };
}

/**
 * Exact inner offset (d > 0, erosion by the axis-aligned square of half-width d = miter offset) or outer
 * offset (d < 0, dilation) of a rectilinear polygon. Holes grow/shrink accordingly. If the result falls
 * apart, the largest component is returned (deterministic); an empty result is { outer: [] }.
 */
export function insetRectilinear(p: Polygon, d: Mm): Polygon {
  assertRectilinear(p, 'insetRectilinear');
  if (!Number.isInteger(d)) throw new InvariantError(`insetRectilinear: d=${d} ist keine ganze Zahl`);
  const bb = polygonBBox(p);
  const ad = Math.abs(d);
  const frame: Rect = expandRect(bb, ad);
  const g0 = gridFromPolygon(p, [frame.x0, frame.x1], [frame.y0, frame.y1]);
  if (d === 0) return largestOrEmpty(cellsToPolygons(g0));

  if (d < 0) {
    const grown = gridToRects(g0).map((r) => expandRect(r, ad));
    const xs = uniqSorted(grown.flatMap((r) => [r.x0, r.x1]));
    const ys = uniqSorted(grown.flatMap((r) => [r.y0, r.y1]));
    const g = emptyGrid(xs, ys);
    for (const r of grown) paintRect(g, r, 1);
    return largestOrEmpty(cellsToPolygons(g));
  }

  // erosion: P minus (complement ⊕ square(d))
  const comp: CellGrid = { ...g0, occ: g0.occ.map((v) => (v ? 0 : 1)) };
  const blockers = gridToRects(comp)
    .map((r) => intersection(expandRect(r, d), frame))
    .filter((r): r is Rect => r !== null);
  const pts = [p.outer, ...(p.holes ?? [])].flat();
  const xs = [frame.x0, frame.x1, ...pts.flatMap((v) => [v.x - d, v.x, v.x + d])].filter((x) => x >= frame.x0 && x <= frame.x1);
  const ys = [frame.y0, frame.y1, ...pts.flatMap((v) => [v.y - d, v.y, v.y + d])].filter((y) => y >= frame.y0 && y <= frame.y1);
  const g1 = gridFromPolygon(p, xs, ys);
  for (const r of blockers) paintRect(g1, r, 0);
  return largestOrEmpty(cellsToPolygons(g1));
}

interface CellRect {
  i0: number;
  j0: number;
  i1: number;
  j1: number;
}

function maximalCellRects(g: CellGrid): CellRect[] {
  const count = prefixCounts(g);
  const full = (i0: number, j0: number, i1: number, j1: number) =>
    i0 >= 0 && j0 >= 0 && i1 <= g.nx && j1 <= g.ny && count(i0, j0, i1, j1) === (i1 - i0) * (j1 - j0);
  const out: CellRect[] = [];
  const seen = new Set<string>();
  for (let j0 = 0; j0 < g.ny; j0++) {
    for (let i0 = 0; i0 < g.nx; i0++) {
      if (!cellAt(g, i0, j0)) continue;
      for (let i1 = i0 + 1; i1 <= g.nx && cellAt(g, i1 - 1, j0); i1++) {
        let j1 = j0 + 1;
        while (j1 < g.ny && full(i0, j1, i1, j1 + 1)) j1++;
        // maximality: cannot grow left, right or down (up is maximal by construction)
        if (full(i0 - 1, j0, i0, j1) || full(i1, j0, i1 + 1, j1) || full(i0, j0 - 1, i1, j0)) continue;
        const key = `${i0},${j0},${i1},${j1}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ i0, j0, i1, j1 });
        }
      }
    }
  }
  return out;
}

function toRect(g: CellGrid, c: CellRect): Rect {
  return { x0: g.xs[c.i0] as number, y0: g.ys[c.j0] as number, x1: g.xs[c.i1] as number, y1: g.ys[c.j1] as number };
}

function sortRects(rs: Rect[], minArmRatio: number): Rect[] {
  return rs.sort((a, b) => {
    const armA = aspect(a) >= minArmRatio ? 0 : 1;
    const armB = aspect(b) >= minArmRatio ? 0 : 1;
    return armA - armB || areaMm2(b) - areaMm2(a) || a.y0 - b.y0 || a.x0 - b.x0 || a.x1 - b.x1 || a.y1 - b.y1;
  });
}

/**
 * All maximal axis-aligned rectangles inside a rectilinear polygon (may overlap), arms first
 * (long side ≥ 1.5 · short side), then by area desc, then position.
 */
export function maxRectDecomposition(p: Polygon): Rect[] {
  assertRectilinear(p, 'maxRectDecomposition');
  const g = gridFromPolygon(p);
  return sortRects(maximalCellRects(g).map((c) => toRect(g, c)), 1.5);
}

/**
 * Splits a rectilinear plate into arms and joint cells (architektur-generator §4.2 step 4).
 * Arm candidates are maximal rectangles with long ≥ minArmRatio · short; they are taken greedily (area desc)
 * if at least a third of their area is still uncovered. Cells covered by ≥ 2 chosen arms, and cells covered by
 * none, become joints. Arms are returned as their exclusive pieces. arms ∪ joints = polygon, no overlap.
 * Shapes without any arm (e.g. Punkthaus squares) return arms = [] and the whole plate as joints.
 *
 * Second pass (only with `secondPass = true`; Eckabschnitt, 12.11.2026): if the first pass leaves cells uncovered that hold a rectangle with a short
 * side ≥ {@link SECOND_PASS_MIN_SIDE_MM} and make up ≥ {@link SECOND_PASS_MIN_MM2} together (the short leg of an L behind
 * the corner square: ≈ 4,9 × 12,3 m, its maximal rectangles are squat), the candidates are taken again with aspect ≥ 1
 * and at least {@link SECOND_PASS_FRESH_SHARE} of their area fresh – the corner square becomes the joint of two arms.
 * The result is only used if it has ≥ 2 arms and more than the first pass (a single squat rectangle never changes).
 * TODO(arch §4.2): T/U-specific roles and bump filtering are refined by gen/floor (A4).
 */
export function decomposeArms(p: Polygon, minArmRatio = 1.5, secondPass: boolean | 'leg' = false): { arms: Rect[]; joints: Rect[] } {
  assertRectilinear(p, 'decomposeArms');
  const g = gridFromPolygon(p);
  const cellArea = (i: number, j: number) => ((g.xs[i + 1] as number) - (g.xs[i] as number)) * ((g.ys[j + 1] as number) - (g.ys[j] as number));
  const all = maximalCellRects(g);
  const first = takeArms(g, all.filter((c) => aspect(toRect(g, c)) >= minArmRatio), 3, cellArea);
  let pick = first;
  const open: CellGrid = { ...g, occ: g.occ.map((v, q) => (v && !first.cover[q] ? 1 : 0)) };
  let openArea = 0;
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) if (open.occ[j * g.nx + i]) openArea += cellArea(i, j);
  const minOpen = secondPass === 'leg' ? SECOND_PASS_LEG_MIN_MM2 : SECOND_PASS_MIN_MM2;
  if (secondPass && openArea >= minOpen) {
    const widest = maximalCellRects(open).reduce((m, c) => Math.max(m, Math.min(toRect(g, c).x1 - toRect(g, c).x0, toRect(g, c).y1 - toRect(g, c).y0)), 0);
    if (widest >= (secondPass === 'leg' ? SECOND_PASS_LEG_MIN_SIDE_MM : SECOND_PASS_MIN_SIDE_MM)) {
      const second = takeArms(g, all, 1 / SECOND_PASS_FRESH_SHARE, cellArea);
      if (second.chosen.length >= 2 && second.chosen.length > first.chosen.length) pick = second;
    }
  }
  const { chosen, cover, owner } = pick;
  const arms: Rect[] = [];
  for (let k = 0; k < chosen.length; k++) {
    const sub: CellGrid = { ...g, occ: g.occ.map((v, q) => (v && cover[q] === 1 && owner[q] === k ? 1 : 0)) };
    arms.push(...gridToRects(sub));
  }
  const jointGrid: CellGrid = { ...g, occ: g.occ.map((v, q) => (v && cover[q] !== 1 ? 1 : 0)) };
  const joints = gridToRects(jointGrid);
  const byPos = (a: Rect, b: Rect) => a.y0 - b.y0 || a.x0 - b.x0;
  return { arms: arms.sort((a, b) => areaMm2(b) - areaMm2(a) || byPos(a, b)), joints: joints.sort(byPos) };
}

/** Second pass of {@link decomposeArms}: uncovered cells together at least this large [mm²] (20 m²). */
const SECOND_PASS_MIN_MM2 = 20_000_000;
/** Second pass: the uncovered cells hold a rectangle with a short side of at least this [mm] (3 m). */
const SECOND_PASS_MIN_SIDE_MM = 3000;
/**
 * Second pass for a plate whose L shape is fixed by an anchored division (fields with several tiles, e.g. the cross division of the
 * windmill, Dok. 69 §15): the short leg beside the core is a part of the unit, not fringe – it is kept from 10 m² and 2,5 m width
 * (Messung 22.11.2026, unregelmäßiger Turm: Schenkel 2,75 × 6,43 m = 17,7 m² fiel als Restfläche weg, die Wohnung lag dort ohne Fassade)
 */
const SECOND_PASS_LEG_MIN_MM2 = 10_000_000;
const SECOND_PASS_LEG_MIN_SIDE_MM = 2500;
/** Second pass: least fresh share of a candidate's area (0,25 ließ den kurzen Schenkel 13,3 × 4,1 m einer schiefen Ecke, Tiefe 14 m, als Restfläche fallen: 23,7 %) */
const SECOND_PASS_FRESH_SHARE = 0.2;

/** Greedy arm choice (area desc): a candidate is taken if fresh · freshDiv ≥ total, i.e. fresh ≥ total / freshDiv. */
function takeArms(g: CellGrid, cands0: CellRect[], freshDiv: number, cellArea: (i: number, j: number) => number): { chosen: CellRect[]; cover: Uint16Array; owner: Int32Array } {
  const cands = [...cands0].sort((a, b) => {
    const ra = toRect(g, a);
    const rb = toRect(g, b);
    return areaMm2(rb) - areaMm2(ra) || ra.y0 - rb.y0 || ra.x0 - rb.x0;
  });
  const cover = new Uint16Array(g.nx * g.ny);
  const owner = new Int32Array(g.nx * g.ny).fill(-1);
  const chosen: CellRect[] = [];
  for (const c of cands) {
    let total = 0;
    let fresh = 0;
    for (let j = c.j0; j < c.j1; j++)
      for (let i = c.i0; i < c.i1; i++) {
        const a = cellArea(i, j);
        total += a;
        if (!cover[j * g.nx + i]) fresh += a;
      }
    if (fresh * freshDiv < total) continue;
    const k = chosen.length;
    chosen.push(c);
    for (let j = c.j0; j < c.j1; j++)
      for (let i = c.i0; i < c.i1; i++) {
        const q = j * g.nx + i;
        cover[q] = (cover[q] as number) + 1;
        owner[q] = k;
      }
  }
  return { chosen, cover, owner };
}
