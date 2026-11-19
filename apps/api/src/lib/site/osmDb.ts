// Eigene OSM-Datenquelle für die Erreichbarkeit (Dok. 56 §7, Nutzer 18.11.2026: „starte mit Punkt 2“). Die öffentlichen
// Overpass-Server waren zeitweise überlastet („at capacity“) – die Standortanalyse hing dann minutenlang oder fiel aus.
//
// Stattdessen: Deutschland-Auszug von Geofabrik → osmium tags-filter (nur Ziele und Grünflächen) → osmium export (GeoJSON-Folge)
// → diese Datei klassifiziert jedes Objekt mit denselben Regeln wie die Overpass-Auswertung (classifyPoi / classifyArea /
// isGreen in poi.ts) und legt es in eine SQLite-Datei mit R-Baum-Index. Abgefragt wird ein Rechteck um das Grundstück; die
// Treffer kommen im Overpass-Format zurück, damit analyseAccessibility unverändert bleibt.
//
// Aufbau: lib/site/osmBuild.ts (Download, osmium, Austausch der Datei); Abfrage hier. Ohne Datei gilt weiter Overpass.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import Database from 'better-sqlite3';
import type { AppConfig } from '../../config.js';
import { localFrame, polygonArea, type XY } from './geo.js';
import { classifyArea, classifyPoi, isGreen, MIN_GREEN_HA, type OsmElement } from './poi.js';
import type { LonLat } from './types.js';

/** Version des Dateiformats; eine ältere Datei wird beim nächsten Aufbau ersetzt */
export const OSM_DB_VERSION = 1;
/**
 * Erweiterung ohne neue Version (Eignungsprofil Stufe 5, 19.11.2026): meta.gastro = '1' – die Datei enthält Gastronomie
 * (amenity=restaurant/cafe/fast_food/bar/pub, Kategorie gastro). Ältere Dateien bleiben lesbar (ohne Gastronomie; das Kriterium
 * fehlt dann mit Grund „no-gastro-data“), osmIncomplete meldet sie zum Neuaufbau im nächsten Nachtfenster.
 */
const GASTRO_META = 'gastro';

/** Datei enthält Gastronomie (Stufe 5) */
export function osmHasGastro(meta: Record<string, string> | undefined): boolean {
  return !!meta && meta[GASTRO_META] === '1';
}

/** lesbare Datei, der Teile des aktuellen Aufbaus fehlen (Gastronomie): beim nächsten Nachtfenster neu bauen */
export function osmIncomplete(meta: Record<string, string> | undefined): boolean {
  return !!meta && !osmHasGastro(meta);
}

/** Grünflächen kleiner als das (m²) bleiben für den Grünanteil außen vor (Verkehrsinseln, Pflanzstreifen) */
const MIN_GREEN_M2 = 150;
/** Toleranz der Linienvereinfachung (m) – der Grünanteil rechnet mit 10-m-Raster */
const SIMPLIFY_M = 1.5;

/** Schlüssel, die die Auswertung braucht; alles andere wird nicht gespeichert */
const KEEP = [
  'name', 'amenity', 'shop', 'leisure', 'landuse', 'natural', 'waterway', 'highway', 'railway', 'station', 'subway', 'tram', 'train',
  'isced:level', 'school', 'school:de', 'operator', 'route_ref', 'lines', 'healthcare', 'healthcare:speciality', 'sport', 'access',
];

export function osmDbPath(cfg: Pick<AppConfig, 'filesDir'>): string {
  return process.env.OSM_DB ?? path.join(path.dirname(cfg.filesDir), 'osm', 'pois.sqlite');
}

/* ---------------- Import ---------------- */

type Ring = [number, number][];

/** Douglas-Peucker in lokalen Metern */
function simplify(ring: Ring, tolM: number): Ring {
  if (ring.length <= 4) return ring;
  const f = localFrame(ring[0]!);
  const pts = ring.map((p) => f.to(p));
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack: [number, number][] = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let dmax = tolM;
    const A = pts[a]!;
    const B = pts[b]!;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i]!;
      const d = Math.abs(dy * P.x - dx * P.y + B.x * A.y - B.y * A.x) / len;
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
  const out = ring.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : ring;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const roundRing = (ring: Ring): Ring => ring.map(([x, y]) => [r6(x), r6(y)]);

function ringAreaM2(ring: Ring): number {
  const f = localFrame(ring[0]!);
  return polygonArea(ring.map((p) => f.to(p)));
}

/** äußere Ringe einer (Multi-)Polygon-Geometrie */
function outerRings(g: { type: string; coordinates: unknown }): Ring[] {
  if (g.type === 'Polygon') return [(g.coordinates as Ring[])[0]!].filter(Boolean);
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).map((p) => p[0]!).filter(Boolean);
  return [];
}

function centerOf(g: { type: string; coordinates: unknown }): LonLat | null {
  if (g.type === 'Point') return g.coordinates as LonLat;
  const pts: [number, number][] =
    g.type === 'LineString' ? (g.coordinates as Ring) : outerRings(g).flat();
  if (!pts.length) return null;
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

function bboxOf(pts: [number, number][]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

export interface ImportStats {
  read: number;
  pois: number;
  areas: number;
  lines: number;
  skipped: number;
}

/** Datei (neu) anlegen: Schema mit R-Baum */
function createDb(file: string): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const db = new Database(file);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- kind: poi | area | line; cat: Kategorie (PoiCategory) oder NULL (nur Grünanteil); green: zählt für den Grünanteil
    CREATE TABLE features (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, cat TEXT, green INTEGER NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL, tags TEXT NOT NULL, geom TEXT);
    CREATE VIRTUAL TABLE features_idx USING rtree(id, minx, maxx, miny, maxy);
  `);
  return db;
}

/**
 * GeoJSON-Folge von `osmium export -f geojsonseq` einlesen (Zeilen ggf. mit Datensatztrenner 0x1E) und in `file` schreiben.
 * `meta` landet in der Tabelle meta (Quelle, Stand des Auszugs). Schreibt in eine neue Datei – den Austausch macht osmBuild.
 */
export async function importGeojsonSeq(input: NodeJS.ReadableStream, file: string, meta: Record<string, string> = {}): Promise<ImportStats> {
  const db = createDb(file);
  const ins = db.prepare('INSERT INTO features (id, kind, cat, green, lon, lat, tags, geom) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const idx = db.prepare('INSERT INTO features_idx (id, minx, maxx, miny, maxy) VALUES (?, ?, ?, ?, ?)');
  const stats: ImportStats = { read: 0, pois: 0, areas: 0, lines: 0, skipped: 0 };
  let id = 0;
  let batch: (() => void)[] = [];
  const flush = db.transaction((jobs: (() => void)[]) => jobs.forEach((j) => j()));
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const raw of rl) {
    const line = raw.charCodeAt(0) === 0x1e ? raw.slice(1) : raw;
    if (!line.trim()) continue;
    stats.read++;
    let f: { geometry?: { type: string; coordinates: unknown }; properties?: Record<string, unknown> };
    try {
      f = JSON.parse(line);
    } catch {
      stats.skipped++;
      continue;
    }
    const g = f.geometry;
    const props = f.properties ?? {};
    if (!g) {
      stats.skipped++;
      continue;
    }
    const tags: Record<string, string> = {};
    for (const k of KEEP) if (typeof props[k] === 'string') tags[k] = props[k] as string;
    const poiCat = classifyPoi(tags);
    const areaCat = g.type === 'Polygon' || g.type === 'MultiPolygon' ? classifyArea(tags) : null;
    const rings = outerRings(g);
    const green = rings.length > 0 && isGreen(tags) && !poiCat && (areaCat !== null || !!(tags.landuse || tags.natural || tags.leisure));
    const tagJson = JSON.stringify(tags);
    // 1. Punktziel (Knoten oder Fläche mit Mittelpunkt, z. B. Schulgelände)
    if (poiCat) {
      const c = centerOf(g);
      if (c) {
        const myId = ++id;
        batch.push(() => {
          ins.run(myId, 'poi', poiCat, 0, r6(c[0]), r6(c[1]), tagJson, null);
          idx.run(myId, c[0], c[0], c[1], c[1]);
        });
        stats.pois++;
      }
    }
    // 2. Fläche: Naherholungsziel (Park, Wald, Gewässer) und/oder Grünfläche für den Grünanteil
    if (rings.length && (areaCat || green)) {
      const m2 = rings.reduce((s, r) => s + ringAreaM2(r), 0);
      const minHa = areaCat ? (MIN_GREEN_HA[areaCat] ?? 0) : 0;
      const keepArea = areaCat ? m2 / 10_000 >= minHa : false;
      const keepGreen = green && m2 >= MIN_GREEN_M2;
      if (keepArea || keepGreen) {
        const simple = rings.map((r) => roundRing(simplify(r, SIMPLIFY_M)));
        const bb = bboxOf(simple.flat());
        const c = centerOf(g)!;
        const myId = ++id;
        batch.push(() => {
          ins.run(myId, 'area', keepArea ? areaCat : null, keepGreen ? 1 : 0, r6(c[0]), r6(c[1]), tagJson, JSON.stringify(simple));
          idx.run(myId, bb[0], bb[2], bb[1], bb[3]);
        });
        stats.areas++;
      }
    }
    // 3. Fluss als Linie
    if (g.type === 'LineString' && tags.waterway === 'river') {
      const coords = roundRing(simplify(g.coordinates as Ring, SIMPLIFY_M * 2));
      const bb = bboxOf(coords);
      const myId = ++id;
      batch.push(() => {
        ins.run(myId, 'line', 'water', 0, coords[0]![0], coords[0]![1], tagJson, JSON.stringify(coords));
        idx.run(myId, bb[0], bb[2], bb[1], bb[3]);
      });
      stats.lines++;
    }
    if (batch.length >= 5000) {
      flush(batch);
      batch = [];
    }
  }
  if (batch.length) flush(batch);
  const m = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({ version: String(OSM_DB_VERSION), builtAt: new Date().toISOString(), features: String(id), [GASTRO_META]: '1', ...meta })) m.run(k, v);
  db.exec('ANALYZE');
  db.close();
  return stats;
}

/* ---------------- Abfrage ---------------- */

let cached: { file: string; mtime: number; db: Database.Database; meta: Record<string, string> } | null = null;

/** Datei öffnen (nur lesen), bei neuer Datei (anderer Zeitstempel) neu öffnen; null ohne gültige Datei */
export function openOsmDb(file: string): { db: Database.Database; meta: Record<string, string> } | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  if (cached && cached.file === file && cached.mtime === st.mtimeMs) return cached;
  try {
    cached?.db.close();
  } catch {
    /* schon zu */
  }
  cached = null;
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    if (Number(meta.version) !== OSM_DB_VERSION) {
      db.close();
      return null;
    }
    cached = { file, mtime: st.mtimeMs, db, meta };
    return cached;
  } catch {
    return null;
  }
}

/** Nur für Tests */
export function closeOsmDb(): void {
  try {
    cached?.db.close();
  } catch {
    /* schon zu */
  }
  cached = null;
}

/** Objekte im Umkreis (Rechteck um den Punkt) im Overpass-Format für analyseAccessibility */
export function osmElementsAround(file: string, at: LonLat, radiusM: number): { elements: OsmElement[]; meta: Record<string, string> } | null {
  const h = openOsmDb(file);
  if (!h) return null;
  const dLat = radiusM / 111_195;
  const dLon = radiusM / (111_195 * Math.cos((at[1] * Math.PI) / 180));
  const rows = h.db
    .prepare(
      `SELECT f.id, f.kind, f.cat, f.green, f.lon, f.lat, f.tags, f.geom FROM features_idx i JOIN features f ON f.id = i.id
       WHERE i.maxx >= ? AND i.minx <= ? AND i.maxy >= ? AND i.miny <= ?`,
    )
    .all(at[0] - dLon, at[0] + dLon, at[1] - dLat, at[1] + dLat) as { id: number; kind: string; cat: string | null; green: number; lon: number; lat: number; tags: string; geom: string | null }[];
  const elements: OsmElement[] = [];
  for (const r of rows) {
    const tags = JSON.parse(r.tags) as Record<string, string>;
    if (r.kind === 'poi') {
      elements.push({ type: 'node', id: r.id, lat: r.lat, lon: r.lon, tags });
      continue;
    }
    const geom = JSON.parse(r.geom ?? '[]');
    if (r.kind === 'line') {
      elements.push({ type: 'way', id: r.id, tags, geometry: (geom as Ring).map(([lon, lat]) => ({ lat, lon })) });
      continue;
    }
    // Fläche nur für den Grünanteil: Kategorie-Schlüssel entfernen, damit sie nicht als Ziel zählt
    const t = r.cat ? tags : { ...tags, ...(tags.leisure === 'park' ? { leisure: 'garden' } : {}), ...(tags.landuse === 'forest' || tags.landuse === 'recreation_ground' ? { landuse: 'grass' } : {}), ...(tags.natural === 'wood' ? { natural: 'scrub' } : {}) };
    const rings = (geom as Ring[]).map((ring) => {
      const closed = ring.length > 2 && (ring[0]![0] !== ring[ring.length - 1]![0] || ring[0]![1] !== ring[ring.length - 1]![1]) ? [...ring, ring[0]!] : ring;
      return closed.map(([lon, lat]) => ({ lat, lon }));
    });
    // nicht grün (Gewässer): für den Grünanteil nicht mitzählen – analyseAccessibility prüft das über isGreen
    if (!r.green && !r.cat) continue;
    if (rings.length === 1) elements.push({ type: 'way', id: r.id, tags: t, geometry: rings[0] });
    else elements.push({ type: 'relation', id: r.id, tags: t, members: rings.map((g) => ({ type: 'way', role: 'outer', geometry: g })) });
  }
  return { elements, meta: h.meta };
}

/** Stand der Datei für die Quellenangabe (Datum des Geofabrik-Auszugs) */
export function osmDbInfo(file: string): { stand?: string; builtAt?: string; features?: number } | null {
  const h = openOsmDb(file);
  if (!h) return null;
  return { stand: h.meta.osmDate, builtAt: h.meta.builtAt, features: Number(h.meta.features) };
}

export type { XY };
