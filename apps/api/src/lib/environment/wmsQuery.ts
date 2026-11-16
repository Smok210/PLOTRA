// WMS-GetFeatureInfo für die Umweltdienste (Dok. 49): eine Punktabfrage je Stützpunkt und Ebenengruppe mit Zeitgrenze und
// Wiederholung, Antwort im Format application/geo+json (ArcGIS-WMS des UBA, auch für die Gefahrenkarten nutzbar). Dazu die
// Umrechnung Projekt-Koordinaten → WGS84 → Web-Mercator und eine Warteschlange mit begrenzter Parallelität. Gesendet werden nur
// Koordinaten (Ausschnitt um den Punkt), keine weiteren Daten.

import type { LonLat, Point2 } from '../geo.js';
import type { EnvDeps } from './types.js';

/** gleiche sphärische Näherung wie geo.ts toLocal (R = 6 378 137 m) – Umkehrung für Stützpunkte vor der Fassade */
const R = 6378137;
const M_PER_DEG = (R * Math.PI) / 180;

/** Projekt-Koordinaten (Meter um den Bezugspunkt) → WGS84 */
export function localToLonLat(p: Point2, ref: LonLat): LonLat {
  const lon = ref[0] + p.x / (M_PER_DEG * Math.cos((ref[1] * Math.PI) / 180));
  const lat = ref[1] + p.y / M_PER_DEG;
  return [lon, lat];
}

/** WGS84 → Web-Mercator (EPSG:3857), Meter */
export function lonLatToWebMercator([lon, lat]: LonLat): Point2 {
  const x = (lon * Math.PI * R) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return { x, y };
}

export interface WmsPointQuery {
  /** Dienst-URL ohne Parameter (…/WMSServer) */
  url: string;
  /** Ebenen (Name oder Nummer), werden als LAYERS und QUERY_LAYERS gesendet */
  layers: readonly string[];
  /** Punkt in WGS84 */
  at: LonLat;
  /** Merkmale je Ebene (an Klassengrenzen liefert der Dienst mehrere Flächen), Standard 5 */
  featureCount?: number;
  /** halbe Kantenlänge des Abfrageausschnitts (m), Standard 1 m */
  halfSizeM?: number;
}

export interface WmsFeature {
  /** Ebene laut Antwort (ArcGIS: layerName), sonst leer */
  layer: string;
  properties: Record<string, unknown>;
}

export interface WmsQueryOptions {
  /** Zeitgrenze je Versuch (ms); Standard deps.timeoutMs */
  timeoutMs?: number;
  /** Wiederholungen nach Zeitüberschreitung, Netzfehler, HTTP 5xx/429 oder unlesbarer Antwort; Standard 2 */
  retries?: number;
  /** Abbruch von außen (Gesamtzeitgrenze des Anbieters) */
  signal?: AbortSignal;
}

/** Fehler einer Punktabfrage mit deutschem Grund für den Bericht */
export class WmsQueryError extends Error {
  constructor(
    message: string,
    readonly reason: 'timeout' | 'http' | 'parse' | 'network' | 'aborted',
  ) {
    super(message);
    this.name = 'WmsQueryError';
  }
}

/** GetFeatureInfo-URL (WMS 1.3.0, EPSG:3857, Achsfolge x/y): 3 × 3 Pixel um den Punkt, abgefragt das mittlere. */
export function getFeatureInfoUrl(q: WmsPointQuery): string {
  const c = lonLatToWebMercator(q.at);
  const h = q.halfSizeM ?? 1;
  const bbox = [c.x - h, c.y - h, c.x + h, c.y + h].map((v) => v.toFixed(2)).join(',');
  const layers = q.layers.join(',');
  const p = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layers,
    QUERY_LAYERS: layers,
    STYLES: '',
    CRS: 'EPSG:3857',
    BBOX: bbox,
    WIDTH: '3',
    HEIGHT: '3',
    I: '1',
    J: '1',
    INFO_FORMAT: 'application/geo+json',
    FEATURE_COUNT: String(q.featureCount ?? 5),
  });
  return `${q.url}?${p.toString()}`;
}

/**
 * Antwort (application/geo+json) lesen. Ein FeatureCollection ohne Merkmale ist eine gültige Antwort („nichts kartiert“);
 * alles andere (Fehlerseite, ServiceException-XML) wirft WmsQueryError('parse').
 */
export function parseGeoJsonFeatureInfo(text: string): WmsFeature[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new WmsQueryError(`Antwort ist kein GeoJSON: ${text.slice(0, 120).replace(/\s+/g, ' ')}`, 'parse');
  }
  const fc = doc as { type?: unknown; features?: unknown };
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new WmsQueryError('Antwort ist keine FeatureCollection', 'parse');
  const out: WmsFeature[] = [];
  for (const f of fc.features as unknown[]) {
    if (!f || typeof f !== 'object') continue;
    const o = f as { properties?: unknown; layerName?: unknown; id?: unknown };
    const props = o.properties && typeof o.properties === 'object' ? (o.properties as Record<string, unknown>) : {};
    out.push({ layer: typeof o.layerName === 'string' ? o.layerName : '', properties: props });
  }
  return out;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.());

/** Eine Punktabfrage mit Zeitgrenze je Versuch und Wiederholung (kurze, wachsende Pause). */
export async function wmsGetFeatureInfo(deps: EnvDeps, q: WmsPointQuery, o: WmsQueryOptions = {}): Promise<WmsFeature[]> {
  const url = getFeatureInfoUrl(q);
  const retries = Math.max(0, o.retries ?? 2);
  const timeoutMs = o.timeoutMs ?? deps.timeoutMs;
  let last: WmsQueryError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (o.signal?.aborted) throw new WmsQueryError('abgebrochen (Gesamtzeitgrenze)', 'aborted');
    if (attempt > 0) await sleep(250 * attempt);
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await deps.fetch(url, { signal: ac.signal });
      const text = await res.text();
      if (!res.ok) {
        last = new WmsQueryError(`HTTP ${res.status}`, 'http');
        // 4xx (außer 429) ist dauerhaft: keine Wiederholung
        if (res.status < 500 && res.status !== 429) throw last;
        continue;
      }
      return parseGeoJsonFeatureInfo(text);
    } catch (e) {
      if (e instanceof WmsQueryError) {
        if (e.reason === 'http' && last === e) throw e;
        last = e;
        continue;
      }
      if (o.signal?.aborted) throw new WmsQueryError('abgebrochen (Gesamtzeitgrenze)', 'aborted');
      last = ac.signal.aborted ? new WmsQueryError(`keine Antwort in ${Math.round(timeoutMs / 1000)} s`, 'timeout') : new WmsQueryError(`Netzfehler: ${String((e as Error)?.message ?? e).slice(0, 120)}`, 'network');
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
    }
  }
  throw last ?? new WmsQueryError('unbekannter Fehler', 'network');
}

/** Aufgaben mit höchstens `limit` gleichzeitig ausführen; Ergebnisse in Eingabereihenfolge (wie Promise.allSettled). */
export async function settleLimited<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<PromiseSettledResult<T>[]> {
  const out: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= tasks.length) return;
      try {
        out[i] = { status: 'fulfilled', value: await tasks[i]!() };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  return out;
}
