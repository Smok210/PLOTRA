/**
 * Plastische Fassade (Dok. 68 §5.4) im Bauteilmodell. engine/relief.ts `reliefDTO` passt die gesetzte Zeichnung, die Wohnungen
 * und die Linienzüge an die Sprünge an, das Bauteilmodell (`variants[].model`) aber nicht – der Editor zeichnet und rechnet
 * jedoch daraus: Fenster standen in der alten Flucht, eine Außenwand hatte zwei Linien, und nach jeder Bearbeitung sprang die
 * Außenwand in die alte Flucht zurück (Nutzer 26.11.2026).
 *
 * Hier bekommt das Modell dieselben Sprünge: Fassadenwände werden an der Sprungstelle geteilt, das Stück dazwischen wandert um d
 * nach außen, an jeder Sprungstelle entsteht eine Stufenwand gleicher Art und Stärke (Außenseite bündig mit der Stufe des Umrisses).
 * Wände, die im Fassadenband innerhalb der Spanne enden, werden bis zur neuen Flucht verlängert. Türen, Fenster, Wandöffnungen,
 * Möbel und Freisitze behalten ihre Lage auf ihrer Wand. Räume bekommen Fläche und Wände aus den Flächen des Wandgraphen (wie nach
 * einer Bearbeitung), die Wandflächen der Zeichnung folgen dem Modell.
 */
import { RELIEF_FACADE_BAND } from '@plotra/engine/relief';
import { fpWallPoint, type FpDraw, type FpDrawStyle, type FpModel, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto.js';
import { faceAt, graphAndFaces } from './planGraph/faces.js';
import { minusLinings } from './planGraph/match.js';
import { dtoRoomIndex, ringB, toBuilding, toModelPt } from './planGraph/sync.js';
import type { Pt } from './planGraph/geom.js';

export interface ReliefJog {
  side: 1 | -1;
  u0: number;
  u1: number;
  d: number;
  kind?: 'core' | 'unit';
}

const EPS = 1e-3;
/** kürzere Wandstücke entfallen (Sprungstelle praktisch am Wandende) */
const MIN_PIECE = 0.02;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const rp = (p: Pt): FpModelPt => [r4(p[0]), r4(p[1])];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
const len = (a: Pt): number => Math.hypot(a[0], a[1]);
const unitV = (a: Pt): Pt => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };

interface Frame { o: Pt; e: Pt; n: Pt }
/** Rahmen des Sprungs im Modellrahmen: u längs c0→c1, v quer (links positiv, wie engine/relief.ts) */
function frameIn(md: FpModel, c0: PtM, c1: PtM): Frame {
  const L = Math.hypot(c1.x - c0.x, c1.y - c0.y) || 1;
  const nb = { x: -(c1.y - c0.y) / L, y: (c1.x - c0.x) / L };
  const o = toModelPt(md.frame, c0);
  const e = unitV(sub(toModelPt(md.frame, c1), o));
  const n = unitV(sub(toModelPt(md.frame, { x: c0.x + nb.x, y: c0.y + nb.y }), o));
  return { o, e, n };
}
const loc = (f: Frame, p: Pt): { u: number; v: number } => ({ u: dot(sub(p, f.o), f.e), v: dot(sub(p, f.o), f.n) });

/** wie wird ein Wandverweis (Lage t auf Wand `id`) umgeschrieben */
type Remap = (id: string, t: number) => { wallId: string; t: number };

/** Ergebnis je Teilstück: neues Modell und die Wände, deren Fläche neu zu zeichnen ist (alte und neue Kennungen) */
interface PartResult { md: FpModel; redraw: Set<string>; replaced: Set<string> }

function reliefPart(md0: FpModel, c0: PtM, c1: PtM, h: number, jogs: readonly ReliefJog[]): PartResult | null {
  const f = frameIn(md0, c0, c1);
  let md: FpModel = md0;
  const redraw = new Set<string>();
  const replaced = new Set<string>();
  for (const r of jogs) {
    const res = applyJog(md, f, h, r);
    if (!res) continue;
    md = res.md;
    for (const id of res.redraw) redraw.add(id);
    for (const id of res.replaced) if (md0.walls.some((w) => w.id === id)) replaced.add(id);
  }
  if (md === md0) return null;
  // Räume: Fläche und Wände aus dem Wandgraphen (wie nach einer Bearbeitung, planGraph/sync.ts)
  const { faces } = graphAndFaces(md.walls as never);
  const touched = (r: { wallIds: string[] }): boolean => r.wallIds.some((id) => redraw.has(id) || replaced.has(id));
  md = {
    ...md,
    rooms: md.rooms.map((r) => {
      if (!touched(r)) return r;
      const face = faceAt(faces, r.at as Pt);
      if (!face || !face.clear.length) return r;
      const ml = minusLinings(md, face);
      return { ...r, areaM2: r3(ml.area), wallIds: face.wallIds.filter((id) => md.walls.some((w) => w.id === id)) };
    }),
  };
  return { md, redraw, replaced };
}

function applyJog(md: FpModel, f: Frame, h: number, r: ReliefJog): { md: FpModel; redraw: Set<string>; replaced: Set<string> } | null {
  if (!(Math.abs(r.d) > EPS) || !(r.u1 - r.u0 > EPS)) return null;
  const inBand = (v: number): boolean => v * r.side >= h - RELIEF_FACADE_BAND - 1e-6;
  const off: Pt = mul(f.n, r.side * r.d);
  const sg = r.d > 0 ? 1 : -1;
  const ids = new Set(md.walls.map((w) => w.id));
  const fresh = (base: string, tag: string): string => {
    let k = 1;
    let id = `${base}.${tag}${k}`;
    while (ids.has(id)) id = `${base}.${tag}${++k}`;
    ids.add(id);
    return id;
  };
  // Fassadenwände der Sprungseite, die über die Spanne laufen
  const along = (w: FpModelWall): boolean => {
    const a = loc(f, w.a), b = loc(f, w.b);
    return Math.abs(a.v - b.v) < EPS && inBand(a.v) && Math.abs(b.u - a.u) > EPS && w.kind !== 'virtuell';
  };
  const facade = md.walls.filter((w) => along(w) && Math.min(loc(f, w.a).u, loc(f, w.b).u) < r.u1 && Math.max(loc(f, w.a).u, loc(f, w.b).u) > r.u0);
  if (!facade.length) return null;
  const tf = Math.max(...facade.map((w) => w.thickness));
  // Lage der Stufenwand an einer Sprungstelle (dirIn: Richtung in die Spanne). Endet dort eine Wohnungstrennwand an der Fassade, setzt
  // die Stufe sie in ihrer Flucht und Stärke fort (Nutzer 26.11.2026: kein Versatz neben der Trennwand); an einer dünneren Kernwand
  // liegt die Stufe innen bündig mit ihr. Sonst liegt die Außenseite auf der Sprungstelle (beim Vorsprung innerhalb der Spanne).
  const stepAt = (ub: number, dirIn: 1 | -1): { u: number; t: number } => {
    let best: FpModelWall | null = null, bd = Infinity;
    for (const w of md.walls) {
      if (w.kind !== 'trenn' && w.kind !== 'kern') continue;
      if (!(w.thickness > 0) || along(w)) continue;
      const la = loc(f, w.a), lb = loc(f, w.b);
      if (Math.abs(la.u - lb.u) > EPS || (!inBand(la.v) && !inBand(lb.v))) continue;
      const dd = Math.abs(la.u - ub);
      if (dd <= tf && dd < bd) { best = w; bd = dd; }
    }
    if (!best) return { u: ub + (dirIn * sg * tf) / 2, t: tf };
    const wu = loc(f, best.a).u;
    if (best.kind === 'trenn' || best.thickness >= tf - EPS) return { u: wu, t: best.thickness };
    return { u: wu + (dirIn * (best.thickness - tf)) / 2, t: tf };
  };
  const S0 = stepAt(r.u0, 1), S1 = stepAt(r.u1, -1);
  const U0 = S0.u, U1 = S1.u;
  if (!(U1 - U0 > MIN_PIECE)) return null;
  const inSpan = (u: number): boolean => u > U0 + EPS && u < U1 - EPS;

  const walls: FpModelWall[] = [];
  const redraw = new Set<string>();
  const replaced = new Set<string>();
  const pieces = new Map<string, { id: string; s0: number; s1: number }[]>();
  const ends = new Map<string, { a0: Pt; b0: Pt; a: Pt; b: Pt; moved: 0 | 1 | 2 }>();
  for (const w of md.walls) {
    const la = loc(f, w.a), lb = loc(f, w.b);
    if (along(w)) {
      const A: Pt = [w.a[0], w.a[1]];
      const dir = sub(w.b, w.a);
      const L = len(dir);
      const ud = (lb.u - la.u) / L; // u je Meter längs a→b
      const sAt = (u: number): number => (u - la.u) / ud;
      const cuts = [U0, U1].map(sAt).filter((s) => s > MIN_PIECE && s < L - MIN_PIECE).sort((x, y) => x - y);
      const midIn = (s0: number, s1: number): boolean => inSpan(la.u + ud * ((s0 + s1) / 2));
      if (!cuts.length && !midIn(0, L)) { walls.push(w); continue; }
      const e = mul(dir, 1 / L);
      const P = (s: number): Pt => add(A, mul(e, s));
      const bounds = [0, ...cuts, L];
      const list: { id: string; s0: number; s1: number }[] = [];
      for (let i = 0; i + 1 < bounds.length; i++) {
        const s0 = bounds[i]!, s1 = bounds[i + 1]!;
        const sh = midIn(s0, s1) ? off : ([0, 0] as Pt);
        const id = i === 0 ? w.id : fresh(w.id, 'r');
        walls.push({ ...w, id, a: rp(add(P(s0), sh)), b: rp(add(P(s1), sh)) });
        list.push({ id, s0, s1 });
        redraw.add(id);
      }
      // Stufenwände: von der alten zur neuen Flucht; der Raum der Spanne liegt beim Vorsprung auf der Seite der Spanne
      const left: Pt = [-e[1], e[0]];
      const inner = dot(left, mul(f.n, -r.side)) > 0 ? w.roomLeft : w.roomRight;
      for (const s of cuts) {
        const p0 = P(s), p1 = add(p0, off);
        const sd = unitV(off);
        const sl: Pt = [-sd[1], sd[0]];
        const spanDir = loc(f, p0).u < (U0 + U1) / 2 ? 1 : -1;
        const roomSideLeft = (dot(sl, mul(f.e, spanDir)) > 0) === (r.d > 0);
        const id = fresh(w.id, 's');
        const { roomLeft: _l, roomRight: _r, ...rest } = w;
        const thickness = spanDir > 0 ? S0.t : S1.t;
        walls.push({ ...rest, id, thickness, a: rp(p0), b: rp(p1), ...(inner ? (roomSideLeft ? { roomLeft: inner } : { roomRight: inner }) : {}) });
        redraw.add(id);
      }
      pieces.set(w.id, list);
      replaced.add(w.id);
      continue;
    }
    const ma = inBand(la.v) && inSpan(la.u), mb = inBand(lb.v) && inSpan(lb.u);
    if (!ma && !mb) { walls.push(w); continue; }
    const a = ma ? add(w.a, off) : ([w.a[0], w.a[1]] as Pt), b = mb ? add(w.b, off) : ([w.b[0], w.b[1]] as Pt);
    walls.push({ ...w, a: rp(a), b: rp(b) });
    ends.set(w.id, { a0: [w.a[0], w.a[1]], b0: [w.b[0], w.b[1]], a, b, moved: ma && mb ? 2 : 1 });
    redraw.add(w.id);
    replaced.add(w.id);
  }
  if (!replaced.size) return null;

  const remap: Remap = (id, t) => {
    const ps = pieces.get(id);
    if (ps) {
      const p = ps.find((x) => t <= x.s1 + 1e-6) ?? ps[ps.length - 1]!;
      return { wallId: p.id, t: r4(t - p.s0) };
    }
    const m = ends.get(id);
    if (!m || m.moved === 2) return { wallId: id, t };
    // nur ein Ende gewandert: die Lage bleibt am Ort, t zählt ab dem neuen Anfang
    const P = add(m.a0, mul(unitV(sub(m.b0, m.a0)), t));
    return { wallId: id, t: r4(dot(sub(P, m.a), unitV(sub(m.b, m.a)))) };
  };
  const onWall = <T extends { wallId: string; t: number }>(x: T): T => { const q = remap(x.wallId, x.t); return q.wallId === x.wallId && q.t === x.t ? x : { ...x, ...q }; };
  const pieceIds = (id: string): string[] => [...(pieces.get(id)?.map((p) => p.id) ?? [id]), ...walls.filter((w) => w.id.startsWith(`${id}.s`) && pieces.has(id)).map((w) => w.id)];
  const shiftPt = (p: FpModelPt): FpModelPt => { const l = loc(f, p as Pt); return inBand(l.v) && inSpan(l.u) ? rp(add(p as Pt, off)) : p; };
  const out: FpModel = {
    ...md,
    walls,
    doors: md.doors.map(onWall),
    windows: md.windows.map(onWall),
    ...(md.openings ? { openings: md.openings.map(onWall) } : {}),
    furniture: md.furniture.map((x) => {
      if (!x.refWallId) return x;
      const q = remap(x.refWallId, x.t);
      return q.wallId === x.refWallId && q.t === x.t ? x : { ...x, refWallId: q.wallId, t: q.t };
    }),
    balconies: md.balconies.map((x) => {
      if (!x.facadeWallId) return x;
      const q = remap(x.facadeWallId, x.t);
      return q.wallId === x.facadeWallId && q.t === x.t ? x : { ...x, facadeWallId: q.wallId, t: q.t };
    }),
    rooms: md.rooms.map((x) => (x.wallIds.some((id) => pieces.has(id)) ? { ...x, wallIds: x.wallIds.flatMap(pieceIds) } : x)),
    ...(md.linings ? { linings: md.linings.map((l) => ({ ...l, poly: l.poly.map(shiftPt) })) } : {}),
  };
  return { md: out, redraw, replaced };
}

/* ---------------- Wandflächen der Zeichnung ---------------- */

const STYLE_OF: Record<string, FpDrawStyle> = { aussen: 'wallOuter', trenn: 'wallParty', kern: 'wallCore', schacht: 'wallCore' };
const NODE_TOL = 0.02;
const MIN_RING = 0.005;

/** Eckanschluss wie im Web (planModelDraw.ts jointExt): bis zur abgewandten Fläche der querenden Wand, sonst die halbe Stärke */
function jointExt(walls: readonly FpModelWall[], w: FpModelWall, end: 'a' | 'b'): number {
  const e = unitV(sub(w.b, w.a));
  const p = w[end];
  const u: Pt = end === 'b' ? e : mul(e, -1);
  let ext = -1;
  for (const o of walls) {
    if (o.id === w.id || o.kind === 'virtuell' || !(o.thickness > 0)) continue;
    const L = len(sub(o.b, o.a));
    if (!(L > 0)) continue;
    const oe = unitV(sub(o.b, o.a));
    const n: Pt = [-oe[1], oe[0]];
    const k = dot(u, n);
    if (Math.abs(k) < 0.2) continue;
    const d = sub(p, o.a);
    const t = dot(d, oe), offv = dot(d, n);
    const hh = o.thickness / 2;
    if (Math.abs(offv) > hh + NODE_TOL || t < -hh - NODE_TOL || t > L + hh + NODE_TOL) continue;
    ext = Math.max(ext, Math.max(0, (hh - Math.sign(k) * offv) / Math.abs(k)));
  }
  return ext < 0 ? w.thickness / 2 : ext;
}

/** Wandflächen einer Modellwand (Aussparungen für Türen, Fenster und Wandöffnungen), gebäudelokal */
function wallRings(md: FpModel, w: FpModelWall): PtM[][] {
  const L = len(sub(w.b, w.a));
  if (!(L > 0) || !(w.thickness > 0)) return [];
  const e = unitV(sub(w.b, w.a));
  const n: Pt = [-e[1], e[0]];
  const h = w.thickness / 2;
  const gaps = [...md.doors, ...md.windows, ...(md.openings ?? [])].filter((x) => x.wallId === w.id).map((x) => [x.t - x.width / 2, x.t + x.width / 2] as const).sort((x, y) => x[0] - y[0]);
  let cur = -jointExt(md.walls, w, 'a');
  const hi = L + jointExt(md.walls, w, 'b');
  const spans: [number, number][] = [];
  for (const [g0, g1] of gaps) {
    if (g1 <= cur) continue;
    if (g0 >= hi) break;
    if (g0 > cur) spans.push([cur, g0]);
    cur = Math.max(cur, g1);
  }
  if (cur < hi) spans.push([cur, hi]);
  const B = (s: number, o: number): PtM => toBuilding(md.frame, add(add(w.a as Pt, mul(e, s)), mul(n, o)));
  return spans.filter(([a, b]) => b - a > MIN_RING).map(([a, b]) => [B(a, -h), B(b, -h), B(b, h), B(a, h)]);
}

/** liegt ein gezeichneter Ring an einer Modellwand (Ausgangslage): Schwerpunkt auf der Achse, innerhalb der Wand */
function ringOnWall(md: FpModel, w: FpModelWall, ring: readonly PtM[]): boolean {
  if (!ring.length) return false;
  const c = toModelPt(md.frame, { x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length });
  const L = len(sub(w.b, w.a));
  if (!(L > 0)) return false;
  const e = unitV(sub(w.b, w.a));
  const d = sub(c, w.a as Pt);
  const t = dot(d, e), o = Math.abs(dot(d, [-e[1], e[0]]));
  return o <= w.thickness / 2 + 0.05 && t >= -w.thickness - 0.05 && t <= L + w.thickness + 0.05;
}

interface VariantLike { model?: unknown; drawing?: FpDraw[]; units?: FpUnit[] }

/**
 * Sprünge in Bauteilmodell und Wandflächen einer Variante übernehmen. `pre` = Variante vor reliefDTO (gleiche Reihenfolge der
 * Zeichnung), `post` = danach. Ohne Modell bzw. bei zurückgedrehten Plänen (schiefe Ecke) bleibt `post` unverändert.
 */
export function reliefVariantModel<T extends VariantLike>(pre: VariantLike, post: T, c0: PtM, c1: PtM, width: number, jogs: readonly ReliefJog[]): T {
  const parts = post.model;
  if (!jogs.length || !Array.isArray(parts) || !parts.length) return post;
  const h = width / 2;
  const results = (parts as FpModel[]).map((md) => (md && md.frame && Array.isArray(md.walls) && !md.skew ? reliefPart(md, c0, c1, h, jogs) : null));
  if (!results.some(Boolean)) return post;
  // Glieder einer Möbelgruppe (Stühle, Couchtisch) wandern wie ihr Hauptmöbel, auch wenn sie an einer anderen Wand hängen
  (parts as FpModel[]).forEach((md0, i) => {
    const res = results[i];
    if (!res) return;
    const w0 = new Map(md0.walls.map((w) => [w.id, w]));
    const w1 = new Map(res.md.walls.map((w) => [w.id, w]));
    const f0 = new Map(md0.furniture.map((x) => [x.id, x]));
    const moveOf = (id: string): Pt | null => {
      const a = f0.get(id), b = res.md.furniture.find((x) => x.id === id);
      const wa = a?.refWallId ? w0.get(a.refWallId) : undefined, wb = b?.refWallId ? w1.get(b.refWallId) : undefined;
      if (!a || !b || !wa || !wb) return null;
      return sub(fpWallPoint(wb, b.t, b.offset) as Pt, fpWallPoint(wa, a.t, a.offset) as Pt);
    };
    let changed = false;
    const furniture = res.md.furniture.map((x) => {
      if (!x.group || x.group === x.id || !x.refWallId) return x;
      const mm = moveOf(x.group), me = moveOf(x.id), w = w1.get(x.refWallId);
      if (!mm || !me || !w) return x;
      const dd = sub(mm, me);
      if (len(dd) < EPS) return x;
      const e = unitV(sub(w.b, w.a));
      changed = true;
      return { ...x, t: r4(x.t + dot(dd, e)), offset: r4(x.offset + dot(dd, [-e[1], e[0]])) };
    });
    if (changed) res.md = { ...res.md, furniture };
  });
  const model = (parts as FpModel[]).map((md, i) => results[i]?.md ?? md);
  let drawing = post.drawing;
  const preDrawing = pre.drawing;
  // reliefDTO hängt höchstens Flächen an (Kernwand vor stehenden Schächten); die Reihenfolge davor ist gleich
  if (Array.isArray(drawing) && Array.isArray(preDrawing) && preDrawing.length <= drawing.length) {
    // Möbel wandern starr wie ihr Bauteil im Modell (an einer ausgerückten Fassadenwand um d, sonst gar nicht) – so passen Zeichnung und
    // Modell zusammen und der Editor erkennt das Möbel wieder (Nutzer 17.12.2026: Möbel verzerrt bzw. in der alten Flucht)
    const moved = new Map<string, PtM>();
    (parts as FpModel[]).forEach((md0, i) => {
      const res = results[i];
      if (!res) return;
      const w0 = new Map(md0.walls.map((w) => [w.id, w]));
      const w1 = new Map(res.md.walls.map((w) => [w.id, w]));
      const f1 = new Map(res.md.furniture.map((x) => [x.id, x]));
      for (const a of md0.furniture) {
        const b = f1.get(a.id);
        const wa = a.refWallId ? w0.get(a.refWallId) : undefined, wb = b?.refWallId ? w1.get(b.refWallId) : undefined;
        if (!b || !wa || !wb) continue;
        const pa = toBuilding(md0.frame, fpWallPoint(wa, a.t, a.offset) as Pt), pb = toBuilding(res.md.frame, fpWallPoint(wb, b.t, b.offset) as Pt);
        moved.set(a.id, { x: pb.x - pa.x, y: pb.y - pa.y });
      }
    });
    if (moved.size) {
      drawing = drawing.map((d, k) => {
        const m = d.s === 'furniture' && d.e ? moved.get(d.e) : undefined;
        const d0 = preDrawing[k];
        if (!m || !d0 || d0.s !== 'furniture' || d0.e !== d.e) return d;
        return { ...d0, p: d0.p.map((q) => ({ ...q, x: q.x + m.x, y: q.y + m.y })) } as FpDraw;
      });
    }
    const drop = new Set<number>();
    const keepPre = new Set<number>();
    const add: FpDraw[] = [];
    (parts as FpModel[]).forEach((md0, i) => {
      const res = results[i];
      if (!res) return;
      const byId = new Map(md0.walls.map((w) => [w.id, w]));
      const style = new Map<string, FpDrawStyle>();
      preDrawing.forEach((d, k) => {
        if (d.k !== 'poly' || !d.s.startsWith('wall') || !d.e || d.art === 'vorsatz') return;
        const w = byId.get(d.e);
        if (!w || !ringOnWall(md0, w, d.p)) return;
        if (res.replaced.has(w.id)) { drop.add(k); style.set(w.id, d.s); }
        else keepPre.add(k); // Wand unverändert: ihre Fläche bleibt, wie der Generator sie zeichnet
      });
      for (const w of res.md.walls) {
        if (!res.redraw.has(w.id) || w.kind === 'virtuell') continue;
        const base = w.id.replace(/\.[rs]\d+$/, '');
        const s = style.get(base) ?? style.get(w.id) ?? STYLE_OF[w.kind] ?? 'wallInner';
        for (const p of wallRings(res.md, w)) add.push({ s, k: 'poly', p, e: w.id });
      }
    });
    drawing = [...drawing.flatMap((d, k) => (drop.has(k) ? [] : keepPre.has(k) ? [preDrawing[k]!] : [d])), ...add];
  }
  // Räume der Variante: Polygon und Fläche aus dem Modell (passen dann zur Ableitung im Editor)
  let units = post.units;
  if (Array.isArray(units)) {
    units = units.map((u) => ({ ...u, rooms: u.rooms.map((x) => ({ ...x })) }));
    (parts as FpModel[]).forEach((md0, i) => {
      const res = results[i];
      if (!res) return;
      const { faces } = graphAndFaces(res.md.walls as never);
      for (const r of res.md.rooms) {
        const before = md0.rooms.find((x) => x.id === r.id);
        if (!before || (before.areaM2 === r.areaM2 && before.wallIds.join() === r.wallIds.join())) continue;
        const hit = dtoRoomIndex(units!, res.md.frame, r.at as Pt);
        const face = faceAt(faces, r.at as Pt);
        if (!hit || !face) continue;
        const room = units![hit.ui]!.rooms[hit.ri]!;
        const poly = ringB(res.md.frame, minusLinings(res.md, face).ring);
        if (poly.length >= 3) units![hit.ui]!.rooms[hit.ri] = { ...room, polygon: poly, areaM2: Math.round(r.areaM2 * 100) / 100 };
      }
    });
  }
  return { ...post, model, ...(drawing ? { drawing } : {}), ...(units ? { units } : {}) };
}

/** alle Varianten eines gesetzten Plans (DTO mit `variants`) */
export function reliefPlanModel<T>(pre: T, post: T, c0: PtM, c1: PtM, width: number, jogs: readonly ReliefJog[]): T {
  const a = (pre as { variants?: VariantLike[] }).variants, b = (post as { variants?: VariantLike[] }).variants;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return post;
  return { ...post, variants: b.map((v, i) => reliefVariantModel(a[i]!, v, c0, c1, width, jogs)) };
}
