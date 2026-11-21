// Vegetation (Nutzer 21.11.2026): Park (Fläche mit zufällig verteilten Bäumen), Baumreihe (Bäume im festen Abstand entlang
// einer Linie) und Einzelbaum. Gespeichert werden nur Fläche/Linie und die Parameter; die Baumstandorte werden bei jedem
// Zeichnen neu berechnet. Dadurch weicht ein Park sofort aus, wenn ein Gebäude, eine Straße oder ein Stellplatz in ihn
// hineinwandert (wie Spacios Außenanlagen, die der Gebäudeform folgen).
import type { ParkObject, PlotraObject, Point2, TreeObject, TreeRowObject } from '../types';
import { footprintPolygon, pointInPolygon, transformPoints } from '../util/geo';
import { outdoorPlans } from './outdoor';

/** Baum für die Darstellung: Standort, Höhe, Kronendurchmesser, Objekt-id (Auswahl) */
export interface PlacedTree {
  pos: Point2;
  h: number;
  crown: number;
  id: string;
}

export interface ParkSettings {
  /** mittlerer Baumabstand (m); 0 = Rasenfläche ohne Bäume */
  spacing: number;
  /** Baumhöhe (m) */
  height: number;
  /** Streuung von Höhe und Krone (0–0,5) */
  variation: number;
  /** Abstand der Bäume vom Rand der Fläche (m) */
  edge: number;
  /** Zufallszahl der Verteilung („Neu verteilen“) */
  seed: number;
}
export interface RowSettings {
  spacing: number;
  height: number;
}
export interface TreeSettings {
  height: number;
  crown: number;
}

export const PARK_DEFAULTS: ParkSettings = { spacing: 10, height: 10, variation: 0.25, edge: 2, seed: 1 };
export const ROW_DEFAULTS: RowSettings = { spacing: 8, height: 8 };
export const TREE_DEFAULTS: TreeSettings = { height: 10, crown: 6 };
/** Höhe der vom Generator gesetzten Bäume (ohne eigene Angabe) */
export const GENERATED_TREE_HEIGHT = 9;

/** Krone ≈ 0,6 × Höhe (wie bisher bei den Generator-Bäumen), mindestens 1,5 m */
export const crownFor = (h: number) => Math.max(1.5, h * 0.6);
/** Abstand der Kronenmitte zu Fassaden, Straßen und Stellplätzen: halbe Krone + 1 m Luft */
const clearanceFor = (h: number) => crownFor(h) / 2 + 1;
/** Obergrenze je Park (Darstellung bleibt flüssig) */
const MAX_TREES_PER_PARK = 4000;

export function parkSettings(o: ParkObject): ParkSettings {
  const p = o.properties;
  return {
    spacing: num(p.treeSpacing, PARK_DEFAULTS.spacing),
    height: num(p.treeHeight, PARK_DEFAULTS.height),
    variation: num(p.heightVariation, PARK_DEFAULTS.variation),
    edge: num(p.edgeDistance, PARK_DEFAULTS.edge),
    seed: num(p.seed, PARK_DEFAULTS.seed)
  };
}
export function rowSettings(o: TreeRowObject): RowSettings {
  return { spacing: num(o.properties.treeSpacing, ROW_DEFAULTS.spacing), height: num(o.properties.treeHeight, ROW_DEFAULTS.height) };
}
export function treeSettings(o: TreeObject): TreeSettings {
  const h = num(o.properties.treeHeight, GENERATED_TREE_HEIGHT);
  return { height: h, crown: num(o.properties.crownDiameter, crownFor(h)) };
}
function num(v: unknown, d: number) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

/** vom Nutzer gesetzter Baum (bleibt beim Generieren und beim Leeren der Zone stehen) */
export const isPlanted = (o: PlotraObject) => o.type === 'tree' && o.properties?.planted === true;

// ---------------- Zufall ----------------

/** mulberry32: kleiner, reproduzierbarer Zufall (gleicher Park + gleiche Zahl = gleiche Verteilung) */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------- Geometrie ----------------

function distToSegment(p: Point2, a: Point2, b: Point2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export function distToRing(p: Point2, ring: Point2[]) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) d = Math.min(d, distToSegment(p, ring[i], ring[(i + 1) % ring.length]));
  return d;
}

interface Obstacle {
  ring: Point2[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
function obstacle(ring: Point2[]): Obstacle {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return { ring, minX, minY, maxX, maxY };
}
/** Punkt liegt in einem Hindernis oder näher als `clear` an ihm */
function blocked(p: Point2, obs: Obstacle[], clear: number) {
  for (const o of obs) {
    if (p.x < o.minX - clear || p.x > o.maxX + clear || p.y < o.minY - clear || p.y > o.maxY + clear) continue;
    if (pointInPolygon(p, o.ring) || distToRing(p, o.ring) < clear) return true;
  }
  return false;
}

/** Flächen, denen Park-Bäume ausweichen: Gebäude, Straßen/Wege, oberirdische Stellplätze (Weltkoordinaten) */
export function vegetationObstacles(objects: PlotraObject[]): Point2[][] {
  const out: Point2[][] = [];
  for (const o of objects) {
    if (o.properties?.isVisible === false) continue;
    const ground = o.type === 'building' || o.type === 'road' || (o.type === 'parking' && o.properties.type !== 'underground-parking');
    if (!ground || !('footprint' in o) || !o.footprint) continue;
    const ring = transformPoints(footprintPolygon(o.footprint), o.transformation);
    if (ring.length >= 3) out.push(ring);
  }
  return out;
}

// ---------------- Verteilung ----------------

/** Zufall einer Rasterzelle: hängt nur an Zufallszahl und Zellnummer, nicht an der Reihenfolge */
function cellRand(seed: number, i: number, j: number) {
  let h = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(i, 0x85ebca6b) ^ Math.imul(j, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return rng((h ^ (h >>> 16)) >>> 0);
}

/**
 * Bäume eines Parks: versetztes Raster (jede zweite Reihe um eine halbe Zelle verschoben) mit Zufallsversatz je Zelle,
 * Rastergröße = Baumabstand, verankert am Projektursprung.
 * Der Zufall hängt nur an Zufallszahl und Zelle (wie bei Spacios Hofbäumen, Dok. 71): Verschiebt man ein Gebäude oder
 * eine Parkecke, verschwinden oder erscheinen nur die Bäume in seiner Nähe – der Rest des Parks bleibt stehen.
 * Ausgespart werden der Randstreifen und die Umgebung von Gebäuden, Straßen und Stellplätzen (halbe Krone + 1 m).
 * Die Vorschau beim Zeichnen zeigt dieselbe Verteilung wie der fertige Park (keine Abhängigkeit von der id).
 */
export function parkTrees(o: ParkObject, obstacles: Point2[][]): PlacedTree[] {
  const s = parkSettings(o);
  if (!(s.spacing >= 2) || !('footprint' in o)) return [];
  const ring = transformPoints(footprintPolygon(o.footprint), o.transformation);
  if (ring.length < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  const obs = obstacles.map(obstacle).filter((b) => b.maxX >= minX - 20 && b.minX <= maxX + 20 && b.maxY >= minY - 20 && b.minY <= maxY + 20);
  const dx = s.spacing;
  const dy = s.spacing * 0.866; // Dreiecksraster: alle Nachbarn ≈ gleich weit
  const j0 = Math.floor(minY / dy) - 1;
  const j1 = Math.ceil(maxY / dy) + 1;
  const i0 = Math.floor(minX / dx) - 1;
  const i1 = Math.ceil(maxX / dx) + 1;
  if ((j1 - j0) * (i1 - i0) > 400_000) return [];
  const out: PlacedTree[] = [];
  for (let j = j0; j <= j1 && out.length < MAX_TREES_PER_PARK; j++) {
    const shift = (((j % 2) + 2) % 2) * 0.5;
    for (let i = i0; i <= i1 && out.length < MAX_TREES_PER_PARK; i++) {
      const r = cellRand(s.seed | 0, i, j);
      // Versatz bis ±0,3 Abstand: kein sichtbares Raster, aber nie zwei Kronen ineinander (Mindestabstand ≈ 0,4 Abstand)
      const p = { x: (i + shift + (r() - 0.5) * 0.6) * dx, y: (j + (r() - 0.5) * 0.6) * dy };
      const h = Math.max(2, s.height * (1 + (r() * 2 - 1) * s.variation));
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
      if (!pointInPolygon(p, ring) || distToRing(p, ring) < s.edge) continue;
      if (blocked(p, obs, clearanceFor(h))) continue;
      out.push({ pos: p, h, crown: crownFor(h), id: o.id });
    }
  }
  return out;
}

/**
 * Standorte entlang einer Linie: je ein Baum an Anfang und Ende, dazwischen gleichmäßig; die Zahl der Abstände wird so
 * gewählt, dass der tatsächliche Abstand dem eingestellten am nächsten kommt (wie Spacios „Tree line“, Dok. 71).
 * Über Knicke hinweg wird die Strecke abgewickelt gemessen.
 */
export function pointsAlong(line: Point2[], spacing: number): Point2[] {
  if (line.length < 2 || !(spacing > 0.5)) return line.length === 1 ? [line[0]] : [];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const l = Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    seg.push(l);
    total += l;
  }
  if (total < 1e-6) return [line[0]];
  const n = Math.min(5000, Math.max(1, Math.round(total / spacing)));
  const step = total / n;
  const out: Point2[] = [];
  let si = 0;
  let acc = 0;
  for (let k = 0; k <= n; k++) {
    const d = k === n ? total : k * step;
    while (si < seg.length - 1 && acc + seg[si] < d - 1e-9) acc += seg[si++];
    const t = seg[si] > 0 ? Math.min(1, (d - acc) / seg[si]) : 0;
    const a = line[si];
    const b = line[si + 1];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

export function rowTrees(o: TreeRowObject): PlacedTree[] {
  const s = rowSettings(o);
  if (o.footprint.type !== 'polyline') return [];
  const line = transformPoints(o.footprint.points, o.transformation);
  return pointsAlong(line, s.spacing).map((pos) => ({ pos, h: s.height, crown: crownFor(s.height), id: o.id }));
}

/** alle Bäume des Szenarios: Generator-Bäume, Einzelbäume, Baumreihen, Parks und Hofbäume der Außenanlagen */
export function scenarioTrees(objects: PlotraObject[], opts: { hiddenTypes?: Set<string> } = {}): PlacedTree[] {
  const out: PlacedTree[] = [];
  let obstacles: Point2[][] | null = null;
  // Außenanlagen ersetzen die Generator-Bäume auf ihrem Grundstück (gepflanzte Einzelbäume bleiben)
  const plans = opts.hiddenTypes?.has('tree') ? [] : outdoorPlans(objects);
  for (const p of plans) out.push(...p.trees);
  const replaced = (q: Point2) => plans.some((p) => pointInPolygon(q, p.plot));
  for (const o of objects) {
    if (o.properties?.isVisible === false || opts.hiddenTypes?.has(o.type)) continue;
    if (o.type === 'tree' && !o.properties.planted && plans.length && replaced(o.transformation.position)) continue;
    if (o.type === 'tree') {
      const s = treeSettings(o);
      out.push({ pos: o.transformation.position, h: s.height, crown: s.crown, id: o.id });
    } else if (o.type === 'treeRow') out.push(...rowTrees(o));
    else if (o.type === 'park') out.push(...parkTrees(o, (obstacles ??= vegetationObstacles(objects))));
  }
  return out;
}
