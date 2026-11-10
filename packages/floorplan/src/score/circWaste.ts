/**
 * RFC 014 (U3b) – unnecessary circulation of a unit (term s_circ_waste, rules.json `circulation.waste`):
 *
 *   required corridor = union of path strips (width `stripWidth`) from the entrance to every door / opening of the
 *                       DIELE/FLUR rooms + turning areas in front of the doors + the arrival area behind the entrance door
 *   outside           = circulation area outside the required corridor, minus the Garderobe allowance (Diele)
 *   dead end          = circulation area beyond the farthest door of its circulation component + maxOvershoot
 *                       (EV-FLUR-STICH), unless the end has a purpose: a window ≥ minWindowWidth at that end exempts
 *                       the connected dead-end region, a storage niche (≤ STORAGE_NICHE_MAX_AREA_M2) only its own
 *                       cells (Phase E review r0-3: before, any window or niche anywhere exempted the whole component)
 *   waste             = outside + dead end (dead ends count twice: area outside the corridor and overshoot)
 *
 * Measured on a raster (`cell`, default 125 mm = the grid of the axis rects) of the wall-centre rects of the DIELE/FLUR
 * rooms and the open alcoves of the Diele (core isOpenBay – they are circulation, not storage, and no destination); areas are scaled to the net area of those rooms. Paths: Dijkstra over the raster with a penalty for cells
 * closer to a wall than half the strip, so a path runs along the middle of a corridor (a corridor of one strip width is
 * never waste). Pure integer arithmetic on cells; deterministic.
 * [ANNAHME BKG-H: strip = max(passage.clearWidth[mode], 1,25 m grid module), approach point 0,30 m in front of a door]
 */
import type { DetailedUnit, Id, Mm, Rect, Vec2, Wall } from '@/model';
import { GARDEROBE_REACH_MM, isCirculationRoom, isOpenBay, placementsAreaM2, STORAGE_NICHE_MAX_AREA_M2 } from '@/core';

export interface CircWasteParams {
  /** raster cell (mm) */
  cell: Mm;
  /** width of the required path strip (mm) */
  stripWidth: Mm;
  /** turning area in front of an interior door [along the wall, into the room] (mm) */
  turning: [Mm, Mm];
  /** free area behind the entrance door [along the wall, into the Diele] (mm) */
  entranceFree: [Mm, Mm];
  /** Garderobe allowance of a unit with a DIELE (m²) */
  garderobeM2: number;
  /** EV-FLUR-STICH: tolerated extension beyond the farthest door (mm) */
  maxOvershoot: Mm;
  /** approach point in front of a door (mm) */
  approach: Mm;
  /** EV-FLUR-STICH: minimum rough width of a window that gives a corridor end its purpose (mm) */
  minWindowWidth: Mm;
}

export const DEFAULT_CIRC_WASTE_PARAMS: Readonly<CircWasteParams> = Object.freeze({
  cell: 125,
  stripWidth: 1250,
  turning: [1200, 1200] as [Mm, Mm],
  entranceFree: [1400, 1700] as [Mm, Mm],
  garderobeM2: 0.72,
  maxOvershoot: 300,
  approach: 300,
  minWindowWidth: 900,
});

export interface CircWasteResult {
  /** net area of the DIELE/FLUR rooms (m²) */
  circM2: number;
  requiredM2: number;
  /** circulation area outside the required corridor, after the Garderobe allowance (m²) */
  outsideM2: number;
  /** area beyond the farthest door + maxOvershoot without a purpose (m²) */
  deadEndM2: number;
  /** outsideM2 + deadEndM2 */
  wasteM2: number;
  /** circulation rooms with a dead end (EV-FLUR-STICH candidates), sorted */
  deadEndRoomIds: Id[];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const EMPTY: CircWasteResult = Object.freeze({ circM2: 0, requiredM2: 0, outsideM2: 0, deadEndM2: 0, wasteM2: 0, deadEndRoomIds: [] }) as CircWasteResult;

type UnitIn = Pick<DetailedUnit, 'rooms' | 'doors' | 'openings' | 'windows' | 'probes' | 'entranceDoorId'>;

interface Point {
  id: string;
  /** approach cell index */
  cell: number;
  entrance: boolean;
  /** the other side is a day room (Wohnflur entry) */
  dayEntry: boolean;
}

/** Small binary heap on (key, idx) – deterministic order on equal keys. */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number {
    return this.k.length;
  }
  private less(i: number, j: number): boolean {
    return (this.k[i] as number) < (this.k[j] as number) || ((this.k[i] as number) === (this.k[j] as number) && (this.v[i] as number) < (this.v[j] as number));
  }
  private swap(i: number, j: number): void {
    [this.k[i], this.k[j]] = [this.k[j] as number, this.k[i] as number];
    [this.v[i], this.v[j]] = [this.v[j] as number, this.v[i] as number];
  }
  push(key: number, val: number): void {
    this.k.push(key);
    this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number] {
    const out: [number, number] = [this.k[0] as number, this.v[0] as number];
    const lk = this.k.pop() as number;
    const lv = this.v.pop() as number;
    if (this.k.length) {
      this.k[0] = lk;
      this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.k.length && this.less(l, m)) m = l;
        if (r < this.k.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return out;
  }
}

/** Unnecessary circulation of one unit (see file header). `walls` = unit walls + floor walls (door orientation). */
export function circWaste(u: UnitIn, walls: readonly Pick<Wall, 'id' | 'a' | 'b'>[], params: Partial<CircWasteParams> = {}): CircWasteResult {
  const p: CircWasteParams = { ...DEFAULT_CIRC_WASTE_PARAMS, ...params };
  const circRooms = u.rooms.filter(isCirculationRoom).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!circRooms.length) return { ...EMPTY, deadEndRoomIds: [] };
  const c = Math.max(25, Math.round(p.cell));
  const rects = circRooms.flatMap((r) => r.axisRects);
  if (!rects.length) return { ...EMPTY, deadEndRoomIds: [] };
  const gx0 = Math.min(...rects.map((q) => q.x0)) - c;
  const gy0 = Math.min(...rects.map((q) => q.y0)) - c;
  const W = Math.ceil((Math.max(...rects.map((q) => q.x1)) + c - gx0) / c);
  const H = Math.ceil((Math.max(...rects.map((q) => q.y1)) + c - gy0) / c);
  const N = W * H;
  const room = new Int32Array(N).fill(-1); // index into circRooms
  circRooms.forEach((r, ri) => {
    for (const q of r.axisRects) {
      const i0 = Math.max(0, Math.ceil((q.x0 - gx0) / c - 0.5));
      const i1 = Math.min(W - 1, Math.ceil((q.x1 - gx0) / c - 0.5) - 1);
      const j0 = Math.max(0, Math.ceil((q.y0 - gy0) / c - 0.5));
      const j1 = Math.min(H - 1, Math.ceil((q.y1 - gy0) / c - 0.5) - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if ((room[j * W + i] as number) < 0) room[j * W + i] = ri;
    }
  });
  const isCirc = (k: number) => k >= 0 && k < N && (room[k] as number) >= 0;
  const cellOf = (pt: Vec2): number => {
    const i = Math.floor((pt.x - gx0) / c);
    const j = Math.floor((pt.y - gy0) / c);
    return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i;
  };
  const nearestCirc = (pt: Vec2, ri: ReadonlySet<number> | null): number => {
    const k0 = cellOf(pt);
    if (k0 >= 0 && isCirc(k0) && (!ri || ri.has(room[k0] as number))) return k0;
    // search a 3-cell neighbourhood (door centres lie on the wall-centre boundary between cells)
    let best = -1;
    let bestD = Number.POSITIVE_INFINITY;
    const ci = Math.floor((pt.x - gx0) / c);
    const cj = Math.floor((pt.y - gy0) / c);
    for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const k = j * W + i;
      if (!isCirc(k) || (ri && !ri.has(room[k] as number))) continue;
      const x = gx0 + (i + 0.5) * c;
      const y = gy0 + (j + 0.5) * c;
      const d = Math.abs(x - pt.x) + Math.abs(y - pt.y);
      if (d < bestD || (d === bestD && k < best)) {
        best = k;
        bestD = d;
      }
    }
    return best;
  };

  // components (4-neighbour)
  const comp = new Int32Array(N).fill(-1);
  let nComp = 0;
  for (let k = 0; k < N; k++) {
    if (!isCirc(k) || (comp[k] as number) >= 0) continue;
    const q = [k];
    comp[k] = nComp;
    while (q.length) {
      const x = q.pop() as number;
      const i = x % W;
      for (const y of [x - 1, x + 1, x - W, x + W]) {
        if ((y === x - 1 && i === 0) || (y === x + 1 && i === W - 1)) continue;
        if (isCirc(y) && (comp[y] as number) < 0) {
          comp[y] = nComp;
          q.push(y);
        }
      }
    }
    nComp++;
  }

  // clearance: Chebyshev distance (cells) to the nearest non-circulation cell (two-pass chamfer, 8-neighbour)
  const BIG = 1 << 20;
  const clr = new Int32Array(N);
  for (let k = 0; k < N; k++) clr[k] = isCirc(k) ? BIG : 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    if (!clr[k]) continue;
    let m = clr[k] as number;
    if (i > 0) m = Math.min(m, (clr[k - 1] as number) + 1);
    if (j > 0) {
      m = Math.min(m, (clr[k - W] as number) + 1);
      if (i > 0) m = Math.min(m, (clr[k - W - 1] as number) + 1);
      if (i < W - 1) m = Math.min(m, (clr[k - W + 1] as number) + 1);
    }
    clr[k] = m;
  }
  for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
    const k = j * W + i;
    if (!clr[k]) continue;
    let m = clr[k] as number;
    if (i < W - 1) m = Math.min(m, (clr[k + 1] as number) + 1);
    if (j < H - 1) {
      m = Math.min(m, (clr[k + W] as number) + 1);
      if (i < W - 1) m = Math.min(m, (clr[k + W + 1] as number) + 1);
      if (i > 0) m = Math.min(m, (clr[k + W - 1] as number) + 1);
    }
    clr[k] = m;
  }

  const required = new Uint8Array(N);
  const markRect = (r: Rect, ci: number) => {
    const i0 = Math.max(0, Math.floor((r.x0 - gx0) / c));
    const i1 = Math.min(W - 1, Math.ceil((r.x1 - gx0) / c) - 1);
    const j0 = Math.max(0, Math.floor((r.y0 - gy0) / c));
    const j1 = Math.min(H - 1, Math.ceil((r.y1 - gy0) / c) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * W + i;
      // only cells of the same component (a turning area does not reach through a wall into another corridor)
      if (isCirc(k) && comp[k] === ci) required[k] = 1;
    }
  };

  // door / opening points
  const circIdx = new Map<Id, number>(circRooms.map((r, i) => [r.id, i]));
  const roomById = new Map(u.rooms.map((r) => [r.id, r]));
  const wallById = new Map(walls.map((w) => [w.id, w]));
  const points: Point[] = [];
  const turningAreas: { rect: Rect; comp: number }[] = [];
  const bayIds = new Set(circRooms.filter(isOpenBay).map((r) => r.id));
  const addPoint = (id: string, center: Vec2, vertical: boolean | null, between: readonly Id[], entrance: boolean, turning: [Mm, Mm] | null) => {
    // an open alcove is no destination: its opening to the Diele is not a path target
    if (between.some((x) => bayIds.has(x))) return;
    const sides = between.filter((x) => circIdx.has(x));
    if (!sides.length) return;
    const other = between.find((x) => !circIdx.has(x));
    const ri = new Set(sides.map((x) => circIdx.get(x) as number));
    let cell = -1;
    let normal: Vec2 | null = null;
    if (other !== undefined || entrance) {
      const dirs: Vec2[] = vertical === null ? [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }] : vertical ? [{ x: 1, y: 0 }, { x: -1, y: 0 }] : [{ x: 0, y: 1 }, { x: 0, y: -1 }];
      for (const d of dirs) {
        const k = cellOf({ x: center.x + d.x * p.approach, y: center.y + d.y * p.approach });
        if (k >= 0 && isCirc(k) && ri.has(room[k] as number)) {
          cell = k;
          normal = d;
          break;
        }
      }
    }
    if (cell < 0) cell = nearestCirc(center, ri);
    if (cell < 0) return;
    const otherRoom = other !== undefined ? roomById.get(other) : undefined;
    points.push({ id, cell, entrance, dayEntry: otherRoom?.zone === 'day' });
    if (turning && normal) {
      const [along, depth] = turning;
      const cx = center.x + normal.x * (depth / 2);
      const cy = center.y + normal.y * (depth / 2);
      const hx = normal.x !== 0 ? depth / 2 : along / 2;
      const hy = normal.y !== 0 ? depth / 2 : along / 2;
      turningAreas.push({ rect: { x0: cx - hx, y0: cy - hy, x1: cx + hx, y1: cy + hy }, comp: comp[cell] as number });
    }
  };
  const verticalOf = (wallId: Id | null | undefined): boolean | null => {
    const w = wallId ? wallById.get(wallId) : undefined;
    if (!w) return null;
    if (w.a.x === w.b.x) return true;
    if (w.a.y === w.b.y) return false;
    return null;
  };
  for (const d of [...u.doors].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (d.kind === 'freisitz') continue;
    const entrance = d.id === u.entranceDoorId || d.kind === 'entrance';
    const toOther = d.between.some((x) => !circIdx.has(x));
    addPoint(d.id, d.center, verticalOf(d.wallId), d.between, entrance, entrance ? p.entranceFree : toOther ? p.turning : null);
  }
  for (const o of [...u.openings].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const mid = { x: (o.seg.a.x + o.seg.b.x) / 2, y: (o.seg.a.y + o.seg.b.y) / 2 };
    const vertical = o.seg.a.x === o.seg.b.x ? true : o.seg.a.y === o.seg.b.y ? false : null;
    addPoint(o.id, mid, vertical, o.between, false, null);
  }
  for (const t of turningAreas) markRect(t.rect, t.comp);

  const hC = Math.max(0, Math.ceil((p.stripWidth / c - 1) / 2));
  const overshootCells = Math.max(0, Math.round(p.maxOvershoot / c));
  const dead = new Uint8Array(N);
  const deadRooms = new Set<Id>();
  // purposes (EV-FLUR-STICH): window cells of the circulation rooms, niche cells of bounded storage niches
  const windowCells = new Set<number>();
  for (const w of u.windows) {
    if (!circIdx.has(w.roomId) || !(w.roughWidth >= p.minWindowWidth) || !w.center) continue;
    const k0 = cellOf(w.center);
    if (k0 >= 0) windowCells.add(k0);
  }
  const niche = new Uint8Array(N);
  for (const q of u.probes) {
    if (q.kind !== 'storageNiche' || !q.pass || !circIdx.has(q.roomId)) continue;
    if (placementsAreaM2(q.placements) > STORAGE_NICHE_MAX_AREA_M2 + 0.005) continue;
    for (const r of q.placements) {
      const i0 = Math.max(0, Math.floor((r.x0 - gx0) / c));
      const i1 = Math.min(W - 1, Math.ceil((r.x1 - gx0) / c) - 1);
      const j0 = Math.max(0, Math.floor((r.y0 - gy0) / c));
      const j1 = Math.min(H - 1, Math.ceil((r.y1 - gy0) / c) - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) niche[j * W + i] = 1;
    }
  }

  // Garderobe (Nutzer 04.11.2026: „Platz für eine Garderobe an der Wohnungstrennwand im Eingangsbereich“): the Diele
  // within GARDEROBE_REACH_MM of the entrance door has a purpose – its free end behind the door is no dead end
  const entrance = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
  if (entrance) {
    const rc = Math.ceil(GARDEROBE_REACH_MM / c);
    const k0 = cellOf(entrance.center);
    if (k0 >= 0) {
      const i0 = k0 % W;
      const j0 = (k0 - i0) / W;
      for (let j = Math.max(0, j0 - rc); j <= Math.min(H - 1, j0 + rc); j++) {
        for (let i = Math.max(0, i0 - rc); i <= Math.min(W - 1, i0 + rc); i++) if (isCirc(j * W + i)) niche[j * W + i] = 1;
      }
    }
  }

  for (let ci = 0; ci < nComp; ci++) {
    const pts = points.filter((q) => comp[q.cell] === ci);
    if (!pts.length) continue;
    const src = pts.find((q) => q.entrance) ?? pts.find((q) => q.dayEntry) ?? pts[0] as Point;
    // Dijkstra with centre preference (integer costs)
    const dist = new Int32Array(N).fill(-1);
    const prev = new Int32Array(N).fill(-1);
    const done = new Uint8Array(N);
    const heap = new Heap();
    dist[src.cell] = 0;
    heap.push(0, src.cell);
    while (heap.size) {
      const [dk, x] = heap.pop();
      if (done[x]) continue;
      done[x] = 1;
      const i = x % W;
      for (const y of [x - W, x - 1, x + 1, x + W]) {
        if ((y === x - 1 && i === 0) || (y === x + 1 && i === W - 1)) continue;
        if (!isCirc(y) || comp[y] !== ci || done[y]) continue;
        const nd = dk + 10 + 20 * Math.max(0, hC - (clr[y] as number) + 1);
        if ((dist[y] as number) < 0 || nd < (dist[y] as number) || (nd === dist[y] && x < (prev[y] as number))) {
          dist[y] = nd;
          prev[y] = x;
          heap.push(nd, y);
        }
      }
    }
    // path cells → strips
    const path = new Uint8Array(N);
    for (const t of pts) {
      let x = t.cell;
      let guard = 0;
      while (x >= 0 && guard++ < N) {
        path[x] = 1;
        if (x === src.cell) break;
        x = prev[x] as number;
      }
    }
    for (let k = 0; k < N; k++) {
      if (!path[k]) continue;
      const i = k % W;
      const j = (k - i) / W;
      for (let dj = -hC; dj <= hC; dj++) for (let di = -hC; di <= hC; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
        const kk = jj * W + ii;
        if (isCirc(kk) && comp[kk] === ci) required[kk] = 1;
      }
    }
    // dead ends: BFS steps from the source; beyond the farthest point + overshoot, outside the corridor
    const steps = new Int32Array(N).fill(-1);
    steps[src.cell] = 0;
    const q = [src.cell];
    for (let h = 0; h < q.length; h++) {
      const x = q[h] as number;
      const i = x % W;
      for (const y of [x - W, x - 1, x + 1, x + W]) {
        if ((y === x - 1 && i === 0) || (y === x + 1 && i === W - 1)) continue;
        if (!isCirc(y) || comp[y] !== ci || (steps[y] as number) >= 0) continue;
        steps[y] = (steps[x] as number) + 1;
        q.push(y);
      }
    }
    const far = Math.max(0, ...pts.map((t) => steps[t.cell] as number));
    const cand = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (comp[k] === ci && !required[k] && !niche[k] && (steps[k] as number) > far + overshootCells) cand[k] = 1;
    // connected dead-end regions; a window on (or next to) a region exempts that region only
    const seen = new Uint8Array(N);
    for (let k0 = 0; k0 < N; k0++) {
      if (!cand[k0] || seen[k0]) continue;
      const region = [k0];
      seen[k0] = 1;
      let lit = false;
      for (let h = 0; h < region.length; h++) {
        const x = region[h] as number;
        const i = x % W;
        for (const y of [x, x - W, x - 1, x + 1, x + W]) {
          if ((y === x - 1 && i === 0) || (y === x + 1 && i === W - 1)) continue;
          if (windowCells.has(y)) lit = true;
          if (y !== x && y >= 0 && y < N && cand[y] && !seen[y]) {
            seen[y] = 1;
            region.push(y);
          }
        }
      }
      if (lit) continue;
      for (const k of region) {
        dead[k] = 1;
        deadRooms.add((circRooms[room[k] as number] as { id: Id }).id);
      }
    }
  }

  let nCirc = 0;
  let nReq = 0;
  let nOut = 0;
  let nDead = 0;
  for (let k = 0; k < N; k++) {
    if (!isCirc(k)) continue;
    nCirc++;
    if (required[k]) nReq++;
    else nOut++;
    if (dead[k]) nDead++;
  }
  const circM2 = circRooms.reduce((a, r) => a + r.areaNet, 0);
  const cellM2 = (c * c) / 1e6;
  const scale = nCirc > 0 ? circM2 / (nCirc * cellM2) : 0;
  const hasDiele = circRooms.some((r) => r.type === 'DIELE');
  const outsideM2 = Math.max(0, nOut * cellM2 * scale - (hasDiele ? p.garderobeM2 : 0));
  const deadEndM2 = nDead * cellM2 * scale;
  return {
    circM2: r4(circM2),
    requiredM2: r4(nReq * cellM2 * scale),
    outsideM2: r4(outsideM2),
    deadEndM2: r4(deadEndM2),
    wasteM2: r4(outsideM2 + deadEndM2),
    deadEndRoomIds: [...deadRooms].sort(),
  };
}
