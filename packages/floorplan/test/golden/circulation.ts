/**
 * Test-side checkers for the Erschließung rules of RFC 014 U3 (rules.json `circulation`): EV-PASSAGE (clear passage
 * width on the free circulation polygon), EV-FLUR-STICH (no dead-end corridor beyond the last door) and the
 * circulation share. Independent oracle for the G5-U3 checklist (g5-u3.test.ts); the generator's own implementation
 * (WP-E2/E3, core/ + rules/checks) is checked against it there.
 *
 * EV-PASSAGE (rules.json circulation.passage.method_de): free polygon = DIELE ∪ FLUR ∪ distributor day rooms (WOHNEN,
 * ESSEN, WOHNKUECHE – „Wohnflur“), rasterised at 25 mm; opened with a square of side w (erosion by w/2, Chebyshev);
 * every door and opening of a room at this polygon must be reachable from the entrance door in the opened area
 * (docking point: door centre, 0,30 m in front of the wall face). Rooms are connected through doors and openings
 * (a square of side w does not fit through a door leaf; the door's own clear width is a separate rule).
 * Tolerance: one raster cell (a passage of w − 25 mm may pass). Furniture (Garderobe, Küchenzeile) is not deducted.
 */
import type { Door, Id, Opening, Polygon, Rect, Unit, Variant, Vec2, Wall } from '@/model';

export const CELL_MM = 25;
export const DOCK_MM = 300;
export const CIRC_ROOMS: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);
export const DISTRIBUTOR_ROOMS: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE']);

// ------------------------------------------------------------------------------------------------ geometry helpers

/** Point in polygon (even-odd over outer ring and holes). */
export function pointInPolygon(p: Vec2, poly: Polygon): boolean {
  const inRing = (r: readonly Vec2[]) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i] as Vec2;
      const b = r[j] as Vec2;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  return inRing(poly.outer) && !(poly.holes ?? []).some(inRing);
}

function bboxOfPolys(ps: readonly Polygon[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of ps) for (const v of p.outer) {
    x0 = Math.min(x0, v.x);
    y0 = Math.min(y0, v.y);
    x1 = Math.max(x1, v.x);
    y1 = Math.max(y1, v.y);
  }
  return { x0, y0, x1, y1 };
}

// ------------------------------------------------------------------------------------------------ EV-PASSAGE

/** A connection between two rooms (door or opening) with its centre, wall direction and wall thickness. */
export interface Link {
  id: Id;
  between: [Id, Id];
  center: Vec2;
  /** true: the wall runs along y (x = const), docking points lie at ±x */
  vertical: boolean;
  thickness: number;
  kind: 'entrance' | 'door' | 'opening';
}

export interface PassageRoom {
  id: Id;
  type: string;
  polygon: Polygon;
}

export interface PassageInput {
  rooms: PassageRoom[];
  links: Link[];
  /** id of the entrance link (one side is outside the unit) */
  entranceId: Id;
}

export interface PassageResult {
  ok: boolean;
  width: number;
  /** links at the free polygon not reachable from the entrance with a square of side `width` */
  unreachable: { id: Id; room: Id }[];
}

interface Grid {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  /** room index + 1 of every cell (0 = not free) */
  owner: Int32Array;
}

function rasterise(rooms: readonly PassageRoom[]): Grid | null {
  if (!rooms.length) return null;
  const bb = bboxOfPolys(rooms.map((r) => r.polygon));
  const nx = Math.max(1, Math.ceil((bb.x1 - bb.x0) / CELL_MM));
  const ny = Math.max(1, Math.ceil((bb.y1 - bb.y0) / CELL_MM));
  const owner = new Int32Array(nx * ny);
  rooms.forEach((r, k) => {
    const rb = bboxOfPolys([r.polygon]);
    const i0 = Math.max(0, Math.floor((rb.x0 - bb.x0) / CELL_MM));
    const i1 = Math.min(nx - 1, Math.ceil((rb.x1 - bb.x0) / CELL_MM));
    const j0 = Math.max(0, Math.floor((rb.y0 - bb.y0) / CELL_MM));
    const j1 = Math.min(ny - 1, Math.ceil((rb.y1 - bb.y0) / CELL_MM));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const p = { x: bb.x0 + (i + 0.5) * CELL_MM, y: bb.y0 + (j + 0.5) * CELL_MM };
      if (pointInPolygon(p, r.polygon)) owner[j * nx + i] = k + 1;
    }
  });
  return { x0: bb.x0, y0: bb.y0, nx, ny, owner };
}

/** Cells whose centred square of side w (Chebyshev radius K cells) lies in the free area (separable sliding window). */
function erode(g: Grid, width: number): Uint8Array {
  const K = Math.max(0, Math.floor((width / 2 - CELL_MM / 2) / CELL_MM));
  const { nx, ny, owner } = g;
  const row = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    let run = 0;
    const free = new Int32Array(nx);
    for (let i = 0; i < nx; i++) {
      run = owner[j * nx + i] ? run + 1 : 0;
      free[i] = run;
    }
    for (let i = 0; i < nx; i++) {
      const e = i + K;
      if (i - K < 0 || e >= nx) continue;
      if ((free[e] as number) >= 2 * K + 1) row[j * nx + i] = 1;
    }
  }
  const out = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) {
    let run = 0;
    const col = new Int32Array(ny);
    for (let j = 0; j < ny; j++) {
      run = row[j * nx + i] ? run + 1 : 0;
      col[j] = run;
    }
    for (let j = 0; j < ny; j++) {
      const e = j + K;
      if (j - K < 0 || e >= ny) continue;
      if ((col[e] as number) >= 2 * K + 1) out[j * nx + i] = 1;
    }
  }
  return out;
}

function components(g: Grid, open: Uint8Array): Int32Array {
  const { nx, ny } = g;
  const comp = new Int32Array(nx * ny).fill(-1);
  let n = 0;
  for (let s = 0; s < nx * ny; s++) {
    if (!open[s] || comp[s] !== -1) continue;
    const q = [s];
    comp[s] = n;
    while (q.length) {
      const c = q.pop() as number;
      const i = c % nx;
      const j = (c - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const t = b * nx + a;
        if (open[t] && comp[t] === -1) {
          comp[t] = n;
          q.push(t);
        }
      }
    }
    n++;
  }
  return comp;
}

/** Docking point of a link on the side of `room` (door centre + wall half + 0,30 m), or null if no side is inside. */
export function dockingPoint(l: Link, room: PassageRoom): Vec2 | null {
  const d = l.thickness / 2 + DOCK_MM;
  const cands: Vec2[] = l.vertical
    ? [{ x: l.center.x - d, y: l.center.y }, { x: l.center.x + d, y: l.center.y }]
    : [{ x: l.center.x, y: l.center.y - d }, { x: l.center.x, y: l.center.y + d }];
  return cands.find((p) => pointInPolygon(p, room.polygon)) ?? null;
}

/** Components (ids) whose opened square covers point p (Chebyshev |p − c| ≤ w/2). */
function compsAt(g: Grid, comp: Int32Array, p: Vec2, width: number): Set<number> {
  const out = new Set<number>();
  const h = width / 2;
  const i0 = Math.max(0, Math.floor((p.x - h - g.x0) / CELL_MM));
  const i1 = Math.min(g.nx - 1, Math.floor((p.x + h - g.x0) / CELL_MM));
  const j0 = Math.max(0, Math.floor((p.y - h - g.y0) / CELL_MM));
  const j1 = Math.min(g.ny - 1, Math.floor((p.y + h - g.y0) / CELL_MM));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = comp[j * g.nx + i] as number;
    if (c < 0) continue;
    const cx = g.x0 + (i + 0.5) * CELL_MM;
    const cy = g.y0 + (j + 0.5) * CELL_MM;
    if (Math.abs(cx - p.x) <= h + CELL_MM / 2 && Math.abs(cy - p.y) <= h + CELL_MM / 2) out.add(c);
  }
  return out;
}

/** EV-PASSAGE for one clear width (mm). */
export function checkPassage(inp: PassageInput, width: number): PassageResult {
  const rooms = inp.rooms.filter((r) => CIRC_ROOMS.has(r.type) || DISTRIBUTOR_ROOMS.has(r.type));
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const g = rasterise(rooms);
  if (!g) return { ok: true, width, unreachable: [] };
  const comp = components(g, erode(g, width));
  // graph over components: union-find via adjacency through links between two free rooms
  const adj = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  const reachOf = new Map<string, Set<number>>();
  for (const l of inp.links) {
    for (const rid of l.between) {
      const r = byId.get(rid);
      if (!r) continue;
      const p = dockingPoint(l, r);
      reachOf.set(`${l.id}|${rid}`, p ? compsAt(g, comp, p, width) : new Set());
    }
    const [a, b] = l.between;
    if (byId.has(a) && byId.has(b)) {
      for (const x of reachOf.get(`${l.id}|${a}`) ?? []) for (const y of reachOf.get(`${l.id}|${b}`) ?? []) link(x, y);
    }
  }
  const ent = inp.links.find((l) => l.id === inp.entranceId);
  const start = new Set<number>();
  if (ent) for (const rid of ent.between) for (const c of reachOf.get(`${ent.id}|${rid}`) ?? []) start.add(c);
  const seen = new Set(start);
  const q = [...start];
  while (q.length) {
    const c = q.pop() as number;
    for (const d of adj.get(c) ?? []) if (!seen.has(d)) {
      seen.add(d);
      q.push(d);
    }
  }
  const unreachable: PassageResult['unreachable'] = [];
  for (const l of inp.links) {
    if (l.id === inp.entranceId) continue;
    for (const rid of l.between) {
      if (!byId.has(rid)) continue;
      const cs = reachOf.get(`${l.id}|${rid}`) ?? new Set<number>();
      if (![...cs].some((c) => seen.has(c))) unreachable.push({ id: l.id, room: rid });
    }
  }
  // an entrance whose inner side cannot be docked at all is itself a violation
  if (!start.size && ent) unreachable.unshift({ id: ent.id, room: ent.between.find((x) => byId.has(x)) ?? ent.between[0] });
  return { ok: unreachable.length === 0, width, unreachable };
}

/** Largest clear width (step 25 mm, 500 … 1500) for which EV-PASSAGE holds; 0 if none. */
export function maxPassageWidth(inp: PassageInput): number {
  let best = 0;
  for (let w = 500; w <= 1500; w += 25) {
    if (checkPassage(inp, w).ok) best = w;
    else break;
  }
  return best;
}

/** PassageInput of a generated unit (doors, openings, entrance; wall thickness from the unit/floor walls). */
export function passageInputOf(v: Variant, u: Unit): PassageInput {
  const walls = new Map<Id, Wall>([...v.floor.walls, ...u.walls].map((w) => [w.id, w]));
  const links: Link[] = [];
  for (const d of u.doors as Door[]) {
    if (d.kind === 'freisitz') continue;
    const w = walls.get(d.wallId);
    const vertical = w ? w.a.x === w.b.x : false;
    links.push({ id: d.id, between: d.between, center: d.center, vertical, thickness: w?.thickness ?? 125, kind: d.kind === 'entrance' ? 'entrance' : 'door' });
  }
  for (const o of u.openings as Opening[]) {
    const w = o.wallId ? walls.get(o.wallId) : undefined;
    links.push({
      id: o.id,
      between: o.between,
      center: { x: Math.round((o.seg.a.x + o.seg.b.x) / 2), y: Math.round((o.seg.a.y + o.seg.b.y) / 2) },
      vertical: o.seg.a.x === o.seg.b.x,
      thickness: w?.thickness ?? 0,
      kind: 'opening',
    });
  }
  return { rooms: u.rooms.map((r) => ({ id: r.id, type: r.type, polygon: r.polygonNet })), links, entranceId: u.entranceDoorId };
}

// ------------------------------------------------------------------------------------------------ EV-FLUR-STICH

export interface StichResult {
  roomId: Id;
  /** length of the corridor beyond the far jamb of the last door at each end (mm, ≥ 0) */
  overshoot: [number, number];
  /** an end has a purpose (window in the corridor within 1,0 m of that end) */
  purpose: [boolean, boolean];
  ok: boolean;
}

/**
 * EV-FLUR-STICH for one FLUR: along its long bbox axis, the access points are the door/opening intervals (centre ±
 * clearWidth/2) on its boundary; the overshoot at an end is the distance from the end to the nearest access interval.
 * An end with a window of the FLUR (centre within 1,0 m of the end) has a purpose and is exempt.
 */
export function checkStich(u: Unit, roomId: Id, maxOvershoot: number): StichResult | null {
  const r = u.rooms.find((x) => x.id === roomId);
  if (!r) return null;
  const bb = bboxOfPolys([r.polygonNet]);
  const alongX = bb.x1 - bb.x0 >= bb.y1 - bb.y0;
  const lo = alongX ? bb.x0 : bb.y0;
  const hi = alongX ? bb.x1 : bb.y1;
  const iv: [number, number][] = [];
  for (const d of u.doors) if (d.between.includes(roomId)) {
    const c = alongX ? d.center.x : d.center.y;
    iv.push([c - d.clearWidth / 2, c + d.clearWidth / 2]);
  }
  for (const o of u.openings) if (o.between.includes(roomId)) {
    const a = alongX ? o.seg.a.x : o.seg.a.y;
    const b = alongX ? o.seg.b.x : o.seg.b.y;
    iv.push([Math.min(a, b), Math.max(a, b)]);
  }
  if (!iv.length) return { roomId, overshoot: [hi - lo, hi - lo], purpose: [false, false], ok: false };
  const first = Math.min(...iv.map((x) => x[0]));
  const last = Math.max(...iv.map((x) => x[1]));
  const over: [number, number] = [Math.max(0, first - lo), Math.max(0, hi - last)];
  const wins = u.windows.filter((w) => w.roomId === roomId).map((w) => (alongX ? w.center.x : w.center.y));
  const purpose: [boolean, boolean] = [wins.some((c) => c - lo <= 1000), wins.some((c) => hi - c <= 1000)];
  const ok = over.every((x, i) => x <= maxOvershoot || purpose[i]);
  return { roomId, overshoot: over, purpose, ok };
}

// ------------------------------------------------------------------------------------------------ share and corner

/** (DIELE + FLUR) / net area without Freisitz/Schacht (as the realism benchmark). */
export function circulationShare(u: Unit): number {
  const rooms = u.rooms.filter((r) => r.type !== 'FREISITZ' && r.type !== 'SCHACHT');
  const net = rooms.reduce((s, r) => s + r.areaNet, 0);
  const circ = rooms.filter((r) => CIRC_ROOMS.has(r.type)).reduce((s, r) => s + r.areaNet, 0);
  return net > 0 ? circ / net : 0;
}

/** Corner unit: its rooms touch facades with ≥ 2 distinct outward azimuths (rounded to 1°, not opposite only). */
export function isCornerUnit(v: Variant, u: Unit): boolean {
  const ids = new Set(u.rooms.flatMap((r) => r.facadeIds));
  const az = [...new Set(v.floor.facades.filter((f) => ids.has(f.id) && f.kind === 'facade').map((f) => Math.round(f.outwardAzimuth) % 360))];
  for (let i = 0; i < az.length; i++) for (let j = i + 1; j < az.length; j++) {
    const d = Math.abs((((az[i] as number) - (az[j] as number)) % 360 + 540) % 360 - 180);
    if (d > 45 && d < 135) return true;
  }
  return false;
}
