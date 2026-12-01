// Wandgraph (Dok. 57 E2): Räume aus den Wänden ableiten.
//
// 1. Anordnung: Die Wandachsen (Knoten zu Knoten) werden an allen Knoten, die auf ihnen liegen (T-Stoß), und an allen echten
//    Kreuzungen geteilt. Es entsteht ein ebener Graph aus Kanten.
// 2. Flächen: Halbkanten-Umlauf (an jedem Knoten die nächste Kante im Uhrzeigersinn) liefert je Fläche einen Ring gegen den
//    Uhrzeigersinn; der Außenring jeder Zusammenhangskomponente läuft im Uhrzeigersinn. Liegt eine Komponente in einer Fläche einer
//    anderen (Insel-Kern), ist ihr Außenring ein Loch dieser Fläche.
// 3. Lichte Fläche: Jede Kante wird um die halbe Stärke ihrer Wand nach innen versetzt; aufeinanderfolgende Versatzgeraden werden
//    geschnitten (Gehrung, beliebige Winkel). Gleichgerichtete Kanten verschiedener Stärke ergeben einen Versatz, ein freies Wandende
//    (Umkehr) einen Kopf um die halbe Stärke – wie die Zeichnung (planModelDraw.ts: Eckanschluss, freies Ende).
//
// Räume sind Flächen mit Saatpunkt: der Raum ist die Fläche, in deren Achsring der Saatpunkt liegt.

import polygonClipping from 'polygon-clipping';
import { add, cross, dist, dot, interiorPoint, left, lineX, mul, onSeg, pointInRing, segX, signedArea, sub, unit, type Pt } from './geom.js';
import { modelLine, wallAxis, wallEnds, type WallGraph } from './graph.js';

/** Kante der Anordnung: Stück einer Wandachse zwischen zwei Punkten der Anordnung */
export interface ArrEdge { u: number; v: number; wallId: string; half: number }
export interface Arrangement { pts: Pt[]; edges: ArrEdge[]; /** Punkt-Index je Knoten-Kennung */ nodeIdx: Map<string, number> }

export interface Face {
  /** Achsring (gegen den Uhrzeigersinn) */
  axis: Pt[];
  /** Löcher als Achsringe (im Uhrzeigersinn) */
  holeAxes: Pt[][];
  /** Wände am Rand (auch Löcher), in Umlaufrichtung, ohne Wiederholung */
  wallIds: string[];
  /** lichte Fläche: äußerer Ring (gegen den Uhrzeigersinn) und Löcher; leer, wenn die Wände die Fläche ganz füllen */
  clear: Pt[];
  clearHoles: Pt[][];
  /** lichte Fläche in m² (ohne Löcher) */
  area: number;
  /** Fläche des Achsrings minus Löcher */
  axisArea: number;
  /** die lichte Fläche zerfällt (Wandkopf berührt eine andere Wand): nur der größte Teil ist in `clear` */
  pinched?: boolean;
}

const SPLIT_TOL_M = 0.002;
/** Kanten gelten als gleichgerichtet unter diesem Sinus (0,2 mm auf 1 m: gerundete Knoten auf einer geteilten Wand) */
const PAR_EPS = 2e-4;
/** größte Gehrungslänge als Vielfaches der halben Wandstärke */
const MITER_MAX = 12;

/** Anordnung der Wandachsen */
/** Kennung einer Naht: offene Raumgrenze zwischen zwei zusammengeführten Modellräumen (planSharedRooms.ts) */
export const SEAM_SUFFIX = '~naht';
export const isSeam = (id: string): boolean => id.endsWith(SEAM_SUFFIX);

export function arrange(g: WallGraph): Arrangement {
  const pts: Pt[] = [];
  const nodeIdx = new Map<string, number>();
  for (const n of g.nodes.values()) { nodeIdx.set(n.id, pts.length); pts.push(n.p); }
  // Nähte (offene Raumgrenze im Inneren eines Raums, planSharedRooms.ts) bleiben Knoten des Graphen, teilen aber keine Fläche
  const walls = [...g.walls.values()].filter((w) => w.a !== w.b && !isSeam(w.id));
  const axes = walls.map((w) => wallAxis(g, w));
  // Teilungspunkte je Wand (Lage t ab A, Punktindex)
  const splits: { t: number; i: number }[][] = walls.map(() => []);
  for (let k = 0; k < walls.length; k++) {
    const ax = axes[k]!;
    for (const [id, i] of nodeIdx) {
      if (id === walls[k]!.a || id === walls[k]!.b) continue;
      const l = onSeg(ax.A, ax.B, pts[i]!);
      if (Math.abs(l.off) <= SPLIT_TOL_M && l.t > SPLIT_TOL_M && l.t < l.len - SPLIT_TOL_M) splits[k]!.push({ t: l.t, i });
    }
  }
  // echte Kreuzungen
  for (let k = 0; k < walls.length; k++) for (let m = k + 1; m < walls.length; m++) {
    const X = segX(axes[k]!.A, axes[k]!.B, axes[m]!.A, axes[m]!.B, SPLIT_TOL_M);
    if (!X) continue;
    let i = pts.findIndex((p) => dist(p, X) <= SPLIT_TOL_M);
    if (i < 0) { i = pts.length; pts.push(X); }
    for (const q of [k, m]) {
      const l = onSeg(axes[q]!.A, axes[q]!.B, X);
      if (!splits[q]!.some((s) => s.i === i)) splits[q]!.push({ t: l.t, i });
    }
  }
  const edges: ArrEdge[] = [];
  const seen = new Map<string, ArrEdge>();
  for (let k = 0; k < walls.length; k++) {
    const w = walls[k]!;
    const seq = [nodeIdx.get(w.a)!, ...splits[k]!.sort((x, y) => x.t - y.t).map((s) => s.i), nodeIdx.get(w.b)!];
    for (let j = 0; j + 1 < seq.length; j++) {
      const u = seq[j]!, v = seq[j + 1]!;
      if (u === v) continue;
      const key = u < v ? `${u}|${v}` : `${v}|${u}`;
      const prev = seen.get(key);
      // deckungsgleiche Wandstücke: die stärkere gilt
      if (prev) { if (w.thickness / 2 > prev.half) { prev.half = w.thickness / 2; prev.wallId = w.id; } continue; }
      const e: ArrEdge = { u, v, wallId: w.id, half: w.thickness / 2 };
      seen.set(key, e);
      edges.push(e);
    }
  }
  return { pts, edges, nodeIdx };
}

interface Half { from: number; to: number; edge: ArrEdge; ang: number; next?: number; twin: number }

/** Halbkanten-Umläufe: Ringe als Folgen von Halbkanten */
function cycles(arr: Arrangement): { halves: Half[]; loops: number[][] } {
  const halves: Half[] = [];
  for (const e of arr.edges) {
    const a = arr.pts[e.u]!, b = arr.pts[e.v]!;
    const i = halves.length;
    halves.push({ from: e.u, to: e.v, edge: e, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), twin: i + 1 });
    halves.push({ from: e.v, to: e.u, edge: e, ang: Math.atan2(a[1] - b[1], a[0] - b[0]), twin: i });
  }
  const out = new Map<number, number[]>();
  halves.forEach((h, i) => { const l = out.get(h.from) ?? []; l.push(i); out.set(h.from, l); });
  for (const l of out.values()) l.sort((x, y) => halves[x]!.ang - halves[y]!.ang);
  halves.forEach((h) => {
    const l = out.get(h.to)!;
    const k = l.indexOf(h.twin);
    h.next = l[(k - 1 + l.length) % l.length]!;
  });
  const done = new Set<number>();
  const loops: number[][] = [];
  for (let i = 0; i < halves.length; i++) {
    if (done.has(i)) continue;
    const loop: number[] = [];
    let j = i;
    while (!done.has(j)) { done.add(j); loop.push(j); j = halves[j]!.next!; }
    loops.push(loop);
  }
  return { halves, loops };
}

type Lines = ReadonlyMap<string, { p: Pt; d: Pt }>;
/** lichte Fläche eines Umlaufs: Kanten um die halbe Stärke nach links versetzt, Ecken geschnitten */
function offsetLoop(arr: Arrangement, halves: Half[], loop: readonly number[], lines: Lines): Pt[] {
  const k = loop.length;
  const out: Pt[] = [];
  const seg = loop.map((hi) => {
    const h = halves[hi]!;
    const a = arr.pts[h.from]!, b = arr.pts[h.to]!;
    let d = unit(sub(b, a));
    // Modellachse neben der Knotenachse (schiefe Pläne): Fläche an der Modellachse
    const ml = lines.get(h.edge.wallId);
    let base: Pt | null = null;
    if (ml) { d = dot(ml.d, d) >= 0 ? ml.d : mul(ml.d, -1); base = ml.p; }
    const n = left(d);
    /** Punkt der Achse (Modellachse) beim Knoten q */
    const at = (q: Pt): Pt => (base ? add(base, mul(d, dot(sub(q, base), d))) : q);
    return { a, b, d, n, half: h.edge.half, at };
  });
  for (let i = 0; i < k; i++) {
    const s = seg[i]!, t = seg[(i + 1) % k]!;
    const node = s.b;
    const c = cross(s.d, t.d), dt = dot(s.d, t.d);
    const ps = add(s.at(node), mul(s.n, s.half)), pt = add(t.at(node), mul(t.n, t.half));
    if (Math.abs(c) < PAR_EPS) {
      if (dt > 0) {
        // gerade weiter: gleiche Stärke ohne Ecke, sonst Versatz – der Körper der stärkeren Wand reicht wie im Generator (Rechteck,
        // Enden um die halbe Stärke verlängert) um ihre halbe Stärke über den Knoten hinaus
        if (Math.abs(s.half - t.half) > 1e-6) { const e = mul(s.d, s.half > t.half ? s.half : -t.half); out.push(add(ps, e), add(pt, e)); }
      } else {
        // Umkehr am freien Ende: Kopf um die halbe Stärke
        const e = mul(s.d, s.half);
        out.push(add(ps, e), add(pt, e));
      }
      continue;
    }
    const X = lineX(ps, s.d, pt, t.d);
    // Gehrung begrenzen: fast gleichgerichtete Kanten (schiefer Stoß, offene Kante an einer Wand) schneiden sich weit draußen –
    // dann Versatz wie bei gleichgerichteten Kanten
    if (X && dist(X, node) <= MITER_MAX * Math.max(s.half, t.half, 0.01)) out.push(X);
    else if (dt > 0) out.push(ps, pt);
    else { const e = mul(s.d, s.half); out.push(add(ps, e), add(pt, e)); }
  }
  // doppelte Punkte entfernen
  const clean: Pt[] = [];
  for (const p of out) if (!clean.length || dist(clean[clean.length - 1]!, p) > 1e-7) clean.push(p);
  while (clean.length > 1 && dist(clean[0]!, clean[clean.length - 1]!) <= 1e-7) clean.pop();
  // gerade Zwischenpunkte entfernen
  const res: Pt[] = [];
  for (let i = 0; i < clean.length; i++) {
    const p = clean[(i - 1 + clean.length) % clean.length]!, q = clean[i]!, r = clean[(i + 1) % clean.length]!;
    if (Math.abs(cross(sub(q, p), sub(r, q))) < 1e-9 && dot(sub(q, p), sub(r, q)) > 0) continue;
    res.push(q);
  }
  return res;
}

/** schneidet sich ein Ring selbst (Kanten, die sich nicht nur an Nachbarecken berühren)? */
function selfIntersects(r: readonly Pt[]): boolean {
  const n = r.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segX(r[i]!, r[(i + 1) % n]!, r[j]!, r[(j + 1) % n]!, 1e-7) || overlapsOn(r[i]!, r[(i + 1) % n]!, r[j]!, r[(j + 1) % n]!)) return true;
  }
  return false;
}
/**
 * liegen zwei Strecken deckungsgleich aufeinander (ein Stück lang)? Eine offene Raumgrenze (Stärke 0), an der auf beiden Seiten
 * dieselbe Fläche liegt (Räume verbunden, die Grenze hängt nur noch an einer Wand), läuft der Umlauf hin und zurück auf ihrer Achse
 * ab – ohne echten Schnitt, aber auf Millimeter gerundet überschlüge sich das Polygon
 */
function overlapsOn(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const u = sub(b, a), l = Math.hypot(u[0], u[1]);
  if (l < 1e-9) return false;
  const e: Pt = [u[0] / l, u[1] / l];
  if (Math.abs(cross(e, sub(c, a))) > 2e-4 || Math.abs(cross(e, sub(d, a))) > 2e-4) return false;
  const tc = dot(e, sub(c, a)), td = dot(e, sub(d, a));
  return Math.min(l, Math.max(tc, td)) - Math.max(0, Math.min(tc, td)) > 1e-3;
}

/** selbstschneidenden Ring entwirren: größtes Teilstück der Vereinigung (gegen den Uhrzeigersinn, Löcher im Uhrzeigersinn) */
function untangle(outer: Pt[], holes: Pt[][]): { outer: Pt[]; holes: Pt[][]; pinched: boolean } | null {
  try {
    const close = (r: Pt[]): Pt[] => [...r, r[0]!];
    let mp = polygonClipping.union([close(outer)] as never);
    if (holes.length) mp = polygonClipping.difference(mp, ...holes.map((h) => [close(h.slice().reverse())] as never));
    let best: Pt[][] | null = null, bestA = 0;
    let pieces = 0;
    for (const pg of mp) {
      const a = Math.abs(signedArea(pg[0] as Pt[]));
      if (a > 0.05) pieces++;
      if (a > bestA) { bestA = a; best = pg as Pt[][]; }
    }
    if (!best) return null;
    // bereinigt wie bodyClear: deckungsgleich hin und zurück laufende Stücke (offene Raumgrenze mit derselben Fläche auf beiden
    // Seiten) lässt die Vereinigung als Spitze ohne Breite stehen
    const o = tidy(best[0]!);
    const hs = best.slice(1).map(tidy).filter((h) => h.length >= 3);
    if (o.length < 3) return null;
    return { outer: signedArea(o) >= 0 ? o : o.reverse(), holes: hs.map((h) => (signedArea(h) <= 0 ? h : h.reverse())), pinched: pieces > 1 };
  } catch {
    return null;
  }
}

type Rect = { ring: [number, number][]; box: [number, number, number, number] };
/** Wandkörper eines Graphen (Rechteck je Wand mit Stärke, Enden um die halbe Stärke verlängert) mit Umgebungsrechteck */
function wallBodies(g: WallGraph): Rect[] {
  const rects: Rect[] = [];
  for (const w of g.walls.values()) {
    const h = w.thickness / 2;
    if (!(h > 0)) continue;
    const e = wallEnds(g, w);
    const l = dist(e.a, e.b);
    if (!(l > 1e-6)) continue;
    const d = unit(sub(e.b, e.a)), n = left(d);
    const P = (k: number, m: number): [number, number] => { const q = add(add(e.a, mul(d, k)), mul(n, m)); return [q[0], q[1]]; };
    const ring = [P(-h, -h), P(l + h, -h), P(l + h, h), P(-h, h)];
    const xs = ring.map((q) => q[0]), ys = ring.map((q) => q[1]);
    rects.push({ ring: [...ring, ring[0]!], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  return rects;
}
const bodyMemo = new WeakMap<WallGraph, Rect[]>();

/** lichte Fläche als Achsring minus Wandkörper (nur die Körper um die Fläche): größtes Stück (gegen den Uhrzeigersinn, Löcher im Uhrzeigersinn) */
function bodyClear(g: WallGraph, axis: Pt[], holeAxes: Pt[][]): { outer: Pt[]; holes: Pt[][]; pinched: boolean } | null {
  if (!bodyMemo.has(g)) bodyMemo.set(g, wallBodies(g));
  const xs = axis.map((q) => q[0]), ys = axis.map((q) => q[1]);
  const B = [Math.min(...xs) - 0.01, Math.min(...ys) - 0.01, Math.max(...xs) + 0.01, Math.max(...ys) + 0.01];
  const near = bodyMemo.get(g)!.filter((r) => r.box[0] <= B[2]! && r.box[2] >= B[0]! && r.box[1] <= B[3]! && r.box[3] >= B[1]!);
  try {
    const close = (r: Pt[]): [number, number][] => [...r, r[0]!].map((p) => [p[0], p[1]] as [number, number]);
    const mp = near.length
      ? polygonClipping.difference([close(axis), ...holeAxes.map((h) => close(h.slice().reverse()))] as never, ...near.map((r) => [r.ring] as never))
      : [[close(axis), ...holeAxes.map((h) => close(h.slice().reverse()))]];
    let best: Pt[][] | null = null, bestA = 0, pieces = 0;
    for (const pg of mp) {
      const a = Math.abs(signedArea(pg[0] as Pt[]));
      if (a > 0.05) pieces++;
      if (a > bestA) { bestA = a; best = pg as Pt[][]; }
    }
    if (!best) return null;
    const o = tidy(best[0]!);
    const hs = best.slice(1).map(tidy).filter((h) => h.length >= 3);
    if (o.length < 3) return null;
    return { outer: signedArea(o) >= 0 ? o : o.reverse(), holes: hs.map((h) => (signedArea(h) <= 0 ? h : h.reverse())), pinched: pieces > 1 };
  } catch {
    return null;
  }
}

/** Ring aus der Polygonverknüpfung bereinigen: Schluss- und fast doppelte Punkte (≤ 0,1 mm, nahezu deckungsgleiche Wandkörper), dann
 *  gerade durchlaufende Punkte und Spitzen ohne Breite (≤ 0,1 mm) entfernen */
function tidy(r0: readonly Pt[]): Pt[] {
  let r: Pt[] = [];
  for (const p of r0) if (!r.length || dist(r[r.length - 1]!, p) > 1e-4) r.push(p);
  while (r.length > 1 && dist(r[0]!, r[r.length - 1]!) <= 1e-4) r.pop();
  for (let changed = true; changed && r.length >= 3;) {
    changed = false;
    for (let i = 0; i < r.length && r.length >= 3; i++) {
      const a = r[(i - 1 + r.length) % r.length]!, p = r[i]!, b = r[(i + 1) % r.length]!;
      const l = dist(a, b);
      if (l > 1e-9 && Math.abs(cross(sub(p, a), sub(b, a))) / l < 1e-4) { r.splice(i, 1); changed = true; i--; }
      else if (l <= 1e-9) { r.splice(i, 1); changed = true; i--; }
    }
  }
  return r;
}

/** alle Flächen des Graphen (ohne Außenflächen) */
export function deriveFaces(g: WallGraph): Face[] {
  const arr = arrange(g);
  const { halves, loops } = cycles(arr);
  const lines = new Map<string, { p: Pt; d: Pt }>();
  for (const w of g.walls.values()) { const ml = modelLine(g, w); if (ml) lines.set(w.id, ml); }
  const ring = (loop: readonly number[]): Pt[] => loop.map((hi) => arr.pts[halves[hi]!.from]!);
  const pos: { loop: number[]; axis: Pt[]; area: number }[] = [];
  const neg: { loop: number[]; axis: Pt[]; area: number }[] = [];
  for (const loop of loops) {
    const axis = ring(loop);
    const area = signedArea(axis);
    (area > 1e-9 ? pos : neg).push({ loop, axis, area });
  }
  // Zusammenhangskomponenten (über Kanten): je Komponente ist der Ring mit negativer Fläche der Außenrand
  const comp = new Map<number, number>();
  const find = (x: number): number => { let r = x; while (comp.has(r) && comp.get(r) !== r) r = comp.get(r)!; return r; };
  for (const e of arr.edges) { if (!comp.has(e.u)) comp.set(e.u, e.u); if (!comp.has(e.v)) comp.set(e.v, e.v); const a = find(e.u), b = find(e.v); if (a !== b) comp.set(a, b); }
  const compOf = (loop: readonly number[]) => find(halves[loop[0]!]!.from);
  const holesOf = new Map<number, number[]>();
  for (let hi = 0; hi < neg.length; hi++) {
    const h = neg[hi]!;
    const c = compOf(h.loop);
    const probe = h.axis[0]!;
    let best = -1, bestA = Infinity;
    pos.forEach((f, fi) => {
      if (compOf(f.loop) === c) return;
      if (f.area < bestA && pointInRing(probe, f.axis)) { best = fi; bestA = f.area; }
    });
    if (best >= 0) holesOf.set(best, [...(holesOf.get(best) ?? []), hi]);
  }
  const faces: Face[] = [];
  pos.forEach((f, fi) => {
    const holes = (holesOf.get(fi) ?? []).map((hi) => neg[hi]!);
    const wallIds: string[] = [];
    for (const l of [f.loop, ...holes.map((h) => h.loop)]) for (const hi of l) { const id = halves[hi]!.edge.wallId; if (!wallIds.includes(id)) wallIds.push(id); }
    let pinched = false;
    let clear = offsetLoop(arr, halves, f.loop, lines);
    let clearHoles = holes.map((h) => offsetLoop(arr, halves, h.loop, lines)).filter((r) => r.length >= 3 && signedArea(r) < 0);
    // an Wänden, deren Modellachse neben der Knotenachse liegt (schiefe Pläne), schneiden sich die versetzten Kanten nicht sauber:
    // dort wie der Generator rechnen – Achsring minus Wandkörper (Rechteck je Wand, Enden um die halbe Stärke verlängert)
    const viaBodies = lines.size > 0 && [f.loop, ...holes.map((h) => h.loop)].some((l) => l.some((hi) => lines.has(halves[hi]!.edge.wallId)));
    const fixedB = viaBodies ? bodyClear(g, f.axis, holes.map((h) => h.axis)) : null;
    if (fixedB) { clear = fixedB.outer; clearHoles = fixedB.holes; pinched = fixedB.pinched; }
    else if (clear.length >= 3 && (selfIntersects(clear) || clearHoles.some(selfIntersects))) {
      // Überschlag (sehr kurze Kanten, spitze Winkel, Wandköpfe nah an einer Fläche): sauber rechnen über die Vereinigung
      const fixed = untangle(clear, clearHoles);
      clear = fixed?.outer ?? [];
      clearHoles = fixed?.holes ?? [];
      pinched = fixed?.pinched ?? false;
    }
    if (clear.length < 3 || signedArea(clear) <= 1e-6) { clear = []; clearHoles = []; }
    const area = clear.length ? signedArea(clear) + clearHoles.reduce((s, r) => s + signedArea(r), 0) : 0;
    faces.push({ axis: f.axis, holeAxes: holes.map((h) => h.axis), wallIds, clear, clearHoles, area: Math.max(0, area), axisArea: f.area + holes.reduce((s, h) => s + h.area, 0), ...(pinched ? { pinched } : {}) });
  });
  return faces;
}

/** liegt p in der Fläche (Achsring, nicht in einem Loch)? */
export function faceContains(f: Face, p: Pt): boolean {
  return pointInRing(p, f.axis) && !f.holeAxes.some((h) => pointInRing(p, h));
}

/** Fläche, in der p liegt (die kleinste, falls sich Flächen überdecken) */
export function faceAt(faces: readonly Face[], p: Pt): Face | null {
  let best: Face | null = null;
  for (const f of faces) if (faceContains(f, p) && (!best || f.axisArea < best.axisArea)) best = f;
  return best;
}

/**
 * Lichte Fläche als ein Ring (für units[].rooms[].polygon): Löcher werden über einen Steg ohne Breite an den äußeren Ring
 * gehängt (Schlüsselloch), die Fläche bleibt gleich.
 */
export function keyholeRing(f: Pick<Face, 'clear' | 'clearHoles'>): Pt[] {
  let outer = f.clear.slice();
  for (const hole of f.clearHoles) {
    let bi = 0, bj = 0, bd = Infinity;
    for (let i = 0; i < outer.length; i++) for (let j = 0; j < hole.length; j++) { const d = dist(outer[i]!, hole[j]!); if (d < bd) { bd = d; bi = i; bj = j; } }
    const h = [...hole.slice(bj), ...hole.slice(0, bj), hole[bj]!];
    outer = [...outer.slice(0, bi + 1), ...h, ...outer.slice(bi)];
  }
  return outer;
}

/** Punkt sicher im Inneren der lichten Fläche (Saatpunkt neuer Räume) */
export function faceSeed(f: Face): Pt {
  return f.clear.length ? interiorPoint(f.clear, f.clearHoles) : interiorPoint(f.axis, f.holeAxes);
}

// ---- Zwischenspeicher: Graph und Flächen je Wandstand (dieselben Wände werden je Operation mehrfach abgeleitet) ----
import { buildGraph, type WallLike } from './graph.js';
const memo = new Map<string, { g: WallGraph; faces: Face[] }>();
const MEMO_MAX = 8;
/** Graph und Flächen zu einer Wandliste (nur lesen! – zum Ändern cloneGraph) */
export function graphAndFaces(walls: readonly WallLike[]): { g: WallGraph; faces: Face[] } {
  const key = walls.map((w) => `${w.id}|${w.a[0]},${w.a[1]}|${w.b[0]},${w.b[1]}|${w.thickness}|${w.kind}|${w.origin ?? ''}`).join(';');
  const hit = memo.get(key);
  if (hit) { memo.delete(key); memo.set(key, hit); return hit; }
  const g = buildGraph(walls);
  const v = { g, faces: deriveFaces(g) };
  memo.set(key, v);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return v;
}
