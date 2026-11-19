// Standort-Tool (Dok. 59): Wege selbst rechnen. Fuß- bzw. Radwegenetz aus der eigenen Plan-Datei (RawWay), kürzeste Wege mit
// Dijkstra im API-Prozess – kein Routingdienst (Nutzerentscheidung 18.11.2026).
//
// Ablauf
//   1. Graph je Fortbewegung: jeder Stützpunkt eines Wegs ist ein Knoten, Schlüssel ist die EXAKTE OSM-Koordinate – gemeinsame
//      Punkte zweier Wege werden so von selbst zu Kreuzungen (Wege sind an gemeinsamen Koordinaten geteilt). Kantenlänge in
//      Metern über die lokale Ebene um das Grundstück.
//   2. Mehrquellen-Dijkstra (Binärheap) vom Grundstücksrand: alle 10 m ein Randpunkt, der auf die nächste Kante (≤ 60 m) gelegt
//      wird; die gerade Verbindung Rand → Netz zählt als Weg.
//   3. Isochronen: erreichte Kantenstücke werden mit ~40 m Puffer auf ein 10-m-Raster gestempelt (Zelle = kleinste Netzentfernung
//      in der Nähe), Wasserflächen bleiben frei außer an Brücken; je Reichweite werden die Außenkonturen der Zellen verfolgt,
//      vereinfacht und geglättet.
//   4. Wege zu Zielen: Ziel auf die nächste ERREICHTE Kante legen, Netzentfernung + Rückverfolgung über die Vorgänger.
//
// Abgeschnittene Netzstücke: Wege in Schulhöfen, Innenhöfen oder Anlagen hängen oft nur über einen privaten (gefilterten)
// Zugang am Netz. Randpunkte des Grundstücks werden deshalb nur auf Kanten des zusammenhängenden Hauptnetzes gelegt
// (components), Ziele nur auf Kanten, die die Suche erreicht hat – sonst fiele ein Ziel 15 m neben einem toten Stück ganz aus.
import { ISO_MINUTES, SPEED_KMH, type Flat, type Isochrone, type MapPoi, type MapRoute, type RawWay, type Reach, type TravelMode } from './mapTypes.js';
import type { PoiCategory } from './types.js';

export interface XY {
  x: number;
  y: number;
}

/** Abstand der Randpunkte des Grundstücks (m) */
const BOUNDARY_STEP = 10;
/** so weit darf ein Randpunkt vom Netz entfernt sein (m) */
const ENTRY_SNAP = 60;
/** ohne Netz in 60 m: Rückfall auf die nächsten Kanten bis zu dieser Entfernung (m) */
const ENTRY_SNAP_FALLBACK = 400;
/** so weit darf ein Ziel vom Netz entfernt sein (m) */
const TARGET_SNAP = 150;
/** Rasterweite der Isochronen (m) */
const CELL = 10;
/** Puffer um erreichte Kantenstücke (m) */
const BUFFER = 40;
/** Abtastschritt entlang der Kanten beim Stempeln (m) */
const SAMPLE_STEP = 7;
/** kleinere Inseln entfallen (m²) */
const MIN_RING_AREA = 1500;
/** Zellweite des Kantenindex (m) */
const INDEX_CELL = 50;

/* ------------------------------------------------------------------ */
/* Graph                                                              */
/* ------------------------------------------------------------------ */

export interface Graph {
  n: number;
  x: Float64Array;
  y: Float64Array;
  m: number;
  ea: Int32Array;
  eb: Int32Array;
  elen: Float64Array;
  ebridge: Uint8Array;
  /** Nachbarschaft (CSR): Knoten i → adjNode/adjEdge[off[i] .. off[i+1]) */
  off: Int32Array;
  adjNode: Int32Array;
  adjEdge: Int32Array;
  index: Map<number, number[]>;
}

const cellKey = (ix: number, iy: number) => (ix + 4096) * 8192 + (iy + 4096);

/** Graph aus den Wegen einer Fortbewegung; `to` projiziert Länge/Breite in lokale Meter */
export function buildGraph(ways: RawWay[], mode: TravelMode, to: (p: [number, number]) => XY): Graph {
  const ids = new Map<string, number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const ea: number[] = [];
  const eb: number[] = [];
  const el: number[] = [];
  const ebr: number[] = [];
  const node = (p: [number, number]) => {
    const k = `${p[0]},${p[1]}`;
    let i = ids.get(k);
    if (i === undefined) {
      i = xs.length;
      ids.set(k, i);
      const q = to(p);
      xs.push(q.x);
      ys.push(q.y);
    }
    return i;
  };
  for (const w of ways) {
    if (mode === 'walk' ? !w.foot : !w.bike) continue;
    if (w.pts.length < 2) continue;
    let prev = node(w.pts[0]!);
    for (let k = 1; k < w.pts.length; k++) {
      const cur = node(w.pts[k]!);
      if (cur !== prev) {
        const len = Math.hypot(xs[cur]! - xs[prev]!, ys[cur]! - ys[prev]!);
        if (len > 1e-6) {
          ea.push(prev);
          eb.push(cur);
          el.push(len);
          ebr.push(w.bridge ? 1 : 0);
        }
      }
      prev = cur;
    }
  }
  const n = xs.length;
  const m = ea.length;
  const deg = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    deg[ea[e]!]!++;
    deg[eb[e]!]!++;
  }
  const off = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i]! + deg[i]!;
  const fill = off.slice(0, n);
  const adjNode = new Int32Array(2 * m);
  const adjEdge = new Int32Array(2 * m);
  for (let e = 0; e < m; e++) {
    const a = ea[e]!;
    const b = eb[e]!;
    adjNode[fill[a]!] = b;
    adjEdge[fill[a]!++] = e;
    adjNode[fill[b]!] = a;
    adjEdge[fill[b]!++] = e;
  }
  const g: Graph = {
    n,
    x: Float64Array.from(xs),
    y: Float64Array.from(ys),
    m,
    ea: Int32Array.from(ea),
    eb: Int32Array.from(eb),
    elen: Float64Array.from(el),
    ebridge: Uint8Array.from(ebr),
    off,
    adjNode,
    adjEdge,
    index: new Map(),
  };
  // Kantenindex: Gitter mit 50 m, jede Kante in allen Zellen ihres Rechtecks
  for (let e = 0; e < m; e++) {
    const ax = g.x[g.ea[e]!]!, ay = g.y[g.ea[e]!]!, bx = g.x[g.eb[e]!]!, by = g.y[g.eb[e]!]!;
    const ix0 = Math.floor(Math.min(ax, bx) / INDEX_CELL), ix1 = Math.floor(Math.max(ax, bx) / INDEX_CELL);
    const iy0 = Math.floor(Math.min(ay, by) / INDEX_CELL), iy1 = Math.floor(Math.max(ay, by) / INDEX_CELL);
    for (let ix = ix0; ix <= ix1; ix++)
      for (let iy = iy0; iy <= iy1; iy++) {
        const k = cellKey(ix, iy);
        const list = g.index.get(k);
        if (list) list.push(e);
        else g.index.set(k, [e]);
      }
  }
  return g;
}

export interface Snap {
  e: number;
  /** Lage auf der Kante (0 = ea, 1 = eb) */
  t: number;
  x: number;
  y: number;
  d: number;
}

let stampSeen = new Int32Array(0);
let stampQuery = 0;

/** nächste Kante zu einem Punkt innerhalb von maxD (m); `ok` schränkt die Kanten ein (z. B. nur erreichte) */
export function nearestEdge(g: Graph, px: number, py: number, maxD: number, ok?: (e: number) => boolean): Snap | null {
  if (stampSeen.length < g.m) {
    stampSeen = new Int32Array(Math.max(g.m, 1024));
    stampQuery = 0;
  }
  if (++stampQuery > 2_000_000_000) {
    stampSeen.fill(0);
    stampQuery = 1;
  }
  const q = stampQuery;
  const ix0 = Math.floor((px - maxD) / INDEX_CELL), ix1 = Math.floor((px + maxD) / INDEX_CELL);
  const iy0 = Math.floor((py - maxD) / INDEX_CELL), iy1 = Math.floor((py + maxD) / INDEX_CELL);
  let best: Snap | null = null;
  let bestD = maxD;
  for (let ix = ix0; ix <= ix1; ix++)
    for (let iy = iy0; iy <= iy1; iy++) {
      const list = g.index.get(cellKey(ix, iy));
      if (!list) continue;
      for (const e of list) {
        if (stampSeen[e] === q) continue;
        stampSeen[e] = q;
        if (ok && !ok(e)) continue;
        const ax = g.x[g.ea[e]!]!, ay = g.y[g.ea[e]!]!;
        const dx = g.x[g.eb[e]!]! - ax, dy = g.y[g.eb[e]!]! - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
        const cx = ax + t * dx, cy = ay + t * dy;
        const d = Math.hypot(px - cx, py - cy);
        if (d <= bestD) {
          bestD = d;
          best = { e, t, x: cx, y: cy, d };
        }
      }
    }
  return best;
}

/* ------------------------------------------------------------------ */
/* Zusammenhang                                                       */
/* ------------------------------------------------------------------ */

/** Gesamtlänge, ab der ein Netzstück als Hauptnetz gilt (m) – kleinere Stücke sind Höfe, Anlagen, Datenlücken */
const MAIN_COMPONENT_M = 2000;

export interface Components {
  /** Zusammenhangskomponente je Knoten */
  comp: Int32Array;
  /** Kantenlänge je Komponente (m) */
  length: Float64Array;
  /** Komponenten, auf die Randpunkte gelegt werden dürfen (Hauptnetz) */
  main: Uint8Array;
}

const compCache = new WeakMap<Graph, Components>();

/**
 * Zusammenhangskomponenten des Graphen (Breitensuche über die Nachbarschaft). Als Hauptnetz gelten alle Stücke mit mindestens
 * 2 km Wegen; ist das Netz im Ausschnitt insgesamt kleiner (Dorfrand, Testnetz), das größte Stück.
 */
export function components(g: Graph): Components {
  const hit = compCache.get(g);
  if (hit) return hit;
  const comp = new Int32Array(g.n).fill(-1);
  const lens: number[] = [];
  const queue = new Int32Array(g.n);
  for (let s = 0; s < g.n; s++) {
    if (comp[s]! >= 0) continue;
    const c = lens.length;
    let len = 0;
    let head = 0, tail = 0;
    queue[tail++] = s;
    comp[s] = c;
    while (head < tail) {
      const u = queue[head++]!;
      for (let k = g.off[u]!; k < g.off[u + 1]!; k++) {
        const v = g.adjNode[k]!;
        if (v > u) len += g.elen[g.adjEdge[k]!]!; // jede Kante steht zweimal in der Nachbarschaft
        if (comp[v]! < 0) {
          comp[v] = c;
          queue[tail++] = v;
        }
      }
    }
    lens.push(len);
  }
  const length = Float64Array.from(lens);
  let largest = 0;
  for (const l of lens) if (l > largest) largest = l;
  const limit = Math.min(MAIN_COMPONENT_M, largest);
  const main = new Uint8Array(lens.length);
  for (let c = 0; c < lens.length; c++) main[c] = lens[c]! >= limit && lens[c]! > 0 ? 1 : 0;
  const out = { comp, length, main };
  compCache.set(g, out);
  return out;
}

/* ------------------------------------------------------------------ */
/* Dijkstra                                                           */
/* ------------------------------------------------------------------ */

interface Entry {
  /** Randpunkt des Grundstücks */
  bx: number;
  by: number;
  snap: Snap;
}

export interface ReachField {
  g: Graph;
  dist: Float64Array;
  pred: Int32Array;
  /** Knoten direkt von einem Einstieg erreicht: Index des Einstiegs, sonst -1 */
  srcEntry: Int32Array;
  entries: Entry[];
  /** Einstiege je Kante (Ziele auf derselben Kante ohne Umweg über die Endknoten) */
  direct: Map<number, number[]>;
  /** Grundstück (lokal), für Ziele im Grundstück */
  plot: XY[];
}

/** Binärheap über (Kosten, Knoten) mit verzögertem Löschen */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  /** gibt den Knoten zurück; Kosten in this.lastKey */
  lastKey = 0;
  pop(): number {
    const k = this.k, v = this.v;
    const topV = v[0]!;
    this.lastKey = k[0]!;
    const lk = k.pop()!;
    const lv = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && k[r]! < k[l]! ? r : l;
        if (k[c]! >= lk) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return topV;
  }
}

/** Punkte entlang eines geschlossenen Rings im Abstand `step` */
function sampleRing(ring: XY[], step: number): XY[] {
  const out: XY[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/** Netzentfernungen vom Grundstücksrand; `maxCost` begrenzt die Suche (m) */
export function reachFrom(g: Graph, plot: XY[], maxCost = Infinity): ReachField {
  const dist = new Float64Array(g.n).fill(Infinity);
  const pred = new Int32Array(g.n).fill(-1);
  const srcEntry = new Int32Array(g.n).fill(-1);
  const entries: Entry[] = [];
  const direct = new Map<number, number[]>();
  const samples = plot.length >= 2 ? sampleRing(plot, BOUNDARY_STEP) : plot.slice();
  // nur Kanten des Hauptnetzes: ein Einstieg auf einem abgeschnittenen Hofweg brächte keine Erreichbarkeit
  const { comp, main } = components(g);
  const onMain = (e: number) => main[comp[g.ea[e]!]!] === 1;
  for (const s of samples) {
    const snap = nearestEdge(g, s.x, s.y, ENTRY_SNAP, onMain);
    if (snap) entries.push({ bx: s.x, by: s.y, snap });
  }
  if (!entries.length) {
    // Grundstück abseits des Netzes: die nächste Kante je Randpunkt, nur die besten wenigen
    const far = samples.map((s) => ({ s, snap: nearestEdge(g, s.x, s.y, ENTRY_SNAP_FALLBACK, onMain) })).filter((c) => c.snap) as { s: XY; snap: Snap }[];
    far.sort((a, b) => a.snap.d - b.snap.d);
    for (const c of far.slice(0, 3)) entries.push({ bx: c.s.x, by: c.s.y, snap: c.snap });
  }
  const heap = new Heap();
  entries.forEach((en, i) => {
    const { e, t, d } = en.snap;
    const len = g.elen[e]!;
    const list = direct.get(e);
    if (list) list.push(i);
    else direct.set(e, [i]);
    for (const [nd, c] of [[g.ea[e]!, d + t * len], [g.eb[e]!, d + (1 - t) * len]] as [number, number][]) {
      if (c < dist[nd]!) {
        dist[nd] = c;
        srcEntry[nd] = i;
        pred[nd] = -1;
        heap.push(c, nd);
      }
    }
  });
  const done = new Uint8Array(g.n);
  while (heap.size) {
    const u = heap.pop();
    const du = heap.lastKey;
    if (done[u] || du > dist[u]!) continue;
    done[u] = 1;
    if (du > maxCost) break;
    for (let k = g.off[u]!; k < g.off[u + 1]!; k++) {
      const v = g.adjNode[k]!;
      const nd = du + g.elen[g.adjEdge[k]!]!;
      if (nd < dist[v]!) {
        dist[v] = nd;
        pred[v] = u;
        srcEntry[v] = -1;
        heap.push(nd, v);
      }
    }
  }
  return { g, dist, pred, srcEntry, entries, direct, plot };
}

/** Kosten an der Stelle s (0–1) der Kante e und woher (Knoten ea/eb oder Einstieg) */
function costOnEdge(f: ReachField, e: number, s: number): { cost: number; via: 'a' | 'b' | 'entry'; entry: number } {
  const len = f.g.elen[e]!;
  let cost = f.dist[f.g.ea[e]!]! + s * len;
  let via: 'a' | 'b' | 'entry' = 'a';
  let entry = -1;
  const cb = f.dist[f.g.eb[e]!]! + (1 - s) * len;
  if (cb < cost) {
    cost = cb;
    via = 'b';
  }
  const list = f.direct.get(e);
  if (list)
    for (const i of list) {
      const en = f.entries[i]!;
      const c = en.snap.d + Math.abs(s - en.snap.t) * len;
      if (c < cost) {
        cost = c;
        via = 'entry';
        entry = i;
      }
    }
  return { cost, via, entry };
}

function pointInRing(px: number, py: number, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Kante von der Suche erreicht (ein Endknoten mit Entfernung oder ein Einstieg auf der Kante) */
function reachedEdge(f: ReachField): (e: number) => boolean {
  return (e) => Number.isFinite(f.dist[f.g.ea[e]!]!) || Number.isFinite(f.dist[f.g.eb[e]!]!) || f.direct.has(e);
}

/** Netzentfernung (m) zu einem Punkt: Lot auf die nächste erreichte Kante + Weg im Netz; null = nicht erreichbar */
export function costAt(f: ReachField, px: number, py: number, maxSnap = TARGET_SNAP): number | null {
  if (f.plot.length >= 3 && pointInRing(px, py, f.plot)) return 0;
  const s = nearestEdge(f.g, px, py, maxSnap, reachedEdge(f));
  if (!s) return null;
  const c = costOnEdge(f, s.e, s.t).cost + s.d;
  return Number.isFinite(c) ? c : null;
}

/** Weg vom Grundstücksrand zum Punkt (lokale Meter) und Länge; null = nicht erreichbar */
export function pathTo(f: ReachField, px: number, py: number, maxSnap = TARGET_SNAP): { pts: XY[]; length: number } | null {
  if (f.plot.length >= 3 && pointInRing(px, py, f.plot)) return { pts: [{ x: px, y: py }], length: 0 };
  const s = nearestEdge(f.g, px, py, maxSnap, reachedEdge(f));
  if (!s) return null;
  const { cost, via, entry } = costOnEdge(f, s.e, s.t);
  if (!Number.isFinite(cost)) return null;
  const g = f.g;
  const rev: XY[] = [{ x: px, y: py }, { x: s.x, y: s.y }];
  let ent = entry;
  if (via !== 'entry') {
    let u = via === 'a' ? g.ea[s.e]! : g.eb[s.e]!;
    for (let guard = 0; guard <= g.n; guard++) {
      rev.push({ x: g.x[u]!, y: g.y[u]! });
      const p = f.pred[u]!;
      if (p < 0) {
        ent = f.srcEntry[u]!;
        break;
      }
      u = p;
    }
  }
  const en = f.entries[ent];
  if (en) rev.push({ x: en.snap.x, y: en.snap.y }, { x: en.bx, y: en.by });
  const pts = rev.reverse().filter((p, i, a) => i === 0 || Math.hypot(p.x - a[i - 1]!.x, p.y - a[i - 1]!.y) > 0.05);
  return { pts, length: cost + s.d };
}

/* ------------------------------------------------------------------ */
/* Isochronen                                                         */
/* ------------------------------------------------------------------ */

export interface WaterInput {
  /** Wasserflächen (lokal) */
  areas: XY[][];
  /** Löcher der Wasserflächen (Inseln, lokal): gehören nicht zur Wasserfläche */
  holes?: XY[][];
  /** Flusslinien mit Breite (m) */
  lines: { pts: XY[]; width: number }[];
}

interface Raster {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
}

/** Ring-Füllung auf Zellmitten (gerade-ungerade Regel, Zeilen-Scan) */
function fillRings(r: Raster, rings: XY[][], out: Uint8Array): void {
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let ymin = Infinity, ymax = -Infinity;
    for (const p of ring) {
      if (p.y < ymin) ymin = p.y;
      if (p.y > ymax) ymax = p.y;
    }
    const j0 = Math.max(0, Math.floor((ymin - r.y0) / CELL)), j1 = Math.min(r.ny - 1, Math.ceil((ymax - r.y0) / CELL));
    const xs: number[] = [];
    for (let j = j0; j <= j1; j++) {
      const cy = r.y0 + (j + 0.5) * CELL;
      xs.length = 0;
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const a = ring[i]!, b = ring[k]!;
        if (a.y > cy !== b.y > cy) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k]! - r.x0) / CELL - 0.5));
        const i1 = Math.min(r.nx - 1, Math.floor((xs[k + 1]! - r.x0) / CELL - 0.5));
        for (let i = i0; i <= i1; i++) out[j * r.nx + i] = 1;
      }
    }
  }
}

function waterMask(r: Raster, water: WaterInput): Uint8Array {
  const m = new Uint8Array(r.nx * r.ny);
  fillRings(r, water.areas, m);
  if (water.holes?.length) {
    const isl = new Uint8Array(m.length);
    fillRings(r, water.holes, isl);
    for (let i = 0; i < m.length; i++) if (isl[i]) m[i] = 0;
  }
  for (const l of water.lines) {
    const half = Math.max(2, l.width / 2);
    for (let k = 1; k < l.pts.length; k++) {
      const a = l.pts[k - 1]!, b = l.pts[k]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(len / (CELL / 2)));
      for (let s = 0; s <= n; s++) {
        const px = a.x + ((b.x - a.x) * s) / n, py = a.y + ((b.y - a.y) * s) / n;
        const i0 = Math.floor((px - half - r.x0) / CELL), i1 = Math.floor((px + half - r.x0) / CELL);
        const j0 = Math.floor((py - half - r.y0) / CELL), j1 = Math.floor((py + half - r.y0) / CELL);
        for (let j = Math.max(0, j0); j <= Math.min(r.ny - 1, j1); j++)
          for (let i = Math.max(0, i0); i <= Math.min(r.nx - 1, i1); i++) {
            const cx = r.x0 + (i + 0.5) * CELL, cy = r.y0 + (j + 0.5) * CELL;
            if ((cx - px) ** 2 + (cy - py) ** 2 <= half * half) m[j * r.nx + i] = 1;
          }
      }
    }
  }
  return m;
}

/** Raster der kleinsten Netzentfernung je Zelle (erreichte Kantenstücke mit Puffer); Grundstück = 0 */
function costRaster(f: ReachField, maxCost: number, water: WaterInput | undefined, half: number): { r: Raster; cost: Float32Array } {
  const nx = Math.ceil((2 * half) / CELL);
  const r: Raster = { x0: -half, y0: -half, nx, ny: nx };
  const cost = new Float32Array(nx * nx).fill(Infinity);
  const wm = water ? waterMask(r, water) : null;
  const offs: [number, number][] = [];
  const rc = Math.ceil(BUFFER / CELL);
  for (let dj = -rc; dj <= rc; dj++) for (let di = -rc; di <= rc; di++) if ((di * CELL) ** 2 + (dj * CELL) ** 2 <= BUFFER * BUFFER) offs.push([di, dj]);
  const g = f.g;
  const stamp = (px: number, py: number, c: number, bridge: boolean) => {
    const ci = Math.floor((px - r.x0) / CELL), cj = Math.floor((py - r.y0) / CELL);
    for (const [di, dj] of offs) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= nx || j >= nx) continue;
      const k = j * nx + i;
      if (wm && wm[k] && !bridge && !(di === 0 && dj === 0)) continue;
      if (c < cost[k]!) cost[k] = c;
    }
  };
  for (let e = 0; e < g.m; e++) {
    const da = f.dist[g.ea[e]!]!, db = f.dist[g.eb[e]!]!;
    if (Math.min(da, db) > maxCost && !f.direct.has(e)) continue;
    const len = g.elen[e]!;
    const n = Math.max(1, Math.ceil(len / SAMPLE_STEP));
    const ax = g.x[g.ea[e]!]!, ay = g.y[g.ea[e]!]!, bx = g.x[g.eb[e]!]!, by = g.y[g.eb[e]!]!;
    const bridge = g.ebridge[e] === 1;
    for (let k = 0; k <= n; k++) {
      const s = k / n;
      const c = costOnEdge(f, e, s).cost;
      if (c > maxCost) continue;
      stamp(ax + (bx - ax) * s, ay + (by - ay) * s, c, bridge);
    }
  }
  // Einstiege (gerade Verbindung Rand → Netz) und das Grundstück selbst
  for (const en of f.entries) {
    const n = Math.max(1, Math.ceil(en.snap.d / SAMPLE_STEP));
    for (let k = 0; k <= n; k++) stamp(en.bx + ((en.snap.x - en.bx) * k) / n, en.by + ((en.snap.y - en.by) * k) / n, (en.snap.d * k) / n, false);
  }
  const plotMask = new Uint8Array(nx * nx);
  fillRings(r, [f.plot], plotMask);
  for (let k = 0; k < plotMask.length; k++) if (plotMask[k]) cost[k] = 0;
  return { r, cost };
}

/** Außenkonturen der Zellen mit cost ≤ limit (gegen den Uhrzeigersinn, Innen links); Löcher entfallen */
function traceOuter(r: Raster, cost: Float32Array, limit: number): XY[][] {
  const { nx, ny } = r;
  const W = nx + 1;
  const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && cost[j * nx + i]! <= limit;
  // gerichtete Randkanten: je Gitterpunkt bis zu zwei ausgehende (Richtung 0 = O, 1 = N, 2 = W, 3 = S)
  const out = new Map<number, number[]>();
  const add = (vi: number, vj: number, dir: number) => {
    const k = vj * W + vi;
    const l = out.get(k);
    if (l) l.push(dir);
    else out.set(k, [dir]);
  };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!inside(i, j)) continue;
      if (!inside(i, j - 1)) add(i, j, 0);
      if (!inside(i + 1, j)) add(i + 1, j, 1);
      if (!inside(i, j + 1)) add(i + 1, j + 1, 2);
      if (!inside(i - 1, j)) add(i, j + 1, 3);
    }
  const DI = [1, 0, -1, 0];
  const DJ = [0, 1, 0, -1];
  const rings: XY[][] = [];
  for (const [startK, list] of out) {
    while (list.length) {
      const si = startK % W, sj = Math.floor(startK / W);
      let vi = si, vj = sj;
      let dir = list.pop()!;
      const pts: XY[] = [];
      let lastDir = -1;
      for (let guard = 0; guard < 4 * (nx + 1) * (ny + 1); guard++) {
        if (dir !== lastDir) pts.push({ x: r.x0 + vi * CELL, y: r.y0 + vj * CELL });
        lastDir = dir;
        vi += DI[dir]!;
        vj += DJ[dir]!;
        // zurück am Anfang: Ring geschlossen (ein Sattelpunkt am Anfang behält seine zweite Kante für den nächsten Ring)
        if (vi === si && vj === sj) break;
        const k = vj * W + vi;
        const l = out.get(k);
        if (!l || !l.length) break;
        // Sattelpunkt: links abbiegen bevorzugen, dann geradeaus, dann rechts
        const pref = [(dir + 1) % 4, dir, (dir + 3) % 4];
        let pick = -1;
        for (const d of pref) {
          const at = l.indexOf(d);
          if (at >= 0) {
            pick = at;
            break;
          }
        }
        if (pick < 0) pick = 0;
        dir = l.splice(pick, 1)[0]!;
      }
      if (pts.length >= 4 && signedArea(pts) >= MIN_RING_AREA) rings.push(pts);
    }
  }
  return rings;
}

export function signedArea(ring: XY[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]!.x - ring[i]!.x) * (ring[j]!.y + ring[i]!.y);
  return a / 2;
}

/** Douglas-Peucker für einen offenen Linienzug */
export function simplifyLine(pts: XY[], tol: number): XY[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a]!, B = pts[b]!;
    const dx = B.x - A.x, dy = B.y - A.y;
    const len = Math.hypot(dx, dy);
    let best = -1, dmax = tol;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i]!;
      const d = len ? Math.abs(dy * (P.x - A.x) - dx * (P.y - A.y)) / len : Math.hypot(P.x - A.x, P.y - A.y);
      if (d > dmax) {
        dmax = d;
        best = i;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** geschlossenen Ring vereinfachen (an zwei entfernten Punkten geteilt) */
function simplifyRing(ring: XY[], tol: number): XY[] {
  if (ring.length <= 4) return ring;
  let far = 0, fd = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = (ring[i]!.x - ring[0]!.x) ** 2 + (ring[i]!.y - ring[0]!.y) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = simplifyLine(ring.slice(0, far + 1), tol);
  const b = simplifyLine([...ring.slice(far), ring[0]!], tol);
  return [...a, ...b.slice(1, -1)];
}

/** Chaikin-Glättung eines geschlossenen Rings */
function chaikin(ring: XY[], iterations: number): XY[] {
  let cur = ring;
  for (let it = 0; it < iterations; it++) {
    const next: XY[] = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i]!, b = cur[(i + 1) % cur.length]!;
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y }, { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    cur = next;
  }
  return cur;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
export function toFlat(pts: XY[]): Flat {
  const out: Flat = [];
  for (const p of pts) out.push(r1(p.x), r1(p.y));
  return out;
}

/** Isochronen (Außenringe) je Reichweite in Metern Netzentfernung */
export function isochrones(f: ReachField, limitsM: number[], water?: WaterInput, maxHalf = 1700): Flat[][] {
  const maxCost = Math.max(...limitsM);
  // Ausdehnung: Grundstück + größte Reichweite + Puffer, höchstens der Planausschnitt
  let ext = 0;
  for (const p of f.plot) ext = Math.max(ext, Math.abs(p.x), Math.abs(p.y));
  const half = Math.min(maxHalf, Math.ceil((ext + maxCost + BUFFER + ENTRY_SNAP + 2 * CELL) / CELL) * CELL);
  const { r, cost } = costRaster(f, maxCost, water, half);
  return limitsM.map((lim) =>
    traceOuter(r, cost, lim)
      .map((ring) => simplifyRing(chaikin(simplifyRing(ring, CELL * 0.6), 2), 1))
      .filter((ring) => ring.length >= 3)
      .sort((a, b) => signedArea(b) - signedArea(a))
      .map(toFlat),
  );
}

/* ------------------------------------------------------------------ */
/* Erreichbarkeit einer Fortbewegung                                  */
/* ------------------------------------------------------------------ */

export interface ReachInput {
  ways: RawWay[];
  to: (p: [number, number]) => XY;
  plot: XY[];
  pois: MapPoi[];
  water?: WaterInput;
  /** Planausschnitt (m) */
  radius: number;
}

export const metresPerMinute = (mode: TravelMode) => (SPEED_KMH[mode] * 1000) / 60;

/** Isochronen, nächstes Ziel je Kategorie mit Weg, Netzentfernung je Ziel; gibt auch das Feld für weitere Abfragen zurück */
export function computeReach(mode: TravelMode, input: ReachInput, graph?: Graph): { reach: Reach; field: ReachField } {
  const g = graph ?? buildGraph(input.ways, mode, input.to);
  const field = reachFrom(g, input.plot);
  const mpm = metresPerMinute(mode);
  const limits = ISO_MINUTES[mode].map((m) => m * mpm);
  const rings = isochrones(field, limits, input.water, input.radius + 100);
  const isos: Isochrone[] = ISO_MINUTES[mode].map((minutes, i) => ({ minutes, rings: rings[i]! }));
  const poiNet: Record<string, number> = {};
  const best = new Map<PoiCategory, { poi: MapPoi; cost: number }>();
  for (const p of input.pois) {
    const c = costAt(field, p.at[0], p.at[1]);
    if (c === null) continue;
    poiNet[p.id] = Math.round(c);
    const b = best.get(p.category);
    if (!b || c < b.cost) best.set(p.category, { poi: p, cost: c });
  }
  const routes: MapRoute[] = [];
  for (const [category, { poi }] of best) {
    const path = pathTo(field, poi.at[0], poi.at[1]);
    if (!path) continue;
    const length = Math.round(path.length);
    const air = Math.round(poi.air);
    routes.push({
      category,
      poiId: poi.id,
      pts: toFlat(path.pts),
      length,
      air,
      detour: air > 0 ? Math.max(1, Math.round((length / air) * 100) / 100) : 1,
      minutes: Math.round((path.length / mpm) * 10) / 10,
    });
  }
  // Wege zu allen übrigen Zielen in der größten Reichweite (für das angeklickte Ziel), vereinfacht auf 2 m
  const paths: Record<string, Flat> = {};
  const onRoute = new Set(routes.map((r) => r.poiId));
  const maxCost = limits[limits.length - 1]!;
  for (const p of input.pois) {
    const c = poiNet[p.id];
    if (c === undefined || c > maxCost || onRoute.has(p.id)) continue;
    const path = pathTo(field, p.at[0], p.at[1]);
    if (path && path.pts.length >= 2) paths[p.id] = toFlat(simplifyLine(path.pts, 2));
  }
  return { reach: { mode, speedKmh: SPEED_KMH[mode], isochrones: isos, routes, poiNet, paths }, field };
}
