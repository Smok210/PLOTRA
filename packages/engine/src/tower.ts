/**
 * Section → point tower. One section of a detailed (polyline) building becomes a free-standing
 * rectangular building – square-ish ones get the point house plan with an inner core (floorplan.ts, `isPointBlock`).
 * The rest of the building is kept: the sections before and after it become their own buildings with their plans and
 * storeys unchanged (a closed ring stays one open building). Used by the face push in the app, the agent and the
 * generator's high point.
 *
 * World = evaluation frame (x east, y north); buildings carry `transformation.position` (+ rotation in degrees).
 */
import { assembleBuilding, type AssembledBuilding, type BlockSpec } from './building.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from './defaults.js';
import { convexOverlap } from './garage.js';
import { add, dist, dot, mul, norm, rotate, sub, type V } from './geometry.js';
import { isPointBlock } from './floorplan.js';
import type { Building, DetailedDetailing } from './types.js';

export interface TowerOptions {
  /** explicit world rectangle (4 corners) – e.g. from the face push in the app */
  rect?: V[];
  /**
   * default rectangle: the section's bounding rectangle, deepened towards the inside of the building (courtyard) to
   * this depth at most (m, default 20 – enough for an inner core), never into other sections
   */
  maxDepth?: number;
  /** ids for the split-off parts */
  newId: () => string;
  /** extension towards the inside in m (overrides the automatic one; 0 = keep the section depth) */
  extend?: number;
}

export interface TowerResult {
  /** the tower first, then the remaining parts (the first remaining part keeps the building id if it exists) */
  buildings: AssembledBuilding[];
  tower: AssembledBuilding;
  rect: V[];
  messages: string[];
}

const toWorldFn = (b: Building) => {
  const r = b.transformation.rotation ?? 0;
  const pos = b.transformation.position;
  return (p: V): V => add(rotate(p, r), { x: pos.x, y: pos.y });
};

/** rectangles of the strips of a centreline (corner joints extended by half the depth of the neighbouring leg) */
function sectionRects(cl: V[], w0: number, ws?: readonly number[]): V[][] {
  const out: V[][] = [];
  for (let i = 0; i + 1 < cl.length; i++) {
    const a = cl[i];
    const b = cl[i + 1];
    if (dist(a, b) < 1e-6) continue;
    // Tiefe je Schenkel: eigene Tiefe des Segments
    const w = ws?.[i] ?? w0;
    const d = norm(sub(b, a));
    const n = { x: -d.y * (w / 2), y: d.x * (w / 2) };
    // Gehrung wie buildStrips (floorplan.ts): rückwärts bis an die Innenfassade des vorigen, vorwärts bis an die Außenfassade
    // des folgenden Schenkels – also je um die halbe Tiefe des Nachbarschenkels
    const wPrev = ws?.[i - 1] ?? w0;
    const wNext = ws?.[i + 1] ?? w0;
    const a2 = i > 0 ? sub(a, mul(d, wPrev / 2)) : a;
    const b2 = i + 2 < cl.length ? add(b, mul(d, wNext / 2)) : b;
    out.push([sub(a2, n), sub(b2, n), add(b2, n), add(a2, n)]);
  }
  return out;
}

/** centreline (along the longer side, through the middle) and width of a rectangle */
export function rectToBar(rect: V[]): { centerline: V[]; width: number; length: number } {
  const e0 = dist(rect[0], rect[1]);
  const e1 = dist(rect[1], rect[2]);
  const [p, q, r] = e0 >= e1 ? [rect[0], rect[1], rect[3]] : [rect[1], rect[2], rect[0]];
  const along = e0 >= e1 ? e0 : e1;
  const across = e0 >= e1 ? e1 : e0;
  const off = mul(sub(r, p), 0.5);
  return { centerline: [add(p, off), add(q, off)], width: across, length: along };
}

/**
 * tower sides (x0 start, x1 end, y0 right, y1 left of the centreline) touched by other parts: collinear edges within
 * 0.5 m overlapping by more than 1 m; covered up to the highest touching part
 */
function coveredSides(bar: { centerline: V[]; width: number }, others: { rects: V[][]; floors: number }[]): { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[] {
  const [a, b] = bar.centerline;
  const d = norm(sub(b, a));
  const n = { x: -d.y, y: d.x };
  const L = dist(a, b);
  const hw = bar.width / 2;
  // each side as a line: point, direction, extent along it
  const sides: { side: 'x0' | 'x1' | 'y0' | 'y1'; p: V; u: V; len: number }[] = [
    { side: 'y0', p: sub(a, mul(n, hw)), u: d, len: L },
    { side: 'y1', p: add(a, mul(n, hw)), u: d, len: L },
    { side: 'x0', p: sub(a, mul(n, hw)), u: n, len: 2 * hw },
    { side: 'x1', p: sub(b, mul(n, hw)), u: n, len: 2 * hw },
  ];
  const out: { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[] = [];
  for (const sd of sides) {
    const off = { x: -sd.u.y, y: sd.u.x };
    let floors = 0;
    for (const o of others)
      for (const r of o.rects)
        for (let i = 0; i < 4; i++) {
          const p = r[i];
          const q = r[(i + 1) % 4];
          const e = sub(q, p);
          const el = Math.hypot(e.x, e.y);
          if (el < 1e-6 || Math.abs(dot(norm(e), sd.u)) < 0.99) continue;
          if (Math.abs(dot(sub(p, sd.p), off)) > 0.5 || Math.abs(dot(sub(q, sd.p), off)) > 0.5) continue;
          const t0 = dot(sub(p, sd.p), sd.u);
          const t1 = dot(sub(q, sd.p), sd.u);
          const overlap = Math.min(sd.len, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
          if (overlap > 1) floors = Math.max(floors, o.floors);
        }
    if (floors > 0) out.push({ side: sd.side, floors });
  }
  return out;
}

export function sectionToTower(b: Building, k: number, opts: TowerOptions): TowerResult {
  if (b.detailing?.type !== 'detailed' || b.footprint.type !== 'polyline') throw new Error('Only detailed buildings have sections.');
  const det = b.detailing as DetailedDetailing;
  const blocks = det.blocks;
  if (k < 0 || k >= blocks.length) throw new Error(`Section ${k} does not exist.`);
  const W = toWorldFn(b);
  const w = b.footprint.width;
  const cls = blocks.map((bl) => bl.centerline.map(W));
  const pts = b.footprint.points.map(W);
  const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.05;
  const messages: string[] = [];
  const bl = blocks[k];

  // --- the tower rectangle
  let rect = opts.rect;
  if (!rect) {
    const cl = cls[k];
    const axis = norm(sub(cl[1], cl[0]));
    const nrm = { x: -axis.y, y: axis.x };
    const corners = sectionRects(cl, w, bl.widths).flat();
    const u = corners.map((p) => dot(p, axis));
    const v = corners.map((p) => dot(p, nrm));
    let [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
    // inside of the building: towards the centroid of the whole footprint (courtyard / concave side)
    const c = mul(pts.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / pts.length);
    const mid = mul(add(cl[0], cl[cl.length - 1]), 0.5);
    const inward = dot(sub(c, mid), nrm) >= 0 ? 1 : -1;
    const others = cls.flatMap((o, i) => (i === k ? [] : sectionRects(o, w, blocks[i].widths)));
    const rectOf = (a0: number, a1: number, b0: number, b1: number) =>
      [
        { u: a0, v: b0 },
        { u: a1, v: b0 },
        { u: a1, v: b1 },
        { u: a0, v: b1 },
      ].map((p) => add(mul(axis, p.u), mul(nrm, p.v)));
    const depth0 = v1 - v0;
    const want = opts.extend !== undefined ? opts.extend : Math.max(0, Math.min(opts.maxDepth ?? 20, u1 - u0) - depth0);
    let ext = want;
    // never into other sections of the building (shrink in 1 m steps)
    for (; ext > 0; ext -= 1) {
      const r = inward > 0 ? rectOf(u0, u1, v0, v1 + ext) : rectOf(u0, u1, v0 - ext, v1);
      if (!others.some((o) => convexOverlap(r, o, 0.1))) break;
    }
    ext = Math.max(0, ext);
    if (ext < want - 0.5) messages.push(`The tower could only be deepened by ${ext.toFixed(0)} m (other sections in the way).`);
    if (inward > 0) v1 += ext;
    else v0 -= ext;
    rect = rectOf(u0, u1, v0, v1);
  }
  const bar = rectToBar(rect);
  const point = isPointBlock(1, bar.length, bar.width, true, true);
  // sides of the tower against the remaining sections: covered up to their storeys (those storeys get a plan whose
  // units all keep a free facade – see floorplan.ts layoutPointCovered)
  const covered = coveredSides(bar, cls.map((cl, j) => ({ rects: j === k ? [] : sectionRects(cl, w, blocks[j].widths), floors: blocks[j].numberOfFloors })));
  const towerSpec: BlockSpec = {
    centerline: bar.centerline,
    // square-ish → point house (inner core); otherwise the slab family chooses by length/depth
    typologyId: point ? 'AO4_a' : bl.typologyId,
    startGable: true,
    endGable: true,
    corner: false,
    numberOfFloors: bl.numberOfFloors,
    floorFunctionIds: bl.floorFunctionIds,
    zOffset: bl.zOffset,
    roof: bl.roof,
    allowFamilyChange: !point,
    ...(covered.length ? { covered } : {}),
  };
  const common = {
    firstFloorHeight: bl.firstFloorHeight,
    floorHeight: bl.floorHeight,
    targetUnitDistribution: b.targets?.targetUnitDistribution ?? ({} as any),
    cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    // tower and rest abut each other: one building complex for the Abstandsflächen
    properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), complexId: (b.properties as { complexId?: string } | undefined)?.complexId ?? b.id } as Building['properties'],
    facadeAlignment: det.facadeAlignment,
  };
  const tower = assembleBuilding({ id: blocks.length > 1 ? opts.newId() : b.id, points: bar.centerline, width: bar.width, blocks: [towerSpec], ...common });

  // --- the remaining sections, unchanged (plans kept via their variants)
  const runs: number[][] = [];
  if (closed) {
    const run: number[] = [];
    for (let j = 1; j < blocks.length; j++) run.push((k + j) % blocks.length);
    if (run.length) runs.push(run);
  } else {
    if (k > 0) runs.push([...Array(k).keys()]);
    if (k < blocks.length - 1) runs.push([...Array(blocks.length - k - 1).keys()].map((j) => k + 1 + j));
  }
  const rest = runs.map((run, ri) => {
    const points: V[] = [];
    for (const j of run) for (const p of cls[j]) if (!points.length || dist(points[points.length - 1], p) > 0.01) points.push(p);
    const first = run[0];
    const last = run[run.length - 1];
    const specs: BlockSpec[] = run.map((j) => {
      const o = blocks[j];
      return {
        centerline: cls[j],
        ...(o.widths?.length ? { widths: o.widths.slice() } : {}),
        typologyId: o.typologyId,
        variantId: o.variantId,
        // ends at the tower abut it; the building's own ends stay gables
        startGable: j === first && !closed && first === 0,
        endGable: j === last && !closed && last === blocks.length - 1,
        corner: o.centerline.length >= 3,
        numberOfFloors: o.numberOfFloors,
        floorFunctionIds: o.floorFunctionIds,
        isFlipped: o.isFlipped,
        isMirrored: o.isMirrored,
        zOffset: o.zOffset,
        floorsBelowLevelZero: o.floorsBelowLevelZero,
        roof: o.roof,
      };
    });
    return assembleBuilding({ id: ri === 0 ? b.id : opts.newId(), points, width: w, blocks: specs, ...common, firstFloorHeight: blocks[first].firstFloorHeight, floorHeight: blocks[first].floorHeight });
  });
  return { buildings: [tower, ...rest], tower, rect, messages };
}
