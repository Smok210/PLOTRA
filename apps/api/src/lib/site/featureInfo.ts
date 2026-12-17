// WMS-GetFeatureInfo für beliebige Katalogdienste (Dok. 56 §1b/§4): die Dienste antworten unterschiedlich – MapServer mit
// text/plain („Layer 'x'“ / „FELD = 'Wert'“), GeoServer mit (geo+)json, ArcGIS-WMS mit text/xml (<FIELDS a="…"/>). Hier wird
// das passende Format probiert und die Antwort in eine Liste von Merkmalen (Eigenschaften je Fläche) gebracht.
import { lonLatToWebMercator } from '../environment/wmsQuery.js';
import type { LonLat, SiteDeps } from './types.js';

export interface InfoFeature {
  layer: string;
  properties: Record<string, string>;
}

export type InfoFormat = 'text/plain' | 'application/json' | 'application/geo+json' | 'text/xml';

export interface FeatureInfoQuery {
  /** Dienst-URL ohne Anfrageparameter */
  base: string;
  layers: string[];
  at: LonLat;
  version?: '1.3.0' | '1.1.1';
  format: InfoFormat;
  /** halbe Kantenlänge des Abfrageausschnitts (m) */
  halfM?: number;
  featureCount?: number;
  /** FORMAT des eingebetteten GetMap-Teils; manche Dienste (LGLN Niedersachsen/Bremen) verlangen ihn */
  mapFormat?: string;
}

export function featureInfoUrl(q: FeatureInfoQuery): string {
  const m = lonLatToWebMercator(q.at);
  const h = q.halfM ?? 5;
  const v = q.version ?? '1.3.0';
  const layers = q.layers.join(',');
  const p = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: v,
    REQUEST: 'GetFeatureInfo',
    LAYERS: layers,
    QUERY_LAYERS: layers,
    STYLES: '',
    [v === '1.3.0' ? 'CRS' : 'SRS']: 'EPSG:3857',
    BBOX: [m.x - h, m.y - h, m.x + h, m.y + h].join(','),
    WIDTH: '11',
    HEIGHT: '11',
    [v === '1.3.0' ? 'I' : 'X']: '5',
    [v === '1.3.0' ? 'J' : 'Y']: '5',
    INFO_FORMAT: q.format,
    FEATURE_COUNT: String(q.featureCount ?? 5),
    ...(q.mapFormat ? { FORMAT: q.mapFormat } : {}),
  });
  return `${q.base}${q.base.includes('?') ? '&' : '?'}${p.toString()}`;
}

/** MapServer text/plain */
export function parsePlain(text: string): InfoFeature[] | null {
  if (!/GetFeatureInfo results/i.test(text)) return null;
  const out: InfoFeature[] = [];
  let layer = '';
  let cur: InfoFeature | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const lm = /^\s*Layer '([^']*)'/.exec(raw);
    if (lm) {
      layer = lm[1]!;
      cur = null;
      continue;
    }
    if (/^\s*Feature\b/.test(raw)) {
      cur = { layer, properties: {} };
      out.push(cur);
      continue;
    }
    const kv = /^\s*([^=]+?)\s*=\s*'(.*)'\s*$/.exec(raw);
    if (kv && cur) cur.properties[kv[1]!] = kv[2]!;
  }
  return out;
}

/** GeoServer / QGIS-Server JSON */
export function parseJson(text: string): InfoFeature[] | null {
  const t = text.trim();
  if (!t.startsWith('{')) return null;
  try {
    const j = JSON.parse(t) as { features?: { id?: string; properties?: Record<string, unknown> }[] };
    // deegree (XPlanungsplattform) lässt bei null Treffern `features` weg
    if (!Array.isArray(j.features)) return (j as { type?: string }).type === 'FeatureCollection' ? [] : null;
    return j.features.map((f) => ({
      layer: String(f.id ?? '').replace(/\.\d+$/, ''),
      properties: Object.fromEntries(Object.entries(f.properties ?? {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => [k, String(v)])),
    }));
  } catch {
    return null;
  }
}

const decodeXml = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** ArcGIS-WMS text/xml (<FIELDS a="…" b="…"/>) */
export function parseEsriXml(text: string): InfoFeature[] | null {
  if (!/FeatureInfoResponse/.test(text)) return null;
  const out: InfoFeature[] = [];
  for (const m of text.matchAll(/<FIELDS\s+([^>]*?)\/?>/g)) {
    const props: Record<string, string> = {};
    // Attributnamen mit Umlauten („Veröffentlichung“, „Begründung“ – NRW, Leipzig)
    for (const a of m[1]!.matchAll(/([\p{L}\p{N}_:.-]+)="([^"]*)"/gu)) props[a[1]!] = decodeXml(a[2]!).trim();
    out.push({ layer: '', properties: props });
  }
  return out;
}

/**
 * GeoBAK-Sachdatenabfrage (Geoportal Sachsen, text/xml). „keine Sachinformationen“ ist eine gültige leere Antwort; sonst werden
 * die Blattelemente (<ns:Feld>Wert</ns:Feld>) je Objekt-Block gesammelt. Das Format ist nicht öffentlich beschrieben – deshalb
 * bewusst allgemein gelesen.
 */
export function parseGeobak(text: string): InfoFeature[] | null {
  if (!/Sachdatenabfrage/.test(text)) return null;
  if (/keine Sachinformationen/i.test(text)) return [];
  const props: Record<string, string> = {};
  for (const m of text.matchAll(/<(?:[\w-]+:)?([\w.-]+)>([^<>]{1,200})<\/(?:[\w-]+:)?\1>/g)) {
    const key = m[1]!;
    if (/^(Meldung|Hinweis|Version)$/i.test(key)) continue;
    props[key] = decodeXml(m[2]!).trim();
  }
  return Object.keys(props).length ? [{ layer: '', properties: props }] : [];
}

/**
 * GML-FeatureCollection (deegree, z. B. Thüringen): je featureMember die Blattelemente (<ns:Feld>Wert</ns:Feld>); Geometrie
 * (gml:*) bleibt weg. Eine leere FeatureCollection ist eine gültige leere Antwort.
 */
export function parseGml(text: string): InfoFeature[] | null {
  if (!/<(?:[\w.-]+:)?FeatureCollection[\s>]/.test(text)) return null;
  const out: InfoFeature[] = [];
  for (const fm of text.matchAll(/<(?:[\w.-]+:)?featureMembers?>([\s\S]*?)<\/(?:[\w.-]+:)?featureMembers?>/g)) {
    const props: Record<string, string> = {};
    for (const m of fm[1]!.matchAll(/<(?!gml:)(?:[\w.-]+:)?([\w-]+)(?:\s[^>]*)?>([^<>]{1,400})<\/(?:[\w.-]+:)?\1>/g)) {
      const v = decodeXml(m[2]!).trim();
      if (v) props[m[1]!] = v;
    }
    if (Object.keys(props).length) out.push({ layer: '', properties: props });
  }
  return out;
}

/** text/plain-Hinweis „keine Sachinformationen“ (Geoportal Sachsen) ist eine leere, gültige Antwort */
const plainEmpty = (text: string): InfoFeature[] | null => (/keine Sachinformationen/i.test(text) ? [] : null);

export function parseFeatureInfo(text: string): InfoFeature[] | null {
  return parsePlain(text) ?? parseJson(text) ?? parseEsriXml(text) ?? parseGeobak(text) ?? parseGml(text) ?? plainEmpty(text);
}

/** Abfrage; null = keine lesbare Antwort (Fehler, ServiceException) */
export async function getFeatureInfo(deps: SiteDeps, q: FeatureInfoQuery): Promise<InfoFeature[] | null> {
  try {
    const r = await deps.fetch(featureInfoUrl(q), { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36' }, signal: AbortSignal.timeout(deps.timeoutMs) });
    if (!r.ok) return null;
    return parseFeatureInfo(await r.text());
  } catch {
    return null;
  }
}

/** Formate der Reihe nach probieren, das erste lesbare gilt */
export async function getFeatureInfoAny(deps: SiteDeps, q: Omit<FeatureInfoQuery, 'format'>, formats: InfoFormat[] = ['application/json', 'text/plain', 'text/xml']): Promise<InfoFeature[] | null> {
  for (const format of formats) {
    const res = await getFeatureInfo(deps, { ...q, format });
    if (res) return res;
  }
  return null;
}

/** Dienst-URL und Layer aus einer GetMap-Vorlage des Katalogs */
export function wmsPartsOf(serviceUrl: string): { base: string; layers: string[]; version: '1.3.0' | '1.1.1' } | null {
  const i = serviceUrl.indexOf('?');
  if (i < 0) return null;
  const base = serviceUrl.slice(0, i);
  const params = new URLSearchParams(serviceUrl.slice(i + 1));
  if ((params.get('service') ?? '').toUpperCase() !== 'WMS') return null;
  const layers = (params.get('layers') ?? '').split(',').filter(Boolean);
  if (!layers.length) return null;
  return { base, layers, version: params.get('version') === '1.1.1' ? '1.1.1' : '1.3.0' };
}
