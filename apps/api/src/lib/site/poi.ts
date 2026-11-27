// Erreichbarkeit (Dok. 56 §4.1/§4.2 Stufe 1): Ziele des täglichen Bedarfs aus OpenStreetMap (Overpass), Luftlinie vom Grundstück,
// Anzahl im Umkreis von 500 m und 1 km, Grünanteil im Umkreis von 300 m. Eine gebündelte Abfrage je Grundstück (Radius 1,5 km).
// Gesendet werden nur die Koordinaten des Grundstücks.
//
// Schulart: OSM unterscheidet sie nicht einheitlich. Erkannt wird sie aus `isced:level` und, wo das fehlt, aus dem Namen
// (Grundschule, Oberschule, Gymnasium …); Berufs- und Förderschulen ohne diese Angaben zählen nicht mit.
import { closestOnLine, haversine, localFrame, pointInRing, polygonArea, type XY } from './geo.js';
import { osmElementsAround } from './osmDb.js';
import type { Accessibility, LonLat, Poi, PoiCategory, PoiGroup, PoiTopic, SiteDeps, SiteSource } from './types.js';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

export const RADIUS_M = 1500;
const GREEN_RADIUS_M = 300;

export const OSM_SOURCE: SiteSource = {
  id: 'osm',
  name: 'OpenStreetMap',
  attribution: '© OpenStreetMap-Mitwirkende',
  license: 'ODbL 1.0',
  url: 'https://www.openstreetmap.org/copyright',
};

export const CATEGORY_GROUP: Record<PoiCategory, PoiGroup> = {
  kita: 'education',
  primary_school: 'education',
  secondary_school: 'education',
  supermarket: 'supply',
  bakery: 'supply',
  drugstore: 'supply',
  pharmacy: 'supply',
  gp: 'supply',
  doctor: 'supply',
  hospital: 'supply',
  rail: 'mobility',
  tram: 'mobility',
  bus: 'mobility',
  carsharing: 'mobility',
  playground: 'leisure',
  sport: 'leisure',
  culture: 'leisure',
  gastro: 'leisure',
  park: 'green',
  forest: 'green',
  water: 'green',
};
export const CATEGORIES = Object.keys(CATEGORY_GROUP) as PoiCategory[];

/** unbenannte Ziele dieser Kategorien im Abstand unter CLUSTER_M (m) zählen als eine Anlage */
const CLUSTER = new Set<PoiCategory>(['sport', 'playground', 'carsharing']);
const CLUSTER_M = 80;

/** Mindestgröße für Park, Wald und Gewässer als Naherholungsziel (ha) */
export const MIN_GREEN_HA: Partial<Record<PoiCategory, number>> = { park: 0.5, forest: 1, water: 1 };

export function overpassQuery([lon, lat]: LonLat): string {
  const a = `(around:${RADIUS_M},${lat},${lon})`;
  const g = `(around:${GREEN_RADIUS_M},${lat},${lon})`;
  return `[out:json][timeout:40];
(
 nwr${a}[amenity~"^(kindergarten|childcare|school|pharmacy|doctors|clinic|hospital|theatre|cinema|library|community_centre|arts_centre|car_sharing|restaurant|cafe|fast_food|bar|pub)$"];
 nwr${a}[shop~"^(supermarket|bakery|chemist)$"];
 nwr${a}[leisure~"^(playground|sports_centre|swimming_pool|sports_hall|stadium|pitch)$"];
 nwr${a}[healthcare=doctor];
 node${a}[highway=bus_stop];
 node${a}[railway~"^(tram_stop|station|halt)$"];
)->.poi;
.poi out tags center qt;
(
 wr${a}[leisure=park];
 wr${a}[landuse~"^(forest|recreation_ground)$"];
 wr${a}[natural~"^(wood|water)$"];
 way${a}[waterway=river];
 wr${g}[landuse~"^(grass|meadow|allotments|cemetery|village_green)$"];
 wr${g}[leisure~"^(garden|pitch|playground)$"];
 wr${g}[natural~"^(scrub|heath|grassland)$"];
)->.green;
.green out tags geom qt;`;
}

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; role: string; geometry?: { lat: number; lon: number }[] }[];
}

/** Zeitgrenze je Overpass-Versuch (ms): die öffentlichen Instanzen brauchen für 1,5 km oft 20–40 s (gemessen 18.11.2026) */
const OVERPASS_TIMEOUT_MS = 60_000;
/** Pausen vor dem zweiten und dritten Versuch (ms): öffentliche Instanzen melden oft kurz „at capacity“ (18.11.2026) */
const OVERPASS_RETRY_MS = [10_000, 30_000];

/** Overpass mit bis zu zwei weiteren Versuchen, wenn kein Spiegel geantwortet hat */
export async function fetchOverpass(deps: SiteDeps, query: string): Promise<OsmElement[]> {
  let last: unknown;
  for (let i = 0; i <= OVERPASS_RETRY_MS.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, deps.timeoutMs < 1000 ? 0 : OVERPASS_RETRY_MS[i - 1]));
    try {
      return await fetchOverpassOnce(deps, query);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** alle Spiegel parallel, die erste gültige Antwort gilt (öffentliche Instanzen sind oft überlastet) */
export async function fetchOverpassOnce(deps: SiteDeps, query: string): Promise<OsmElement[]> {
  const ctrl = new AbortController();
  const ask = async (ep: string) => {
    const r = await deps.fetch(ep, {
      method: 'POST',
      body: new URLSearchParams({ data: query }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'PLOTRA-Standortanalyse/1.0' },
      signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(Math.max(deps.timeoutMs, deps.timeoutMs < 1000 ? 0 : OVERPASS_TIMEOUT_MS))]),
    });
    const text = await r.text();
    if (!r.ok || !text.trim().startsWith('{')) throw new Error(`overpass ${r.status}`);
    const json = JSON.parse(text) as { elements?: OsmElement[]; remark?: string };
    // Zeitüberschreitung auf dem Server: Antwort mit remark und unvollständigen Daten
    if (json.remark && /timed out|out of memory/i.test(json.remark)) throw new Error(`overpass ${json.remark}`);
    return json.elements ?? [];
  };
  try {
    return await Promise.any(OVERPASS_ENDPOINTS.map(ask));
  } finally {
    ctrl.abort();
  }
}

const SECONDARY = /gymnasium|oberschule|gesamtschule|realschule|mittelschule|sekundarschule|stadtteilschule|gemeinschaftsschule|hauptschule|werkrealschule|regelschule|lyzeum/i;
const PRIMARY = /grundschule|volksschule|primary/i;

/** Kategorie eines Punktziels; null = nicht gezählt */
export function classifyPoi(t: Record<string, string>): PoiCategory | null {
  const am = t.amenity;
  if (am === 'kindergarten' || am === 'childcare') return 'kita';
  if (am === 'school') {
    const isced = t['isced:level'] ?? '';
    const name = `${t.name ?? ''} ${t['school:de'] ?? ''} ${t.school ?? ''}`;
    if (/(^|[;,\s])1([;,\s-]|$)/.test(isced) || PRIMARY.test(name)) return 'primary_school';
    // berufliche Schulen (BSZ, Berufliches Gymnasium, Fachoberschule) zählen nicht als weiterführende Schule im Wohnumfeld
    if (/beruf|bsz|fachober|berufskolleg/i.test(name)) return null;
    if (/(^|[;,\s])[23]([;,\s-]|$)/.test(isced) || SECONDARY.test(name)) return 'secondary_school';
    return null;
  }
  if (am === 'pharmacy') return 'pharmacy';
  if (am === 'doctors' || am === 'clinic' || t.healthcare === 'doctor') {
    // Psychotherapie, Heilpraktiker u. Ä. sind keine Arztpraxis der Grundversorgung (OSM taggt sie oft als amenity=doctors)
    const spec = `${t['healthcare:speciality'] ?? ''} ${t.name ?? ''}`;
    if (/psychotherap|heilprakti|psycholog|logopäd|physiother|ergother|osteopath|dent|zahn|kieferorthop|oralchir/i.test(spec) || t.healthcare === 'psychotherapist') return null;
    // Hausarzt: Allgemeinmedizin / hausärztliche Innere Medizin
    if (/general|allgemein|hausarzt|hausärzt|family/i.test(spec)) return 'gp';
    return 'doctor';
  }
  if (am === 'hospital') return 'hospital';
  if (am === 'theatre' || am === 'cinema' || am === 'library' || am === 'community_centre' || am === 'arts_centre') return 'culture';
  if (am === 'car_sharing') return 'carsharing';
  // Stufe 5 (Eignungsprofil): Gastronomie; Kantinen, Nachtclubs, Biergärten und Eisdielen zählen nicht
  if (am === 'restaurant' || am === 'cafe' || am === 'fast_food' || am === 'bar' || am === 'pub') return t.access === 'private' ? null : 'gastro';
  if (t.shop === 'supermarket') return 'supermarket';
  if (t.shop === 'bakery') return 'bakery';
  if (t.shop === 'chemist') return 'drugstore';
  if (t.leisure === 'playground') return 'playground';
  // Sportanlagen und frei zugängliche Sportplätze; kommerzielle Fitness- und Yogastudios zählen nicht (OSM fitness_centre)
  if (t.leisure && /^(sports_centre|swimming_pool|sports_hall|stadium)$/.test(t.leisure) && t.access !== 'private') return 'sport';
  if (t.leisure === 'pitch' && t.sport && !/^(private|no|customers)$/.test(t.access ?? '')) return 'sport';
  if (t.highway === 'bus_stop') return 'bus';
  if (t.railway === 'tram_stop') return 'tram';
  if (t.railway === 'station' || t.railway === 'halt') return t.station === 'subway' || t.subway === 'yes' ? 'rail' : t.tram === 'yes' && t.train !== 'yes' ? 'tram' : 'rail';
  return null;
}

/** Kategorie einer Fläche als Naherholungsziel; null = nur für den Grünanteil */
export function classifyArea(t: Record<string, string>): PoiCategory | null {
  if (t.leisure === 'park' || t.landuse === 'recreation_ground') return 'park';
  if (t.landuse === 'forest' || t.natural === 'wood') return 'forest';
  if (t.natural === 'water' || t.waterway === 'river') return 'water';
  return null;
}

/** zählt für den Grünanteil (versiegelungsfreie, bewachsene Fläche) */
export function isGreen(t: Record<string, string>): boolean {
  return t.natural !== 'water' && t.waterway !== 'river';
}

const detailOf = (cat: PoiCategory, t: Record<string, string>): string | undefined => {
  if (cat === 'bus' || cat === 'tram' || cat === 'rail') return t.route_ref || t.lines || undefined;
  if (cat === 'doctor') return t['healthcare:speciality'] || undefined;
  if (cat === 'kita' || cat === 'primary_school' || cat === 'secondary_school') return t.operator || undefined;
  return undefined;
};

/** Ringe einer Fläche (Weg: ein Ring; Relation: geschlossene äußere Mitglieder) in der lokalen Ebene */
function ringsOf(el: OsmElement, to: (p: LonLat) => XY): XY[][] {
  const close = (g: { lat: number; lon: number }[]) => g.length >= 4 && g[0]!.lat === g[g.length - 1]!.lat && g[0]!.lon === g[g.length - 1]!.lon;
  if (el.type === 'way' && el.geometry && close(el.geometry)) return [el.geometry.map((p) => to([p.lon, p.lat]))];
  if (el.type === 'relation') return (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry && close(m.geometry)).map((m) => m.geometry!.map((p) => to([p.lon, p.lat])));
  return [];
}

/**
 * Bezug der Luftlinien: das Grundstück als Fläche (Ring ohne Wiederholung des ersten Punkts) und sein Bezugspunkt – dieselben
 * wie im Standort-Plan (siteMap.ts resolvePlot), damit Steckbrief und Plan dieselben Abstände nennen.
 */
export interface AccessPlot {
  ring: LonLat[];
  origin: LonLat;
}

/** Abstand eines Punkts zur Grundstücksfläche (0 innen) – wie structure.ts distToPlot im Standort-Plan */
function distToRing(p: XY, ring: XY[]): number {
  if (pointInRing(p, ring)) return 0;
  return closestOnLine(p, [...ring, ring[0]!]).distance;
}

/**
 * Treffer auf Kategorien verteilen, Luftlinie und Zählung je Kategorie. Mit `plot`: Luftlinie bis zum Rand des Grundstücks
 * (0 = Ziel bzw. Fläche reicht ins Grundstück), Pins von Flächen am Randpunkt, der dem Bezugspunkt des Grundstücks am
 * nächsten liegt – genau wie die Ziele im Standort-Plan (siteMap.ts mapPoisFrom). Ohne: Luftlinie vom Punkt `at`.
 */
export function analyseAccessibility(at: LonLat, elements: OsmElement[], plot?: AccessPlot | null): Accessibility {
  const usePlot = !!plot && plot.ring.length >= 3;
  const f = localFrame(usePlot ? plot!.origin : at);
  const origin: XY = { x: 0, y: 0 };
  const ring = usePlot ? plot!.ring.map((q) => f.to(q)) : null;
  const dist = (p: XY) => (ring ? distToRing(p, ring) : Math.hypot(p.x, p.y));
  const byCat = new Map<PoiCategory, Poi[]>(CATEGORIES.map((c) => [c, []]));
  const seenStops = new Map<string, Poi>();
  const greenRings: XY[][] = [];

  for (const el of elements) {
    const t = el.tags ?? {};
    const pointish = el.type === 'node' || !!el.center;
    if (pointish && !el.geometry && !el.members) {
      const cat = classifyPoi(t);
      if (!cat) continue;
      const lon = el.lon ?? el.center?.lon;
      const lat = el.lat ?? el.center?.lat;
      if (lon === undefined || lat === undefined) continue;
      const poi: Poi = { at: [lon, lat], distance: Math.round(ring ? dist(f.to([lon, lat])) : haversine(at, [lon, lat])), ...(t.name ? { name: t.name } : {}) };
      const d = detailOf(cat, t);
      if (d) poi.detail = d;
      // Haltestellen sind in OSM oft je Richtung doppelt erfasst: gleicher Name und Kategorie zählt einmal (nächster Punkt)
      if ((cat === 'bus' || cat === 'tram' || cat === 'rail') && t.name) {
        const key = `${cat}:${t.name}`;
        const prev = seenStops.get(key);
        if (prev && haversine(prev.at, poi.at) < 400) {
          if (poi.distance < prev.distance) Object.assign(prev, poi);
          continue;
        }
        seenStops.set(key, poi);
      }
      byCat.get(cat)!.push(poi);
      continue;
    }
    // Flächen und Linien (Park, Wald, Gewässer; Grünanteil)
    const rings = ringsOf(el, f.to);
    if (isGreen(t)) greenRings.push(...rings);
    const cat = classifyArea(t);
    if (!cat) continue;
    if (el.type === 'way' && t.waterway === 'river' && el.geometry) {
      const line = el.geometry.map((p) => f.to([p.lon, p.lat]));
      const c = closestOnLine(origin, line);
      byCat.get('water')!.push({ at: f.from(c.point), distance: Math.round(dist(c.point)), ...(t.name ? { name: t.name } : {}), detail: 'Fluss' });
      continue;
    }
    if (!rings.length) continue;
    const areaHa = rings.reduce((s, r) => s + polygonArea(r), 0) / 10_000;
    if (areaHa < (MIN_GREEN_HA[cat] ?? 0)) continue;
    let best = { point: rings[0]![0]!, distance: Infinity };
    for (const r of rings) {
      if (pointInRing(origin, r)) {
        best = { point: origin, distance: 0 };
        break;
      }
      const c = closestOnLine(origin, r);
      if (c.distance < best.distance) best = c;
    }
    // Bezugspunkt in der Fläche: 0; sonst Abstand des Pins zum Grundstück (wie im Plan)
    const distance = best.distance === 0 ? 0 : dist(best.point);
    byCat.get(cat)!.push({ at: f.from(best.point), distance: Math.round(distance), areaHa: Math.round(areaHa * 10) / 10, ...(t.name ? { name: t.name } : {}) });
  }

  const topics: PoiTopic[] = CATEGORIES.map((category) => {
    // gleiche Fläche aus Weg und Relation bzw. mehrfach erfasste Ziele: nach Name + Lage zusammenfassen
    const list = byCat.get(category)!.sort((a, b) => a.distance - b.distance);
    const unique: Poi[] = [];
    for (const p of list) {
      const dup = unique.some(
        (u) =>
          (u.name && u.name === p.name && haversine(u.at, p.at) < 150) ||
          // unbenannte Spiel- und Sportplätze, Carsharing-Stellplätze: dicht beieinander (eine Anlage mit mehreren Feldern) einmal
          (!p.name && CLUSTER.has(category) && haversine(u.at, p.at) < CLUSTER_M),
      );
      if (!dup) unique.push(p);
    }
    return {
      category,
      group: CATEGORY_GROUP[category],
      ...(unique[0] ? { nearest: unique[0] } : {}),
      within500: unique.filter((p) => p.distance <= 500).length,
      within1000: unique.filter((p) => p.distance <= 1000).length,
      items: unique.slice(0, 5),
    };
  });

  return { radius: RADIUS_M, method: 'airline', ...(usePlot ? { reference: 'plot-edge' as const } : {}), topics, greenShare300: greenShare(greenRings), source: OSM_SOURCE };
}

/** Anteil bewachsener Fläche im Kreis von 300 m: Raster mit 10 m Maschenweite, Punkt-in-Polygon */
function greenShare(rings: XY[][]): number | undefined {
  const step = 10;
  const r2 = GREEN_RADIUS_M * GREEN_RADIUS_M;
  // nur Ringe, die den Kreis berühren können (Rechteck-Vorprüfung)
  const boxes = rings.map((r) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of r) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    return { r, x0, y0, x1, y1 };
  }).filter((b) => b.x1 >= -GREEN_RADIUS_M && b.x0 <= GREEN_RADIUS_M && b.y1 >= -GREEN_RADIUS_M && b.y0 <= GREEN_RADIUS_M);
  let total = 0;
  let green = 0;
  for (let x = -GREEN_RADIUS_M + step / 2; x < GREEN_RADIUS_M; x += step) {
    for (let y = -GREEN_RADIUS_M + step / 2; y < GREEN_RADIUS_M; y += step) {
      if (x * x + y * y > r2) continue;
      total++;
      const p = { x, y };
      if (boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && pointInRing(p, b.r))) green++;
    }
  }
  return total ? Math.round((green / total) * 100) / 100 : undefined;
}

/**
 * Erreichbarkeit am Punkt: aus der eigenen OSM-Datei (osmDb.ts, Dok. 56 §7), wenn vorhanden – Millisekunden, keine fremden
 * Server, keine Koordinaten nach außen. Ohne Datei wie bisher über Overpass.
 */
export async function accessibilityAt(deps: SiteDeps, at: LonLat, osmFile?: string, plot?: AccessPlot | null): Promise<Accessibility> {
  const local = osmFile ? localAccessibilityAt(osmFile, at, plot) : null;
  if (local) return local;
  const elements = await fetchOverpass(deps, overpassQuery(at));
  return analyseAccessibility(at, elements, plot);
}

/** nur aus der eigenen OSM-Datei (synchron, Millisekunden); null ohne Datei */
export function localAccessibilityAt(osmFile: string, at: LonLat, plot?: AccessPlot | null): Accessibility | null {
  const local = osmElementsAround(osmFile, at, RADIUS_M);
  if (!local) return null;
  const a = analyseAccessibility(at, local.elements, plot);
  return { ...a, source: { ...OSM_SOURCE, ...(local.meta.osmDate ? { stand: formatDe(local.meta.osmDate) } : {}) } };
}

const formatDe = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
};
