// Wandgraph (Dok. 57 §1.4, Paket E2): Knoten und Wände eines Grundriss-Teilstücks, aus denen die Räume abgeleitet werden.
// Reine Modell-Logik ohne Svelte/DOM (soll später in ein gemeinsames Paket für Web und Server wandern).
//
// Knoten: Punkte im Modellrahmen, an denen Wandachsen enden. Wände: Achse von Knoten a nach Knoten b mit Stärke und Art.
// Das Bauteilmodell des Generators lässt Wände an der Fläche der querenden Wand enden (T-Stoß) bzw. kurz vor dem Achsschnitt
// (L-Stoß); der Graph verlängert jedes Ende bis zur Achse der Wand, an der es anliegt. Der Abstand vom Knoten bis zum
// Wandkörper-Ende des Modells bleibt als `trimA`/`trimB` erhalten – so bleiben die Lagen t von Türen, Fenstern und Möbeln
// (gemessen ab dem Modellpunkt a) beim Zurückschreiben unverändert, solange sich die Wand nicht ändert.
//
// T-Knoten (Wandende auf der Achse einer durchlaufenden Wand) werden nicht gespeichert, sondern bei der Flächenableitung
// geometrisch erkannt (faces.ts): eine Wand bleibt eine Wand, auch wenn andere an ihr anschließen.

import { add, cross, dist, dot, lineX, mul, onSeg, r4, sub, unit, type Pt } from './geom.js';

export type GWallKind = 'aussen' | 'trenn' | 'kern' | 'innen' | 'schacht' | 'bruestung' | 'virtuell';
export type GOrigin = 'generator' | 'nutzer';

export interface GNode { id: string; p: Pt }
export interface GWall {
  id: string;
  a: string;
  b: string;
  thickness: number;
  kind: GWallKind;
  tragend: boolean;
  origin: GOrigin;
  /** Kennung der Wand, aus der diese durch Teilen hervorging (w12 → w12.1, w12.2) */
  parent?: string;
  /** Abstand vom Knoten bis zum Ende des Wandkörpers im Modell (längs der Achse nach innen positiv) */
  trimA: number;
  trimB: number;
  unitId?: string;
  /**
   * Achse der Modellwand, wenn sie neben der Knotenachse liegt (schiefe Pläne: Wandenden, die der Aufbau an einen versetzten
   * Knoten gelegt hat): Punkt p und Richtung d (a → b) sowie die Knotenachse beim Aufbau (A, B). Solange die Wand auf dieser
   * Knotenachse bleibt (auch geteilt bzw. längs gestreckt), liegen Wandkörper und lichte Fläche auf der Modellachse – wie im
   * Generator; ändert eine Operation die Achse, gilt die Knotenachse.
   */
  mline?: { p: Pt; d: Pt; A: Pt; B: Pt };
}
export interface WallGraph {
  nodes: Map<string, GNode>;
  walls: Map<string, GWall>;
}

/** Mindestangaben einer Modellwand (FpModelWall ist damit verträglich) */
export interface WallLike {
  id: string;
  a: Pt;
  b: Pt;
  thickness: number;
  kind: GWallKind;
  tragend: boolean;
  unitId?: string;
  origin?: GOrigin;
  parent?: string;
}

/** Knoten gelten als derselbe, wenn sie so nah liegen */
export const NODE_TOL_M = 0.015;
/** Spiel zusätzlich zur halben Stärke, in dem ein Wandende als an einer Wand anliegend gilt */
const TOUCH_TOL_M = 0.06;
/** Wandenden so nah beieinander bilden einen Knoten (gerader Stoß mit kleiner Lücke) */
const END_TOL_M = 0.03;
/** größte Lücke, die beim Aufbau geschlossen wird */
const GAP_TOL_M = 0.35;
/** größter Winkelsinus, unter dem zwei Wände als gleichgerichtet gelten */
const PARALLEL_SIN = 0.2;

/**
 * Graph aus den Wänden eines Teilstücks. Jedes Wandende wird
 * 1. bis zur Achse einer nicht gleichgerichteten Wand verlängert bzw. gekürzt, an deren Körper es anliegt (L- und T-Stoß),
 *    bei mehreren die kleinste Änderung, sonst
 * 2. an das Ende einer anderen Wand gelegt, wenn es dort liegt (gerader Stoß, kleine Lücke, Ende im Eckblock), sonst
 * 3. bleibt es ein freies Ende.
 * Danach werden nahe Punkte zu einem Knoten zusammengefasst.
 */
export function buildGraph(walls: readonly WallLike[]): WallGraph {
  // offene Grenzstücke unter 10 cm (Generator: Splitter an Gebäudeecken neben dem Kern) fangen sonst als Querwand das Ende der Kernwand –
  // der Knoten blieb neben der Außenecke, der Raum lief aus und das Zeichnen war im ganzen Teilstück gesperrt (Nutzer 16.12.2026)
  const ws = walls.filter((w) => dist(w.a, w.b) > 1e-6 && !(w.kind === 'virtuell' && w.thickness <= 0 && dist(w.a, w.b) < 0.1));
  const ends: { w: WallLike; end: 'a' | 'b'; p: Pt; /** Stoß an Wand ws[host]: T (Achsschnitt) bzw. an deren Ende */ host?: number; hostEnd?: 'a' | 'b' }[] = [];
  const pending: number[] = [];
  for (const w of ws) {
    for (const end of ['a', 'b'] as const) {
      const E = w[end];
      const other = end === 'a' ? w.b : w.a;
      const u = unit(sub(E, other)); // nach außen
      // 1. an einer querenden Wand: Achsschnitt (kleinste Änderung)
      let p: Pt | null = null, bestExt = Infinity, host = -1, hostEnd: 'a' | 'b' | undefined;
      for (let oi = 0; oi < ws.length; oi++) {
        const o = ws[oi]!;
        if (o === w) continue;
        const ou = unit(sub(o.b, o.a));
        if (Math.abs(cross(u, ou)) < PARALLEL_SIN) continue;
        const h = o.thickness / 2;
        const l = onSeg(o.a, o.b, E);
        if (Math.abs(l.off) > h + TOUCH_TOL_M || l.t < -h - TOUCH_TOL_M || l.t > l.len + h + TOUCH_TOL_M) continue;
        const X = lineX(E, u, o.a, ou);
        if (!X) continue;
        // der Achsschnitt muss auf der Achse der anderen Wand liegen (sonst Eckblock: Schritt 2)
        const tx = onSeg(o.a, o.b, X).t;
        if (tx < -END_TOL_M || tx > l.len + END_TOL_M) continue;
        const ext = dot(sub(X, E), u);
        if (Math.abs(ext) < Math.abs(bestExt)) {
          bestExt = ext; host = oi;
          // knapp hinter dem Ende der anderen Wand (gedrehte Teile schiefer Pläne, Versatz bis END_TOL_M): an deren Ende, sonst
          // läge der Knoten neben ihrer Achse und die Fläche liefe aus
          hostEnd = tx < 0 ? 'a' : tx > l.len ? 'b' : undefined;
          p = hostEnd ? o[hostEnd] : X;
        }
      }
      if (!p) pending.push(ends.length);
      ends.push({ w, end, p: p ?? E, ...(host >= 0 ? { host, ...(hostEnd ? { hostEnd } : {}) } : {}) });
    }
  }
  // 2. sonst an das (schon gefangene) Ende einer anderen Wand: gerader Stoß mit kleiner Lücke, oder ein Ende im Körper einer Wand
  //    nahe deren Ende (Eckblock); 3. sonst freies Ende
  for (const i of pending) {
    const e = ends[i]!;
    const E = e.w[e.end];
    let best: Pt | null = null, bd = Infinity;
    for (const o of ends) {
      if (o.w === e.w) continue;
      const d = dist(o.p, E);
      const h = o.w.thickness / 2;
      const inBody = (() => { const l = onSeg(o.w.a, o.w.b, E); return Math.abs(l.off) <= h + 0.005 && l.t >= -h - 0.005 && l.t <= l.len + h + 0.005; })();
      if ((d <= END_TOL_M || (inBody && d <= h * Math.SQRT2 + TOUCH_TOL_M)) && d < bd) { bd = d; best = o.p; }
    }
    if (best) { e.p = best; continue; }
    // 3. Lücke bis GAP_TOL_M (Generator-Modelle mit Lücken an schiefen Ecken und am Kern): bis zur nächsten Achse verlängern;
    //    Nutzerwände nicht (sie werden beim Zeichnen gefangen, ein freies Ende ist gewollt)
    if (e.w.origin === 'nutzer') continue;
    const other = e.end === 'a' ? e.w.b : e.w.a;
    const u = unit(sub(E, other));
    let bestExt = Infinity;
    for (const o of ends) {
      if (o.w === e.w || o.end !== 'a') continue;
      const oa = ends[ends.indexOf(o)]!.p, ob = ends[ends.indexOf(o) + 1]!.p;
      const ou = unit(sub(ob, oa));
      if (Math.abs(cross(u, ou)) < PARALLEL_SIN) {
        // gleichgerichtet: an das nähere Ende. Parallel versetzt (die Wandkörper berühren sich quer zur Achse nicht) nur am Baukörper
        // (Stufe der Trenn- bzw. Außenwände); Innenwände so nie – das sind Wandreste nach dem Löschen bzw. Verschieben, der
        // Schrägschluss teilte den Raum (Fuzz 20.11.)
        const side = Math.abs(cross(u, sub(oa, E)));
        if (side > (e.w.thickness + o.w.thickness) / 2 + END_TOL_M && (e.w.kind === 'innen' || o.w.kind === 'innen')) continue;
        for (const q of [oa, ob]) { const d = dist(q, E); if (d <= GAP_TOL_M && d < Math.abs(bestExt)) { bestExt = d; best = q; } }
        continue;
      }
      const X = lineX(E, u, oa, ou);
      if (!X) continue;
      const lx = onSeg(oa, ob, X);
      if (lx.t < -0.005 || lx.t > lx.len + 0.005) continue;
      const ext = dot(sub(X, E), u);
      if (ext > -o.w.thickness / 2 - 0.005 && ext <= o.w.thickness / 2 + GAP_TOL_M && Math.abs(ext) < Math.abs(bestExt)) { bestExt = ext; best = X; }
    }
    if (best) e.p = best;
  }
  // 4. Stöße an Wänden, deren Enden in Schritt 2/3 verlegt wurden (schiefe Pläne: Achse leicht gedreht bzw. versetzt): auf die
  //    endgültige Achse der anderen Wand nachführen, sonst läge der T-Knoten neben ihr und die Fläche liefe aus
  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const e of ends) {
      if (e.host === undefined) continue;
      const ha = ends[2 * e.host]!.p, hb = ends[2 * e.host + 1]!.p;
      let to: Pt | null;
      if (e.hostEnd) to = e.hostEnd === 'a' ? ha : hb;
      else {
        const other = e.end === 'a' ? e.w.b : e.w.a;
        const u = unit(sub(e.w[e.end], other));
        to = lineX(e.w[e.end], u, ha, unit(sub(hb, ha)));
        if (!to) continue;
        const l = onSeg(ha, hb, to);
        if (l.t < -END_TOL_M || l.t > l.len + END_TOL_M) continue;
        if (l.t < 0) to = ha; else if (l.t > l.len) to = hb;
      }
      if (dist(to, e.p) > 1e-7) { e.p = [to[0], to[1]]; moved = true; }
    }
    if (!moved) break;
  }
  // Knoten: nahe Punkte zusammenfassen (erster Punkt der Gruppe gilt)
  const nodes = new Map<string, GNode>();
  const nodeList: GNode[] = [];
  const nodeOf = (p: Pt): GNode => {
    for (const n of nodeList) if (dist(n.p, p) <= NODE_TOL_M) return n;
    const n: GNode = { id: `n${nodeList.length + 1}`, p: [r4(p[0]), r4(p[1])] };
    nodeList.push(n);
    nodes.set(n.id, n);
    return n;
  };
  const gw = new Map<string, GWall>();
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    const ea = ends[2 * i]!, eb = ends[2 * i + 1]!;
    const na = nodeOf(ea.p), nb = nodeOf(eb.p);
    if (na === nb) continue;
    const d = unit(sub(nb.p, na.p));
    // Modellachse neben der Knotenachse (mehr als 0,5 mm an einem Ende)?
    const md = unit(sub(w.b, w.a));
    const offA = Math.abs(cross(d, sub(w.a, na.p))), offB = Math.abs(cross(d, sub(w.b, na.p)));
    const mline = offA > 5e-4 || offB > 5e-4 ? { p: [w.a[0], w.a[1]] as Pt, d: md, A: na.p, B: nb.p } : undefined;
    gw.set(w.id, {
      id: w.id,
      a: na.id,
      b: nb.id,
      thickness: w.thickness,
      kind: w.kind,
      tragend: w.tragend,
      origin: w.origin ?? 'generator',
      ...(w.parent ? { parent: w.parent } : {}),
      trimA: r4(dot(sub(w.a, na.p), d)),
      trimB: r4(dot(sub(nb.p, w.b), d)),
      ...(w.unitId ? { unitId: w.unitId } : {}),
      ...(mline ? { mline } : {})
    });
  }
  return { nodes, walls: gw };
}

/** Modellpunkte a und b einer Wand des Graphen (Knoten ± Trim längs der Achse; auf der Modellachse, solange sie gilt) */
export function wallEnds(g: WallGraph, w: GWall): { a: Pt; b: Pt } {
  const A = g.nodes.get(w.a)!.p, B = g.nodes.get(w.b)!.p;
  const d = unit(sub(B, A));
  const a = add(A, mul(d, w.trimA)), b = sub(B, mul(d, w.trimB));
  const ml = modelLine(g, w);
  if (!ml) return { a, b };
  const proj = (q: Pt): Pt => add(ml.p, mul(ml.d, dot(sub(q, ml.p), ml.d)));
  return { a: proj(a), b: proj(b) };
}

/** gültige Modellachse einer Wand (Punkt, Richtung a → b) – nur, solange beide Knoten auf der Knotenachse beim Aufbau liegen */
export function modelLine(g: WallGraph, w: GWall): { p: Pt; d: Pt } | null {
  const m = w.mline;
  if (!m) return null;
  const e = unit(sub(m.B, m.A));
  // 0,2 mm: neue Knoten werden auf 0,1 mm gerundet (Teilen)
  for (const id of [w.a, w.b]) { const q = g.nodes.get(id)!.p; if (Math.abs(cross(e, sub(q, m.A))) > 2e-4) return null; }
  return { p: m.p, d: m.d };
}

/** Achse einer Wand von Knoten zu Knoten */
export function wallAxis(g: WallGraph, w: GWall): { A: Pt; B: Pt; d: Pt; len: number } {
  const A = g.nodes.get(w.a)!.p, B = g.nodes.get(w.b)!.p;
  return { A, B, d: unit(sub(B, A)), len: dist(A, B) };
}

/** Wände an einem Knoten */
export function wallsAt(g: WallGraph, nodeId: string): GWall[] {
  return [...g.walls.values()].filter((w) => w.a === nodeId || w.b === nodeId);
}

/** Knoten am nächsten zu p (höchstens `tol` entfernt) */
export function nodeNear(g: WallGraph, p: Pt, tol = 0.02): GNode | null {
  let best: GNode | null = null, bd = tol;
  for (const n of g.nodes.values()) { const d = dist(n.p, p); if (d <= bd) { bd = d; best = n; } }
  return best;
}

/** Wand, deren Achse (im Inneren, nicht an den Knoten) durch den Knoten läuft: T-Stoß */
export function hostOf(g: WallGraph, nodeId: string, tol = 0.002): GWall | null {
  const p = g.nodes.get(nodeId)!.p;
  for (const w of g.walls.values()) {
    if (w.a === nodeId || w.b === nodeId) continue;
    const ax = wallAxis(g, w);
    const l = onSeg(ax.A, ax.B, p);
    if (Math.abs(l.off) <= tol && l.t > tol && l.t < l.len - tol) return w;
  }
  return null;
}

/** tiefe Kopie (Graphen werden je Operation neu aufgebaut; Kopien für Vorher/Nachher) */
export function cloneGraph(g: WallGraph): WallGraph {
  return {
    nodes: new Map([...g.nodes].map(([k, n]) => [k, { id: n.id, p: [n.p[0], n.p[1]] as Pt }])),
    walls: new Map([...g.walls].map(([k, w]) => [k, { ...w }]))
  };
}

let seq = 0;
/** neuer Knoten (Kennung eindeutig im Graphen) */
export function addNode(g: WallGraph, p: Pt): GNode {
  let id: string;
  do id = `n+${++seq}`; while (g.nodes.has(id));
  const n: GNode = { id, p: [r4(p[0]), r4(p[1])] };
  g.nodes.set(id, n);
  return n;
}

/** Knoten ohne Wand entfernen */
export function pruneNodes(g: WallGraph): void {
  const used = new Set<string>();
  for (const w of g.walls.values()) { used.add(w.a); used.add(w.b); }
  for (const id of [...g.nodes.keys()]) if (!used.has(id)) g.nodes.delete(id);
}
