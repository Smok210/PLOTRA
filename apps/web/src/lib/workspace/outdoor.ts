// Außenanlagen (Nutzer 21.11.2026, Vorbild Spacio, Dok. 71 §7): Grünstreifen an der Fassade, Eingangswege mit Anschluss an
// die Straße, umlaufender Weg, Hofwege und Hofbäume – automatisch aus Grundstück und Gebäuden berechnet.
// Gespeichert werden nur die Einstellungen am Grundstück (Zone, properties.outdoor); das Ergebnis entsteht bei jeder Änderung
// der Objektliste neu. Bäume hängen nur an ihrer Rasterzelle: verschiebt man ein Gebäude, bleiben die übrigen stehen.
import { Clipper, EndType, FillRule, JoinType, type PathD, type PathsD } from 'clipper2-ts';
import type { BuildingObject, PlotraObject, Point2, ZoneObject } from '../types';
import { footprintPolygon, pointInPolygon, transformPoints } from '../util/geo';
import { distToRing, rng, type PlacedTree } from './vegetation';
import { pathNetwork, type NetworkSegment } from './outdoorNetwork';

export interface OutdoorSettings {
  /** Außenanlagen automatisch planen */
  enabled: boolean;
  /** Grünstreifen an der Fassade (m) */
  fringe: number;
  /** umlaufender Weg (m) */
  ring: number;
  /** Eingangswege (m) */
  entrance: number;
  /** Wege im Hof (m) */
  courtyardPath: number;
  /** Hof: mit Wegen geteilt oder ganz grün */
  courtyard: 'paths' | 'green';
  /** Wege: Netz aus Wunschlinien (Dok. 120) oder Weg rings um die Häuser mit geteiltem Hof (Dok. 73) */
  layout: 'network' | 'ring';
  /** Fläche je Hofbaum (m²); 0 = keine Bäume */
  treeArea: number;
  /** Zufallszahl der Baumstandorte und Hofteilung */
  seed: number;
}
export const OUTDOOR_DEFAULTS: OutdoorSettings = { enabled: true, fringe: 1.8, ring: 2.5, entrance: 2.5, courtyardPath: 1.5, courtyard: 'paths', layout: 'network', treeArea: 150, seed: 1 };

/** Hof erst ab dieser Fläche teilen, Teile nicht kleiner als … (m², Dok. 71 §4.1) */
const SPLIT_FROM = 1050;
const SPLIT_MIN = 700;
/** Wegenetz: Grüninseln unter dieser Fläche (m²) werden Belag */
const ISLAND_MIN = 25;
/** Hofbäume: Höhe 6–12 m, Krone = 0,7 × Höhe, Abstand zur Fassade Kronenradius + 2 m, mindestens 4 m */
const TREE_H_MIN = 6;
const TREE_H_MAX = 12;
const CROWN = 0.7;

export interface OutdoorPoly {
  outer: Point2[];
  holes: Point2[][];
}
export interface OutdoorPlan {
  plotId: string;
  plot: Point2[];
  green: OutdoorPoly[];
  paved: OutdoorPoly[];
  trees: PlacedTree[];
  /** Wegachsen des Netzes (nur Wegeart „Netz“) */
  network?: NetworkSegment[];
  stats: { plotArea: number; buildingArea: number; greenArea: number; pavedArea: number; trees: number };
}

export function outdoorSettings(z: ZoneObject): OutdoorSettings {
  const o = (z.properties.outdoor ?? {}) as Partial<OutdoorSettings>;
  return { ...OUTDOOR_DEFAULTS, ...o };
}

/** Grundstücke der Außenanlagen: Grundstücksgrenzen, ohne solche die Generativen Zonen */
export function outdoorPlots(objects: PlotraObject[]): ZoneObject[] {
  const zones = objects.filter((o): o is ZoneObject => o.type === 'zone' && o.properties?.isVisible !== false);
  const sites = zones.filter((z) => z.properties.type === 'site-boundary');
  return sites.length ? sites : zones.filter((z) => z.properties.type === 'generative-zone');
}

// ---------------- Clipper-Hilfen (Meter, Genauigkeit mm) ----------------

const P = 3;
const toPath = (r: Point2[]): PathD => r.map((p) => ({ x: p.x, y: p.y }));
const union = (a: PathsD, b: PathsD = []) => Clipper.unionD(a, b, FillRule.NonZero, P);
const diff = (a: PathsD, b: PathsD) => (a.length && b.length ? Clipper.differenceD(a, b, FillRule.NonZero, P) : a);
const inter = (a: PathsD, b: PathsD) => (a.length && b.length ? Clipper.intersectD(a, b, FillRule.NonZero, P) : []);
const grow = (a: PathsD, d: number) => (a.length ? Clipper.inflatePathsD(a, d, JoinType.Miter, EndType.Polygon, 2, P) : []);
const strip = (line: Point2[], w: number) => Clipper.inflatePathsD([toPath(line)], w / 2, JoinType.Miter, EndType.Butt, 2, P);
/** Splitter unter 2 × 0,1 m Breite entfernen */
const clean = (a: PathsD) => grow(grow(a, -0.1), 0.1);
const area = (a: PathsD) => Math.abs(Clipper.areaPathsD(a));

/** Pfade (äußere positiv, Löcher negativ) zu Flächen mit Löchern gruppieren */
function polys(paths: PathsD): OutdoorPoly[] {
  const outers = paths.filter((p) => p.length >= 3 && Clipper.areaD(p) > 0.05);
  const holes = paths.filter((p) => p.length >= 3 && Clipper.areaD(p) < -0.05);
  const res = outers.map((o) => ({ outer: o.map((q) => ({ x: q.x, y: q.y })), holes: [] as Point2[][], a: Clipper.areaD(o) }));
  for (const h of holes) {
    const pt = h[0];
    // kleinste umgebende Außenkante
    let best: (typeof res)[number] | null = null;
    for (const r of res) if (pointInPolygon(pt, r.outer) && (!best || r.a < best.a)) best = r;
    best?.holes.push(h.map((q) => ({ x: q.x, y: q.y })));
  }
  return res.map(({ outer, holes }) => ({ outer, holes }));
}
const polyPaths = (p: OutdoorPoly): PathsD => [toPath(p.outer), ...p.holes.map(toPath)];
const polyArea = (p: OutdoorPoly) => Math.abs(Clipper.areaD(toPath(p.outer))) - p.holes.reduce((s, h) => s + Math.abs(Clipper.areaD(toPath(h))), 0);

// ---------------- Geometrie ----------------

function closestOnSegment(p: Point2, a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
function centroidOf(r: Point2[]): Point2 {
  let x = 0, y = 0;
  for (const p of r) {
    x += p.x;
    y += p.y;
  }
  return { x: x / r.length, y: y / r.length };
}
/** kleine, stabile Zufallszahl aus einem Punkt (gerundet auf 0,5 m) und der Zufallszahl der Einstellungen */
function pointRng(p: Point2, seed: number) {
  const h = Math.imul(Math.round(p.x * 2) | 0, 0x85ebca6b) ^ Math.imul(Math.round(p.y * 2) | 0, 0xc2b2ae35) ^ Math.imul(seed + 7, 0x9e3779b1);
  return rng(h >>> 0);
}
function cellRng(seed: number, i: number, j: number) {
  let h = Math.imul(seed + 3, 0x9e3779b1) ^ Math.imul(i, 0x85ebca6b) ^ Math.imul(j, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return rng((h ^ (h >>> 15)) >>> 0);
}

// ---------------- Eingangswege ----------------

/** Kernmitten eines Gebäudes in Weltkoordinaten (aus der Wohnungsteilung) */
/** Kerne eines Gebäudes in Weltkoordinaten (aus der Wohnungsteilung): Umriss und Mitte */
function coreRings(b: BuildingObject): { ring: Point2[]; centre: Point2 }[] {
  if (b.detailing.type !== 'detailed') return [];
  const out: { ring: Point2[]; centre: Point2 }[] = [];
  for (const bl of b.detailing.blocks)
    for (const c of bl.teilung?.cores ?? [])
      if (c.rect.length >= 3) {
        const ring = transformPoints(c.rect, b.transformation);
        out.push({ ring, centre: centroidOf(ring) });
      }
  return out;
}

/** Abstand eines Kerns zu einer Fassadenkante: kleinster Abstand seiner Ecken zur Kante */
function coreToEdge(ring: Point2[], a: Point2, b: Point2): number {
  let d = Infinity;
  for (const p of ring) d = Math.min(d, dist(p, closestOnSegment(p, a, b)));
  return d;
}
/** ein Kern liegt an der Fassade, wenn er bis auf die Außenwand (≤ 1 m) an sie heranreicht */
const CORE_AT_FACADE = 1;

/**
 * Weg von einem Eingang zur Straße: Eingangspunkt auf der Fassade, die zur nächsten Straßenkante zeigt, senkrecht durch
 * Grünstreifen und Ringweg, dann auf kürzestem Weg zur Straßenkante (Linie, wird später gepuffert).
 */
function blockedBy(line: Point2[], others: Point2[][]): boolean {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const n = Math.max(1, Math.ceil(dist(a, b)));
    for (let k = 0; k <= n; k++) {
      const q = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      if (others.some((o) => pointInPolygon(q, o))) return true;
    }
  }
  return false;
}

/** Tür so weit von der Kernmitte weg, wie sie höchstens rutschen darf (m) */
const DOOR_SLIDE = 6;
/**
 * Türpunkt auf einer Fassadenkante: am Kern (nächster Punkt zur Kernmitte). Liefe der Stich vor der Tür in ein Gebäude –
 * Kern in der Innenecke eines Winkels, der Stich läuft dann in den Nachbarflügel –, rückt die Tür in 0,5-m-Schritten an
 * der Kante entlang, bis der Stich auf ganzer Breite frei ist (höchstens 6 m).
 */
function doorOnEdge(from: Point2, a: Point2, b: Point2, n: Point2, s: OutdoorSettings, blockers: Point2[][]): Point2 {
  const e0 = closestOnSegment(from, a, b);
  const L = dist(a, b);
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const half = s.entrance / 2;
  const reach = s.fringe + s.ring / 2;
  const at = (t: number) => ({ x: a.x + u.x * t, y: a.y + u.y * t });
  const free = (e: Point2) => {
    for (let d = 0.5; d <= reach + 1e-6; d += 0.5)
      for (const off of [-half + 0.05, 0, half - 0.05]) {
        const q = { x: e.x + n.x * d + u.x * off, y: e.y + n.y * d + u.y * off };
        if (blockers.some((r) => pointInPolygon(q, r) && distToRing(q, r) > 0.05)) return false;
      }
    return true;
  };
  if (free(e0)) return e0;
  const t0 = (e0.x - a.x) * u.x + (e0.y - a.y) * u.y;
  const lo = Math.min(half, L / 2);
  const hi = Math.max(L - half, L / 2);
  for (let k = 1; k <= DOOR_SLIDE / 0.5; k++)
    for (const sign of [1, -1]) {
      const t = t0 + sign * k * 0.5;
      if (t < lo || t > hi) continue;
      const e = at(t);
      if (free(e)) return e;
    }
  return e0;
}

function entranceLine(from: Point2, core: Point2[] | null, outline: Point2[], streets: [Point2, Point2][], s: OutdoorSettings, blockers: Point2[][]): Point2[] | null {
  if (!streets.length || outline.length < 3) return null;
  let target = streets[0][0];
  let td = Infinity;
  for (const [a, b] of streets) {
    const q = closestOnSegment(from, a, b);
    const d = dist(q, from);
    if (d < td) {
      td = d;
      target = q;
    }
  }
  const ccw = Clipper.areaD(toPath(outline)) > 0;
  const toT = { x: target.x - from.x, y: target.y - from.y };
  const tl = Math.hypot(toT.x, toT.y) || 1;
  // Haustür = Fassade, an der das Treppenhaus liegt (Nutzer 21.11.2026: die Wege lagen auf der Straßenseite, die Kerne aber
  // am Hof). Reicht der Kern an mehrere Fassaden (Durchgang, Ecke), gewinnt die zur Straße. Liegt er innen (Mittelgang)
  // oder fehlt die Teilung, gilt die Fassade zur Straße.
  const cands: { e: Point2; n: Point2; score: number }[] = [];
  const atCore: typeof cands = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const L = dist(a, b);
    if (L < 2) continue;
    const n = ccw ? { x: (b.y - a.y) / L, y: -(b.x - a.x) / L } : { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    const facing = (n.x * toT.x + n.y * toT.y) / tl;
    const e = doorOnEdge(from, a, b, n, s, blockers);
    if (core && coreToEdge(core, a, b) <= CORE_AT_FACADE) atCore.push({ e, n, score: -facing });
    if (facing >= 0.2) cands.push({ e, n, score: dist(e, from) - facing * 4 });
  }
  if (atCore.length) {
    atCore.sort((a, b) => a.score - b.score);
    cands.length = 0;
    cands.push(...atCore);
  } else cands.sort((a, b) => a.score - b.score);
  // Weg zur Straße nur, wenn kein Gebäude (auch das eigene) dazwischen steht; sonst endet er am Ringweg, der um die Häuser
  // herum zur Straße führt
  let fallback: Point2[] | null = null;
  for (const c of cands.slice(0, atCore.length ? atCore.length : 4)) {
    const l = lineFrom(c.e, c.n, streets, s);
    if (!blockedBy(l.slice(1), blockers)) return l;
    fallback ??= l.slice(0, 2);
  }
  return fallback;
}

function lineFrom(e: Point2, n: Point2, streets: [Point2, Point2][], s: OutdoorSettings): Point2[] {
  const out = { x: e.x + n.x * (s.fringe + s.ring / 2), y: e.y + n.y * (s.fringe + s.ring / 2) };
  let end = out;
  let ed = Infinity;
  for (const [a, b] of streets) {
    const q = closestOnSegment(out, a, b);
    const d = dist(q, out);
    if (d < ed) {
      ed = d;
      end = q;
    }
  }
  const start = { x: e.x - n.x * 0.3, y: e.y - n.y * 0.3 };
  // über die Grundstücksgrenze hinaus verlängern, damit der Weg die Straße sicher erreicht
  const dEnd = { x: end.x - out.x, y: end.y - out.y };
  const l = Math.hypot(dEnd.x, dEnd.y);
  const past = l > 0.01 ? { x: end.x + (dEnd.x / l) * 0.5, y: end.y + (dEnd.y / l) * 0.5 } : end;
  return l > 0.01 ? [start, out, past] : [start, out];
}

// ---------------- Hofteilung ----------------

/** lange Achse (Einheitsvektor) der kleinsten umschließenden Box */
function longAxis(r: Point2[]): Point2 {
  let best = { a: Infinity, d: { x: 1, y: 0 } };
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const L = dist(p, q);
    if (L < 1e-6) continue;
    const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const t of r) {
      const a = t.x * u.x + t.y * u.y;
      const b = -t.x * u.y + t.y * u.x;
      u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
    }
    const ar = (u1 - u0) * (v1 - v0);
    if (ar < best.a) best = { a: ar, d: u1 - u0 >= v1 - v0 ? u : { x: -u.y, y: u.x } };
  }
  return best.d;
}

/**
 * Hof rekursiv mit Wegen teilen: quer zur langen Achse, leicht gedreht (±6°) und mit einem Knick, damit es nicht wie ein
 * Raster aussieht. Zufall aus dem Hofschwerpunkt: ein unveränderter Hof behält seine Wege.
 */
function splitLines(piece: PathsD, s: OutdoorSettings, depth: number): Point2[][] {
  const a = area(piece);
  if (depth <= 0 || a < SPLIT_FROM) return [];
  const outer = [...piece].sort((p, q) => Math.abs(Clipper.areaD(q)) - Math.abs(Clipper.areaD(p)))[0];
  const ring = outer.map((p) => ({ x: p.x, y: p.y }));
  const c = centroidOf(ring);
  const r = pointRng(c, s.seed);
  const ax = longAxis(ring);
  const ang = (r() - 0.5) * 0.2;
  const dir = { x: -ax.y * Math.cos(ang) - ax.x * Math.sin(ang), y: -ax.y * Math.sin(ang) + ax.x * Math.cos(ang) };
  let span = 0;
  for (const p of ring) span = Math.max(span, dist(p, c));
  const kink = (r() * 0.39 + 0.01) * span * (r() < 0.5 ? -1 : 1) * 0.5;
  const mid = { x: c.x + ax.x * kink, y: c.y + ax.y * kink };
  const line = [
    { x: c.x - dir.x * (span + 2), y: c.y - dir.y * (span + 2) },
    mid,
    { x: c.x + ax.x * kink * 0.2 + dir.x * (span + 2), y: c.y + ax.y * kink * 0.2 + dir.y * (span + 2) }
  ];
  const cut = strip(line, s.courtyardPath);
  const parts = polys(diff(piece, cut));
  if (parts.length < 2 || parts.some((p) => polyArea(p) < SPLIT_MIN * 0.5)) return [];
  const out: Point2[][] = [line];
  for (const p of parts) if (polyArea(p) > SPLIT_MIN) out.push(...splitLines(polyPaths(p), s, depth - 1));
  return out;
}

// ---------------- Hofbäume ----------------

function courtTrees(green: OutdoorPoly[], plot: Point2[], buildings: Point2[][], s: OutdoorSettings, id: string): PlacedTree[] {
  if (!(s.treeArea >= 30) || !green.length) return [];
  const cell = Math.sqrt(s.treeArea);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of plot) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  const out: PlacedTree[] = [];
  const i0 = Math.floor(minX / cell), i1 = Math.floor(maxX / cell);
  const j0 = Math.floor(minY / cell), j1 = Math.floor(maxY / cell);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 200_000) return [];
  const kmin = (TREE_H_MIN * CROWN) / 2;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const r = cellRng(s.seed, i, j);
      const p = { x: (i + 0.15 + r() * 0.7) * cell, y: (j + 0.15 + r() * 0.7) * cell };
      const g = green.find((q) => pointInPolygon(p, q.outer) && !q.holes.some((h) => pointInPolygon(p, h)));
      if (!g) continue;
      // Stamm ≥ 1 m von Wegen und Rändern der Grünfläche
      if (distToRing(p, g.outer) < 1 || g.holes.some((h) => distToRing(p, h) < 1)) continue;
      const dPlot = distToRing(p, plot);
      if (dPlot < kmin) continue;
      let dB = Infinity;
      for (const b of buildings) dB = Math.min(dB, pointInPolygon(p, b) ? 0 : distToRing(p, b));
      if (dB < 4) continue;
      // so groß, wie die Krone Platz hat: Kronenradius ≤ Abstand zum Rand bzw. Fassadenabstand − 2 m
      const free = Math.min(dPlot, dB - 2);
      const hMax = Math.max(TREE_H_MIN, Math.min(TREE_H_MAX, Math.floor((2 * free) / CROWN)));
      if (free < kmin) continue;
      const h = TREE_H_MIN + Math.floor(r() * (hMax - TREE_H_MIN + 1));
      out.push({ pos: p, h, crown: h * CROWN, id });
    }
  return out;
}

// ---------------- Eingänge ohne Ringweg („Hof ganz grün“) ----------------

const distToStreets = (p: Point2, streets: [Point2, Point2][]) => Math.min(...streets.map(([a, b]) => dist(p, closestOnSegment(p, a, b))));

/** Strecke a→b läuft durch ein Gebäude (Prüfpunkte alle 0,5 m, die ersten 0,5 m ab a – die Tür – ausgenommen) */
function crossesBuilding(a: Point2, b: Point2, rings: Point2[][]): boolean {
  const L = dist(a, b);
  const n = Math.ceil(L / 0.5);
  for (let k = 1; k <= n; k++) {
    const q = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
    if (rings.some((r) => pointInPolygon(q, r) && distToRing(q, r) > 0.05)) return true;
  }
  return false;
}

/** geschlossenen Ring in Punkte ≤ step m teilen, mit Lauflänge */
function densify(r: Point2[], step: number): { p: Point2; s: number }[] {
  const out: { p: Point2; s: number }[] = [];
  let acc = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const L = dist(a, b);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ p: { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, s: acc + (L * k) / n });
    acc += L;
  }
  return out;
}

/**
 * Ohne Ringweg enden Eingangswege, die nicht geradeaus zur Straße kommen (Kern am Hof, Haus dazwischen), im Grünen. Sie
 * laufen dann auf der Mittellinie des früheren Ringwegs um das Haus herum: zum nächsten Eingangsweg, der die Straße
 * erreicht, oder zur Stelle dieser Linie, die der Straße am nächsten liegt, und von dort gerade zur Straße. Je Eingang die
 * kürzere Richtung, und nur soweit die Linie auf dem Grundstück liegt. In einem geschlossenen Hof (Linie ist ein Loch) gibt es keinen Weg außen herum: der Weg bleibt der
 * Stich vor der Tür, der Hof wird über das Haus erschlossen (Durchgang).
 */
function entranceDetours(lines: Point2[][], B: PathsD, rings: Point2[][], streets: [Point2, Point2][], s: OutdoorSettings, plot: Point2[]): Point2[][] {
  const inPlot = (p: Point2) => pointInPolygon(p, plot) || distToRing(p, plot) < 0.2;
  if (!streets.length) return [];
  const reaches = (l: Point2[]) => distToStreets(l[l.length - 1], streets) < 0.6;
  const dead = lines.filter((l) => !reaches(l));
  if (!dead.length) return [];
  // gerade Stücke zur Straße nicht durch Häuser und nicht an der Fassade entlang: Häuser samt Grünstreifen sind Hindernis
  const buildings = grow(B, Math.max(0.5, s.fringe - 0.1))
    .filter((p) => p.length >= 3 && Clipper.areaD(p) > 0)
    .map((p) => p.map((q) => ({ x: q.x, y: q.y })));
  const loops = grow(B, s.fringe + s.ring / 2)
    .filter((p) => p.length >= 3 && Clipper.areaD(p) > 0)
    .map((p) => densify(p.map((q) => ({ x: q.x, y: q.y })), 1));
  const nearest = (pts: { p: Point2 }[], q: Point2) => {
    let bi = 0, bd = Infinity;
    pts.forEach((x, i) => {
      const d = dist(x.p, q);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    return { i: bi, d: bd };
  };
  const out: Point2[][] = [];
  for (const l of dead) {
    // Einstieg: die Stelle der Linie nahe dem Stichende, die von der Tür aus gerade und frei erreichbar ist (steht der Kern
    // in einer Innenecke, läuft der Stich in den Nachbarflügel)
    const door = l[0];
    const stub = l[l.length - 1];
    const reachR = s.fringe + s.ring / 2 + 3;
    let entry: { loop: { p: Point2; s: number }[]; i: number; d: number } | null = null;
    for (const pts of loops)
      for (let i = 0; i < pts.length; i++) {
        const d = dist(pts[i].p, stub);
        if ((entry && d >= entry.d) || dist(pts[i].p, door) > reachR || crossesBuilding(door, pts[i].p, rings)) continue;
        entry = { loop: pts, i, d };
      }
    // Tür liegt nicht an der Außenlinie (geschlossener Hof): bleibt beim Stich
    if (!entry) continue;
    const { loop, i: i0 } = entry;
    const from = door;
    const total = loop[loop.length - 1].s + dist(loop[loop.length - 1].p, loop[0].p);
    // von der Tür aus in beide Richtungen, nur solange die Linie auf dem Grundstück bleibt: Länge und Richtung je Stelle
    const N = loop.length;
    const reach = new Map<number, { len: number; dir: 1 | -1 }>([[i0, { len: 0, dir: 1 }]]);
    for (const dir of [1, -1] as const)
      for (let k = 1; k < N; k++) {
        const i = (i0 + dir * k + N * 2) % N;
        if (!inPlot(loop[i].p)) break;
        const len = dir === 1 ? (loop[i].s - loop[i0].s + total) % total : (loop[i0].s - loop[i].s + total) % total;
        const was = reach.get(i);
        if (!was || len < was.len) reach.set(i, { len, dir });
      }
    // Ziel auf der Linie: ein Eingangsweg zur Straße, der sie kreuzt, sonst die Stelle mit dem kürzesten Gesamtweg (um das
    // Haus herum plus gerade zur Straße, ohne durch ein Gebäude)
    let target: { i: number; tail: Point2[]; cost: number } | null = null;
    for (const r of lines) {
      if (!reaches(r) || r.length < 2) continue;
      const n = nearest(loop, r[1]);
      const via = reach.get(n.i);
      if (n.d < 1.5 && via && (!target || via.len < target.cost)) target = { i: n.i, tail: [], cost: via.len };
    }
    if (!target)
      for (const [i, via] of reach) {
        const x = loop[i];
        let end = x.p, ed = Infinity;
        for (const [a, b] of streets) {
          const q = closestOnSegment(x.p, a, b);
          const d = dist(q, x.p);
          if (d < ed) {
            ed = d;
            end = q;
          }
        }
        const cost = via.len + ed;
        if (target && cost >= target.cost - 1e-6) continue;
        const v = { x: end.x - x.p.x, y: end.y - x.p.y };
        const L = Math.hypot(v.x, v.y);
        const past = L > 0.01 ? { x: end.x + (v.x / L) * 0.5, y: end.y + (v.y / L) * 0.5 } : end;
        if (blockedBy([x.p, past], buildings)) continue;
        target = { i, tail: [past], cost };
      }
    if (!target) continue;
    const t: { i: number; tail: Point2[] } = target;
    const step = reach.get(t.i)!.dir;
    const pts: Point2[] = [from];
    for (let i = i0; ; i = (i + step + N) % N) {
      pts.push(loop[i].p);
      if (i === t.i) break;
    }
    const route = [...pts, ...t.tail];
    if (route && route.length >= 2) out.push(route);
  }
  return out;
}

// ---------------- Plan je Grundstück ----------------

/** Wegenetz je Lage merken: es ist der teure Teil und ändert sich nur mit Grundstück, Häusern, Türen und Maßen */
const netCache = new Map<string, ReturnType<typeof pathNetwork>>();
function networkCached(inp: Parameters<typeof pathNetwork>[0]) {
  const key = JSON.stringify(inp, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
  let r = netCache.get(key);
  if (!r) {
    r = pathNetwork(inp);
    if (netCache.size >= 24) netCache.delete(netCache.keys().next().value!);
    netCache.set(key, r);
  }
  return r;
}

function buildingOutline(b: BuildingObject): Point2[] {
  return transformPoints(footprintPolygon(b.footprint), b.transformation);
}

export function outdoorPlan(plot: ZoneObject, objects: PlotraObject[]): OutdoorPlan | null {
  const s = outdoorSettings(plot);
  if (!s.enabled) return null;
  const P0 = transformPoints(plot.footprint.polygon, plot.transformation);
  if (P0.length < 3) return null;
  const plotPath: PathsD = [toPath(P0)];
  const buildings = objects.filter((o): o is BuildingObject => o.type === 'building' && o.properties?.isVisible !== false);
  const own = buildings.map((b) => ({ b, ring: buildingOutline(b) })).filter((x) => x.ring.length >= 3 && pointInPolygon(centroidOf(x.ring), P0));
  const stats = { plotArea: area(plotPath), buildingArea: 0, greenArea: 0, pavedArea: 0, trees: 0 };
  if (!own.length) return { plotId: plot.id, plot: P0, green: [], paved: [], trees: [], stats };
  const B = union(own.map((x) => toPath(x.ring)));
  stats.buildingArea = area(inter(B, plotPath));
  // befestigte Flächen, die gezeichnet sind: Straßen, oberirdische Stellplätze; Parks bleiben Parks
  const hard: PathsD = [];
  const parks: PathsD = [];
  for (const o of objects) {
    if (o.properties?.isVisible === false || !('footprint' in o) || !o.footprint) continue;
    const ring = transformPoints(footprintPolygon(o.footprint), o.transformation);
    if (ring.length < 3) continue;
    if (o.type === 'road' || (o.type === 'parking' && o.properties.type === 'ground-parking')) hard.push(toPath(ring));
    else if (o.type === 'park') parks.push(toPath(ring));
  }
  const H = hard.length ? inter(union(hard), plotPath) : [];

  // 1 Grünstreifen an der Fassade
  const A1 = union(grow(B, s.fringe));
  let fringe = inter(diff(A1, B), plotPath);
  // 2 Eingangswege: je Kern (sonst je Gebäude) zur nächsten Straßenkante
  const halves = plot.properties.streetHalfWidths;
  const edges: [Point2, Point2][] = P0.map((p, i) => [p, P0[(i + 1) % P0.length]]);
  const streets = halves?.some((w) => w > 0) ? edges.filter((_, i) => (halves[i] ?? 0) > 0) : edges;
  const lines: Point2[][] = [];
  const noPaths = s.courtyard === 'green';
  const net = !noPaths && s.layout !== 'ring';
  // im Netz endet der Stich vor der Tür auf der Achse eines Hauptwegs (Grünstreifen + halbe Eingangsbreite)
  const sl = net ? { ...s, ring: s.entrance } : s;
  for (const { b, ring } of own) {
    const all = own.map((x) => x.ring);
    const cores = coreRings(b);
    const froms = cores.length ? cores : [{ centre: centroidOf(ring), ring: null }];
    for (const f of froms) {
      const l = entranceLine(f.centre, f.ring, ring, streets, sl, all);
      if (l) lines.push(l);
    }
  }
  // „Hof ganz grün“ (Nutzer 01.12.2026): kein umlaufender Weg, keine Hofwege. Ein Eingang, der nicht direkt zur Straße
  // kommt (Treppenhaus am Hof), wird auf der Linie des früheren Ringwegs um das Haus herum zur Straße geführt – der
  // Hauseingang muss erreichbar bleiben (auch für die Feuerwehr); sonst ist alles Grün.
  if (net) {
    const n = networkCached({
      plot: P0,
      buildings: B,
      blocked: parks,
      doors: lines.map((l) => ({ door: l[0], out: l[1], gate: l.length > 2 ? l[2] : null })),
      streets,
      fringe: s.fringe,
      main: s.entrance,
      side: s.courtyardPath
    });
    const W = diff(n.paved, parks);
    const restN = clean(diff(diff(diff(diff(plotPath, B), W), H), parks));
    // kleine Grünreste zwischen Wegen werden Belag: wo Wege zusammenlaufen, weitet sich der Weg zum Platz (Dok. 120 R6)
    const pieces = polys(restN);
    const tiny = pieces.filter((p) => polyArea(p) < ISLAND_MIN);
    const greenN = pieces.filter((p) => polyArea(p) >= ISLAND_MIN);
    const pavedN = polys(union([...W, ...H, ...tiny.flatMap(polyPaths)]));
    // Bäume nicht im Grünstreifen an der Fassade: Fassadenabstand regelt courtTrees (≥ 4 m)
    const treesN = courtTrees(greenN, P0, own.map((x) => x.ring), s, plot.id);
    stats.greenArea = greenN.reduce((a, p) => a + polyArea(p), 0);
    stats.pavedArea = pavedN.reduce((a, p) => a + polyArea(p), 0);
    stats.trees = treesN.length;
    return { plotId: plot.id, plot: P0, green: greenN, paved: pavedN, trees: treesN, network: n.segments, stats };
  }
  if (noPaths) lines.push(...entranceDetours(lines, B, own.map((x) => x.ring), streets, s, P0));
  const E = lines.length ? diff(inter(union(lines.flatMap((l) => strip(l, s.entrance))), plotPath), B) : [];
  fringe = diff(fringe, E);
  // 3 umlaufender Weg
  const A2 = noPaths ? A1 : union(grow(A1, s.ring));
  const ring = noPaths ? [] : inter(diff(A2, A1), plotPath);
  // 4 Rest: Höfe und Außengrün
  const rest = clean(diff(diff(diff(diff(plotPath, A2), E), H), parks));
  const green: OutdoorPoly[] = [];
  const pavedPaths: PathsD[] = [ring, E, H];
  for (const piece of polys(rest)) {
    const touches = piece.outer.some((p) => distToRing(p, P0) < 0.15);
    if (touches || noPaths) {
      green.push(piece);
      continue;
    }
    const pp = polyPaths(piece);
    const cuts = splitLines(pp, s, 6);
    if (!cuts.length) {
      green.push(piece);
      continue;
    }
    const W = union(cuts.flatMap((l) => strip(l, s.courtyardPath)));
    green.push(...polys(clean(diff(pp, W))));
    pavedPaths.push(inter(W, pp));
  }
  const fringeGreen = polys(clean(diff(fringe, parks)));
  const paved = polys(union(pavedPaths.flat()));
  const allGreen = [...fringeGreen, ...green];
  const trees = courtTrees(green, P0, own.map((x) => x.ring), s, plot.id);
  stats.greenArea = allGreen.reduce((a, p) => a + polyArea(p), 0);
  stats.pavedArea = paved.reduce((a, p) => a + polyArea(p), 0);
  stats.trees = trees.length;
  return { plotId: plot.id, plot: P0, green: allGreen, paved, trees, stats };
}

/** Außenanlagen aller Grundstücke (Zwischenspeicher je Objektliste) */
let cache: { objects: PlotraObject[]; plans: OutdoorPlan[] } | null = null;
export function outdoorPlans(objects: PlotraObject[]): OutdoorPlan[] {
  if (cache?.objects === objects) return cache.plans;
  const plans: OutdoorPlan[] = [];
  for (const z of outdoorPlots(objects)) {
    try {
      const p = outdoorPlan(z, objects);
      if (p) plans.push(p);
    } catch (e) {
      // eine missratene Geometrie darf die Szene nicht anhalten
      console.warn('outdoor plan failed', z.id, e);
    }
  }
  cache = { objects, plans };
  return plans;
}
