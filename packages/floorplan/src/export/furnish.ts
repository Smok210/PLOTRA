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
 * otherwise 4, 4–5 Zi → 6 seats. Chairs stand 0,10 m off the table.
 *
 * Normabstände (Dok. 58, Nutzerentscheid 18.11.2026): Stellflächen und Bewegungsflächen kommen aus `@plotra/engine/clearances`
 * – derselben Quelle, mit der Editor und Server-Prüfung messen (checkClearances). Esstisch: Fläche nur an den Stuhlseiten
 * (Stuhlzone 0,50 + 0,30 zur Wand bzw. + 0,70 zu Möbeln), Stirnseiten dürfen an der Wand stehen; Küchenzeile 1,20 m davor;
 * Bad: Seitenabstände DIN 18022/VDI 6000-1, Türleibung ≥ 0,10 m, der Türaufschlag überdeckt höchstens die Hälfte einer
 * Bewegungsfläche (VDI 6000-1 9.2). Reicht ein Raum nicht, wird ein kleineres Möbel gewählt oder es entfällt.
 */
import { CLEARANCES, STELLMASSE, type ZoneRule } from '@plotra/engine/clearances';
import { DXF_LAYERS, type Door, type DrawPrimitive, type FloorPlan, type FurnitureProbe, type Id, type Mm, type Rect, type Room, type Unit, type Variant, type Vec2, type Wall } from '@/model';
import { maxRectDecomposition, pointInPolygon, swingSector, swingsCollide, type SwingSector } from '@/geom';
import { slidingDoor } from '@/gen/detail/doors';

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
// dimensions (mm) – Stellflächen und Bewegungsflächen aus @plotra/engine/clearances (Dok. 58)
// --------------------------------------------------------------------------------------------------------------------
const M = (m: number): Mm => Math.round(m * 1000);
const std = (type: string, id = 'vorn'): ZoneRule => {
  const z = CLEARANCES[type]?.zones.find((x) => x.id === id);
  if (!z) throw new Error(`clearances: keine Zone ${type}/${id}`);
  return z.rule.standard;
};
const DINING = CLEARANCES['esstisch']!.dining!;
const CHAIR = M(STELLMASSE.esstisch.stuhl);
const CHAIR_GAP = M(STELLMASSE.esstisch.stuhlAbstand);
/** Stuhlzone ab Tischkante (Raumpilot 50–55 cm), mindestens Stuhl + Abstand */
const CHAIR_ZONE = Math.max(M(DINING.chair), CHAIR_GAP + CHAIR);
/** hinter der Stuhlzone frei: bis zur Wand bzw. bis zu anderen Möbeln (Raumpilot G 45:220) */
const DINING_WALL = M(DINING.wall);
const DINING_OBJ = M(DINING.obj);
const TABLE_DEPTH = M(STELLMASSE.esstisch.tiefe);
const TABLE4: [Mm, Mm] = [M(STELLMASSE.esstisch.laenge[4]), TABLE_DEPTH];
/** „Tisch 2 Personen“ – only as the last resort of a 1-Zi unit */
const TABLE2: [Mm, Mm] = [M(STELLMASSE.esstisch.laenge[2]), TABLE_DEPTH];
const TABLE6: [Mm, Mm] = [M(STELLMASSE.esstisch.laenge[6]), TABLE_DEPTH];
/** 6 seats around the 4-seat table: 2 + 2 on the long sides, 1 at each end */
const TABLE6_COMPACT: [Mm, Mm] = TABLE4;
const DOOR_ZONE = 900;
/** Abstand der Stellfläche zur Türleibung (Küche, Bad: DIN 18022 3.5/4.3) */
const DOOR_REVEAL = M(CLEARANCES['wc']!.doorReveal!.min);
/** Türflügel im Bauteilmodell: lichte Breite = Rohbaubreite − 75 mm (host/model DOOR_REVEAL_MM), so misst die Prüfung den Aufschlag */
const LEAF_REVEAL = 75;
const WARDROBE_DEPTH = M(STELLMASSE.schrank.tiefe);
/** Bewegungsfläche vor Schrank und Schreibtisch: empfohlen, sonst Mindestmaß */
const WARDROBE_FRONT: readonly Mm[] = [M(std('kleiderschrank').rec ?? std('kleiderschrank').min), M(std('kleiderschrank').min)];
const DESK_FRONT: readonly Mm[] = [M(std('schreibtisch').rec ?? std('schreibtisch').min), M(std('schreibtisch').min)];
const DESK_DEPTH = M(STELLMASSE.schreibtisch.tiefe);
/** Bett: Länge (Stellfläche) und freie Längsseite / Fußende (Mindestmaß) */
const BED_LEN = M(STELLMASSE.bett.laenge);
const BED_FREE_SIDE = M(CLEARANCES['bett-doppel']!.bedSides!.standard.min[0]);
/** Küchenzeile: Bewegungsfläche davor (DIN 18022 Tab. 1) */
const KITCHEN_FRONT = M(std('kuechenzeile').min);
const KITCHEN_DEPTH = M(STELLMASSE.kueche.tiefe);
/** Sofa: Bewegungsfläche davor (Mindestmaß), Couchtisch 0,40 m davor (PLOTRA, Server-Prüfung) */
const SOFA_FRONT = M(std('sofa').min);
const SOFA_DEPTH = 850;
const COFFEE_GAP = 400;
/** Kleiderschrank je Person (Raumpilot ≥ 1,10 m): Doppelzimmer 2 Personen */
const WARDROBE_PERSON = M(STELLMASSE.schrank.jePerson);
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
  /** Türleibungen ± 0,10 m: keine Stellfläche von Küche und Bad (DIN 18022) */
  revealZones: Rect[];
  /** Aufschläge der Türen, die in den Raum schlagen (Viertelkreis als Polygon, LOCAL) */
  swings: Vec2[][];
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

function roomCtxs(u: Unit, floor: FloorPlan): Map<Id, RoomCtx> {
  const m = new Map<Id, RoomCtx>();
  for (const room of u.rooms) m.set(room.id, { room, ns: netRects(room), solids: [], doorZones: [], windowZones: [], revealZones: [], swings: [] });
  const wallOf = (id: Id) => u.walls.find((w) => w.id === id) ?? floor.walls.find((w) => w.id === id);
  for (const d of u.doors) {
    const wall = wallOf(d.wallId);
    const half = d.roughWidth / 2 + DOOR_REVEAL;
    const across = (wall?.thickness ?? 250) / 2 + DOOR_REVEAL;
    const z = openingZone(d.center.x, d.center.y, half * 2, across, isVertical(d.center, u.rooms));
    for (const id of d.between) m.get(id)?.revealZones.push(z);
    const into = m.get(d.swingInto);
    if (into && d.swing !== 'sliding' && d.kind !== 'freisitz') {
      const sec = swingSector({ ...d, clearWidth: d.roughWidth - LEAF_REVEAL }, wall, into.room.axisRects);
      if (sec) {
        const ring: Vec2[] = [sec.hinge];
        for (let k = 0; k <= 12; k++) {
          const a = ((Math.PI / 2) * k) / 12;
          ring.push({ x: sec.hinge.x + sec.r * (Math.cos(a) * sec.n.x + Math.sin(a) * sec.o.x), y: sec.hinge.y + sec.r * (Math.cos(a) * sec.n.y + Math.sin(a) * sec.o.y) });
        }
        into.swings.push(ring);
      }
    }
  }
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

const OPP: Readonly<Record<Side, Side>> = { S: 'N', N: 'S', W: 'E', E: 'W' };
/**
 * Rückseite eines wandbündigen Einbaus (Nischenschrank, Waschmaschine): eine Wandseite, deren Gegenseite offen ist – die Vorderseite
 * zeigt in den Raum. `ws` sind die Seiten am Rand des eigenen Raums (wallSides); offen ist eine davon, wenn dahinter ohne Wand ein
 * anderer Raum der Wohnung liegt (offene Nische zur Diele: dort endet das Nettopolygon an einer virtuellen Wand). Eine Endnische hat
 * drei Wandseiten; die erste Randseite (bisher) war oft eine Seitenwand oder die offene Seite, die Bewegungsfläche lag dann vor einer
 * Wand (MOEBEL-BEWEGUNG). Unter mehreren Kandidaten die längere Kante (die Schranktiefe ist die kurze).
 */
function builtInBack(ws: readonly Side[], r: Rect, rooms: readonly Room[]): Side | undefined {
  const beyond = (side: Side): boolean => {
    for (let i = 1; i < 5; i++) {
      const t = i / 5;
      const p = side === 'S' ? { x: r.x0 + (r.x1 - r.x0) * t, y: r.y0 - 20 } : side === 'N' ? { x: r.x0 + (r.x1 - r.x0) * t, y: r.y1 + 20 }
        : side === 'W' ? { x: r.x0 - 20, y: r.y0 + (r.y1 - r.y0) * t } : { x: r.x1 + 20, y: r.y0 + (r.y1 - r.y0) * t };
      if (!rooms.some((q) => pointInPolygon(p, q.polygonNet))) return false;
    }
    return true;
  };
  const walls = ws.filter((s) => !beyond(s));
  const open = (s: Side) => !walls.includes(s);
  const cand = walls.filter((s) => open(OPP[s]));
  const edge = (s: Side) => (s === 'S' || s === 'N' ? r.x1 - r.x0 : r.y1 - r.y0);
  return [...(cand.length ? cand : walls.length ? walls : ws)].sort((a, b) => edge(b) - edge(a))[0];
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
  /** movement area in front used while placing: width × depth (empfohlen bzw. Mindestmaß) */
  zone: [Mm, Mm];
  /** movement area as the check measures it (width × Mindesttiefe): the door swing may cover at most half of it */
  normZone: [Mm, Mm];
}

const SANITARY_TYPE: Record<Fixture['key'], FurnType> = { wc: 'wc', basin: 'waschtisch', handbasin: 'handwaschbecken', shower: 'dusche', tub: 'badewanne' };

/** Sanitärobjekt aus den Normwerten (Stellfläche, Seitenabstand, Bewegungsfläche); `tier` 'rec' = empfohlene Tiefe, 'min' = Mindesttiefe */
function fixture(key: Fixture['key'], size: readonly [number, number], tier: 'rec' | 'min'): Fixture {
  const def = CLEARANCES[SANITARY_TYPE[key]]!;
  const r = std(SANITARY_TYPE[key]);
  const len = M(size[0]);
  const width = M(r.width ?? size[0]);
  const side = def.side;
  return {
    key, len, depth: M(size[1]),
    pad: side ? M(Math.max(side.wall, side.wallBoth ?? 0)) : 0,
    zone: [width, M(tier === 'rec' ? (r.rec ?? r.min) : r.min)],
    normZone: [width, M(r.min)],
  };
}
const FIX = (tier: 'rec' | 'min'): Record<Fixture['key'], Fixture> => ({
  wc: fixture('wc', STELLMASSE.wc, tier),
  basin: fixture('basin', STELLMASSE.waschtisch, tier),
  handbasin: fixture('handbasin', STELLMASSE.handwaschbecken, tier),
  shower: fixture('shower', STELLMASSE.dusche, tier),
  tub: fixture('tub', STELLMASSE.badewanne, tier),
});

interface FixPos { fx: Fixture; side: Side; body: Rect; padded: Rect; zone: Rect }

/** Ring an der Halbebene n·p ≥ c abschneiden */
function clipHalf(poly: readonly Vec2[], nx: number, ny: number, c: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Vec2, q = poly[(i + 1) % poly.length] as Vec2;
    const sp = p.x * nx + p.y * ny - c, sq = q.x * nx + q.y * ny - c;
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const k = sp / (sp - sq); out.push({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k }); }
  }
  return out;
}

/**
 * VDI 6000-1 9.2: der Aufschlag einer Tür in den Raum darf eine Bewegungsfläche höchstens zur Hälfte der Breite oder der Tiefe
 * überdecken (wie checkClearances MOEBEL-TUERSCHWENK; 5 % Spielraum für die Rundung des Bauteilmodells).
 */
function swingCoversHalf(rc: RoomCtx, z: Rect): boolean {
  for (const ring of rc.swings) {
    let p = clipHalf(ring, 1, 0, z.x0);
    p = clipHalf(p, -1, 0, -z.x1);
    p = clipHalf(p, 0, 1, z.y0);
    p = clipHalf(p, 0, -1, -z.y1);
    if (p.length < 3) continue;
    const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
    const fw = (Math.max(...xs) - Math.min(...xs)) / Math.max(1, z.x1 - z.x0);
    const fd = (Math.max(...ys) - Math.min(...ys)) / Math.max(1, z.y1 - z.y0);
    if (fw > 0.45 && fd > 0.45) return true;
  }
  return false;
}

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
        if (!bodyOk(rc, body) || rc.revealZones.some((z) => overlaps(z, body))) continue;
        if (swingCoversHalf(rc, onWall(n, side, t, fx.len, fx.depth, fx.normZone[1], fx.normZone[0]).zone)) continue;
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
  return solveSanitaryAt(rc, sets, shafts).pick;
}

/** Langes, schmales Bad (Nutzer 26.11.2026): Seitenverhältnis ≥ 1,6, Breite ≤ 2,30 m */
const NARROW_BATH_RATIO = 1.6;
const NARROW_BATH_MAX = 2300;

/** Langes, schmales Bad unabhängig vom Türaufschlag (Dusche quer am Raumende, Nutzer 28.11.2026) */
function narrowBathShape(rc: RoomCtx): { long: 'x' | 'y'; short: Mm } | null {
  if (rc.room.type !== 'BAD') return null;
  const pts = rc.room.polygonNet.outer;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const W = Math.max(...xs) - Math.min(...xs), H = Math.max(...ys) - Math.min(...ys);
  const lo = Math.max(W, H), sh = Math.min(W, H);
  return sh > NARROW_BATH_MAX || lo < NARROW_BATH_RATIO * sh ? null : { long: W >= H ? 'x' : 'y', short: sh };
}

/**
 * Anordnung der Sanitärobjekte (Nutzer 28.11.2026: „Im besten Fall sind alle Sanitärobjekte entlang der längeren Wand verortet.
 * Dusche / Badewanne bei langen, schmalen Bädern hinten.“). Planungspraxis im Wohnungsbau:
 *  - Badformen: Schlauchbad (lang und schmal, Tür an der Schmalseite), Breit-/Querbad (Tür an der Längsseite), annähernd
 *    quadratisches Bad. Im Schlauchbad stehen Waschtisch, WC und Dusche in einer Linie an einer Längswand, die Dusche am Kopfende
 *    gegenüber der Tür (quer über die Raumbreite); die freie Längswand bleibt Laufzone (Baunetz Wissen, Bad-Typologien,
 *    https://www.baunetzwissen.de/bad-und-sanitaer/fachwissen/planungsgrundlagen/bad-typologien-758543; Megabad, Schlauchbad,
 *    https://www.megabad.com/magazin/?p=10240; Hornbach, Badezimmer-Grundriss, https://www.hornbach.de/projekte/badezimmer-grundriss/).
 *  - Installationswand: alle Objekte an einer Vorwand, möglichst an der Wand zum Schacht – kurze Leitungen, eine Vorwand
 *    (Megabad, Vorwandinstallation, https://www.megabad.com/magazin/?p=16873).
 *  - Abstände und Bewegungsflächen vor den Objekten: VDI 6000-1 Tab. 4 und DIN 18022 Tab. 2 (zurückgezogen, Planungspraxis;
 *    Stellmaße @plotra/engine STELLMASSE/CLEARANCES), barrierefrei DIN 18040-2 (1,20 × 1,20 m bzw. 1,50 × 1,50 m). Bewegungsflächen
 *    dürfen sich überlagern, aber nicht eingeengt werden (SBZ Monteur, https://www.sbz-monteur.de/sites/default/files/sbzm_pdf/file_162488.pdf);
 *    der Türaufschlag überdeckt höchstens die Hälfte einer Bewegungsfläche (VDI 6000-1 9.2, swingCoversHalf).
 * Reihenfolge der Stufen (die erste lösbare gewinnt, jede Stufe über alle Ausstattungen mit Dusche/Wanne):
 *  1. quer: Schlauchbad – Dusche quer am Ende gegenüber der Tür über die Raumbreite, Waschtisch und WC an einer Längswand davor;
 *  2. Reihe: alle Objekte an einer Wand (Längswand bzw. bei Breitbad die Wand gegenüber der Tür, Wand zum Schacht zuerst), von der
 *     Tür aus Waschtisch, WC, Dusche/Wanne am Ende;
 *  3. Paar (Eckbad, annähernd quadratisch, keine Wand lang genug für alle drei): Waschtisch und WC an einer Wand, Dusche/Wanne
 *     an der Wand daneben;
 *  4. frei: jede zulässige Anordnung (Ausweich, z. B. Schacht in der Ecke, Tür in der Längswand mitten im Raum).
 */
type SanStage = 'quer' | 'reihe' | 'paar' | 'frei';
const WET_KEYS = new Set<Fixture['key']>(['shower', 'tub']);
const SAN_RANK = (k: Fixture['key']) => (k === 'basin' || k === 'handbasin' ? 0 : k === 'wc' ? 1 : 2);

/** Mittelpunkt des Türaufschlags in den Raum (null: keine Tür bekannt) */
function doorPoint(rc: RoomCtx): Vec2 | null {
  const ring = rc.swings[0] as Vec2[] | undefined;
  return ring?.length ? { x: ring.reduce((a, p) => a + p.x, 0) / ring.length, y: ring.reduce((a, p) => a + p.y, 0) / ring.length } : null;
}

/** erste lösbare Ausstattung (Index in `sets`, sets.length = keine) */
function solveSanitaryAt(rc: RoomCtx, sets: readonly (readonly Fixture[])[], shafts: readonly Rect[]): { pick: FixPos[]; index: number; stage?: SanStage } {
  const nq = narrowBathShape(rc);
  const door = doorPoint(rc);
  const pts = rc.room.polygonNet.outer;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const W = box.x1 - box.x0, H = box.y1 - box.y0;
  const longX = W >= H;
  const elongated = Math.max(W, H) >= 1.25 * Math.min(W, H);
  const along = (r: Rect) => (longX ? (r.x0 + r.x1) / 2 : (r.y0 + r.y1) / 2);
  const dDoor = (r: Rect) => (door ? Math.abs(along(r) - (longX ? door.x : door.y)) : 0);
  // Wand eines Objekts: S/N verlaufen in x, W/E in y; Abstand der Wand zum nächsten Schacht und zur Tür
  const wallLine = (side: Side): Rect => (side === 'S' ? { ...box, y1: box.y0 } : side === 'N' ? { ...box, y0: box.y1 } : side === 'W' ? { ...box, x1: box.x0 } : { ...box, x0: box.x1 });
  const gapTo = (r: Rect, q: Rect) => Math.max(0, q.x0 - r.x1, r.x0 - q.x1) + Math.max(0, q.y0 - r.y1, r.y0 - q.y1);
  const shaftGap = (side: Side) => (shafts.length ? Math.min(...shafts.map((sh) => gapTo(wallLine(side), sh))) : 0);
  const doorGap = (side: Side) => (door ? gapTo(wallLine(side), { x0: door.x, x1: door.x, y0: door.y, y1: door.y }) : 0);
  // Stirnwand gegenüber der Tür (hinten)
  const ends: Side[] = longX ? ['W', 'E'] : ['S', 'N'];
  const farEnd: Side[] = door ? [...ends].sort((a, b) => doorGap(b) - doorGap(a)).slice(0, 1) : ends;
  // Wände für die Reihe: bei langem Bad die Längswände, sonst alle; die Wand ohne Tür und die zum Schacht zuerst
  const rowWalls: Side[] = ((elongated ? (longX ? ['S', 'N'] : ['W', 'E']) : ['S', 'N', 'W', 'E']) as Side[])
    .sort((a, b) => (doorGap(a) < 300 ? 1 : 0) - (doorGap(b) < 300 ? 1 : 0) || shaftGap(a) - shaftGap(b));
  const ordered = (pick: readonly FixPos[]) => !door || [...pick].sort((a, b) => SAN_RANK(a.fx.key) - SAN_RANK(b.fx.key)).every((p, i, arr) => i === 0 || dDoor(arr[i - 1]!.body) <= dDoor(p.body) + 1);
  const solve = (cs: readonly FixPos[][], ok: (pick: readonly FixPos[]) => boolean): FixPos[] | null => {
    const pick: FixPos[] = [];
    let nodes = 0;
    const rec = (i: number): boolean => {
      if (i === cs.length) return ok(pick);
      for (const c of cs[i] as FixPos[]) {
        if (++nodes > 20000) return false;
        if (!pick.every((p) => compatible(p, c))) continue;
        pick.push(c);
        if (rec(i + 1)) return true;
        pick.pop();
      }
      return false;
    };
    return rec(0) ? pick : null;
  };
  const bath = rc.room.type === 'BAD';
  const stages: SanStage[] = bath ? ['quer', 'reihe', 'paar', 'frei'] : ['reihe', 'frei'];
  for (const stage of stages) {
    if (stage === 'quer' && !nq) continue;
    for (const [index, set] of sets.entries()) {
      if (bath && stage !== 'frei' && !set.some((fx) => WET_KEYS.has(fx.key))) continue;
      const walls: (Side | null)[] = stage === 'frei' ? [null] : stage === 'paar' ? (['S', 'N', 'W', 'E'] as Side[]).sort((a, b) => shaftGap(a) - shaftGap(b)) : rowWalls;
      for (const wall of walls) {
        const cands = set.map((fx) => {
          if (stage === 'quer' && fx.key === 'shower' && nq) {
            return fixtureCandidates(rc, { ...fx, len: Math.max(fx.len, nq.short), pad: 0 }, shafts, 200).filter((p) => farEnd.includes(p.side));
          }
          const all = fixtureCandidates(rc, fx, shafts, 200);
          if (stage === 'frei') return all.slice(0, 60);
          // Paar: Waschtisch und WC an der gewählten Wand, Dusche/Wanne an einer anderen
          if (stage === 'paar') return WET_KEYS.has(fx.key) ? all.filter((p) => p.side !== wall).slice(0, 60) : all.filter((p) => p.side === wall);
          // Reihe: jedes Objekt an der gewählten Wand; Dusche/Wanne im Schlauchbad auch quer am hinteren Ende
          return all.filter((p) => p.side === wall || (stage === 'quer' && WET_KEYS.has(fx.key) && farEnd.includes(p.side)));
        });
        if (cands.some((cs) => cs.length === 0)) continue;
        // Reihe/quer: von der Tür aus Waschtisch, WC, Dusche/Wanne – Dusche/Wanne am weitesten hinten
        const ok = stage === 'frei' || stage === 'paar' ? () => true : ordered;
        const pick = solve(cands, ok);
        if (pick) return { pick, index, stage };
      }
    }
  }
  return { pick: [], index: sets.length };
}

/** Ausstattungen eines Sanitärraums, beste zuerst: je Ausstattung mit empfohlener, dann mit Mindesttiefe der Bewegungsflächen */
function sanitarySets(rc: RoomCtx, u: Unit): Fixture[][] {
  const bf = u.mode !== 'standard';
  // je Ausstattung zuerst mit der empfohlenen, dann mit der Mindesttiefe der Bewegungsflächen
  const sets: Fixture[][] = [];
  for (const tierSets of [FIX('rec'), FIX('min')].map((F) => {
    const shower: Fixture = bf ? { ...F.shower, len: 1200, depth: 1200 } : F.shower;
    const small: Fixture = { ...F.shower, len: M(STELLMASSE.duscheMin[0]), depth: M(STELLMASSE.duscheMin[1]) };
    return rc.room.type === 'WC'
      ? [[F.wc, F.handbasin], [F.wc]]
      // kleineres Becken vor dem Verzicht auf die Dusche (Waschtisch ≥ 0,55 m tief, DIN 18022)
      // Nutzer 28.11.2026: die Dusche vor der Wanne (Wanne nur, wo keine Dusche passt)
      : [[shower, F.wc, F.basin], [small, F.wc, F.basin], [F.tub, F.wc, F.basin], [shower, F.wc, F.handbasin], [small, F.wc, F.handbasin], [F.wc, F.basin], [F.basin]];
  })) sets.push(...tierSets);
  // Reihenfolge: Ausstattung vor Tiefe (volle Ausstattung mit Mindesttiefe vor weniger Objekten mit empfohlener Tiefe)
  const half = sets.length / 2;
  return Array.from({ length: half }, (_, i) => [sets[i] as Fixture[], sets[half + i] as Fixture[]]).flat();
}

function furnishSanitary(c: Ctx, rc: RoomCtx, u: Unit, shafts: readonly Rect[]): void {
  const pick = solveSanitary(rc, sanitarySets(rc, u), shafts);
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

const shDistOf = (shafts: readonly Rect[], p: Vec2): number => (shafts.length ? Math.min(...shafts.map((s) => Math.hypot(p.x - (s.x0 + s.x1) / 2, p.y - (s.y0 + s.y1) / 2))) : 0);

function furnishKitchen(c: Ctx, rc: RoomCtx, u: Unit, shafts: readonly Rect[]): void {
  const runs = probesOf(u, rc.room.id, 'kitchenRun');
  if (!runs.length) {
    // Rückfall: Lage der Bewertung ohne Treffer (Probe nicht bestanden) – die Wohnung braucht trotzdem eine Küche (§ 48 MBO,
    // Prüfung LBO-KUECHE). Freie Wand, erst ohne, dann mit Fenster, längste passende Zeile zuerst (Befundzählung 13.12.2026:
    // 1-Zi mit Wohnen/Küche „k+w“ ohne Küchenzeile).
    const lens = [2400, 2100, 1800, 1500, 1200];
    const f0 = placeAlongWall(rc, lens, KITCHEN_DEPTH, [KITCHEN_FRONT], true) ?? placeAlongWall(rc, lens, KITCHEN_DEPTH, [KITCHEN_FRONT], false);
    const f1 = f0 ? clearOfReveals(rc, f0) : null;
    if (!f1) return;
    const f = spanRun(rc, f1);
    drawKitchen(c, f, `${rc.room.id}:kitchen0`, true, true, shDistOf(shafts, fp(f, 0, 0)) <= shDistOf(shafts, fp(f, f.len, 0)));
    obj(c, `${rc.room.id}:kitchen0`, `${rc.room.id}:kitchen0`, 'kuechenzeile', rc.room.id, f.r, f.side);
    rc.solids.push(f.r);
    rc.doorZones.push(fr(f, 0, f.depth, f.len, f.depth + KITCHEN_FRONT));
    return;
  }
  const shDist = (p: Vec2) => (shafts.length ? Math.min(...shafts.map((s) => Math.hypot(p.x - (s.x0 + s.x1) / 2, p.y - (s.y0 + s.y1) / 2))) : 0);
  // a run whose back is no wall (probe on an inner edge of the net-rect decomposition of an L room) moves to a
  // free wall of the same length for the drawing; runs are placed one after another (a moved run keeps off the others)
  let i = 0;
  for (const r of runs) {
    const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
    const back = wallSides(rc, r).filter((s) => (horiz ? s === 'S' || s === 'N' : s === 'W' || s === 'E'));
    let f0: Frame | null = back.length ? backFrame(rc, r, true) : placeAlongWall(rc, [Math.max(r.x1 - r.x0, r.y1 - r.y0)], KITCHEN_DEPTH, [KITCHEN_FRONT], false);
    if (!f0 && !rc.solids.some((q) => overlaps(q, r))) f0 = backFrame(rc, r, true);
    if (!f0 || rc.solids.some((q) => overlaps(q, f0!.r))) continue;
    // Abstand zur Türleibung ≥ 0,10 m (DIN 18022 3.5): die Zeile wird am betroffenen Ende gekürzt
    let f = clearOfReveals(rc, f0);
    if (!f) continue;
    const k = i++;
    const single = runs.length === 1;
    if (single) f = spanRun(rc, f);
    const sinkAtStart = shDist(fp(f, 0, 0)) <= shDist(fp(f, f.len, 0));
    drawKitchen(c, f, `${rc.room.id}:kitchen${k}`, single || k === 0, single || k === 1, sinkAtStart);
    obj(c, `${rc.room.id}:kitchen${k}`, `${rc.room.id}:kitchen${k}`, 'kuechenzeile', rc.room.id, f.r, f.side);
    rc.solids.push(f.r);
    // Bewegungsfläche vor der Zeile (1,20 m) bleibt frei von anderen Stellflächen (Bewegungsflächen dürfen hinein)
    rc.doorZones.push(fr(f, 0, f.depth, f.len, f.depth + KITCHEN_FRONT));
  }
}

/** widest wall a straight kitchen run spans from corner to corner (mm); wider walls keep the run of the probe */
const SPAN_MAX = 5000;

/**
 * Küchenzeile über die ganze Raumbreite (Nutzer 18.12.2026: „Kochnischen mit Küchen über die gesamte Breite ziehen“): a single
 * straight run grows along its wall in 50-mm steps at both ends while the piece stays in the room, at the wall, clear of objects,
 * door zones, door reveals and windows – up to the corners of a wall of at most SPAN_MAX.
 */
function spanRun(rc: RoomCtx, f: Frame): Frame {
  const n = rc.ns.find((q) => f.r.x0 >= q.x0 && f.r.y0 >= q.y0 && f.r.x1 <= q.x1 && f.r.y1 <= q.y1);
  if (!n || wallLen(n, f.side) > SPAN_MAX) return f;
  const free = (q: Rect): boolean => inRoom(rc, q) && wallSides(rc, q).includes(f.side)
    && ![...rc.solids, ...rc.doorZones, ...rc.revealZones, ...rc.windowZones].some((z) => overlaps(z, q));
  let u0 = 0;
  let u1 = f.len;
  while (u1 - u0 < SPAN_MAX && free(fr(f, u0 - 50, 0, u0, f.depth))) u0 -= 50;
  while (u1 - u0 < SPAN_MAX && free(fr(f, u1, 0, u1 + 50, f.depth))) u1 += 50;
  return u0 === 0 && u1 === f.len ? f : frameOf(fr(f, u0, 0, u1, f.depth), f.side);
}

/** Zeile ohne Überschneidung mit den Leibungszonen der Türen: kleinste Kürzung an den Enden (Schritte 50 mm, höchstens 0,60 m) */
function clearOfReveals(rc: RoomCtx, f: Frame): Frame | null {
  for (let k = 0; k <= 600 && f.len - k >= 600; k += 50) {
    for (let a = 0; a <= k; a += 50) {
      const r = fr(f, a, 0, f.len - (k - a), f.depth);
      if (!rc.revealZones.some((z) => overlaps(z, r))) return k === 0 ? f : frameOf(r, f.side);
    }
  }
  return null;
}

interface TablePlan { table: Rect; chairs: Rect[]; wallZone: Rect[]; objZone: Rect[] }

/**
 * Table of `t` (long × short) centred at p, long side along x (rot false) or y; chairs 0,10 m off the table. Bewegungsflächen nur
 * an den Stuhlseiten (Längsseiten, bei `ends` auch die Stirnseiten): Stuhlzone + 0,30 m bis zur Wand (`wallZone`, im Raum) und
 * Stuhlzone + 0,70 m bis zu anderen Möbeln (`objZone`, frei von Stellflächen). Stirnseiten ohne Stühle dürfen an der Wand stehen.
 */
function tablePlan(p: Vec2, t: [Mm, Mm], rot: boolean, seatsLong: number, ends: boolean): TablePlan {
  const [L, W] = rot ? [t[1], t[0]] : t;
  const table = R(p.x - L / 2, p.y - W / 2, p.x + L / 2, p.y + W / 2);
  const off = CHAIR_GAP;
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
  const zones = (d: Mm): Rect[] => {
    const a = CHAIR_ZONE + d;
    // Längsseiten (mit Stühlen) über die Tischlänge, Stirnseiten nur mit Stühlen
    const longSides = !rot ? [R(table.x0, table.y1, table.x1, table.y1 + a), R(table.x0, table.y0 - a, table.x1, table.y0)] : [R(table.x1, table.y0, table.x1 + a, table.y1), R(table.x0 - a, table.y0, table.x0, table.y1)];
    const endSides = !ends ? [] : !rot ? [R(table.x1, table.y0, table.x1 + a, table.y1), R(table.x0 - a, table.y0, table.x0, table.y1)] : [R(table.x0, table.y1, table.x1, table.y1 + a), R(table.x0, table.y0 - a, table.x1, table.y0)];
    return [...longSides, ...endSides];
  };
  return { table, chairs, wallZone: zones(DINING_WALL), objZone: zones(DINING_OBJ) };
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
  // Raster 125 mm von beiden Rändern der Nettorechtecke (Stirnseite bündig an der Wand auf beiden Seiten möglich)
  const axis = (a: number, b: number): number[] => {
    const v = new Set<number>();
    for (let x = a + 400; x <= b - 400; x += 125) v.add(x);
    for (let x = b - 400; x >= a + 400; x -= 125) v.add(x);
    return [...v].sort((p, q) => p - q);
  };
  for (const n of rc.ns.slice(0, 3)) {
    for (const x of axis(n.x0, n.x1)) for (const y of axis(n.y0, n.y1)) pts.push({ x, y });
  }
  pts.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y) || a.x - b.x || a.y - b.y);
  const cand = pts;
  for (const prog of diningProgrammes(zi)) {
    for (const p of cand) {
      for (const rot of [false, true]) {
        const plan = tablePlan(p, prog.t, rot, prog.seatsLong, prog.ends);
        if (!bodyOk(rc, plan.table) || !plan.chairs.every((ch) => bodyOk(rc, ch))) continue;
        // hinter den Stühlen: 0,30 m bis zur Wand (im Raum), 0,70 m bis zu anderen Stellflächen; Bewegungsflächen anderer
        // Möbel und Türzonen dürfen sie überlagern
        if (!plan.wallZone.every((z) => inRoom(rc, z)) || plan.objZone.some((z) => rc.solids.some((q) => overlaps(q, z)))) continue;
        const id = `${rc.room.id}:dining`;
        // chairs first, the table (white) on top
        for (const ch of plan.chairs) rect(c, ch, id);
        rect(c, plan.table, id);
        obj(c, id, id, 'esstisch', rc.room.id, plan.table, 'S');
        plan.chairs.forEach((ch, k) => obj(c, `${id}:stuhl${k}`, id, 'stuhl', rc.room.id, ch, chairBack(ch, plan.table)));
        rc.solids.push(plan.table, ...plan.chairs);
        // die Flächen hinter den Stühlen bleiben frei von später gestellten Möbeln
        rc.doorZones.push(...plan.objZone);
        return true;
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
  const t = fr(f, (len - 800) / 2, SOFA_DEPTH + COFFEE_GAP, (len + 800) / 2, SOFA_DEPTH + COFFEE_GAP + 600);
  const free = fr(f, 0, SOFA_DEPTH, len, SOFA_DEPTH + COFFEE_GAP + 600 + 600);
  if (bodyOk(rc, t) && zoneOk(rc, free)) {
    rect(c, t, `${rc.room.id}:sofa`);
    obj(c, `${rc.room.id}:sofa:tisch`, `${rc.room.id}:sofa`, 'couchtisch', rc.room.id, t, f.side);
    rc.solids.push(t);
  }
  rc.solids.push(fr(f, 0, SOFA_DEPTH, len, SOFA_DEPTH + COFFEE_GAP));
  // Bewegungsfläche vor dem Sofa (0,70 m) bleibt frei von anderen Stellflächen (der Couchtisch gehört zur Gruppe)
  rc.doorZones.push(fr(f, 0, SOFA_DEPTH, len, SOFA_DEPTH + SOFA_FRONT));
}

/** Sofa on the probe position (2,20 × 0,90 m) drawn as office Canapé 3er (2,00 × 0,85 m); false if there is none. */
function furnishSofa(c: Ctx, rc: RoomCtx, u: Unit): boolean {
  const sofa = probesOf(u, rc.room.id, 'sofa')[0];
  if (!sofa) return false;
  const f0 = backFrame(rc, sofa, true);
  const len = Math.min(2000, f0.len);
  const s = fr(f0, (f0.len - len) / 2, 0, (f0.len + len) / 2, SOFA_DEPTH);
  if (!bodyOk(rc, s)) return false;
  const f = frameOf(s, f0.side);
  if (!zoneOk(rc, fr(f, 0, SOFA_DEPTH, len, SOFA_DEPTH + SOFA_FRONT))) return false;
  drawSofaWithTable(c, rc, f);
  return true;
}

/** Fallback without a passing sofa probe: Canapé 3er / 2er along a free wall with 1,20 m in front (EV-08). */
function furnishSofaFallback(c: Ctx, rc: RoomCtx): void {
  const f = placeAlongWall(rc, [2000, 1800, 1600], SOFA_DEPTH, [1200], false);
  if (f) drawSofaWithTable(c, rc, f);
}

// --------------------------------------------------------------------------------------------------------------------
// bedrooms: bed (from the probe), wardrobe, desk
// --------------------------------------------------------------------------------------------------------------------

/**
 * Bed without a passing probe: head against a wall, 0,70 m free at the foot and at the free long side(s) (a single
 * bed may stand with one long side at a wall), not under a window, out of door swings. Nutzer 26.11.2026: das Kopfende
 * nie an der Fassade mit Fenster – das Bett steht wenn möglich parallel zur Fassade an einer Innenwand; Einzelbetten
 * (Kinderzimmer) dürfen in der Ecke stehen. false: keine Lage gefunden.
 */
function furnishBedFallback(c: Ctx, rc: RoomCtx): boolean {
  const dbl = rc.room.type === 'SCHLAFEN';
  const bw = M(dbl ? STELLMASSE.bett.doppel : STELLMASSE.bett.einzel);
  const bl = BED_LEN;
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
        // Kopfwand ist eine Fassade (irgendwo darauf ein Fenster): das Bett stünde quer zur Fassade
        const facadeHead = rc.windowZones.some((w) => overlaps(w, onWall(n, side, 0, L, 300, 0).body));
        const score = (underWindow ? 1000 : 0) + (facadeHead ? 500 : 0) + (dbl ? Math.abs(t + bw / 2 - L / 2) * 0.01 : t === 0 || t + bw === L ? 0 : 100);
        if (!best || score < best.score) best = { f, score };
      }
    }
  }
  if (!best) return false;
  drawBed(c, best.f, `${rc.room.id}:bed`);
  obj(c, `${rc.room.id}:bed`, `${rc.room.id}:bed`, dbl ? 'bett-doppel' : 'bett-einzel', rc.room.id, best.f.r, best.f.side);
  rc.solids.push(best.f.r);
  rc.doorZones.push(fr(best.f, -BED_FREE_SIDE, 0, best.f.len + BED_FREE_SIDE, best.f.depth + BED_FREE_SIDE));
  return true;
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
  const depthAlongY = Math.abs(H - BED_LEN) <= Math.abs(W - BED_LEN);
  const len = depthAlongY ? H : W;
  const sides = wallSides(rc, pos);
  const head: Side = depthAlongY ? (sides.includes('S') ? 'S' : sides.includes('N') ? 'N' : 'S') : sides.includes('W') ? 'W' : sides.includes('E') ? 'E' : 'W';
  const f0 = frameOf(pos, head);
  const bw = Math.min(f0.len, M(dbl ? STELLMASSE.bett.doppel : STELLMASSE.bett.einzel));
  // double bed in the middle of its access zones, single bed with a long side against a wall where there is one
  let u0 = (f0.len - bw) / 2;
  if (!dbl) {
    const startWall = isWallAt(rc, fp(f0, -20, len / 2));
    const endWall = isWallAt(rc, fp(f0, f0.len + 20, len / 2));
    u0 = startWall ? 0 : endWall ? f0.len - bw : 0;
  }
  const body = fr(f0, u0, 0, u0 + bw, Math.min(len, BED_LEN));
  const f = frameOf(body, head);
  // Kopfende am Fenster (Probe quer zur Fassade): lieber eine Lage an einer Innenwand (Nutzer 26.11.2026)
  if (rc.windowZones.some((w) => overlaps(w, fr(f, 0, 0, f.len, 300))) && furnishBedFallback(c, rc)) return;
  drawBed(c, f, `${rc.room.id}:bed`);
  obj(c, `${rc.room.id}:bed`, `${rc.room.id}:bed`, dbl ? 'bett-doppel' : 'bett-einzel', rc.room.id, f.r, f.side);
  rc.solids.push(body);
  // access zones beside and at the foot of the bed stay free of wardrobe/desk bodies
  rc.doorZones.push(fr(f, -BED_FREE_SIDE, 0, f.len + BED_FREE_SIDE, f.depth + BED_FREE_SIDE));
}

const isWallAt = (rc: RoomCtx, p: Vec2): boolean => !pointInPolygon(p, rc.room.polygonNet);

/**
 * Wardrobe / desk along a free wall: longest fitting length first (je Länge zuerst mit der empfohlenen, dann mit der
 * Mindesttiefe der Bewegungsfläche `fronts`), never in front of a window or a door. `extra`: Stellfläche, die über die
 * Vorderkante hinausragt (Schreibtischstuhl), bleibt ebenfalls frei.
 */
function placeAlongWall(rc: RoomCtx, lens: readonly Mm[], depth: Mm, fronts: readonly Mm[], avoidWindows: boolean, extra = 0): Frame | null {
  for (const len of lens) for (const front of fronts) {
    let best: { f: Frame; score: number } | null = null;
    for (const n of rc.ns.slice(0, 2)) {
      for (const side of SIDES) {
        const L = wallLen(n, side);
        for (const t of [0, L - len, ...Array.from({ length: Math.max(0, Math.floor((L - len) / 250)) }, (_, k) => (k + 1) * 250)]) {
          if (t < 0 || t + len > L) continue;
          const { body, zone } = onWall(n, side, t, len, depth, front);
          if (!bodyOk(rc, body) || !zoneOk(rc, zone)) continue;
          if (extra > 0 && !bodyOk(rc, onWall(n, side, t, len, depth + extra, 0).body)) continue;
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
  // Raumpilot: je Person ≥ 1,10 m (Doppelzimmer 2,20 m); kleinere nur, wo die Norm-Breite nicht passt
  const lens = dbl ? [2400, 2 * WARDROBE_PERSON, 2000, 1600] : [1200, WARDROBE_PERSON, 1000, 800];
  const ward = placeAlongWall(rc, lens, WARDROBE_DEPTH, WARDROBE_FRONT, true);
  if (ward) {
    drawWardrobe(c, ward, `${rc.room.id}:wardrobe`);
    obj(c, `${rc.room.id}:wardrobe`, `${rc.room.id}:wardrobe`, 'kleiderschrank', rc.room.id, ward.r, ward.side);
    rc.solids.push(ward.r);
    rc.doorZones.push(fr(ward, 0, ward.depth, ward.len, ward.depth + (WARDROBE_FRONT[WARDROBE_FRONT.length - 1] as Mm)));
  }
  if (!dbl) {
    // desk 1,20 × 0,60 m (office „Schreibtisch“) with its chair
    const desk = placeAlongWall(rc, [1200, 1000], DESK_DEPTH, DESK_FRONT, false, CHAIR - 150);
    if (desk) {
      const id = `${rc.room.id}:desk`;
      const chair = fr(desk, desk.len / 2 - CHAIR / 2, desk.depth - 150, desk.len / 2 + CHAIR / 2, desk.depth - 150 + CHAIR);
      rect(c, chair, id);
      rect(c, desk.r, id);
      obj(c, id, id, 'schreibtisch', rc.room.id, desk.r, desk.side);
      obj(c, `${id}:stuhl`, id, 'stuhl', rc.room.id, chair, OPPOSITE[desk.side]);
      rc.solids.push(desk.r, chair);
      rc.doorZones.push(fr(desk, 0, desk.depth, desk.len, desk.depth + (DESK_FRONT[DESK_FRONT.length - 1] as Mm)));
    }
  }
}

// --------------------------------------------------------------------------------------------------------------------
// Türen der Sanitärräume (VDI 6000-1 9.2): der Aufschlag überdeckt höchstens die Hälfte einer Bewegungsfläche
// --------------------------------------------------------------------------------------------------------------------

const unitShafts = (u: Unit, floor: FloorPlan): Rect[] => {
  const own = floor.shafts.filter((s) => u.shaftIds.includes(s.id)).map((s) => s.rect);
  return own.length ? own : floor.shafts.map((s) => s.rect);
};

/**
 * Türen einer Wohnung mit normgerechtem Aufschlag in Bad und WC (Standard; barrierefrei schlagen sie schon nach außen bzw.
 * sind Schiebetüren): Lässt der Aufschlag in den Raum die beste Ausstattung (dieselbe wie ohne Aufschlag) nicht zu, wird – in
 * dieser Reihenfolge – der Anschlag gewechselt, die Tür nach außen geschlagen (in den Nachbarraum, ohne andere Aufschläge und
 * Stellflächen der Möbelproben zu treffen) oder eine Schiebetür gesetzt. null = keine Änderung.
 */
export function normDoors(u: Unit, floor: FloorPlan): Door[] | null {
  if (u.mode !== 'standard') return null;
  const shafts = unitShafts(u, floor);
  const wallOf = (id: Id) => u.walls.find((w) => w.id === id) ?? floor.walls.find((w) => w.id === id);
  const rectsOf = new Map(u.rooms.map((r) => [r.id, r.axisRects]));
  const sectorOf = (d: Door): SwingSector | null => swingSector(d, wallOf(d.wallId), rectsOf.get(d.swingInto));
  let doors = u.doors;
  let changed = false;
  for (const room of [...u.rooms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (room.type !== 'BAD' && room.type !== 'WC') continue;
    const inward = doors.filter((d) => d.swingInto === room.id && d.swing !== 'sliding' && d.kind !== 'freisitz' && d.between.includes(room.id));
    if (!inward.length) continue;
    const solve = (ds: readonly Door[], noSwing = false): number => {
      const rc = roomCtxs({ ...u, doors: ds as Door[] }, floor).get(room.id);
      if (!rc || !rc.ns.length) return Infinity;
      if (noSwing) rc.swings = [];
      return solveSanitaryAt(rc, sanitarySets(rc, u), shafts).index;
    };
    const now = solve(doors);
    const best = solve(doors, true);
    // Nutzer 26.11.2026 („Badtür kann auch nach innen aufgehen“): die Tür bleibt nach innen, solange dieselben Objekte Platz haben – auch
    // nur mit der Mindesttiefe der Bewegungsflächen oder mit der kleineren Dusche; nur wenn ein Objekt entfiele (Waschtisch → Handwaschbecken,
    // Dusche weg), schlägt sie nach außen bzw. wird zur Schiebetür
    if (now <= best || (Number.isFinite(now) && now < sanitaryCount(room, u, floor) && sanitaryGroup(room, now) === sanitaryGroup(room, best))) continue;
    for (const d0 of inward) {
      const i = doors.indexOf(d0);
      const other = d0.between.find((x) => x !== room.id) ?? null;
      const flip: Door['hinge'] = d0.hinge === 'a' ? 'b' : 'a';
      const alts: Door[] = [{ ...d0, hinge: flip }];
      if (other && rectsOf.has(other)) alts.push({ ...d0, swingInto: other }, { ...d0, swingInto: other, hinge: flip });
      alts.push(slidingDoor(d0, wallOf(d0.wallId)));
      const ent = doors.find((x) => x.id === u.entranceDoorId) ?? null;
      for (const alt of alts) {
        const sec = alt.swing === 'sliding' ? null : sectorOf(alt);
        let ds0 = doors;
        if (sec) {
          const hit = doors.filter((x) => x !== d0 && (() => { const q = sectorOf(x); return !!q && swingsCollide(sec, q); })());
          // Nutzer 26.11.2026: keine Schiebetür, wo eine normale Tür Platz hätte – stößt sie nur an die Wohnungstür, rückt diese
          // entlang ihrer Wand (innerhalb der Diele), bis beide frei schlagen
          if (hit.length && !(hit.length === 1 && ent && hit[0] === ent)) continue;
          if (hit.length) {
            const moved = shiftEntrance(ent!, sec, doors.filter((x) => x !== d0 && x !== ent), u, wallOf, sectorOf);
            if (!moved) continue;
            ds0 = doors.map((x) => (x === ent ? moved : x));
          }
        }
        // nach außen: nicht über Stellflächen der Möbelproben des Nachbarraums (Einbauschrank, Waschmaschine …)
        if (sec && alt.swingInto !== room.id) {
          const r = sec.r;
          const box: Rect = R(sec.hinge.x, sec.hinge.y, sec.hinge.x + (sec.n.x + sec.o.x) * r, sec.hinge.y + (sec.n.y + sec.o.y) * r);
          // die freie Bewegungsfläche der Diele (dieleFree) ist keine Stellfläche – über sie darf eine Tür schlagen (Nutzer 26.11.2026)
          if (u.probes.some((p) => p.roomId === alt.swingInto && p.pass && p.kind !== 'dieleFree' && p.placements.some((q) => overlaps(q, box)))) continue;
        }
        const ds = ds0.slice();
        ds[i] = alt;
        if (solve(ds) <= best) {
          doors = ds;
          changed = true;
          break;
        }
      }
      if (doors[i] !== d0) break;
    }
  }
  return changed ? doors as Door[] : null;
}

const NORM_DOORS = new WeakMap<Variant, Variant>();
const NORM_DONE = new WeakSet<Variant>();
/**
 * Gruppe gleicher Objekte zum Index aus sanitarySets (je Ausstattung empfohlen, dann Mindesttiefe): Bad 0 Wanne, 1 Dusche oder kleine
 * Dusche mit Waschtisch, 2 dieselben mit Handwaschbecken, 3 WC und Waschtisch, 4 nur Waschtisch; WC-Raum je Ausstattung eine Gruppe.
 */
function sanitaryGroup(room: Room, index: number): number {
  const a = Math.floor(index / 2);
  if (room.type === 'WC') return a;
  return [0, 1, 1, 2, 2, 3, 4][a] ?? 5;
}

/** Anzahl der Ausstattungen (Index für „keine“) eines Sanitärraums */
function sanitaryCount(room: Room, u: Unit, floor: FloorPlan): number {
  const rc = roomCtxs(u, floor).get(room.id);
  return rc ? sanitarySets(rc, u).length : 0;
}

/**
 * Wohnungstür entlang ihrer Wand verschieben (Raster 125 mm, höchstens 2 m, nächste Lage zuerst), solange sie in der Diele bleibt (Leibung
 * 10 cm) und ihr Aufschlag weder `avoid` noch die übrigen Türen trifft. null, wenn keine Lage passt.
 */
function shiftEntrance(
  ent: Door, avoid: SwingSector, rest: readonly Door[], u: Unit, wallOf: (id: Id) => Wall | undefined, sectorOf: (d: Door) => SwingSector | null,
): Door | null {
  const w = wallOf(ent.wallId);
  const room = u.rooms.find((r) => ent.between.includes(r.id));
  if (!w || !room) return null;
  const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  if (len <= 0) return null;
  const dx = (w.b.x - w.a.x) / len;
  const dy = (w.b.y - w.a.y) / len;
  const proj = (p: { x: number; y: number }): number => (p.x - w.a.x) * dx + (p.y - w.a.y) * dy;
  const t0 = proj(ent.center);
  // Ausdehnung der Diele entlang der Wand (nur Rechtecke, die an der Wand liegen)
  const off = (p: { x: number; y: number }): number => Math.abs((p.x - w.a.x) * -dy + (p.y - w.a.y) * dx);
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of room.axisRects) {
    const cs = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }];
    if (Math.min(...cs.map(off)) > 200) continue;
    const ts = cs.map(proj);
    lo = Math.min(lo, ...ts);
    hi = Math.max(hi, ...ts);
  }
  lo = Math.max(lo, 0);
  hi = Math.min(hi, len);
  const half = ent.roughWidth / 2 + 100;
  const others = rest.map(sectorOf).filter((x): x is SwingSector => !!x);
  for (let k = 1; k <= 16; k++) {
    for (const sgn of [1, -1]) {
      const t = t0 + sgn * k * 125;
      if (t - half < lo - 1 || t + half > hi + 1) continue;
      const cand: Door = { ...ent, center: { x: Math.round(w.a.x + dx * t), y: Math.round(w.a.y + dy * t) } };
      const sec = sectorOf(cand);
      if (sec && (swingsCollide(sec, avoid) || others.some((q) => swingsCollide(sec, q)))) continue;
      return cand;
    }
  }
  return null;
}

/** Variante mit normgerechten Türen der Sanitärräume (normDoors); Zeichnung, Bauteilmodell und Türliste lesen dieselbe Fassung */
export function withNormDoors(v: Variant): Variant {
  if (NORM_DONE.has(v)) return v;
  const hit = NORM_DOORS.get(v);
  if (hit) return hit;
  let out = v;
  const units = v.floor.units.map((u) => {
    const ds = normDoors(u, v.floor);
    return ds ? { ...u, doors: ds } : u;
  });
  if (units.some((u, i) => u !== v.floor.units[i])) out = { ...v, floor: { ...v.floor, units } };
  NORM_DOORS.set(v, out);
  NORM_DONE.add(out);
  return out;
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
  const rcs = roomCtxs(u, floor);
  const allShafts = unitShafts(u, floor);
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
    const backOf = (r: Rect): Side => (prc ? builtInBack(wallSides(prc, r), r, u.rooms) : undefined) ?? 'S';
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
