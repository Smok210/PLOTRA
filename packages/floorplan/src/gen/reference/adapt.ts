/**
 * RFC 014 U4 § 6.1 step 2 – adaptation of a reference unit to a slot (canonical frame):
 *  1. D4 transform (orientation from retrieve.ts),
 *  2. band raster: the x/y coordinates of the room outlines form bands; a piecewise-linear stretch maps them onto the
 *     slot (bands of service rooms – Diele, Flur, Bad, WC, Abstellraum – keep their size, the habitable bands take
 *     the difference; room order is preserved), band edges snap to the 125-mm grid, slot voids become band edges,
 *  3. cells of the band raster take the room that covers them (polygon test on 5 samples – non-orthogonal rooms are
 *     rasterised, i.e. clipped to the rectilinear slot outline),
 *  4. cells without a room (reference shaft, outline difference) go to the neighbour room with the longest contact
 *     (shaft cells preferably to a wet room).
 * The result is a labelled cell grid; match.ts assigns instance tags, pieces() turns the labels into room rects.
 */
import type { Mm, Rect, RoomType, Vec2 } from '@/model';
import { GRID_MM } from '@/model';
import { applyD4Point, d4ToOrigin } from '@/geom';
import type { RefUnit } from './library';
import type { Orientation } from './retrieve';

/** smallest band (mm) after snapping; narrower bands merge with a neighbour */
const MIN_BAND = 250;
/** reference coordinates closer than this form one band edge (mm) */
const CLUSTER = 200;
/** a reference band edge this close to a slot void edge snaps onto it (mm) */
const VOID_SNAP = 400;
const SERVICE: ReadonlySet<RoomType | null> = new Set<RoomType | null>(['DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL']);
const WET: ReadonlySet<RoomType | null> = new Set<RoomType | null>(['BAD', 'WC', 'KUECHE', 'KOCHNISCHE']);

export interface OrientedUnit {
  W: Mm;
  D: Mm;
  rooms: { type: RoomType | null; ring: Vec2[]; bbox: Rect }[];
  shafts: { ring: Vec2[]; bbox: Rect }[];
  entrance: Vec2;
}

function bboxOf(ring: readonly Vec2[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

const ORIENTED = new WeakMap<RefUnit, Map<number, OrientedUnit>>();

/** The reference unit in the orientation `o` (reference bbox → [0, o.W] × [0, o.D]); cached per unit and D4 element. */
export function orientUnit(u: RefUnit, o: Pick<Orientation, 'd4' | 'W' | 'D'>): OrientedUnit {
  let m = ORIENTED.get(u);
  if (!m) {
    m = new Map();
    ORIENTED.set(u, m);
  }
  const hit = m.get(o.d4);
  if (hit) return hit;
  const r = orientUnitUncached(u, o);
  m.set(o.d4, r);
  return r;
}

function orientUnitUncached(u: RefUnit, o: Pick<Orientation, 'd4' | 'W' | 'D'>): OrientedUnit {
  const t = d4ToOrigin({ x0: 0, y0: 0, x1: u.W, y1: u.D }, o.d4);
  const map = (ring: readonly Vec2[]) => ring.map((p) => applyD4Point(t, p));
  return {
    W: o.W,
    D: o.D,
    rooms: u.rooms.map((r) => {
      const ring = map(r.ring);
      return { type: r.type, ring, bbox: bboxOf(ring) };
    }),
    shafts: u.shafts.map((s) => {
      const ring = map(s);
      return { ring, bbox: bboxOf(ring) };
    }),
    entrance: applyD4Point(t, u.entrance),
  };
}

function inRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i] as Vec2;
    const b = ring[j] as Vec2;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Sorted band edges of reference coordinates in [0, len] (clusters merged to their mean, ends fixed). */
export function clusterEdges(values: readonly number[], len: Mm): number[] {
  const vs = values.filter((v) => v > CLUSTER && v < len - CLUSTER).sort((a, b) => a - b);
  const out: number[] = [0];
  let group: number[] = [];
  const flush = () => {
    if (!group.length) return;
    const m = group.reduce((a, b) => a + b, 0) / group.length;
    if (m - (out[out.length - 1] as number) >= CLUSTER) out.push(m);
    group = [];
  };
  for (const v of vs) {
    if (group.length && v - (group[0] as number) > CLUSTER) flush();
    group.push(v);
  }
  flush();
  if (len - (out[out.length - 1] as number) < CLUSTER && out.length > 1) out.pop();
  out.push(len);
  return out;
}

/** One axis of the band map: reference edge positions and their slot positions (both increasing). */
export interface AxisMap {
  ref: number[];
  slot: number[];
  /** stretch factor of the habitable bands (1 = unchanged) */
  flex: number;
  /** overall factor slot length / reference length */
  overall: number;
}

/**
 * Piecewise-linear map of the reference bands onto [lo, hi]: service bands keep their size when the habitable
 * bands can take the difference (factor 0,6…1,6), else uniform scaling; edges snap to the 125-mm grid (phase of the
 * slot origin); bands narrower than MIN_BAND after snapping merge.
 */
export function axisMap(edges: readonly number[], rigid: readonly boolean[], lo: Mm, hi: Mm): AxisMap {
  const refLen = (edges[edges.length - 1] as number) - (edges[0] as number);
  const slotLen = hi - lo;
  const overall = slotLen / Math.max(1, refLen);
  let rigidLen = 0;
  for (let i = 0; i + 1 < edges.length; i++) if (rigid[i]) rigidLen += (edges[i + 1] as number) - (edges[i] as number);
  const flexLen = refLen - rigidLen;
  let flex = overall;
  let useRigid = false;
  if (flexLen > 0 && rigidLen > 0) {
    const f = (slotLen - rigidLen) / flexLen;
    if (f >= 0.6 && f <= 1.6) {
      flex = f;
      useRigid = true;
    }
  }
  const pos: number[] = [lo];
  for (let i = 0; i + 1 < edges.length; i++) {
    const wRef = (edges[i + 1] as number) - (edges[i] as number);
    const w = useRigid && rigid[i] ? wRef : wRef * flex;
    pos.push((pos[i] as number) + w);
  }
  const ref: number[] = [edges[0] as number];
  const slot: number[] = [lo];
  for (let i = 1; i + 1 < pos.length; i++) {
    const p = lo + Math.round(((pos[i] as number) - lo) / GRID_MM) * GRID_MM;
    if (p - (slot[slot.length - 1] as number) < MIN_BAND || hi - p < MIN_BAND) continue;
    ref.push(edges[i] as number);
    slot.push(p);
  }
  ref.push(edges[edges.length - 1] as number);
  slot.push(hi);
  return { ref, slot, flex: Math.round(flex * 1000) / 1000, overall: Math.round(overall * 1000) / 1000 };
}

/** Reference coordinate → slot coordinate (the piecewise-linear band map). */
export function toSlot(m: AxisMap, v: number): number {
  const s = m.slot;
  const r = m.ref;
  if (v <= (r[0] as number)) return s[0] as number;
  for (let i = 0; i + 1 < r.length; i++) {
    const a = r[i] as number;
    const b = r[i + 1] as number;
    if (v <= b) return (s[i] as number) + ((v - a) / Math.max(1, b - a)) * ((s[i + 1] as number) - (s[i] as number));
  }
  return s[s.length - 1] as number;
}

function centroid(ring: readonly Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i] as Vec2;
    const q = ring[(i + 1) % ring.length] as Vec2;
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) return ring[0] ?? { x: 0, y: 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Slot coordinate → reference coordinate (inverse of the piecewise-linear band map). */
export function toRef(m: AxisMap, v: number): number {
  const s = m.slot;
  const r = m.ref;
  if (v <= (s[0] as number)) return r[0] as number;
  for (let i = 0; i + 1 < s.length; i++) {
    const a = s[i] as number;
    const b = s[i + 1] as number;
    if (v <= b) return (r[i] as number) + ((v - a) / Math.max(1, b - a)) * ((r[i + 1] as number) - (r[i] as number));
  }
  return r[r.length - 1] as number;
}

/** Cell grid of the adapted unit: labels[j][i] = reference room index, −1 = unassigned, −2 = slot void. */
export interface CellGrid {
  xs: Mm[];
  ys: Mm[];
  labels: number[][];
  mx: AxisMap;
  my: AxisMap;
}

const VOID = -2;
const NONE = -1;

function insertEdges(slotEdges: number[], extra: readonly number[], lo: Mm, hi: Mm): number[] {
  // every void edge inside the box is a band edge (void cells must lie completely in the void); a regular edge
  // closer than VOID_SNAP to a void edge moves onto it, closer than MIN_BAND to a kept edge it is dropped
  const fixed = [...new Set([lo, hi, ...extra.filter((e) => e > lo && e < hi)])].sort((a, b) => a - b);
  const out = [...fixed];
  for (const e of slotEdges) {
    if (e <= lo || e >= hi) continue;
    const near = fixed.some((f) => Math.abs(f - e) < VOID_SNAP && f !== lo && f !== hi);
    if (near) continue;
    if (out.some((f) => Math.abs(f - e) < MIN_BAND)) continue;
    out.push(e);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Builds the labelled cell grid of a reference unit (orientation applied) in the slot box with its voids.
 */
export function rasterise(ou: OrientedUnit, box: Rect, voids: readonly Rect[]): CellGrid {
  const xv: number[] = [];
  const yv: number[] = [];
  for (const r of ou.rooms) for (const p of r.ring) {
    xv.push(p.x);
    yv.push(p.y);
  }
  const ex = clusterEdges(xv, ou.W);
  const ey = clusterEdges(yv, ou.D);
  const rigidOf = (edges: number[], axis: 'x' | 'y'): boolean[] => {
    const out: boolean[] = [];
    for (let i = 0; i + 1 < edges.length; i++) {
      const a = edges[i] as number;
      const b = edges[i + 1] as number;
      let rigid = true;
      let any = false;
      for (const r of ou.rooms) {
        const lo = axis === 'x' ? r.bbox.x0 : r.bbox.y0;
        const hi = axis === 'x' ? r.bbox.x1 : r.bbox.y1;
        if (Math.min(hi, b) - Math.max(lo, a) <= 50) continue;
        any = true;
        if (!SERVICE.has(r.type)) {
          rigid = false;
          break;
        }
      }
      out.push(rigid && any);
    }
    return out;
  };
  const mx = axisMap(ex, rigidOf(ex, 'x'), box.x0, box.x1);
  const my = axisMap(ey, rigidOf(ey, 'y'), box.y0, box.y1);
  const vx: number[] = [];
  const vy: number[] = [];
  for (const v of voids) {
    vx.push(v.x0, v.x1);
    vy.push(v.y0, v.y1);
  }
  const xs = insertEdges(mx.slot, vx, box.x0, box.x1);
  const ys = insertEdges(my.slot, vy, box.y0, box.y1);
  const labels: number[][] = [];
  const shaftCell: boolean[][] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const row: number[] = [];
    const srow: boolean[] = [];
    const y0 = ys[j] as number;
    const y1 = ys[j + 1] as number;
    for (let i = 0; i + 1 < xs.length; i++) {
      const x0 = xs[i] as number;
      const x1 = xs[i + 1] as number;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      if (voids.some((v) => cx > v.x0 && cx < v.x1 && cy > v.y0 && cy < v.y1)) {
        row.push(VOID);
        srow.push(false);
        continue;
      }
      const votes = new Map<number, number>();
      let shaftVotes = 0;
      const samples: Vec2[] = [
        { x: cx, y: cy },
        { x: x0 + 0.25 * (x1 - x0), y: y0 + 0.25 * (y1 - y0) },
        { x: x0 + 0.75 * (x1 - x0), y: y0 + 0.25 * (y1 - y0) },
        { x: x0 + 0.25 * (x1 - x0), y: y0 + 0.75 * (y1 - y0) },
        { x: x0 + 0.75 * (x1 - x0), y: y0 + 0.75 * (y1 - y0) },
      ];
      for (const sp of samples) {
        const p = { x: toRef(mx, sp.x), y: toRef(my, sp.y) };
        let hit = false;
        for (let k = 0; k < ou.rooms.length; k++) {
          const r = ou.rooms[k] as OrientedUnit['rooms'][number];
          if (p.x < r.bbox.x0 || p.x > r.bbox.x1 || p.y < r.bbox.y0 || p.y > r.bbox.y1) continue;
          if (inRing(p, r.ring)) {
            votes.set(k, (votes.get(k) ?? 0) + (sp === samples[0] ? 1.5 : 1));
            hit = true;
            break;
          }
        }
        if (!hit) for (const s of ou.shafts) {
          if (p.x < s.bbox.x0 || p.x > s.bbox.x1 || p.y < s.bbox.y0 || p.y > s.bbox.y1) continue;
          if (inRing(p, s.ring)) {
            shaftVotes++;
            break;
          }
        }
      }
      let best = NONE;
      let bv = 0;
      for (const [k, v] of [...votes.entries()].sort((a, b) => a[0] - b[0])) if (v > bv) {
        bv = v;
        best = k;
      }
      row.push(best);
      srow.push(best === NONE && shaftVotes > 0);
    }
    labels.push(row);
    shaftCell.push(srow);
  }
  keepRooms(labels, xs, ys, ou, mx, my);
  fillUnassigned(labels, shaftCell, xs, ys, ou);
  return { xs, ys, labels, mx, my };
}

/** typed reference rooms below this area (mm²) may vanish in the raster (closets, shaft niches) */
const KEEP_MIN_AREA = 1.2e6;

/**
 * Rooms of the reference that no cell represents (narrow or small rooms between two band edges) get the cell under
 * their centroid – the room programme (Zimmerzahl, Bad, WC, Küche) must survive the raster.
 */
function keepRooms(labels: number[][], xs: readonly Mm[], ys: readonly Mm[], ou: OrientedUnit, mx: AxisMap, my: AxisMap): void {
  const count = new Map<number, number>();
  for (const row of labels) for (const l of row) if (l >= 0) count.set(l, (count.get(l) ?? 0) + 1);
  for (let k = 0; k < ou.rooms.length; k++) {
    const r = ou.rooms[k] as OrientedUnit['rooms'][number];
    if ((count.get(k) ?? 0) > 0 || r.type === null) continue;
    if ((r.bbox.x1 - r.bbox.x0) * (r.bbox.y1 - r.bbox.y0) < KEEP_MIN_AREA) continue;
    const c = centroid(r.ring);
    const x = toSlot(mx, c.x);
    const y = toSlot(my, c.y);
    const i = xs.findIndex((v, n) => n + 1 < xs.length && x >= v && x < (xs[n + 1] as number));
    const j = ys.findIndex((v, n) => n + 1 < ys.length && y >= v && y < (ys[n + 1] as number));
    if (i < 0 || j < 0) continue;
    const row = labels[j] as number[];
    const cur = row[i] as number;
    if (cur === VOID || (cur >= 0 && (count.get(cur) ?? 0) <= 1)) continue;
    if (cur >= 0) count.set(cur, (count.get(cur) ?? 0) - 1);
    row[i] = k;
    count.set(k, 1);
  }
}

/** Assigns unassigned cells to the neighbour room with the longest contact (shaft cells: wet rooms first). */
function fillUnassigned(labels: number[][], shaftCell: boolean[][], xs: readonly Mm[], ys: readonly Mm[], ou: OrientedUnit): void {
  const H = labels.length;
  const Wn = labels[0]?.length ?? 0;
  for (let pass = 0; pass < H + Wn; pass++) {
    let changed = false;
    let open = false;
    for (let j = 0; j < H; j++) {
      const row = labels[j] as number[];
      for (let i = 0; i < Wn; i++) {
        if (row[i] !== NONE) continue;
        open = true;
        const contact = new Map<number, number>();
        const add = (l: number | undefined, len: number) => {
          if (l === undefined || l < 0) return;
          contact.set(l, (contact.get(l) ?? 0) + len);
        };
        const h = (ys[j + 1] as number) - (ys[j] as number);
        const w = (xs[i + 1] as number) - (xs[i] as number);
        add(row[i - 1], h);
        add(row[i + 1], h);
        add(labels[j - 1]?.[i], w);
        add(labels[j + 1]?.[i], w);
        if (!contact.size) continue;
        const shaft = shaftCell[j]?.[i] === true;
        let best = -1;
        let bk: [number, number] = [-1, -1];
        for (const [l, len] of [...contact.entries()].sort((a, b) => a[0] - b[0])) {
          const t = ou.rooms[l]?.type ?? null;
          const pri = shaft ? (WET.has(t) ? 1 : 0) : t === 'BAD' || t === 'WC' ? 0 : 1;
          const key: [number, number] = [pri, len];
          if (key[0] > bk[0] || (key[0] === bk[0] && key[1] > bk[1])) {
            bk = key;
            best = l;
          }
        }
        if (best >= 0) {
          row[i] = best;
          changed = true;
        }
      }
    }
    if (!open || !changed) break;
  }
}

/** Grid view used by the matcher and the piece builder: label per cell → group id. */
export interface Grouped {
  xs: Mm[];
  ys: Mm[];
  /** group id per cell ('' = void) */
  cells: string[][];
}

/** Maximal rectangles of one group: row runs merged vertically where they have the same span. */
export function groupRects(g: Grouped, id: string): Rect[] {
  const runs: { x0: number; x1: number; j: number }[] = [];
  for (let j = 0; j + 1 < g.ys.length; j++) {
    const row = g.cells[j] as string[];
    let i = 0;
    while (i < row.length) {
      if (row[i] !== id) {
        i++;
        continue;
      }
      let k = i;
      while (k + 1 < row.length && row[k + 1] === id) k++;
      runs.push({ x0: g.xs[i] as number, x1: g.xs[k + 1] as number, j });
      i = k + 1;
    }
  }
  const rects: Rect[] = [];
  const open = new Map<string, Rect>();
  for (let j = 0; j + 1 < g.ys.length; j++) {
    const here = runs.filter((r) => r.j === j);
    const next = new Map<string, Rect>();
    for (const r of here) {
      const key = `${r.x0},${r.x1}`;
      const prev = open.get(key);
      if (prev) {
        prev.y1 = g.ys[j + 1] as number;
        next.set(key, prev);
      } else {
        const nr: Rect = { x0: r.x0, y0: g.ys[j] as number, x1: r.x1, y1: g.ys[j + 1] as number };
        rects.push(nr);
        next.set(key, nr);
      }
    }
    open.clear();
    for (const [k, v] of next) open.set(k, v);
  }
  return rects;
}

/**
 * Greedy largest-rectangle decomposition of one group (the main rect of a room is as large as possible – gen/unit
 * checks the room minimum width on the main rect and only 1 m on the other pieces).
 */
export function groupRectsMax(g: Grouped, id: string): Rect[] {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const free: boolean[][] = g.cells.map((row) => row.map((x) => x === id));
  const out: Rect[] = [];
  for (let guard = 0; guard < H * Wn; guard++) {
    let best: { i0: number; i1: number; j0: number; j1: number; a: number } | null = null;
    for (let j0 = 0; j0 < H; j0++) {
      const col = new Array<boolean>(Wn).fill(true);
      for (let j1 = j0; j1 < H; j1++) {
        const row = free[j1] as boolean[];
        for (let i = 0; i < Wn; i++) col[i] = (col[i] as boolean) && (row[i] as boolean);
        const h = (g.ys[j1 + 1] as number) - (g.ys[j0] as number);
        let i = 0;
        while (i < Wn) {
          if (!col[i]) {
            i++;
            continue;
          }
          let k = i;
          while (k + 1 < Wn && col[k + 1]) k++;
          const a = ((g.xs[k + 1] as number) - (g.xs[i] as number)) * h;
          if (!best || a > best.a) best = { i0: i, i1: k, j0, j1, a };
          i = k + 1;
        }
      }
    }
    if (!best) break;
    for (let j = best.j0; j <= best.j1; j++) for (let i = best.i0; i <= best.i1; i++) (free[j] as boolean[])[i] = false;
    out.push({ x0: g.xs[best.i0] as number, y0: g.ys[best.j0] as number, x1: g.xs[best.i1 + 1] as number, y1: g.ys[best.j1 + 1] as number });
  }
  return out;
}

/** Row runs of all groups (always guillotine-separable: horizontal bands, then runs). */
export function rowRuns(g: Grouped): { rect: Rect; id: string }[] {
  const out: { rect: Rect; id: string }[] = [];
  for (let j = 0; j + 1 < g.ys.length; j++) {
    const row = g.cells[j] as string[];
    let i = 0;
    while (i < row.length) {
      const id = row[i] as string;
      let k = i;
      while (k + 1 < row.length && row[k + 1] === id) k++;
      out.push({ rect: { x0: g.xs[i] as number, y0: g.ys[j] as number, x1: g.xs[k + 1] as number, y1: g.ys[j + 1] as number }, id });
      i = k + 1;
    }
  }
  return out;
}

/** Shared boundary length between groups (cell edges) and contact of each group with each box side. */
export function contacts(g: Grouped): { pair: Map<string, number>; side: Map<string, [number, number, number, number]> } {
  const pair = new Map<string, number>();
  const side = new Map<string, [number, number, number, number]>();
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const addSide = (id: string, s: number, len: number) => {
    if (!id) return;
    const v = side.get(id) ?? [0, 0, 0, 0];
    v[s] = (v[s] as number) + len;
    side.set(id, v);
  };
  for (let j = 0; j < H; j++) {
    const row = g.cells[j] as string[];
    const h = (g.ys[j + 1] as number) - (g.ys[j] as number);
    for (let i = 0; i < Wn; i++) {
      const a = row[i] as string;
      const w = (g.xs[i + 1] as number) - (g.xs[i] as number);
      if (i + 1 < Wn) {
        const b = row[i + 1] as string;
        if (a && b && a !== b) pair.set(key(a, b), (pair.get(key(a, b)) ?? 0) + h);
      }
      if (j + 1 < H) {
        const b = (g.cells[j + 1] as string[])[i] as string;
        if (a && b && a !== b) pair.set(key(a, b), (pair.get(key(a, b)) ?? 0) + w);
      }
      if (j === 0) addSide(a, 0, w);
      if (j === H - 1) addSide(a, 2, w);
      if (i === 0) addSide(a, 3, h);
      if (i === Wn - 1) addSide(a, 1, h);
    }
  }
  return { pair, side };
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Keeps every group connected and at most `maxRects` rectangles: small detached pieces and the smallest extra
 * rectangles of a group go to the neighbour group with the longest contact (never to `keep`-protected groups'
 * disadvantage: the cell must touch the receiving group). Deterministic order.
 */
export function simplify(g: Grouped, maxRects: number, minPiece: number): void {
  const ids = (): string[] => [...new Set(g.cells.flat().filter((x) => x !== ''))].sort();
  for (let round = 0; round < 24; round++) {
    let changed = false;
    for (const id of ids()) {
      const rs = groupRects(g, id);
      const comps = components(g, id);
      let victim: Rect | null = null;
      if (comps.length > 1) {
        // the smaller components move
        const sorted = [...comps].sort((a, b) => b.area - a.area);
        const cell = sorted[1]?.cells[0];
        if (cell) victim = { x0: g.xs[cell[0]] as number, y0: g.ys[cell[1]] as number, x1: g.xs[cell[0] + 1] as number, y1: g.ys[cell[1] + 1] as number };
      } else if (rs.length > maxRects || rs.some((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0) < minPiece && rs.length > 1)) {
        const sorted = [...rs].sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0) || a.x0 - b.x0 || a.y0 - b.y0);
        victim = sorted[0] ?? null;
      }
      if (!victim) continue;
      if (reassign(g, id, victim)) changed = true;
    }
    if (!changed) break;
  }
}

function components(g: Grouped, id: string): { area: number; cells: [number, number][] }[] {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const seen = new Set<number>();
  const out: { area: number; cells: [number, number][] }[] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    if ((g.cells[j] as string[])[i] !== id || seen.has(j * Wn + i)) continue;
    const cells: [number, number][] = [];
    let area = 0;
    const st: [number, number][] = [[i, j]];
    seen.add(j * Wn + i);
    while (st.length) {
      const [x, y] = st.pop() as [number, number];
      cells.push([x, y]);
      area += ((g.xs[x + 1] as number) - (g.xs[x] as number)) * ((g.ys[y + 1] as number) - (g.ys[y] as number));
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= Wn || ny >= H || seen.has(ny * Wn + nx)) continue;
        if ((g.cells[ny] as string[])[nx] !== id) continue;
        seen.add(ny * Wn + nx);
        st.push([nx, ny]);
      }
    }
    cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    out.push({ area, cells });
  }
  return out;
}

/** Moves the cells of `id` inside rect `r` to the neighbour group with the longest contact. */
function reassign(g: Grouped, id: string, r: Rect): boolean {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const inside: [number, number][] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    if ((g.cells[j] as string[])[i] !== id) continue;
    const cx = ((g.xs[i] as number) + (g.xs[i + 1] as number)) / 2;
    const cy = ((g.ys[j] as number) + (g.ys[j + 1] as number)) / 2;
    if (cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1) inside.push([i, j]);
  }
  if (!inside.length) return false;
  const set = new Set(inside.map(([i, j]) => j * Wn + i));
  const contact = new Map<string, number>();
  for (const [i, j] of inside) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = i + dx;
      const ny = j + dy;
      if (nx < 0 || ny < 0 || nx >= Wn || ny >= H || set.has(ny * Wn + nx)) continue;
      const o = (g.cells[ny] as string[])[nx] as string;
      if (!o || o === id) continue;
      const len = dx !== 0 ? (g.ys[j + 1] as number) - (g.ys[j] as number) : (g.xs[i + 1] as number) - (g.xs[i] as number);
      contact.set(o, (contact.get(o) ?? 0) + len);
    }
  }
  const best = [...contact.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  if (!best) return false;
  for (const [i, j] of inside) (g.cells[j] as string[])[i] = best[0];
  return true;
}
