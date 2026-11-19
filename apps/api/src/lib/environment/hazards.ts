// Anbieter Standortgefahren (Dok. 49, Paket U3, Regeln UMW-H1–H4, UMW-R1, UMW-S1): Hochwasser, Starkregen, Radon und
// Störfallbetriebe aus öffentlichen Diensten, abgefragt am Baukörper (je Block: Mittelpunkte und Ecken der Grundflächen bzw.
// die Grundflächen selbst). Alle Werte sind orientierend und ersetzen kein Gutachten.
//
// Dienste (am 16.11.2026 live geprüft, alle liefern Sachwerte):
// - BfG, INSPIRE NZ.HazardArea (WMS GetFeatureInfo text/xml): LikelihoodOfOccurrence high (HQhäufig), medium (HQ100),
//   low/extrem (HQextrem); bundesweit, einzelne Länder unvollständig. Ohne Treffer heißt das „nicht bekannt“, nicht „frei“.
// - LfULG Sachsen, ueg_uegef (ArcGIS REST query mit der Grundfläche, nicht export): Ebene 1 festgesetzte
//   Überschwemmungsgebiete (§ 72 SächsWG, HQ100), Ebene 0 überschwemmungsgefährdete Gebiete (§ 75 SächsWG, z. B. HQ200).
// - LfU Bayern, Überschwemmungsgebiete (WMS GetFeatureInfo, ESRI-XML mit Ebenennamen): festsetzung, sicherung (vorläufig
//   gesichert), hwgf_hq100, hwgf_hqextrem.
// - BKG Starkregengefahrenhinweiskarte (WMS tiefe_extrem, application/json): Feld Tiefe in cm (Legende in cm, −9999 = keine
//   Angabe), nicht für alle Länder vorhanden.
// - BfS Radon (WMS radonpotential, Feld grp_pb_; radonvorsorgegebiete, Stand 22.06.2021, ohne rechtliche Verbindlichkeit).
// - LfULG Sachsen, Betriebsbereiche nach Störfall-Verordnung (ArcGIS REST query im Umkreis 3 km, nächster Betriebsbereich).
//   Die Klasse nach KAS-18 (Stoffe) liefert der Dienst nicht – ein Achtungsabstand ist daher nicht bekannt.
// Ausfälle: je Abfrage eine Wiederholung, danach gilt der Dienst als ausgefallen (weitere Abfragen entfallen); der Grund
// steht in den Quellen, die übrigen Dienste zählen weiter. Alle Dienste zusammen haben ein Zeitbudget (HAZARDS_BUDGET_MS):
// Ein langsamer, aber nicht ausgefallener Dienst gilt nach Ablauf als ausgefallen, damit die Gesamtzeitgrenze der
// Umweltdaten (routes/floorplans.ts, 45 s) nicht überschritten wird und Lärm und Besonnung erhalten bleiben.
//
// Hochwasser: festgesetzt (floodDesignated true) nur laut Landesdienst; hat ein Landesdienst geantwortet und den Block nicht
// im festgesetzten Gebiet gesehen, ist floodDesignated false (eine HQ100-Fläche der BfG ist dann nur Gefahrenfläche, UMW-H2).
// Ohne Landesdienst bleibt die Festsetzung offen (undefined).

import { toLocal, type LonLat, type Point2 } from '../geo.js';
import type { BlockHazards, EnvDeps, EnvQuery, EnvSource, ProviderResult, SiteHazards } from './types.js';

/**
 * 1 = erste Abfrage der Dienste (BfG, LfULG, LfU, BKG, BfS, Störfall Sachsen);
 * 2 = Zeitbudget für alle Dienste, floodDesignated false bei Antwort eines Landesdienstes ohne Festsetzung
 */
export const HAZARDS_REVISION = 2;

/** Zeitgrenze je Einzelabfrage (ms) */
export const HAZARD_QUERY_TIMEOUT_MS = 12_000;
/** Zeitbudget aller Gefahrendienste zusammen (ms), unter der Gesamtzeitgrenze der Umweltdaten (45 s) */
export const HAZARDS_BUDGET_MS = 30_000;
/** gleichzeitige Abfragen je Dienst */
const CONCURRENCY = 6;
/** Suchradius Störfall-Betriebsbereiche (m); der größte Achtungsabstand nach KAS-18 ohne Detailkenntnisse ist 1.500 m */
export const SEVESO_SEARCH_M = 3000;

export const URLS = {
  bfg: 'https://geoportal.bafg.de/arcgis1/services/INSPIRE/NZ/MapServer/WMSServer',
  snUeg: 'https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef/MapServer',
  byUeg: 'https://www.lfu.bayern.de/gdi/wms/wasser/ueberschwemmungsgebiete',
  rain: 'https://sgx.geodatenzentrum.de/wms_starkregen',
  radon: 'https://www.imis.bfs.de/geoserver-public/opendata/wms',
  snSeveso: 'https://luis.sachsen.de/arcgis/rest/services/luft/betriebsbereiche_wms/MapServer',
} as const;

const ATTRIBUTION = {
  bfg: 'WasserBLIcK/BfG; Zuständige Behörden der Länder, dl-de/by-2-0',
  snUeg: '© LfULG Sachsen, dl-de/by-2-0',
  byUeg: 'Datenquelle: Bayerisches Landesamt für Umwelt, www.lfu.bayern.de, CC BY 4.0',
  rain: '© BKG, dl-de/by-2-0, Datenquellen: https://sgx.geodatenzentrum.de/web_public/gdz/datenquellen/datenquellen_hwk_srg.pdf',
  radon: '© Bundesamt für Strahlenschutz (BfS), dl-de/by-2-0',
  snSeveso: '© LfULG Sachsen, dl-de/by-2-0',
} as const;

/** grobe Landesgrenzen (lon/lat) für die Landesdienste; außerhalb antworten die Dienste ohnehin ohne Treffer */
const SN_BBOX = [11.85, 50.15, 15.05, 51.7] as const;
const BY_BBOX = [8.95, 47.25, 13.85, 50.6] as const;
const inBox = (p: LonLat, b: readonly number[]) => p[0] >= b[0]! && p[0] <= b[2]! && p[1] >= b[1]! && p[1] <= b[3]!;

/* ------------------------------------------------------------------------------------------------------------------ */
/* Geometrie                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const M_PER_DEG = (6378137 * Math.PI) / 180;

/** Projekt-Koordinaten → WGS84 (Umkehrung von geo.toLocal) */
export function toLonLat(p: Point2, ref: LonLat): LonLat {
  const lon = ref[0] + p.x / (M_PER_DEG * Math.cos((ref[1] * Math.PI) / 180));
  const lat = ref[1] + p.y / M_PER_DEG;
  return [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7];
}

/** Baukörper eines Blocks: Grundflächen (Rechteck je Segment, Projekt-Koordinaten) und Stützpunkte (Mittelpunkte + Ecken) */
export interface BlockProbe {
  blockIndex: number;
  rings: Point2[][];
  points: LonLat[];
}

export function blockProbes(q: EnvQuery): BlockProbe[] {
  const by = new Map<number, Point2[][]>();
  for (const l of q.facades.filter((s) => s.side === 'left')) {
    const r = q.facades.find((s) => s.side === 'right' && s.blockIndex === l.blockIndex && s.seg === l.seg);
    if (!r) continue;
    const ring = [r.a, r.b, l.b, l.a];
    by.set(l.blockIndex, [...(by.get(l.blockIndex) ?? []), ring]);
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([blockIndex, rings]) => {
      const seen = new Set<string>();
      const points: LonLat[] = [];
      const add = (p: Point2) => {
        const k = `${Math.round(p.x)}:${Math.round(p.y)}`;
        if (seen.has(k)) return;
        seen.add(k);
        points.push(toLonLat(p, q.ref));
      };
      for (const ring of rings) add({ x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length });
      for (const ring of rings) ring.forEach(add);
      return { blockIndex, rings, points };
    });
}

function segDist(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function inRing(p: Point2, ring: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** kleinster Abstand eines Punkts (Projekt-Koordinaten) zu den Grundflächen (0 innerhalb) */
export function distanceToRings(p: Point2, rings: Point2[][]): number {
  let best = Infinity;
  for (const ring of rings) {
    if (inRing(p, ring)) return 0;
    for (let i = 0; i < ring.length; i++) best = Math.min(best, segDist(p, ring[i]!, ring[(i + 1) % ring.length]!));
  }
  return best;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Abfragen                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/** WMS-1.3.0-GetFeatureInfo am Punkt (EPSG:4326, Achsfolge lat/lon, Mittelpixel eines 101-px-Ausschnitts von ca. 40 m) */
export function gfiUrl(base: string, layers: string, p: LonLat, infoFormat: string, featureCount = 10): string {
  const d = 0.0002;
  const bbox = [p[1] - d, p[0] - d, p[1] + d, p[0] + d].map((v) => v.toFixed(7)).join(',');
  const qs = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', LAYERS: layers, QUERY_LAYERS: layers, STYLES: '', CRS: 'EPSG:4326',
    BBOX: bbox, WIDTH: '101', HEIGHT: '101', I: '50', J: '50', INFO_FORMAT: infoFormat, FEATURE_COUNT: String(featureCount),
  });
  return `${base}?${qs.toString()}`;
}

/** ArcGIS-REST-Abfrage einer Ebene (Grundflächen als Polygon bzw. Punkt mit Umkreis), Ausgabe JSON */
export function arcgisQueryUrl(base: string, layer: number, geometry: { rings: LonLat[][] } | { point: LonLat; distanceM: number }, outFields: string, returnGeometry = false): string {
  const qs = new URLSearchParams({ inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields, returnGeometry: String(returnGeometry), f: 'json' });
  if ('rings' in geometry) {
    qs.set('geometryType', 'esriGeometryPolygon');
    qs.set('geometry', JSON.stringify({ rings: geometry.rings, spatialReference: { wkid: 4326 } }));
  } else {
    qs.set('geometryType', 'esriGeometryPoint');
    qs.set('geometry', `${geometry.point[0]},${geometry.point[1]}`);
    qs.set('distance', String(geometry.distanceM));
    qs.set('units', 'esriSRUnit_Meter');
  }
  if (returnGeometry) qs.set('outSR', '4326');
  return `${base}/${layer}/query?${qs.toString()}`;
}

/**
 * Ein Dienst mit Ausfallzustand: nach dem ersten endgültigen Fehler entfallen weitere Abfragen. `deadline` (Date.now()-Wert)
 * ist das Ende des gemeinsamen Zeitbudgets; danach gilt der Dienst als ausgefallen.
 */
class Service {
  failed: string | null = null;
  constructor(readonly id: string, private readonly deps: EnvDeps, private readonly deadline: number, private readonly budgetMs: number) {}

  async text(url: string): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.failed) return null;
      const left = this.deadline - Date.now();
      if (left <= 0) {
        this.failed = `Zeitbudget der Gefahrenabfrage (${Math.round(this.budgetMs / 1000)} s) überschritten`;
        return null;
      }
      const ctl = new AbortController();
      const ms = Math.min(this.deps.timeoutMs, HAZARD_QUERY_TIMEOUT_MS, left);
      const timer = setTimeout(() => ctl.abort(), ms);
      try {
        const res = await this.deps.fetch(url, { signal: ctl.signal });
        if (res.ok) return await res.text();
        if (attempt === 1) this.failed = `HTTP ${res.status}`;
      } catch (e) {
        if (attempt === 1 || Date.now() >= this.deadline) {
          this.failed = Date.now() >= this.deadline
            ? `Zeitbudget der Gefahrenabfrage (${Math.round(this.budgetMs / 1000)} s) überschritten`
            : ctl.signal.aborted ? `Zeitüberschreitung nach ${Math.round(ms / 1000)} s` : String((e as Error)?.message ?? e).slice(0, 200);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /** wie text, aber Antwort als JSON; eine Fehlerantwort (ArcGIS `error`, WMS-Exception) gilt als Ausfall */
  async json<T>(url: string): Promise<T | null> {
    const t = await this.text(url);
    if (t === null) return null;
    try {
      const v = JSON.parse(t) as T & { error?: { message?: string } };
      if (v && typeof v === 'object' && 'error' in v && v.error) {
        this.failed = `Dienstfehler: ${String(v.error.message ?? 'unbekannt').slice(0, 200)}`;
        return null;
      }
      return v;
    } catch {
      this.failed = /ServiceException/.test(t) ? `WMS-Fehler: ${(/<ServiceException[^>]*>([^<]*)/.exec(t)?.[1] ?? '').trim().slice(0, 200)}` : 'Antwort nicht lesbar';
      return null;
    }
  }

  /** XML-Antwort; eine WMS-Exception gilt als Ausfall */
  async xml(url: string): Promise<string | null> {
    const t = await this.text(url);
    if (t === null) return null;
    if (/ServiceExceptionReport/.test(t)) {
      this.failed = `WMS-Fehler: ${(/<ServiceException[^>]*>([^<]*)/.exec(t)?.[1] ?? '').trim().slice(0, 200)}`;
      return null;
    }
    return t;
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Antworten lesen                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------------ */

/** BfG NZ.HazardArea (ESRI text/xml): Werte von LikelihoodOfOccurrence */
export function parseBfgLikelihoods(xml: string): string[] {
  return [...xml.matchAll(/LikelihoodOfOccurrence="([^"]*)"/g)].map((m) => m[1]!.trim().toLowerCase());
}

/** LfU Bayern (application/vnd.esri.wms_featureinfo_xml): Ebenen mit mindestens einem Objekt */
export function parseEsriLayersWithHits(xml: string): Set<string> {
  const out = new Set<string>();
  for (const m of xml.matchAll(/<FeatureInfoCollection layername="([^"]+)">([\s\S]*?)<\/FeatureInfoCollection>/g)) {
    if (/<FeatureInfo>/.test(m[2]!)) out.add(m[1]!);
  }
  return out;
}

/** BKG Starkregen (application/json): größte Wassertiefe in m; null ohne Angabe (−9999 bzw. keine Fläche) */
export function parseRainDepthM(json: unknown): number | null {
  const fs = (json as { features?: { properties?: Record<string, unknown> }[] } | null)?.features ?? [];
  let best: number | null = null;
  for (const f of fs) {
    const v = f.properties?.['Tiefe'];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue;
    best = Math.max(best ?? 0, v / 100);
  }
  return best;
}

/** BfS radonpotential (application/json): Radonpotential (Feld grp_pb_) */
export function parseRadonPotential(json: unknown): number | null {
  const fs = (json as { features?: { properties?: Record<string, unknown> }[] } | null)?.features ?? [];
  for (const f of fs) {
    const v = f.properties?.['grp_pb_'];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/** BfS radonvorsorgegebiete (application/json): Gemeinde des Radonvorsorgegebiets oder null */
export function parseRadonArea(json: unknown): string | null {
  const fs = (json as { features?: { properties?: Record<string, unknown> }[] } | null)?.features ?? [];
  const f = fs[0];
  if (!f) return null;
  const name = f.properties?.['name_description'] ?? f.properties?.['NAME'];
  return typeof name === 'string' && name.trim() ? name.trim() : 'Radonvorsorgegebiet';
}

interface ArcgisFeatures {
  features?: { attributes?: Record<string, unknown>; geometry?: { x?: number; y?: number } }[];
}

const DATE_DE = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
/** Datum TT.MM.JJJJ (deutsche Zeit) */
const fmtDate = (d: Date) => DATE_DE.format(d);

/* ------------------------------------------------------------------------------------------------------------------ */
/* Dienste                                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

interface FloodFlags {
  hq100?: boolean;
  extrem?: boolean;
  designated?: boolean;
}

/** Ergebnis eines Dienstes je Block (undefined = Dienst nicht befragt bzw. ausgefallen) */
type PerBlock<T> = Map<number, T>;

async function queryBfg(svc: Service, probes: BlockProbe[]): Promise<PerBlock<FloodFlags>> {
  const out: PerBlock<FloodFlags> = new Map();
  const pts = probes.flatMap((b) => b.points.map((p) => ({ b: b.blockIndex, p })));
  const res = await mapLimit(pts, CONCURRENCY, async ({ b, p }) => ({ b, xml: await svc.xml(gfiUrl(URLS.bfg, 'NZ.HazardArea', p, 'text/xml')) }));
  if (svc.failed) return out;
  for (const { b, xml } of res) {
    const ls = parseBfgLikelihoods(xml ?? '');
    const cur = out.get(b) ?? { hq100: false, extrem: false };
    if (ls.some((l) => l === 'medium' || l === 'high')) cur.hq100 = true;
    if (ls.some((l) => l.includes('low') || l.includes('extrem'))) cur.extrem = true;
    out.set(b, cur);
  }
  return out;
}

async function querySaxonyUeg(svc: Service, probes: BlockProbe[], ref: LonLat): Promise<{ flags: PerBlock<FloodFlags>; stand: number | null; names: string[] }> {
  const flags: PerBlock<FloodFlags> = new Map();
  let stand: number | null = null;
  const names = new Set<string>();
  const res = await mapLimit(probes, CONCURRENCY, async (b) => {
    const rings = b.rings.map((r) => [...r, r[0]!].map((p) => toLonLat(p, ref)));
    const fields = 'NAME,EREIGNIS,STATUS,DATENSTAND';
    const [l1, l0] = await Promise.all([
      svc.json<ArcgisFeatures>(arcgisQueryUrl(URLS.snUeg, 1, { rings }, fields)),
      svc.json<ArcgisFeatures>(arcgisQueryUrl(URLS.snUeg, 0, { rings }, fields)),
    ]);
    return { b: b.blockIndex, l1, l0 };
  });
  if (svc.failed) return { flags: new Map(), stand: null, names: [] };
  for (const { b, l1, l0 } of res) {
    const f1 = l1?.features ?? [];
    const f0 = l0?.features ?? [];
    for (const f of [...f1, ...f0]) {
      const ds = f.attributes?.['DATENSTAND'];
      if (typeof ds === 'number') stand = Math.max(stand ?? 0, ds);
    }
    for (const f of f1) {
      const n = f.attributes?.['NAME'];
      if (typeof n === 'string' && n.trim()) names.add(n.trim());
    }
    flags.set(b, { hq100: f1.length > 0, designated: f1.length > 0, extrem: f0.length > 0 });
  }
  return { flags, stand, names: [...names] };
}

const BY_LAYERS = 'festsetzung,sicherung,hwgf_hq100,hwgf_hqextrem';

async function queryBavariaUeg(svc: Service, probes: BlockProbe[]): Promise<PerBlock<FloodFlags>> {
  const out: PerBlock<FloodFlags> = new Map();
  const pts = probes.flatMap((b) => b.points.map((p) => ({ b: b.blockIndex, p })));
  const res = await mapLimit(pts, CONCURRENCY, async ({ b, p }) => ({ b, xml: await svc.xml(gfiUrl(URLS.byUeg, BY_LAYERS, p, 'application/vnd.esri.wms_featureinfo_xml')) }));
  if (svc.failed) return out;
  for (const { b, xml } of res) {
    const hits = parseEsriLayersWithHits(xml ?? '');
    const cur = out.get(b) ?? { hq100: false, extrem: false, designated: false };
    const designated = hits.has('festsetzung') || hits.has('sicherung');
    if (designated) cur.designated = true;
    if (designated || hits.has('hwgf_hq100')) cur.hq100 = true;
    if (hits.has('hwgf_hqextrem')) cur.extrem = true;
    out.set(b, cur);
  }
  return out;
}

async function queryRain(svc: Service, probes: BlockProbe[]): Promise<PerBlock<number | null>> {
  const out: PerBlock<number | null> = new Map();
  const pts = probes.flatMap((b) => b.points.map((p) => ({ b: b.blockIndex, p })));
  const res = await mapLimit(pts, CONCURRENCY, async ({ b, p }) => ({ b, j: await svc.json<unknown>(gfiUrl(URLS.rain, 'tiefe_extrem', p, 'application/json', 5)) }));
  if (svc.failed) return out;
  for (const { b, j } of res) {
    const d = parseRainDepthM(j);
    const cur = out.get(b) ?? null;
    out.set(b, d === null ? cur : Math.max(cur ?? 0, d));
  }
  return out;
}

async function queryRadon(svc: Service, center: LonLat): Promise<{ potential: number | null; area: string | null } | null> {
  const [pj, aj] = await Promise.all([
    svc.json<unknown>(gfiUrl(URLS.radon, 'opendata:radonpotential', center, 'application/json', 1)),
    svc.json<unknown>(gfiUrl(URLS.radon, 'opendata:radonvorsorgegebiete', center, 'application/json', 1)),
  ]);
  if (svc.failed) return null;
  return { potential: parseRadonPotential(pj), area: parseRadonArea(aj) };
}

interface SevesoHit { distanceM: number; name: string; klasse: string }

async function querySeveso(svc: Service, center: LonLat, rings: Point2[][], ref: LonLat): Promise<SevesoHit | 'none' | null> {
  const res = await Promise.all([0, 1, 2, 3].map((layer) =>
    svc.json<ArcgisFeatures>(arcgisQueryUrl(URLS.snSeveso, layer, { point: center, distanceM: SEVESO_SEARCH_M }, 'BST_NR,BST_NAME,PFLICHTEN', true))));
  if (svc.failed) return null;
  let best: SevesoHit | null = null;
  for (const r of res) {
    for (const f of r?.features ?? []) {
      const g = f.geometry;
      if (typeof g?.x !== 'number' || typeof g?.y !== 'number') continue;
      const d = distanceToRings(toLocal([g.x, g.y], ref), rings);
      if (!best || d < best.distanceM) {
        best = {
          distanceM: Math.round(d),
          name: String(f.attributes?.['BST_NAME'] ?? 'Betriebsbereich').trim(),
          klasse: String(f.attributes?.['PFLICHTEN'] ?? '').trim(),
        };
      }
    }
  }
  return best ?? 'none';
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Zusammenführen                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

const ORIENT = 'orientierend, ersetzt kein Gutachten';
/** Quellenangaben für den Generator (Adapter: höchstens 300 Zeichen je Angabe) */
const clip = (s: string) => (s.length <= 300 ? s : `${s.slice(0, 297)}…`);

/**
 * Standortgefahren am Baukörper (alle Blöcke eines Gebäudes). Dienste ohne Abdeckung des Standorts entfallen. `budgetMs`:
 * Zeitbudget aller Dienste zusammen (Tests setzen es klein).
 */
export async function hazardsForSite(q: EnvQuery, deps: EnvDeps, budgetMs: number = HAZARDS_BUDGET_MS): Promise<ProviderResult<SiteHazards>> {
  return hazardsForProbes(blockProbes(q), q.ref, deps, budgetMs);
}

/**
 * Stützpunkte eines Grundstücks (Eignungsprofil, Dok. 60): der Ring als eine Fläche (blockIndex 0), abgefragt am Schwerpunkt, an
 * den Ecken und Kantenmitten (höchstens `maxPoints`, gleichmäßig verteilt). `ring` in Metern um `ref` (geo.toLocal).
 */
export function plotProbes(ring: Point2[], ref: LonLat, maxPoints = 12): BlockProbe[] {
  if (ring.length < 3) return [];
  const cand: Point2[] = [{ x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length }];
  const edge: Point2[] = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    edge.push(p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  const step = Math.max(1, edge.length / Math.max(1, maxPoints - 1));
  for (let i = 0; i < edge.length && cand.length < maxPoints; i += step) cand.push(edge[Math.floor(i)]!);
  const seen = new Set<string>();
  const points: LonLat[] = [];
  for (const p of cand) {
    const k = `${Math.round(p.x)}:${Math.round(p.y)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    points.push(toLonLat(p, ref));
  }
  return [{ blockIndex: 0, rings: [ring], points }];
}

/** Standortgefahren an gegebenen Stützpunkten (Baukörper: blockProbes, Grundstück: plotProbes) */
export async function hazardsForProbes(probes: BlockProbe[], ref: LonLat, deps: EnvDeps, budgetMs: number = HAZARDS_BUDGET_MS): Promise<ProviderResult<SiteHazards>> {
  if (!probes.length) return { sources: [] };
  const q = { ref };
  const allRings = probes.flatMap((b) => b.rings);
  const allPts = allRings.flat();
  const center = toLonLat({ x: allPts.reduce((s, p) => s + p.x, 0) / allPts.length, y: allPts.reduce((s, p) => s + p.y, 0) / allPts.length }, q.ref);
  const inSN = probes.some((b) => b.points.some((p) => inBox(p, SN_BBOX)));
  const inBY = probes.some((b) => b.points.some((p) => inBox(p, BY_BBOX)));
  const today = fmtDate(new Date());

  const deadline = Date.now() + budgetMs;
  const mk = (id: string) => new Service(id, deps, deadline, budgetMs);
  const svc = {
    bfg: mk('hazards-bfg'),
    snUeg: mk('hazards-sn-ueg'),
    byUeg: mk('hazards-by-ueg'),
    rain: mk('hazards-starkregen'),
    radon: mk('hazards-radon'),
    snSeveso: mk('hazards-sn-stoerfall'),
  };
  const [bfg, sn, by, rain, radon, seveso] = await Promise.all([
    queryBfg(svc.bfg, probes),
    inSN ? querySaxonyUeg(svc.snUeg, probes, q.ref) : Promise.resolve(null),
    inBY ? queryBavariaUeg(svc.byUeg, probes) : Promise.resolve(null),
    queryRain(svc.rain, probes),
    queryRadon(svc.radon, center),
    inSN ? querySeveso(svc.snSeveso, center, allRings, q.ref) : Promise.resolve(null),
  ]);

  const sources: EnvSource[] = [];
  const sources_de: string[] = [];
  const notes_de: string[] = [];
  const src = (s: Service, name_de: string, attribution: string, used: boolean) => {
    sources.push({ id: s.id, name_de, attribution, ok: !s.failed, ...(s.failed ? { reason_de: s.failed } : {}) });
    if (!s.failed && used) sources_de.push(clip(`${name_de} – ${attribution} (${ORIENT})`));
  };
  src(svc.bfg, `BfG Hochwassergefahrenflächen (INSPIRE NZ.HazardArea), Datenbezug ${today}`, ATTRIBUTION.bfg, true);
  if (sn) {
    const stand = sn.stand ? `, Datenstand ${fmtDate(new Date(sn.stand))}` : '';
    src(svc.snUeg, `LfULG Sachsen, Überschwemmungsgebiete und überschwemmungsgefährdete Gebiete${stand}${sn.names.length ? ` (${sn.names.join('; ')})` : ''}`, ATTRIBUTION.snUeg, true);
  }
  if (by) src(svc.byUeg, `LfU Bayern, Überschwemmungsgebiete und Hochwassergefahrenflächen, Datenbezug ${today}`, ATTRIBUTION.byUeg, true);
  src(svc.rain, `BKG Starkregengefahrenhinweiskarte (Überflutungstiefe Szenario extrem), Datenbezug ${today}`, ATTRIBUTION.rain, true);
  src(svc.radon, 'BfS Radonpotenzial und Radonvorsorgegebiete (Stand 22.06.2021, ohne rechtliche Verbindlichkeit)', ATTRIBUTION.radon, true);
  if (inSN) src(svc.snSeveso, `LfULG Sachsen, Betriebsbereiche nach Störfall-Verordnung, Datenbezug ${today}`, ATTRIBUTION.snSeveso, true);

  // Hochwasser je Block: Treffer eines Dienstes genügt; „nein“ nur, wenn mindestens ein Hochwasserdienst geantwortet hat
  const floodServices = [{ s: svc.bfg, m: bfg }, ...(sn ? [{ s: svc.snUeg, m: sn.flags }] : []), ...(by ? [{ s: svc.byUeg, m: by }] : [])];
  const anyFloodAnswer = floodServices.some((f) => !f.s.failed);
  // Festsetzung: nur ein Landesdienst kennt sie; hat einer geantwortet, ist „nicht festgesetzt“ eine Aussage (false). Die
  // Landeszugehörigkeit prüft nur ein grobes Rechteck – false wirkt daher nur auf Wortlaut und Stufe des Hinweises (UMW-H2).
  const stateAnswer = (sn && !svc.snUeg.failed) || (by && !svc.byUeg.failed);
  const blocks: BlockHazards[] = probes.map((b) => {
    const fs = floodServices.map((f) => f.m.get(b.blockIndex)).filter((x): x is FloodFlags => !!x);
    const hq100 = fs.some((f) => f.hq100);
    const extrem = fs.some((f) => f.extrem);
    const designated = fs.some((f) => f.designated);
    const r = rain.get(b.blockIndex);
    return {
      blockIndex: b.blockIndex,
      ...(anyFloodAnswer ? { floodHQ100: hq100, floodHQextrem: extrem } : {}),
      ...(designated ? { floodDesignated: true } : stateAnswer ? { floodDesignated: false } : {}),
      ...(typeof r === 'number' ? { heavyRainDepthM: Math.round(r * 100) / 100 } : {}),
    };
  });

  const value: SiteHazards = {};
  if (anyFloodAnswer) {
    value.floodHQ100 = blocks.some((b) => b.floodHQ100);
    value.floodHQextrem = blocks.some((b) => b.floodHQextrem);
    if (blocks.some((b) => b.floodDesignated)) value.floodDesignated = true;
    else if (stateAnswer) value.floodDesignated = false;
  }
  const rainMax = blocks.reduce<number | null>((m, b) => (b.heavyRainDepthM === undefined ? m : Math.max(m ?? 0, b.heavyRainDepthM)), null);
  if (rainMax !== null) value.heavyRainDepthM = rainMax;
  if (radon && (radon.potential !== null || radon.area !== null)) {
    value.radon = { ...(radon.potential !== null ? { potential: radon.potential } : {}), precautionArea: radon.area !== null };
  }
  if (seveso && seveso !== 'none') value.seveso = { distanceM: seveso.distanceM };
  if (blocks.some((b) => Object.keys(b).length > 1)) value.blocks = blocks;

  // Hinweise für Bericht und Diagnose
  const nums = (pred: (b: BlockHazards) => boolean) => blocks.filter(pred).map((b) => b.blockIndex + 1).join(', ');
  if (value.floodHQ100) {
    const des = nums((b) => !!b.floodDesignated);
    const area = nums((b) => !!b.floodHQ100 && !b.floodDesignated);
    const stateName = sn && !svc.snUeg.failed ? 'LfULG Sachsen' : 'LfU Bayern';
    const areaNote = stateAnswer ? ` (laut ${stateName} nicht festgesetzt, Festsetzung bei der Wasserbehörde bestätigen)` : ' (Festsetzung bei der Wasserbehörde prüfen)';
    const parts = [...(des ? [`Block ${des} im festgesetzten Überschwemmungsgebiet`] : []), ...(area ? [`Block ${area} in der Hochwassergefahrenfläche HQ100${areaNote}`] : [])];
    notes_de.push(`Hochwasser am Baukörper: ${parts.join(', ')} – ${ORIENT}.`);
  } else if (value.floodHQextrem) {
    notes_de.push(`Hochwasser: Block ${nums((b) => !!b.floodHQextrem)} am Baukörper im Risikogebiet HQextrem bzw. überschwemmungsgefährdet – ${ORIENT}.`);
  } else if (anyFloodAnswer) {
    notes_de.push('Hochwasser: am Baukörper keine Fläche der abgefragten Dienste (BfG-Daten teils unvollständig; kein Nachweis der Hochwasserfreiheit).');
  }
  if (rainMax !== null) notes_de.push(`Starkregen (Szenario extrem): bis ${rainMax.toFixed(2).replace('.', ',')} m Wassertiefe am Baukörper – ${ORIENT}.`);
  if (value.radon) {
    notes_de.push(`Radon: ${radon?.area ? `Radonvorsorgegebiet (${radon.area})` : 'kein Radonvorsorgegebiet'}${value.radon.potential !== undefined ? `, Radonpotenzial ${String(value.radon.potential).replace('.', ',')}` : ''} – ${ORIENT}.`);
  }
  if (seveso === 'none') notes_de.push(`Störfall: kein Betriebsbereich nach Störfall-Verordnung im Umkreis von ${SEVESO_SEARCH_M / 1000} km.`);
  else if (seveso) notes_de.push(`Störfall: nächster Betriebsbereich ${seveso.name}${seveso.klasse ? ` (${seveso.klasse})` : ''} in ${seveso.distanceM} m – Klasse nach KAS-18 nicht bekannt, ${ORIENT}.`);

  if (sources_de.length) value.sources_de = sources_de;
  return { ...(Object.keys(value).length ? { value } : {}), sources, notes_de };
}
