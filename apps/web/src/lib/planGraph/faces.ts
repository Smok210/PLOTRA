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
import { add, cross, dist, dot, interiorPoint, left, lineX, mul, onSeg, pointInRing, segX, signedArea, sub, unit, type Pt } from './geom';
import { wallAxis, type WallGraph } from './graph';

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
export function arrange(g: WallGraph): Arrangement {
  const pts: Pt[] = [];
  const nodeIdx = new Map<string, number>();
  for (const n of g.nodes.values()) { nodeIdx.set(n.id, pts.length); pts.push(n.p); }
  const walls = [...g.walls.values()].filter((w) => w.a !== w.b);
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

/** lichte Fläche eines Umlaufs: Kanten um die halbe Stärke nach links versetzt, Ecken geschnitten */
function offsetLoop(arr: Arrangement, halves: Half[], loop: readonly number[]): Pt[] {
  const k = loop.length;
  const out: Pt[] = [];
  const seg = loop.map((hi) => {
    const h = halves[hi]!;
    const a = arr.pts[h.from]!, b = arr.pts[h.to]!;
    const d = unit(sub(b, a));
    const n = left(d);
    return { a, b, d, n, half: h.edge.half };
  });
  for (let i = 0; i < k; i++) {
    const s = seg[i]!, t = seg[(i + 1) % k]!;
    const node = s.b;
    const c = cross(s.d, t.d), dt = dot(s.d, t.d);
    const ps = add(node, mul(s.n, s.half)), pt = add(node, mul(t.n, t.half));
    if (Math.abs(c) < PAR_EPS) {
      if (dt > 0) {
        // gerade weiter: gleiche Stärke ohne Ecke, sonst Versatz
        if (Math.abs(s.half - t.half) > 1e-6) { out.push(ps, pt); }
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
    if (segX(r[i]!, r[(i + 1) % n]!, r[j]!, r[(j + 1) % n]!, 1e-7)) return true;
  }
  return false;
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
    const open = (r: Pt[]): Pt[] => (r.length > 1 && dist(r[0]!, r[r.length - 1]!) < 1e-12 ? r.slice(0, -1) : r);
    const o = open(best[0]!);
    const hs = best.slice(1).map(open);
    return { outer: signedArea(o) >= 0 ? o : o.reverse(), holes: hs.map((h) => (signedArea(h) <= 0 ? h : h.reverse())), pinched: pieces > 1 };
  } catch {
    return null;
  }
}

/** alle Flächen des Graphen (ohne Außenflächen) */
export function deriveFaces(g: WallGraph): Face[] {
  const arr = arrange(g);
  const { halves, loops } = cycles(arr);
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
    let clear = offsetLoop(arr, halves, f.loop);
    let clearHoles = holes.map((h) => offsetLoop(arr, halves, h.loop)).filter((r) => r.length >= 3 && signedArea(r) < 0);
    if (clear.length >= 3 && (selfIntersects(clear) || clearHoles.some(selfIntersects))) {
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
import { buildGraph, type WallLike } from './graph';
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
