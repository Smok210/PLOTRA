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
/** Grünzug: Raster (m) */
const BAND_CELL = 20;
/** Grünzug: Lücken bis etwa 2 × so viele Zellen (Straßen, Wege) werden geschlossen */
const BAND_CLOSE_CELLS = 2;
/** Grünzug: kleinste Grünfläche, die zählt (m²) */
const BAND_MIN_POLY = 3_000;
/** Grünzug: Mindestlänge der Mittellinie (m) */
const BAND_MIN_LEN = 500;
/** Grünzug: größte mittlere Breite (m) – breiter ist ein Park, kein Zug */
const BAND_MAX_WIDTH = 250;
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


function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function analyseCorridors(input: Pick<StructureInput, 'green' | 'water' | 'waterLines' | 'radius' | 'plot'>): StructCorridor[] {
  // Grünzug = durchgehendes, langgestrecktes Grünband (Nutzer 17.12.2026): früher Punktlinien zwischen zwei Flächen bis 600 m
  // Abstand (oft Stummel über eine Straße) und die Flussmitte als „Uferzone“ (auf dem Wasser). Jetzt: Grünflächen auf ein Raster,
  // kleine Lücken (Straßen) schließen, Wasser bleibt offen; je zusammenhängendem Band die Mittellinie, wenn es lang und schmal ist.
  const R = input.radius;
  const C = BAND_CELL;
  const half = R + 100;
  const n = Math.ceil((2 * half) / C);
  const idx = (i: number, j: number) => j * n + i;
  const cx = (i: number) => -half + (i + 0.5) * C;
  const cy = (j: number) => -half + (j + 0.5) * C;
  const green = new Int32Array(n * n).fill(-1);
  const blocked = new Uint8Array(n * n);
  const fill = (ring: XY[], set: (k: number) => void) => {
    const b = bbox(ring);
    const i0 = Math.max(0, Math.floor((b[0] + half) / C)), i1 = Math.min(n - 1, Math.floor((b[2] + half) / C));
    const j0 = Math.max(0, Math.floor((b[1] + half) / C)), j1 = Math.min(n - 1, Math.floor((b[3] + half) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInRing({ x: cx(i), y: cy(j) }, ring)) set(idx(i, j));
  };
  const polys = input.green
    .map((g, k) => ({ g, k, area: Math.abs(signedArea(g.ring)) }))
    .filter((x) => x.g.kind !== 'playground' && x.area >= BAND_MIN_POLY && x.g.ring.length >= 3)
    .sort((a, b) => a.area - b.area);
  // größere Fläche gewinnt die Zelle (für den Namen)
  for (const p of polys) fill(p.g.ring, (k) => (green[k] = p.k));
  for (const w of input.water) if (w.length >= 3) fill(w, (k) => (blocked[k] = 1));
  for (const w of input.waterLines) {
    if (w.kind === 'stream' || w.width < WATER_BARRIER_WIDTH) continue;
    const r = w.width / 2;
    for (let s = 1; s < w.pts.length; s++) {
      const a = w.pts[s - 1]!, b = w.pts[s]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      for (let t = 0; t <= len; t += C / 2) {
        const x = a.x + ((b.x - a.x) * t) / (len || 1), y = a.y + ((b.y - a.y) * t) / (len || 1);
        const rc = Math.ceil(r / C);
        const i = Math.floor((x + half) / C), j = Math.floor((y + half) / C);
        for (let dj = -rc; dj <= rc; dj++)
          for (let di = -rc; di <= rc; di++) {
            const ii = i + di, jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
            if (Math.hypot(cx(ii) - x, cy(jj) - y) <= r) blocked[idx(ii, jj)] = 1;
          }
      }
    }
  }
  // Schließen (Dilatation, dann Erosion) überbrückt Straßen bis ~2·BAND_CLOSE_CELLS Zellen; Wasser wird nicht überbrückt
  const disk: [number, number][] = [];
  for (let dj = -BAND_CLOSE_CELLS; dj <= BAND_CLOSE_CELLS; dj++) for (let di = -BAND_CLOSE_CELLS; di <= BAND_CLOSE_CELLS; di++) if (di * di + dj * dj <= BAND_CLOSE_CELLS * BAND_CLOSE_CELLS) disk.push([di, dj]);
  const morph = (src: Uint8Array, grow: boolean): Uint8Array => {
    const out = new Uint8Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        let v = grow ? 0 : 1;
        for (const [di, dj] of disk) {
          const ii = i + di, jj = j + dj;
          const s = ii < 0 || jj < 0 || ii >= n || jj >= n ? 0 : src[idx(ii, jj)]!;
          if (grow && s) { v = 1; break; }
          if (!grow && !s) { v = 0; break; }
        }
        out[idx(i, j)] = v;
      }
    return out;
  };
  let mask = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) mask[k] = green[k]! >= 0 ? 1 : 0;
  mask = morph(mask, true);
  for (let k = 0; k < n * n; k++) if (blocked[k]) mask[k] = 0;
  mask = morph(mask, false);
  for (let k = 0; k < n * n; k++) if (green[k]! >= 0 && !blocked[k]) mask[k] = 1;
  // Zusammenhangskomponenten (8er-Nachbarschaft)
  const comp = new Int32Array(n * n).fill(-1);
  const comps: number[][] = [];
  const N8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let k = 0; k < n * n; k++) {
    if (!mask[k] || comp[k]! >= 0) continue;
    const cells: number[] = [k];
    comp[k] = comps.length;
    for (let q = 0; q < cells.length; q++) {
      const c = cells[q]!, i = c % n, j = (c - i) / n;
      for (const [di, dj] of N8) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const kk = idx(ii, jj);
        if (mask[kk] && comp[kk]! < 0) { comp[kk] = comps.length; cells.push(kk); }
      }
    }
    comps.push(cells);
  }
  const corridors: (StructCorridor & { score: number })[] = [];
  for (let ci = 0; ci < comps.length; ci++) {
    const cells = comps[ci]!;
    const area = cells.length * C * C;
    if (area < (BAND_MIN_LEN * C) / 2) continue;
    const path = longestSkeletonPath(cells, n, (k) => comp[k] === ci);
    if (path.length < 2) continue;
    const raw = path.map((k) => ({ x: cx(k % n), y: cy(Math.floor(k / n)) }));
    const len = lineLength(raw);
    if (len < BAND_MIN_LEN || area / len > BAND_MAX_WIDTH) continue;
    const smooth = chaikin(simplifyLine(raw, C), 2);
    // Namen: größte benannte Flächen im Band
    const named = new Map<string, number>();
    for (const k of cells) {
      const g = green[k]!;
      const nm = g >= 0 ? input.green[g]!.name : undefined;
      if (nm) named.set(nm, (named.get(nm) ?? 0) + 1);
    }
    const links = [...named.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([nm]) => nm);
    for (const piece of clipToCircle(smooth, R)) {
      if (lineLength(piece.pts) < BAND_MIN_LEN / 2) continue;
      const near = Math.min(...piece.pts.map((p) => distToPlot(p, input.plot)));
      const a = piece.pts[0]!, b = piece.pts.at(-1)!;
      const ends = [`${Math.round(a.x / 100)}_${Math.round(a.y / 100)}`, `${Math.round(b.x / 100)}_${Math.round(b.y / 100)}`].sort().join('|');
      corridors.push({
        id: `gb-${shortHash(`${links[0] ?? ''}|${ends}`)}`,
        pts: toFlat(piece.pts),
        ...(links.length ? { label: links.slice(0, 2).join(' – ') } : {}),
        links,
        score: lineLength(piece.pts) / 100 / (1 + near / 300),
      });
    }
  }
  corridors.sort((a, b) => b.score - a.score);
  return corridors.slice(0, MAX_CORRIDORS).map(({ score: _s, ...c }) => c);
}

/** Mittellinie eines Rasterbands: Ausdünnen (Zhang-Suen) und längster Weg im Skelett; Zellindizes in Wegfolge */
function longestSkeletonPath(cells: number[], n: number, inComp: (k: number) => boolean): number[] {
  const on = new Set(cells);
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < n && j < n && on.has(j * n + i) ? 1 : 0);
  for (let changed = true, guard = 0; changed && guard < 200; guard++) {
    changed = false;
    for (const step of [0, 1]) {
      const del: number[] = [];
      for (const k of on) {
        const i = k % n, j = (k - i) / n;
        const p = [at(i, j - 1), at(i + 1, j - 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), at(i - 1, j + 1), at(i - 1, j), at(i - 1, j - 1)];
        const b = p.reduce((s, v) => s + v, 0);
        if (b < 2 || b > 6) continue;
        let a = 0;
        for (let q = 0; q < 8; q++) if (!p[q] && p[(q + 1) % 8]) a++;
        if (a !== 1) continue;
        if (step === 0 ? p[0]! * p[2]! * p[4]! || p[2]! * p[4]! * p[6]! : p[0]! * p[2]! * p[6]! || p[0]! * p[4]! * p[6]!) continue;
        del.push(k);
      }
      for (const k of del) on.delete(k);
      if (del.length) changed = true;
    }
  }
  if (!on.size) return [];
  const bfs = (start: number) => {
    const dist = new Map<number, number>([[start, 0]]);
    const prev = new Map<number, number>();
    const queue = [start];
    let far = start;
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q]!, i = k % n, j = (k - i) / n;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const kk = (j + dj) * n + (i + di);
          if (!at(i + di, j + dj) || dist.has(kk) || !inComp(kk)) continue;
          dist.set(kk, dist.get(k)! + Math.hypot(di, dj));
          prev.set(kk, k);
          queue.push(kk);
          if (dist.get(kk)! > dist.get(far)!) far = kk;
        }
    }
    return { far, prev };
  };
  const a = bfs(on.values().next().value as number).far;
  const { far: b, prev } = bfs(a);
  const path = [b];
  while (path.at(-1) !== a) path.push(prev.get(path.at(-1)!)!);
  return path;
}

/** Ecken runden (Chaikin), Endpunkte bleiben */
function chaikin(pts: XY[], iterations: number): XY[] {
  let cur = pts;
  for (let it = 0; it < iterations && cur.length > 2; it++) {
    const out: XY[] = [cur[0]!];
    for (let i = 0; i < cur.length - 1; i++) {
      const p = cur[i]!, q = cur[i + 1]!;
      out.push({ x: 0.75 * p.x + 0.25 * q.x, y: 0.75 * p.y + 0.25 * q.y }, { x: 0.25 * p.x + 0.75 * q.x, y: 0.25 * p.y + 0.75 * q.y });
    }
    out.push(cur.at(-1)!);
    cur = out;
  }
  return cur;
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
