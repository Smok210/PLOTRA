// Lücken im Umgebungsmodell mit Overture-Gebäuden füllen (Dok. 85 §5, Vorbild Planimetric „Fill gaps from Overture“).
// Overture Maps vereint OSM mit weiteren offenen Quellen (Esri Community Maps, Microsoft/Google ML-Gebäude aus Luftbildern).
// Gelesen wird der Overture-Gebäudelayer als PMTiles (Zoom 14, aktuelle Version laut STAC-Katalog). Ein Gebäude kommt dazu,
// wenn höchstens MAX_COVERED seiner Grundfläche schon von vorhandenen Umgebungsgebäuden (Mapbox, LoD2, OSM, Nutzer) bedeckt
// ist – dieselbe Regel wie beim OSM-Lückenfüller (osmBuildings.ts). OSM-Geometrien überspringen wir gleich: die liegen über
// Mapbox bzw. den OSM-Lückenfüller schon vor. Unterirdische Teile entfallen.
// Höhe aus height bzw. num_floors, sonst ein Richtwert nach Grundfläche. Lizenz: ODbL / CDLA Permissive 2.0 (Overture).
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { clipRing, type ContextBuilding } from './contextBuilder.js';
import { coveredShare } from './osmBuildings.js';

type Pt = [number, number];

const STAC = 'https://stac.overturemaps.org/catalog.json';
/** Rückfall, wenn der Katalog nicht antwortet */
export const OVERTURE_FALLBACK_RELEASE = '2026-11-18.0';
export const overtureTilesUrl = (release: string) => `https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/${release}/buildings.pmtiles`;
const Z = 14;
/** höchstens so viele Kacheln je Abruf (≈ 2,4 km × 2,4 km in Mitteleuropa) */
const MAX_TILES = 25;
const MAX_COVERED = 0.3;
/** ID-Raum der Overture-Gebäude (getrennt von Mapbox- und OSM-IDs) */
const ID_BASE = 8_000_000_000_000;
const TIMEOUT_MS = 15_000;

export type OvertureContextBuilding = ContextBuilding & { source: 'overture'; overtureId: string; overtureSource: string };

let releaseCache: { release: string; at: number } | null = null;
/** aktuelle Overture-Version (einen Tag zwischengespeichert) */
export async function overtureRelease(): Promise<string> {
  if (releaseCache && Date.now() - releaseCache.at < 86_400_000) return releaseCache.release;
  try {
    const r = await fetch(STAC, { signal: AbortSignal.timeout(8_000) });
    const latest = ((await r.json()) as { latest?: string }).latest;
    if (latest) {
      releaseCache = { release: latest, at: Date.now() };
      return latest;
    }
  } catch {
    /* Katalog nicht erreichbar */
  }
  return OVERTURE_FALLBACK_RELEASE;
}

const lonToX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const latToY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
};
const xToLon = (x: number) => (x / 2 ** Z) * 360 - 180;
const yToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;

/** Kacheln (Zoom 14), die die Grenzen [w, s, e, n] überdecken */
export function tilesFor([w, s, e, n]: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let x = Math.floor(lonToX(w!)); x <= Math.floor(lonToX(e!)); x++) for (let y = Math.floor(latToY(n!)); y <= Math.floor(latToY(s!)); y++) out.push([x, y]);
  return out;
}

const area2 = (r: Pt[]) => r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0);

/** Fläche eines Rings [lon, lat] in m² (lokale Projektion) */
export function ringAreaM2(r: Pt[]): number {
  if (r.length < 3) return 0;
  const lat = r.reduce((a, p) => a + p[1], 0) / r.length;
  const mx = 111320 * Math.cos((lat * Math.PI) / 180);
  return Math.abs(area2(r.map(([x, y]) => [x * mx, y * 110540] as Pt))) / 2;
}

/** Höhe aus den Overture-Attributen; ohne Angabe ein Richtwert nach Grundfläche (Nebengebäude 3 m, sonst 9 m wie beim OSM-Füller) */
export function overtureHeight(props: Record<string, unknown>, areaM2: number): number {
  const h = Number(props.height);
  if (Number.isFinite(h) && h > 1) return h;
  const fl = Number(props.num_floors);
  if (Number.isFinite(fl) && fl > 0) return fl * 3 + 0.5;
  return areaM2 < 40 ? 3 : 9;
}

export interface OvertureFeature {
  id: string;
  source: string;
  props: Record<string, unknown>;
  /** Teilstücke je Kachel: Polygone → Ringe → [lon, lat] */
  pieces: Pt[][][];
}

/** Gebäude einer Kachel (Vektorkachel, Layer „building“) in Weltkoordinaten; OSM-Geometrien und unterirdische Teile entfallen */
export function tileFeatures(data: Uint8Array, x: number, y: number, into = new Map<string, OvertureFeature>()): Map<string, OvertureFeature> {
  const layer = new VectorTile(new Pbf(data)).layers.building;
  if (!layer) return into;
  const ext = layer.extent;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    const props = f.properties as Record<string, unknown>;
    const source = String(props['@geometry_source'] ?? 'Overture');
    if (source === 'OpenStreetMap' || props.is_underground === true) continue;
    const rings = f.loadGeometry().map((ring) => ring.map((p) => [xToLon(x + p.x / ext), yToLat(y + p.y / ext)] as Pt));
    // Ringe in Polygone gruppieren: Außenring (Vorzeichen des ersten) + folgende Löcher
    const polys: Pt[][][] = [];
    const sign = Math.sign(area2(rings.find((r) => r.length >= 4) ?? []));
    for (const r of rings) {
      if (r.length < 4) continue;
      if (Math.sign(area2(r)) === sign || !polys.length) polys.push([r]);
      else polys[polys.length - 1]!.push(r);
    }
    const id = String(props.id ?? `${x}/${y}/${i}`);
    const cur = into.get(id) ?? { id, source, props, pieces: [] };
    cur.pieces.push(...polys);
    into.set(id, cur);
  }
  return into;
}

/** Teilstücke eines Gebäudes über Kachelgrenzen vereinigen (Vektorkacheln haben einen Puffer – die Stücke überlappen) */
export function mergePieces(pieces: Pt[][][]): Pt[][][] {
  if (pieces.length <= 1) return pieces;
  try {
    const polys = pieces.map((p) => p.map((r) => (r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r : [...r, r[0]!]))) as Polygon[];
    const [first, ...rest] = polys;
    const u = polygonClipping.union(first!, ...rest);
    return (u as MultiPolygon).map((p) => p.map((r) => r as Pt[]));
  } catch {
    return pieces;
  }
}

/**
 * Overture-Gebäude, die im vorhandenen Umgebungsmodell fehlen. null = Overture nicht erreichbar (später erneut versuchen),
 * [] = keine Lücken. `existing`: vorhandene Umgebungsgebäude (auch ausgeblendete – was der Nutzer gelöscht hat, kommt nicht
 * wieder). `getTile` für Tests austauschbar.
 */
export async function overtureGapBuildings(
  bounds: number[],
  existing: ContextBuilding[],
  getTile?: (x: number, y: number) => Promise<Uint8Array | null>
): Promise<OvertureContextBuilding[] | null> {
  if (bounds.length !== 4) return [];
  const tiles = tilesFor(bounds);
  if (tiles.length > MAX_TILES) return [];
  let fetchTile = getTile;
  if (!fetchTile) {
    const pm = new PMTiles(overtureTilesUrl(await overtureRelease()));
    fetchTile = async (x, y) => {
      const ctrl = AbortSignal.timeout(TIMEOUT_MS);
      const t = await pm.getZxy(Z, x, y, ctrl);
      return t?.data ? new Uint8Array(t.data) : null;
    };
  }
  const feats = new Map<string, OvertureFeature>();
  try {
    const datas = await Promise.all(tiles.map(([x, y]) => fetchTile!(x, y).then((d) => ({ x, y, d }))));
    for (const { x, y, d } of datas) if (d) tileFeatures(d, x, y, feats);
  } catch {
    return null;
  }
  const feet: { ring: Pt[]; bbox: [number, number, number, number] }[] = [];
  for (const b of existing)
    for (const p of b.parts ?? [])
      for (const poly of p.footprints ?? []) {
        const r = poly[0] as Pt[] | undefined;
        if (!r?.length) continue;
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [px, py] of r) (w = Math.min(w, px)), (s = Math.min(s, py)), (e = Math.max(e, px)), (n = Math.max(n, py));
        feet.push({ ring: r, bbox: [w, s, e, n] });
      }
  const out: OvertureContextBuilding[] = [];
  let k = 0;
  for (const f of feats.values()) {
    const polys: Pt[][][] = [];
    for (const p of mergePieces(f.pieces)) {
      const outer = clipRing(p[0]!, bounds);
      if (outer.length >= 4 && ringAreaM2(outer) >= 8) polys.push([outer]);
    }
    if (!polys.length) continue;
    if (polys.some((p) => coveredShare(p[0]!, feet) > MAX_COVERED)) continue;
    const area = polys.reduce((a, p) => a + ringAreaM2(p[0]!), 0);
    out.push({
      mapboxBuildingId: ID_BASE + k++,
      parts: [{ footprints: polys as number[][][][], height: overtureHeight(f.props, area) }],
      heightDelta: 0,
      elevation: 0,
      source: 'overture',
      overtureId: f.id,
      overtureSource: f.source
    });
  }
  return out;
}
