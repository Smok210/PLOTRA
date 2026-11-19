// Landesdienste am Grundstück (Eignungsprofil Stufe 4, Dok. 60 §4.1, Anhang A.10): Denkmal je Land und Bergbau/Altbergbau Sachsen.
// Abgefragt an Schwerpunkt und Messstellen 3 m innerhalb des Grundstücksrands (wie die ruhige Seite, siehe siteEnvironment.ts), damit
// ein Denkmal auf dem Nachbargrundstück, dessen Fläche an die Grenze stößt, nicht als „am Grundstück“ zählt.
//
// Dienste (am 19.11.2026 live geprüft, Antworten in test/fixtures/stateSources):
// Denkmal – Einzeldenkmal (Bau-, Boden-, Garten-, Kleindenkmal) = Klasse monument, Bereich (Denkmalbereich, Ensemble,
// Sachgesamtheit, Gesamtanlage, Denkmalzone, Grabungsschutzgebiet) = area:
// - SN  LfD Sachsen über GeoSN INSPIRE-Schutzgebiete (WMS, geo+json; SITENAME „[Sachgesamtheit …]“ bzw. DESIGNATION = Bereich)
// - ST  LDA Sachsen-Anhalt (WMS, geo+json; Denkmaltyp)
// - HE  LfD Hessen DenkXweb (WMS GeoServer, json; Ebene baudenkmal / flaechendenkmal) – Bearbeitungsstand nicht landesweit (teilweise)
// - HB  LfD Bremen (WMS deegree, GML; Ebenen einzeldenkmale / ensembles / bestandteile)
// - HH  Denkmalschutzamt Hamburg (OGC API Features, GeoJSON; Sammlung = Art), geometrisch gegen das Grundstück geprüft
// - RP  GDKE Rheinland-Pfalz (WMS MapServer über den Geoportal-Proxy, GML; Ebenen edm_* / denkmalzonen, bga)
// - SL  LDA Saarland (WMS ArcGIS, geo+json; Baudenkmäler nur als Punkte – Abfragefenster ±8 m; „Ensemblebestandteil“ = Bereich)
// - SH  LfD Schleswig-Holstein INSPIRE (WMS deegree, GML) – nur flächig erfasste Denkmäler, Lübeck fehlt (teilweise)
// - BB  BLDAM Brandenburg (WMS MapServer, GML, nur CRS:84) – nur die 12 Gebiete der Denkmaltopographie (teilweise)
// - TH  GDI-Th INSPIRE ProtectedSite aus ALKIS (WMS, GML) – ohne Art; Einordnung nur über den Namen (teilweise)
// - NW  nur Stadt Köln (WMS, GML; ohne Namen) – Landesliste gibt es nicht, die Denkmallisten führen die Gemeinden (teilweise)
// Nicht angebunden: NI (Denkmalatlas am 19.11. in Wartung), BW (kein offener Dienst, Zugang beschränkt), MV (Dienst liefert
// „Daten nicht mehr verfügbar“); BY und BE kommen weiter aus der Standortanalyse (Katalogebenen by-denkmal, be-denkmal).
// „Teilweise“: Ein Treffer gilt, kein Treffer ist keine Aussage (fehlt mit Grund partial-coverage).
//
// Bergbau Sachsen (Sächsisches Oberbergamt):
// - Hohlraumkarte (WMS, geo+json): Gebiete mit unterirdischen Hohlräumen (SächsHohlrVO), Grubenbaue unter Bergaufsicht,
//   Sperrbereiche der LMBV am Grundstück → Klasse cavity (Ausschlussgrund zum Prüfen)
// - Berechtsamskarte (WFS 2.0, GeoJSON): Baubeschränkungsgebiet (§ 107 BBergG) am Grundstück → restriction (Ausschlussgrund);
//   Bewilligung oder Bergwerkseigentum am Grundstück → permit (Abzug). Erlaubnisse (Aufsuchung, z. B. Erdwärme über ganze
//   Stadtgebiete) zählen nicht.
// - Bergaufsicht (WFS 2.0): aktiver Hauptbetriebsplan näher als MINING_OPERATION_M → operation (Abzug).
//
// Gesendet werden nur Koordinaten. Ausfälle wie hazards.ts: je Abfrage eine Wiederholung, danach gilt der Dienst als ausgefallen.
import type { EnvDeps, EnvSource } from '../environment/types.js';
import { Service, mapLimit } from '../environment/hazards.js';
import { fromLocal, toLocal, type LonLat, type Point2 } from '../geo.js';
import { STATE_NAMES, statesNear, type StateCode } from '../germanStates.js';

/** Version der Landesdienste (fließt in die Umweltdaten-Revision ein) */
export const STATE_SOURCES_REVISION = 1;
/** Zeitbudget aller Landesdienste zusammen (ms) */
export const STATE_SOURCES_BUDGET_MS = 30_000;
/** gleichzeitige Abfragen je Dienst */
const CONCURRENCY = 4;
/** aktiver Hauptbetriebsplan in diesem Abstand (m) zählt als Bergbau in der Nähe */
export const MINING_OPERATION_M = 300;

export type MonumentClass = 'monument' | 'area' | 'none';
export type MiningClass = 'cavity' | 'restriction' | 'operation' | 'permit' | 'none';

/** Denkmal am Grundstück aus Landesdiensten */
export interface PlotMonument {
  cls: MonumentClass;
  /** kein Treffer bei einem nur teilweise erfassten Dienst (keine Freigabe) */
  partial?: boolean;
  /** Namen der Treffer (höchstens 3) */
  names?: string[];
  /** Dienste, die geantwortet haben (Kennungen wie in sources) */
  sourceIds: string[];
}

/** Bergbau am Grundstück (Sachsen) */
export interface PlotMining {
  cls: MiningClass;
  names?: string[];
  /** nächster aktiver Hauptbetriebsplan (m) */
  operationM?: number;
}

export interface StateSourcesResult {
  monument?: PlotMonument;
  mining?: PlotMining;
  sources: EnvSource[];
}

/* ------------------------------------------------------------------ */
/* Antworten lesen                                                    */
/* ------------------------------------------------------------------ */

/** Merkmal einer GetFeatureInfo-/WFS-Antwort: Ebene bzw. Objektart, einfache Eigenschaften, Text aller Werte */
export interface StateFeature {
  layer: string;
  props: Record<string, string>;
}

const decodeXml = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Blattelemente (<ns:feld>Wert</ns:feld>) und xlink:href eines GML-Abschnitts */
function gmlProps(block: string): Record<string, string> {
  const props: Record<string, string> = {};
  const noGeom = block.replace(/<gml:(coordinates|posList|pos|lowerCorner|upperCorner)[^>]*>[^<]*<\/gml:\1>/g, '');
  for (const m of noGeom.matchAll(/<(?:[\w-]+:)?([\w.-]+)(?:\s[^>]*)?>([^<>]*)<\/(?:[\w-]+:)?\1>/g)) {
    const v = decodeXml(m[2]!).trim();
    if (v && !(m[1]! in props)) props[m[1]!] = v.slice(0, 300);
  }
  const hrefs = [...noGeom.matchAll(/xlink:href="([^"]*)"/g)].map((m) => m[1]!);
  if (hrefs.length) props['_href'] = hrefs.join(' ');
  return props;
}

/**
 * GetFeatureInfo-Antwort lesen: GeoJSON (ArcGIS-WMS mit layerName, GeoServer mit id „ebene.123“), GML featureMember (deegree, OGR)
 * und MapServer-GML (<ebene_layer><ebene_feature>). null = keine lesbare Antwort (Fehlerseite, ServiceException).
 */
export function parseStateFeatures(text: string): StateFeature[] | null {
  const t = text.trim();
  if (/ServiceException/.test(t)) return null;
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as { type?: string; features?: { id?: unknown; layerName?: unknown; properties?: Record<string, unknown> | null }[] };
      if (j.type !== 'FeatureCollection' && !Array.isArray(j.features)) return null;
      return (j.features ?? []).map((f) => ({
        layer: String(f.layerName ?? String(f.id ?? '').replace(/\.[^.]*$/, '')),
        props: Object.fromEntries(Object.entries(f.properties ?? {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => [k, String(v)])),
      }));
    } catch {
      return null;
    }
  }
  if (!t.startsWith('<')) return null;
  if (/<msGMLOutput/.test(t)) {
    return [...t.matchAll(/<([\w.-]+)_feature>([\s\S]*?)<\/\1_feature>/g)].map((m) => ({ layer: m[1]!, props: gmlProps(m[2]!) }));
  }
  if (/FeatureCollection/.test(t)) {
    return [...t.matchAll(/<([\w-]+):featureMember>\s*<(?:[\w-]+:)?([\w.-]+)[^>]*>([\s\S]*?)<\/\1:featureMember>/g)].map((m) => ({ layer: m[2]!, props: gmlProps(m[3]!) }));
  }
  return null;
}

const textOf = (f: StateFeature) => `${f.layer} ${Object.values(f.props).join(' ')}`;
const AREA_WORDS = /denkmalbereich|ensemble|sachgesamtheit|gesamtanlage|denkmalzone|grabungsschutz|flächendenkmal|flaechendenkmal|mit-flaechencharakter|welterbe/i;

/* ------------------------------------------------------------------ */
/* Denkmal: Dienste je Land                                           */
/* ------------------------------------------------------------------ */

interface MonumentWms {
  kind: 'wms';
  base: string;
  layers: string;
  format: string;
  /** Koordinatensystem der Abfrage (Standard EPSG:3857) */
  crs?: 'EPSG:3857' | 'CRS:84';
  /** halbe Kantenlänge des Abfragefensters (m), Standard 3 */
  halfM?: number;
}
interface MonumentOgcApi {
  kind: 'ogcapi';
  base: string;
  /** Sammlung → Klasse */
  collections: Record<string, 'monument' | 'area'>;
}

export interface MonumentService {
  state: StateCode;
  id: string;
  name: string;
  attribution: string;
  licence: string;
  /** nur teilweise erfasst: kein Treffer ist keine Aussage */
  partial?: boolean;
  query: MonumentWms | MonumentOgcApi;
  /** Einordnung eines Treffers; null = kein Denkmal (z. B. andere Schutzgebietsart) */
  classify: (f: StateFeature) => 'monument' | 'area' | null;
  /** Name für die Anzeige */
  label: (f: StateFeature) => string | undefined;
}

const firstOf = (f: StateFeature, ...keys: string[]) => keys.map((k) => f.props[k]).find((v) => v && v !== 'None' && v !== 'Null')?.trim();

export const MONUMENT_SERVICES: readonly MonumentService[] = [
  {
    state: 'SN', id: 'denkmal-sn', name: 'LfD Sachsen, Kulturdenkmale (GeoSN INSPIRE Schutzgebiete)', attribution: 'Landesamt für Denkmalpflege Sachsen, Geodaten Sachsen, dl-de/by-2-0', licence: 'dl-de/by-2-0',
    query: { kind: 'wms', base: 'https://geodienste.sachsen.de/iwms_gsz_schutzgebiete/guest', layers: 'Kulturdenkmale_Flaeche,Kulturdenkmale_Linien,Kulturdenkmale_Punkte', format: 'application/geo+json' },
    classify: (f) => {
      if (!/kulturdenkmal/i.test(f.layer)) return null;
      const bracket = /\[([^\]]*)/.exec(f.props['SITENAME'] ?? '')?.[1] ?? '';
      if (/^\s*einzeldenkmal/i.test(bracket)) return 'monument';
      return /sachgesamtheit/i.test(f.props['DESIGNATION'] ?? '') || /^\s*sachgesamtheit/i.test(bracket) ? 'area' : 'monument';
    },
    label: (f) => (f.props['SITENAME'] ?? '').replace(/^Kulturdenkmal\s+/, '').replace(/\s*\[.*$/, '').trim() || undefined,
  },
  {
    state: 'ST', id: 'denkmal-st', name: 'LDA Sachsen-Anhalt, Denkmalinformationssystem', attribution: 'Land Sachsen-Anhalt, Landesamt für Denkmalpflege und Archäologie Sachsen-Anhalt, CC BY 4.0', licence: 'CC BY 4.0',
    query: { kind: 'wms', base: 'https://www.geodatenportal.sachsen-anhalt.de/wss-org2/service/denkmale/guest', layers: '8,9,10,11,12,13', format: 'application/geo+json' },
    classify: (f) => {
      const typ = `${f.props['Denkmaltyp'] ?? ''} ${f.layer}`;
      if (/denkmalbereich|flächendenkmal/i.test(typ)) return 'area';
      return /denkmal/i.test(typ) ? 'monument' : null;
    },
    label: (f) => firstOf(f, 'Bauwerksname', 'Sachbegriff', 'Bezeichnung'),
  },
  {
    state: 'HE', id: 'denkmal-he', name: 'LfD Hessen, DenkXweb (Kulturdenkmäler)', attribution: 'Landesamt für Denkmalpflege Hessen (LfDH), dl-de/by-2-0', licence: 'dl-de/by-2-0', partial: true,
    query: { kind: 'wms', base: 'https://geodienste.denkx.de/geoserver/denkx/wms', layers: 'baudenkmal,flaechendenkmal', format: 'application/json' },
    classify: (f) => (/flaechendenkmal/.test(`${f.layer} ${f.props['siteDesignation'] ?? ''}`) || /gesamtanlage/i.test(f.props['designationLegalDefinition'] ?? '') ? 'area' : 'monument'),
    label: (f) => (f.props['siteName'] ?? '').split('_').pop()?.trim() || undefined,
  },
  {
    state: 'HB', id: 'denkmal-hb', name: 'LfD Bremen, Kulturdenkmale', attribution: 'Freie Hansestadt Bremen, Landesamt für Denkmalpflege, CC BY', licence: 'CC BY',
    query: { kind: 'wms', base: 'https://geodienste.bremen.de/wms_kulturdenkmale', layers: 'einzeldenkmale,ensembles,bestandteile', format: 'text/xml' },
    classify: (f) => (f.layer === 'einzeldenkmale' ? 'monument' : f.layer === 'ensembles' || f.layer === 'bestandteile' ? 'area' : null),
    label: (f) => firstOf(f, 'd_5202', 'strasse')?.replace(/ & /g, ', '),
  },
  {
    state: 'HH', id: 'denkmal-hh', name: 'Denkmalschutzamt Hamburg, Denkmalliste (OGC API)', attribution: 'Freie und Hansestadt Hamburg, zuständige Behörde, dl-de/by-2-0', licence: 'dl-de/by-2-0',
    query: { kind: 'ogcapi', base: 'https://api.hamburg.de/datasets/v1/denkmalschutz/collections', collections: { gebaeude: 'monument', flaechen_gartendenkmale: 'monument', kd_flaechen_aussenanlagen: 'monument', ensembles: 'area' } },
    classify: (f) => (f.layer === 'ensembles' ? 'area' : 'monument'),
    label: (f) => firstOf(f, 'bezeichnung', 'info'),
  },
  {
    state: 'RP', id: 'denkmal-rp', name: 'GDKE Rheinland-Pfalz, Kulturdenkmäler', attribution: 'Generaldirektion Kulturelles Erbe Rheinland-Pfalz (GDKE), dl-de/by-2-0', licence: 'dl-de/by-2-0',
    query: { kind: 'wms', base: 'https://www.geoportal.rlp.de/owsproxy/00000000000000000000000000000000/9c9d7fe2c25527a5cb22cf9ca2266d26', layers: 'denkmalzonen,bga,edm_flaechen,edm_linien,edm_punkte', format: 'application/vnd.ogc.gml' },
    classify: (f) => (/^(denkmalzonen|bga)$/.test(f.layer) || /gesamtanlage|denkmalzone/i.test(f.props['flaechentyp'] ?? '') ? 'area' : /^edm_/.test(f.layer) ? 'monument' : null),
    label: (f) => firstOf(f, 'denkmalbezeichnung', 'kurzbeschreibung'),
  },
  {
    state: 'SL', id: 'denkmal-sl', name: 'LDA Saarland, Denkmalschutz (Baudenkmäler als Punkte)', attribution: '© GDI-SL (2026), Landesdenkmalamt Saarland, CC BY 4.0', licence: 'CC BY 4.0',
    query: { kind: 'wms', base: 'https://geoportal.saarland.de/arcgis/services/Internet/Denkmalschutz/MapServer/WmsServer', layers: 'Baudenkmale,Bodendenkmal,Grabungsschutzgeb', format: 'application/geo+json', halfM: 8 },
    classify: (f) => (/grabungsschutz/i.test(f.layer) || /ensemblebestandteil/i.test(f.props['text_1'] ?? '') ? 'area' : 'monument'),
    label: (f) => firstOf(f, 'strhn_1', 'text_1')?.slice(0, 80),
  },
  {
    state: 'SH', id: 'denkmal-sh', name: 'LfD Schleswig-Holstein, Denkmalliste (INSPIRE, nur flächig erfasste Denkmäler)', attribution: '© GeoBasis-DE/LVermGeo SH, Landesamt für Denkmalpflege SH, CC BY 4.0', licence: 'CC BY 4.0', partial: true,
    query: { kind: 'wms', base: 'https://service.gdi-sh.de/SH_INSPIREVIEW_AI_PS', layers: 'PS.ProtectedSitesBaudenkmal,PS.ProtectedSitesGruendenkmal,PS.ProtectedSitesDenkmalbereich', format: 'text/xml' },
    classify: (f) => (/denkmalbereich|grabungsschutz/i.test(f.props['_href'] ?? '') ? 'area' : 'monument'),
    label: (f) => firstOf(f, 'text', 'localId'),
  },
  {
    state: 'BB', id: 'denkmal-bb', name: 'BLDAM Brandenburg, Baudenkmale (Gebiete der Denkmaltopographie)', attribution: '© Denkmaldaten/BLDAM 2026', licence: 'Nutzung mit Quellenvermerk, gebührenfrei', partial: true,
    query: { kind: 'wms', base: 'https://gis-bldam-brandenburg.de/ows/baudenkmale', layers: 'Denkmal-mit-Flaechencharakter,Baudenkmal-Gartendenkmal,Baudenkmal-Gewaesser,Baudenkmal-Linie,Baudenkmal-sonstige-Flaeche,Baudenkmal-Polygon,Baudenkmal-Punkt', format: 'application/vnd.ogc.gml', crs: 'CRS:84' },
    classify: (f) => (/Flaechencharakter/i.test(f.layer) ? 'area' : 'monument'),
    label: (f) => firstOf(f, 'listentext', 'adresse'),
  },
  {
    state: 'TH', id: 'denkmal-th', name: 'GDI-Th, Schutzgebiete Kultur (INSPIRE aus ALKIS, ohne Denkmalart)', attribution: '© GDI-Th, CC BY 4.0', licence: 'CC BY 4.0', partial: true,
    query: { kind: 'wms', base: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/INSPIREps', layers: 'PS.ProtectedSite', format: 'application/vnd.ogc.gml' },
    classify: (f) => {
      if (!/cultural/i.test(f.props['siteProtectionClassification'] ?? '')) return null;
      // ohne Art: Flächennamen wie „Altstadt“, „Ensemble …“ sind Bereiche, sonst Einzeldenkmal (vorsichtig: Ausschlussgrund zum Prüfen)
      return AREA_WORDS.test(f.props['siteName'] ?? '') || /altstadt|stadtkern|ortskern|siedlung|viertel/i.test(f.props['siteName'] ?? '') ? 'area' : 'monument';
    },
    label: (f) => firstOf(f, 'siteName'),
  },
  {
    state: 'NW', id: 'denkmal-nw-koeln', name: 'Stadt Köln, Denkmalliste (nur Köln)', attribution: 'Stadt Köln, dl-de/zero-2-0', licence: 'dl-de/zero-2-0', partial: true,
    query: { kind: 'wms', base: 'https://geoportal.stadt-koeln.de/wss/service/denkmalliste_wms/guest', layers: 'koeln_denkmal_gebaeude,koeln_denkmal_freiflaechen,koeln_denkmal_gruenflaeche,koeln_denkmal_punkte', format: 'text/xml' },
    classify: (f) => (/^koeln_denkmal_/.test(f.layer) ? 'monument' : null),
    label: () => undefined,
  },
];

/** WMS-1.3.0-GetFeatureInfo am Punkt (Mittelpixel eines 11-px-Fensters von ±halfM) */
export function monumentGfiUrl(q: MonumentWms, p: LonLat): string {
  const h = q.halfM ?? 3;
  let bbox: string;
  let crs: string;
  if (q.crs === 'CRS:84') {
    const dLat = h / 111_320;
    const dLon = h / (111_320 * Math.cos((p[1] * Math.PI) / 180));
    bbox = [p[0] - dLon, p[1] - dLat, p[0] + dLon, p[1] + dLat].map((v) => v.toFixed(7)).join(',');
    crs = 'CRS:84';
  } else {
    const x = (p[0] * Math.PI * 6378137) / 180;
    const y = Math.log(Math.tan(Math.PI / 4 + (p[1] * Math.PI) / 360)) * 6378137;
    bbox = [x - h, y - h, x + h, y + h].map((v) => v.toFixed(2)).join(',');
    crs = 'EPSG:3857';
  }
  const qs = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', LAYERS: q.layers, QUERY_LAYERS: q.layers, STYLES: '', CRS: crs, BBOX: bbox,
    WIDTH: '11', HEIGHT: '11', I: '5', J: '5', INFO_FORMAT: q.format, FEATURE_COUNT: '20',
  });
  return `${q.base}?${qs.toString()}`;
}

/** Rechteck um einen Ring (lon/lat) mit Rand in m: minLon, minLat, maxLon, maxLat */
export function ringBox(ring: LonLat[], marginM = 0): [number, number, number, number] {
  const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const dLat = marginM / 111_320;
  const dLon = marginM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return [r(Math.min(...ring.map((p) => p[0])) - dLon), r(Math.min(...ring.map((p) => p[1])) - dLat), r(Math.max(...ring.map((p) => p[0])) + dLon), r(Math.max(...ring.map((p) => p[1])) + dLat)];
}

/* ------------------------------------------------------------------ */
/* Geometrie (Projekt-Meter um den Bezugspunkt)                       */
/* ------------------------------------------------------------------ */

function inRing(p: Point2, ring: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function edgeDist(p: Point2, ring: readonly Point2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** ein Treffer liegt erst so weit (m) innerhalb des Grundstücks „am Grundstück“ (gemeinsame Grenze mit dem Nachbarn zählt nicht) */
const INSIDE_M = 2;

/**
 * Berührt eine Fläche (GeoJSON-Ringe lon/lat) das Grundstück? Ja, wenn eine Messstelle in der Fläche liegt oder eine Ecke der Fläche
 * mindestens INSIDE_M innerhalb des Grundstücks. Punkte: innerhalb des Grundstücks (ohne Randabstand). `marginM` > 0: Abstand
 * höchstens so groß (für „in der Nähe“).
 */
export function touchesPlot(rings: LonLat[][], plot: readonly Point2[], probes: readonly Point2[], ref: LonLat, marginM = 0): boolean {
  for (const r of rings) {
    const loc = r.map((p) => toLocal(p, ref));
    if (loc.length === 1) {
      const p = loc[0]!;
      if (inRing(p, plot) || (marginM > 0 && edgeDist(p, plot) <= marginM)) return true;
      continue;
    }
    if (loc.length >= 3 && probes.some((q) => inRing(q, loc))) return true;
    for (const p of loc) {
      if (inRing(p, plot) ? edgeDist(p, plot) >= INSIDE_M || marginM > 0 : marginM > 0 && edgeDist(p, plot) <= marginM) return true;
    }
    if (marginM > 0 && loc.length >= 2 && plot.some((q) => edgeDist(q, loc) <= marginM)) return true;
  }
  return false;
}

type GeoJson = { features?: { id?: unknown; properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } | null }[] };

/** Außenringe (lon/lat) einer GeoJSON-Geometrie; Punkte als Ring mit einem Punkt */
export function outerRings(g: { type?: string; coordinates?: unknown } | null | undefined): LonLat[][] {
  if (!g?.coordinates) return [];
  const pt = (c: unknown): LonLat | null => (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number' ? [c[0], c[1]] : null);
  const ring = (r: unknown): LonLat[] => (Array.isArray(r) ? r.map(pt).filter((x): x is LonLat => !!x) : []);
  const c = g.coordinates as unknown[];
  switch (g.type) {
    case 'Point': { const p = pt(c); return p ? [[p]] : []; }
    case 'MultiPoint': return ring(c).map((p) => [p]);
    case 'LineString': return [ring(c)];
    case 'MultiLineString': return c.map(ring);
    case 'Polygon': return [ring(c[0])];
    case 'MultiPolygon': return c.map((poly) => ring((poly as unknown[])[0]));
    default: return [];
  }
}

const props = (p: Record<string, unknown> | null | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => [k, String(v)]));

/** GeoJSON-Merkmale, die das Grundstück berühren (bzw. näher als marginM liegen) */
export function featuresAtPlot(json: unknown, layer: string, plot: readonly Point2[], probes: readonly Point2[], ref: LonLat, marginM = 0): StateFeature[] {
  return ((json as GeoJson | null)?.features ?? [])
    .filter((f) => touchesPlot(outerRings(f.geometry), plot, probes, ref, marginM))
    .map((f) => ({ layer, props: props(f.properties) }));
}

/* ------------------------------------------------------------------ */
/* Abfragen                                                           */
/* ------------------------------------------------------------------ */

interface PlotGeom {
  ring: LonLat[];
  ref: LonLat;
  plot: Point2[];
  probes: Point2[];
  probesLL: LonLat[];
}

/** Treffer eines Denkmaldienstes am Grundstück; null = Dienst ausgefallen */
async function queryMonument(svc: Service, def: MonumentService, g: PlotGeom): Promise<StateFeature[] | null> {
  const q = def.query;
  if (q.kind === 'ogcapi') {
    const [w, s, e, n] = ringBox(g.ring, 2);
    const res = await mapLimit(Object.keys(q.collections), CONCURRENCY, async (c) => ({ c, j: await svc.json<unknown>(`${q.base}/${c}/items?f=json&limit=100&bbox=${w},${s},${e},${n}`) }));
    if (svc.failed) return null;
    return res.flatMap(({ c, j }) => featuresAtPlot(j, c, g.plot, g.probes, g.ref));
  }
  const res = await mapLimit(g.probesLL, CONCURRENCY, async (p) => {
    const t = await svc.text(monumentGfiUrl(q, p));
    if (t === null) return null;
    const fs = parseStateFeatures(t);
    if (fs === null && !svc.failed) svc.failed = `Antwort nicht lesbar: ${t.slice(0, 80).replace(/\s+/g, ' ')}`;
    return fs;
  });
  if (svc.failed) return null;
  return res.flatMap((r) => r ?? []);
}

/** Denkmal-Ergebnis aus den Treffern der befragten Dienste (alle haben geantwortet) */
export function monumentOf(hits: { def: MonumentService; features: StateFeature[] }[]): PlotMonument {
  let cls: MonumentClass = 'none';
  const names: string[] = [];
  for (const { def, features } of hits) {
    for (const f of features) {
      const c = def.classify(f);
      if (!c) continue;
      if (c === 'monument') cls = 'monument';
      else if (cls === 'none') cls = 'area';
      const n = def.label(f);
      if (n && !names.includes(n)) names.push(n);
    }
  }
  const partial = cls === 'none' && hits.some((h) => h.def.partial);
  return { cls, ...(partial ? { partial: true } : {}), ...(names.length ? { names: names.slice(0, 3) } : {}), sourceIds: hits.map((h) => h.def.id) };
}

/* ---------------- Bergbau Sachsen ---------------- */

export const MINING_URLS = {
  cavity: 'https://geodienste.sachsen.de/wms_oba_hohlraumkarte/guest',
  rights: 'https://geodienste.sachsen.de/ags/public_wfs_oba_berechtsamskarte/MapServer/WFSServer',
  supervision: 'https://geodienste.sachsen.de/ags/public_wfs_oba_bergaufsicht/MapServer/WFSServer',
} as const;
export const MINING_ATTRIBUTION = 'Sächsisches Oberbergamt (OBA), dl-de/by-2-0; Darstellung auf der Grundlage von Daten der LMBV';
const CAVITY_LAYERS: Record<string, string> = {
  unterirdischehohlraeume: 'Gebiet mit unterirdischen Hohlräumen (SächsHohlrVO)',
  grubenbauen: 'Grubenbaue unter Bergaufsicht',
  sperrbereiche_lmbv: 'Sperrbereich der LMBV',
};

/** WFS-2.0-GetFeature (ArcGIS) im Rechteck lat/lon, GeoJSON in lon/lat */
export function miningWfsUrl(base: string, typeName: string, box: [number, number, number, number]): string {
  const [w, s, e, n] = box;
  const qs = new URLSearchParams({
    SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: typeName, BBOX: `${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`,
    SRSNAME: 'urn:ogc:def:crs:EPSG::4326', OUTPUTFORMAT: 'GEOJSON', COUNT: '50',
  });
  return `${base}?${qs.toString()}`;
}

/** Bergbau-Klasse aus den Treffern (Reihenfolge = Vorrang) */
export function miningOf(cavity: StateFeature[], restriction: StateFeature[], rights: StateFeature[], operations: { f: StateFeature; d: number }[]): PlotMining {
  const names = (fs: StateFeature[], key: (f: StateFeature) => string | undefined) => [...new Set(fs.map(key).filter((x): x is string => !!x))].slice(0, 3);
  const permits = rights.filter((f) => /^(BEW|BWE)$/i.test(f.props['kategorie'] ?? ''));
  const active = operations.filter((o) => /aktiv/i.test(o.f.props['status'] ?? ''));
  const opM = active.length ? Math.round(Math.min(...active.map((o) => o.d))) : undefined;
  const op = opM !== undefined ? { operationM: opM } : {};
  if (cavity.length) return { cls: 'cavity', names: names(cavity, (f) => CAVITY_LAYERS[f.layer] ?? f.layer), ...op };
  if (restriction.length) return { cls: 'restriction', names: names(restriction, (f) => (f.props['feldname'] ? `Baubeschränkungsgebiet ${f.props['feldname']}` : 'Baubeschränkungsgebiet')), ...op };
  if (active.length) return { cls: 'operation', names: names(active.map((o) => o.f), (f) => f.props['betriebsna']), ...op };
  if (permits.length) return { cls: 'permit', names: names(permits, (f) => `${f.props['kategorie'] === 'BWE' ? 'Bergwerkseigentum' : 'Bewilligung'} ${f.props['feldesname'] ?? ''}`.trim()) };
  return { cls: 'none' };
}

/** kleinster Abstand (m) einer Fläche zum Grundstück (0 = berührt) */
function distanceToPlot(rings: LonLat[][], plot: readonly Point2[], probes: readonly Point2[], ref: LonLat): number {
  if (touchesPlot(rings, plot, probes, ref)) return 0;
  let best = Infinity;
  for (const r of rings) {
    const loc = r.map((p) => toLocal(p, ref));
    for (const p of loc) best = Math.min(best, edgeDist(p, plot));
    if (loc.length >= 2) for (const q of plot) best = Math.min(best, edgeDist(q, loc));
  }
  return best;
}

async function queryMining(svc: { cavity: Service; rights: Service; supervision: Service }, g: PlotGeom): Promise<PlotMining | null> {
  const box = ringBox(g.ring, 2);
  const boxOp = ringBox(g.ring, MINING_OPERATION_M);
  const [cavityRes, restriction, rights, ops] = await Promise.all([
    mapLimit(g.probesLL, CONCURRENCY, async (p) => {
      const t = await svc.cavity.text(monumentGfiUrl({ kind: 'wms', base: MINING_URLS.cavity, layers: Object.keys(CAVITY_LAYERS).join(','), format: 'application/geo+json' }, p));
      return t === null ? null : parseStateFeatures(t);
    }),
    svc.rights.json<unknown>(miningWfsUrl(MINING_URLS.rights, 'oba_berechtsamskarte:Baubeschraenkungsgebiete', box)),
    svc.rights.json<unknown>(miningWfsUrl(MINING_URLS.rights, 'oba_berechtsamskarte:Bergbauberechtigungen', box)),
    svc.supervision.json<unknown>(miningWfsUrl(MINING_URLS.supervision, 'oba_bergaufsicht:Hauptbetriebsplangrenzen', boxOp)),
  ]);
  if (svc.cavity.failed || svc.rights.failed || svc.supervision.failed) return null;
  if (cavityRes.some((r) => r === null)) return null;
  const operations = ((ops as GeoJson | null)?.features ?? [])
    .map((f) => ({ f: { layer: 'Hauptbetriebsplangrenzen', props: props(f.properties) }, d: distanceToPlot(outerRings(f.geometry), g.plot, g.probes, g.ref) }))
    .filter((o) => o.d <= MINING_OPERATION_M);
  return miningOf(
    cavityRes.flatMap((r) => r ?? []),
    featuresAtPlot(restriction, 'Baubeschraenkungsgebiete', g.plot, g.probes, g.ref),
    featuresAtPlot(rights, 'Bergbauberechtigungen', g.plot, g.probes, g.ref),
    operations,
  );
}

/* ------------------------------------------------------------------ */
/* Zusammenführen                                                     */
/* ------------------------------------------------------------------ */

const DATE_DE = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Landesdienste am Grundstück. `ring`: Grundstück (lon/lat), `probes`: Messstellen (lon/lat, Schwerpunkt zuerst). Denkmal wird
 * abgefragt, wenn mindestens ein Land im Umkreis von 1 km (Grenzunschärfe) einen Dienst hat; ein Ergebnis „keins“ gibt es nur, wenn
 * alle Länder dort einen haben. Bergbau nur, wenn Sachsen in diesem Umkreis liegt (sonst fehlt es).
 */
export async function stateSourcesForPlot(ring: LonLat[], probes: LonLat[], deps: EnvDeps, budgetMs: number = STATE_SOURCES_BUDGET_MS): Promise<StateSourcesResult> {
  if (ring.length < 3 || !probes.length) return { sources: [] };
  const ref = probes[0]!;
  const g: PlotGeom = { ring, ref, plot: ring.map((p) => toLocal(p, ref)), probes: probes.map((p) => toLocal(p, ref)), probesLL: probes };
  const near = statesNear(ref).near;
  const deadline = Date.now() + budgetMs;
  const mk = (id: string) => new Service(id, deps, deadline, budgetMs);
  const defs = MONUMENT_SERVICES.filter((d) => near.includes(d.state));
  const monSvc = defs.map((def) => ({ def, svc: mk(def.id) }));
  const inSN = near.includes('SN');
  const minSvc = inSN ? { cavity: mk('mining-sn-hohlraum'), rights: mk('mining-sn-berechtsam'), supervision: mk('mining-sn-bergaufsicht') } : null;

  const [monRes, mining] = await Promise.all([
    Promise.all(monSvc.map(async ({ def, svc }) => ({ def, svc, features: await queryMonument(svc, def, g) }))),
    minSvc ? queryMining(minSvc, g) : Promise.resolve(null),
  ]);

  const today = DATE_DE.format(new Date());
  const sources: EnvSource[] = [];
  const src = (svc: Service, name: string, attribution: string) => sources.push({ id: svc.id, name_de: `${name}, Datenbezug ${today}`, attribution, ok: !svc.failed, ...(svc.failed ? { reason_de: svc.failed } : {}) });
  for (const { def, svc } of monRes) src(svc, `${def.name} (${STATE_NAMES[def.state]})`, def.attribution);
  if (minSvc) {
    src(minSvc.cavity, 'Sächsisches Oberbergamt, Hohlraumkarte', MINING_ATTRIBUTION);
    src(minSvc.rights, 'Sächsisches Oberbergamt, Berechtsamskarte (Bergbauberechtigungen, Baubeschränkungsgebiete)', MINING_ATTRIBUTION);
    src(minSvc.supervision, 'Sächsisches Oberbergamt, Bergaufsicht (Hauptbetriebspläne)', MINING_ATTRIBUTION);
  }

  const out: StateSourcesResult = { sources };
  // Denkmal: ein Treffer zählt auch, wenn ein anderer Dienst ausfiel; „keins“ nur mit Antwort aller Dienste und Dienst in jedem Land
  const answered = monRes.filter((r): r is typeof r & { features: StateFeature[] } => r.features !== null);
  if (answered.length) {
    const m = monumentOf(answered.map((r) => ({ def: r.def, features: r.features })));
    const allStates = near.every((s) => answered.some((r) => r.def.state === s));
    if (m.cls !== 'none' || allStates) out.monument = m;
  }
  if (mining) out.mining = mining;
  return out;
}

/** Messstellen der Landesdienste: Schwerpunkt und bis zu `n` Punkte 3 m innerhalb des Rands (lokale Punkte → lon/lat) */
export function stateProbePoints(centroid: Point2, inset: Point2[], ref: LonLat, n = 8): LonLat[] {
  const step = Math.max(1, inset.length / n);
  const pick: Point2[] = [centroid];
  for (let i = 0; i < inset.length && pick.length < n + 1; i += step) pick.push(inset[Math.floor(i)]!);
  return pick.map((p) => fromLocal(p, ref));
}
