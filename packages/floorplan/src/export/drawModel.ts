/**
 * Renderer-neutral drawing model (module-contracts §4.11) – the ONLY geometry source for SVG, DXF, PNG and the
 * UI plan view. Everything is integer mm; frame 'plan' rotates LOCAL coordinates back into the input frame
 * (FloorPlan.frameRotationDeg / frameOrigin), frame 'local' keeps the generator frame.
 *
 * Primitive order = draw order: outline, rooms, freisitz, circulation/cores, shafts, furniture, walls, windows,
 * doors, axis grid, graphs, labels. Ids are sequential (`dm:<n>:<style>`) and therefore deterministic.
 */
import {
  DXF_LAYERS,
  type CoreLayout, type Deg, type Door, type DrawModel, type DrawPrimitive, type DrawStyle, type DxfLayer, type FloorPlan,
  type Id, type Mm, type Polygon, type Rect, type Room, type Unit, type Variant, type Vec2, type Wall, type WallKind, type Window,
  type Zone,
} from '@/model';
import { fmtM2 } from '@/core';
import { ringSmokeDoors, smokeDoorAt, smokeDoorsBesideCore } from '@/gen/floor/hochhausCore';
import { areaMm2, bboxOf, expandRect, intersection, mergeIntervals, normDeg, polygonBBox, rectToPolygon, toPlanPoint } from '@/geom';
import { furnishPrims, withNormDoors } from './furnish';
import { wallContours, type WallQuad } from './wallOutline';
import { liftDoorOf, liftDoorSpan } from '../gen/detail/liftDoor';

export interface DrawOptions {
  frame: 'plan' | 'local';
  includeFurniture: boolean;
  includeGraphs: boolean;
  includeAxisGrid: boolean;
  labels: boolean;
  /** Nutzer 03./04.11.2026: shafts are not drawn (position hints only); true draws them (debug, DXF on request) */
  includeShafts?: boolean;
}

/** Text height of room stamps (mm, ≈ 2,5 mm at 1:100). */
export const ROOM_TEXT_HEIGHT: Mm = 250;
/** RFC 025 § 5: text height of the unit stamp (number, rooms, size) – larger than the room stamps. */
export const UNIT_TEXT_HEIGHT: Mm = 350;

/** Unit stamp (Nutzer 06.11.2026): "WE 3\n2 Zi · 61,48 m²" – numbering as in the CSV export (WE 1 … n), WoFlV area. */
export function unitLabel(u: Unit, index: number): string {
  const zi = u.unitType.replace(/Zi$/, '').replace('.', ',');
  return `WE ${index + 1}\n${zi} Zi · ${fmtM2(u.metrics?.woflv ?? u.rooms.reduce((a, r) => a + r.areaWoFlV, 0))}`;
}

/** box of a text stamp centred at p (approx. glyph width 0,6 h, line pitch 1,3 h) */
function stampBox(p: Vec2, text: string, h: Mm): Rect {
  const lines = text.split('\n');
  const w = Math.max(...lines.map((l) => l.length)) * 0.6 * h;
  const ht = lines.length * 1.3 * h;
  return { x0: p.x - w / 2, y0: p.y - ht / 2, x1: p.x + w / 2, y1: p.y + ht / 2 };
}

const overlapArea = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Position of the unit stamp: in the largest living room, on the free spot of its main rect that overlaps the
 * furniture and the room stamp least (near the room stamp first).
 */
function unitLabelPoint(u: Unit, text: string, furniture: readonly Rect[]): Vec2 | null {
  const day = (r: Room) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE' || r.type === 'ESSEN';
  const pool = u.rooms.some(day) ? u.rooms.filter(day) : u.rooms.filter((r) => r.habitable);
  const host = [...(pool.length ? pool : u.rooms)].sort((a, b) => b.areaNet - a.areaNet || (a.id < b.id ? -1 : 1))[0];
  if (!host) return null;
  const at = labelPoint(host);
  const big = [...host.axisRects].sort((a, b) => areaMm2(b) - areaMm2(a))[0];
  // margins: the UI enlarges stamps when zoomed out (≈ 1,3 ×), so both boxes are taken generously
  const roomBox = expandRect(stampBox(at, roomLabel(host), ROOM_TEXT_HEIGHT * 1.3), 300);
  const box0 = stampBox({ x: 0, y: 0 }, text, UNIT_TEXT_HEIGHT * 1.3);
  if (!big) return rp(at.x, at.y + (box0.y1 - box0.y0));
  const inset = 200;
  let best: { p: Vec2; s: number } | null = null;
  for (let x = big.x0 + inset - box0.x0; x <= big.x1 - inset - box0.x1; x += 125) {
    for (let y = big.y0 + inset - box0.y0; y <= big.y1 - inset - box0.y1; y += 125) {
      const b = { x0: x + box0.x0, y0: y + box0.y0, x1: x + box0.x1, y1: y + box0.y1 };
      const hit = furniture.reduce((a, f) => a + overlapArea(b, f), 0) + 20 * overlapArea(b, roomBox);
      const s = hit + Math.hypot(x - at.x, y - at.y) * 50;
      if (!best || s < best.s) best = { p: { x, y }, s };
    }
  }
  return best ? rp(best.p.x, best.p.y) : rp(at.x, at.y + (box0.y1 - box0.y0));
}

/** Radius of graph nodes in the overlay (mm). */
const GRAPH_NODE_R: Mm = 150;
/** Overhang of axis grid lines beyond the outline (mm). */
const AXIS_OVERHANG: Mm = 600;

/** Room stamp: "Schlafen\n14,25 m²" (label and net floor area, de-DE). An ABSTELL with variant 'HWR' reads "HWR" (RFC 011). */
export function roomLabel(r: Room): string {
  const name = r.variant === 'HWR' && !r.label_de.startsWith('HWR') ? 'HWR' : r.label_de;
  return `${name}\n${fmtM2(r.areaNet)}`;
}

/**
 * RFC 025 § 2: contour line weight per wall kind (mm on paper), after the office Zeichenordnung (Linienstärken.dwg):
 * 02 Grundriss-Wand-Neubau-Aussen 0,25 (outer, gallery, and – ANNAHME – the massive party and core walls),
 * Wand-Neubau-Innen 0,09 (partitions), Fassade 0,13 (here: loggia parapet).
 */
export const WALL_WEIGHT: Record<WallKind, number> = { outer: 0.25, gallery: 0.25, parapet: 0.13, party: 0.25, core: 0.25, inner: 0.09, shaft: 0.09 };

const WALL_STYLE: Record<WallKind, { style: DrawStyle; layer: DxfLayer }> = {
  outer: { style: 'wallOuter', layer: DXF_LAYERS.wallOuter },
  gallery: { style: 'wallOuter', layer: DXF_LAYERS.wallOuter },
  parapet: { style: 'wallOuter', layer: DXF_LAYERS.wallParapet },
  party: { style: 'wallParty', layer: DXF_LAYERS.wallParty },
  core: { style: 'wallCore', layer: DXF_LAYERS.wallCore },
  inner: { style: 'wallInner', layer: DXF_LAYERS.wallInner },
  shaft: { style: 'wallInner', layer: DXF_LAYERS.wallInner },
};

function quadOf(w: Wall, kind: WallKind, lo: number, hi: number, e: number, unitId?: Id): WallQuad {
  const f = wallFrame(w);
  const ws = WALL_STYLE[kind];
  const q: WallQuad = { pts: [at(f, lo, -e), at(f, hi, -e), at(f, hi, e), at(f, lo, e)], weight: WALL_WEIGHT[kind], style: ws.style, layer: ws.layer, elementId: w.id };
  if (unitId) q.unitId = unitId;
  return q;
}

interface Ctx {
  out: DrawPrimitive[];
  tf: (p: Vec2) => Vec2;
  rot: Deg;
}

type PrimInit = Omit<DrawPrimitive, 'id' | 'pts'> & { pts: Vec2[] };

function push(c: Ctx, p: PrimInit): void {
  // copy only defined optional fields (plain data contract: no undefined-only keys)
  const prim: DrawPrimitive = { id: `dm:${c.out.length}:${p.style}`, layer: p.layer, style: p.style, kind: p.kind, pts: p.pts.map(c.tf) };
  if (p.closed !== undefined) prim.closed = p.closed;
  if (p.text !== undefined) prim.text = p.text;
  if (p.textHeight !== undefined) prim.textHeight = p.textHeight;
  if (p.elementId !== undefined) prim.elementId = p.elementId;
  if (p.zone !== undefined) prim.zone = p.zone;
  if (p.unitId !== undefined) prim.unitId = p.unitId;
  if (p.roomType !== undefined) prim.roomType = p.roomType;
  if (p.arc) {
    prim.arc = {
      center: c.tf(p.arc.center),
      r: p.arc.r,
      startDeg: p.kind === 'circle' ? 0 : normDeg(round6(p.arc.startDeg + c.rot)),
      endDeg: p.kind === 'circle' ? 360 : normDeg(round6(p.arc.endDeg + c.rot)),
    };
  }
  c.out.push(prim);
}

const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const rp = (x: number, y: number): Vec2 => ({ x: Math.round(x), y: Math.round(y) });

function polygonPrims(c: Ctx, poly: Polygon, base: Omit<PrimInit, 'kind' | 'pts' | 'closed'>): void {
  push(c, { ...base, kind: 'polygon', pts: poly.outer, closed: true });
  for (const h of poly.holes ?? []) push(c, { ...base, kind: 'polygon', pts: h, closed: true });
}

function rectPrim(c: Ctx, r: Rect, base: Omit<PrimInit, 'kind' | 'pts' | 'closed'>): void {
  push(c, { ...base, kind: 'polygon', pts: rectToPolygon(r).outer, closed: true });
}

/**
 * Nutzer 03./04.11.2026: shafts are position hints only. Without `includeShafts` the hole a shaft leaves in the room
 * fill is patched in the colour of the room that encloses it (per unit the room with the longest shared edge; the patch
 * is widened by half the shaft wall so the net-polygon gap closes) and the shaft walls are not drawn (step 7).
 */
function shaftPatches(c: Ctx, floor: FloorPlan, shaftRects: readonly Rect[]): void {
  // Nutzer 06.11.2026 („manchmal ragt die Fläche einer Wohnung in eine andere“): only a room whose axis rect really
  // contains part of the shaft is patched, and the patch is clipped to that axis rect – a room that merely touches the
  // shaft (e.g. the neighbour's Wohnküche behind a bathroom shaft) no longer paints into the other unit
  for (const shRect of shaftRects) {
    for (const u of floor.units) {
      const half = Math.round((u.walls.find((w) => w.kind === 'shaft')?.thickness ?? 100) / 2);
      let host: { r: Room; a: Rect } | undefined;
      let best = 0;
      for (const r of u.rooms) {
        if (r.type === 'SCHACHT') continue;
        for (const a of r.axisRects) {
          const inner = intersection(shRect, a);
          const ar = inner ? areaMm2(inner) : 0;
          if (ar > best) { best = ar; host = { r, a }; }
        }
      }
      if (!host || best < 100 * 100) continue;
      const part = intersection(expandRect(shRect, half), host.a);
      if (!part || part.x1 - part.x0 < half || part.y1 - part.y0 < half) continue;
      rectPrim(c, part, { layer: DXF_LAYERS.room, style: 'room', elementId: host.r.id, zone: host.r.zone, unitId: u.id, roomType: host.r.type });
    }
  }
}

function crossLines(c: Ctx, r: Rect, base: Omit<PrimInit, 'kind' | 'pts' | 'closed'>): void {
  push(c, { ...base, kind: 'line', pts: [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 }] });
  push(c, { ...base, kind: 'line', pts: [{ x: r.x0, y: r.y1 }, { x: r.x1, y: r.y0 }] });
}

// ---------------------------------------------------------------------------------------------------------------------
// wall geometry helpers
// ---------------------------------------------------------------------------------------------------------------------

interface WallFrame { a: Vec2; dir: { x: number; y: number }; n: { x: number; y: number }; len: number }

function wallFrame(w: Wall): WallFrame {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const len = Math.hypot(dx, dy);
  const dir = len > 0 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
  return { a: w.a, dir, n: { x: -dir.y, y: dir.x }, len };
}

const along = (f: WallFrame, p: Vec2): number => (p.x - f.a.x) * f.dir.x + (p.y - f.a.y) * f.dir.y;
const at = (f: WallFrame, t: number, off: number): Vec2 => rp(f.a.x + f.dir.x * t + f.n.x * off, f.a.y + f.dir.y * t + f.n.y * off);

/** Tolerance for a shaft wall that continues another wall: offset from its line and gap between the pieces (mm). */
const CONTINUE_TOL_MM = 60;

/** The non-shaft wall whose line a shaft wall continues (collinear, pieces touching), thickest first. */
function continuedWall(w: Wall, others: readonly Wall[]): Wall | undefined {
  const f = wallFrame(w);
  let best: Wall | undefined;
  for (const o of others) {
    const g = wallFrame(o);
    if (Math.abs(f.dir.x * g.dir.x + f.dir.y * g.dir.y) < 0.999) continue;
    const off = (p: Vec2) => Math.abs((p.x - f.a.x) * f.n.x + (p.y - f.a.y) * f.n.y);
    if (off(o.a) > CONTINUE_TOL_MM || off(o.b) > CONTINUE_TOL_MM) continue;
    const ta = along(f, o.a);
    const tb = along(f, o.b);
    const lo = Math.min(ta, tb);
    const hi = Math.max(ta, tb);
    if (hi < -CONTINUE_TOL_MM || lo > f.len + CONTINUE_TOL_MM) continue;
    if (!best || o.thickness > best.thickness) best = o;
  }
  return best;
}

/**
 * Shafts hidden: a pair or core shaft on a party (outer, core) wall interrupts that wall – the floor carries two pieces with
 * the shaft between them and no wall on the line; a unit shaft beside the core does the same to the core wall. The
 * gap is bridged with a piece of the interrupted wall over the shaft rect (through it or along its edge), so the wall
 * reads as continuous.
 */
function bridgeShaftGaps(walls: readonly Wall[], shaftRects: readonly Rect[]): WallQuad[] {
  const out: WallQuad[] = [];
  for (const r of shaftRects) {
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    for (const w of walls) {
      const f = wallFrame(w);
      // the wall line passes through the shaft rect or runs along one of its edges
      const across = Math.abs((r.x1 - r.x0) * f.n.x) + Math.abs((r.y1 - r.y0) * f.n.y);
      if (Math.abs((cx - f.a.x) * f.n.x + (cy - f.a.y) * f.n.y) > across / 2 + CONTINUE_TOL_MM) continue;
      // one wall end lies on the shaft rect
      const onRect = (p: Vec2) => p.x >= r.x0 - CONTINUE_TOL_MM && p.x <= r.x1 + CONTINUE_TOL_MM && p.y >= r.y0 - CONTINUE_TOL_MM && p.y <= r.y1 + CONTINUE_TOL_MM;
      if (!onRect(w.a) && !onRect(w.b)) continue;
      const ts = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }].map((q) => along(f, q));
      out.push(quadOf(w, w.kind, Math.min(...ts), Math.max(...ts), w.thickness / 2));
    }
  }
  return out;
}

/** Gaps (along-wall intervals) cut by doors, windows and openings into each wall. */
function wallGaps(floor: FloorPlan, walls: Map<Id, Wall>): Map<Id, { lo: number; hi: number }[]> {
  const gaps = new Map<Id, { lo: number; hi: number }[]>();
  const add = (wallId: Id | null, lo: number, hi: number) => {
    if (!wallId) return;
    const w = walls.get(wallId);
    if (!w) return;
    const arr = gaps.get(wallId) ?? [];
    arr.push({ lo: Math.min(lo, hi), hi: Math.max(lo, hi) });
    gaps.set(wallId, arr);
  };
  const centred = (wallId: Id, c: Vec2, width: Mm) => {
    const w = walls.get(wallId);
    if (!w) return;
    const t = along(wallFrame(w), c);
    add(wallId, t - width / 2, t + width / 2);
  };
  for (const d of floor.circulationDoors ?? []) centred(d.wallId, d.center, d.roughWidth);
  for (const u of floor.units) {
    for (const d of u.doors) centred(d.wallId, d.center, d.roughWidth);
    for (const win of u.windows) centred(win.wallId, win.center, win.roughWidth);
    for (const o of u.openings) {
      if (!o.wallId) continue;
      const w = walls.get(o.wallId);
      if (!w) continue;
      const f = wallFrame(w);
      add(o.wallId, along(f, o.seg.a), along(f, o.seg.b));
    }
  }
  for (const core of floor.cores) if (core.window) centred(core.window.wallId, core.window.center, core.window.roughWidth);
  return gaps;
}

function wallPieces(w: Wall, gaps: { lo: number; hi: number }[]): [number, number][] {
  const f = wallFrame(w);
  const ext = w.thickness / 2;
  const lo = -ext;
  const hi = f.len + ext;
  const merged = mergeIntervals(gaps.map((g) => ({ lo: g.lo, hi: g.hi })));
  const pieces: [number, number][] = [];
  let cur = lo;
  for (const g of merged) {
    if (g.hi <= cur) continue;
    if (g.lo >= hi) break;
    if (g.lo > cur) pieces.push([cur, g.lo]);
    cur = Math.max(cur, g.hi);
  }
  if (cur < hi) pieces.push([cur, hi]);
  return pieces.filter(([a, b]) => b - a > 0.5);
}

// ---------------------------------------------------------------------------------------------------------------------
// element lookup (rooms, landings, freisitz) for door swing sides
// ---------------------------------------------------------------------------------------------------------------------

function regionRects(floor: FloorPlan): Map<Id, Rect[]> {
  const m = new Map<Id, Rect[]>();
  for (const u of floor.units) {
    for (const r of u.rooms) m.set(r.id, r.axisRects);
    for (const f of u.freisitz) m.set(f.id, [f.rect]);
  }
  for (const cs of floor.circulation) m.set(cs.id, [cs.rect]);
  for (const c of floor.cores) {
    m.set(c.id, [c.placement.rect]);
    // Dok. 78 G3: Vorräume des Hochhauskerns (Aufschlagseite der Flurtüren)
    c.hochhaus?.lobbies.forEach((l, i) => m.set(`${c.id}:vorraum${i}`, [l]));
    if (c.hochhaus) m.set(`${c.id}:treppe`, [c.stairRect]);
  }
  return m;
}

const inRects = (p: Vec2, rs: readonly Rect[]): boolean => rs.some((r) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1);

/** +1 if the region lies on the +normal side of the wall at point c, −1 otherwise. */
function sideOf(f: WallFrame, thickness: Mm, c: Vec2, rs: readonly Rect[] | undefined): 1 | -1 {
  if (!rs || rs.length === 0) return 1;
  const probe = thickness / 2 + 100;
  if (inRects(at(f, along(f, c), probe), rs)) return 1;
  if (inRects(at(f, along(f, c), -probe), rs)) return -1;
  // fallback: centroid of the largest rect
  const big = [...rs].sort((a, b) => areaMm2(b) - areaMm2(a))[0] as Rect;
  const cx = (big.x0 + big.x1) / 2 - c.x;
  const cy = (big.y0 + big.y1) / 2 - c.y;
  return cx * f.n.x + cy * f.n.y >= 0 ? 1 : -1;
}

const angleDeg = (v: { x: number; y: number }): Deg => normDeg(round6((Math.atan2(v.y, v.x) * 180) / Math.PI));

function doorPrims(c: Ctx, d: Door, w: Wall | undefined, regions: Map<Id, Rect[]>, unitId?: Id): void {
  const base = { layer: DXF_LAYERS.door, elementId: d.id, unitId } as const;
  if (!w) {
    // door without known wall: mark the position only
    push(c, { ...base, style: 'door', kind: 'circle', pts: [d.center], arc: { center: d.center, r: d.clearWidth / 2, startDeg: 0, endDeg: 360 } });
    return;
  }
  const f = wallFrame(w);
  const t = along(f, d.center);
  const s = d.hinge === 'a' ? -1 : 1; // hinge towards wall end a (−dir) or b (+dir)
  const half = d.clearWidth / 2;
  const side = sideOf(f, w.thickness, d.center, regions.get(d.swingInto));
  const face = (side * w.thickness) / 2;
  // threshold / jamb line on the swing-side face
  if (d.swing === 'sliding') {
    // Schiebetür (Nutzer 26.11.2026: „keine Tür und ein komischer Strich“): Blatt geschlossen vor der Öffnung, an beiden Seiten 5 cm
    // über die Leibung, als Doppellinie (Blattdicke 4 cm); Pfeil in Laufrichtung zur Seite des Anschlags
    const off = face + side * 50;
    const lo = t - half - 50;
    const hi = t + half + 50;
    push(c, { ...base, style: 'door', kind: 'line', pts: [at(f, lo, off), at(f, hi, off)] });
    push(c, { ...base, style: 'door', kind: 'line', pts: [at(f, lo, off + side * 40), at(f, hi, off + side * 40)] });
    push(c, { ...base, style: 'door', kind: 'line', pts: [at(f, lo, off), at(f, lo, off + side * 40)] });
    push(c, { ...base, style: 'door', kind: 'line', pts: [at(f, hi, off), at(f, hi, off + side * 40)] });
    const ay = off + side * 220;
    const a0 = t - s * 200;
    const a1 = t + s * 200;
    push(c, { ...base, style: 'doorSwing', kind: 'line', pts: [at(f, a0, ay), at(f, a1, ay)] });
    push(c, { ...base, style: 'doorSwing', kind: 'line', pts: [at(f, a1, ay), at(f, a1 - s * 90, ay + 70)] });
    push(c, { ...base, style: 'doorSwing', kind: 'line', pts: [at(f, a1, ay), at(f, a1 - s * 90, ay - 70)] });
    return;
  }
  const hinge = at(f, t + s * half, face);
  const leafEnd = at(f, t + s * half, face + side * d.clearWidth);
  push(c, { ...base, style: 'door', kind: 'line', pts: [hinge, leafEnd] });
  const a1 = angleDeg({ x: f.n.x * side, y: f.n.y * side });
  const a2 = angleDeg({ x: -f.dir.x * s, y: -f.dir.y * s });
  const ccw = normDeg(round6(a2 - a1)) <= 180;
  push(c, {
    ...base, style: 'doorSwing', kind: 'arc', pts: [hinge],
    arc: { center: hinge, r: d.clearWidth, startDeg: ccw ? a1 : a2, endDeg: ccw ? a2 : a1 },
  });
}

/**
 * RFC 025 § 3 (Layer 02 Grundriss-Fenster, 0,09): sill lines on both wall faces, frame (80 mm, white) in the wall
 * axis with the glass line in its middle.
 */
function windowPrims(c: Ctx, win: Window, w: Wall | undefined, unitId: Id | undefined): void {
  const base = { layer: DXF_LAYERS.window, elementId: win.id, ...(unitId ? { unitId } : {}) } as const;
  if (!w) {
    push(c, { ...base, style: 'window', kind: 'circle', pts: [win.center], arc: { center: win.center, r: win.roughWidth / 2, startDeg: 0, endDeg: 360 } });
    return;
  }
  const f = wallFrame(w);
  const t = along(f, win.center);
  const h = win.roughWidth / 2;
  const e = w.thickness / 2;
  const fr = Math.min(40, e);
  push(c, { ...base, style: 'window', kind: 'polygon', closed: true, pts: [at(f, t - h, -fr), at(f, t + h, -fr), at(f, t + h, fr), at(f, t - h, fr)] });
  push(c, { ...base, style: 'window', kind: 'line', pts: [at(f, t - h, 0), at(f, t + h, 0)] });
  push(c, { ...base, style: 'window', kind: 'line', pts: [at(f, t - h, -e), at(f, t + h, -e)] });
  push(c, { ...base, style: 'window', kind: 'line', pts: [at(f, t - h, e), at(f, t + h, e)] });
}

/**
 * RFC 022 (Nutzer 04.11.2026: „Treppenhaus korrekt darstellen“): zweiläufige Treppe – zwei Läufe (flightWidth) beiderseits
 * des Auges, Stufenlinien je Auftritt, Zwischenpodest (Tiefe = Laufbreite) am Ende gegenüber dem Geschosspodest.
 */
function stairSteps(c: Ctx, core: CoreLayout, base: { layer: DxfLayer; style: 'core'; elementId: Id; zone: Zone }): void {
  const s = core.stairRect;
  const fw = core.flightWidth;
  const alongY = s.y1 - s.y0 >= s.x1 - s.x0;
  const len = alongY ? s.y1 - s.y0 : s.x1 - s.x0;
  const wid = alongY ? s.x1 - s.x0 : s.y1 - s.y0;
  if (!(fw > 0) || len <= fw) return;
  // RFC 024 § 6 Nr. 1: einläufige Außentreppe – tread lines over the whole flight
  if (core.placement.baustein.kind === 'stairOutside1') {
    const n1 = Math.max(1, (core.placement.baustein.risers ?? 17) - 1);
    const a0 = alongY ? s.y0 : s.x0;
    const q0s = alongY ? s.x0 : s.y0;
    for (let k = 1; k < n1; k++) {
      const t = Math.round(a0 + (len * k) / n1);
      push(c, { ...base, kind: 'line', pts: alongY ? [{ x: q0s, y: t }, { x: q0s + wid, y: t }] : [{ x: t, y: q0s }, { x: t, y: q0s + wid }] });
    }
    return;
  }
  if (wid < 2 * fw) return;
  const L = core.landing;
  // Aufzug im Treppenauge (stair2+liftInEye): der Kern ist breiter als tief, die Läufe laufen trotzdem quer zum Podest
  // beiderseits des Schachts – vorher lagen sie nach dem Seitenverhältnis längs und der Schacht quer über einem Lauf
  const eyeLift = core.placement.baustein.kind === 'stair2+liftInEye' && core.liftRect ? core.liftRect : null;
  if (eyeLift) return eyeLiftSteps(c, core, eyeLift, base);
  // Geschosspodest at the low end of the long axis if the landing lies there
  const landLow = core.hochhaus ? core.hochhaus.stairEntryLow : alongY ? (L.y1 <= s.y0 + 1 || (L.y0 + L.y1) / 2 < (s.y0 + s.y1) / 2) : (L.x1 <= s.x0 + 1 || (L.x0 + L.x1) / 2 < (s.x0 + s.x1) / 2);
  const p0 = alongY ? s.y0 : s.x0;
  const p1 = alongY ? s.y1 : s.x1;
  // Zwischenpodest line
  const podest = landLow ? p1 - fw : p0 + fw;
  const runLo = landLow ? p0 : podest;
  const runHi = landLow ? podest : p1;
  const n = Math.max(1, Math.ceil((core.placement.baustein.risers ?? 16) / 2) - 1);
  const q0 = alongY ? s.x0 : s.y0;
  const q1 = alongY ? s.x1 : s.y1;
  const seg = (t: number, a: number, b: number) => (alongY ? [{ x: Math.round(a), y: Math.round(t) }, { x: Math.round(b), y: Math.round(t) }] : [{ x: Math.round(t), y: Math.round(a) }, { x: Math.round(t), y: Math.round(b) }]);
  push(c, { ...base, kind: 'line', pts: seg(podest, q0, q1) });
  // Treppenauge nur zwischen den Läufen – das Zwischenpodest läuft ohne Mittelteilung durch (Nutzer 11.11.2026)
  const mid = Math.round((q0 + q1) / 2);
  push(c, { ...base, kind: 'line', pts: alongY ? [{ x: mid, y: Math.round(runLo) }, { x: mid, y: Math.round(runHi) }] : [{ x: Math.round(runLo), y: mid }, { x: Math.round(runHi), y: mid }] });
  for (let k = 1; k < n; k++) {
    const t = runLo + ((runHi - runLo) * k) / n;
    push(c, { ...base, kind: 'line', pts: seg(t, q0, q0 + fw) });
    push(c, { ...base, kind: 'line', pts: seg(t, q1 - fw, q1) });
  }
}

/**
 * Zweiläufige Treppe mit dem Aufzug im Auge: Läufe quer zum Geschosspodest links und rechts des Schachts, Zwischenpodest an
 * der Rückwand hinter dem Schacht. Die Stufen beginnen am Zwischenpodest im echten Auftritt; wo der Schacht tiefer ist als ein
 * Lauf, bleibt vor dem Geschosspodest ein Stück Podest neben dem Schacht. Kein Augenstrich – dort steht der Aufzug.
 */
function eyeLiftSteps(c: Ctx, core: CoreLayout, li: Rect, base: { layer: DxfLayer; style: 'core'; elementId: Id; zone: Zone }): void {
  const s = core.stairRect;
  const L = core.landing;
  const fw = core.flightWidth;
  const alongY = L.y0 >= s.y1 - 1 || L.y1 <= s.y0 + 1;
  const p0 = alongY ? s.y0 : s.x0;
  const p1 = alongY ? s.y1 : s.x1;
  const q0 = alongY ? s.x0 : s.y0;
  const q1 = alongY ? s.x1 : s.y1;
  const landLow = alongY ? (L.y0 + L.y1) / 2 < (s.y0 + s.y1) / 2 : (L.x0 + L.x1) / 2 < (s.x0 + s.x1) / 2;
  const seg = (t: number, a: number, b: number) => (alongY ? [{ x: Math.round(a), y: Math.round(t) }, { x: Math.round(b), y: Math.round(t) }] : [{ x: Math.round(t), y: Math.round(a) }, { x: Math.round(t), y: Math.round(b) }]);
  // Zwischenpodest: von der Rückwand bis an die Rückseite des Schachts
  const podest = landLow ? (alongY ? li.y1 : li.x1) : alongY ? li.y0 : li.x0;
  const free = landLow ? podest - p0 : p1 - podest;
  if (free <= 0 || q1 - q0 < 2 * fw) return;
  push(c, { ...base, kind: 'line', pts: seg(podest, q0, q1) });
  const n = Math.max(1, Math.ceil((core.placement.baustein.risers ?? 16) / 2) - 1);
  const tread = Math.min(core.placement.baustein.tread ?? free / n, free / n);
  const dir = landLow ? -1 : 1;
  for (let k = 1; k <= n; k++) {
    const t = podest + dir * k * tread;
    push(c, { ...base, kind: 'line', pts: seg(t, q0, q0 + fw) });
    push(c, { ...base, kind: 'line', pts: seg(t, q1 - fw, q1) });
  }
}

/**
 * Dok. 78 G3: Hochhauskern – Treppenraum, Vorräume, Feuerwehraufzug, zweiter Aufzug, Technik und Schächte als eigene Räume
 * (dazwischen die Kernwände), innere Türen: Treppenraumtür schlägt in den Treppenraum (Fluchtrichtung), Fahrschachttüren als
 * Schiebetüren. Das Podest ist hier der Flur (gezeichnet vom Flur), deshalb kein eigenes Podestrechteck.
 */
/**
 * Treppenraum des Hochhauskerns (Prüfbericht Dok. 80): das Geschosspodest (1,50 m) liegt IM Treppenraum an der Türseite, dahinter
 * die beiden Läufe, am anderen Ende das Zwischenpodest. Stufenlinien je Auftritt, Treppenauge zwischen den Läufen.
 */
/**
 * Dok. 81 §22: Scherentreppenhaus (K3-S) – Geschosspodeste an beiden Schachtenden, dazwischen zwei einläufige Läufe nebeneinander,
 * getrennt durch die feuerbeständige Wand; jeder Lauf gehört abwechselnd zum einen und zum anderen Treppenraum.
 */
function scissorSteps(c: Ctx, core: CoreLayout, base: { layer: DxfLayer; style: 'core'; elementId: Id; zone: Zone }): void {
  const s = core.stairRect;
  const fw = core.flightWidth;
  const alongY = s.y1 - s.y0 > s.x1 - s.x0;
  const p0 = alongY ? s.y0 : s.x0;
  const p1 = alongY ? s.y1 : s.x1;
  const q0 = alongY ? s.x0 : s.y0;
  const q1 = alongY ? s.x1 : s.y1;
  const LAND = 1500;
  if (p1 - p0 < 2 * LAND + 1000) return;
  const a = p0 + LAND;
  const b = p1 - LAND;
  const seg = (t: number, u0: number, u1: number) => (alongY ? [{ x: Math.round(u0), y: Math.round(t) }, { x: Math.round(u1), y: Math.round(t) }] : [{ x: Math.round(t), y: Math.round(u0) }, { x: Math.round(t), y: Math.round(u1) }]);
  const run = (u: number, t0: number, t1: number) => (alongY ? [{ x: Math.round(u), y: Math.round(t0) }, { x: Math.round(u), y: Math.round(t1) }] : [{ x: Math.round(t0), y: Math.round(u) }, { x: Math.round(t1), y: Math.round(u) }]);
  // Podestkanten über die ganze Schachtbreite
  push(c, { ...base, kind: 'line', pts: seg(a, q0, q1) });
  push(c, { ...base, kind: 'line', pts: seg(b, q0, q1) });
  // Trennwand zwischen den Läufen (beide Wandseiten)
  const w0 = q0 + fw;
  const w1 = q1 - fw;
  push(c, { ...base, kind: 'line', pts: run(w0, a, b) });
  push(c, { ...base, kind: 'line', pts: run(w1, a, b) });
  // Stufen beider Läufe
  const n = Math.max(1, (core.placement.baustein.risers ?? 18) - 1);
  for (let k = 1; k < n; k++) {
    const t = a + ((b - a) * k) / n;
    push(c, { ...base, kind: 'line', pts: seg(t, q0, w0) });
    push(c, { ...base, kind: 'line', pts: seg(t, w1, q1) });
  }
}

function hhStairSteps(c: Ctx, core: CoreLayout, entryLow: boolean, base: { layer: DxfLayer; style: 'core'; elementId: Id; zone: Zone }): void {
  const s = core.stairRect;
  const fw = core.flightWidth;
  const alongY = s.y1 - s.y0 >= s.x1 - s.x0;
  const p0 = alongY ? s.y0 : s.x0;
  const p1 = alongY ? s.y1 : s.x1;
  const q0 = alongY ? s.x0 : s.y0;
  const q1 = alongY ? s.x1 : s.y1;
  const LAND = 1500;
  if (p1 - p0 < LAND + fw + 500) return;
  const land = entryLow ? p0 + LAND : p1 - LAND;
  const zw = entryLow ? p1 - fw : p0 + fw;
  const seg = (t: number, a: number, b: number) => (alongY ? [{ x: Math.round(a), y: Math.round(t) }, { x: Math.round(b), y: Math.round(t) }] : [{ x: Math.round(t), y: Math.round(a) }, { x: Math.round(t), y: Math.round(b) }]);
  push(c, { ...base, kind: 'line', pts: seg(land, q0, q1) });
  push(c, { ...base, kind: 'line', pts: seg(zw, q0, q1) });
  const lo = Math.min(land, zw);
  const hi = Math.max(land, zw);
  const mid = Math.round((q0 + q1) / 2);
  push(c, { ...base, kind: 'line', pts: alongY ? [{ x: mid, y: Math.round(lo) }, { x: mid, y: Math.round(hi) }] : [{ x: Math.round(lo), y: mid }, { x: Math.round(hi), y: mid }] });
  const n = Math.max(1, Math.ceil((core.placement.baustein.risers ?? 18) / 2) - 1);
  for (let k = 1; k < n; k++) {
    const t = lo + ((hi - lo) * k) / n;
    push(c, { ...base, kind: 'line', pts: seg(t, q0, q0 + fw) });
    push(c, { ...base, kind: 'line', pts: seg(t, q1 - fw, q1) });
  }
}

/** Länge des notwendigen Flurs, ab der eine Rauchschutztür ihn in Rauchabschnitte teilt (SächsBO § 36 Abs. 3, Soll 30 m) */
const RAUCHABSCHNITT_MM = 30000;

/**
 * Dok. 78 G3 (Prüfbericht Dok. 80): Flurring des Punkthaus-Hochhauses über 30 m – zweiflügelige Rauchschutztür (rauchdicht,
 * selbstschließend) in der Mitte des Flurstreifens gegenüber dem Kern; beide Rauchabschnitte führen zu den Vorräumen.
 */
function rauchschutzPrims(c: Ctx, floor: FloorPlan): void {
  // Weg C (Dok. 81 Phase G): Mittelgang zwischen zwei Treppenräumen über 30 m – Rauchschutztür in der Mitte zwischen den Kernen
  for (const sp of floor.circulation.filter((x) => x.kind === 'CORRIDOR')) {
    const len = Math.max(sp.rect.x1 - sp.rect.x0, sp.rect.y1 - sp.rect.y0);
    const m = len > RAUCHABSCHNITT_MM ? smokeDoorAt(sp, floor.cores) : null;
    const r = sp.rect;
    const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
    const a = horiz ? r.y0 : r.x0;
    const b = horiz ? r.y1 : r.x1;
    // Mittelflur mit einem Treppenkern über 30 m: je eine Rauchschutztür beiderseits des Kerns (law.ts notwFlur)
    if (m === null) {
      if (len > RAUCHABSCHNITT_MM) smokeDoorsBesideCore(sp, floor.cores).forEach((q, i) => smokeDoorPrims(c, `${sp.id}:rs${i}`, horiz, q, a, b));
      continue;
    }
    smokeDoorPrims(c, `${sp.id}:rs`, horiz, m, a, b);
  }
  // Dok. 81 §21: Flurring mit zwei Treppenräumen (Punkthaus Weg C) – zwei Rauchschutztüren, je Rauchabschnitt ein Treppenraum
  ringSmokeDoors(floor.circulation, floor.cores).forEach((d, i) => smokeDoorPrims(c, `ring:rs:${i}`, d.horiz, d.m, d.horiz ? d.rect.y0 : d.rect.x0, d.horiz ? d.rect.y1 : d.rect.x1));
  for (const core of floor.cores) {
    if (!core.hochhaus) continue;
    const strips = floor.circulation.filter((x) => x.kind === 'CORRIDOR').map((x) => x.rect);
    const land = floor.circulation.find((x) => x.kind === 'LANDING' && x.coreId === core.id)?.rect;
    if (!land || strips.length < 3) continue;
    const len = [...strips, land].reduce((a, r) => a + Math.max(r.x1 - r.x0, r.y1 - r.y0), 0);
    if (len <= RAUCHABSCHNITT_MM) continue;
    const lc = { x: (land.x0 + land.x1) / 2, y: (land.y0 + land.y1) / 2 };
    const far = [...strips].sort((a, b) => Math.hypot((b.x0 + b.x1) / 2 - lc.x, (b.y0 + b.y1) / 2 - lc.y) - Math.hypot((a.x0 + a.x1) / 2 - lc.x, (a.y0 + a.y1) / 2 - lc.y))[0]!;
    const horiz = far.x1 - far.x0 >= far.y1 - far.y0;
    const m = horiz ? Math.round((far.x0 + far.x1) / 2) : Math.round((far.y0 + far.y1) / 2);
    const a = horiz ? far.y0 : far.x0;
    const b = horiz ? far.y1 : far.x1;
    smokeDoorPrims(c, `${core.id}:rs`, horiz, m, a, b);
  }
}

/** zweiflügelige Rauchschutztür quer im Flur an der Stelle `m` (Flurwände bei a und b) */
function smokeDoorPrims(c: Ctx, id: string, horiz: boolean, m: number, a: number, b: number): void {
  const half = (b - a) / 2;
  const base = { layer: DXF_LAYERS.door, elementId: id } as const;
  const P = (t: number, q: number): Vec2 => (horiz ? { x: Math.round(t), y: Math.round(q) } : { x: Math.round(q), y: Math.round(t) });
  // Blätter von beiden Wandseiten bis zur Mitte, je ein Viertelkreis
  push(c, { ...base, style: 'door', kind: 'line', pts: [P(m, a), P(m + half, a)] });
  push(c, { ...base, style: 'door', kind: 'line', pts: [P(m, b), P(m + half, b)] });
  push(c, { ...base, style: 'doorSwing', kind: 'arc', pts: [P(m, a)], arc: { center: P(m, a), r: half, startDeg: horiz ? 0 : 0, endDeg: horiz ? 90 : 90 } });
  push(c, { ...base, style: 'doorSwing', kind: 'arc', pts: [P(m, b)], arc: { center: P(m, b), r: half, startDeg: horiz ? 270 : 180, endDeg: horiz ? 360 : 270 } });
  push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [P(m - 450, (a + b) / 2)], text: 'RS', textHeight: 180, elementId: id });
}

function corePrimsHH(c: Ctx, core: CoreLayout, hh: NonNullable<CoreLayout['hochhaus']>, pair = false): void {
  const base = { layer: DXF_LAYERS.core, style: 'core' as const, elementId: core.id, zone: 'core' as Zone };
  const label = (r: Rect, text: string) => push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [{ x: Math.round((r.x0 + r.x1) / 2), y: Math.round((r.y0 + r.y1) / 2) }], text: `${text}\n${fmtM2(areaMm2(r) / 1e6)}`, textHeight: ROOM_TEXT_HEIGHT, elementId: core.id });
  // Rettungsweg (Sicherheitstreppenraum, Vorräume) farblich abgesetzt (Dok. 81 Phase B)
  const esc = { ...base, style: 'escape' as const };
  rectPrim(c, core.stairRect, esc);
  if (core.placement.baustein.hochhaus?.variant === 'K3-S') scissorSteps(c, core, base);
  else hhStairSteps(c, core, hh.stairEntryLow, base);
  // Weg A (K1-G): der offene Gang ist die Galerie (eigene Zeichnung); der Vorraum des zweiten Aufzugs ist kein Rettungsweg
  const lobMeta = core.placement.baustein.hochhaus?.lobbies ?? [];
  const gang = lobMeta.some((l) => l.open);
  hh.lobbies.forEach((l, i) => {
    if (lobMeta[i]?.open) return;
    // K1-M: der Durchgang zum offenen Gang ist Rettungsweg (notwendiger Flur)
    rectPrim(c, l, gang && !lobMeta[i]?.stair && !lobMeta[i]?.passage ? base : esc);
  });
  if (core.liftRect) {
    rectPrim(c, core.liftRect, base);
    crossLines(c, core.liftRect, base);
  }
  if (hh.lift2) {
    rectPrim(c, hh.lift2, base);
    crossLines(c, hh.lift2, base);
  }
  for (const t of hh.technik) rectPrim(c, t, base);
  const sb = { layer: DXF_LAYERS.shaft, style: 'shaft' as const, elementId: core.id };
  for (const sh of core.shafts) rectPrim(c, sh, sb);
  // Türöffnungen in den Kernwänden (weiß überdeckt), dann Türblatt bzw. Schiebetür
  const WALL = 250;
  for (const [k, d] of hh.doors.entries()) {
    if (d.kind === 'flur') continue;
    // Türen am offenen Gang (K1-G) zeichnet die Wand Kern | Galerie (detailFloor)
    if (lobMeta[core.placement.baustein.hochhaus?.doors[k]?.lobby ?? -1]?.open) continue;
    // K3-S: Treppenraumtüren in der Kernaußenwand zeichnet die Wand Kern | Flur (detailFloor)
    if (d.kind === 'treppe' && core.placement.baustein.hochhaus?.doors[k]?.lobby === -1) continue;
    const horiz = d.seg.a.y === d.seg.b.y;
    const lo = horiz ? Math.min(d.seg.a.x, d.seg.b.x) : Math.min(d.seg.a.y, d.seg.b.y);
    const hi = horiz ? Math.max(d.seg.a.x, d.seg.b.x) : Math.max(d.seg.a.y, d.seg.b.y);
    const ax = horiz ? d.seg.a.y : d.seg.a.x;
    const gap: Rect = horiz ? { x0: lo, y0: ax - WALL / 2 - 10, x1: hi, y1: ax + WALL / 2 + 10 } : { x0: ax - WALL / 2 - 10, y0: lo, x1: ax + WALL / 2 + 10, y1: hi };
    push(c, { layer: DXF_LAYERS.wallCore, style: 'gap', kind: 'polygon', pts: rectToPolygon(gap).outer, closed: true, elementId: core.id });
    const db = { layer: DXF_LAYERS.door, elementId: `${core.id}:${d.id}` } as const;
    if (d.kind === 'treppe') {
      // Blatt in den Treppenraum: Seite der Wand, auf der der Treppenraum liegt
      const s = core.stairRect;
      const side = horiz ? ((s.y0 + s.y1) / 2 > ax ? 1 : -1) : ((s.x0 + s.x1) / 2 > ax ? 1 : -1);
      const face = ax + (side * WALL) / 2;
      const hinge = horiz ? { x: lo, y: face } : { x: face, y: lo };
      const w = hi - lo;
      const leaf = horiz ? { x: lo, y: face + side * w } : { x: face + side * w, y: lo };
      push(c, { ...db, style: 'door', kind: 'line', pts: [hinge, leaf] });
      const [st, en] = horiz ? (side > 0 ? [0, 90] : [270, 360]) : (side > 0 ? [0, 90] : [90, 180]);
      push(c, { ...db, style: 'doorSwing', kind: 'arc', pts: [hinge], arc: { center: hinge, r: w, startDeg: st, endDeg: en } });
    } else {
      const off = 40;
      push(c, { ...db, style: 'door', kind: 'line', pts: horiz ? [{ x: lo, y: ax - off }, { x: hi, y: ax - off }] : [{ x: ax - off, y: lo }, { x: ax - off, y: hi }] });
      push(c, { ...db, style: 'door', kind: 'line', pts: horiz ? [{ x: lo, y: ax + off }, { x: hi, y: ax + off }] : [{ x: ax + off, y: lo }, { x: ax + off, y: hi }] });
    }
  }
  // Wandhydrant mit nasser Steigleitung je Vorraum (Nr. 6.3.2.1): Nische 0,80 × 0,25 m in der Mitte einer Wand ohne Tür;
  // Weg A: nur am offenen Gang (in der Kernwand zum Gang)
  for (const [i, l] of hh.lobbies.entries()) {
    if (gang && !lobMeta[i]?.open) continue;
    const cx = Math.round((l.x0 + l.x1) / 2);
    const cy = Math.round((l.y0 + l.y1) / 2);
    const cands: { n: Rect; t: Vec2 }[] = [
      { n: { x0: l.x1 - 250, y0: cy - 400, x1: l.x1, y1: cy + 400 }, t: { x: l.x1 - 470, y: cy } },
      { n: { x0: l.x0, y0: cy - 400, x1: l.x0 + 250, y1: cy + 400 }, t: { x: l.x0 + 470, y: cy } },
      { n: { x0: cx - 400, y0: l.y1 - 250, x1: cx + 400, y1: l.y1 }, t: { x: cx, y: l.y1 - 430 } },
      { n: { x0: cx - 400, y0: l.y0, x1: cx + 400, y1: l.y0 + 250 }, t: { x: cx, y: l.y0 + 430 } },
    ];
    // offener Gang: Nische in der Kernwand zum Gang, möglichst nahe der Treppenraumtür
    if (lobMeta[i]?.open) {
      const s = core.stairRect;
      const edges = [
        { horiz: true, at: l.y0, inward: 1 }, { horiz: true, at: l.y1, inward: -1 },
        { horiz: false, at: l.x0, inward: 1 }, { horiz: false, at: l.x1, inward: -1 },
      ].sort((a, b) => {
        // Kante, an der der Treppenraum liegt (Abstand zur nächsten Treppenraumkante; ohne Überdeckung entlang der Kante weit weg)
        const gap = (e: { horiz: boolean; at: number }) => e.horiz
          ? (s.x1 > l.x0 && s.x0 < l.x1 ? Math.min(Math.abs(s.y0 - e.at), Math.abs(s.y1 - e.at)) : Infinity)
          : (s.y1 > l.y0 && s.y0 < l.y1 ? Math.min(Math.abs(s.x0 - e.at), Math.abs(s.x1 - e.at)) : Infinity);
        return gap(a) - gap(b);
      });
      const e = edges[0]!;
      cands.length = 0;
      const lo = e.horiz ? l.x0 : l.y0;
      const hi = e.horiz ? l.x1 : l.y1;
      for (let p = lo + 500; p + 500 <= hi; p += 250) {
        const n: Rect = e.horiz
          ? { x0: p - 400, x1: p + 400, y0: e.inward > 0 ? e.at : e.at - 250, y1: e.inward > 0 ? e.at + 250 : e.at }
          : { y0: p - 400, y1: p + 400, x0: e.inward > 0 ? e.at : e.at - 250, x1: e.inward > 0 ? e.at + 250 : e.at };
        const t = e.horiz ? { x: p, y: e.at + e.inward * 430 } : { x: e.at + e.inward * 470, y: p };
        cands.push({ n, t });
      }
      const tDoor = hh.doors.find((d) => d.kind === 'treppe');
      if (tDoor) {
        const tm = { x: (tDoor.seg.a.x + tDoor.seg.b.x) / 2, y: (tDoor.seg.a.y + tDoor.seg.b.y) / 2 };
        cands.sort((a, b) => Math.hypot(a.t.x - tm.x, a.t.y - tm.y) - Math.hypot(b.t.x - tm.x, b.t.y - tm.y));
      }
    }
    const free = cands.find((k) => !hh.doors.some((d) => {
      const e = { x0: Math.min(d.seg.a.x, d.seg.b.x) - 300, x1: Math.max(d.seg.a.x, d.seg.b.x) + 300, y0: Math.min(d.seg.a.y, d.seg.b.y) - 300, y1: Math.max(d.seg.a.y, d.seg.b.y) + 300 };
      return k.n.x0 < e.x1 && e.x0 < k.n.x1 && k.n.y0 < e.y1 && e.y0 < k.n.y1;
    }));
    if (!free) continue;
    push(c, { layer: DXF_LAYERS.core, style: 'shaft', kind: 'polygon', pts: rectToPolygon(free.n).outer, closed: true, elementId: core.id });
    push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [free.t], text: 'WH', textHeight: 150, elementId: core.id });
  }
  // Weg C (K3-F, K3-T; am Laubengang K1-G neben K3-GT, Dok. 81 §18): notwendiger Treppenraum, kein Sicherheitstreppenraum
  const variant = core.placement.baustein.hochhaus?.variant;
  label(core.stairRect, variant === 'K3-S' ? 'Scherentreppenhaus (2 Treppenräume)' : pair || variant === 'K3-F' || variant === 'K3-T' || variant === 'K3-GT' ? 'Treppenraum' : 'Sicherheitstreppenraum');
  hh.lobbies.forEach((l, i) => {
    if (lobMeta[i]?.open) return; // Galerie trägt ihre eigene Beschriftung
    label(l, lobMeta[i]?.passage ? 'Flur' : gang ? 'Vorraum Aufzug' : hh.lobbies.length > 1 ? (i === 0 ? 'Vorraum Treppe' : 'Vorraum Aufzüge') : 'Vorraum');
  });
  if (core.liftRect) label(core.liftRect, 'FwA');
  if (hh.lift2) label(hh.lift2, 'Aufzug');
  for (const t of hh.technik) label(t, 'Technik');
  // Schächte: Kurzzeichen (Druckbelüftung, Elektro, Sprinkler) ohne Fläche – zu klein für die Raumbeschriftung
  const SH: Record<string, string> = { druck: 'DBA', elektro: 'E', sprinkler: 'SPR', steigleitung: 'SL' };
  core.shafts.forEach((sh, i) => push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [{ x: Math.round((sh.x0 + sh.x1) / 2), y: Math.round((sh.y0 + sh.y1) / 2) }], text: SH[hh.shaftUses[i] ?? ''] ?? 'S', textHeight: 180, elementId: core.id }));
}

/** Aufzugstür: Schiebetür als zwei Linien in der Öffnung (Fahrkorb- und Schachttür) */
function liftDoorPrims(c: Ctx, core: CoreLayout, base: Omit<PrimInit, 'kind' | 'pts' | 'closed'>): void {
  const ld = liftDoorOf(core);
  if (!ld) return;
  const [a, b] = liftDoorSpan(ld);
  const horiz = ld.side === 'S' || ld.side === 'N';
  // in der Öffnung der Schachtwand (20 cm, host/dto.ts): Schacht- und Fahrkorbtür
  const dir = ld.landingEdge > ld.edge ? -1 : 1;
  for (const off of [60, 140]) {
    const q = ld.edge + dir * off;
    push(c, { ...base, kind: 'line', pts: horiz ? [{ x: a, y: q }, { x: b, y: q }] : [{ x: q, y: a }, { x: q, y: b }] });
  }
}

function corePrims(c: Ctx, core: CoreLayout, pair = false): void {
  if (core.hochhaus) {
    corePrimsHH(c, core, core.hochhaus, pair);
    return;
  }
  const base = { layer: DXF_LAYERS.core, style: 'core' as const, elementId: core.id, zone: 'core' as Zone };
  if (core.stairRect.x1 > core.stairRect.x0 && core.stairRect.y1 > core.stairRect.y0) rectPrim(c, core.stairRect, base);
  // stair eye: drawn in stairSteps between the flights only (not through the landings)
  stairSteps(c, core, base);
  rectPrim(c, core.landing, base);
  if (core.liftRect) {
    rectPrim(c, core.liftRect, base);
    crossLines(c, core.liftRect, base);
    liftDoorPrims(c, core, base);
  }
  // Nutzer 28.11.2026 (Leipziger 1): der Installationsschacht des Kerns (hinter dem Aufzug) wird immer gezeichnet, als
  // umschlossener Schacht – sonst bleibt dort eine leere Fläche ohne Wand; die Wohnungsschächte bleiben Lagehinweise
  for (const sh2 of core.shafts) {
    const sb = { layer: DXF_LAYERS.shaft, style: 'shaft' as const, elementId: core.id };
    rectPrim(c, sh2, sb);
    crossLines(c, sh2, sb);
  }
}

function labelPoint(r: Room): Vec2 {
  const big = [...r.axisRects].sort((a, b) => areaMm2(b) - areaMm2(a) || a.x0 - b.x0 || a.y0 - b.y0)[0];
  if (!big) {
    const bb = polygonBBox(r.polygonNet);
    return rp((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2);
  }
  return rp((big.x0 + big.x1) / 2, (big.y0 + big.y1) / 2);
}

function computeBBox(prims: readonly DrawPrimitive[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const addP = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  };
  for (const p of prims) {
    for (const q of p.pts) addP(q.x, q.y);
    if (p.arc) {
      addP(p.arc.center.x - p.arc.r, p.arc.center.y - p.arc.r);
      addP(p.arc.center.x + p.arc.r, p.arc.center.y + p.arc.r);
    }
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.ceil(x1), y1: Math.ceil(y1) };
}

/** Builds the drawing model of a variant (see file header). */
export function buildDrawModel(v0: Variant, o: DrawOptions): DrawModel {
  // Türen der Sanitärräume normgerecht (VDI 6000-1 9.2), wie Bauteilmodell und Türliste (host/dto)
  const v = withNormDoors(v0);
  const floor = v.floor;
  const rot = o.frame === 'plan' ? floor.frameRotationDeg : 0;
  const origin = floor.frameOrigin;
  const identity = o.frame === 'local' || (rot === 0 && origin.x === 0 && origin.y === 0);
  const tf = identity ? (p: Vec2): Vec2 => ({ x: p.x, y: p.y }) : (p: Vec2): Vec2 => toPlanPoint(p, rot, origin);
  const c: Ctx = { out: [], tf, rot };

  const walls = new Map<Id, Wall>();
  for (const w of floor.walls) walls.set(w.id, w);
  for (const u of floor.units) for (const w of u.walls) walls.set(w.id, w);
  const regions = regionRects(floor);

  // 1. outline
  polygonPrims(c, floor.outline, { layer: DXF_LAYERS.outline, style: 'outline', elementId: floor.id });
  // 1b. Fixer 1: Restfläche of the real outline outside the plate (N1 / PLATTE-FORM), hatched and labelled with its m²
  if (floor.residual?.polygons.length) {
    let big: Polygon | null = null;
    let bigA = 0;
    for (const poly of floor.residual.polygons) {
      polygonPrims(c, poly, { layer: DXF_LAYERS.residual, style: 'residual', elementId: `${floor.id}:rest` });
      const a = Math.abs(ringArea(poly.outer));
      if (a > bigA) {
        bigA = a;
        big = poly;
      }
    }
    if (big && bigA >= RESIDUAL_LABEL_MIN_MM2) {
      const at = ringCentroid(big.outer);
      push(c, { layer: DXF_LAYERS.residual, style: 'label', kind: 'text', pts: [at], text: floor.residual.label_de, textHeight: ROOM_TEXT_HEIGHT, elementId: `${floor.id}:rest` });
    }
  }

  // 2. rooms (net polygons)
  for (const u of floor.units) {
    for (const r of u.rooms) polygonPrims(c, r.polygonNet, { layer: DXF_LAYERS.room, style: 'room', elementId: r.id, zone: r.zone, unitId: u.id, roomType: r.type });
  }
  // 3. freisitz
  for (const u of floor.units) {
    for (const f of u.freisitz) rectPrim(c, f.rect, { layer: DXF_LAYERS.freisitz, style: 'freisitz', elementId: f.id, zone: 'outdoor', unitId: u.id });
  }
  // 4. circulation (landing / gallery / corridor) and cores
  // externer Kern (Dok. 70, Knotenmodul): gehört zum Nachbarstück (Keil), dort gezeichnet – hier weder Kern noch Podest
  const externalIds = new Set(floor.cores.filter((k) => k.placement.position === 'external').map((k) => k.id));
  // Hochhaus (Nutzer 26.11.2026): die Stücke des notwendigen Flurs (Kernflur, Seitenstreifen) ohne Umrisslinie – sonst erscheinen ihre
  // Stoßkanten als Linien im Flur; die Wände begrenzen den Flur
  const hhCoreIds = new Set(floor.cores.filter((x) => !!x.hochhaus).map((x) => x.id));
  for (const cs of floor.circulation) if (!externalIds.has(cs.coreId)) rectPrim(c, cs.rect, hhCoreIds.has(cs.coreId) && (cs.kind === 'CORRIDOR' || cs.kind === 'LANDING') ? { layer: DXF_LAYERS.core, style: 'room', elementId: cs.id, zone: 'core' } : { layer: DXF_LAYERS.core, style: 'core', elementId: cs.id, zone: 'circulation' });
  // Weg C: zwei Hochhauskerne mit eigenem Treppenraum im Geschoss (Treppenpaar)
  const hhPair = floor.cores.filter((x) => !!x.hochhaus).length >= 2 && floor.cores.some((x) => ['K3-T', 'K3-GT'].includes(x.placement.baustein.hochhaus?.variant ?? ''));
  for (const core of floor.cores) if (!externalIds.has(core.id)) corePrims(c, core, hhPair);
  rauchschutzPrims(c, floor);
  // 5. shafts (only on request, Nutzer 03./04.11.2026: Schächte nur als Lagehinweis)
  for (const sh of o.includeShafts ? floor.shafts : []) {
    const base = { layer: DXF_LAYERS.shaft, style: 'shaft' as const, elementId: sh.id };
    rectPrim(c, sh.rect, base);
    crossLines(c, sh.rect, base);
  }
  const hiddenShafts: Rect[] = o.includeShafts ? [] : floor.shafts.map((s) => s.rect);
  if (!o.includeShafts) shaftPatches(c, floor, hiddenShafts);
  // 6. furniture (RFC 025 § 4): symbols after the office Möbel/Sanitär sheets, placed on the probe positions and
  //    with their movement areas kept free (the areas themselves are not drawn)
  // furniture boxes (LOCAL) per unit: the unit stamp avoids them (also when the furniture is not drawn)
  const furnitureBoxes = new Map<Id, Rect[]>();
  for (const u of floor.units) {
    const prims = o.includeFurniture || o.labels ? furnishPrims(u, floor) : [];
    furnitureBoxes.set(u.id, prims.filter((p) => p.kind === 'polygon').map((p) => bboxOf(p.pts.map((q) => ({ x0: q.x, y0: q.y, x1: q.x, y1: q.y })))));
    if (o.includeFurniture) for (const p of prims) push(c, p);
  }
  // 7. walls (with gaps for doors, windows, openings) – RFC 025 § 2: white polygons of the wall thickness, joined;
  //    first all fills, then the contour of their union with the line weight of the wall kind
  const gaps = wallGaps(floor, walls);
  const wallList: { w: Wall; unitId?: Id }[] = [
    ...floor.walls.map((w) => ({ w })),
    ...floor.units.flatMap((u) => u.walls.map((w) => ({ w, unitId: u.id }))),
  ];
  const others = wallList.filter((x) => x.w.kind !== 'shaft').map((x) => x.w);
  const quads: WallQuad[] = o.includeShafts ? [] : bridgeShaftGaps(others, hiddenShafts);
  for (const { w, unitId } of wallList) {
    // shafts hidden: a shaft wall is drawn only where it continues another wall (party/outer/core/inner line the
    // shaft interrupts), in that wall's style and thickness; the shaft's own walls inside the room are left out
    const cont = w.kind === 'shaft' && !o.includeShafts ? continuedWall(w, others) : undefined;
    if (w.kind === 'shaft' && !o.includeShafts && !cont) continue;
    const e = (cont?.thickness ?? w.thickness) / 2;
    for (const [lo, hi] of wallPieces(w, gaps.get(w.id) ?? [])) quads.push(quadOf(w, cont?.kind ?? w.kind, lo, hi, e, unitId));
  }
  for (const q of quads) {
    push(c, { layer: q.layer, style: q.style, kind: 'polygon', closed: true, elementId: q.elementId, ...(q.unitId ? { unitId: q.unitId } : {}), pts: [...q.pts] });
  }
  for (const s of wallContours(quads)) {
    push(c, { layer: s.quad.layer, style: s.quad.style, kind: 'line', elementId: s.quad.elementId, ...(s.quad.unitId ? { unitId: s.quad.unitId } : {}), pts: [s.a, s.b] });
  }
  // 8. windows
  for (const u of floor.units) for (const win of u.windows) windowPrims(c, win, walls.get(win.wallId), u.id);
  for (const core of floor.cores) if (core.window) windowPrims(c, core.window, walls.get(core.window.wallId), undefined);
  // 9. doors
  for (const u of floor.units) for (const d of u.doors) doorPrims(c, d, walls.get(d.wallId), regions, u.id);
  for (const d of floor.circulationDoors ?? []) doorPrims(c, d, walls.get(d.wallId), regions, undefined);
  // 10. axis grid
  if (o.includeAxisGrid) {
    const bb = polygonBBox(floor.outline);
    // TODO(module-contracts §4.11): FloorPlan carries no arm geometry; the grid direction is inferred from the
    // outline bbox (long side = arm axis). Exact for bars (G1–G3); approximate for L/point plates.
    const alongX = bb.x1 - bb.x0 >= bb.y1 - bb.y0;
    for (const armId of Object.keys(floor.facadeAxisGrid).sort()) {
      for (const pos of floor.facadeAxisGrid[armId] ?? []) {
        const pts = alongX
          ? [{ x: pos, y: bb.y0 - AXIS_OVERHANG }, { x: pos, y: bb.y1 + AXIS_OVERHANG }]
          : [{ x: bb.x0 - AXIS_OVERHANG, y: pos }, { x: bb.x1 + AXIS_OVERHANG, y: pos }];
        push(c, { layer: DXF_LAYERS.axisGrid, style: 'axisGrid', kind: 'line', pts, elementId: armId });
      }
    }
  }
  // 11. graphs
  if (o.includeGraphs) {
    for (const u of floor.units) {
      const g = u.graphs;
      for (const e of g.adjacency.edges) push(c, { layer: DXF_LAYERS.graphAdjacency, style: 'graphAdjacency', kind: 'polyline', pts: e.path, elementId: e.id, unitId: u.id });
      for (const e of g.access.edges) push(c, { layer: DXF_LAYERS.graphAccess, style: 'graphAccess', kind: 'polyline', pts: e.path, elementId: e.id, unitId: u.id });
      for (const n of g.access.nodes) {
        push(c, { layer: DXF_LAYERS.graphAccess, style: 'graphNode', kind: 'circle', pts: [n.at], arc: { center: n.at, r: GRAPH_NODE_R, startDeg: 0, endDeg: 360 }, elementId: n.roomId ?? n.id, unitId: u.id, ...(n.zone ? { zone: n.zone } : {}) });
      }
    }
    for (const e of floor.floorGraph.edges) {
      if (e.path.length >= 2) push(c, { layer: DXF_LAYERS.graphAccess, style: 'graphAccess', kind: 'polyline', pts: e.path, elementId: e.id });
    }
  }
  // 12. labels
  if (o.labels) {
    for (const u of floor.units) {
      for (const r of u.rooms) {
        push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [labelPoint(r)], text: roomLabel(r), textHeight: ROOM_TEXT_HEIGHT, elementId: r.id, zone: r.zone, unitId: u.id });
      }
      // RFC 025 § 5: unit stamp – number, rooms, size
      const text = unitLabel(u, floor.units.indexOf(u));
      const up = unitLabelPoint(u, text, furnitureBoxes.get(u.id) ?? []);
      if (up) push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [up], text, textHeight: UNIT_TEXT_HEIGHT, elementId: u.id, unitId: u.id });
      // RFC 017: Freisitz stamp (Balkon / Loggia / Eckloggia with its floor area)
      for (const f of u.freisitz) {
        const at = { x: Math.round((f.rect.x0 + f.rect.x1) / 2), y: Math.round((f.rect.y0 + f.rect.y1) / 2) };
        const name = f.kind === 'balcony' ? 'Balkon' : f.openSides.length >= 2 ? 'Eckloggia' : 'Loggia';
        push(c, { layer: DXF_LAYERS.roomText, style: 'label', kind: 'text', pts: [at], text: `${name}\n${fmtM2(areaMm2(f.rect) / 1e6)}`, textHeight: ROOM_TEXT_HEIGHT, elementId: f.id, zone: 'outdoor', unitId: u.id });
      }
    }
  }

  return { frame: o.frame, bbox: computeBBox(c.out), primitives: c.out };
}

/** Fixer 1: Restfläche pieces below this area get no label (staircase slivers) – mm². */
const RESIDUAL_LABEL_MIN_MM2 = 1_000_000;

function ringArea(r: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += ((r[j] as Vec2).x * (r[i] as Vec2).y) - ((r[i] as Vec2).x * (r[j] as Vec2).y);
  return a / 2;
}

function ringCentroid(r: readonly Vec2[]): Vec2 {
  const a = ringArea(r);
  if (Math.abs(a) < 1) {
    const n = Math.max(1, r.length);
    return { x: r.reduce((s, p) => s + p.x, 0) / n, y: r.reduce((s, p) => s + p.y, 0) / n };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const p = r[j] as Vec2;
    const q = r[i] as Vec2;
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: Math.round(cx / (6 * a)), y: Math.round(cy / (6 * a)) };
}
