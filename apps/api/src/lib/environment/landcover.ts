/**
 * Landbedeckung und blau-grüne OSM-Flächen für die Analysen „Oberflächenwärme“ und „Blau-grünes Gerüst“ der App
 * (Planimetric-Ideen, Gelände/Blau-Grün). Der Browser darf weder den WorldCover-Speicher noch Overpass direkt abfragen (CSP:
 * nur 'self', Mapbox, s3.amazonaws.com, Google-Kacheln) – deshalb liest der Server beides und gibt kompakte Raster/Flächen weiter.
 *
 *  - ESA WorldCover 10 m v200 (2021), CC BY 4.0: Cloud-Optimised GeoTIFF je 3°×3°-Kachel auf AWS Open Data
 *    (esa-worldcover.s3.eu-central-1.amazonaws.com), EPSG:4326, 1/12000° je Pixel, uint8 Klassencode. Gelesen wird nur das
 *    Fenster der Projektgrenzen (Range-Requests über geotiff.fromUrl).
 *  - OpenStreetMap (ODbL) über Overpass: Gewässer, Fließgewässer, Feuchtgebiete, Wald, Parks/Grünflächen, Schutzgebiete.
 *
 * Gerechnet wird im Browser (apps/web/src/lib/analysis): hier nur Abruf, Zuschnitt und Klassifizierung. Die Werte sind
 * Schätzungen aus Landbedeckung, keine Thermalaufnahme und keine Biotopkartierung.
 */
import { fromUrl } from 'geotiff';

export type Bounds = [number, number, number, number];
export type LonLat = [number, number];

/** WorldCover: Pixel je Grad */
export const WC_PER_DEG = 12000;
/** größtes Fenster (Zellen je Seite, ≈ 15 km) – Projektgrenzen sind deutlich kleiner */
export const WC_MAX_CELLS = 1800;
const WC_BASE = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map';
const UA = 'plotra/1.0 (landcover)';

export const WORLDCOVER_SOURCE = {
  id: 'esa-worldcover-2021',
  name: 'ESA WorldCover 10 m 2021 v200',
  attribution: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0',
};
export const OSM_GREENBLUE_SOURCE = { id: 'osm', name: 'OpenStreetMap', attribution: '© OpenStreetMap-Mitwirkende, ODbL' };

/** Name der 3°-Kachel, die den Punkt enthält (Südwestecke, z. B. N51E012) */
export function worldCoverTileName(lon: number, lat: number): string {
  const la = Math.floor(lat / 3) * 3;
  const lo = Math.floor(lon / 3) * 3;
  const ns = `${la >= 0 ? 'N' : 'S'}${String(Math.abs(la)).padStart(2, '0')}`;
  const ew = `${lo >= 0 ? 'E' : 'W'}${String(Math.abs(lo)).padStart(3, '0')}`;
  return ns + ew;
}
export const worldCoverTileUrl = (name: string) => `${WC_BASE}/ESA_WorldCover_10m_2021_v200_${name}_Map.tif`;

/** Klassenraster im WorldCover-Gitter: Zeile 0 im Norden, Zellmitte bei bounds + (i + 0,5) / WC_PER_DEG */
export interface LandcoverGrid {
  w: number;
  h: number;
  /** auf Zellkanten gerundete Grenzen [W, S, O, N] */
  bounds: Bounds;
  /** Klassencodes (10 Baum, 20 Gebüsch, 30 Grünland, 40 Acker, 50 bebaut, 60 offen, 70 Schnee, 80 Wasser, 90 Feuchtgebiet, 95 Mangrove, 100 Moos; 0 ohne Daten) */
  data: Uint8Array;
}

/** Fenster der Grenzen im globalen WorldCover-Gitter und die betroffenen Kacheln */
export function worldCoverWindow(b: Bounds): { x0: number; x1: number; yTop: number; yBottom: number; tiles: { name: string; lon0: number; lat0: number }[] } | null {
  const x0 = Math.floor(b[0] * WC_PER_DEG);
  const x1 = Math.ceil(b[2] * WC_PER_DEG);
  const yBottom = Math.floor(b[1] * WC_PER_DEG);
  const yTop = Math.ceil(b[3] * WC_PER_DEG);
  if (!(x1 > x0 && yTop > yBottom) || x1 - x0 > WC_MAX_CELLS || yTop - yBottom > WC_MAX_CELLS) return null;
  const tiles: { name: string; lon0: number; lat0: number }[] = [];
  for (let lat0 = Math.floor(b[1] / 3) * 3; lat0 < b[3]; lat0 += 3)
    for (let lon0 = Math.floor(b[0] / 3) * 3; lon0 < b[2]; lon0 += 3) tiles.push({ name: worldCoverTileName(lon0 + 1, lat0 + 1), lon0, lat0 });
  return { x0, x1, yTop, yBottom, tiles };
}

type TileReader = (url: string, win: [number, number, number, number]) => Promise<Uint8Array | null>;

const readTileWindow: TileReader = async (url, win) => {
  const tiff = await fromUrl(url, { headers: { 'User-Agent': UA } } as never);
  const img = await tiff.getImage();
  const [band] = (await img.readRasters({ window: win })) as unknown as Uint8Array[];
  return band ?? null;
};

/** WorldCover-Klassen für die Grenzen; null, wenn keine Kachel lesbar war (z. B. Meer ohne Kachel, Dienst nicht erreichbar) */
export async function readWorldCover(b: Bounds, read: TileReader = readTileWindow): Promise<LandcoverGrid | null> {
  const win = worldCoverWindow(b);
  if (!win) return null;
  const w = win.x1 - win.x0;
  const h = win.yTop - win.yBottom;
  const data = new Uint8Array(w * h);
  const T = 3 * WC_PER_DEG;
  const results = await Promise.all(
    win.tiles.map(async (t) => {
      const tx0 = Math.round(t.lon0 * WC_PER_DEG);
      const tyTop = Math.round((t.lat0 + 3) * WC_PER_DEG);
      // Fenster in der Kachel: Spalten ab West, Zeilen ab Nord
      const c0 = Math.max(0, win.x0 - tx0);
      const c1 = Math.min(T, win.x1 - tx0);
      const r0 = Math.max(0, tyTop - win.yTop);
      const r1 = Math.min(T, tyTop - win.yBottom);
      if (c1 <= c0 || r1 <= r0) return false;
      const band = await read(worldCoverTileUrl(t.name), [c0, r0, c1, r1]).catch(() => null);
      if (!band) return false;
      const ww = c1 - c0;
      const ox = tx0 + c0 - win.x0;
      const oy = win.yTop - (tyTop - r0);
      for (let r = 0; r < r1 - r0; r++) data.set(band.subarray(r * ww, (r + 1) * ww), (oy + r) * w + ox);
      return true;
    }),
  );
  if (!results.some(Boolean)) return null;
  return { w, h, bounds: [win.x0 / WC_PER_DEG, win.yBottom / WC_PER_DEG, win.x1 / WC_PER_DEG, win.yTop / WC_PER_DEG], data };
}

// ---------------------------------------------------------------- OSM ----

export type GreenBlueKind = 'water' | 'waterway' | 'wetland' | 'wood' | 'green' | 'protected';
export interface GreenBlueFeature {
  kind: GreenBlueKind;
  /** Flächen: äußere Ringe [lon, lat] (Löcher bleiben unberücksichtigt) */
  rings?: LonLat[][];
  /** Fließgewässer als Linie */
  line?: LonLat[];
  /** angenommene Breite einer Linie (m) */
  widthM?: number;
  name?: string;
}

/** Overpass-Abfrage der blau-grünen Flächen in den Grenzen */
export function greenBlueQuery(b: Bounds): string {
  const bb = `(${b[1]},${b[0]},${b[3]},${b[2]})`;
  return `[out:json][timeout:25][maxsize:67108864];
(
 wr["natural"~"^(water|wetland|wood|scrub|heath|grassland)$"]${bb};
 way["waterway"~"^(river|stream|canal|ditch|drain|riverbank)$"]${bb};
 wr["landuse"~"^(reservoir|basin|forest|meadow|grass|recreation_ground|village_green|allotments|cemetery)$"]${bb};
 wr["leisure"~"^(park|garden|nature_reserve)$"]${bb};
 wr["boundary"~"^(protected_area|national_park)$"]${bb};
);
out geom;`;
}

/** Art einer OSM-Fläche/Linie nach ihren Merkmalen; null = nicht relevant */
export function classifyGreenBlue(t: Record<string, string>): GreenBlueKind | null {
  if (t['boundary'] === 'protected_area' || t['boundary'] === 'national_park' || t['leisure'] === 'nature_reserve') return 'protected';
  if (t['waterway'] === 'riverbank') return 'water';
  if (t['waterway']) return 'waterway';
  if (t['natural'] === 'water' || t['landuse'] === 'reservoir' || t['landuse'] === 'basin') return 'water';
  if (t['natural'] === 'wetland') return 'wetland';
  if (t['natural'] === 'wood' || t['landuse'] === 'forest') return 'wood';
  if (t['leisure'] === 'park' || t['leisure'] === 'garden' || /^(meadow|grass|recreation_ground|village_green|allotments|cemetery)$/.test(t['landuse'] ?? '') || /^(scrub|heath|grassland)$/.test(t['natural'] ?? ''))
    return 'green';
  return null;
}

const WATERWAY_WIDTH: Record<string, number> = { river: 15, canal: 10, stream: 3, ditch: 1.5, drain: 1.5 };

interface OsmEl {
  type: 'node' | 'way' | 'relation';
  tags?: Record<string, string>;
  geometry?: ({ lat: number; lon: number } | null)[];
  members?: { type: string; role: string; geometry?: ({ lat: number; lon: number } | null)[] }[];
}

const pts = (g: ({ lat: number; lon: number } | null)[] | undefined): LonLat[] => (g ?? []).filter((p): p is { lat: number; lon: number } => !!p).map((p) => [p.lon, p.lat]);
const same = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Wege einer Multipolygon-Relation an ihren Enden zu Ringen verbinden (nicht schließbare Reste werden geschlossen) */
export function joinRings(ways: LonLat[][]): LonLat[][] {
  const rest = ways.filter((w) => w.length >= 2).map((w) => [...w]);
  const rings: LonLat[][] = [];
  while (rest.length) {
    let ring = rest.shift()!;
    let grown = true;
    while (!same(ring[0]!, ring[ring.length - 1]!) && grown) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        const w = rest[i]!;
        const end = ring[ring.length - 1]!;
        if (same(w[0]!, end)) ring = ring.concat(w.slice(1));
        else if (same(w[w.length - 1]!, end)) ring = ring.concat([...w].reverse().slice(1));
        else if (same(w[w.length - 1]!, ring[0]!)) ring = w.slice(0, -1).concat(ring);
        else if (same(w[0]!, ring[0]!)) ring = [...w].reverse().slice(0, -1).concat(ring);
        else continue;
        rest.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** Polygon am Rechteck zuschneiden (Sutherland–Hodgman; für das Rastern genügt das auch bei konkaven Ringen) */
export function clipRing(ring: LonLat[], b: Bounds): LonLat[] {
  let out = ring;
  const edges: [(p: LonLat) => boolean, (a: LonLat, c: LonLat) => LonLat][] = [
    [(p) => p[0] >= b[0], (a, c) => [b[0], a[1] + ((c[1] - a[1]) * (b[0] - a[0])) / (c[0] - a[0])]],
    [(p) => p[0] <= b[2], (a, c) => [b[2], a[1] + ((c[1] - a[1]) * (b[2] - a[0])) / (c[0] - a[0])]],
    [(p) => p[1] >= b[1], (a, c) => [a[0] + ((c[0] - a[0]) * (b[1] - a[1])) / (c[1] - a[1]), b[1]]],
    [(p) => p[1] <= b[3], (a, c) => [a[0] + ((c[0] - a[0]) * (b[3] - a[1])) / (c[1] - a[1]), b[3]]],
  ];
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      if (inside(cur)) {
        if (!inside(prev)) out.push(cut(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cut(prev, cur));
    }
    if (!out.length) break;
  }
  return out;
}

const r6 = (p: LonLat): LonLat => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

/** OSM-Elemente in zugeschnittene, klassifizierte Flächen und Linien */
export function greenBlueFeatures(elements: OsmEl[], b: Bounds): GreenBlueFeature[] {
  const out: GreenBlueFeature[] = [];
  const inB = (p: LonLat) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
  for (const el of elements) {
    const kind = classifyGreenBlue(el.tags ?? {});
    if (!kind) continue;
    const name = el.tags?.['name'];
    if (kind === 'waterway' && el.type === 'way') {
      const line = pts(el.geometry);
      // Linie auf den Ausschnitt kürzen: Punkte innerhalb und je ein Nachbar außerhalb
      const keep = line.filter((p, i) => inB(p) || (line[i - 1] && inB(line[i - 1]!)) || (line[i + 1] && inB(line[i + 1]!)));
      if (keep.length >= 2) out.push({ kind, line: keep.map(r6), widthM: WATERWAY_WIDTH[el.tags?.['waterway'] ?? ''] ?? 2, ...(name ? { name } : {}) });
      continue;
    }
    let rings: LonLat[][] = [];
    if (el.type === 'way') {
      const ring = pts(el.geometry);
      if (ring.length >= 4 && same(ring[0]!, ring[ring.length - 1]!)) rings = [ring.slice(0, -1)];
    } else if (el.type === 'relation') {
      rings = joinRings((el.members ?? []).filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => pts(m.geometry)));
    }
    const clipped = rings.map((r) => clipRing(r, b)).filter((r) => r.length >= 3).map((r) => r.map(r6));
    if (clipped.length) out.push({ kind, rings: clipped, ...(name ? { name } : {}) });
  }
  return out;
}

// ---------------------------------------------------------- Abruf/Cache ----

export interface LandcoverResponse {
  landcover: { w: number; h: number; bounds: Bounds; /** base64 der Klassencodes */ data: string } | null;
  features: GreenBlueFeature[] | null;
  sources: { id: string; name: string; attribution: string; ok: boolean }[];
}

export interface LandcoverDeps {
  readWorldCover: (b: Bounds) => Promise<LandcoverGrid | null>;
  overpass: (query: string) => Promise<OsmEl[]>;
}

/** Landbedeckung und OSM-Flächen für die Grenzen; Teilausfälle bleiben als ok: false in sources stehen */
export async function landcoverFor(b: Bounds, deps: LandcoverDeps): Promise<LandcoverResponse> {
  const [grid, osm] = await Promise.all([deps.readWorldCover(b).catch(() => null), deps.overpass(greenBlueQuery(b)).catch(() => null)]);
  return {
    landcover: grid ? { w: grid.w, h: grid.h, bounds: grid.bounds, data: Buffer.from(grid.data.buffer, grid.data.byteOffset, grid.data.byteLength).toString('base64') } : null,
    features: osm ? greenBlueFeatures(osm, b) : null,
    sources: [
      { ...WORLDCOVER_SOURCE, ok: !!grid },
      { ...OSM_GREENBLUE_SOURCE, ok: !!osm },
    ],
  };
}

/** Zwischenspeicher je Grenzen (Landbedeckung ändert sich nicht; nur vollständige Antworten werden gehalten) */
const cache = new Map<string, { at: number; value: LandcoverResponse }>();
const CACHE_MAX = 64;
const CACHE_MS = 24 * 3600_000;

export async function cachedLandcoverFor(b: Bounds, deps: LandcoverDeps): Promise<LandcoverResponse> {
  const key = b.map((v) => v.toFixed(6)).join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await landcoverFor(b, deps);
  if (value.sources.every((s) => s.ok)) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}
