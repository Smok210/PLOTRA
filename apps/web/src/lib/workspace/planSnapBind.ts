// Anbindung des Fang-Bausteins (planSnap.ts) und der Maßeingabe an die heutigen Ziehvorgänge des Grundriss-Editors (Dok. 57 E1):
// Wand verschieben, Wand einfügen, Möbel, Türen und Fenster. Reine Funktionen auf einem Teilstück des Bauteilmodells
// (Modellrahmen) und den Raumpolygonen der Variante; PlanSheet.svelte ruft sie beim Ziehen und bei der Maßeingabe auf.
// Bestehende Regeln bleiben: Wandklemmung und Raumgrenze der Möbel (placeFurniture), Mindestweite 0,6 m (wallMoveRange),
// Pfeiler und Raumabschnitt bei Türen/Fenstern (clampDoorT/clampWindowT), Öffnungen beim Wandeinfügen (snapWallInsert).

import { fpWallPoint, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpUnit, type PtM } from './floorPlanDto';
import { clampDoorT, furnitureBack, furnitureRect, placeFurniture, type FurniturePlacement, type PlanOp } from './planEdit';
import { roomDepths, toLocal, wallMoveRange, type WallChain } from './planWall';
import { NEW_WALL_M, roomWithPolygon, snapWallInsert } from './planRoomEdit';
import { doorDragTarget, openingPiers, wallJoints, wallStretch } from './planOpening';
import { gridStepFor, roundDeg, snapPoint, type SnapKind, type SnapPt, type SnapResult, type SnapSegment } from './planSnap';

/** Kandidatengeometrie eines Teilstücks (Modellrahmen) */
export interface SnapGeom {
  segments: SnapSegment[];
  /** Winkel der Außenwände im Modellrahmen (Grad, 0–180, ohne Dubletten) – bei schiefen Gebäuden nicht nur 0°/90° */
  facadeDeg: number[];
  /** Richtungen der Fluchtlinien: Rahmenachsen und Fassadenrichtungen samt Senkrechten */
  trackDirs: SnapPt[];
}

/** Gebäudemeter je Modellmeter (Rahmen meist 1:1) */
export const modelScale = (frame: FpModel['frame']): number => Math.hypot(frame.ox.x - frame.o.x, frame.ox.y - frame.o.y) / 100 || 1;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const normDeg180 = (d: number): number => r3(((d % 180) + 180) % 180);
const unitOf = (a: FpModelPt, b: FpModelPt): FpModelPt => { const dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };

/**
 * Kandidaten: Wandachsen (ohne virtuelle) und Raumkanten (Wandflächen, Raumecken) aller Räume der Variante. Ausgenommen sind die
 * gezogenen Wände selbst und die Raumkanten, die auf ihnen liegen (sie wandern mit).
 */
export function snapGeometry(part: FpModel, units: readonly FpUnit[], exclude: { walls?: ReadonlySet<string>; chain?: WallChain | null } = {}): SnapGeom {
  const skip = new Set([...(exclude.walls ?? []), ...(exclude.chain?.ids ?? [])]);
  const segments: SnapSegment[] = [];
  for (const w of part.walls) {
    if (w.kind === 'virtuell' || skip.has(w.id)) continue;
    if (Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) < 1e-6) continue;
    segments.push({ a: w.a, b: w.b, role: 'axis', id: w.id });
  }
  // Raumkanten auf der gezogenen Kette (Flächen) auslassen
  const ch = exclude.chain;
  const th = ch ? (part.walls.find((x) => x.id === ch.ax.w.id)?.thickness ?? 0) : 0;
  const onChain = (p: FpModelPt): boolean => {
    if (!ch) return false;
    const dx = p[0] - ch.ax.w.a[0], dy = p[1] - ch.ax.w.a[1];
    const t = dx * ch.ax.ex + dy * ch.ax.ey, o = -dx * ch.ax.ey + dy * ch.ax.ex;
    return Math.abs(o) <= th / 2 + 0.02 && t >= ch.t0 - th - 0.02 && t <= ch.t1 + th + 0.02;
  };
  for (const u of units) for (const r of u.rooms) {
    const L = r.polygon.map((p) => toLocal(part.frame, p));
    for (let i = 0; i < L.length; i++) {
      const a = L[i]!, b = L[(i + 1) % L.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-3) continue;
      if (onChain(a) && onChain(b)) continue;
      segments.push({ a, b, role: 'face' });
    }
  }
  const facadeDeg: number[] = [];
  for (const w of part.walls) {
    if (w.kind !== 'aussen') continue;
    const d = normDeg180((Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI);
    if (!facadeDeg.some((x) => Math.min(Math.abs(x - d), 180 - Math.abs(x - d)) < 0.5)) facadeDeg.push(d);
  }
  const trackDirs: SnapPt[] = [[1, 0], [0, 1]];
  for (const d of facadeDeg) {
    if (Math.min(d % 90, 90 - (d % 90)) < 0.5) continue;
    const rad = (d * Math.PI) / 180;
    trackDirs.push([Math.cos(rad), Math.sin(rad)], [-Math.sin(rad), Math.cos(rad)]);
  }
  return { segments, facadeDeg, trackDirs };
}

/** Fang-Einstellungen eines Ziehvorgangs */
export interface SnapOpts {
  kinds: ReadonlySet<SnapKind>;
  /** Modellmeter je Bildschirmpixel */
  scale: number;
  radiusPx?: number;
  /** Shift: nur Raster (Objektfänge aus); Alt: alles aus (frei, auf mm) */
  objectOff?: boolean;
  free?: boolean;
}
const kindsOf = (o: SnapOpts, drop: SnapKind[] = []): Set<SnapKind> => {
  if (o.free) return new Set();
  const k = new Set(o.objectOff ? [...o.kinds].filter((x) => x === 'grid') : o.kinds);
  for (const d of drop) k.delete(d);
  return k;
};
export const NO_SNAP: SnapResult = { point: [0, 0], delta: [0, 0], kind: null, handle: 0, marker: null, dir: null, guides: [] };

// ---- Wand verschieben ----

export interface WallDragCtx { part: FpModel; chain: WallChain; geom: SnapGeom; /** gegriffener Punkt (Modellrahmen) */ p0: FpModelPt }
/** Versatz beim Ziehen einer Wand: Achse bzw. Flächen gefangen an Endpunkten, Mitten, Fluchten anderer Wände/Raumkanten, sonst Raster */
export function snapWallDrag(ctx: WallDragCtx, q: FpModelPt, o: SnapOpts): { delta: number; snap: SnapResult } {
  const { part, chain, p0 } = ctx;
  const n = chain.n;
  const raw = (q[0] - p0[0]) * n[0] + (q[1] - p0[1]) * n[1];
  const [lo, hi] = wallMoveRange(part, chain);
  const kinds = kindsOf(o, ['face', 'perpendicular', 'angle', 'step15', 'parallel']);
  if (!kinds.size) return { delta: r4(Math.max(lo, Math.min(hi, Math.round(raw * 1000) / 1000))), snap: NO_SNAP };
  const th = part.walls.find((x) => x.id === chain.ax.w.id)?.thickness ?? 0;
  const ax = chain.ax;
  // Achspunkt unter dem Griff
  const tA = (p0[0] - ax.w.a[0]) * ax.ex + (p0[1] - ax.w.a[1]) * ax.ey;
  const A0: FpModelPt = [ax.w.a[0] + ax.ex * tA, ax.w.a[1] + ax.ey * tA];
  const off: SnapPt = [A0[0] - p0[0], A0[1] - p0[1]];
  const snap = snapPoint({
    pointer: [p0[0] + n[0] * raw, p0[1] + n[1] * raw],
    segments: ctx.geom.segments,
    kinds,
    scale: o.scale,
    radiusPx: o.radiusPx,
    constraint: { origin: p0, dir: n, reach: chain.t1 - chain.t0 + 1 },
    handles: [off, [off[0] + (n[0] * th) / 2, off[1] + (n[1] * th) / 2], [off[0] - (n[0] * th) / 2, off[1] - (n[1] * th) / 2]],
    grid: { step: gridStepFor(o.scale), origin: A0 },
    trackDirs: ctx.geom.trackDirs
  });
  const d = (snap.point[0] - p0[0]) * n[0] + (snap.point[1] - p0[1]) * n[1];
  return { delta: r4(Math.max(lo, Math.min(hi, d))), snap };
}

// ---- Wand einfügen ----

export interface WallInsertCtx { part: FpModel; units: readonly FpUnit[]; roomId: string; angle: number; geom: SnapGeom }
/** Querlage der neuen Wand: Normale, Raumspanne quer zur Wand und Länge längs der Wand */
export function insertFrame(ctx: Pick<WallInsertCtx, 'part' | 'units' | 'roomId' | 'angle'>): { u: FpModelPt; n: FpModelPt; oMin: number; oMax: number; extent: number } | null {
  const room = roomWithPolygon(ctx.part, ctx.units, ctx.roomId);
  if (!room) return null;
  const rad = (ctx.angle * Math.PI) / 180;
  const u: FpModelPt = [Math.cos(rad), Math.sin(rad)];
  const n: FpModelPt = [-u[1], u[0]];
  const os = room.L.map((p) => p[0] * n[0] + p[1] * n[1]);
  const us = room.L.map((p) => p[0] * u[0] + p[1] * u[1]);
  return { u, n, oMin: Math.min(...os), oMax: Math.max(...os), extent: Math.max(...us) - Math.min(...us) };
}
/** Punkt der neuen Wand an der Zeigerstelle q: gefangen (Flächen beider Seiten und Achse), begrenzt, Öffnungen frei */
export function snapWallInsertDrag(ctx: WallInsertCtx, q: FpModelPt, o: SnapOpts): { p: FpModelPt | null; snap: SnapResult } {
  const fr = insertFrame(ctx);
  if (!fr) return { p: null, snap: NO_SNAP };
  const kinds = kindsOf(o, ['face', 'perpendicular', 'angle', 'step15', 'parallel']);
  if (!kinds.size) return { p: snapWallInsert(ctx.part, ctx.units, ctx.roomId, ctx.angle, q, { free: true }), snap: NO_SNAP };
  const { n, oMin, oMax } = fr;
  const h = NEW_WALL_M / 2;
  const on = q[0] * n[0] + q[1] * n[1];
  // Raster: lichte Tiefe ab der näheren Raumkante
  const edge = on - oMin <= oMax - on ? oMin + h : oMax - h;
  const snap = snapPoint({
    pointer: q,
    segments: ctx.geom.segments,
    kinds,
    scale: o.scale,
    radiusPx: o.radiusPx,
    constraint: { origin: q, dir: n, reach: fr.extent + 0.5 },
    handles: [[0, 0], [n[0] * h, n[1] * h], [-n[0] * h, -n[1] * h]],
    grid: { step: gridStepFor(o.scale), origin: [q[0] + n[0] * (edge - on), q[1] + n[1] * (edge - on)] },
    trackDirs: ctx.geom.trackDirs
  });
  const p = snapWallInsert(ctx.part, ctx.units, ctx.roomId, ctx.angle, snap.point, { free: true });
  // begrenzt oder einer Öffnung ausgewichen: der Fang gilt nicht mehr (kein irreführendes Symbol)
  const moved = !p || Math.abs((p[0] - snap.point[0]) * n[0] + (p[1] - snap.point[1]) * n[1]) > 0.001;
  return { p, snap: moved ? NO_SNAP : snap };
}

// ---- Möbel ----

export interface FurnitureDragCtx { part: FpModel; f: FpModelFurniture; geom: SnapGeom; rooms: readonly (readonly PtM[])[]; /** Rückseitenmitte beim Greifen */ back0: FpModelPt }
/** Ecken, Rückseitenmitte und Mitte eines Möbels bei Drehung `rotation`, als Versätze gegen die Rückseitenmitte */
export function furnitureHandles(f: Pick<FpModelFurniture, 'w' | 'd'>, rotation: number): SnapPt[] {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad) * (f.w / 2), ly = Math.sin(rad) * (f.w / 2);
  const dx = -Math.sin(rad) * f.d, dy = Math.cos(rad) * f.d;
  return [[0, 0], [-lx, -ly], [lx, ly], [lx + dx, ly + dy], [-lx + dx, -ly + dy], [dx / 2, dy / 2]];
}
/**
 * Möbel ziehen: Ecken und Mitten fangen an Raumecken, Wandmitten, Fluchten, Winkeln vom Startpunkt bzw. am Raster (relativ zum
 * Start); danach wie bisher placeFurniture (Wandfläche = Fang an der Wand, Wandbänder und Raumgrenze hart).
 */
export function snapFurnitureDrag(ctx: FurnitureDragCtx, cur: FpModelFurniture, back: FpModelPt, rotation: number, o: SnapOpts): { pl: FurniturePlacement; snap: SnapResult } {
  const kinds = kindsOf(o, ['face', 'perpendicular']);
  const faceSnap = !o.free && !o.objectOff && o.kinds.has('face');
  let snap: SnapResult = NO_SNAP;
  let b = back;
  if (kinds.size) {
    const ref = ctx.f.refWallId ? ctx.part.walls.find((w) => w.id === ctx.f.refWallId) : undefined;
    snap = snapPoint({
      pointer: back,
      segments: ctx.geom.segments,
      kinds,
      scale: o.scale,
      radiusPx: o.radiusPx,
      base: ctx.back0,
      refDirs: ref ? [unitOf(ref.a, ref.b)] : [],
      angles: { extraDeg: ctx.geom.facadeDeg },
      handles: furnitureHandles(cur, rotation),
      grid: { step: gridStepFor(o.scale), origin: ctx.back0 },
      trackDirs: ctx.geom.trackDirs
    });
    b = snap.point;
  }
  let pl = placeFurniture(ctx.part, cur, b, rotation, { turn: true, rooms: ctx.rooms, faceSnap });
  // Fang, der das Möbel deutlich hinter den Zeiger zieht (Ecke an einem Wandende hinter dem Möbel; Prüfdurchlauf editSweep
  // 19.12.2026: Waschtisch sprang beim Weiterziehen 0,4 m zurück): die Lage ohne Objektfang gilt, wenn sie näher am Zeiger liegt
  if (snap.kind && snap.kind !== 'grid') {
    const raw = placeFurniture(ctx.part, cur, back, rotation, { turn: true, rooms: ctx.rooms, faceSnap });
    const off = (q: FurniturePlacement): number => { const p = furnitureBack(ctx.part, { ...cur, ...q }); return p ? Math.hypot(p[0] - back[0], p[1] - back[1]) : Infinity; };
    if (off(pl) > off(raw) + 0.1) { pl = raw; snap = NO_SNAP; }
  }
  // nie gegen die Zugrichtung springen (Prüfdurchlauf editSweep 19.12.2026: Schrank bzw. Küchenzeile rastete an einer Wand hinter
  // sich ein): liegt die Mitte der neuen Lage weiter von der Zielmitte am Zeiger als die gezeigte, bleibt die gezeigte
  {
    const rad = (rotation * Math.PI) / 180;
    const tc: FpModelPt = [back[0] - Math.sin(rad) * (cur.d / 2), back[1] + Math.cos(rad) * (cur.d / 2)];
    const mid = (q: FpModelFurniture): FpModelPt | null => { const r = furnitureRect(ctx.part, q); return r ? [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2] : null; };
    const cNew = mid({ ...cur, ...pl }), cCur = mid(cur);
    if (cNew && cCur && Math.hypot(cNew[0] - tc[0], cNew[1] - tc[1]) > Math.hypot(cCur[0] - tc[0], cCur[1] - tc[1]) + 0.05) {
      pl = { t: cur.t, offset: cur.offset, rotation: cur.rotation, refWallId: cur.refWallId, snapped: false };
      snap = NO_SNAP;
    }
  }
  if (pl.snapped && (!snap.kind || snap.kind === 'grid')) {
    const w = ctx.part.walls.find((x) => x.id === pl.refWallId);
    const at = w ? fpWallPoint(w, pl.t, pl.offset) : null;
    if (at && w) {
      const e = unitOf(w.a, w.b);
      const half = cur.w / 2;
      snap = { point: at, delta: [0, 0], kind: 'face', handle: 0, marker: at, dir: e, guides: [{ a: [at[0] - e[0] * half, at[1] - e[1] * half], b: [at[0] + e[0] * half, at[1] + e[1] * half], kind: 'face' }] };
    }
  }
  return { pl, snap };
}

// ---- Türen und Fenster ----

export interface OpeningDragCtx { part: FpModel; wallId: string; width: number; geom: SnapGeom; /** Lage beim Greifen */ t0: number; exclude: ReadonlySet<string> }
/** Lage t einer Öffnung längs ihrer Wand: Mitte und Kanten gefangen an Querwänden, Raumecken, Mitten, sonst Pfeiler im Raster */
export function snapOpeningDrag(ctx: OpeningDragCtx, tRaw: number, o: SnapOpts): { t: number; snap: SnapResult } {
  const w = ctx.part.walls.find((x) => x.id === ctx.wallId);
  const kinds = kindsOf(o, ['face', 'perpendicular', 'angle', 'step15', 'parallel']);
  if (!w || !kinds.size) return { t: o.free ? r3(tRaw) : tRaw, snap: NO_SNAP };
  const e = unitOf(w.a, w.b);
  const H = fpWallPoint(w, tRaw, 0);
  const st = wallStretch(ctx.part, ctx.wallId, ctx.t0);
  const h = ctx.width / 2;
  const snap = snapPoint({
    pointer: H,
    segments: ctx.geom.segments.filter((s) => s.id !== ctx.wallId),
    kinds,
    scale: o.scale,
    radiusPx: o.radiusPx,
    constraint: { origin: w.a, dir: e, reach: 1.2 },
    handles: [[0, 0], [-e[0] * h, -e[1] * h], [e[0] * h, e[1] * h]],
    // Raster: Pfeiler auf der Seite a (Abstand von der Querwand) in Rasterschritten
    grid: { step: gridStepFor(o.scale), origin: fpWallPoint(w, st ? st[0] : 0, 0) },
    gridHandle: 1,
    trackDirs: ctx.geom.trackDirs
  });
  return { t: tRaw + (snap.point[0] - H[0]) * e[0] + (snap.point[1] - H[1]) * e[1], snap };
}

/**
 * Mitte einer Tür beim Ziehen, mit Pfeiltasten oder Maßeingabe: wie clampDoorT, aber nie über eine anstoßende Wand hinweg (Nutzer
 * 19.12.2026, Prüfdurchlauf editSweep: Wohnungstüren am Kern rutschten über die Wohnungstrennwand in die Nachbarwohnung, Innentüren in
 * die Querwand). Die Tür bleibt im Wandabschnitt, in dem sie sitzt; auf eine andere Wand wechselt sie über door.rehost.
 */
export function clampDoorDrag(part: FpModel, d: FpModelDoor, t: number): number {
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return d.t;
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  const h = d.width / 2;
  // Anschlüsse an den Wandenden regelt clampDoorT (Pfeiler ab Achsende), hier nur die dazwischen
  let lo = 0, hi = len;
  for (const j of wallJoints(part, d.wallId)) {
    if (j.lo <= 0.01 || j.hi >= len - 0.01) continue;
    if (j.at <= d.t) lo = Math.max(lo, j.hi);
    else hi = Math.min(hi, j.lo);
  }
  if (hi - lo < d.width - 1e-6) return d.t;
  const c = clampDoorT(part, d, Math.max(lo + h, Math.min(hi - h, t)));
  // clampDoorT weicht einer anderen Öffnung womöglich in einen anderen Abschnitt aus: dann bleibt die Tür
  return c - h < lo - 1e-6 || c + h > hi + 1e-6 ? d.t : c;
}

/**
 * Tür ziehen (Nutzer 19.12.2026: „Türen sollten auch über Eck und über Wände hinaus verschoben werden können“): längs der eigenen
 * Wand mit Fang bis an die nächste anstoßende Wand (clampDoorDrag); zieht der Zeiger weiter – über die Wand hinweg oder um die Ecke –,
 * setzt die Tür auf die nächste zulässige Lage am Zeiger um (door.rehost, doorDragTarget), auch auf derselben Wand.
 */
export function doorDragOp(part: FpModel, d: FpModelDoor, geom: SnapGeom, q: FpModelPt, tRaw: number, o: SnapOpts): { op: PlanOp; snap: SnapResult } {
  const r = snapOpeningDrag({ part, wallId: d.wallId, width: d.width, geom, t0: d.t, exclude: new Set([d.id]) }, tRaw, o);
  const t = clampDoorDrag(part, d, r.t);
  const own: PlanOp = { op: 'door.move', id: d.id, t };
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w || (d.kind !== 'innen' && d.kind !== 'wohnungseingang')) return { op: own, snap: r.snap };
  const at = fpWallPoint(w, t, 0);
  const dOwn = Math.hypot(q[0] - at[0], q[1] - at[1]);
  if (dOwn > 0.3) {
    const tg = doorDragTarget(part, d, q);
    if (tg && tg.dist < dOwn - 0.15) return { op: { op: 'door.rehost', id: d.id, wallId: tg.wallId, t: tg.t }, snap: NO_SNAP };
  }
  return { op: own, snap: r.snap };
}

// ---- Maßeingabe ----

/** Felder der Maßeingabe (Schlüssel; die Oberfläche beschriftet sie) */
export type DimKey = 'offset' | 'depthLeft' | 'depthRight' | 'distance' | 'angle' | 'length' | 'direction' | 'rotate' | 'pierA' | 'pierB';
export interface DimField { key: DimKey; unit: 'm' | '°'; value: number; /** Raum (Tiefe) bzw. Lage (Pfeiler): links/rechts/unten/oben */ room?: string; side?: 'left' | 'right' | 'below' | 'above' }

/** lineare Abbildung Modellrahmen → Ansicht (x rechts, y oben) als Matrix [a b; c d] */
export interface ViewMap { a: number; b: number; c: number; d: number }
/** aus einer Abbildung Modellpunkt → Blatt (SVG, y nach unten) */
export function viewMapOf(toSheet: (p: FpModelPt) => [number, number]): ViewMap {
  const o = toSheet([0, 0]), x = toSheet([1, 0]), y = toSheet([0, 1]);
  return { a: x[0] - o[0], b: y[0] - o[0], c: -(x[1] - o[1]), d: -(y[1] - o[1]) };
}
/** Modellrichtung → Ansichtswinkel (Grad, gegen den Uhrzeigersinn ab rechts) */
export const viewDeg = (m: ViewMap, v: FpModelPt): number => (Math.atan2(m.c * v[0] + m.d * v[1], m.a * v[0] + m.b * v[1]) * 180) / Math.PI;
/** Ansichtswinkel → Modellrichtung (Einheitsvektor) */
export function modelDirOf(m: ViewMap, deg: number): FpModelPt {
  const vx = Math.cos((deg * Math.PI) / 180), vy = Math.sin((deg * Math.PI) / 180);
  const det = m.a * m.d - m.b * m.c || 1;
  const x = (m.d * vx - m.b * vy) / det, y = (-m.c * vx + m.a * vy) / det;
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}
/** Drehsinn: +1, wenn ein positiver Modellwinkel in der Ansicht gegen den Uhrzeigersinn dreht */
export const viewSense = (m: ViewMap): 1 | -1 => (m.a * m.d - m.b * m.c >= 0 ? 1 : -1);
/** Winkel 0 ≤ d < 360, auf 0,1° (sonst zeigte 359,99° als „360,0°“) */
const norm360 = (d: number): number => { const r = roundDeg(((d % 360) + 360) % 360); return r >= 360 ? 0 : r; };
/** Lage einer Richtung in der Ansicht: verläuft sie eher waagerecht, zählt links/rechts, sonst unten/oben; +1 = Richtung zeigt nach rechts bzw. oben */
const sideSense = (m: ViewMap, e: FpModelPt): { horizontal: boolean; sign: 1 | -1 } => {
  const vx = m.a * e[0] + m.b * e[1], vy = m.c * e[0] + m.d * e[1];
  const horizontal = Math.abs(vx) >= Math.abs(vy);
  return { horizontal, sign: (horizontal ? vx : vy) >= 0 ? 1 : -1 };
};

/** Wand: Versatz (+ = Richtung linker Raum), lichte Tiefen beiderseits */
export function wallDims(part: FpModel, units: readonly FpUnit[], chain: WallChain, delta: number, label: (roomId: string) => string): DimField[] {
  const dep = roomDepths(part, units, chain.ax.w.id);
  const out: DimField[] = [{ key: 'offset', unit: 'm', value: r3(delta) }];
  // positiver Versatz wandert zum linken Raum: der wird flacher, der rechte tiefer
  if (dep.left) out.push({ key: 'depthLeft', unit: 'm', value: r3(dep.left.depth - delta), room: label(dep.left.roomId) });
  if (dep.right) out.push({ key: 'depthRight', unit: 'm', value: r3(dep.right.depth + delta), room: label(dep.right.roomId) });
  return out;
}
/** Wand: Versatz aus einem eingegebenen Feld (auf dem Stand vor dem Verschieben), begrenzt */
export function wallDeltaFromDim(part: FpModel, units: readonly FpUnit[], chain: WallChain, key: DimKey, value: number): number {
  const dep = roomDepths(part, units, chain.ax.w.id);
  let raw = 0;
  if (key === 'offset') raw = value;
  else if (key === 'depthLeft' && dep.left) raw = dep.left.depth - value;
  else if (key === 'depthRight' && dep.right) raw = value - dep.right.depth;
  const [lo, hi] = wallMoveRange(part, chain);
  return r3(Math.max(lo, Math.min(hi, raw)));
}

/** Wand einfügen: lichter Abstand von der näheren Raumkante (Bezugskante) und Richtung in der Ansicht */
export function wallAddDims(ctx: Pick<WallInsertCtx, 'part' | 'units' | 'roomId' | 'angle'>, p: FpModelPt, view: ViewMap, ref?: 'lo' | 'hi'): { fields: DimField[]; ref: 'lo' | 'hi' } | null {
  const fr = insertFrame(ctx);
  if (!fr) return null;
  const h = NEW_WALL_M / 2;
  const on = p[0] * fr.n[0] + p[1] * fr.n[1];
  const side = ref ?? (on - fr.oMin <= fr.oMax - on ? 'lo' : 'hi');
  const dist = side === 'lo' ? on - h - fr.oMin : fr.oMax - h - on;
  const deg = roundDeg(((viewDeg(view, fr.u) % 180) + 180) % 180) % 180;
  return { fields: [{ key: 'distance', unit: 'm', value: r3(dist) }, { key: 'angle', unit: '°', value: deg }], ref: side };
}
/** Wand einfügen aus Abstand und Winkel: Richtung (Modellgrad) und Punkt auf der Achse (begrenzt, Öffnungen frei) */
export function wallAddFromDims(ctx: Pick<WallInsertCtx, 'part' | 'units' | 'roomId'>, q: FpModelPt, view: ViewMap, ref: 'lo' | 'hi', distance: number, angleView: number): { angle: number; p: FpModelPt | null } {
  const d = modelDirOf(view, roundDeg(angleView));
  const angle = normDeg180((Math.atan2(d[1], d[0]) * 180) / Math.PI);
  const fr = insertFrame({ ...ctx, angle });
  if (!fr) return { angle, p: null };
  const h = NEW_WALL_M / 2;
  const on = q[0] * fr.n[0] + q[1] * fr.n[1];
  const target = ref === 'lo' ? fr.oMin + h + distance : fr.oMax - h - distance;
  const p: FpModelPt = [q[0] + fr.n[0] * (target - on), q[1] + fr.n[1] * (target - on)];
  return { angle, p: snapWallInsert(ctx.part, ctx.units, ctx.roomId, angle, p, { free: true }) };
}

/** Möbel: Weg seit dem Start (Länge, Richtung in der Ansicht) und Drehung gegenüber dem Start */
export function furnitureDims(view: ViewMap, back0: FpModelPt, f0: Pick<FpModelFurniture, 'rotation' | 'w' | 'd'>, now: { back: FpModelPt; rotation: number }): DimField[] {
  // Weg der Mitte (bei Drehung wandert die Rückseite, die Mitte bleibt)
  const c = (b: FpModelPt, rot: number): FpModelPt => { const r = (rot * Math.PI) / 180; return [b[0] - Math.sin(r) * (f0.d / 2), b[1] + Math.cos(r) * (f0.d / 2)]; };
  const c0 = c(back0, f0.rotation), c1 = c(now.back, now.rotation);
  const v: FpModelPt = [c1[0] - c0[0], c1[1] - c0[1]];
  const length = Math.hypot(v[0], v[1]);
  const dir = length > 1e-6 ? norm360(viewDeg(view, v)) : 0;
  const turn = ((((now.rotation - f0.rotation) * viewSense(view)) % 360) + 540) % 360 - 180;
  return [{ key: 'length', unit: 'm', value: r3(length) }, { key: 'direction', unit: '°', value: dir }, { key: 'rotate', unit: '°', value: roundDeg(turn) }];
}
/** Möbel aus Länge, Richtung und Drehung: Lage über placeFurniture (ohne Flächenfang, Wandbänder und Raumgrenze hart) */
export function furnitureFromDims(part: FpModel, f0: FpModelFurniture, rooms: readonly (readonly PtM[])[], view: ViewMap, v: { length: number; direction: number; rotate: number }): FurniturePlacement | null {
  const back0 = furnitureBack(part, f0);
  if (!back0) return null;
  const r0 = (f0.rotation * Math.PI) / 180;
  const c0: FpModelPt = [back0[0] - Math.sin(r0) * (f0.d / 2), back0[1] + Math.cos(r0) * (f0.d / 2)];
  const d = modelDirOf(view, roundDeg(v.direction));
  const c1: FpModelPt = [c0[0] + d[0] * v.length, c0[1] + d[1] * v.length];
  const rot = f0.rotation + roundDeg(v.rotate) * viewSense(view);
  const r1 = (rot * Math.PI) / 180;
  const back: FpModelPt = [c1[0] + Math.sin(r1) * (f0.d / 2), c1[1] - Math.cos(r1) * (f0.d / 2)];
  return placeFurniture(part, f0, back, rot, { rooms, faceSnap: false });
}

/** Tür/Fenster: Versatz (+ = nach rechts bzw. oben) und Pfeiler auf beiden Seiten, beschriftet nach Lage in der Ansicht */
export function openingDims(part: FpModel, wallId: string, t0: number, t: number, width: number, exclude: ReadonlySet<string>, view: ViewMap): DimField[] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const { horizontal, sign } = sideSense(view, unitOf(w.a, w.b));
  const pr = openingPiers(part, wallId, t, width, exclude);
  const out: DimField[] = [{ key: 'offset', unit: 'm', value: r3((t - t0) * sign) }];
  if (pr) {
    // Seite a liegt in der Ansicht links bzw. unten, wenn die Wand nach rechts bzw. oben zeigt
    const aSide = horizontal ? (sign > 0 ? 'left' : 'right') : sign > 0 ? 'below' : 'above';
    const bSide = horizontal ? (sign > 0 ? 'right' : 'left') : sign > 0 ? 'above' : 'below';
    const a: DimField = { key: 'pierA', unit: 'm', value: pr.left, side: aSide };
    const b: DimField = { key: 'pierB', unit: 'm', value: pr.right, side: bSide };
    out.push(...(sign > 0 ? [a, b] : [b, a]));
  }
  return out;
}
/** Tür/Fenster: Lage t aus einem Feld (vor dem Begrenzen) */
export function openingTFromDim(part: FpModel, wallId: string, t0: number, width: number, exclude: ReadonlySet<string>, view: ViewMap, key: DimKey, value: number): number | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const { sign } = sideSense(view, unitOf(w.a, w.b));
  if (key === 'offset') return t0 + value * sign;
  const pr = openingPiers(part, wallId, t0, width, exclude);
  if (!pr) return null;
  if (key === 'pierA') return pr.lo + value + width / 2;
  if (key === 'pierB') return pr.hi - value - width / 2;
  return null;
}
