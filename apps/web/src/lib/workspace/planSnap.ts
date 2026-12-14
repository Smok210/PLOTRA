// Fang-Baustein des Grundriss-Editors (Dok. 57 E1): rein geometrisch, ohne Svelte und ohne Bauteilmodell – die Aufrufer
// (planSnapBind.ts, später Wandgraph E2 und Zeichenwerkzeuge E3) übergeben Zeiger, Kandidatengeometrie, aktive Fangarten und
// Maßstab; zurück kommen der gefangene Punkt (bzw. die Verschiebung), die Fangart, eine Richtung und Hilfslinien.
//
// Fangarten (Reihenfolge = Priorität): Endpunkt, Schnittpunkt, Mittelpunkt, Lot, Wandfläche, Flucht/Verlängerung,
// Parallel/rechtwinklig zur Bezugswand, Fassadenwinkel (und rechtwinklig dazu), 15°-Schritte (Option, Standard aus – Winkel sind
// sonst frei, Nutzer 18.11.), Raster. Punkt- und Linienfänge greifen nur
// innerhalb des Fangradius (Bildschirmpixel × Maßstab), das Raster gilt immer (Rückfall). Zwei Spurlinien nahe am Zeiger
// (z. B. Flucht + Winkel) fangen in ihrem Schnitt.
//
// Zwangsführung (`constraint`): das Objekt bewegt sich nur auf einer Geraden (Wand senkrecht zu sich, Tür längs ihrer Wand).
// Punkte werden dann auf die Gerade gelotet (Abstand längs der Geraden), Linien mit ihr geschnitten.
// Griffe (`handles`): mehrere Bezugspunkte des gezogenen Objekts (Achse und Flächen einer Wand, Ecken eines Möbels); gefangen wird
// der Griff, der am besten passt, und das ganze Objekt um dieselbe Verschiebung bewegt.

export type SnapPt = readonly [number, number];

/** Rasterstufen (m): Baurichtmaß 6,25 cm, beim Hineinzoomen feiner bis 1 mm (CAD-Genauigkeit, Nutzer 14.12.2026) */
export const GRID_STEPS_M: readonly number[] = [0.0625, 0.01, 0.005, 0.001];
/** kleinster Rasterschritt, der am Bildschirm noch mindestens so viele Pixel misst */
export const GRID_MIN_PX = 5;
/**
 * Rasterschritt für den Maßstab `scale` (m je Bildschirmpixel): 6,25 cm, solange ein feinerer Schritt keine 5 px misst – im
 * üblichen Ausschnitt also wie bisher; erst stark vergrößert (Bildbreite unter ~2 m) rastet das Raster auf 1 cm, 5 mm und 1 mm.
 */
export function gridStepFor(scale: number): number {
  let step = GRID_STEPS_M[0]!;
  if (!(scale > 0)) return step;
  for (const s of GRID_STEPS_M) if (s / scale >= GRID_MIN_PX) step = s;
  return step;
}
export type SnapKind = 'endpoint' | 'intersection' | 'midpoint' | 'perpendicular' | 'face' | 'extension' | 'parallel' | 'angle' | 'step15' | 'grid';

/** alle Fangarten in Prioritätsfolge (höchste zuerst) */
export const SNAP_KINDS: readonly SnapKind[] = ['endpoint', 'intersection', 'midpoint', 'perpendicular', 'face', 'extension', 'parallel', 'angle', 'step15', 'grid'];
const RANK: Record<SnapKind, number> = Object.fromEntries(SNAP_KINDS.map((k, i) => [k, i])) as Record<SnapKind, number>;

/** Strecke der Kandidatengeometrie; `role` face = Raumkante/Wandfläche (für den Flächenfang), axis = Wandachse */
export interface SnapSegment { a: SnapPt; b: SnapPt; role?: 'axis' | 'face' | 'edge'; id?: string }
/** gestrichelte Hilfslinie */
export interface SnapGuide { a: SnapPt; b: SnapPt; kind: SnapKind }
export interface SnapConstraint {
  /** Punkt auf der Führungsgeraden */
  origin: SnapPt;
  /** Richtung der Führungsgeraden (wird normiert) */
  dir: SnapPt;
  /** Punkte weiter als `reach` quer zur Geraden zählen nicht (m; Standard unbegrenzt) */
  reach?: number;
}
export interface SnapInput {
  /** Zeiger (bzw. Bezugspunkt des gezogenen Objekts) im Rahmen der Geometrie, m */
  pointer: SnapPt;
  segments: readonly SnapSegment[];
  /** zusätzliche Punkte (fangen als Endpunkt) */
  points?: readonly SnapPt[];
  kinds: ReadonlySet<SnapKind>;
  /** m je Bildschirmpixel */
  scale: number;
  /** Fangradius in Bildschirmpixeln (Standard SNAP_RADIUS_PX) */
  radiusPx?: number;
  /** Bezugspunkt für Lot, Winkel und Parallele (Startpunkt einer Linie); ohne ihn entfallen diese Fänge */
  base?: SnapPt | null;
  /** Bezugsrichtungen (Einheitsvektoren) für Parallel/rechtwinklig, z. B. die Bezugswand */
  refDirs?: readonly SnapPt[];
  /** Winkel: Schrittweite (Grad, Standard 15) und zusätzliche Winkel (Fassadenwinkel des Abschnitts, Grad, mod 180) */
  angles?: { stepDeg?: number; extraDeg?: readonly number[] };
  /** Richtungen der Fluchtlinien durch Endpunkte (Einheitsvektoren; Standard die Rahmenachsen) */
  trackDirs?: readonly SnapPt[];
  /** Fluchtlinien nur von Endpunkten bzw. Strecken bis zu dieser Entfernung (m, Standard 6) */
  trackReach?: number;
  /** Raster: Schrittweite (m), Ursprung und Richtung der ersten Achse */
  grid?: { step: number; origin?: SnapPt; dir?: SnapPt } | null;
  /** nur dieser Griff fängt am Raster (Standard 0) */
  gridHandle?: number;
  constraint?: SnapConstraint | null;
  /** Versätze der Griffe gegen den Zeiger (Standard [[0, 0]]) */
  handles?: readonly SnapPt[];
}
export interface SnapResult {
  /** gefangener Zeiger (Zeiger + delta) */
  point: [number, number];
  delta: [number, number];
  kind: SnapKind | null;
  /** Griff, der gefangen hat */
  handle: number;
  /** wo das Fangsymbol steht (gefangener Griff); null ohne Fang oder beim Raster */
  marker: [number, number] | null;
  /** Richtung der Spurlinie (Winkel, Parallele, Flucht), sonst null */
  dir: [number, number] | null;
  guides: SnapGuide[];
}

export const SNAP_RADIUS_PX = 10;
/** freie Winkel: auf 0,1° (Nutzer 18.11.2026) */
export const roundDeg = (d: number): number => Math.round(d * 10) / 10;
export const SNAP_TRACK_M = 6;

type P = [number, number];
const sub = (a: SnapPt, b: SnapPt): P => [a[0] - b[0], a[1] - b[1]];
const add = (a: SnapPt, b: SnapPt): P => [a[0] + b[0], a[1] + b[1]];
const mul = (a: SnapPt, k: number): P => [a[0] * k, a[1] * k];
const dot = (a: SnapPt, b: SnapPt): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: SnapPt, b: SnapPt): number => a[0] * b[1] - a[1] * b[0];
const len = (a: SnapPt): number => Math.hypot(a[0], a[1]);
const dist = (a: SnapPt, b: SnapPt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = (a: SnapPt): P => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0]; };
const perp = (a: SnapPt): P => [-a[1], a[0]];
const degDir = (deg: number): P => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];

/** nächster Punkt auf der Strecke a–b und Lage (0..1) */
export function closestOnSegment(p: SnapPt, a: SnapPt, b: SnapPt): { q: P; k: number; d: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const k = l2 > 1e-18 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  const q = add(a, mul(ab, k));
  return { q, k, d: dist(p, q) };
}
/** Schnitt der Geraden p + s·u und q + r·v (null bei parallelen) mit s und r */
export function lineIntersect(p: SnapPt, u: SnapPt, q: SnapPt, v: SnapPt): { x: P; s: number; r: number } | null {
  const det = cross(u, v);
  if (Math.abs(det) < 1e-9 * (len(u) * len(v) || 1)) return null;
  const w = sub(q, p);
  const s = cross(w, v) / det, r = cross(w, u) / det;
  return { x: add(p, mul(u, s)), s, r };
}

/** Spurlinie: unendliche Gerade mit Fangart und Ankerpunkt (Beginn der Hilfslinie) */
interface Track { p: P; dir: P; kind: SnapKind; anchor: P; bias: number }
/** Kandidat eines Griffs */
interface Cand { kind: SnapKind; target: P; d: number; guides: SnapGuide[]; dir: P | null; pair: boolean; bias: number }

const better = (a: Cand, b: Cand | null): boolean => {
  if (!b) return true;
  if (RANK[a.kind] !== RANK[b.kind]) return RANK[a.kind] < RANK[b.kind];
  if (a.pair !== b.pair) return a.pair;
  return a.d * a.bias < b.d * b.bias;
};

/** Spurlinien: Verlängerungen der Strecken, Fluchten durch Endpunkte, Winkel und Parallelen vom Bezugspunkt */
function tracks(inp: SnapInput, H: SnapPt): Track[] {
  const out: Track[] = [];
  const k = inp.kinds;
  const reach = inp.trackReach ?? SNAP_TRACK_M;
  if (k.has('extension')) {
    for (const s of inp.segments) {
      const ab = sub(s.b, s.a);
      const l = len(ab);
      if (l < 1e-6) continue;
      const u = mul(ab, 1 / l);
      const t = dot(sub(H, s.a), u);
      // nur jenseits der Enden (auf der Strecke selbst fängt Fläche bzw. nichts) und in Reichweite
      if (t >= -1e-6 && t <= l + 1e-6) continue;
      const beyond = t < 0 ? -t : t - l;
      if (beyond > reach) continue;
      const end: P = t < 0 ? [s.a[0], s.a[1]] : [s.b[0], s.b[1]];
      out.push({ p: end, dir: u, kind: 'extension', anchor: end, bias: 1 });
    }
    const dirs = inp.trackDirs ?? [[1, 0], [0, 1]];
    const ends = endpoints(inp);
    for (const e of ends) {
      if (dist(e, H) > reach || dist(e, H) < 1e-6) continue;
      for (const d of dirs) out.push({ p: [e[0], e[1]], dir: unit(d), kind: 'extension', anchor: [e[0], e[1]], bias: 1.05 });
    }
  }
  const base = inp.base;
  if (base) {
    const b: P = [base[0], base[1]];
    if (k.has('parallel')) for (const d of inp.refDirs ?? []) {
      const u = unit(d);
      out.push({ p: b, dir: u, kind: 'parallel', anchor: b, bias: 1 }, { p: b, dir: perp(u), kind: 'parallel', anchor: b, bias: 1 });
    }
    // Fassadenwinkel (schiefe Gebäude) und rechtwinklig dazu
    if (k.has('angle')) for (const a of inp.angles?.extraDeg ?? []) out.push({ p: b, dir: degDir(a), kind: 'angle', anchor: b, bias: 1 }, { p: b, dir: degDir(a + 90), kind: 'angle', anchor: b, bias: 1 });
    // festes Winkelraster (Option)
    if (k.has('step15')) {
      const step = inp.angles?.stepDeg ?? 15;
      for (let a = 0; a < 180 - 1e-9; a += step) out.push({ p: b, dir: degDir(a), kind: 'step15', anchor: b, bias: 1 });
    }
  }
  return out;
}

function endpoints(inp: SnapInput): P[] {
  const out: P[] = [];
  for (const s of inp.segments) out.push([s.a[0], s.a[1]], [s.b[0], s.b[1]]);
  for (const p of inp.points ?? []) out.push([p[0], p[1]]);
  return out;
}

/** Kandidaten eines Griffs H ohne Zwangsführung */
function freeCands(inp: SnapInput, H: SnapPt, r: number): Cand[] {
  const k = inp.kinds;
  const out: Cand[] = [];
  const near = inp.segments.filter((s) => closestOnSegment(H, s.a, s.b).d <= r);
  if (k.has('endpoint')) for (const e of endpoints(inp)) {
    const d = dist(e, H);
    if (d <= r) out.push({ kind: 'endpoint', target: e, d, guides: [], dir: null, pair: false, bias: 1 });
  }
  if (k.has('midpoint')) for (const s of near) {
    const m: P = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    const d = dist(m, H);
    if (d <= r) out.push({ kind: 'midpoint', target: m, d, guides: [], dir: null, pair: false, bias: 1 });
  }
  if (k.has('intersection')) for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
    const s = near[i]!, t = near[j]!;
    const x = lineIntersect(s.a, sub(s.b, s.a), t.a, sub(t.b, t.a));
    if (!x || x.s < -1e-6 || x.s > 1 + 1e-6 || x.r < -1e-6 || x.r > 1 + 1e-6) continue;
    const d = dist(x.x, H);
    if (d <= r) out.push({ kind: 'intersection', target: x.x, d, guides: [], dir: null, pair: false, bias: 1 });
  }
  if (k.has('perpendicular') && inp.base) for (const s of inp.segments) {
    const ab = sub(s.b, s.a);
    const l2 = dot(ab, ab);
    if (l2 < 1e-12) continue;
    const kk = dot(sub(inp.base, s.a), ab) / l2;
    if (kk < -1e-6 || kk > 1 + 1e-6) continue;
    const foot = add(s.a, mul(ab, kk));
    const d = dist(foot, H);
    if (d <= r && dist(foot, inp.base) > 1e-6) out.push({ kind: 'perpendicular', target: foot, d, guides: [{ a: [inp.base[0], inp.base[1]], b: foot, kind: 'perpendicular' }], dir: unit(ab), pair: false, bias: 1 });
  }
  if (k.has('face')) for (const s of near) {
    if (s.role !== 'face' && s.role !== 'edge') continue;
    const c = closestOnSegment(H, s.a, s.b);
    out.push({ kind: 'face', target: c.q, d: c.d, guides: [], dir: unit(sub(s.b, s.a)), pair: false, bias: 1 });
  }
  // Spurlinien: einzeln und paarweise geschnitten
  const tr = tracks(inp, H).map((t) => ({ t, foot: add(t.p, mul(t.dir, dot(sub(H, t.p), t.dir))) })).filter((x) => dist(x.foot, H) <= r);
  for (const { t, foot } of tr) out.push({ kind: t.kind, target: foot, d: dist(foot, H), guides: [{ a: t.anchor, b: foot, kind: t.kind }], dir: t.dir, pair: false, bias: t.bias });
  const lim = Math.min(tr.length, 40);
  for (let i = 0; i < lim; i++) for (let j = i + 1; j < lim; j++) {
    const a = tr[i]!.t, b = tr[j]!.t;
    if (Math.abs(cross(a.dir, b.dir)) < 0.05) continue;
    const x = lineIntersect(a.p, a.dir, b.p, b.dir);
    if (!x) continue;
    const d = dist(x.x, H);
    if (d > r) continue;
    const kind = RANK[a.kind] <= RANK[b.kind] ? a.kind : b.kind;
    out.push({ kind, target: x.x, d, guides: [{ a: a.anchor, b: x.x, kind: a.kind }, { a: b.anchor, b: x.x, kind: b.kind }], dir: null, pair: true, bias: Math.min(a.bias, b.bias) });
  }
  return out;
}

/** Kandidaten eines Griffs H auf der Führungsgeraden H + s·c */
function constrainedCands(inp: SnapInput, H: SnapPt, c: P, r: number): Cand[] {
  const k = inp.kinds;
  const reach = inp.constraint?.reach ?? Infinity;
  const out: Cand[] = [];
  const onLine = (p: SnapPt): { T: P; along: number; lateral: number } => {
    const s = dot(sub(p, H), c);
    return { T: add(H, mul(c, s)), along: Math.abs(s), lateral: Math.abs(cross(c, sub(p, H))) };
  };
  const pointCand = (kind: SnapKind, p: SnapPt) => {
    const o = onLine(p);
    if (o.along > r || o.lateral > reach) return;
    out.push({ kind, target: o.T, d: o.along, guides: o.lateral > 1e-4 ? [{ a: [p[0], p[1]], b: o.T, kind }] : [], dir: null, pair: false, bias: 1 });
  };
  if (k.has('endpoint')) for (const e of endpoints(inp)) pointCand('endpoint', e);
  if (k.has('midpoint')) for (const s of inp.segments) pointCand('midpoint', [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]);
  // Schnitt der Führungsgeraden mit Strecken (auf der Strecke: Schnittpunkt; jenseits ihrer Enden: Flucht)
  for (const s of inp.segments) {
    const ab = sub(s.b, s.a);
    const l = len(ab);
    if (l < 1e-6) continue;
    const x = lineIntersect(H, c, s.a, ab);
    if (!x || Math.abs(x.s) > r) continue;
    const onSeg = x.r >= -1e-6 && x.r <= 1 + 1e-6;
    if (onSeg && k.has('intersection')) out.push({ kind: 'intersection', target: x.x, d: Math.abs(x.s), guides: [], dir: null, pair: false, bias: 1 });
    else if (!onSeg && k.has('extension')) {
      const end: P = x.r < 0 ? [s.a[0], s.a[1]] : [s.b[0], s.b[1]];
      const beyond = (x.r < 0 ? -x.r : x.r - 1) * l;
      if (beyond <= (inp.trackReach ?? SNAP_TRACK_M) && beyond <= reach) out.push({ kind: 'extension', target: x.x, d: Math.abs(x.s), guides: [{ a: end, b: x.x, kind: 'extension' }], dir: unit(ab), pair: false, bias: 1 });
    }
  }
  if (k.has('perpendicular') && inp.base) pointCand('perpendicular', inp.base);
  // Winkel und Parallele vom Bezugspunkt: Schnitt mit der Führungsgeraden
  for (const t of tracks({ ...inp, kinds: new Set([...k].filter((x) => x === 'angle' || x === 'step15' || x === 'parallel')) }, H)) {
    const x = lineIntersect(H, c, t.p, t.dir);
    if (!x || Math.abs(x.s) > r) continue;
    out.push({ kind: t.kind, target: x.x, d: Math.abs(x.s), guides: [{ a: t.anchor, b: x.x, kind: t.kind }], dir: t.dir, pair: false, bias: t.bias });
  }
  return out;
}

/** Rasterpunkt für den Griff H (mit Zwangsführung nur längs der Geraden) */
function gridTarget(inp: SnapInput, H: SnapPt, c: P | null): P | null {
  const g = inp.grid;
  if (!g || !(g.step > 0) || !inp.kinds.has('grid')) return null;
  const o = g.origin ?? [0, 0];
  if (c) {
    const s = dot(sub(H, o), c);
    return add(H, mul(c, Math.round(s / g.step) * g.step - s));
  }
  const u = unit(g.dir ?? [1, 0]), v = perp(u);
  const rel = sub(H, o);
  const a = Math.round(dot(rel, u) / g.step) * g.step, b = Math.round(dot(rel, v) / g.step) * g.step;
  return add(o, add(mul(u, a), mul(v, b)));
}

/** Fangen: bester Kandidat über alle Griffe; ohne Treffer und ohne Raster bleibt der Zeiger */
export function snapPoint(inp: SnapInput): SnapResult {
  const ptr: P = [inp.pointer[0], inp.pointer[1]];
  const none: SnapResult = { point: ptr, delta: [0, 0], kind: null, handle: 0, marker: null, dir: null, guides: [] };
  if (!inp.kinds.size || !(inp.scale > 0)) return none;
  const r = (inp.radiusPx ?? SNAP_RADIUS_PX) * inp.scale;
  const handles = inp.handles?.length ? inp.handles : [[0, 0] as const];
  const c = inp.constraint ? unit(inp.constraint.dir) : null;
  // Zeiger auf die Führungsgerade legen
  const P0: P = c && inp.constraint ? add(inp.constraint.origin, mul(c, dot(sub(ptr, inp.constraint.origin), c))) : ptr;
  let best: (Cand & { h: number; H: P }) | null = null;
  handles.forEach((off, h) => {
    const H = add(P0, off);
    for (const cand of c ? constrainedCands(inp, H, c, r) : freeCands(inp, H, r)) if (better(cand, best)) best = { ...cand, h, H };
  });
  const b = best as (Cand & { h: number; H: P }) | null;
  if (b) {
    const delta = sub(b.target, b.H);
    const point = add(P0, delta);
    return { point, delta: sub(point, ptr), kind: b.kind, handle: b.h, marker: b.target, dir: b.dir, guides: b.guides };
  }
  const gh = Math.min(inp.gridHandle ?? 0, handles.length - 1);
  const H = add(P0, handles[gh]!);
  const gt = gridTarget(inp, H, c);
  if (gt) {
    const point = add(P0, sub(gt, H));
    return { point, delta: sub(point, ptr), kind: 'grid', handle: gh, marker: null, dir: null, guides: [] };
  }
  return { ...none, point: P0, delta: sub(P0, ptr) };
}

/** Richtung fangen (Grad, mod 180): Bezugsrichtungen (parallel/rechtwinklig), Fassadenwinkel, 15°-Schritte (nur mit 'step15'); sonst frei auf 0,1° */
export function snapDirection(deg: number, opts: { kinds: ReadonlySet<SnapKind>; stepDeg?: number; extraDeg?: readonly number[]; refDeg?: readonly number[]; tolDeg?: number }): { deg: number; kind: SnapKind | null } {
  const tol = opts.tolDeg ?? 4;
  const diff = (a: number, b: number) => { const d = (((a - b) % 180) + 180) % 180; return Math.min(d, 180 - d); };
  const toward = (target: number) => { const d = (((deg - target) % 180) + 180) % 180; return d <= 90 ? deg - d : deg + (180 - d); };
  let best: { deg: number; kind: SnapKind; d: number } | null = null;
  const consider = (target: number, kind: SnapKind, bias = 1) => {
    if (!opts.kinds.has(kind)) return;
    const d = diff(deg, target) * bias;
    if (d <= tol && (!best || RANK[kind] < RANK[best.kind] || (RANK[kind] === RANK[best.kind] && d < best.d))) best = { deg: toward(target), kind, d };
  };
  for (const r of opts.refDeg ?? []) { consider(r, 'parallel'); consider(r + 90, 'parallel'); }
  for (const a of opts.extraDeg ?? []) { consider(a, 'angle'); consider(a + 90, 'angle'); }
  const step = opts.stepDeg ?? 15;
  for (let a = 0; a < 180; a += step) consider(a, 'step15');
  const b = best as { deg: number; kind: SnapKind } | null;
  return b ? { deg: Math.round(b.deg * 1e6) / 1e6, kind: b.kind } : { deg: roundDeg(deg), kind: null };
}

// ---- Winkelfang beim Drehen (Dok. 57, Drehmodus) ----

/** Kandidatenrichtung für den Winkelfang: Richtung eines Bezugsobjekts (Grad), Fangart, Bezugsstrecke für Symbol und Hilfslinie */
export interface AngleCandidate {
  deg: number;
  kind: SnapKind;
  /** Bezugsobjekt (Wandachse, Möbelkante): dort stehen Symbol und Hilfslinie */
  ref?: { a: SnapPt; b: SnapPt };
  /** < 1 bevorzugt (z. B. Bezugswand), Standard 1 */
  bias?: number;
}
export interface AngleSnapResult { deg: number; kind: SnapKind | null; cand: AngleCandidate | null }
/** Fangtoleranz beim Drehen (Grad) */
export const ANGLE_TOL_DEG = 1.5;

/**
 * Winkel fangen: `deg` rastet ein, wenn es bis auf `tolDeg` parallel (bzw. bei `period` 90 auch rechtwinklig) zu einer
 * Kandidatenrichtung steht; mit der Fangart 'step15' zusätzlich in festen Schritten. Sonst frei auf 0,1°. Das Ergebnis liegt
 * nahe beim Eingabewinkel (keine Sprünge um die Periode).
 */
export function snapAngle(deg: number, cands: readonly AngleCandidate[], opts: { kinds: ReadonlySet<SnapKind>; period?: number; tolDeg?: number; stepDeg?: number }): AngleSnapResult {
  const period = opts.period ?? 180;
  const tol = opts.tolDeg ?? ANGLE_TOL_DEG;
  // Abstand von deg zur nächsten Lage target + k·period (vorzeichenbehaftet)
  const off = (target: number): number => { const d = (((deg - target) % period) + period) % period; return d > period / 2 ? d - period : d; };
  let best: { deg: number; d: number; kind: SnapKind; cand: AngleCandidate | null } | null = null;
  const consider = (target: number, kind: SnapKind, cand: AngleCandidate | null, bias: number) => {
    if (!opts.kinds.has(kind)) return;
    const o = off(target);
    const d = Math.abs(o) * bias;
    if (Math.abs(o) > tol) return;
    if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && RANK[kind] < RANK[best.kind])) best = { deg: deg - o, d, kind, cand };
  };
  for (const c of cands) consider(c.deg, c.kind, c, c.bias ?? 1);
  if (opts.kinds.has('step15')) { const step = opts.stepDeg ?? 15; for (let a = 0; a < period - 1e-9; a += step) consider(a, 'step15', null, 1.2); }
  const b = best as { deg: number; kind: SnapKind; cand: AngleCandidate | null } | null;
  return b ? { deg: Math.round(b.deg * 1e6) / 1e6, kind: b.kind, cand: b.cand } : { deg: roundDeg(deg), kind: null, cand: null };
}
