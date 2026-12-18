// Anbindung der Zeichenwerkzeuge (planDraw.ts) an das Bauteilmodell (Dok. 57 E3): Fang der Zeichenpunkte und Knotengriffe,
// Wände aus fertigen Zügen (`wall.draw`, Teile auf bestehenden Wänden ausgeschnitten), Prüfung auf einer Kopie mit Grund der Ablehnung,
// Drehen einer Wand um ein Ende (`node.move` des anderen Endes). Reine Funktionen auf einem Teilstück (Modellrahmen).

import type { FpModel, FpModelPt, FpUnit, FpVariant } from './floorPlanDto';
import type { PlanOp } from './planEditTypes';
import { applyPlanOps } from './planEdit';
import { isEditableWall, MIN_CLEAR_M, toLocal, wallChain } from './planWall';
import { graphCapable, nodeLock, type TrimRange } from './planGraphOps';
import { graphAndFaces } from '../planGraph/faces';
import { hostOf, wallAxis } from '../planGraph/graph';
import { lastGraphFailure } from '../planGraph/sync';
import { closestOnSegment, gridStepFor, lineIntersect, snapAngle, snapPoint, SNAP_RADIUS_PX, type AngleCandidate, type SnapKind, type SnapPt, type SnapResult, type SnapSegment } from './planSnap';
import type { SnapGeom, SnapOpts } from './planSnapBind';
import { polar, segLen, trimSegment, MIN_PIECE_M, type DPt, type Seg } from './planDraw';
import { normDelta, rotatePoint } from './planRotate';
import type { RotateSubject } from './planRotateBind';

type P = [number, number];

/** Wandstärken zur Wahl beim Zeichnen (m): Ausbauwand, Mauerwerk 12,5 / 15 / 17,5 / 24 / 25 cm (Nutzer 16.12.2026: 11,5 cm durch 12,5 cm
 *  ersetzen, 15 und 25 cm dazu, dazu eine freie Eingabe, s. DRAW_THICKNESS_RANGE) */
export const DRAW_THICKNESSES = [0.1, 0.125, 0.15, 0.175, 0.24, 0.25] as const;
/** freie Eingabe der Wandstärke (m) */
export const DRAW_THICKNESS_RANGE = { min: 0.05, max: 0.5 } as const;
export const DEFAULT_DRAW_THICKNESS = 0.1;
/** Wandarten, die eine neue Wand nicht kreuzen darf (wie planGraph/ops.ts) */
const NO_CROSS: ReadonlySet<string> = new Set(['aussen', 'trenn', 'kern', 'schacht', 'bruestung']);
/** Knoten an diesen Wandarten gleiten nur längs der Fassade (wie planGraphOps.ts nodeLock); Kern- und Schachtknoten sind frei */
const FIXED_KINDS: ReadonlySet<string> = new Set(['aussen', 'bruestung']);
const MIN_JOINT_DEG = 15;

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const rp = (p: DPt): P => [r4(p[0]), r4(p[1])];
const dist = (a: DPt, b: DPt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unitOf = (a: DPt, b: DPt): P => { const l = dist(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const degOf = (a: DPt, b: DPt): number => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

const kindsOf = (o: SnapOpts): Set<SnapKind> => (o.free ? new Set() : new Set(o.objectOff ? [...o.kinds].filter((x) => x === 'grid') : o.kinds));

// ---- Teilstück unter dem Zeiger ----

/** Liegt q (Modellrahmen) in einem Raum des Teilstücks bzw. nahe einer seiner Wände? 2 = im Raum, 1 = nahe einer Wand, 0 = nein */
export function partHit(part: FpModel, units: readonly FpUnit[], q: DPt): 0 | 1 | 2 {
  const inRing = (L: readonly DPt[], p: DPt) => { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i]!, b = L[j]!; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  // Räume der Variante, die zu diesem Teilstück gehören (Schildpunkt eines seiner Räume liegt darin)
  for (const u of units) for (const r of u.rooms) {
    const L = r.polygon.map((p) => toLocal(part.frame, p));
    if (inRing(L, q) && part.rooms.some((x) => inRing(L, x.at))) return 2;
  }
  for (const w of part.walls) if (closestOnSegment(q, w.a, w.b).d <= w.thickness / 2 + 0.3) return 1;
  return 0;
}

// ---- Fang beim Zeichnen ----

export interface DrawSnapCtx {
  geom: SnapGeom;
  /** Hilfslinien (Modellrahmen dieses Teilstücks) */
  guides: readonly SnapSegment[];
  /** bisher gesetzte Punkte des Zugs (fangen als Endpunkte, ihre Abschnitte als Kanten) */
  pts: readonly DPt[];
  /** Bezugspunkt (letzter Punkt bzw. Startpunkt des Rechtecks); ohne ihn entfallen Lot, Winkel, Parallele */
  base: DPt | null;
  /** Richtung der Kante beim Rechteck (Tiefe quer dazu) */
  rectEdge?: readonly [DPt, DPt] | null;
}
/** Richtungen der Wände in 3 m um den Bezugspunkt (für „parallel/rechtwinklig“) */
function nearDirs(geom: SnapGeom, base: DPt, reach = 3): SnapPt[] {
  const out: P[] = [];
  for (const s of geom.segments) {
    if (s.role !== 'axis' || closestOnSegment(base, s.a, s.b).d > reach) continue;
    const u = unitOf(s.a, s.b);
    if (!out.some((d) => Math.abs(d[0] * u[1] - d[1] * u[0]) < 0.004)) out.push(u);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Richtung für „gerade zeichnen“ (Shift): Bezugsrichtungen sind der vorige Abschnitt, die Wand, an der der Bezugspunkt liegt, Wände in
 * 3 m Umkreis und die Gebäudeachsen; jeweils auch senkrecht dazu. Gewählt wird die dem Zeiger nächste (in dieser Reihenfolge bei
 * Gleichstand), Richtung zum Zeiger hin.
 */
export function orthoDir(ctx: Pick<DrawSnapCtx, 'geom' | 'pts'>, base: DPt, q: DPt): P | null {
  const v: P = [q[0] - base[0], q[1] - base[1]];
  const l = Math.hypot(v[0], v[1]);
  if (l < 1e-6) return null;
  const refs: P[] = [];
  const n = ctx.pts.length;
  if (n >= 2) refs.push(unitOf(ctx.pts[n - 2]!, ctx.pts[n - 1]!));
  // Wand am Bezugspunkt (Achse höchstens 25 cm entfernt: Punkt auf ihrer Fläche bzw. ihrem Ende)
  let host: { d: number; u: P } | null = null;
  for (const s of ctx.geom.segments) {
    if (s.role !== 'axis') continue;
    const d = closestOnSegment(base, s.a, s.b).d;
    if (d <= 0.25 && (!host || d < host.d)) host = { d, u: unitOf(s.a, s.b) };
  }
  if (host) refs.push(host.u);
  refs.push(...nearDirs(ctx.geom, base).map((d) => [d[0], d[1]] as P), [1, 0], [0, 1]);
  let best: { c: number; d: P } | null = null;
  for (const r of refs) {
    for (const d of [r, [-r[1], r[0]] as P]) {
      const c = Math.abs(d[0] * v[0] + d[1] * v[1]) / l;
      if (!best || c > best.c + 1e-9) best = { c, d: (d[0] * v[0] + d[1] * v[1] < 0 ? [-d[0], -d[1]] : [d[0], d[1]]) as P };
    }
  }
  return best?.d ?? null;
}

/**
 * Zeichenpunkt fangen: Endpunkte, Schnitt, Mitte, Lot vom letzten Punkt, Wandfläche, Fluchten, parallel/rechtwinklig zum letzten
 * Abschnitt und zu Wänden in der Nähe, Fassadenwinkel. Ohne Objektfang polar: Richtung frei auf 0,1°, Länge im Raster (62,5 mm,
 * wenn „Raster“ an ist) bzw. auf den Millimeter.
 */
export function snapDrawPoint(ctx: DrawSnapCtx, q: DPt, o: SnapOpts): SnapResult {
  const kinds = kindsOf(o);
  const grid = kinds.has('grid');
  kinds.delete('grid');
  const segs: SnapSegment[] = [...ctx.geom.segments, ...ctx.guides];
  for (let i = 1; i < ctx.pts.length; i++) segs.push({ a: ctx.pts[i - 1]!, b: ctx.pts[i]!, role: 'edge' });
  const base = ctx.base;
  const refDirs: SnapPt[] = [];
  const n = ctx.pts.length;
  if (n >= 2) refDirs.push(unitOf(ctx.pts[n - 2]!, ctx.pts[n - 1]!));
  if (base) refDirs.push(...nearDirs(ctx.geom, base));
  const none = (p: P): SnapResult => ({ point: p, delta: [p[0] - q[0], p[1] - q[1]], kind: grid ? 'grid' : null, handle: 0, marker: null, dir: null, guides: [] });
  // Rechtecktiefe: nur quer zur Kante
  if (ctx.rectEdge) {
    const [a, b] = ctx.rectEdge;
    const u = unitOf(a, b), nn: P = [-u[1], u[0]];
    const r = kinds.size ? snapPoint({ pointer: q, segments: segs, points: ctx.pts, kinds, scale: o.scale, radiusPx: o.radiusPx, constraint: { origin: b, dir: nn }, trackDirs: ctx.geom.trackDirs }) : null;
    if (r?.kind) return r;
    const t = (q[0] - b[0]) * nn[0] + (q[1] - b[1]) * nn[1];
    const step = grid ? gridStepFor(o.scale) : 0.001;
    const tt = Math.round(t / step) * step;
    return none([b[0] + nn[0] * tt, b[1] + nn[1] * tt]);
  }
  // Shift (Nutzerwunsch 22.11.): gerade bzw. rechtwinklig – Richtung nur parallel oder senkrecht zum vorigen Abschnitt, zur Wand am
  // Bezugspunkt (z. B. 90° zur Außenwand) bzw. zu Wänden in der Nähe und den Gebäudeachsen; auf dieser Geraden weiter Fang an
  // Wandflächen, Schnitten und Fluchten (ohne die Einschränkung „nur Raster“ der Umschalttaste anderswo)
  if (o.objectOff && base) {
    const dir = orthoDir(ctx, base, q);
    if (dir) {
      const all = new Set([...(o.free ? [] : o.kinds)].filter((k) => k !== 'grid'));
      const r = all.size ? snapPoint({ pointer: q, segments: segs, points: ctx.pts, kinds: all, scale: o.scale, radiusPx: o.radiusPx, constraint: { origin: base, dir }, trackDirs: ctx.geom.trackDirs }) : null;
      if (r?.kind) return { ...r, dir };
      const t = (q[0] - base[0]) * dir[0] + (q[1] - base[1]) * dir[1];
      const step = grid ? gridStepFor(o.scale) : 0.001;
      const tt = Math.round(t / step) * step;
      return { ...none([base[0] + dir[0] * tt, base[1] + dir[1] * tt]), dir };
    }
  }
  if (kinds.size) {
    const r = snapPoint({
      pointer: q, segments: segs, points: ctx.pts, kinds, scale: o.scale, radiusPx: o.radiusPx,
      base, refDirs, angles: { extraDeg: ctx.geom.facadeDeg }, trackDirs: ctx.geom.trackDirs, grid: null
    });
    if (r.kind) return r;
  }
  if (base) return none(polar(base, q, grid ? gridStepFor(o.scale) : 0.001));
  return none([Math.round(q[0] * 1000) / 1000, Math.round(q[1] * 1000) / 1000]);
}

// ---- Wände aus einem Zug ----

/**
 * `wall.draw`-Operationen eines fertigen Zugs: jeder Abschnitt ohne die Teile auf bestehenden Wänden (Rechteck an einer Wand), Stücke
 * unter 5 cm entfallen. Mit Tür: in das längste Stück (ab 1,4 m) – dort, wo es den Raum teilt, setzt der Graph sie hin.
 */
export function drawOps(part: FpModel, segs: readonly Seg[], thickness: number, idOf: (i: number) => string, door: boolean): PlanOp[] {
  const walls = part.walls.filter((w) => w.kind !== 'virtuell' && w.thickness > 0);
  const pieces: Seg[] = [];
  for (const s of segs) pieces.push(...trimSegment(s[0], s[1], thickness, walls));
  let doorAt = -1;
  if (door) pieces.forEach((s, i) => { if (segLen(s) >= 1.4 && (doorAt < 0 || segLen(s) > segLen(pieces[doorAt]!))) doorAt = i; });
  return pieces.filter((s) => segLen(s) >= MIN_PIECE_M).map((s, i) => ({
    op: 'wall.draw', id: idOf(i), a: rp(s[0]), b: rp(s[1]),
    ...(Math.abs(thickness - DEFAULT_DRAW_THICKNESS) > 1e-6 ? { thickness } : {}),
    ...(i === doorAt ? { door: true } : {})
  }));
}

// ---- Prüfung ----

/** Grund, warum eine Wand-Operation nicht greift (Schlüssel; die Oberfläche übersetzt) */
export type DrawReason = 'locked' | 'cross' | 'flat' | 'overlap' | 'short' | 'outside' | 'vanish' | 'sliver' | 'units' | 'fixed' | 'keepout' | 'opening' | 'split' | 'other';
export const DRAW_REASON_TEXT: Record<DrawReason, string> = {
  locked: 'Not available on this plan yet: the wall graph cannot represent its oblique corners.',
  cross: 'Crosses an exterior, party or core wall.',
  flat: 'Meets a wall at less than 15°.',
  overlap: 'Lies on an existing wall.',
  short: 'Too short.',
  outside: 'Outside of an apartment.',
  vanish: 'A room would disappear.',
  sliver: 'Would leave a sliver of less than 0.3 m².',
  units: 'Would join rooms of different apartments.',
  fixed: 'This end is fixed to a corner of the building or a fire wall.',
  keepout: 'The wall would cut into the stair, landing, lift or a shaft.',
  opening: 'A door or window is in the way.',
  split: 'Too close to the end of the wall to split it.',
  other: 'Not possible here.'
};

/** Strecken schneiden sich im Inneren der ersten (Enden ausgenommen, `tol` m) */
function crossesInside(a: DPt, b: DPt, c: DPt, d: DPt, tol = 0.02): boolean {
  const L = dist(a, b);
  const x = lineIntersect(a, [b[0] - a[0], b[1] - a[1]], c, [d[0] - c[0], d[1] - c[1]]);
  return !!x && x.s * L > tol && x.s * L < L - tol && x.r >= -1e-9 && x.r <= 1 + 1e-9;
}

/** geometrischer Grund für eine abgelehnte neue Wand (vor der Raumableitung), sonst null */
export function drawGeomReason(part: FpModel, a: DPt, b: DPt, thickness = DEFAULT_DRAW_THICKNESS): DrawReason | null {
  if (dist(a, b) < 0.1) return 'short';
  const u = unitOf(a, b);
  for (const w of part.walls) {
    if (w.kind === 'virtuell') continue;
    if (NO_CROSS.has(w.kind) && crossesInside(a, b, w.a, w.b)) return 'cross';
  }
  if (!trimSegment(a, b, thickness, part.walls.filter((w) => w.kind !== 'virtuell' && w.thickness > 0)).length) return 'overlap';
  const sinMin = Math.sin((MIN_JOINT_DEG * Math.PI) / 180);
  for (const e of [a, b]) for (const w of part.walls) {
    if (w.kind === 'virtuell' || !(w.thickness > 0)) continue;
    const c = closestOnSegment(e, w.a, w.b);
    if (c.d > w.thickness / 2 + 0.05) continue;
    const s = Math.abs(u[0] * unitOf(w.a, w.b)[1] - u[1] * unitOf(w.a, w.b)[0]);
    if (s < sinMin && s > Math.sin(Math.PI / 180)) return 'flat';
  }
  return null;
}

const reasonOfFailure = (why: string | null): DrawReason => {
  if (!why) return 'outside';
  if (why.startsWith('vanish')) return 'vanish';
  if (why.startsWith('sliver') || why.startsWith('noclear') || why.startsWith('pinched')) return 'sliver';
  if (why.startsWith('units')) return 'units';
  if (why === 'keepout') return 'keepout';
  if (why === 'opening' || why.startsWith('access')) return 'opening';
  if (why === 'split') return 'split';
  if (why.startsWith('fixed-')) return 'fixed';
  if (why === 'outside') return 'outside';
  return 'other';
};

/**
 * Operationen `add` nacheinander auf Ausgangsfassung + `ops` prüfen (eine Kopie, wie planEditor.push): je Operation null (greift) bzw.
 * der Grund. Abgelehnte zählen für die folgenden nicht. `skipped0` = übersprungene Operationen von `ops` allein (wenn bekannt).
 */
export function checkOps(base: FpVariant, ops: readonly PlanOp[], add: readonly PlanOp[], part: FpModel | null, skipped0?: number): (DrawReason | null)[] {
  drawWhy = null;
  if (!add.length) return [];
  const sk0 = skipped0 ?? applyPlanOps(base, ops).skipped;
  if (part && !graphCapable(part, base.units)) return add.map(() => 'locked');
  if (applyPlanOps(base, [...ops, ...add]).skipped === sk0) return add.map(() => null);
  const acc: PlanOp[] = [...ops];
  return add.map((op) => {
    const r = applyPlanOps(base, [...acc, op]);
    if (r.skipped === sk0) { acc.push(op); return null; }
    const why = lastGraphFailure;
    if (op.op === 'wall.draw' && part) {
      const geom = drawGeomReason(part, op.a, op.b, op.thickness);
      if (geom) return geom;
    }
    // Knoten an einer Außen-, Kern- oder Schachtwand: graphMoveNode lehnt ohne Raumableitung ab
    if (op.op === 'node.move' && !why) return 'fixed';
    if (drawWhy === null) drawWhy = why;
    return reasonOfFailure(why);
  });
}

/** Rohgrund des Wandgraphen zur ersten abgelehnten Operation der letzten `checkOps`-Prüfung (für den genauen Hinweistext, planGraph/reasons) */
export let drawWhy: string | null = null;

// ---- Knoten des Wandgraphen ----

/** Enden einer Wand im Wandgraphen (Achsknoten): Lage, verschiebbar, T-Stoß mit Achse der Trägerwand */
export interface WallEnd { p: P; movable: boolean; host: { A: P; B: P } | null; other: P }
export function wallEnds(part: FpModel, wallId: string): [WallEnd, WallEnd] | null {
  const { g } = graphAndFaces(part.walls as never);
  const w = g.walls.get(wallId);
  if (!w) return null;
  const end = (id: string, other: string): WallEnd => {
    const n = g.nodes.get(id)!;
    const at = [...g.walls.values()].filter((x) => x.a === id || x.b === id);
    const h = hostOf(g, id);
    const ax = h ? wallAxis(g, h) : null;
    // E3a: Knoten an einer gerade durchlaufenden Fassade gleiten längs der Fassade; Kern, Ecken des Baukörpers und Brandwände bleiben fest
    const lk = nodeLock(part, g, id);
    const slide = !ax && lk.slide ? { A: [lk.slide.p[0], lk.slide.p[1]] as P, B: [lk.slide.p[0] + lk.slide.d[0], lk.slide.p[1] + lk.slide.d[1]] as P } : null;
    const movable = lk.movable && (!!slide || !!ax || !at.some((x) => FIXED_KINDS.has(x.kind)));
    return { p: [n.p[0], n.p[1]], movable, host: ax ? { A: [ax.A[0], ax.A[1]], B: [ax.B[0], ax.B[1]] } : slide, other: [g.nodes.get(other)!.p[0], g.nodes.get(other)!.p[1]] };
  };
  return [end(w.a, w.b), end(w.b, w.a)];
}

/**
 * Wandende an einer Raumecke (Achspunkt der Raumfläche) für den Eckgriff: verglichen werden die Knoten des Wandgraphen, nicht die
 * Rohenden des Modells – eine Innenwand endet dort an der Fläche der Wand, auf die sie stößt (z. B. 17,5 cm vor der Fassadenachse), der
 * Knoten liegt auf der Achse (Nutzer 18.12.2026: „Raumecken lassen sich nicht zuverlässig verschieben“). Ein verschiebbares Ende geht vor.
 */
export function cornerEnd(part: FpModel, p: readonly number[], tol = 0.03): { wallId: string; end: WallEnd } | null {
  let best: { wallId: string; end: WallEnd } | null = null;
  const reach = Math.max(0.6, ...part.walls.map((w) => w.thickness)) + tol;
  for (const w of part.walls) {
    if (Math.min(Math.hypot(w.a[0] - p[0]!, w.a[1] - p[1]!), Math.hypot(w.b[0] - p[0]!, w.b[1] - p[1]!)) > reach) continue;
    const end = wallEnds(part, w.id)?.find((x) => Math.hypot(x.p[0] - p[0]!, x.p[1] - p[1]!) <= tol);
    if (end && (!best || (end.movable && !best.end.movable))) best = { wallId: w.id, end };
  }
  return best;
}

export interface NodeDragCtx { geom: SnapGeom; end: WallEnd; wallId: string }
/**
 * Knotengriff ziehen: Ziel gefangen wie ein Zeichenpunkt (Bezug = anderes Wandende: Lot, Winkel, parallel); ein T-Stoß gleitet nur längs
 * seiner Trägerwand. Ergebnis: `node.move` (null ohne Bewegung).
 */
export function snapNodeDrag(ctx: NodeDragCtx, q: DPt, o: SnapOpts): { op: PlanOp | null; snap: SnapResult; to: P } {
  const kinds = kindsOf(o);
  const grid = kinds.has('grid');
  kinds.delete('grid');
  const { end } = ctx;
  let snap: SnapResult | null = null;
  let to: P;
  if (end.host) {
    const d = unitOf(end.host.A, end.host.B);
    if (kinds.size) snap = snapPoint({ pointer: q, segments: ctx.geom.segments, kinds, scale: o.scale, radiusPx: o.radiusPx, base: end.other, refDirs: [], angles: { extraDeg: ctx.geom.facadeDeg }, constraint: { origin: end.host.A, dir: d }, trackDirs: ctx.geom.trackDirs });
    if (snap?.kind) to = snap.point;
    else {
      const step = grid ? gridStepFor(o.scale) : 0.001;
      const t = (q[0] - end.p[0]) * d[0] + (q[1] - end.p[1]) * d[1];
      const tt = Math.round(t / step) * step;
      to = [end.p[0] + d[0] * tt, end.p[1] + d[1] * tt];
    }
  } else {
    snap = snapDrawPoint({ geom: ctx.geom, guides: [], pts: [], base: end.other }, q, o);
    to = snap.point;
  }
  // nicht am eigenen Ausgangspunkt einrasten (dort enden die Nachbarwände noch): die Ecke bliebe stehen, obwohl gezogen
  // (Nutzer 18.12.2026: „Raumecken lassen sich nicht zuverlässig verschieben“) – dann wie ohne Fang
  if (snap?.kind && dist(to, end.p) < 1e-3 && dist(q, end.p) > 1e-3) {
    snap = null;
    const step = grid ? gridStepFor(o.scale) : 0.001;
    if (end.host) {
      const d = unitOf(end.host.A, end.host.B);
      const tt = Math.round(((q[0] - end.p[0]) * d[0] + (q[1] - end.p[1]) * d[1]) / step) * step;
      to = [end.p[0] + d[0] * tt, end.p[1] + d[1] * tt];
    } else to = [end.p[0] + Math.round((q[0] - end.p[0]) / step) * step, end.p[1] + Math.round((q[1] - end.p[1]) / step) * step];
  }
  const res = snap ?? { point: to, delta: [to[0] - q[0], to[1] - q[1]] as [number, number], kind: null, handle: 0, marker: null, dir: null, guides: [] };
  const t = rp(to);
  return { op: dist(t, end.p) < 5e-4 ? null : { op: 'node.move', id: ctx.wallId, p: rp(end.p), to: t }, snap: res, to: t };
}

/**
 * Ecke bzw. Wandende ziehen, ohne dass eine Wand schräg wird (Nutzer 11.12.2026: „manche Trennwände sind komplett geknickt statt
 * gerade. Das sollte niemals der Fall sein!“): stoßen am Knoten zwei rechtwinklige Wandrichtungen zusammen, wandert je Richtung eine
 * Wand parallel (wall.move um den Anteil des Zugs längs ihrer Normalen); eine feste Richtung (Außen-, Kernwand) nimmt keinen Anteil,
 * die Ecke gleitet an ihr entlang. Ein T-Stoß-Ende (gleitet auf seiner Wand) verschiebt die eigene Wand parallel. null, wenn der Knoten
 * nicht rechtwinklig ist (dann bleibt das freie Ziehen, node.move).
 */
export function orthoNodeOps(part: FpModel, wallId: string, end: WallEnd, to: P): PlanOp[] | null {
  const p = end.p;
  const d: P = [to[0] - p[0], to[1] - p[1]];
  const dirOf = (w: { a: FpModelPt; b: FpModelPt }): P | null => { const ex = w.b[0] - w.a[0], ey = w.b[1] - w.a[1], l = Math.hypot(ex, ey); return l > 1e-6 ? [ex / l, ey / l] : null; };
  const par = (u: P, v: P): boolean => Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.02;
  const perp = (u: P, v: P): boolean => Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.02;
  const own = part.walls.find((w) => w.id === wallId);
  const ud = own ? dirOf(own) : null;
  if (!own || !ud) return null;
  const moveOf = (id: string, u: P): PlanOp | null => {
    const delta = Math.round((d[0] * -u[1] + d[1] * u[0]) * 10000) / 10000;
    if (Math.abs(delta) < 5e-4) return null;
    const line = !wallChain(part, id) && !!wallChain(part, id, { line: true });
    if (!line && !wallChain(part, id)) return null;
    return { op: 'wall.move', id, delta, ...(line ? { line: true } : {}) };
  };
  if (end.host) {
    const hd = unitOf(end.host.A, end.host.B);
    if (!perp(ud, hd)) return null;
    const o = moveOf(wallId, ud);
    return o ? [o] : [];
  }
  const at = part.walls.filter((w) => Math.hypot(w.a[0] - p[0], w.a[1] - p[1]) < 0.02 || Math.hypot(w.b[0] - p[0], w.b[1] - p[1]) < 0.02);
  const groups: { u: P; walls: typeof at }[] = [];
  for (const w of at) {
    const u = dirOf(w);
    if (!u) continue;
    const g = groups.find((x) => par(x.u, u));
    if (g) g.walls.push(w); else groups.push({ u, walls: [w] });
  }
  if (groups.length !== 2 || !perp(groups[0]!.u, groups[1]!.u)) return null;
  const ops: PlanOp[] = [];
  for (const g of groups) {
    // die gegriffene Wand zuerst, sonst eine verschiebbare der Richtung; ohne verschiebbare Wand bleibt diese Richtung stehen
    const cands = [...g.walls].sort((x, y) => (x.id === wallId ? -1 : y.id === wallId ? 1 : 0)).filter((w) => isEditableWall(w) && w.kind !== 'kern');
    // Kernwände wandern beim Eckziehen nicht mit (Kerne in allen Geschossen gleich, CLAUDE.md): die Ecke gleitet an ihnen entlang
    for (const w of cands) { const o = moveOf(w.id, dirOf(w)!); if (o) { ops.push(o); break; } }
  }
  return ops;
}

// ---- Wand kürzen bzw. verlängern (Endgriff längs der Achse, `wall.trim`) ----

/** Band um die Wandachse (px), in dem ein gezogener Endgriff die Wand kürzt bzw. verlängert statt das Ende frei zu verschieben */
export const TRIM_BAND_PX = 12;
/** Rauten (Anschlüsse) fangen weiter als andere Haltepunkte: Kürzen bis zum Anschluss ist der häufigste Fall */
const JOINT_SNAP_FACTOR = 1.6;

/** Liegt der Zeiger im Band um die (verlängerte) Achse der Wand? `range` aus wallTrimRange, `scale` Modellmeter je Pixel */
export function inTrimBand(range: Pick<TrimRange, 'keep' | 'dir'>, q: DPt, scale: number): boolean {
  const v: P = [q[0] - range.keep[0], q[1] - range.keep[1]];
  return Math.abs(v[0] * range.dir[1] - v[1] * range.dir[0]) <= TRIM_BAND_PX * scale;
}

/** halbe Stärke der Wand, an der ein gekürztes Ende anschließt (Annahme: Trennwand 25 cm; Innenwände sind dünner – dann bleibt mehr Luft) */
const TRIM_HOST_HALF_M = 0.125;
export interface TrimDragCtx { wallId: string; end: 'a' | 'b'; range: TrimRange }
/**
 * Endgriff längs der Achse ziehen: Länge = Lage des Zeigers auf der Achse ab dem stehen bleibenden Ende, begrenzt auf den Spielraum
 * (planGraphOps.ts wallTrimRange); Fang an Rauten (bevorzugt), an der nächsten Wand und am bisherigen Ende, sonst Raster bzw. mm.
 * Ergebnis: `wall.trim` (null ohne Änderung).
 */
export function snapWallTrim(ctx: TrimDragCtx, q: DPt, o: SnapOpts): { op: PlanOp | null; snap: SnapResult; to: P; len: number } {
  const { range } = ctx;
  const kinds = kindsOf(o);
  const at = (s: number): P => [range.keep[0] + range.dir[0] * s, range.keep[1] + range.dir[1] * s];
  const s0 = (q[0] - range.keep[0]) * range.dir[0] + (q[1] - range.keep[1]) * range.dir[1];
  const clamp = (s: number) => Math.max(range.min, Math.min(range.max, s));
  let len = clamp(s0);
  let snap: SnapResult | null = null;
  if (kinds.has('endpoint')) {
    const r = (o.radiusPx ?? SNAP_RADIUS_PX) * o.scale;
    let best: { d: number; stop: TrimRange['stops'][number] } | null = null;
    for (const st of range.stops) {
      if (st.len < range.min - 1e-6 || st.len > range.max + 1e-6) continue;
      // Rauten wiegen leichter: bei gleichem Abstand gewinnen sie, und sie fangen von weiter her
      const d = Math.abs(st.len - s0) / (st.kind === 'joint' ? JOINT_SNAP_FACTOR : 1);
      if (d <= r && (!best || d < best.d)) best = { d, stop: st };
    }
    if (best) {
      len = best.stop.len;
      const p = at(len);
      snap = { point: p, delta: [p[0] - q[0], p[1] - q[1]], kind: 'endpoint', handle: 0, marker: [best.stop.p[0], best.stop.p[1]], dir: null, guides: [] };
    }
  }
  if (!snap) {
    const step = kinds.has('grid') ? gridStepFor(o.scale) : 0.001;
    len = clamp(Math.round(len / step) * step);
    const p = at(len);
    snap = { point: p, delta: [p[0] - q[0], p[1] - q[1]], kind: kinds.has('grid') ? 'grid' : null, handle: 0, marker: null, dir: null, guides: [] };
  }
  // kein Spalt schmaler als die Mindestlichte zur Wand, an der das Ende anschließt bzw. anschließen würde (Nutzermeldung 22.11.: 12,5 cm
  // zur Trennwand ließen eine Nische ohne Raum zurück): ganz anschließen oder die Lichte freihalten. Nur beim Ziehen – gespeicherte
  // Operationen rechnen unverändert
  const reach = !range.free ? range.len : range.stops.find((st) => st.kind === 'wall')?.len;
  // gezielt bis an eine Raute (Anschluss einer Querwand) gekürzt: die Öffnung dahinter ist gewollt (Abstellraum zur Wohnküche öffnen)
  const atJoint = range.stops.some((st) => st.kind === 'joint' && Math.abs(st.len - len) < 1e-3);
  if (reach !== undefined && !atJoint) {
    const gapMin = MIN_CLEAR_M + TRIM_HOST_HALF_M;
    const gap = reach - len;
    if (gap > 1e-3 && gap < gapMin) {
      len = Math.max(range.min, Math.min(range.max, gap < gapMin / 2 ? reach : reach - gapMin));
      const p = at(len);
      snap = { point: p, delta: [p[0] - q[0], p[1] - q[1]], kind: 'endpoint', handle: 0, marker: null, dir: null, guides: [] };
    }
  }
  const L = r4(len);
  return { op: Math.abs(L - range.len) < 5e-4 ? null : { op: 'wall.trim', id: ctx.wallId, end: ctx.end, len: L }, snap, to: rp(at(len)), len: L };
}

// ---- Wand drehen ----

/** Wände in dieser Entfernung vom Drehpunkt bzw. freien Ende zählen für den Winkelfang (m) */
export const WALL_ROTATE_REACH_M = 4;

/**
 * Drehen einer Wand um eines ihrer Enden (`pivotEnd` 0 = Anfang, 1 = Ende im Graphen): das andere Ende wandert als `node.move`
 * auf dem Kreis um den Drehpunkt; ist es ein T-Stoß, gleitet es auf seiner Trägerwand (Schnitt des gedrehten Strahls mit ihr).
 * Winkelfang: parallel bzw. rechtwinklig zu Wänden in Reichweite, Fassadenwinkel. null, wenn das freie Ende fest ist.
 */
export function wallRotateSubject(part: FpModel, wallId: string, pivotEnd: 0 | 1): RotateSubject | null {
  const ends = wallEnds(part, wallId);
  if (!ends) return null;
  const pivot = ends[pivotEnd].p, free = ends[1 - pivotEnd]!;
  if (!free.movable) return null;
  const base = degOf(pivot, free.p);
  const L = dist(pivot, free.p);
  return {
    center: pivot,
    base,
    period: 90,
    fixedPivot: true,
    candidates: () => {
      const out: AngleCandidate[] = [];
      for (const w of part.walls) {
        if (w.id === wallId || w.kind === 'virtuell' || dist(w.a, w.b) < 1e-6) continue;
        // Wände, die am freien Ende hängen, drehen mit – als Bezug taugen sie nicht
        if (Math.min(dist(w.a, free.p), dist(w.b, free.p)) < w.thickness / 2 + 0.2) continue;
        const d = Math.min(closestOnSegment(pivot, w.a, w.b).d, closestOnSegment(free.p, w.a, w.b).d) - w.thickness / 2;
        if (d > WALL_ROTATE_REACH_M) continue;
        out.push({ deg: degOf(w.a, w.b), kind: w.kind === 'aussen' ? 'angle' : 'parallel', ref: { a: w.a, b: w.b } });
      }
      return out;
    },
    endAt,
    op: (delta) => {
      if (Math.abs(normDelta(delta)) < 1e-6) return null;
      const to = endAt(delta);
      return to ? { op: 'node.move', id: wallId, p: rp(free.p), to: rp(to) } : null;
    },
    swap: () => wallRotateSubject(part, wallId, pivotEnd === 0 ? 1 : 0)
  };
  function endAt(delta: number): P | null {
      const q = rotatePoint(free.p, pivot, delta);
      if (!free.host) return [q[0], q[1]];
      const x = lineIntersect(pivot, [q[0] - pivot[0], q[1] - pivot[1]], free.host.A, [free.host.B[0] - free.host.A[0], free.host.B[1] - free.host.A[1]]);
      // Schnitt vor dem Drehpunkt, auf der Trägerwand und nicht beliebig weit weg
      if (!x || x.s <= 0 || x.r < 0 || x.r > 1 || x.s * L > L + 20) return null;
      return [x.x[0], x.x[1]];
  }
}

/** Winkelfang für eine Wand (Kanten in beiden Richtungen: parallel oder rechtwinklig) */
export const wallAngleSnap = (cands: readonly AngleCandidate[], kinds: ReadonlySet<SnapKind>) => (d: number) => snapAngle(d, cands, { kinds, period: 90 });

/** Grund der zuletzt im Graphen abgelehnten Operation (gleich nach der Rechnung lesen, z. B. nach der Vorschau) */
export function lastReason(op: PlanOp, part: FpModel | null, base?: FpVariant): DrawReason {
  if (part && base && !graphCapable(part, base.units)) return 'locked';
  const why = lastGraphFailure;
  if (op.op === 'wall.draw' && part) return drawGeomReason(part, op.a, op.b, op.thickness) ?? reasonOfFailure(why);
  if ((op.op === 'node.move' || op.op === 'nodes.move') && !why) return 'fixed';
  return reasonOfFailure(why);
}
