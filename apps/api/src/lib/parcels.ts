// Cadastral parcels for site selection (GET /property-search/parcels?provider=&bbox=), Germany-wide from the open
// cadastre services of the states (Länder). Each state is one provider; which ones are asked follows the state
// boundaries (germanStates.ts): near a border every state within reach is asked and the results are merged.
//
// Two response schemas are read:
// - AdV "ALKIS vereinfacht" (Flurstueck with flstkennz, gemarkung, flstnrzae/-nen, flaeche, tntxt, lagebeztxt) – rich
// - INSPIRE Cadastral Parcels (cp:CadastralParcel with nationalCadastralReference, label, areaValue) – geometry,
//   number and area only
// Where the parcel carries no actual use, it comes from a second request: ave:NutzungFlurstueck joined by
// Flurstückskennzeichen (BB, HE) or land-use areas assigned by overlap (BE, BW, INSPIRE Existing Land Use in NI, SH, SL).
// Bayern has no open vector service: its parcels are derived from the open Parzellarkarte image (parcelsRaster.ts) – outline
// and land use, but no number and no official area.
// Both are GML; coordinates are converted to lon/lat GeoJSON here. The provider list and the live check behind it are
// documented at PARCEL_PROVIDERS.

import { statesNear, type StateCode } from './germanStates.js';
import { fromUtm33, toUtm } from './lod2.js';
import { BY_ATTRIBUTION, bavarianParcels } from './parcelsRaster.js';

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
    /** outline derived from a map image (Bayern), no official number or area */
    derived?: boolean;
    /** derived outline cut off at the edge of the processed area */
    partial?: boolean;
  };
}

export interface ParcelCollection {
  type: 'FeatureCollection';
  features: ParcelFeature[];
  provider: string | null;
  /** all providers that answered (more than one near a state border) */
  providers?: string[];
  attribution?: string;
}

export interface ParcelProvider {
  id: string;
  state: StateCode;
  name: string;
  attribution: string;
  /** request URL for a lon/lat bbox */
  url?(bbox: Bbox): string;
  parse?(body: string): ParcelFeature[];
  /** providers that do not answer one WFS request (Bayern: derived from map tiles) */
  search?(bbox: Bbox): Promise<ParcelFeature[]>;
  /** second request for the actual use (ave:NutzungFlurstueck) where the parcel itself carries none */
  useUrl?(bbox: Bbox): string;
  /** second request for land-use areas without parcel key; assigned to the parcels by overlap */
  useAreas?: { url(bbox: Bbox): string; parse(body: string): UseArea[] };
}

/** land-use polygon (lon/lat) with its German name */
export interface UseArea {
  name: string;
  polygons: number[][][][];
}

/* ------------------------------------------------------------------ */
/* Coordinates                                                        */
/* ------------------------------------------------------------------ */

/** pair of numbers as they appear in a posList → [lon, lat]; utm33 = ETRS89 / UTM 33 easting, northing (EPSG:25833) */
export type AxisOrder = 'latlon' | 'lonlat' | 'utm33';

const round7 = (v: number) => Math.round(v * 1e7) / 1e7;
const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function ring(posList: string, axis: AxisOrder): number[][] {
  const n = posList.trim().split(/\s+/).map(Number);
  const r: number[][] = [];
  for (let i = 0; i + 1 < n.length; i += 2) {
    if (axis === 'utm33') {
      const [lon, lat] = fromUtm33(n[i], n[i + 1]);
      r.push([round7(lon), round7(lat)]);
    } else r.push(axis === 'latlon' ? [round7(n[i + 1]), round7(n[i])] : [round7(n[i]), round7(n[i + 1])]);
  }
  if (r.length > 2) {
    const [a, b] = [r[0], r[r.length - 1]];
    if (a[0] !== b[0] || a[1] !== b[1]) r.push([a[0], a[1]]);
  }
  return r;
}

/** All gml:Polygon / gml:PolygonPatch parts of a feature (exterior + interior rings, posList or pos sequences). */
export function gmlPolygons(block: string, axis: AxisOrder): number[][][][] {
  const polygons: number[][][][] = [];
  const coords = (s: string) => {
    const pl = s.match(/<gml:posList[^>]*>([^<]*)<\/gml:posList>/);
    if (pl) return pl[1];
    return [...s.matchAll(/<gml:pos[^>]*>([^<]*)<\/gml:pos>/g)].map((m) => m[1].trim()).join(' ');
  };
  for (const poly of block.split(/<gml:(?:Polygon|PolygonPatch)\b/).slice(1)) {
    const body = poly.split(/<\/gml:(?:Polygon|PolygonPatch)>/)[0];
    const ext = body.match(/<gml:exterior>([\s\S]*?)<\/gml:exterior>/);
    if (!ext) continue;
    const rings = [ring(coords(ext[1]), axis)];
    for (const m of body.matchAll(/<gml:interior>([\s\S]*?)<\/gml:interior>/g)) rings.push(ring(coords(m[1]), axis));
    if (rings[0].length >= 4) polygons.push(rings);
  }
  return polygons;
}

/** first element `<[prefix:]name>value</…>` in the block */
function tag(s: string, name: string): string | undefined {
  const m = s.match(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?${name}>`));
  const v = m ? decodeXml(m[1].trim()) : undefined;
  return v || undefined;
}

/** GML 3.2 / WFS 2.0 features (wfs:member) or WFS 1.x / GML 3.1 (gml:featureMember) */
function members(gml: string): string[] {
  const parts = gml.split(/<(?:wfs:member|gml:featureMember)\b[^>]*>/).slice(1);
  return parts;
}

/* ------------------------------------------------------------------ */
/* ALKIS vereinfacht                                                  */
/* ------------------------------------------------------------------ */

/** element names of an ALKIS parcel schema (AdV "ALKIS vereinfacht" by default) */
export interface AlkisFields {
  oid: string[];
  kennz: string;
  district: string;
  zae: string;
  nen: string;
  area: string;
  use?: string;
  location?: string;
  /** combined "Zähler/Nenner" element, used when zae is missing */
  nr?: string;
}

export const AVE_FIELDS: AlkisFields = { oid: ['oid', 'idflurst', 'flstkennz'], kennz: 'flstkennz', district: 'gemarkung', zae: 'flstnrzae', nen: 'flstnrnen', area: 'flaeche', use: 'tntxt', location: 'lagebeztxt' };
/** Berlin's own ALKIS schema (alkis_flurstuecke:flurstuecke) */
export const BERLIN_FIELDS: AlkisFields = { oid: ['uuid', 'fsko'], kennz: 'fsko', district: 'namgmk', zae: 'zae', nen: 'nen', area: 'afl' };
/** Thüringen: ALKIS vereinfacht 1.0 with the combined number */
export const TH_FIELDS: AlkisFields = { ...AVE_FIELDS, nr: 'flurstnr' };
/** Baden-Württemberg's NOrA schema (nora:v_al_flurstueck) */
export const BW_FIELDS: AlkisFields = { oid: ['gml_id', 'flurstueckskennzeichen'], kennz: 'flurstueckskennzeichen', district: 'gemarkung_name', zae: 'zaehler', nen: 'nenner', area: 'amtliche_flaeche' };

/** Parse an ALKIS Flurstueck response (GML 3.x; AdV "ALKIS vereinfacht" unless other field names are given) into GeoJSON features. */
export function parseAlkisVereinfacht(gml: string, provider: string, axis: AxisOrder = 'latlon', fields: AlkisFields = AVE_FIELDS): ParcelFeature[] {
  const out: ParcelFeature[] = [];
  for (const member of members(gml)) {
    const oid = fields.oid.map((n) => tag(member, n)).find(Boolean);
    if (!oid) continue;
    const polygons = gmlPolygons(member, axis);
    if (!polygons.length) continue;
    const district = tag(member, fields.district);
    const zae = tag(member, fields.zae);
    const nen = tag(member, fields.nen);
    const number = zae ? (nen ? `${zae}/${nen}` : zae) : fields.nr ? tag(member, fields.nr) : undefined;
    const area = Number(tag(member, fields.area));
    const location = fields.location ? tag(member, fields.location) : undefined;
    out.push({
      type: 'Feature',
      id: `${provider}:${oid}`,
      geometry: { type: 'MultiPolygon', coordinates: polygons },
      properties: {
        provider,
        parcelId: tag(member, fields.kennz) ?? oid,
        label: parcelLabel(district, number, oid),
        district,
        number,
        area: Number.isFinite(area) && area > 0 ? area : undefined,
        landUse: fields.use ? landUseText(tag(member, fields.use)) : undefined,
        location: location && location !== 'ohne Lage' ? location : undefined
      }
    });
  }
  return out;
}

/** Saxony (GeoSN): ALKIS vereinfacht in EPSG:4258, lat/lon. */
export const parseGeosnFlurstuecke = (gml: string) => parseAlkisVereinfacht(gml, 'de-sn', 'latlon');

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

/**
 * ALKIS vereinfacht NutzungFlurstueck (one section of actual use per parcel and use) → use names per Flurstückskennzeichen,
 * largest section first.
 */
export function parseNutzungFlurstueck(gml: string, axis: AxisOrder = 'latlon'): Map<string, string> {
  const per = new Map<string, { name: string; area: number }[]>();
  for (const member of members(gml)) {
    const kennz = tag(member, 'flstkennz');
    const name = tag(member, 'nutzart');
    if (!kennz || !name) continue;
    const area = gmlPolygons(member, axis).reduce((sum, poly) => sum + ringAreaM2(poly[0]) - poly.slice(1).reduce((h, r) => h + ringAreaM2(r), 0), 0);
    const list = per.get(kennz) ?? [];
    const same = list.find((e) => e.name === name);
    if (same) same.area += area;
    else list.push({ name, area });
    per.set(kennz, list);
  }
  const out = new Map<string, string>();
  for (const [k, list] of per) out.set(k, list.sort((a, b) => b.area - a.area).map((e) => e.name).join(', '));
  return out;
}

/** approximate area (m²) of a lon/lat ring */
function ringAreaM2(r: number[][]): number {
  if (r.length < 3) return 0;
  const k = Math.cos((r[0][1] * Math.PI) / 180) * 111_320;
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] * k) * (r[i][1] * 111_320) - (r[i][0] * k) * (r[j][1] * 111_320);
  return Math.abs(a / 2);
}

/* ------------------------------------------------------------------ */
/* Land-use areas (no parcel key): Berlin, BW, INSPIRE Existing Land Use */
/* ------------------------------------------------------------------ */

/** ALKIS object classes (AX_…) as named in the ALKIS vereinfacht "nutzart" */
const AX_NAMES: Record<string, string> = {
  Wohnbauflaeche: 'Wohnbaufläche', IndustrieUndGewerbeflaeche: 'Industrie- und Gewerbefläche', Halde: 'Halde', Bergbaubetrieb: 'Bergbaubetrieb',
  TagebauGrubeSteinbruch: 'Tagebau, Grube, Steinbruch', FlaecheGemischterNutzung: 'Fläche gemischter Nutzung',
  FlaecheBesondererFunktionalerPraegung: 'Fläche besonderer funktionaler Prägung', SportFreizeitUndErholungsflaeche: 'Sport-, Freizeit- und Erholungsfläche',
  Friedhof: 'Friedhof', Strassenverkehr: 'Straßenverkehr', Weg: 'Weg', Platz: 'Platz', Bahnverkehr: 'Bahnverkehr', Flugverkehr: 'Flugverkehr',
  Schiffsverkehr: 'Schiffsverkehr', Landwirtschaft: 'Landwirtschaft', Wald: 'Wald', Gehoelz: 'Gehölz', Heide: 'Heide', Moor: 'Moor', Sumpf: 'Sumpf',
  UnlandVegetationsloseFlaeche: 'Unland/Vegetationslose Fläche', Fliessgewaesser: 'Fließgewässer', Hafenbecken: 'Hafenbecken',
  StehendesGewaesser: 'Stehendes Gewässer', Meer: 'Meer'
};

/** "AX_Wohnbauflaeche" → "Wohnbaufläche" */
export function alkisClassName(ax: string | undefined): string | undefined {
  if (!ax) return undefined;
  const k = ax.replace(/^AX_/, '');
  return AX_NAMES[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** INSPIRE HILUCS code → German use name (longest prefix wins); 4_1_1 = road transport = Straßenverkehr */
const HILUCS_NAMES: [string, string][] = [
  ['4_1_1', 'Straßenverkehr'], ['4_1_2', 'Bahnverkehr'], ['4_1_3', 'Flugverkehr'], ['4_1_4', 'Schiffsverkehr'], ['4_1', 'Verkehr'],
  ['4_2', 'Logistik und Lagerung'], ['4_3', 'Versorgungsanlage'], ['4', 'Verkehr und Versorgung'],
  ['5', 'Wohnbaufläche'], ['3_4', 'Sport, Freizeit und Erholung'], ['3_3', 'Öffentliche Einrichtung'], ['3', 'Handel und Dienstleistung'],
  ['2', 'Industrie und Gewerbe'], ['1_1', 'Landwirtschaft'], ['1_2', 'Wald'], ['1_3', 'Bergbau'], ['1_4', 'Fischerei'], ['1', 'Land- und Forstwirtschaft'],
  ['6_1', 'Übergangsnutzung'], ['6_2', 'Ungenutzte Fläche'], ['6_3', 'Naturfläche'], ['6', 'Sonstige Nutzung']
];

export function hilucsName(href: string | undefined): string | undefined {
  const code = href?.match(/HILUCSValue\/(\d+(?:_\d+)*)/)?.[1];
  if (!code) return undefined;
  return HILUCS_NAMES.find(([c]) => code === c || code.startsWith(`${c}_`))?.[1];
}

/** Land-use areas from a GML response; `name` reads the use from one feature. */
export function parseUseAreas(gml: string, name: (member: string) => string | undefined, axis: AxisOrder = 'latlon'): UseArea[] {
  const out: UseArea[] = [];
  for (const member of members(gml)) {
    const n = name(member);
    if (!n) continue;
    const polygons = gmlPolygons(member, axis);
    if (polygons.length) out.push({ name: n, polygons });
  }
  return out;
}

const useOfBerlin = (m: string) => alkisClassName(tag(m, 'bezeich'));
const useOfBw = (m: string) => tag(m, 'objektname');
const useOfElu = (m: string) => hilucsName(m.match(/hilucsLandUse[^>]*xlink:href="([^"]+)"/)?.[1]);

function inRing(x: number, y: number, r: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolys = (x: number, y: number, polys: number[][][][]) => polys.some((p) => inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h)));
const polysBbox = (polys: number[][][][]) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const [x, y] of p[0]) (b[0] = Math.min(b[0], x)), (b[1] = Math.min(b[1], y)), (b[2] = Math.max(b[2], x)), (b[3] = Math.max(b[3], y));
  return b;
};

/**
 * Give each parcel the uses of the areas it overlaps, largest share first (sampled on a grid of up to 12 × 12 points inside
 * the parcel; shares under 5 % are dropped). Parcels that already have a use keep it.
 */
export function assignLandUse(features: ParcelFeature[], areas: UseArea[]): void {
  const indexed = areas.map((a) => ({ ...a, bbox: polysBbox(a.polygons) }));
  for (const f of features) {
    if (f.properties.landUse) continue;
    const polys = f.geometry.coordinates;
    const [x0, y0, x1, y1] = polysBbox(polys);
    const cand = indexed.filter((a) => a.bbox[0] <= x1 && a.bbox[2] >= x0 && a.bbox[1] <= y1 && a.bbox[3] >= y0);
    if (!cand.length) continue;
    const counts = new Map<string, number>();
    let total = 0;
    const N = 12;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const x = x0 + ((i + 0.5) / N) * (x1 - x0);
        const y = y0 + ((j + 0.5) / N) * (y1 - y0);
        if (!inPolys(x, y, polys)) continue;
        total++;
        const hit = cand.find((a) => inPolys(x, y, a.polygons));
        if (hit) counts.set(hit.name, (counts.get(hit.name) ?? 0) + 1);
      }
    if (!total) {
      // sliver parcel narrower than the grid: use the area at its first vertex
      const [x, y] = polys[0][0][0];
      const hit = cand.find((a) => inPolys(x, y, a.polygons));
      if (hit) f.properties.landUse = hit.name;
      continue;
    }
    const names = [...counts].filter(([, c]) => c / total >= 0.05).sort((a, b) => b[1] - a[1]).map(([n]) => n);
    if (names.length) f.properties.landUse = names.join(', ');
  }
}

const parcelLabel = (district: string | undefined, number: string | undefined, fallback: string) =>
  [district, number ? `Flurstück ${number}` : undefined].filter(Boolean).join(', ') || fallback;

/* ------------------------------------------------------------------ */
/* INSPIRE Cadastral Parcels                                          */
/* ------------------------------------------------------------------ */

/**
 * Flurstückskennzeichen (20 characters: Land 2, Gemarkung 4, Flur 3, Zähler 5, Nenner 4 + "__"/Folge 2, zero/underscore padded)
 * → Gemarkungsnummer and "Zähler/Nenner". Returns nothing for other formats.
 */
export function splitKennzeichen(k: string | undefined): { gemarkung?: string; flur?: string; number?: string } {
  const s = (k ?? '').replace(/^DE/i, '');
  const m = s.match(/^(\d{2})(\d{4})([\d_]{3})([\d_]{5})([\d_]{4})/);
  if (!m) return {};
  const strip = (v: string) => v.replace(/^[0_]+/, '').replace(/_+$/, '');
  const zae = strip(m[4]);
  const nen = strip(m[5]);
  return { gemarkung: m[2], flur: strip(m[3]) || undefined, number: zae ? (nen ? `${zae}/${nen}` : zae) : undefined };
}

/** Parse an INSPIRE cp:CadastralParcel response (GML 3.2) into GeoJSON features. */
export function parseInspireCp(gml: string, provider: string, axis: AxisOrder = 'latlon'): ParcelFeature[] {
  const out: ParcelFeature[] = [];
  for (const member of members(gml)) {
    if (!/CadastralParcel\b/.test(member.slice(0, 400))) continue;
    const ref = tag(member, 'nationalCadastralReference');
    const localId = tag(member, 'localId');
    const gmlId = member.match(/gml:id="([^"]+)"/)?.[1];
    const id = ref ?? localId ?? gmlId;
    if (!id) continue;
    // the reference point (cp:referencePoint) is a gml:Point and is not picked up by gmlPolygons
    const polygons = gmlPolygons(member, axis);
    if (!polygons.length) continue;
    const split = splitKennzeichen(ref);
    const label = tag(member, 'label');
    const number = split.number ?? label;
    const area = Number(tag(member, 'areaValue'));
    out.push({
      type: 'Feature',
      id: `${provider}:${localId ?? id}`,
      geometry: { type: 'MultiPolygon', coordinates: polygons },
      properties: {
        provider,
        parcelId: ref ?? id,
        label: number ? `Flurstück ${number}${split.gemarkung ? ` (Gemarkung ${split.gemarkung})` : ''}` : id,
        district: split.gemarkung,
        number,
        area: Number.isFinite(area) && area > 0 ? area : undefined
      }
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Providers                                                          */
/* ------------------------------------------------------------------ */

const fmt = (v: number) => String(round7(v));

/** WFS 2.0 GetFeature with the bbox in a geographic CRS (urn EPSG::4258 / ::4326 → lat/lon; CRS:84 → lon/lat). */
export function wfs2Url(
  base: string,
  typeNames: string,
  bbox: Bbox,
  opts: { crs?: 'urn:ogc:def:crs:EPSG::4258' | 'urn:ogc:def:crs:EPSG::4326'; bboxAxis?: AxisOrder; count?: number; extra?: string } = {}
): string {
  const crs = opts.crs ?? 'urn:ogc:def:crs:EPSG::4258';
  const [w, s, e, n] = bbox;
  const b = (opts.bboxAxis ?? 'latlon') === 'latlon' ? [s, w, n, e] : [w, s, e, n];
  const sep = base.includes('?') ? '&' : '?';
  return (
    `${base}${sep}SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=${typeNames}&COUNT=${opts.count ?? 5000}` +
    `&BBOX=${b.map(fmt).join(',')},${crs}&SRSNAME=${crs}${opts.extra ?? ''}`
  );
}

/** WFS 2.0 GetFeature with the bbox in ETRS89 / UTM (for services that ignore geographic bboxes), answer in EPSG:4258 lat/lon. */
export function wfs2UtmUrl(base: string, typeNames: string, bbox: Bbox, zone: 32 | 33, count = 5000, srsName = 'urn:ogc:def:crs:EPSG::4258'): string {
  const [w, s, e, n] = bbox;
  const pts = [toUtm(w, s, zone), toUtm(w, n, zone), toUtm(e, s, zone), toUtm(e, n, zone)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => v.toFixed(1));
  const sep = base.includes('?') ? '&' : '?';
  return (
    `${base}${sep}SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=${typeNames}&COUNT=${count}` +
    `&BBOX=${b.join(',')},urn:ogc:def:crs:EPSG::258${zone}&SRSNAME=${srsName}`
  );
}

/**
 * Open cadastre services of the states. Checked live on 2026-11-28 (GetCapabilities + GetFeature in a city of the state);
 * a sample response of each is kept in test/fixtures/parcels.
 */
export const PARCEL_PROVIDERS: ParcelProvider[] = [
  {
    id: 'de-sn',
    state: 'SN',
    name: 'ALKIS Sachsen (GeoSN)',
    attribution: '© GeoSN, dl-de/by-2-0',
    url: (bbox) => wfs2Url('https://geodienste.sachsen.de/aaa/public_alkis/vereinf/wfs', 'ave:Flurstueck', bbox),
    parse: parseGeosnFlurstuecke
  },
  {
    id: 'de-be',
    state: 'BE',
    name: 'ALKIS Berlin (Geoportal Berlin)',
    attribution: 'Geoportal Berlin / ALKIS Berlin, dl-de/zero-2-0',
    url: (bbox) => wfs2Url('https://gdi.berlin.de/services/wfs/alkis_flurstuecke', 'alkis_flurstuecke:flurstuecke', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-be', 'latlon', BERLIN_FIELDS),
    useAreas: {
      url: (bbox) => wfs2Url('https://gdi.berlin.de/services/wfs/alkis', 'alkis:tatsaechlichenutzungflaechen', bbox, { count: 20000 }),
      parse: (gml) => parseUseAreas(gml, useOfBerlin)
    }
  },
  {
    id: 'de-bb',
    state: 'BB',
    name: 'ALKIS Brandenburg (LGB)',
    attribution: '© GeoBasis-DE/LGB, dl-de/by-2-0',
    url: (bbox) => wfs2Url('https://isk.geobasis-bb.de/ows/alkis_vereinf_wfs', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-bb'),
    useUrl: (bbox) => wfs2Url('https://isk.geobasis-bb.de/ows/alkis_vereinf_wfs', 'ave:NutzungFlurstueck', bbox, { count: 20000 })
  },
  {
    id: 'de-st',
    state: 'ST',
    name: 'ALKIS Sachsen-Anhalt (LVermGeo)',
    attribution: '© GeoBasis-DE / LVermGeo ST, dl-de/by-2-0',
    url: (bbox) => wfs2Url('https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_ALKIS_WFS_OpenData/guest', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-st')
  },
  {
    // ALKIS vereinfacht only knows EPSG:25833/5650 (geographic SRSNAME is rejected, a geographic bbox returns nothing).
    // Licence: the service metadata says CC BY 4.0; the linked ALKIS dataset record asks for permission for use in apps
    // (product decision 2026-11-28: use it). INSPIRE fallback: geodaten-mv.de/dienste/inspire_cp_alkis_download.
    id: 'de-mv',
    state: 'MV',
    name: 'ALKIS Mecklenburg-Vorpommern (LAiV)',
    attribution: '© GeoBasis-DE/M-V 2026, CC BY 4.0',
    url: (bbox) => wfs2UtmUrl('https://www.geodaten-mv.de/dienste/alkis_wfs_einfach', 'ave:Flurstueck', bbox, 33, 5000, 'urn:ogc:def:crs:EPSG::25833'),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-mv', 'utm33')
  },
  {
    id: 'de-nw',
    state: 'NW',
    name: 'ALKIS Nordrhein-Westfalen (Geobasis NRW)',
    attribution: 'Geobasis NRW, dl-de/zero-2-0',
    url: (bbox) => wfs2Url('https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-nw')
  },
  {
    id: 'de-he',
    state: 'HE',
    name: 'ALKIS Hessen (HVBG)',
    attribution: '© HVBG, Daten verändert',
    url: (bbox) => wfs2Url('https://www.gds.hessen.de/wfs2/aaa-suite/cgi-bin/alkis/vereinf/wfs', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-he'),
    useUrl: (bbox) => wfs2Url('https://www.gds.hessen.de/wfs2/aaa-suite/cgi-bin/alkis/vereinf/wfs', 'ave:NutzungFlurstueck', bbox, { count: 20000 })
  },
  {
    id: 'de-rp',
    state: 'RP',
    name: 'ALKIS Rheinland-Pfalz (LVermGeo)',
    attribution: '©GeoBasis-DE / LVermGeoRP 2026, dl-de/by-2-0, www.lvermgeo.rlp.de [Daten bearbeitet]',
    url: (bbox) => wfs2Url('https://geo5.service24.rlp.de/wfs/alkis_rp.fcgi', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-rp')
  },
  {
    // no ALKIS vereinfacht service in Saarland, INSPIRE only
    id: 'de-sl',
    state: 'SL',
    name: 'INSPIRE Flurstücke Saarland (LVGL)',
    attribution: '© GeoBasis DE/LVGL-SL 2026, dl-de/by-2-0, www.lvgl.saarland.de',
    url: (bbox) => wfs2Url('https://geoportal.saarland.de/gdi-sl/inspirewfs_Flurstuecke_Grundstuecke_ALKIS', 'cp:CadastralParcel', bbox),
    parse: (gml) => parseInspireCp(gml, 'de-sl'),
    // INSPIRE Existing Land Use (HILUCS classes; roads = 4_1_1, no distinction of Straße/Weg/Platz)
    useAreas: {
      url: (bbox) => wfs2Url('https://geoportal.saarland.de/gdi-sl/inspirewfs_Existierende_Bodennutzung_ALKIS', 'elu:ExistingLandUseObject', bbox, { count: 15000, extra: '&NAMESPACES=xmlns(elu,http://inspire.ec.europa.eu/schemas/elu/4.0)' }),
      parse: (gml) => parseUseAreas(gml, useOfElu)
    }
  },
  {
    id: 'de-bw',
    state: 'BW',
    name: 'ALKIS Baden-Württemberg (LGL)',
    attribution: 'LGL-BW (2026) Datenlizenz Deutschland - Namensnennung - Version 2.0, www.lgl-bw.de',
    url: (bbox) => wfs2Url('https://owsproxy.lgl-bw.de/owsproxy/wfs/WFS_LGL-BW_ALKIS', 'nora:v_al_flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-bw', 'latlon', BW_FIELDS),
    useAreas: {
      url: (bbox) => wfs2Url('https://owsproxy.lgl-bw.de/owsproxy/wfs/WFS_LGL-BW_ALKIS', 'nora:v_al_tatsaechliche_nutzung', bbox, { count: 20000 }),
      parse: (gml) => parseUseAreas(gml, useOfBw)
    }
  },
  {
    // the service ignores geographic bboxes (returns nothing), so the bbox is sent in UTM 32
    id: 'de-th',
    state: 'TH',
    name: 'ALKIS Thüringen (GDI-Th)',
    attribution: '© GDI-Th, CC BY 4.0',
    url: (bbox) => wfs2UtmUrl('https://www.geoproxy.geoportal-th.de/geoproxy/services/adv_alkis_wfs', 'ave:Flurstueck', bbox, 32),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-th', 'latlon', TH_FIELDS)
  },
  {
    // ALKIS vereinfacht (opendata.lgln.niedersachsen.de/doorman/noauth/alkis_wfs_einfach) answered 503 on 2026-11-28
    id: 'de-ni',
    state: 'NI',
    name: 'INSPIRE Flurstücke Niedersachsen (LGLN)',
    attribution: 'LGLN (2026), CC BY 4.0',
    url: (bbox) => wfs2Url('https://www.inspire.niedersachsen.de/doorman/noauth/alkis-dls-cp', 'cp:CadastralParcel', bbox),
    parse: (gml) => parseInspireCp(gml, 'de-ni'),
    // INSPIRE Existing Land Use (HILUCS classes; roads = 4_1_1, no distinction of Straße/Weg/Platz)
    useAreas: {
      url: (bbox) => wfs2Url('https://www.inspire.niedersachsen.de/doorman/noauth/alkis-dls-elu', 'elu:ExistingLandUseObject', bbox, { count: 15000, extra: '&NAMESPACES=xmlns(elu,http://inspire.ec.europa.eu/schemas/elu/4.0)' }),
      parse: (gml) => parseUseAreas(gml, useOfElu)
    }
  },
  {
    id: 'de-hb',
    state: 'HB',
    name: 'ALKIS Bremen (GeoInformation Bremen)',
    attribution: 'Landesamt GeoInformation Bremen, CC BY 4.0',
    url: (bbox) => wfs2Url('https://geodienste.bremen.de/wfs_hduk2958loah3976niun', 'app:flurstuecke', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-hb')
  },
  {
    id: 'de-hh',
    state: 'HH',
    name: 'ALKIS Hamburg (LGV)',
    attribution: 'Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung (LGV)',
    url: (bbox) => wfs2Url('https://geodienste.hamburg.de/WFS_HH_ALKIS_vereinfacht', 'ave:Flurstueck', bbox),
    parse: (gml) => parseAlkisVereinfacht(gml, 'de-hh')
  },
  {
    // no open ALKIS vereinfacht service in Schleswig-Holstein (only with owner data, restricted)
    id: 'de-sh',
    state: 'SH',
    name: 'INSPIRE Flurstücke Schleswig-Holstein (LVermGeo SH)',
    attribution: '© GeoBasis-DE/LVermGeo SH/CC BY 4.0',
    url: (bbox) => wfs2Url('https://service.gdi-sh.de/SH_INSPIREDOWNLOAD_AI_CP_ALKIS', 'cp:CadastralParcel', bbox),
    parse: (gml) => parseInspireCp(gml, 'de-sh'),
    // INSPIRE Existing Land Use (HILUCS classes; roads = 4_1_1, no distinction of Straße/Weg/Platz)
    useAreas: {
      url: (bbox) => wfs2Url('https://service.gdi-sh.de/SH_INSPIREDOWNLOAD_AIII_ELU', 'elu:ExistingLandUseObject', bbox, { count: 15000, extra: '&NAMESPACES=xmlns(elu,http://inspire.ec.europa.eu/schemas/elu/4.0)' }),
      parse: (gml) => parseUseAreas(gml, useOfElu)
    }
  },
  {
    // no open vector service (INSPIRE CP and ALKIS vereinfacht need a paid login, 2026-11-28): outlines derived from the
    // open Parzellarkarte image, without number and official area (parcelsRaster.ts)
    id: 'de-by',
    state: 'BY',
    name: 'Bayern, abgeleitet aus der ALKIS-Parzellarkarte (LDBV)',
    attribution: BY_ATTRIBUTION,
    search: (bbox) => bavarianParcels(bbox)
  }
];

/** States whose area may lie inside the bbox (its centre plus half the diagonal and the boundary uncertainty). */
export function statesForBbox(bbox: Bbox): StateCode[] {
  const cx = (bbox[0] + bbox[2]) / 2;
  const cy = (bbox[1] + bbox[3]) / 2;
  const halfDiagM = Math.hypot(((bbox[2] - bbox[0]) / 2) * 111_320 * Math.cos((cy * Math.PI) / 180), ((bbox[3] - bbox[1]) / 2) * 111_320);
  const { state, near } = statesNear([cx, cy], halfDiagM + 1000);
  return state ? [state, ...near.filter((s) => s !== state)] : near;
}

/** Providers for the bbox, the one of the state at its centre first. */
export function providersFor(bbox: Bbox, requested?: string): ParcelProvider[] {
  if (requested) return PARCEL_PROVIDERS.filter((p) => p.id === requested);
  return statesForBbox(bbox).flatMap((s) => PARCEL_PROVIDERS.filter((p) => p.state === s));
}

export function providerFor(bbox: Bbox, requested?: string): ParcelProvider | null {
  return providersFor(bbox, requested)[0] ?? null;
}

/** Largest bbox side accepted (degrees) – keeps requests far below the services' object limits. */
export const MAX_BBOX_DEG = 0.05;

const cache = new Map<string, { at: number; features: ParcelFeature[] }>();
const CACHE_MS = 60 * 60 * 1000;

const defaultFetchText = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'plotra/0.1' } });
  if (!res.ok) throw new Error(`parcel service responded ${res.status}`);
  return res.text();
};

const isException = (body: string) => /ExceptionReport|ServiceException/.test(body.slice(0, 2000));

async function fetchProvider(provider: ParcelProvider, bbox: Bbox, fetchText: (url: string) => Promise<string>): Promise<ParcelFeature[]> {
  const key = `${provider.id}:${bbox.map((v) => v.toFixed(5)).join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.features;
  // the use request is optional: without it the parcels come without land use
  if (provider.search) {
    const features = await provider.search(bbox);
    cache.set(key, { at: Date.now(), features });
    return features;
  }
  const optional = (url: string | undefined) => (url ? fetchText(url).catch(() => null) : null);
  const [body, useBody, areaBody] = await Promise.all([fetchText(provider.url!(bbox)), optional(provider.useUrl?.(bbox)), optional(provider.useAreas?.url(bbox))]);
  if (isException(body)) throw new Error(`${provider.name}: service exception`);
  const features = provider.parse!(body);
  if (useBody && !isException(useBody)) {
    const uses = parseNutzungFlurstueck(useBody);
    for (const f of features) f.properties.landUse ??= uses.get(f.properties.parcelId);
  }
  if (areaBody && provider.useAreas && !isException(areaBody)) assignLandUse(features, provider.useAreas.parse(areaBody));
  cache.set(key, { at: Date.now(), features });
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return features;
}

/**
 * Parcels in the bbox from every state service within reach. A failing neighbour service is tolerated as long as one
 * answered; only when all fail the error is raised.
 */
export async function searchParcels(
  bbox: Bbox,
  opts: { provider?: string; fetchText?: (url: string) => Promise<string> } = {}
): Promise<ParcelCollection> {
  const providers = providersFor(bbox, opts.provider);
  if (!providers.length) return { type: 'FeatureCollection', features: [], provider: null };
  const fetchText = opts.fetchText ?? defaultFetchText;
  const results = await Promise.allSettled(providers.map((p) => fetchProvider(p, bbox, fetchText)));
  const ok = providers.filter((_, i) => results[i].status === 'fulfilled');
  if (!ok.length) throw (results[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const features: ParcelFeature[] = [];
  results.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    for (const f of r.value) if (!seen.has(f.id)) (seen.add(f.id), features.push(f));
  });
  return {
    type: 'FeatureCollection',
    features,
    provider: ok[0].id,
    providers: ok.map((p) => p.id),
    attribution: [...new Set(ok.map((p) => p.attribution))].join(' · ')
  };
}
