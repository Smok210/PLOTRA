/**
 * Display furnishing of a unit (RFC 025 § 4, Nutzer 06.11.2026) – drawing only, the scoring probes
 * (gen/detail/probes.ts) are unchanged. Symbols follow the office sheets (WBW Leitfaden „Möbel.dwg“, Layer
 * 02 Grundriss-Möbel: plain rectangles, white fill, grey 0,13 line; chairs 0,40 × 0,40 m standing 0,10 m off the
 * table, Tisch 4 = 1,00 × 0,80 m, Tisch 6 = 1,60 × 0,80 m, beds with a pillow line 0,50 m from the head, kitchen
 * run 0,60 m deep with sink 0,40 × 0,40 m and four hob rings). Sanitary objects follow „Sanitär.dwg“ (Raumpilot
 * Grundlagen Wohnen / DIN 18022: WC 0,40 × 0,60 m with 0,25 m side distance and 0,75 m movement depth,
 * Waschtisch 0,60 × 0,45 m with 0,20 m side distance and 0,55 m, shower 0,90 × 0,90 m / tub 1,70 × 0,75 m with
 * 0,75 m). Movement areas are respected while placing (inside the room, free of objects) but never drawn.
 *
 * Dining table by the unit's number of rooms (Nutzer): 2 Zi → 4 seats, 3 Zi → 6 seats where there is room,
 * otherwise 4, 4–5 Zi → 6 seats. Chairs stand 0,10 m off the table, or half pushed under it where space is short.
 */
import { DXF_LAYERS, type DrawPrimitive, type FloorPlan, type FurnitureProbe, type Id, type Mm, type Rect, type Room, type Unit, type Vec2 } from '@/model';
import { maxRectDecomposition, pointInPolygon } from '@/geom';

export type FurnPrim = Omit<DrawPrimitive, 'id'>;

/** Katalog-IDs der Möbel und Sanitärobjekte (Bauteilmodell, Dok. 53 E2) */
export type FurnType =
  | 'bett-doppel' | 'bett-einzel' | 'kleiderschrank' | 'schreibtisch' | 'stuhl' | 'kuechenzeile' | 'esstisch' | 'sofa' | 'couchtisch'
  | 'wc' | 'waschtisch' | 'handwaschbecken' | 'dusche' | 'badewanne' | 'waschmaschine' | 'einbauschrank';
/** Seite des Objektrechtecks, die an der Wand steht (Rückseite); S = −y, N = +y, W = −x, E = +x (LOCAL) */
export type FurnSide = 'S' | 'N' | 'W' | 'E';
/**
 * Möbel als Bauteil (Dok. 53 E2): Rechteck (LOCAL) mit Rückseite; `group` = elementId der Zeichenelemente (Essplatz mit
 * Stühlen, Sofa mit Couchtisch, Schreibtisch mit Stuhl teilen sich eine elementId, die auf das Hauptobjekt zeigt).
 */
export interface FurnObject { id: Id; group: Id; type: FurnType; roomId: Id; rect: Rect; side: FurnSide }

// --------------------------------------------------------------------------------------------------------------------
// dimensions (mm)
// --------------------------------------------------------------------------------------------------------------------
const CHAIR = 400;
const CHAIR_GAP = 100;
/** chair pushed half under the table: it reaches this far beyond the table edge */
const CHAIR_PUSHED = 200;
/** free depth behind the table edge on a chair side (sitting down / getting up, DIN 18011 ≈ 0,75 m) */
const DINING_SIDE = 750;
/** reduced free depth when the chairs are pushed under the table */
const DINING_SIDE_TIGHT = 600;
const TABLE4: [Mm, Mm] = [1000, 800];
/** office „Tisch 2 Personen“ – only as the last resort of a 1-Zi unit */
const TABLE2: [Mm, Mm] = [800, 800];
const TABLE6: [Mm, Mm] = [1600, 800];
/** 6 seats around a shorter table: 2 + 2 on the long sides, 1 at each end */
const TABLE6_COMPACT: [Mm, Mm] = [1200, 800];
const DOOR_ZONE = 900;
const WARDROBE_DEPTH = 600;
const FRONT_FREE = 900;
const BED_FREE_SIDE = 700;
const STEP = 50;

interface Ctx {
  out: FurnPrim[];
  unitId: Id;
  objs: FurnObject[];
}

/** records an object of the component model (no drawing) */
function obj(c: Ctx, id: Id, group: Id, type: FurnType, roomId: Id, r: Rect, side: FurnSide): void {
  if (r.x1 - r.x0 < 1 || r.y1 - r.y0 < 1) return;
  c.objs.push({ id, group, type, roomId, rect: { x0: Math.round(r.x0), y0: Math.round(r.y0), x1: Math.round(r.x1), y1: Math.round(r.y1) }, side });
}

const R = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) });
const overlaps = (a: Rect, b: Rect): boolean => a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1;
const center = (r: Rect): Vec2 => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });
const rp = (p: Vec2): Vec2 => ({ x: Math.round(p.x), y: Math.round(p.y) });

function rectPts(r: Rect): Vec2[] {
  return [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }].map(rp);
}

function poly(c: Ctx, pts: Vec2[], elementId: Id): void {
  c.out.push({ layer: DXF_LAYERS.furniture, style: 'furniture', kind: 'polygon', closed: true, pts: pts.map(rp), elementId, unitId: c.unitId });
}
function rect(c: Ctx, r: Rect, elementId: Id): void {
  if (r.x1 - r.x0 < 1 || r.y1 - r.y0 < 1) return;
  poly(c, rectPts(r), elementId);
}
function line(c: Ctx, a: Vec2, b: Vec2, elementId: Id): void {
  c.out.push({ layer: DXF_LAYERS.furniture, style: 'furniture', kind: 'line', pts: [rp(a), rp(b)], elementId, unitId: c.unitId });
}
function circle(c: Ctx, at: Vec2, r: Mm, elementId: Id): void {
  const p = rp(at);
  c.out.push({ layer: DXF_LAYERS.furniture, style: 'furniture', kind: 'circle', pts: [p], arc: { center: p, r: Math.round(r), startDeg: 0, endDeg: 360 }, elementId, unitId: c.unitId });
}

// --------------------------------------------------------------------------------------------------------------------
// orientation: an object stands against a wall on side `side` of its rect (the back), its front faces the room
// --------------------------------------------------------------------------------------------------------------------
type Side = 'S' | 'N' | 'W' | 'E';

/** local frame of an object rect: u along the wall, v from the back (0) to the front (depth) */
interface Frame { r: Rect; side: Side; len: number; depth: number }

function frameOf(r: Rect, side: Side): Frame {
  const horiz = side === 'S' || side === 'N';
  return { r, side, len: horiz ? r.x1 - r.x0 : r.y1 - r.y0, depth: horiz ? r.y1 - r.y0 : r.x1 - r.x0 };
}

/** point at (u along, v from back) in an object frame */
function fp(f: Frame, u: number, v: number): Vec2 {
  const r = f.r;
  switch (f.side) {
    case 'S': return { x: r.x0 + u, y: r.y0 + v };
    case 'N': return { x: r.x1 - u, y: r.y1 - v };
    case 'W': return { x: r.x0 + v, y: r.y1 - u };
    case 'E': return { x: r.x1 - v, y: r.y0 + u };
  }
}
function fr(f: Frame, u0: number, v0: number, u1: number, v1: number): Rect {
  const a = fp(f, u0, v0);
  const b = fp(f, u1, v1);
  return R(a.x, a.y, b.x, b.y);
}

/** rect of an object (len × depth) at position t along side `side` of the net rect n, plus a zone in front */
function onWall(n: Rect, side: Side, t: number, len: number, depth: number, front: number, frontWidth = len): { body: Rect; zone: Rect } {
  const extra = (frontWidth - len) / 2;
  switch (side) {
    case 'S': return { body: R(n.x0 + t, n.y0, n.x0 + t + len, n.y0 + depth), zone: R(n.x0 + t - extra, n.y0 + depth, n.x0 + t + len + extra, n.y0 + depth + front) };
    case 'N': return { body: R(n.x0 + t, n.y1 - depth, n.x0 + t + len, n.y1), zone: R(n.x0 + t - extra, n.y1 - depth - front, n.x0 + t + len + extra, n.y1 - depth) };
    case 'W': return { body: R(n.x0, n.y0 + t, n.x0 + depth, n.y0 + t + len), zone: R(n.x0 + depth, n.y0 + t - extra, n.x0 + depth + front, n.y0 + t + len + extra) };
    case 'E': return { body: R(n.x1 - depth, n.y0 + t, n.x1, n.y0 + t + len), zone: R(n.x1 - depth - front, n.y0 + t - extra, n.x1 - depth, n.y0 + t + len + extra) };
  }
}

const SIDES: readonly Side[] = ['S', 'N', 'W', 'E'];
const OPPOSITE: Record<Side, Side> = { S: 'N', N: 'S', W: 'E', E: 'W' };
const wallLen = (n: Rect, side: Side): number => (side === 'S' || side === 'N' ? n.x1 - n.x0 : n.y1 - n.y0);

// --------------------------------------------------------------------------------------------------------------------
// room context: net rects, inside test, blocked zones
// --------------------------------------------------------------------------------------------------------------------
interface RoomCtx {
  room: Room;
  ns: Rect[];
  /** object footprints placed so far (nothing else may overlap them) */
  solids: Rect[];
  /** door swings, French doors, open edges: no object footprint */
  doorZones: Rect[];
  /** window reveals: no tall furniture (wardrobes) */
  windowZones: Rect[];
}

function netRects(r: Room): Rect[] {
  try {
    return [...maxRectDecomposition(r.polygonNet)].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0) || a.x0 - b.x0 || a.y0 - b.y0);
  } catch {
    return [];
  }
}

/** rect lies inside the room (sampled on a grid, 5 mm inset) */
function inRoom(rc: RoomCtx, q: Rect): boolean {
  if (rc.ns.some((n) => q.x0 >= n.x0 && q.y0 >= n.y0 && q.x1 <= n.x1 && q.y1 <= n.y1)) return true;
  const nx = Math.max(2, Math.ceil((q.x1 - q.x0) / 200) + 1);
  const ny = Math.max(2, Math.ceil((q.y1 - q.y0) / 200) + 1);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const p = { x: q.x0 + 5 + ((q.x1 - q.x0 - 10) * i) / (nx - 1), y: q.y0 + 5 + ((q.y1 - q.y0 - 10) * j) / (ny - 1) };
      if (!pointInPolygon(p, rc.room.polygonNet)) return false;
    }
  }
  return true;
}

/** an object body can stand here: inside, not on another object, not in a door swing */
const bodyOk = (rc: RoomCtx, b: Rect): boolean => inRoom(rc, b) && !rc.solids.some((s) => overlaps(s, b)) && !rc.doorZones.some((z) => overlaps(z, b));
/** a movement area: inside the room and free of objects (it may overlap other movement areas and door swings) */
const zoneOk = (rc: RoomCtx, z: Rect, extraSolids: readonly Rect[] = []): boolean => inRoom(rc, z) && !rc.solids.some((s) => overlaps(s, z)) && !extraSolids.some((s) => overlaps(s, z));

function openingZone(cx: number, cy: number, w: Mm, d: Mm, vertical: boolean): Rect {
  const half = Math.ceil(w / 2);
  return vertical ? R(cx - d, cy - half, cx + d, cy + half) : R(cx - half, cy - d, cx + half, cy + d);
}

/** wall direction at a door/window centre: vertical if it lies on a vertical edge of a room axis rect */
function isVertical(p: Vec2, rooms: readonly Room[]): boolean {
  return rooms.some((r) => r.axisRects.some((q) => (Math.abs(q.x0 - p.x) < 2 || Math.abs(q.x1 - p.x) < 2) && p.y >= q.y0 && p.y <= q.y1));
}

function roomCtxs(u: Unit): Map<Id, RoomCtx> {
  const m = new Map<Id, RoomCtx>();
  for (const room of u.rooms) m.set(room.id, { room, ns: netRects(room), solids: [], doorZones: [], windowZones: [] });
  const add = (ids: readonly Id[], z: Rect, key: 'doorZones' | 'windowZones') => {
    for (const id of ids) m.get(id)?.[key].push(z);
  };
  for (const d of u.doors) add(d.between, openingZone(d.center.x, d.center.y, d.roughWidth, DOOR_ZONE, isVertical(d.center, u.rooms)), 'doorZones');
  for (const w of u.windows) {
    const v = isVertical(w.center, u.rooms);
    if (w.isFrenchDoor) add([w.roomId], openingZone(w.center.x, w.center.y, w.roughWidth, DOOR_ZONE, v), 'doorZones');
    else add([w.roomId], openingZone(w.center.x, w.center.y, w.roughWidth, 450, v), 'windowZones');
  }
  for (const o of u.openings) {
    const vertical = o.seg.a.x === o.seg.b.x;
    const lo = vertical ? Math.min(o.seg.a.y, o.seg.b.y) : Math.min(o.seg.a.x, o.seg.b.x);
    const hi = vertical ? Math.max(o.seg.a.y, o.seg.b.y) : Math.max(o.seg.a.x, o.seg.b.x);
    const z = vertical ? R(o.seg.a.x - DOOR_ZONE, lo, o.seg.a.x + DOOR_ZONE, hi) : R(lo, o.seg.a.y - DOOR_ZONE, hi, o.seg.a.y + DOOR_ZONE);
    add(o.between, z, 'doorZones');
  }
  return m;
}

const probesOf = (u: Unit, roomId: Id, kind: FurnitureProbe['kind']): Rect[] =>
  u.probes.filter((p) => p.roomId === roomId && p.kind === kind && p.pass).flatMap((p) => p.placements);

/** the side of rect r whose outside (20 mm off) is no longer room = the wall it stands against */
function wallSides(rc: RoomCtx, r: Rect): Side[] {
  const out: Side[] = [];
  const probe = (side: Side): boolean => {
    const n = 5;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const p = side === 'S' ? { x: r.x0 + (r.x1 - r.x0) * t, y: r.y0 - 20 } : side === 'N' ? { x: r.x0 + (r.x1 - r.x0) * t, y: r.y1 + 20 }
        : side === 'W' ? { x: r.x0 - 20, y: r.y0 + (r.y1 - r.y0) * t } : { x: r.x1 + 20, y: r.y0 + (r.y1 - r.y0) * t };
      if (pointInPolygon(p, rc.room.polygonNet)) return false;
    }
    return true;
  };
  for (const s of SIDES) if (probe(s)) out.push(s);
  return out;
}

// --------------------------------------------------------------------------------------------------------------------
// symbols
// --------------------------------------------------------------------------------------------------------------------

/** Bed (office: rect + pillow line 0,50 m from the head). */
function drawBed(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  line(c, fp(f, 0, 500), fp(f, f.len, 500), id);
  if (f.len >= 1400) line(c, fp(f, f.len / 2, 0), fp(f, f.len / 2, 500), id);
}

/** Canapé (office block „Canape“): outer rect, seat inset by the backrest (0,15) and the arm rests (0,10). */
function drawSofa(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  poly(c, [fp(f, 100, f.depth), fp(f, 100, 150), fp(f, f.len - 100, 150), fp(f, f.len - 100, f.depth)], id);
}

/** Kitchen run: counter, sink 0,40 × 0,40 m at the `sinkAt` end, hob (four rings) at least 0,60 m from it. */
function drawKitchen(c: Ctx, f: Frame, id: Id, sink: boolean, hob: boolean, sinkAtStart: boolean): void {
  rect(c, f.r, id);
  const u = (x: number) => (sinkAtStart ? x : f.len - x);
  if (sink && f.len >= 800) {
    const s0 = 200;
    poly(c, rectPts(fr(f, u(s0), 100, u(s0 + 400), 500)), id);
  }
  if (hob && f.len >= (sink ? 1700 : 700)) {
    const h0 = sink ? Math.min(f.len - 700, 1200) : Math.max(100, (f.len - 600) / 2);
    for (const [du, dv] of [[150, 175], [430, 175], [150, 425], [430, 425]] as const) circle(c, fp(f, u(h0 + du), dv), 85, id);
  }
}

/** Wardrobe (office „Kleiderschrank“): plain rect with the door line 0,05 m behind the front. */
function drawWardrobe(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  line(c, fp(f, 0, f.depth - 50), fp(f, f.len, f.depth - 50), id);
}

/** WC (office „WC 0.6 x 0.4 detailliert“): 0,40 m wide, cistern rect + bowl (half circle) + seat circle. */
function drawWc(c: Ctx, f: Frame, id: Id): void {
  const w = f.len;
  const pts: Vec2[] = [fp(f, 0, 0), fp(f, w, 0), fp(f, w, 400)];
  for (let k = 1; k < 12; k++) {
    const a = (Math.PI * k) / 12;
    pts.push(fp(f, w / 2 + (w / 2) * Math.cos(a), 400 + (w / 2) * Math.sin(a)));
  }
  pts.push(fp(f, 0, 400));
  poly(c, pts, id);
  circle(c, fp(f, w / 2, 400), 140, id);
}

/** Waschtisch (office „Waschtisch 0.45 x 0.6 detailliert“): rect, basin, tap. */
function drawBasin(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  poly(c, rectPts(fr(f, 30, 60, f.len - 30, f.depth - 30)), id);
  poly(c, rectPts(fr(f, f.len / 2 - 20, 30, f.len / 2 + 20, 200)), id);
}

/** Shower tray (office „Duschwanne detailliert“): rect + inner rect + drain. */
function drawShower(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  poly(c, rectPts(fr(f, 55, 55, f.len - 55, f.depth - 55)), id);
  circle(c, center(f.r), 40, id);
}

/** Bath tub (office „Badewanne 0.75 x 1.7 detailliert“): rect + chamfered inner tub. */
function drawTub(c: Ctx, f: Frame, id: Id): void {
  rect(c, f.r, id);
  const i = 75;
  const ch = 150;
  poly(c, [fp(f, i + ch, i), fp(f, f.len - i - ch, i), fp(f, f.len - i, i + ch), fp(f, f.len - i, f.depth - i - ch), fp(f, f.len - i - ch, f.depth - i), fp(f, i + ch, f.depth - i), fp(f, i, f.depth - i - ch), fp(f, i, i + ch)], id);
}

/** Washing machine: rect + drum. */
function drawWasher(c: Ctx, r: Rect, id: Id): void {
  rect(c, r, id);
  circle(c, center(r), Math.min(r.x1 - r.x0, r.y1 - r.y0) * 0.36, id);
}

// --------------------------------------------------------------------------------------------------------------------
// sanitary rooms (DIN 18022 / Raumpilot, office sheet „Sanitär.dwg“)
// --------------------------------------------------------------------------------------------------------------------
interface Fixture {
  key: 'wc' | 'basin' | 'handbasin' | 'shower' | 'tub';
  len: Mm;
  depth: Mm;
  /** side distance to walls and other objects */
  pad: Mm;
  /** movement area in front: width × depth */
  zone: [Mm, Mm];
}

const FIX: Record<Fixture['key'], Fixture> = {
  wc: { key: 'wc', len: 400, depth: 600, pad: 250, zone: [800, 750] },
  basin: { key: 'basin', len: 600, depth: 450, pad: 200, zone: [900, 550] },
  handbasin: { key: 'handbasin', len: 450, depth: 350, pad: 200, zone: [700, 450] },
  shower: { key: 'shower', len: 900, depth: 900, pad: 0, zone: [800, 750] },
  tub: { key: 'tub', len: 1700, depth: 750, pad: 0, zone: [900, 750] },
};

const SANITARY_TYPE: Record<Fixture['key'], FurnType> = { wc: 'wc', basin: 'waschtisch', handbasin: 'handwaschbecken', shower: 'dusche', tub: 'badewanne' };

interface FixPos { fx: Fixture; side: Side; body: Rect; padded: Rect; zone: Rect }

function fixtureCandidates(rc: RoomCtx, fx: Fixture, shafts: readonly Rect[], max = 60): FixPos[] {
  const out: FixPos[] = [];
  for (const n of rc.ns.slice(0, 3)) {
    for (const side of SIDES) {
      const L = wallLen(n, side);
      if (L < fx.len) continue;
      const ts: number[] = [];
      for (let t = 0; t + fx.len <= L; t += STEP) ts.push(t);
      if (ts[ts.length - 1] !== L - fx.len) ts.push(L - fx.len);
      for (const t of ts) {
        const { body, zone } = onWall(n, side, t, fx.len, fx.depth, fx.zone[1], fx.zone[0]);
        if (!bodyOk(rc, body)) continue;
        const horiz = side === 'S' || side === 'N';
        const padded = horiz ? R(body.x0 - fx.pad, body.y0, body.x1 + fx.pad, body.y1) : R(body.x0, body.y0 - fx.pad, body.x1, body.y1 + fx.pad);
        // the side distance applies to walls too (inside the room); a zone that leaves the room is shifted: the
        // movement area may be narrower than its nominal width only where the object sits in a corner
        if (!inRoom(rc, padded)) continue;
        if (!inRoom(rc, zone)) {
          const narrow = horiz ? R(body.x0, zone.y0, body.x1, zone.y1) : R(zone.x0, body.y0, zone.x1, body.y1);
          if (!inRoom(rc, narrow)) continue;
          out.push({ fx, side, body, padded, zone: narrow });
          continue;
        }
        out.push({ fx, side, body, padded, zone });
      }
    }
  }
  // preferences: WC and basin near the riser, shower/tub in a corner (fewest free sides)
  const sh = (r: Rect) => (shafts.length ? Math.min(...shafts.map((s) => Math.max(0, s.x0 - r.x1, r.x0 - s.x1) + Math.max(0, s.y0 - r.y1, r.y0 - s.y1))) : 0);
  const corner = (r: Rect) => 4 - wallSides(rc, r).length;
  const rank = (p: FixPos) => (fx.key === 'shower' || fx.key === 'tub' ? corner(p.body) * 1000 + sh(p.body) * 0.1 : sh(p.body) + corner(p.body) * 50);
  out.sort((a, b) => rank(a) - rank(b) || a.body.x0 - b.body.x0 || a.body.y0 - b.body.y0);
  return out.slice(0, max);
}

/** compatible: bodies/pads apart, no movement area on another body */
function compatible(a: FixPos, b: FixPos): boolean {
  if (overlaps(a.padded, b.body) || overlaps(b.padded, a.body)) return false;
  if (overlaps(a.zone, b.body) || overlaps(b.zone, a.body)) return false;
  return true;
}

function solveSanitary(rc: RoomCtx, sets: readonly (readonly Fixture[])[], shafts: readonly Rect[]): FixPos[] {
  for (const set of sets) {
    const cands = set.map((fx) => fixtureCandidates(rc, fx, shafts));
    if (cands.some((cs) => cs.length === 0)) continue;
    const pick: FixPos[] = [];
    let nodes = 0;
    const rec = (i: number): boolean => {
      if (i === cands.length) return true;
      for (const c of cands[i] as FixPos[]) {
        if (++nodes > 20000) return false;
        if (!pick.every((p) => compatible(p, c))) continue;
        pick.push(c);
        if (rec(i + 1)) return true;
        pick.pop();
      }
      return false;
    };
    if (rec(0)) return pick;
  }
  return [];
}

function furnishSanitary(c: Ctx, rc: RoomCtx, u: Unit, shafts: readonly Rect[]): void {
  const bf = u.mode !== 'standard';
  const shower: Fixture = bf ? { ...FIX.shower, len: 1200, depth: 1200 } : FIX.shower;
  const sets: Fixture[][] = rc.room.type === 'WC'
    ? [[FIX.wc, FIX.handbasin], [FIX.wc]]
    : [[FIX.tub, FIX.wc, FIX.basin], [shower, FIX.wc, FIX.basin], [{ ...FIX.shower, len: 800, depth: 800 }, FIX.wc, FIX.basin], [FIX.wc, FIX.basin], [FIX.basin]];
  const pick = solveSanitary(rc, sets, shafts);
  for (const p of pick) {
    rc.solids.push(p.body);
    const f = frameOf(p.body, p.side);
    const id = `${rc.room.id}:${p.fx.key}`;
    obj(c, id, id, SANITARY_TYPE[p.fx.key], rc.room.id, p.body, p.side);
    if (p.fx.key === 'wc') drawWc(c, f, id);
    else if (p.fx.key === 'basin' || p.fx.key === 'handbasin') drawBasin(c, f, id);
    else if (p.fx.key === 'shower') drawShower(c, f, id);
    else drawTub(c, f, id);
  }
}

// --------------------------------------------------------------------------------------------------------------------
// living rooms: kitchen, dining, sofa
// --------------------------------------------------------------------------------------------------------------------

/** the frame of an object rect that stands against a wall: back = a wall side of the rect (prefer `prefer`) */
function backFrame(rc: RoomCtx, r: Rect, longAlongWall: boolean): Frame {
  const sides = wallSides(rc, r);
  const horizLong = r.x1 - r.x0 >= r.y1 - r.y0;
  const want: Side[] = longAlongWall ? (horizLong ? ['S', 'N'] : ['W', 'E']) : horizLong ? ['W', 'E'] : ['S', 'N'];
  const side = sides.find((s) => want.includes(s)) ?? sides[0] ?? want[0] ?? 'S';
  return frameOf(r, side);
}

function furnishKitchen(c: Ctx, rc: RoomCtx, u: Unit, shafts: readonly Rect[]): void {
  const runs = probesOf(u, rc.room.id, 'kitchenRun');
  if (!runs.length) return;
  const shDist = (p: Vec2) => (shafts.length ? Math.min(...shafts.map((s) => Math.hypot(p.x - (s.x0 + s.x1) / 2, p.y - (s.y0 + s.y1) / 2))) : 0);
  // a run whose back is no wall (probe on an inner edge of the net-rect decomposition of an L room) moves to a
  // free wall of the same length for the drawing
  const fixed: Rect[] = runs.map((r) => {
    const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
    const back = wallSides(rc, r).filter((s) => (horiz ? s === 'S' || s === 'N' : s === 'W' || s === 'E'));
    if (back.length) return r;
    const f = placeAlongWall(rc, [Math.max(r.x1 - r.x0, r.y1 - r.y0)], 600, 1200, false);
    return f ? f.r : r;
  });
  fixed.forEach((r, i) => {
    const f = backFrame(rc, r, true);
    const sinkAtStart = shDist(fp(f, 0, 0)) <= shDist(fp(f, f.len, 0));
    const single = runs.length === 1;
    drawKitchen(c, f, `${rc.room.id}:kitchen${i}`, single || i === 0, single || i === 1, sinkAtStart);
    obj(c, `${rc.room.id}:kitchen${i}`, `${rc.room.id}:kitchen${i}`, 'kuechenzeile', rc.room.id, f.r, f.side);
    rc.solids.push(r);
    // work strip in front of the run stays free of other objects (movement areas may cross it)
    rc.doorZones.push(fr(f, 0, f.depth, f.len, f.depth + 1000));
  });
}

interface TablePlan { table: Rect; chairs: Rect[]; zone: Rect }

/** Table of `t` (long × short) centred at p, long side along x (rot false) or y; chairs out (0,10 m) or pushed under. */
function tablePlan(p: Vec2, t: [Mm, Mm], rot: boolean, seatsLong: number, ends: boolean, pushed: boolean): TablePlan {
  const [L, W] = rot ? [t[1], t[0]] : t;
  const table = R(p.x - L / 2, p.y - W / 2, p.x + L / 2, p.y + W / 2);
  const off = pushed ? CHAIR_PUSHED - CHAIR : CHAIR_GAP; // distance table edge → chair inner edge (negative = under)
  const side = pushed ? DINING_SIDE_TIGHT : DINING_SIDE;
  const chairs: Rect[] = [];
  const long = rot ? W : L; // length of the seated side
  for (let k = 0; k < seatsLong; k++) {
    const s = -long / 2 + (long * (k + 0.5)) / seatsLong;
    if (!rot) {
      chairs.push(R(p.x + s - CHAIR / 2, table.y1 + off, p.x + s + CHAIR / 2, table.y1 + off + CHAIR));
      chairs.push(R(p.x + s - CHAIR / 2, table.y0 - off - CHAIR, p.x + s + CHAIR / 2, table.y0 - off));
    } else {
      chairs.push(R(table.x1 + off, p.y + s - CHAIR / 2, table.x1 + off + CHAIR, p.y + s + CHAIR / 2));
      chairs.push(R(table.x0 - off - CHAIR, p.y + s - CHAIR / 2, table.x0 - off, p.y + s + CHAIR / 2));
    }
  }
  if (ends) {
    if (!rot) {
      chairs.push(R(table.x1 + off, p.y - CHAIR / 2, table.x1 + off + CHAIR, p.y + CHAIR / 2));
      chairs.push(R(table.x0 - off - CHAIR, p.y - CHAIR / 2, table.x0 - off, p.y + CHAIR / 2));
    } else {
      chairs.push(R(p.x - CHAIR / 2, table.y1 + off, p.x + CHAIR / 2, table.y1 + off + CHAIR));
      chairs.push(R(p.x - CHAIR / 2, table.y0 - off - CHAIR, p.x + CHAIR / 2, table.y0 - off));
    }
  }
  const endFree = ends ? side : 0;
  const zone = !rot ? R(table.x0 - endFree, table.y0 - side, table.x1 + endFree, table.y1 + side) : R(table.x0 - side, table.y0 - endFree, table.x1 + side, table.y1 + endFree);
  return { table, chairs, zone };
}

/** seat programmes by rooms of the unit (Nutzer 06.11.2026), best first */
function diningProgrammes(zi: number): { t: [Mm, Mm]; seatsLong: number; ends: boolean }[] {
  const six = [{ t: TABLE6, seatsLong: 3, ends: false }, { t: TABLE6_COMPACT, seatsLong: 2, ends: true }];
  const four = [{ t: TABLE4, seatsLong: 2, ends: false }];
  if (zi <= 1) return [...four, { t: TABLE2, seatsLong: 1, ends: false }];
  if (zi <= 2) return four;
  if (zi === 3) return [...six, ...four];
  return six;
}

/** back side of a chair: away from the table */
function chairBack(ch: Rect, t: Rect): FurnSide {
  const cx = (ch.x0 + ch.x1) / 2 - (t.x0 + t.x1) / 2;
  const cy = (ch.y0 + ch.y1) / 2 - (t.y0 + t.y1) / 2;
  return Math.abs(cx) * (t.y1 - t.y0) > Math.abs(cy) * (t.x1 - t.x0) ? (cx > 0 ? 'E' : 'W') : cy > 0 ? 'N' : 'S';
}

function furnishDining(c: Ctx, rc: RoomCtx, u: Unit, zi: number): boolean {
  const seed = probesOf(u, rc.room.id, 'dining')[0];
  const target = seed ? center(seed) : center(rc.ns[0] as Rect);
  // positions on a 125 grid in the net rects, nearest to the probe's dining rect first
  const pts: Vec2[] = [];
  for (const n of rc.ns.slice(0, 3)) {
    for (let x = n.x0 + 400; x <= n.x1 - 400; x += 125) for (let y = n.y0 + 400; y <= n.y1 - 400; y += 125) pts.push({ x, y });
  }
  pts.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y) || a.x - b.x || a.y - b.y);
  const cand = pts;
  for (const prog of diningProgrammes(zi)) {
    for (const pushed of [false, true]) {
      for (const p of cand) {
        for (const rot of [false, true]) {
          const plan = tablePlan(p, prog.t, rot, prog.seatsLong, prog.ends, pushed);
          if (!bodyOk(rc, plan.table) || !plan.chairs.every((ch) => bodyOk(rc, ch)) || !zoneOk(rc, plan.zone)) continue;
          // the zone behind the chairs must not cover door swings of the room completely – a door zone may be
          // crossed (circulation), but the table itself keeps out of it (bodyOk)
          const id = `${rc.room.id}:dining`;
          // chairs first, the table (white) covers the pushed-in part of the chairs
          for (const ch of plan.chairs) rect(c, ch, id);
          rect(c, plan.table, id);
          obj(c, id, id, 'esstisch', rc.room.id, plan.table, 'S');
          plan.chairs.forEach((ch, k) => obj(c, `${id}:stuhl${k}`, id, 'stuhl', rc.room.id, ch, chairBack(ch, plan.table)));
          rc.solids.push(plan.table, ...plan.chairs, plan.zone);
          return true;
        }
      }
    }
  }
  return false;
}

function drawSofaWithTable(c: Ctx, rc: RoomCtx, f: Frame): void {
  const len = f.len;
  drawSofa(c, f, `${rc.room.id}:sofa`);
  obj(c, `${rc.room.id}:sofa`, `${rc.room.id}:sofa`, 'sofa', rc.room.id, f.r, f.side);
  rc.solids.push(f.r);
  // coffee table 0,80 × 0,60 m (office „Beistelltisch“) 0,40 m in front of the sofa
  const t = fr(f, (len - 800) / 2, 850 + 400, (len + 800) / 2, 850 + 400 + 600);
  const free = fr(f, 0, 850, len, 850 + 400 + 600 + 600);
  if (bodyOk(rc, t) && zoneOk(rc, free)) {
    rect(c, t, `${rc.room.id}:sofa`);
    obj(c, `${rc.room.id}:sofa:tisch`, `${rc.room.id}:sofa`, 'couchtisch', rc.room.id, t, f.side);
    rc.solids.push(t);
  }
  rc.solids.push(fr(f, 0, 850, len, 850 + 400));
}

/** Sofa on the probe position (2,20 × 0,90 m) drawn as office Canapé 3er (2,00 × 0,85 m); false if there is none. */
function furnishSofa(c: Ctx, rc: RoomCtx, u: Unit): boolean {
  const sofa = probesOf(u, rc.room.id, 'sofa')[0];
  if (!sofa) return false;
  const f0 = backFrame(rc, sofa, true);
  const len = Math.min(2000, f0.len);
  const s = fr(f0, (f0.len - len) / 2, 0, (f0.len + len) / 2, 850);
  if (!bodyOk(rc, s)) return false;
  drawSofaWithTable(c, rc, frameOf(s, f0.side));
  return true;
}

/** Fallback without a passing sofa probe: Canapé 3er / 2er along a free wall with 1,20 m in front (EV-08). */
function furnishSofaFallback(c: Ctx, rc: RoomCtx): void {
  const f = placeAlongWall(rc, [2000, 1800, 1600], 850, 1200, false);
  if (f) drawSofaWithTable(c, rc, f);
}

// --------------------------------------------------------------------------------------------------------------------
// bedrooms: bed (from the probe), wardrobe, desk
// --------------------------------------------------------------------------------------------------------------------

/**
 * Bed without a passing probe: head against a wall, 0,70 m free at the foot and at the free long side(s) (a single
 * bed may stand with one long side at a wall), not under a window, out of door swings.
 */
function furnishBedFallback(c: Ctx, rc: RoomCtx): void {
  const dbl = rc.room.type === 'SCHLAFEN';
  const bw = dbl ? 1800 : 900;
  const bl = 2000;
  let best: { f: Frame; score: number } | null = null;
  for (const n of rc.ns.slice(0, 2)) {
    for (const side of SIDES) {
      const L = wallLen(n, side);
      for (let t = 0; t + bw <= L; t += STEP) {
        const { body } = onWall(n, side, t, bw, bl, 0);
        if (!bodyOk(rc, body) || !wallSides(rc, body).includes(side)) continue;
        const f = frameOf(body, side);
        const atStart = isWallAt(rc, fp(f, -20, bl / 2));
        const atEnd = isWallAt(rc, fp(f, bw + 20, bl / 2));
        // free long sides: both for a double bed; for a single bed the side away from the wall it stands at
        const left = dbl || (!atStart && atEnd) ? BED_FREE_SIDE : 0;
        const right = dbl || atStart ? BED_FREE_SIDE : 0;
        const zone = fr(f, -left, 0, bw + right, bl + BED_FREE_SIDE);
        if (!zoneOk(rc, zone)) continue;
        if (!dbl && !atStart && !atEnd && !zoneOk(rc, fr(f, -BED_FREE_SIDE, 0, bw, bl + BED_FREE_SIDE))) continue;
        const underWindow = rc.windowZones.some((w) => overlaps(w, fr(f, 0, 0, bw, 300)));
        const score = (underWindow ? 1000 : 0) + (dbl ? Math.abs(t + bw / 2 - L / 2) * 0.01 : t === 0 || t + bw === L ? 0 : 100);
        if (!best || score < best.score) best = { f, score };
      }
    }
  }
  if (!best) return;
  drawBed(c, best.f, `${rc.room.id}:bed`);
  obj(c, `${rc.room.id}:bed`, `${rc.room.id}:bed`, dbl ? 'bett-doppel' : 'bett-einzel', rc.room.id, best.f.r, best.f.side);
  rc.solids.push(best.f.r);
  rc.doorZones.push(fr(best.f, -BED_FREE_SIDE, 0, best.f.len + BED_FREE_SIDE, best.f.depth + BED_FREE_SIDE));
}

function furnishBed(c: Ctx, rc: RoomCtx, u: Unit): void {
  const pos = probesOf(u, rc.room.id, 'bed')[0];
  if (!pos) {
    furnishBedFallback(c, rc);
    return;
  }
  const dbl = rc.room.type === 'SCHLAFEN';
  const W = pos.x1 - pos.x0;
  const H = pos.y1 - pos.y0;
  // the probe rect is (bed width + side access) along the wall × bed length into the room
  const depthAlongY = Math.abs(H - 2000) <= Math.abs(W - 2000);
  const len = depthAlongY ? H : W;
  const sides = wallSides(rc, pos);
  const head: Side = depthAlongY ? (sides.includes('S') ? 'S' : sides.includes('N') ? 'N' : 'S') : sides.includes('W') ? 'W' : sides.includes('E') ? 'E' : 'W';
  const f0 = frameOf(pos, head);
  const bw = Math.min(f0.len, dbl ? 1800 : 900);
  // double bed in the middle of its access zones, single bed with a long side against a wall where there is one
  let u0 = (f0.len - bw) / 2;
  if (!dbl) {
    const startWall = isWallAt(rc, fp(f0, -20, len / 2));
    const endWall = isWallAt(rc, fp(f0, f0.len + 20, len / 2));
    u0 = startWall ? 0 : endWall ? f0.len - bw : 0;
  }
  const body = fr(f0, u0, 0, u0 + bw, Math.min(len, 2000));
  const f = frameOf(body, head);
  drawBed(c, f, `${rc.room.id}:bed`);
  obj(c, `${rc.room.id}:bed`, `${rc.room.id}:bed`, dbl ? 'bett-doppel' : 'bett-einzel', rc.room.id, f.r, f.side);
  rc.solids.push(body);
  // access zones beside and at the foot of the bed stay free of wardrobe/desk bodies
  rc.doorZones.push(fr(f, -BED_FREE_SIDE, 0, f.len + BED_FREE_SIDE, f.depth + BED_FREE_SIDE));
}

const isWallAt = (rc: RoomCtx, p: Vec2): boolean => !pointInPolygon(p, rc.room.polygonNet);

/** Wardrobe / desk along a free wall: longest fitting length first, never in front of a window or a door. */
function placeAlongWall(rc: RoomCtx, lens: readonly Mm[], depth: Mm, front: Mm, avoidWindows: boolean): Frame | null {
  for (const len of lens) {
    let best: { f: Frame; score: number } | null = null;
    for (const n of rc.ns.slice(0, 2)) {
      for (const side of SIDES) {
        const L = wallLen(n, side);
        for (const t of [0, L - len, ...Array.from({ length: Math.max(0, Math.floor((L - len) / 250)) }, (_, k) => (k + 1) * 250)]) {
          if (t < 0 || t + len > L) continue;
          const { body, zone } = onWall(n, side, t, len, depth, front);
          if (!bodyOk(rc, body) || !zoneOk(rc, zone)) continue;
          if (avoidWindows && rc.windowZones.some((w) => overlaps(w, body))) continue;
          if (!wallSides(rc, body).includes(side)) continue;
          // prefer corners
          const score = (t === 0 || t === L - len ? 0 : 1) * 1000 + t * 0.01;
          if (!best || score < best.score) best = { f: frameOf(body, side), score };
        }
      }
    }
    if (best) return best.f;
  }
  return null;
}

function furnishBedroomExtras(c: Ctx, rc: RoomCtx): void {
  const dbl = rc.room.type === 'SCHLAFEN';
  const ward = placeAlongWall(rc, dbl ? [2400, 2000, 1600] : [1200, 1000, 800], WARDROBE_DEPTH, FRONT_FREE, true);
  if (ward) {
    drawWardrobe(c, ward, `${rc.room.id}:wardrobe`);
    obj(c, `${rc.room.id}:wardrobe`, `${rc.room.id}:wardrobe`, 'kleiderschrank', rc.room.id, ward.r, ward.side);
    rc.solids.push(ward.r, fr(ward, 0, ward.depth, ward.len, ward.depth + FRONT_FREE));
  }
  if (!dbl) {
    // desk 1,20 × 0,60 m (office „Schreibtisch“) with its chair
    const desk = placeAlongWall(rc, [1200, 1000], 600, FRONT_FREE, false);
    if (desk) {
      const id = `${rc.room.id}:desk`;
      const chair = fr(desk, desk.len / 2 - CHAIR / 2, desk.depth - 150, desk.len / 2 + CHAIR / 2, desk.depth - 150 + CHAIR);
      rect(c, chair, id);
      rect(c, desk.r, id);
      obj(c, id, id, 'schreibtisch', rc.room.id, desk.r, desk.side);
      obj(c, `${id}:stuhl`, id, 'stuhl', rc.room.id, chair, OPPOSITE[desk.side]);
      rc.solids.push(desk.r);
    }
  }
}

// --------------------------------------------------------------------------------------------------------------------
// entry point
// --------------------------------------------------------------------------------------------------------------------

/** Furniture primitives of one unit (LOCAL coordinates; the drawing model transforms them). */
export function furnishPrims(u: Unit, floor: FloorPlan): FurnPrim[] {
  return furnishUnit(u, floor).prims;
}

/** Ergebnis je Wohnung zwischengespeichert: Zeichnung (drawModel) und Bauteilmodell (host/model) rechnen nur einmal */
const FURNISH_MEMO = new WeakMap<Unit, WeakMap<FloorPlan, { prims: FurnPrim[]; objects: FurnObject[] }>>();

/** Möblierung einer Wohnung als Bauteile (LOCAL), gleiche Platzierung wie furnishPrims (Dok. 53 E2). */
export function furnishObjects(u: Unit, floor: FloorPlan): readonly FurnObject[] {
  return furnishUnit(u, floor).objects;
}

function furnishUnit(u: Unit, floor: FloorPlan): { prims: FurnPrim[]; objects: FurnObject[] } {
  let byFloor = FURNISH_MEMO.get(u);
  const hit = byFloor?.get(floor);
  if (hit) return hit;
  const res = furnishCompute(u, floor);
  if (!byFloor) FURNISH_MEMO.set(u, (byFloor = new WeakMap()));
  byFloor.set(floor, res);
  return res;
}

function furnishCompute(u: Unit, floor: FloorPlan): { prims: FurnPrim[]; objects: FurnObject[] } {
  const c: Ctx = { out: [], unitId: u.id, objs: [] };
  const zi = Number.parseInt(u.unitType, 10) || 1;
  const rcs = roomCtxs(u);
  const shafts = floor.shafts.filter((s) => u.shaftIds.includes(s.id)).map((s) => s.rect);
  const allShafts = shafts.length ? shafts : floor.shafts.map((s) => s.rect);
  const isK = (r: Room) => r.tag === 'k' || r.mergedTags.includes('k') || r.tag.split('+').includes('k') || ['KUECHE', 'WOHNKUECHE', 'KOCHNISCHE'].includes(r.type);
  const isE = (r: Room) => r.tag === 'e' || r.mergedTags.includes('e') || r.tag.split('+').includes('e') || r.type === 'ESSEN' || r.type === 'WOHNKUECHE';
  const rooms = [...u.rooms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const living = (r: Room) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE';
  const withSofa = new Set<Id>();
  // 1. fixed objects: sanitary rooms, beds and cupboards, kitchen runs, sofas on their probe positions
  for (const room of rooms) {
    const rc = rcs.get(room.id);
    if (!rc || !rc.ns.length) continue;
    if (room.type === 'BAD' || room.type === 'WC') furnishSanitary(c, rc, u, allShafts);
    if (room.type === 'SCHLAFEN' || room.type === 'ZIMMER' || room.type === 'SCHALTZIMMER') {
      furnishBed(c, rc, u);
      furnishBedroomExtras(c, rc);
    }
    if (isK(room)) furnishKitchen(c, rc, u, allShafts);
    if (living(room) && furnishSofa(c, rc, u)) withSofa.add(room.id);
  }
  // 2. dining table: the room with the dining probe, then rooms tagged for eating, then the living room
  const order = (r: Room) => (probesOf(u, r.id, 'dining').length ? 0 : isE(r) ? 1 : living(r) ? 2 : 9);
  for (const room of [...rooms].filter((r) => order(r) < 9).sort((a, b) => order(a) - order(b))) {
    const rc = rcs.get(room.id);
    if (rc?.ns.length && furnishDining(c, rc, u, zi)) break;
  }
  // 3. sofa fallback in living rooms without a passing sofa probe
  for (const room of rooms) {
    const rc = rcs.get(room.id);
    if (rc?.ns.length && living(room) && !withSofa.has(room.id)) furnishSofaFallback(c, rc);
  }
  // built-in cupboards of Diele/Flur and the washing machine (scoring probes, drawn as they are)
  for (const p of u.probes) {
    if (!p.pass) continue;
    const prc = rcs.get(p.roomId);
    const backOf = (r: Rect): Side => (prc ? wallSides(prc, r)[0] : undefined) ?? 'S';
    if (p.kind === 'storageNiche') for (const [k, r] of p.placements.entries()) {
      rect(c, r, `${p.roomId}:niche`);
      obj(c, k ? `${p.roomId}:niche#${k}` : `${p.roomId}:niche`, `${p.roomId}:niche`, 'einbauschrank', p.roomId, r, backOf(r));
      const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
      if (horiz) line(c, { x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 }, `${p.roomId}:niche`);
      else line(c, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y0 }, `${p.roomId}:niche`);
    }
    if (p.kind === 'washingMachine') for (const [k, r] of p.placements.entries()) {
      drawWasher(c, r, `${p.roomId}:washer`);
      obj(c, k ? `${p.roomId}:washer#${k}` : `${p.roomId}:washer`, `${p.roomId}:washer`, 'waschmaschine', p.roomId, r, backOf(r));
    }
  }
  return { prims: c.out, objects: c.objs };
}
