// Standort-Tool (Dok. 59), Ansicht „Netz & Struktur“: automatisch vorgeschlagene Hauptachsen, Knoten, Schienenlinien mit
// Haltestellen, Grünzüge, Barrieren, Brücken und Kennzahlen für die Befunde. Der Nutzer kann Achsen und Grünzüge verschieben,
// löschen und eigene zeichnen (SiteMapEdits) – hier entsteht nur der Vorschlag.
//
// Alles in lokalen Metern (x Ost, y Nord) relativ zum Grundstücksschwerpunkt; reine Funktionen ohne Datei- oder Netzzugriff.
import type { Flat, GreenKind, MapPoi, RailKind, RawRoute, StreetClass, StructAxis, StructCorridor, StructNode, Structure } from './mapTypes.js';
import { metresPerMinute, signedArea, simplifyLine, toFlat, type XY } from './routing.js';

export interface LocalWay {
  id: number;
  pts: XY[];
  cls: StreetClass;
  name?: string;
  bridge?: boolean;
  tunnel?: boolean;
}

export interface StructureInput {
  /** Planausschnitt (m) */
  radius: number;
  /** Grundstück (Ring, lokal) */
  plot: XY[];
  ways: LocalWay[];
  rail: { pts: XY[]; kind: RailKind; ref?: string; name?: string; id?: number }[];
  /** ÖPNV-Linien (Route-Relationen): Wege über die OSM-Ids aus `ways` (Bus) bzw. `rail` */
  routes?: RawRoute[];
  water: XY[][];
  waterLines: { pts: XY[]; kind: 'river' | 'canal' | 'stream'; width: number; name?: string }[];
  green: { ring: XY[]; kind: GreenKind; name?: string }[];
  /** Ziele (für Haltestellen) */
  pois: MapPoi[];
  /** Netzentfernung zu Fuß (m) zu einem Punkt; null = nicht erreichbar */
  walkCost?: (x: number, y: number) => number | null;
}

const AXIS_CLASSES = new Set<StreetClass>(['motorway', 'primary', 'secondary', 'tertiary']);
/** Mindestlänge einer Achse im Ausschnitt (m) */
const MIN_AXIS_M = 150;
/** parallele Richtungsfahrbahnen gleichen Namens: näher als das (m) → eine Achse */
const DUAL_CARRIAGEWAY_M = 30;
/** Knoten: Achsenpunkte näher als das (m) bilden einen Knoten */
const NODE_CLUSTER_M = 45;
/** Achsenende so nah am Ausschnittrand (m): Achse läuft weiter (Pfeil) */
const EDGE_TOLERANCE_M = 40;
/** Grünzug: Mindestfläche der verbundenen Flächen (m²) */
const CORRIDOR_MIN_AREA = 10_000;
/** Grünzug: größter Abstand zweier Flächen (m) */
const CORRIDOR_MAX_GAP = 600;
/** Grünzug: Flächen näher als das (m) gelten als zusammenhängend, kein eigener Zug */
const CORRIDOR_TOUCH = 20;
const MAX_CORRIDORS = 10;
/** Mindestbreite eines Gewässers als Barriere (m) */
const WATER_BARRIER_WIDTH = 8;

/* ------------------------------------------------------------------ */
/* Geometrie                                                          */
/* ------------------------------------------------------------------ */

export function lineLength(pts: XY[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  return s;
}

function closestOnSeg(p: XY, a: XY, b: XY): { x: number; y: number; d: number } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  const x = a.x + t * dx, y = a.y + t * dy;
  return { x, y, d: Math.hypot(p.x - x, p.y - y) };
}

/** nächster Punkt auf einem Linienzug (closed: Ring) */
export function closestOnPolyline(p: XY, pts: XY[], closed = false): { x: number; y: number; d: number } {
  let best = { x: pts[0]?.x ?? p.x, y: pts[0]?.y ?? p.y, d: pts[0] ? Math.hypot(p.x - pts[0].x, p.y - pts[0].y) : Infinity };
  const n = pts.length;
  for (let i = 1; i < n + (closed ? 1 : 0); i++) {
    const c = closestOnSeg(p, pts[i - 1]!, pts[i % n]!);
    if (c.d < best.d) best = c;
  }
  return best;
}

export function pointInRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Abstand eines Punkts zum Grundstück (0 innen) */
export function distToPlot(p: XY, plot: XY[]): number {
  if (plot.length >= 3 && pointInRing(p, plot)) return 0;
  return closestOnPolyline(p, plot, true).d;
}

function segIntersect(a: XY, b: XY, c: XY, d: XY): boolean {
  const o = (p: XY, q: XY, r: XY) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** kleinster Abstand zweier Linienzüge (Ringe: closed) inkl. der beiden nächsten Punkte */
function polylineGap(A: XY[], B: XY[], closedA: boolean, closedB: boolean): { d: number; p: XY; q: XY } {
  let best = { d: Infinity, p: A[0]!, q: B[0]! };
  for (const a of A) {
    const c = closestOnPolyline(a, B, closedB);
    if (c.d < best.d) best = { d: c.d, p: a, q: { x: c.x, y: c.y } };
  }
  for (const b of B) {
    const c = closestOnPolyline(b, A, closedA);
    if (c.d < best.d) best = { d: c.d, p: { x: c.x, y: c.y }, q: b };
  }
  return best;
}

export interface ClippedPiece {
  pts: XY[];
  cutStart: boolean;
  cutEnd: boolean;
}

/** Linienzug auf den Kreis (Radius R um 0/0) zuschneiden; Teile mit Angabe, ob sie am Kreisrand abgeschnitten sind */
export function clipToCircle(pts: XY[], R: number): ClippedPiece[] {
  const out: ClippedPiece[] = [];
  const inside = (p: XY) => p.x * p.x + p.y * p.y <= R * R;
  /** Schnittparameter t (0–1) der Strecke a→b mit dem Kreis */
  const cross = (a: XY, b: XY): number[] => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const A = dx * dx + dy * dy;
    const B = 2 * (a.x * dx + a.y * dy);
    const C = a.x * a.x + a.y * a.y - R * R;
    const disc = B * B - 4 * A * C;
    if (A === 0 || disc < 0) return [];
    const s = Math.sqrt(disc);
    return [(-B - s) / (2 * A), (-B + s) / (2 * A)].filter((t) => t > 0 && t < 1).sort((p, q) => p - q);
  };
  const at = (a: XY, b: XY, t: number): XY => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  let cur: XY[] | null = inside(pts[0]!) ? [pts[0]!] : null;
  let curCutStart = false;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const ts = cross(a, b);
    for (const t of ts) {
      const q = at(a, b, t);
      if (cur) {
        cur.push(q);
        out.push({ pts: cur, cutStart: curCutStart, cutEnd: true });
        cur = null;
      } else {
        cur = [q];
        curCutStart = true;
      }
    }
    if (cur && inside(b)) cur.push(b);
  }
  if (cur) out.push({ pts: cur, cutStart: curCutStart, cutEnd: false });
  // Enden dicht am Rand: der Datenausschnitt endet dort, die Linie läuft weiter
  for (const p of out) {
    const s = p.pts[0]!, e = p.pts[p.pts.length - 1]!;
    if (!p.cutStart && Math.hypot(s.x, s.y) >= R - EDGE_TOLERANCE_M) p.cutStart = true;
    if (!p.cutEnd && Math.hypot(e.x, e.y) >= R - EDGE_TOLERANCE_M) p.cutEnd = true;
  }
  return out.filter((p) => p.pts.length >= 2);
}

/* ------------------------------------------------------------------ */
/* Linien zu durchgehenden Zügen verbinden                            */
/* ------------------------------------------------------------------ */

const keyOf = (p: XY) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;

function dirAt(pts: XY[], atEnd: boolean): XY {
  const a = atEnd ? pts[pts.length - 2]! : pts[1]!;
  const b = atEnd ? pts[pts.length - 1]! : pts[0]!;
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

/**
 * Linien einer Gruppe an gemeinsamen Endpunkten zu Zügen verbinden; an Verzweigungen wird die geradeste Fortsetzung genommen.
 * Gibt je Zug die Punkte und die beteiligten Ids zurück.
 */
export function chainLines<T extends { pts: XY[]; id: number }>(lines: T[]): { pts: XY[]; ids: number[] }[] {
  const ends = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (l.pts.length < 2) return;
    for (const p of [l.pts[0]!, l.pts[l.pts.length - 1]!]) {
      const k = keyOf(p);
      const list = ends.get(k);
      if (list) list.push(i);
      else ends.set(k, [i]);
    }
  });
  const used = new Uint8Array(lines.length);
  const out: { pts: XY[]; ids: number[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (used[i] || lines[i]!.pts.length < 2) continue;
    used[i] = 1;
    let pts = lines[i]!.pts.slice();
    const ids = [lines[i]!.id];
    // erst am Ende, dann am Anfang (umgedreht) verlängern
    for (let side = 0; side < 2; side++) {
      for (;;) {
        const end = pts[pts.length - 1]!;
        const dir = dirAt(pts, true);
        let pick = -1, pickRev = false, best = -Infinity;
        for (const j of ends.get(keyOf(end)) ?? []) {
          if (used[j]) continue;
          const lp = lines[j]!.pts;
          const rev = keyOf(lp[0]!) !== keyOf(end);
          const seq = rev ? lp.slice().reverse() : lp;
          const d2 = dirAt(seq, false);
          // Fortsetzung: Richtung vom Anschlusspunkt weg ≈ bisherige Richtung
          const straight = -(dir.x * d2.x + dir.y * d2.y);
          if (straight > best) {
            best = straight;
            pick = j;
            pickRev = rev;
          }
        }
        if (pick < 0) break;
        used[pick] = 1;
        const lp = lines[pick]!.pts;
        const seq = pickRev ? lp.slice().reverse() : lp;
        pts = pts.concat(seq.slice(1));
        ids.push(lines[pick]!.id);
      }
      pts.reverse();
    }
    out.push({ pts, ids });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Achsen und Knoten                                                  */
/* ------------------------------------------------------------------ */

type AxisCls = StructAxis['cls'];
const CLS_RANK: Record<AxisCls, number> = { motorway: 0, primary: 1, secondary: 2, tertiary: 3 };

/** Anteil der Punkte von `a` (alle 10 m), die näher als `tol` an `b` liegen */
function coveredShare(a: XY[], b: XY[], tol: number): number {
  const len = lineLength(a);
  const n = Math.max(2, Math.ceil(len / 10));
  let hit = 0;
  let acc = 0, seg = 1, segStart = 0;
  for (let k = 0; k <= n; k++) {
    const s = (len * k) / n;
    while (seg < a.length - 1 && segStart + Math.hypot(a[seg]!.x - a[seg - 1]!.x, a[seg]!.y - a[seg - 1]!.y) < s) {
      segStart += Math.hypot(a[seg]!.x - a[seg - 1]!.x, a[seg]!.y - a[seg - 1]!.y);
      seg++;
    }
    const p0 = a[seg - 1]!, p1 = a[seg]!;
    const sl = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
    const t = Math.min(1, Math.max(0, (s - segStart) / sl));
    const p = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
    if (closestOnPolyline(p, b).d <= tol) hit++;
    acc++;
  }
  return acc ? hit / acc : 0;
}

export function analyseAxes(ways: LocalWay[], radius: number): { axes: StructAxis[]; nameKey: Map<string, string> } {
  const groups = new Map<string, LocalWay[]>();
  for (const w of ways) {
    if (!AXIS_CLASSES.has(w.cls) || w.pts.length < 2) continue;
    const k = `${w.cls}|${w.name ?? ''}`;
    const g = groups.get(k);
    if (g) g.push(w);
    else groups.set(k, [w]);
  }
  type Cand = { cls: AxisCls; name?: string; pts: XY[]; minId: number; len: number };
  const cands: Cand[] = [];
  for (const [k, list] of groups) {
    const cls = k.split('|')[0] as AxisCls;
    const name = list[0]!.name;
    for (const c of chainLines(list)) cands.push({ cls, ...(name ? { name } : {}), pts: c.pts, minId: Math.min(...c.ids), len: lineLength(c.pts) });
  }
  // Richtungsfahrbahnen: die kürzere Linie gleichen Namens und gleicher Klasse entfällt, wenn sie fast ganz neben der längeren liegt
  cands.sort((a, b) => b.len - a.len);
  const kept: Cand[] = [];
  for (const c of cands) {
    const twin = kept.find((k) => k.cls === c.cls && (k.name ?? '') === (c.name ?? '') && (c.name || c.cls === 'motorway') && coveredShare(c.pts, k.pts, DUAL_CARRIAGEWAY_M) >= 0.75);
    if (!twin) kept.push(c);
  }
  const axes: StructAxis[] = [];
  const nameKey = new Map<string, string>();
  for (const c of kept) {
    const pieces = clipToCircle(simplifyLine(c.pts, 1.5), radius);
    pieces.forEach((p, i) => {
      if (lineLength(p.pts) < MIN_AXIS_M) return;
      const id = `ax-${c.cls[0]}${c.minId}${pieces.length > 1 ? `-${i}` : ''}`;
      axes.push({ id, pts: toFlat(p.pts), cls: c.cls, ...(c.name ? { name: c.name } : {}), cutStart: p.cutStart, cutEnd: p.cutEnd });
      nameKey.set(id, c.name ? `n:${c.name}` : `i:${c.cls}${c.minId}`);
    });
  }
  axes.sort((a, b) => CLS_RANK[a.cls] - CLS_RANK[b.cls]);
  return { axes, nameKey };
}

const fromFlat = (f: Flat): XY[] => {
  const out: XY[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
};

/** Knoten: Punkte, an denen sich mindestens zwei verschiedene Achsen treffen, Grad = Zahl der Achsenarme */
export function analyseNodes(axes: StructAxis[], nameKey: Map<string, string>): StructNode[] {
  type Hit = { p: XY; key: string; arms: number };
  const byPoint = new Map<string, Hit[]>();
  for (const a of axes) {
    const pts = fromFlat(a.pts);
    const key = nameKey.get(a.id) ?? a.id;
    pts.forEach((p, i) => {
      const arms = i === 0 || i === pts.length - 1 ? 1 : 2;
      const k = keyOf({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
      const l = byPoint.get(k);
      const h = { p, key, arms };
      if (l) l.push(h);
      else byPoint.set(k, [h]);
    });
  }
  // gemeinsame Punkte verschiedener Achsen; dazu echte Kreuzungen ohne gemeinsamen Punkt (vereinfachte Linien)
  const hits: Hit[][] = [...byPoint.values()].filter((l) => new Set(l.map((h) => h.key)).size >= 2);
  const lines = axes.map((a) => fromFlat(a.pts));
  const boxes = lines.map(bbox);
  for (let i = 0; i < axes.length; i++)
    for (let j = i + 1; j < axes.length; j++) {
      const ki = nameKey.get(axes[i]!.id), kj = nameKey.get(axes[j]!.id);
      if (ki === kj) continue;
      const bi = boxes[i]!, bj = boxes[j]!;
      if (bi[2] < bj[0] || bj[2] < bi[0] || bi[3] < bj[1] || bj[3] < bi[1]) continue;
      const A = lines[i]!, B = lines[j]!;
      for (let a = 1; a < A.length; a++)
        for (let b = 1; b < B.length; b++) {
          const p0 = A[a - 1]!, p1 = A[a]!, q0 = B[b - 1]!, q1 = B[b]!;
          if (Math.max(p0.x, p1.x) < Math.min(q0.x, q1.x) || Math.max(q0.x, q1.x) < Math.min(p0.x, p1.x)) continue;
          if (Math.max(p0.y, p1.y) < Math.min(q0.y, q1.y) || Math.max(q0.y, q1.y) < Math.min(p0.y, p1.y)) continue;
          if (!segIntersect(p0, p1, q0, q1)) continue;
          const d = (p1.x - p0.x) * (q1.y - q0.y) - (p1.y - p0.y) * (q1.x - q0.x);
          const t = ((q0.x - p0.x) * (q1.y - q0.y) - (q0.y - p0.y) * (q1.x - q0.x)) / d;
          const p = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
          hits.push([{ p, key: ki ?? axes[i]!.id, arms: 2 }, { p, key: kj ?? axes[j]!.id, arms: 2 }]);
        }
    }
  // zusammenfassen (komplexe Kreuzungen, versetzte Einmündungen)
  const clusters: { sx: number; sy: number; n: number; arms: Map<string, number> }[] = [];
  for (const l of hits) {
    const p = l[0]!.p;
    let c = clusters.find((q) => Math.hypot(q.sx / q.n - p.x, q.sy / q.n - p.y) <= NODE_CLUSTER_M);
    if (!c) {
      c = { sx: 0, sy: 0, n: 0, arms: new Map() };
      clusters.push(c);
    }
    c.sx += p.x;
    c.sy += p.y;
    c.n++;
    for (const h of l) c.arms.set(h.key, Math.min(2, Math.max(c.arms.get(h.key) ?? 0, h.arms)));
  }
  const nodes: StructNode[] = [];
  for (const c of clusters) {
    if (c.arms.size < 2) continue;
    const degree = [...c.arms.values()].reduce((s, v) => s + v, 0);
    if (degree < 3) continue;
    const x = Math.round((c.sx / c.n) * 10) / 10, y = Math.round((c.sy / c.n) * 10) / 10;
    nodes.push({ id: `nd-${Math.round(x)}_${Math.round(y)}`, at: [x, y], degree });
  }
  return nodes;
}

/* ------------------------------------------------------------------ */
/* Grünzüge                                                           */
/* ------------------------------------------------------------------ */

interface GreenCand {
  ring: XY[];
  name?: string;
  area: number;
  box: [number, number, number, number];
  key: string;
}

function bbox(pts: XY[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return [x0, y0, x1, y1];
}

/** leicht gebogene, geglättete Verbindung p → q (quadratische Bézierkurve) */
function bow(p: XY, q: XY): XY[] {
  const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
  const dx = q.x - p.x, dy = q.y - p.y;
  const c = { x: mx - dy * 0.08, y: my + dx * 0.08 };
  const out: XY[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    out.push({ x: (1 - t) ** 2 * p.x + 2 * (1 - t) * t * c.x + t * t * q.x, y: (1 - t) ** 2 * p.y + 2 * (1 - t) * t * c.y + t * t * q.y });
  }
  return out;
}

function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function analyseCorridors(input: Pick<StructureInput, 'green' | 'water' | 'waterLines' | 'radius' | 'plot'>): StructCorridor[] {
  const R = input.radius;
  const cands: GreenCand[] = [];
  const addCand = (ring: XY[], name?: string) => {
    if (ring.length < 3) return;
    const area = Math.abs(signedArea(ring));
    if (area < CORRIDOR_MIN_AREA) return;
    const box = bbox(ring);
    // nur Flächen, die den Ausschnitt berühren
    if (box[2] < -R || box[0] > R || box[3] < -R || box[1] > R) return;
    const simple = simplifyLine([...ring, ring[0]!], 4).slice(0, -1);
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    cands.push({ ring: simple.length >= 3 ? simple : ring, ...(name ? { name } : {}), area, box, key: name ?? `${Math.round(cx / 10)}_${Math.round(cy / 10)}` });
  };
  for (const g of input.green) if (g.kind !== 'playground') addCand(g.ring, g.name);
  for (const w of input.water) addCand(w);
  // Paare im Abstand ≤ 600 m; berührende Flächen bilden einen Verbund (kein eigener Zug)
  const parent = cands.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const pairs: { i: number; j: number; d: number; p: XY; q: XY }[] = [];
  for (let i = 0; i < cands.length; i++)
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i]!.box, b = cands[j]!.box;
      const gx = Math.max(0, a[0] - b[2], b[0] - a[2]), gy = Math.max(0, a[1] - b[3], b[1] - a[3]);
      if (Math.hypot(gx, gy) > CORRIDOR_MAX_GAP) continue;
      const gap = polylineGap(cands[i]!.ring, cands[j]!.ring, true, true);
      if (gap.d <= CORRIDOR_TOUCH) parent[find(i)] = find(j);
      else if (gap.d <= CORRIDOR_MAX_GAP) pairs.push({ i, j, ...gap });
    }
  // kleinster aufspannender Wald (Kruskal): je Verbund-Paar nur die kürzeste Verbindung, keine Ringschlüsse
  pairs.sort((a, b) => a.d - b.d);
  const chosen: typeof pairs = [];
  for (const pr of pairs) {
    const ri = find(pr.i), rj = find(pr.j);
    if (ri === rj) continue;
    parent[ri] = rj;
    chosen.push(pr);
  }
  const corridors: (StructCorridor & { score: number })[] = [];
  for (const pr of chosen) {
    const A = cands[pr.i]!, B = cands[pr.j]!;
    const pts = bow(pr.p, pr.q);
    const mid = pts[4]!;
    if (Math.hypot(mid.x, mid.y) > R) continue;
    const links = [A.name, B.name].filter((n): n is string => !!n);
    const near = Math.min(distToPlot(pr.p, input.plot), distToPlot(pr.q, input.plot), distToPlot(mid, input.plot));
    corridors.push({
      id: `gc-${shortHash([A.key, B.key].sort().join('|'))}`,
      pts: toFlat(pts),
      ...(links.length ? { label: links.join(' – ') } : {}),
      links,
      score: (A.area + B.area) / 10_000 / (1 + near / 300),
    });
  }
  // Uferzone entlang von Flüssen und Kanälen
  const rivers = input.waterLines.filter((w) => w.kind !== 'stream').map((w, i) => ({ ...w, id: i }));
  const byName = new Map<string, typeof rivers>();
  for (const r of rivers) {
    const k = `${r.kind}|${r.name ?? ''}`;
    const l = byName.get(k);
    if (l) l.push(r);
    else byName.set(k, [r]);
  }
  for (const [k, list] of byName) {
    const name = list[0]!.name;
    for (const c of chainLines(list)) {
      for (const piece of clipToCircle(simplifyLine(c.pts, 5), R)) {
        if (lineLength(piece.pts) < 300) continue;
        const near = Math.min(...piece.pts.map((p) => distToPlot(p, input.plot)));
        corridors.push({
          id: `gw-${shortHash(`${k}|${Math.min(...c.ids)}|${Math.round(piece.pts[0]!.x / 50)}_${Math.round(piece.pts[0]!.y / 50)}`)}`,
          pts: toFlat(piece.pts),
          ...(name ? { label: name } : {}),
          links: name ? [name] : [],
          score: 50 / (1 + near / 300),
        });
      }
    }
  }
  corridors.sort((a, b) => b.score - a.score);
  return corridors.slice(0, MAX_CORRIDORS).map(({ score: _s, ...c }) => c);
}

/* ------------------------------------------------------------------ */
/* Gesamtauswertung                                                   */
/* ------------------------------------------------------------------ */

/**
 * `ref` an Gleisen ist in OSM meist die Streckennummer (DB: vierstellig, z. B. 6363) oder eine Gleisnummer, selten die Linie.
 * Als Linienbezeichnung taugen nur kurze Kennungen wie „7“, „S1“, „U2“, „RE 50“; alles andere wird verworfen.
 */
export function lineRef(ref: string | undefined): string | undefined {
  const r = ref?.trim();
  return r && /^[A-Za-z]{0,3}\s?\d{1,2}[A-Za-z]?$/.test(r) ? r : undefined;
}

/** Liniennummern eines Wegs als Beschriftung: natürlich sortiert, höchstens drei („61, 64, 74 …“) */
export function refsLabel(refs: Iterable<string>): string {
  const list = [...new Set(refs)].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} …` : list.join(', ');
}

export function analyseStructure(input: StructureInput): Structure {
  const R = input.radius;
  const { axes, nameKey } = analyseAxes(input.ways, R);
  const nodes = analyseNodes(axes, nameKey);

  // Linien: Liniennummern aus den Route-Relationen je Weg (ein Gleis trägt oft mehrere Linien: „3, 7“); ohne Relation die
  // Kennung am Gleis selbst, wenn sie nach Linie aussieht. Gleise mit gleicher Art und gleichen Nummern werden zu Zügen verkettet.
  const refsByWay = new Map<string, Set<string>>();
  for (const r of input.routes ?? []) {
    const group = r.kind === 'bus' ? 'bus' : 'rail';
    for (const w of r.ways) {
      const k = `${group}|${w}`;
      let set = refsByWay.get(k);
      if (!set) refsByWay.set(k, (set = new Set()));
      if (r.ref) set.add(r.ref);
    }
  }
  const lines: Structure['transit']['lines'] = [];
  const railBarriers: XY[][] = [];
  const addLines = (groups: Map<string, { pts: XY[]; id: number }[]>, tol: number, minLen: number) => {
    for (const [k, list] of groups) {
      const [kind, ref] = k.split('|') as [RailKind | 'bus', string];
      for (const c of chainLines(list)) {
        for (const p of clipToCircle(simplifyLine(c.pts, tol), R)) {
          if (lineLength(p.pts) < minLen) continue;
          lines.push({ kind, pts: toFlat(p.pts), ...(ref ? { ref } : {}) });
          if (kind === 'rail' && lineLength(p.pts) >= 200) railBarriers.push(p.pts);
        }
      }
    }
  };
  const push = (groups: Map<string, { pts: XY[]; id: number }[]>, k: string, item: { pts: XY[]; id: number }) => {
    const l = groups.get(k);
    if (l) l.push(item);
    else groups.set(k, [item]);
  };
  const railGroups = new Map<string, { pts: XY[]; id: number }[]>();
  input.rail.forEach((r, i) => {
    const fromRoutes = r.id !== undefined ? refsByWay.get(`rail|${r.id}`) : undefined;
    const ref = fromRoutes?.size ? refsLabel(fromRoutes) : lineRef(r.ref);
    push(railGroups, `${r.kind}|${ref ?? ''}`, { pts: r.pts, id: i });
  });
  addLines(railGroups, 1.5, 50);
  // Buslinien: Straßenwege, die zu einer Bus-Relation gehören
  const busGroups = new Map<string, { pts: XY[]; id: number }[]>();
  input.ways.forEach((w, i) => {
    const refs = refsByWay.get(`bus|${w.id}`);
    if (!refs || w.pts.length < 2) return;
    push(busGroups, `bus|${refs.size ? refsLabel(refs) : ''}`, { pts: w.pts, id: i });
  });
  addLines(busGroups, 2, 80);
  const stops: Structure['transit']['stops'] = input.pois
    .filter((p): p is MapPoi & { category: 'tram' | 'rail' | 'bus' } => p.category === 'tram' || p.category === 'rail' || p.category === 'bus')
    .filter((p) => Math.hypot(p.at[0], p.at[1]) <= R)
    .map((p) => ({ id: p.id, at: p.at, kind: p.category, ...(p.name ? { name: p.name } : {}), ...(p.lines?.length ? { lines: p.lines } : {}) }));

  const corridors = analyseCorridors(input);

  // Barrieren: breite Gewässer, Bahnstrecken, Autobahnen
  const barriers: Structure['barriers'] = [];
  const wide = input.waterLines.filter((w) => w.kind !== 'stream' && w.width >= WATER_BARRIER_WIDTH).map((w, i) => ({ pts: w.pts, id: i }));
  for (const c of chainLines(wide)) for (const p of clipToCircle(simplifyLine(c.pts, 3), R)) if (lineLength(p.pts) >= 150) barriers.push({ kind: 'water', pts: toFlat(p.pts) });
  for (const pts of railBarriers) barriers.push({ kind: 'rail', pts: toFlat(pts) });
  for (const a of axes) if (a.cls === 'motorway') barriers.push({ kind: 'motorway', pts: a.pts });

  // Brücken: Brückenwege, die Wasser oder Bahn queren
  const crossLines: XY[][] = [...input.waterLines.map((w) => w.pts), ...input.rail.filter((r) => r.kind !== 'tram').map((r) => r.pts)];
  const crossBoxes = crossLines.map(bbox);
  const bridges: Structure['bridges'] = [];
  for (const w of input.ways) {
    if (!w.bridge || w.pts.length < 2) continue;
    const box = bbox(w.pts);
    let crosses = false;
    for (let li = 0; li < crossLines.length && !crosses; li++) {
      const b = crossBoxes[li]!;
      if (b[2] < box[0] || b[0] > box[2] || b[3] < box[1] || b[1] > box[3]) continue;
      const L = crossLines[li]!;
      for (let i = 1; i < w.pts.length && !crosses; i++) for (let j = 1; j < L.length && !crosses; j++) if (segIntersect(w.pts[i - 1]!, w.pts[i]!, L[j - 1]!, L[j]!)) crosses = true;
    }
    const mid = { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 };
    if (!crosses) crosses = input.water.some((ring) => pointInRing(mid, ring));
    if (!crosses || Math.hypot(mid.x, mid.y) > R) continue;
    if (bridges.some((b) => Math.hypot(b.at[0] - mid.x, b.at[1] - mid.y) < 80)) continue;
    bridges.push({ at: [Math.round(mid.x * 10) / 10, Math.round(mid.y * 10) / 10] });
  }

  // Kennzahlen
  const plot = input.plot;
  const cost = input.walkCost;
  const tenMin = 10 * metresPerMinute('walk');
  const axesAtPlot = axes.filter((a) => {
    const pts = fromFlat(a.pts);
    if (pts.some((p) => distToPlot(p, plot) === 0)) return true;
    // 30 m laut Vertrag; +0,5 m gegen Rundung und Projektion
    return plot.some((p) => closestOnPolyline(p, pts).d <= 30.5) || pts.some((p) => distToPlot(p, plot) <= 30.5);
  }).length;
  const facts: Structure['facts'] = { axesAtPlot, nodesIn10min: 0, corridorsWithin400: 0 };
  let nn = Infinity;
  for (const n of nodes) {
    const d = distToPlot({ x: n.at[0], y: n.at[1] }, plot);
    if (d < nn) nn = d;
    const c = cost?.(n.at[0], n.at[1]);
    if (c != null && c <= tenMin) facts.nodesIn10min++;
  }
  if (Number.isFinite(nn)) facts.nearestNode = { distance: Math.round(nn) };
  if (cost) {
    let best: { kind: 'tram' | 'rail' | 'bus'; name?: string; net: number } | undefined;
    for (const s of stops) {
      const c = cost(s.at[0], s.at[1]);
      if (c != null && (!best || c < best.net)) best = { kind: s.kind, ...(s.name ? { name: s.name } : {}), net: Math.round(c) };
    }
    if (best) facts.nearestStop = best;
    let bb = Infinity;
    for (const b of bridges) {
      const c = cost(b.at[0], b.at[1]);
      if (c != null && c < bb) bb = c;
    }
    if (Number.isFinite(bb)) facts.nearestBridge = { net: Math.round(bb) };
  }
  facts.corridorsWithin400 = corridors.filter((c) => {
    const pts = fromFlat(c.pts);
    return pts.some((p) => distToPlot(p, plot) <= 400) || plot.some((p) => closestOnPolyline(p, pts).d <= 400);
  }).length;

  return { axes, nodes, transit: { lines, stops }, corridors, barriers, bridges, facts };
}
