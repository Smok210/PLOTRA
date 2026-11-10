// Cadastral parcels for site selection (GET /property-search/parcels?provider=&bbox=). Saxony comes from the open
// GeoSN service "WFS SN ALKIS Vereinfacht" (Flurstücke, DL-DE/BY-2.0, max. 20 000 objects per request).
// The WFS only speaks GML, so it is converted to GeoJSON here.

export type Bbox = [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]

export interface ParcelFeature {
  type: 'Feature';
  id: string;
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
  properties: {
    provider: string;
    /** official parcel identifier (Flurstückskennzeichen) */
    parcelId: string;
    label: string;
    district?: string;
    number?: string;
    /** official area in m² (amtliche Fläche) */
    area?: number;
    landUse?: string;
    location?: string;
  };
}

export interface ParcelCollection {
  type: 'FeatureCollection';
  features: ParcelFeature[];
  provider: string | null;
  attribution?: string;
}

export interface ParcelProvider {
  id: string;
  name: string;
  attribution: string;
  /** coverage [minLon, minLat, maxLon, maxLat] */
  coverage: Bbox;
  fetch(bbox: Bbox, fetchText: (url: string) => Promise<string>): Promise<ParcelFeature[]>;
}

const GEOSN_WFS = 'https://geodienste.sachsen.de/aaa/public_alkis/vereinf/wfs';

/** Parse the GeoSN "ALKIS vereinfacht" GML 3.2 response (EPSG:4258, lat/lon axis order) into GeoJSON features. */
export function parseGeosnFlurstuecke(gml: string): ParcelFeature[] {
  const out: ParcelFeature[] = [];
  const tag = (s: string, name: string) => {
    const m = s.match(new RegExp(`<${name}>([^<]*)</${name}>`));
    return m ? decodeXml(m[1].trim()) : undefined;
  };
  const ring = (posList: string) => {
    const n = posList.trim().split(/\s+/).map(Number);
    const r: number[][] = [];
    for (let i = 0; i + 1 < n.length; i += 2) r.push([round7(n[i + 1]), round7(n[i])]); // lat lon → lon lat
    return r;
  };
  for (const member of gml.split('<wfs:member>').slice(1)) {
    const oid = tag(member, 'oid') ?? tag(member, 'idflurst');
    if (!oid) continue;
    const polygons: number[][][][] = [];
    for (const poly of member.split('<gml:Polygon').slice(1)) {
      const ext = poly.match(/<gml:exterior>[\s\S]*?<gml:posList[^>]*>([^<]*)<\/gml:posList>/);
      if (!ext) continue;
      const rings = [ring(ext[1])];
      for (const m of poly.matchAll(/<gml:interior>[\s\S]*?<gml:posList[^>]*>([^<]*)<\/gml:posList>/g)) rings.push(ring(m[1]));
      if (rings[0].length >= 4) polygons.push(rings);
    }
    if (!polygons.length) continue;
    const district = tag(member, 'gemarkung');
    const zae = tag(member, 'flstnrzae');
    const nen = tag(member, 'flstnrnen');
    const number = zae ? (nen ? `${zae}/${nen}` : zae) : undefined;
    const area = Number(tag(member, 'flaeche'));
    const use = tag(member, 'tntxt');
    const location = tag(member, 'lagebeztxt');
    out.push({
      type: 'Feature',
      id: `de-sn:${oid}`,
      geometry: { type: 'MultiPolygon', coordinates: polygons },
      properties: {
        provider: 'de-sn',
        parcelId: tag(member, 'flstkennz') ?? oid,
        label: [district, number ? `Flurstück ${number}` : undefined].filter(Boolean).join(', ') || oid,
        district,
        number,
        area: Number.isFinite(area) && area > 0 ? area : undefined,
        landUse: landUseText(use),
        location: location && location !== 'ohne Lage' ? location : undefined
      }
    });
  }
  return out;
}

/**
 * ALKIS "tatsächliche Nutzung" text: entries `Nutzung;Fläche` separated by `|`, e.g.
 * "Wohnbaufläche;0.00|Industrie- und Gewerbefläche / Industrie und Gewerbe;96012" → largest first, zero areas dropped.
 */
export function landUseText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const entries = raw
    .split('|')
    .map((e) => {
      const [name, area] = e.split(';');
      return { name: (name ?? '').trim(), area: Number(area) };
    })
    .filter((e) => e.name && !/^[\d.,]+$/.test(e.name) && !(Number.isFinite(e.area) && e.area <= 0));
  entries.sort((a, b) => (Number.isFinite(b.area) ? b.area : 0) - (Number.isFinite(a.area) ? a.area : 0));
  const names = [...new Set(entries.map((e) => e.name))];
  return names.length ? names.join(', ') : undefined;
}

const round7 = (v: number) => Math.round(v * 1e7) / 1e7;
const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export const PARCEL_PROVIDERS: ParcelProvider[] = [
  {
    id: 'de-sn',
    name: 'ALKIS Sachsen (GeoSN)',
    attribution: '© GeoSN, dl-de/by-2-0',
    coverage: [11.87, 50.17, 15.04, 51.69],
    async fetch(bbox, fetchText) {
      const [w, s, e, n] = bbox;
      const url =
        `${GEOSN_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=ave:Flurstueck&COUNT=5000` +
        `&BBOX=${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4258&SRSNAME=urn:ogc:def:crs:EPSG::4258`;
      return parseGeosnFlurstuecke(await fetchText(url));
    }
  }
];

export function providerFor(bbox: Bbox, requested?: string): ParcelProvider | null {
  if (requested) return PARCEL_PROVIDERS.find((p) => p.id === requested) ?? null;
  const cx = (bbox[0] + bbox[2]) / 2;
  const cy = (bbox[1] + bbox[3]) / 2;
  return PARCEL_PROVIDERS.find((p) => cx >= p.coverage[0] && cx <= p.coverage[2] && cy >= p.coverage[1] && cy <= p.coverage[3]) ?? null;
}

/** Largest bbox side accepted (degrees) – keeps requests far below the service's 20 000-object limit. */
export const MAX_BBOX_DEG = 0.05;

const cache = new Map<string, { at: number; features: ParcelFeature[] }>();
const CACHE_MS = 60 * 60 * 1000;

export async function searchParcels(
  bbox: Bbox,
  opts: { provider?: string; fetchText?: (url: string) => Promise<string> } = {}
): Promise<ParcelCollection> {
  const provider = providerFor(bbox, opts.provider);
  if (!provider) return { type: 'FeatureCollection', features: [], provider: null };
  const key = `${provider.id}:${bbox.map((v) => v.toFixed(5)).join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return { type: 'FeatureCollection', features: hit.features, provider: provider.id, attribution: provider.attribution };
  const fetchText =
    opts.fetchText ??
    (async (url: string) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'plotra/0.1' } });
      if (!res.ok) throw new Error(`parcel service responded ${res.status}`);
      return res.text();
    });
  const features = await provider.fetch(bbox, fetchText);
  cache.set(key, { at: Date.now(), features });
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return { type: 'FeatureCollection', features, provider: provider.id, attribution: provider.attribution };
}
