// Anbieter Lärm (Dok. 49, Paket U1, Regeln UMW-L6–L8): Lärmpegel je Fassadenseite aus der EU-Lärmkartierung 2022 des
// Umweltbundesamts (Feld `Lärmpegelklasse`), Eigenabschirmung des Neubaus (UMW-L7), maßgeblicher Außenlärmpegel La und
// Lärmpegelbereich (UMW-L8), Lnight für Schlafräume und Lden für Wohnräume/Freisitz (UMW-L9, L11).
//
// Abfrage (UMW-L6): je Blockseite EINE identify-Abfrage (ArcGIS REST desselben UBA-Dienstes) mit einer Linie 3 m vor allen
// Fassadenabschnitten der Seite – sie liefert alle Klassenflächen entlang der ganzen Fassade (lückenlos statt 3–5 Stützpunkten je
// Kante; je Quelle gilt die höchste Klasse, als Pegel die Klassenobergrenze). Zuerst die Ballungsraum-Ebenen; nur Seiten, an denen
// sie nichts liefern (außerhalb der Ballungsräume), fragen danach die Ebenen der Hauptverkehrsstraßen/Haupteisenbahnstrecken/
// Großflughäfen (langsam; in Ballungsräumen klassengleich, Prüfung 16.11.2026). Scheitert identify, fragt die Seite ersatzweise
// WMS GetFeatureInfo an 3–5 Stützpunkten je Abschnitt. Alles unter einer Gesamtzeitgrenze (NOISE_BUDGET_MS, unter dem Budget der
// Route): danach werden offene Abfragen abgebrochen, Seiten ohne vollständige Antwort bleiben ohne Kartenwert (Teilergebnis).
//
// Hofseiten eines geschlossenen Rings werden nicht abgefragt: dort zeigt die Karte den Bestand ohne den Neubau.
//
// Nichts kartiert (Nutzer 17.11.2026: „Straße immer nach den genauen Werten der Lärmkarte“): Hat der Dienst für eine Fassadenseite
// vollständig geantwortet und zeigt dort nichts, gilt der Wert der Karte – unter der Kartierungsschwelle (Lden < 55 dB, Lnight < 50 dB,
// MAP_THRESHOLD_DB). Die Seite bekommt die Klasse „ruhig“ ohne erfundene Pegel (belowThresholdNoise); eine angenommene laute Straße
// (Blockrand-Tags, Projekteinstellung Straßenlärm) gibt es dann nicht mehr. Die Annahme bleibt nur als Rückfall für Seiten, die der
// Dienst nicht beantwortet hat (Ausfall, Zeitgrenze) – ausgewiesen in `noise.state` (NoiseMapStatus) und den Hinweisen.
// Bekannte Einschränkung (Dok. 46, Ursache 4): Außerhalb der Ballungsräume erfasst die EU-Lärmkartierung nur Hauptverkehrsstraßen
// (über 3 Mio. Kfz/Jahr), Haupteisenbahnstrecken und Großflughäfen – eine nicht kartierte Straße kann dort lauter als 55 dB sein.
// Ob der Standort in einem kartierten Ballungsraum liegt, sagt die Ebene Ballungsraeume_BZ (2200) desselben Dienstes (eine
// Punktabfrage); das steht im Hinweistext, die Bewertung folgt in beiden Fällen der Karte. Zwei Abschirmungen (UMW-L7): Orientierungswerte (levelDbA = La, Lnight, Lden; Planung) mit der
// Näherung nach ISO 9613-2 (Hof −20, Rückseite −10, Stirnseite −3 dB) – ausdrücklich nicht nach DIN 4109; dazu detail.din mit den
// pauschalen Minderungen nach DIN 4109-2:2018-01, 4.4.5.1 (abgewandte Seite: geschlossene Bebauung/Innenhof −10, offene −5 dB) für
// La, LPB und R′w,ges der Außenbauteile. Nach DIN 4109-2, 4.4.5.2 (Anm.) sind EU-Lärmkarten zur Ermittlung von La nicht
// heranzuziehen: alle Werte sind orientierend und ersetzen kein Schallgutachten.

import type { Point2 } from '../geo.js';
import { arcgisIdentify, localToLonLat, settleLimited, wmsGetFeatureInfo, WmsQueryError, type WmsFeature } from './wmsQuery.js';
import type { BlockEnvironment, EnvDeps, EnvQuery, EnvSource, FacadeSegment, FacadeSide, Lpb, NoiseClass, NoiseMapStatus, ProviderResult, SideNoise } from './types.js';

/**
 * 1 = Lärmkarte UBA 2022 mit Abschirmung und La nach DIN 4109-2 (Dok. 49 U1);
 * 2 = identify-Linie je Blockseite (WMS-Punkte nur ersatzweise), Hauptverkehrs-Ebenen nur ohne Ballungsraum-Treffer,
 *     Gesamtzeitgrenze mit Teilergebnis, Hof bezogen auf die Außenseite desselben Blocks, DIN-4109-Werte (pauschale Minderung) in
 *     detail.din, Orientierungswerte als „nicht nach DIN 4109“ gekennzeichnet (Prüfung 16.11.2026);
 * 3 = nichts kartiert bei beantworteter Abfrage → Kartenwert „unter der Kartierungsschwelle“ (Klasse ruhig) statt der Annahme
 *     „Straße laut“; Ballungsraum-Abfrage (Ebene 2200) für den Hinweistext; Stand der Karte in `noise` (Nutzer 17.11.2026)
 * 4 = Klasse auch aus dem Feld `category` (der Dienst liefert `Lärmpegelklasse` nicht mehr; vorher kam jede Seite als „nicht kartiert“ an)
 */
export const NOISE_REVISION = 4;

export const UBA_NOISE_WMS = 'https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer';
/** ArcGIS-REST-Zugang desselben Dienstes (identify mit Liniengeometrie) */
export const UBA_NOISE_REST = 'https://datahub.uba.de/server/rest/services/VeLa/LK/MapServer';
export const UBA_NOISE_ATTRIBUTION = '© Umweltbundesamt (UBA), EU-Lärmkartierung 2022 (Runde 4), Datenlizenz Deutschland – Namensnennung – Version 2.0 (dl-de/by-2-0)';
export const NOISE_DISCLAIMER_DE =
  'Lärmwerte orientierend aus der EU-Lärmkartierung 2022 (5-dB-Klassen, Bestand ohne den Neubau, Eigenabschirmung genähert, nicht nach DIN 4109) – nach DIN 4109-2:2018-01, 4.4.5.2 sind EU-Lärmkarten zur Ermittlung des maßgeblichen Außenlärmpegels nicht heranzuziehen; ersetzt kein Schallgutachten.';

export type NoiseSource = 'road' | 'rail' | 'air' | 'industry';
export type NoiseMetric = 'lden' | 'lnight';

/**
 * Ebenengruppen des UBA-Dienstes: REST-Ids für identify, WMS-Namen für den Ersatzweg. Die Hauptverkehrs-Gruppe nur an Seiten ohne
 * Treffer der Ballungsraum-Gruppe (`onlyIfEmpty`): in Ballungsräumen enthalten deren Karten alle Quellen (klassengleich), die
 * Hauptverkehrs-Ebenen sind dort nur langsamer (9–22 s je Abfrage gegenüber 1–3 s).
 */
export const NOISE_LAYER_GROUPS = [
  {
    id: 'uba-lk-ballungsraum',
    name_de: 'UBA Lärmkartierung 2022, Ballungsräume (Straße, Schiene, Flug, Industrie; Lden/Lnight)',
    // Straße 4210/4220, Schiene 5210/5220, Flug 6210/6220, Industrie 7210/7220 – je Lden/Lnight
    restLayers: ['4210', '4220', '5210', '5220', '6210', '6220', '7210', '7220'],
    // dieselben Ebenen im WMS: 27/26, 20/19, 13/12, 9/8
    wmsLayers: ['27', '26', '20', '19', '13', '12', '9', '8'],
    onlyIfEmpty: false,
  },
  {
    id: 'uba-lk-hauptverkehr',
    name_de: 'UBA Lärmkartierung 2022, Hauptverkehrsstraßen, Haupteisenbahnstrecken, Großflughäfen (Lden/Lnight)',
    // Straße 4110/4120, Schiene 5110/5120, Flug 6110/6120; WMS 30/29, 23/22, 16/15
    restLayers: ['4110', '4120', '5110', '5120', '6110', '6120'],
    wmsLayers: ['30', '29', '23', '22', '16', '15'],
    onlyIfEmpty: true,
  },
] as const;
export type NoiseLayerGroup = (typeof NOISE_LAYER_GROUPS)[number];

/**
 * Ebene „Ballungsraeume_BZ“ des UBA-Dienstes (REST-Id): Flächen der kartierten Ballungsräume mit Name und kartierten Quellen
 * (`applicableSource`, z. B. „agglomerationRoad; agglomerationMajorRoad; …“). Geprüft 17.11.2026: Leipzig, Dresden, Chemnitz liefern
 * je eine Fläche, ein Punkt im ländlichen Raum (bei Riesa) keine.
 */
export const AGGLOMERATION_LAYER = '2200';

/** Ebenennummer → Quelle/Größe (Rückfall, wenn die Antwort keinen layerName trägt) */
const LAYER_BY_ID: Readonly<Record<string, { source: NoiseSource; metric: NoiseMetric }>> = {
  '4210': { source: 'road', metric: 'lden' }, '4220': { source: 'road', metric: 'lnight' },
  '4110': { source: 'road', metric: 'lden' }, '4120': { source: 'road', metric: 'lnight' },
  '5210': { source: 'rail', metric: 'lden' }, '5220': { source: 'rail', metric: 'lnight' },
  '5110': { source: 'rail', metric: 'lden' }, '5120': { source: 'rail', metric: 'lnight' },
  '6210': { source: 'air', metric: 'lden' }, '6220': { source: 'air', metric: 'lnight' },
  '6110': { source: 'air', metric: 'lden' }, '6120': { source: 'air', metric: 'lnight' },
  '7210': { source: 'industry', metric: 'lden' }, '7220': { source: 'industry', metric: 'lnight' },
  '27': { source: 'road', metric: 'lden' }, '26': { source: 'road', metric: 'lnight' },
  '30': { source: 'road', metric: 'lden' }, '29': { source: 'road', metric: 'lnight' },
  '20': { source: 'rail', metric: 'lden' }, '19': { source: 'rail', metric: 'lnight' },
  '23': { source: 'rail', metric: 'lden' }, '22': { source: 'rail', metric: 'lnight' },
  '13': { source: 'air', metric: 'lden' }, '12': { source: 'air', metric: 'lnight' },
  '16': { source: 'air', metric: 'lden' }, '15': { source: 'air', metric: 'lnight' },
  '9': { source: 'industry', metric: 'lden' }, '8': { source: 'industry', metric: 'lnight' },
};

/** Abfragelinie bzw. Stützpunkte: Abstand vor der Fassade (m) */
export const PROBE_OFFSET_M = 3;
/** Ersatzweg WMS (UMW-L6): 3–5 Stützpunkte je Fassadenabschnitt, etwa alle 8 m, mindestens 2 m auseinander */
export const PROBES_MIN = 3;
export const PROBES_MAX = 5;
const PROBE_SPACING_M = 8;
const PROBE_MIN_GAP_M = 2;
/** Abtastung der Abfragelinie gegen die eigenen Baukörper (m) */
const LINE_STEP_M = 0.5;
/** Abstand der Abfragelinie von den Fassadenenden (m), höchstens 30 % der Länge je Ende: eine Rasterzelle der Lärmkarte (10 m) neben der Ecke bleibt außen vor */
export const LINE_END_INSET_M = 8;
/** Zwischenspeicher je Fassadenseite und Ebenengruppe (nur beantwortete Seiten): Lebensdauer und Größe */
const SIDE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SIDE_CACHE_MAX = 5000;
const SIDE_CACHES = new WeakMap<EnvDeps['fetch'], Map<string, { at: number; v: GroupState }>>();
/** je Abrufweg ein eigener Speicher (Tests mit eingespielten Antworten bleiben voneinander getrennt) */
function sideCacheOf(deps: EnvDeps): Map<string, { at: number; v: GroupState }> {
  let m = SIDE_CACHES.get(deps.fetch);
  if (!m) SIDE_CACHES.set(deps.fetch, (m = new Map()));
  return m;
}
/** gleichzeitige Abfragen an den Dienst */
export const NOISE_CONCURRENCY = 8;
/**
 * Gesamtzeitgrenze des Lärm-Anbieters (ms), unter dem Umweltdaten-Budget der Route (routes/floorplans.ts 45 s), damit Besonnung
 * und Gefahren nicht mit verloren gehen; danach Abbruch und Teilergebnis. Zeitgrenze je identify-Versuch darunter.
 */
export const NOISE_BUDGET_MS = 30_000;
export const NOISE_REQUEST_TIMEOUT_MS = 15_000;

/**
 * UMW-L7 Eigenabschirmung, Orientierungswerte (Näherung ISO 9613-2 / VDI 2720, nicht nach DIN 4109): Hof eines geschlossenen
 * Rings, Rückseite, Stirnseite – für levelDbA (La), Lnight, Lden (Planung: Schlafräume, Wohnräume, Freisitz)
 */
export const SHIELDING_DB = Object.freeze({ hof: 20, rueckseite: 10, stirnseite: 3 });
/**
 * Pauschale Minderung nach DIN 4109-2:2018-01, 4.4.5.1 für von der maßgeblichen Lärmquelle abgewandte Seiten ohne besonderen
 * Nachweis: geschlossene Bebauung bzw. Innenhof −10 dB, offene Bebauung −5 dB; Stirnseiten sind nicht abgewandt (0 dB). Gilt für
 * detail.din (La, LPB, R′w,ges der Außenbauteile).
 */
export const DIN_SHIELDING_DB = Object.freeze({ hof: 10, rueckseite: 5, stirnseite: 0 });
/** Hofprüfung: Strahlen im Halbraum vor der Fassade, Anteil mit Treffer am eigenen Baukörper, Reichweite */
const COURT_RAYS = 25;
const COURT_SPREAD_DEG = 80;
const COURT_HIT_SHARE = 0.9;
const COURT_RANGE_M = 250;

/** Kartierungsschwellen (34. BImSchV): darunter liefert die Karte nichts; angesetzt wird die Schwelle − 1 dB */
export const MAP_THRESHOLD_DB: Readonly<Record<NoiseMetric, number>> = Object.freeze({ lden: 55, lnight: 50 });

/** UMW-L8: Zuschlag La = Lr + 3 dB; Nachtregel bei Lr,Tag − Lr,Nacht < 10 dB: La = Lr,Nacht + 10 + 3 dB; Schiene −5 dB */
export const LA_ADD_DB = 3;
export const NIGHT_RULE_DIFF_DB = 10;
export const RAIL_CORRECTION_DB = -5;
/** R′w,ges = La − 30 dB (Aufenthaltsräume in Wohnungen, DIN 4109-1 Gl. 6), mindestens 30 dB */
export const K_RAUMART_DB = 30;

const SOURCE_DE: Readonly<Record<NoiseSource, string>> = { road: 'Straße', rail: 'Schiene', air: 'Flug', industry: 'Industrie' };
const METRICS: readonly NoiseMetric[] = ['lden', 'lnight'];
const SOURCES: readonly NoiseSource[] = ['road', 'rail', 'air', 'industry'];

// ------------------------------------------------------------------------------------------------
// Klassen und Pegel
// ------------------------------------------------------------------------------------------------

export interface ParsedClass {
  metric: NoiseMetric;
  lo: number;
  /** Obergrenze der Klasse (offen: lo + 4, angesetzt) */
  hi: number;
  open: boolean;
  /** angesetzter Pegel = Klassenobergrenze */
  db: number;
}

/** `Lärmpegelklasse` des UBA-Dienstes lesen: "Lden6569", "Lnight5054", "LdenGreaterThan75", "LnightGreaterThan70". */
export function parseNoiseClass(s: unknown): ParsedClass | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  let m = /^L(den|night)(\d{2})(\d{2})$/i.exec(t);
  if (m) {
    const lo = Number(m[2]);
    const hi = Number(m[3]);
    if (!(hi >= lo)) return null;
    return { metric: m[1]!.toLowerCase() === 'den' ? 'lden' : 'lnight', lo, hi, open: false, db: hi };
  }
  m = /^L(den|night)(?:GreaterThan|Gt|>)(\d{2})$/i.exec(t);
  if (m) {
    const lo = Number(m[2]);
    return { metric: m[1]!.toLowerCase() === 'den' ? 'lden' : 'lnight', lo, hi: lo + 4, open: true, db: lo + 4 };
  }
  return null;
}

/**
 * Lärmpegelklasse eines Merkmals: früher Feld `Lärmpegelklasse`, seit Dezember 2026 liefert der UBA-Dienst sie als `category`
 * (Prüfung 17.12.2026, Dresden Leipziger Straße: alle Fassaden kamen als „nicht kartiert“ an, obwohl die Karte 60–74 dB zeigte).
 */
export function classOfFeature(f: WmsFeature): ParsedClass | null {
  const p = f.properties;
  return parseNoiseClass(p['Lärmpegelklasse']) ?? parseNoiseClass(p['category']) ?? parseNoiseClass(p['Laermpegelklasse']) ?? parseNoiseClass(p['CATEGORY']);
}

/** Quelle und Größe eines Merkmals: aus layerName (LK_BLR_road_Den …), sonst aus `source` und der Klasse. */
export function featureSource(f: WmsFeature, layerIds: readonly string[] = []): { source: NoiseSource; metric: NoiseMetric } | null {
  const m = /_(road|rail|air|ind|industry)_(Den|Night)$/i.exec(f.layer);
  if (m) {
    const s = m[1]!.toLowerCase();
    return { source: s === 'ind' || s === 'industry' ? 'industry' : (s as NoiseSource), metric: m[2]!.toLowerCase() === 'den' ? 'lden' : 'lnight' };
  }
  const byId = LAYER_BY_ID[f.layer];
  if (byId) return byId;
  const cls = classOfFeature(f);
  const src = String(f.properties['source'] ?? '').toLowerCase();
  const source: NoiseSource | null = src.includes('road') ? 'road' : src.includes('rail') ? 'rail' : src.includes('air') ? 'air' : src.includes('ind') ? 'industry' : null;
  if (cls && source) return { source, metric: cls.metric };
  if (cls && layerIds.length === 1 && LAYER_BY_ID[layerIds[0]!]) return LAYER_BY_ID[layerIds[0]!]!;
  return null;
}

/** je Quelle/Größe die höchste Klasse einer Antwort */
export type SourceLevels = Partial<Record<NoiseSource, Partial<Record<NoiseMetric, ParsedClass>>>>;

export function levelsOfFeatures(fs: readonly WmsFeature[], layerIds: readonly string[] = []): SourceLevels {
  const out: SourceLevels = {};
  for (const f of fs) {
    const cls = classOfFeature(f);
    const sm = featureSource(f, layerIds);
    if (!cls || !sm || cls.metric !== sm.metric) continue;
    const cur = (out[sm.source] ??= {});
    const prev = cur[sm.metric];
    if (!prev || cls.db > prev.db) cur[sm.metric] = cls;
  }
  return out;
}

function mergeLevels(into: SourceLevels, add: SourceLevels): void {
  for (const s of SOURCES) {
    const a = add[s];
    if (!a) continue;
    const cur = (into[s] ??= {});
    for (const m of ['lden', 'lnight'] as const) {
      const v = a[m];
      if (v && (!cur[m] || v.db > cur[m]!.db)) cur[m] = v;
    }
  }
}

/** energetische Summe (dB) */
export function energySum(dbs: readonly number[]): number | null {
  if (!dbs.length) return null;
  return 10 * Math.log10(dbs.reduce((s, d) => s + 10 ** (d / 10), 0));
}

/** Lärmpegelbereich nach DIN 4109-1:2018 Tab. 7 (I ≤ 55 … VI ≤ 80, VII darüber) */
export function lpbOfLa(la: number): Lpb {
  if (la <= 55) return 'I';
  if (la <= 60) return 'II';
  if (la <= 65) return 'III';
  if (la <= 70) return 'IV';
  if (la <= 75) return 'V';
  if (la <= 80) return 'VI';
  return 'VII';
}

/** Lärmklasse je LPB wie im Generator (rules/environment.ts LPB_CLASS): I–II ruhig, III mäßig, IV laut, V–VII sehr laut */
export function classOfLpb(l: Lpb): NoiseClass {
  return l === 'I' || l === 'II' ? 'quiet' : l === 'III' ? 'moderate' : l === 'IV' ? 'loud' : 'very_loud';
}

/** Pegel einer Seite je Quelle in dB (nach Abschirmung) */
export type SideDb = Partial<Record<NoiseSource, { lden?: number; lnight?: number; ldenClass?: string; lnightClass?: string; assumed?: NoiseMetric[] }>>;

/**
 * UMW-L8: maßgeblicher Außenlärmpegel je Quelle (Lden ≈ Lr,Tag; Schiene −5 dB), Nachtregel, energetische Summe der Quellen.
 * Gibt außerdem Lnight und Lden (je energetisch summiert, ohne Schienenabschlag) zurück.
 */
export function laOfSide(levels: SideDb): { la: number; perSource: Partial<Record<NoiseSource, number>>; lnight: number | null; lden: number | null } | null {
  const perSource: Partial<Record<NoiseSource, number>> = {};
  const las: number[] = [];
  const nights: number[] = [];
  const dens: number[] = [];
  for (const s of SOURCES) {
    const v = levels[s];
    if (!v || (v.lden === undefined && v.lnight === undefined)) continue;
    const corr = s === 'rail' ? RAIL_CORRECTION_DB : 0;
    const tag = v.lden !== undefined ? v.lden + corr : null;
    const nacht = v.lnight !== undefined ? v.lnight + corr : null;
    let la: number;
    if (tag !== null && nacht !== null) la = tag - nacht < NIGHT_RULE_DIFF_DB ? nacht + NIGHT_RULE_DIFF_DB + LA_ADD_DB : tag + LA_ADD_DB;
    else if (tag !== null) la = tag + LA_ADD_DB;
    else la = nacht! + NIGHT_RULE_DIFF_DB + LA_ADD_DB;
    perSource[s] = round1(la);
    las.push(la);
    if (v.lnight !== undefined) nights.push(v.lnight);
    if (v.lden !== undefined) dens.push(v.lden);
  }
  const la = energySum(las);
  if (la === null) return null;
  // Lnight/Lden ganzzahlig (DIN 1333): sie werden gegen ganzzahlige Orientierungswerte verglichen (UMW-L9 > 45/50/55, UMW-L11 > 65)
  const n = energySum(nights);
  const d = energySum(dens);
  return { la: round1(la), perSource, lnight: n === null ? null : Math.round(n), lden: d === null ? null : Math.round(d) };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------------------------------------
// Geometrie: Stützpunkte, Hofprüfung
// ------------------------------------------------------------------------------------------------

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;

function insidePoly(poly: readonly Point2[], p: Point2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const c = poly[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Abstand des Strahls p + t·d (t > 0) bis zur ersten Kante der Polygone; Infinity ohne Treffer */
function rayHit(p: Point2, d: Point2, polys: readonly (readonly Point2[])[]): number {
  let best = Infinity;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const e = sub(b, a);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(a, p);
      const t = cross(w, e) / den;
      const u = cross(w, d) / den;
      if (t > 1e-6 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return best;
}

const offsetPoint = (f: FacadeSegment, t: number): Point2 => ({
  x: f.a.x + (f.b.x - f.a.x) * t + f.outward.x * PROBE_OFFSET_M,
  y: f.a.y + (f.b.y - f.a.y) * t + f.outward.y * PROBE_OFFSET_M,
});

/**
 * Ersatzweg WMS (UMW-L6): 3–5 Stützpunkte vor einem Fassadenabschnitt (etwa alle 8 m, mindestens 2 m auseinander; kurze Abschnitte
 * weniger), nicht in eigenen Baukörpern – dort liegt ein Stoß, keine Fassade.
 */
export function probePoints(f: FacadeSegment, own: readonly (readonly Point2[])[]): Point2[] {
  const len = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
  if (len < 1) return [];
  const span = 0.8 * len;
  const fit = Math.max(1, Math.floor(span / PROBE_MIN_GAP_M) + 1);
  const n = Math.min(fit, Math.max(PROBES_MIN, Math.min(PROBES_MAX, Math.round(len / PROBE_SPACING_M) + 1)));
  const out: Point2[] = [];
  for (let i = 0; i < n; i++) {
    // wie die Abfragelinie von den Ecken eingerückt (die Klasse der Nachbarseite greift um die Ecke)
    const ins = Math.min(0.3, Math.max(LINE_END_INSET_M / len, 0.1));
    const p = offsetPoint(f, n === 1 ? 0.5 : ins + ((1 - 2 * ins) * i) / (n - 1));
    if (own.some((poly) => insidePoly(poly, p))) continue;
    out.push(p);
  }
  return out;
}

/**
 * Abfragelinie (UMW-L6): die Linie 3 m vor dem Abschnitt, ohne die Teile in eigenen Baukörpern (Stoß, Innenecke) – je
 * zusammenhängendem freien Stück ein Linienzug [Anfang, Ende]. Leer, wenn nichts frei liegt.
 */
export function probeLine(f: FacadeSegment, own: readonly (readonly Point2[])[]): [Point2, Point2][] {
  const len = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
  if (len < 1) return [];
  // Enden eingerückt (Nutzer 18.12.2026, Leipziger 1: Nord- und Westfassade so laut wie die Straßenseite): Die Karte rastert mit 10 m;
  // die laute Klasse der Straßenseite greift um die Gebäudeecke herum. Die Seite nimmt die lauteste Klasse auf ihrer Linie – reichte die
  // Linie bis an die Ecke, bekam jede Rückseite die Straßenklasse, und die Abschirmung entfiel („gleiche Klasse = eigene Quelle“)
  const inset = Math.min(0.3, Math.max(LINE_END_INSET_M / len, 0.15));
  const n = Math.max(2, Math.ceil(len / LINE_STEP_M));
  const runs: [Point2, Point2][] = [];
  let first: Point2 | null = null;
  let last: Point2 | null = null;
  for (let i = 0; i <= n; i++) {
    const t = inset + ((1 - 2 * inset) * i) / n;
    const p = offsetPoint(f, t);
    const free = !own.some((poly) => insidePoly(poly, p));
    if (free) {
      first ??= p;
      last = p;
    }
    if ((!free || i === n) && first && last) {
      if (Math.hypot(last.x - first.x, last.y - first.y) >= LINE_STEP_M) runs.push([first, last]);
      first = null;
      last = null;
    }
  }
  return runs;
}

function distToSeg(p: Point2, a: Point2, b: Point2): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
}

/**
 * Stirnseite an einem anderen Block (Stoß, wie host/adapter blocksOfBuilding partyEnds): ihre Mitte – der Endpunkt der Mittellinie –
 * fällt mit einer Stirnseitenmitte eines anderen Blocks zusammen oder liegt auf dessen Längsseite (≤ 0,5 m). Keine Fassade.
 */
export function isJointEnd(f: FacadeSegment, all: readonly FacadeSegment[]): boolean {
  if (f.side !== 'start' && f.side !== 'end') return false;
  const m = { x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 };
  return all.some((g) => {
    if (g.blockIndex === f.blockIndex) return false;
    if (g.side === 'start' || g.side === 'end') return Math.hypot((g.a.x + g.b.x) / 2 - m.x, (g.a.y + g.b.y) / 2 - m.y) <= 0.5;
    return distToSeg(m, g.a, g.b) <= 0.5;
  });
}

/**
 * UMW-L7: Hofseite eines geschlossenen Rings – fast alle Strahlen im Halbraum vor der Fassade treffen den eigenen Baukörper
 * (die Außennormale zeigt ins Innere des Rings). Offene Höfe (U, L) gelten nicht als Hof.
 */
export function isCourtFacade(f: FacadeSegment, p: Point2, own: readonly (readonly Point2[])[]): boolean {
  const base = Math.atan2(f.outward.y, f.outward.x);
  let hits = 0;
  for (let i = 0; i < COURT_RAYS; i++) {
    const a = base + (((i / (COURT_RAYS - 1)) * 2 - 1) * COURT_SPREAD_DEG * Math.PI) / 180;
    if (rayHit(p, { x: Math.cos(a), y: Math.sin(a) }, own) <= COURT_RANGE_M) hits++;
  }
  return hits / COURT_RAYS >= COURT_HIT_SHARE;
}

// ------------------------------------------------------------------------------------------------
// Anbieter
// ------------------------------------------------------------------------------------------------

type Kind = 'exposed' | 'hof';

/** Ein Fassadenabschnitt mit Abfragelinie und Ersatz-Stützpunkten */
interface FacadeProbe {
  f: FacadeSegment;
  kind: Kind;
  line: [Point2, Point2][];
  points: Point2[];
}

/** Antwortstand einer Ebenengruppe an einer Seite */
type GroupState = { state: 'ok'; levels: SourceLevels; empty: boolean; via: 'linie' | 'punkte' } | { state: 'fail'; reason: string; aborted: boolean };

interface Side {
  block: number;
  side: FacadeSide;
  kind: Kind;
  probes: FacadeProbe[];
  groups: Partial<Record<NoiseLayerGroup['id'], GroupState>>;
  /** Kartenwerte (Maximum über die Gruppen), nur bei vollständiger Antwort */
  map: SourceLevels;
  mapped: boolean;
}

export interface NoiseOptions {
  /** gleichzeitige Abfragen (Standard NOISE_CONCURRENCY) */
  concurrency?: number;
  /** Wiederholungen je Abfrage (Standard 1) */
  retries?: number;
  /** Gesamtzeitgrenze (ms), Standard NOISE_BUDGET_MS */
  budgetMs?: number;
  /** Zeitgrenze je Versuch (ms), Standard min(deps.timeoutMs, NOISE_REQUEST_TIMEOUT_MS) */
  requestTimeoutMs?: number;
  /** Abbruch von außen */
  signal?: AbortSignal;
}

const sideKey = (b: number, s: FacadeSide) => `${b}:${s}`;
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 160);
const isAbort = (e: unknown) => e instanceof WmsQueryError && e.reason === 'aborted';

/** Seite vollständig abgefragt: Ballungsraum-Gruppe mit Treffern, oder ohne Treffer und Hauptverkehrs-Gruppe beantwortet */
function complete(s: Side): boolean {
  const blr = s.groups['uba-lk-ballungsraum'];
  if (blr?.state !== 'ok') return false;
  if (!blr.empty) return true;
  return s.groups['uba-lk-hauptverkehr']?.state === 'ok';
}

/**
 * UMW-L7: Pegel einer Seite je Quelle nach Abschirmung. Hof: Außenseite(n) desselben Blocks − cut.hof (Kartenwerte im Hof nie);
 * Rückseite/Stirnseite: zeigt die Karte hier eine niedrigere Klasse (oder nichts) als an der zugewandten Seite, stammt der Wert von
 * dort – der Neubau schirmt ab (min(eigener Wert, zugewandte − cut)); gleiche oder höhere Klasse = eigene Quelle auf dieser Seite,
 * der Kartenwert bleibt (konservativ; Abweichung vom Konzept, das die Minderung immer ansetzt – die Karte kann eine eigene Quelle
 * hinter dem Neubau nicht von der abgeschirmten unterscheiden).
 */
function shieldedLevels(
  s: Side,
  refs: { hof: readonly Side[]; peers: readonly Side[] },
  cut: { hof: number; rueckseite: number; stirnseite: number },
): { levels: SideDb; shielding: { kind: 'hof' | 'rueckseite' | 'stirnseite'; db: number } | null } {
  const levels: SideDb = {};
  let shielding: { kind: 'hof' | 'rueckseite' | 'stirnseite'; db: number } | null = null;
  if (s.kind === 'hof') {
    for (const src of SOURCES) {
      for (const m of METRICS) {
        const ref = maxOver(refs.hof, src, m);
        if (ref !== undefined) (levels[src] ??= {})[m] = ref - cut.hof;
      }
    }
    shielding = { kind: 'hof', db: -cut.hof };
  } else {
    const long = s.side === 'left' || s.side === 'right';
    const c = long ? cut.rueckseite : cut.stirnseite;
    for (const src of SOURCES) {
      for (const m of METRICS) {
        const own0 = dbOf(s.map, src, m);
        const front = maxOver(refs.peers, src, m);
        let v = own0;
        if (front !== undefined && (own0 === undefined || own0 < front)) {
          v = Math.min(own0 ?? MAP_THRESHOLD_DB[m] - 1, front - c);
          shielding = { kind: long ? 'rueckseite' : 'stirnseite', db: -c };
        }
        if (v !== undefined) {
          const e = (levels[src] ??= {});
          e[m] = v;
          const cls = s.map[src]?.[m];
          if (cls && v === own0) e[m === 'lden' ? 'ldenClass' : 'lnightClass'] = cls.open ? `≥ ${cls.lo}` : `${cls.lo}–${cls.hi}`;
        }
      }
    }
  }
  // unter der Kartierungsschwelle (nur eine Größe kartiert): Schwelle − 1 dB ansetzen
  for (const src of SOURCES) {
    const e = levels[src];
    if (!e) continue;
    for (const m of METRICS) {
      if (e[m] === undefined) {
        e[m] = MAP_THRESHOLD_DB[m] - 1;
        (e.assumed ??= []).push(m);
      }
    }
  }
  return { levels, shielding };
}

const dbOf = (lv: SourceLevels, s: NoiseSource, m: NoiseMetric) => lv[s]?.[m]?.db;
function maxOver(list: readonly Side[], s: NoiseSource, m: NoiseMetric): number | undefined {
  let best: number | undefined;
  for (const x of list) {
    const v = dbOf(x.map, s, m);
    if (v !== undefined && (best === undefined || v > best)) best = v;
  }
  return best;
}

const SHIELD_DE = { hof: 'Hofseite', rueckseite: 'Rückseite', stirnseite: 'Stirnseite' } as const;

/** Lage des Standorts zur Kartierung: Ballungsraum (Straßenlärm flächig kartiert), außerhalb (nur Hauptlärmquellen), unbekannt */
export interface NoiseCoverageInfo {
  coverage: NoiseMapStatus['coverage'];
  agglomeration?: string;
}

/** Antwort der Ebene Ballungsraeume_BZ lesen: Ballungsraum mit kartiertem Straßenlärm, sonst „nur Hauptlärmquellen“ */
export function coverageOfFeatures(fs: readonly WmsFeature[]): NoiseCoverageInfo {
  for (const f of fs) {
    const src = String(f.properties['applicableSource'] ?? '');
    if (!/agglomerationRoad\b/i.test(src)) continue;
    const name = String(f.properties['agglomerationName_localName'] ?? f.properties['agglomerationName_nameEng'] ?? '').trim();
    return { coverage: 'agglomeration', ...(name && name.length <= 60 ? { agglomeration: name } : {}) };
  }
  return { coverage: 'major-sources' };
}

const BELOW_DE = `unter ${MAP_THRESHOLD_DB.lden} dB Lden / ${MAP_THRESHOLD_DB.lnight} dB Lnight`;

/**
 * Wert einer Fassadenseite, an der die beantwortete Lärmkarte nichts zeigt (Nutzer 17.11.2026): der Kartenwert „unter der
 * Kartierungsschwelle“. Klasse „ruhig“ ohne Pegelangabe – die Karte nennt unter der Schwelle keinen Pegel, und ein angesetzter Wert
 * (z. B. 54/49 dB → La 62 dB, Lärmpegelbereich III „mäßig“) wäre eine Annahme, die der Generator als lärmbelastet läse. Die Klasse
 * allein liest der Generator als ruhig (noiseClassOfLevel), die Teilung als „nicht laut“ (sleepNoiseLevel 'ok'). Herkunft ≤ 200
 * Zeichen (der Generator-Host verwirft längere Texte).
 */
export function belowThresholdNoise(kind: 'exposed' | 'hof', cov: NoiseCoverageInfo, extra: Record<string, unknown> = {}): SideNoise {
  const where = kind === 'hof' ? 'Hofseite, an den Außenfassaden nichts kartiert' : 'nicht kartiert';
  const source_de =
    cov.coverage === 'agglomeration'
      ? `Lärmkarte UBA 2022: ${where} – ${BELOW_DE} (Ballungsraum${cov.agglomeration ? ` ${cov.agglomeration}` : ''}, Straßenlärm flächig kartiert)`
      : `Lärmkarte UBA 2022: ${where} – laut Karte ${BELOW_DE}; außerhalb der Ballungsräume sind nur Hauptverkehrsstraßen erfasst`;
  return {
    class: 'quiet',
    source_de,
    detail: {
      kind,
      unmapped: true,
      belowThresholdDb: { ...MAP_THRESHOLD_DB },
      coverage: cov.coverage,
      ...(cov.agglomeration ? { agglomeration: cov.agglomeration } : {}),
      basis_de: 'Kartenwert unter der Kartierungsschwelle der 34. BImSchV (kein Pegel in der Karte); keine angenommene laute Straße',
      note_de: 'orientierend, ersetzt kein Gutachten',
      ...extra,
    },
  };
}

export type NoiseResult = ProviderResult<BlockEnvironment[]> & { noise?: NoiseMapStatus };

export async function noiseForFacades(q: EnvQuery, deps: EnvDeps, opts: NoiseOptions = {}): Promise<NoiseResult> {
  const own = q.footprints;
  const sides = new Map<string, Side>();
  for (const f of q.facades) {
    if (isJointEnd(f, q.facades)) continue;
    const points = probePoints(f, own);
    const line = probeLine(f, own);
    if (!points.length && !line.length) continue;
    const mid = points[Math.floor(points.length / 2)] ?? line[0]![0];
    const kind: Kind = isCourtFacade(f, mid, own) ? 'hof' : 'exposed';
    const k = sideKey(f.blockIndex, f.side);
    const s = sides.get(k) ?? { block: f.blockIndex, side: f.side, kind: 'hof' as Kind, probes: [], groups: {}, map: {}, mapped: false };
    s.probes.push({ f, kind, line, points });
    // Hof nur, wenn alle Abschnitte der Seite Hof sind
    if (kind === 'exposed') s.kind = 'exposed';
    sides.set(k, s);
  }
  const all = [...sides.values()].sort((a, b) => a.block - b.block || (a.side < b.side ? -1 : 1));
  const exposed = all.filter((s) => s.kind === 'exposed');
  if (!exposed.length) return { sources: [], notes_de: all.length ? ['Lärm: keine Außenfassade für die Lärmkarte (nur Hofseiten).'] : [] };

  // Gesamtzeitgrenze: danach werden offene Abfragen abgebrochen (Teilergebnis)
  const ac = new AbortController();
  const budget = opts.budgetMs ?? NOISE_BUDGET_MS;
  const timer = setTimeout(() => ac.abort(), budget);
  timer.unref?.();
  const onOuter = () => ac.abort();
  opts.signal?.addEventListener('abort', onOuter, { once: true });
  const qo = { retries: opts.retries ?? 1, timeoutMs: Math.min(deps.timeoutMs, opts.requestTimeoutMs ?? NOISE_REQUEST_TIMEOUT_MS), signal: ac.signal };
  const limit = opts.concurrency ?? NOISE_CONCURRENCY;
  const stats = new Map<string, { asked: number; failed: number; fallback: number; reason: string }>();
  const stat = (g: NoiseLayerGroup) => stats.get(g.id) ?? (stats.set(g.id, { asked: 0, failed: 0, fallback: 0, reason: '' }), stats.get(g.id)!);

  /** eine Gruppe an den Seiten abfragen: identify-Linie je Seite, bei Fehler WMS-Punkte je Abschnitt */
  const sideCache = sideCacheOf(deps);
  const runGroup = async (g: NoiseLayerGroup, all: readonly Side[]) => {
    const st = stat(g);
    st.asked += all.length;
    // beantwortete Seiten aus dem Zwischenspeicher (Laufzeit 14.12.2026): die Lärmkarte ist fest (EU-Kartierung 2022); gefragt werden nur
    // Seiten ohne gespeicherte Antwort. Bei langsamem Dienst lief jede Berechnung bis in die Gesamtzeitgrenze, und weil die Antwort damit
    // unvollständig blieb, wurde nichts gespeichert – jede Grundrissberechnung wartete erneut 30 s
    const now = Date.now();
    const keyOf = (s: Side): string | null => {
      const ps = s.probes.filter((p) => p.kind === 'exposed').flatMap((p) => p.line).map(([a, b]) => [localToLonLat(a, q.ref), localToLonLat(b, q.ref)]);
      return ps.length ? `${g.id}|${ps.flat().map((c) => c.map((v) => v.toFixed(6)).join(',')).join(';')}` : null;
    };
    const keys = new Map(all.map((s) => [s, keyOf(s)]));
    const list: Side[] = [];
    for (const s of all) {
      const k = keys.get(s);
      const hit = k ? sideCache.get(k) : undefined;
      if (hit && now - hit.at < SIDE_CACHE_TTL_MS) s.groups[g.id] = hit.v;
      else list.push(s);
    }
    const remember = () => {
      for (const s of list) {
        const k = keys.get(s);
        const v = s.groups[g.id];
        if (!k || v?.state !== 'ok') continue;
        if (sideCache.size >= SIDE_CACHE_MAX) sideCache.delete(sideCache.keys().next().value!);
        sideCache.set(k, { at: Date.now(), v });
      }
    };
    if (!list.length) return;
    try {
      await queryGroup(g, list, st);
    } finally {
      remember();
    }
  };
  const queryGroup = async (g: NoiseLayerGroup, list: readonly Side[], st: ReturnType<typeof stat>) => {
    const lineTasks = list.map((s) => async (): Promise<GroupState> => {
      const paths = s.probes.filter((p) => p.kind === 'exposed').flatMap((p) => p.line).map(([a, b]) => [localToLonLat(a, q.ref), localToLonLat(b, q.ref)]);
      if (!paths.length) throw new WmsQueryError('keine freie Abfragelinie', 'parse');
      const fs = await arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: g.restLayers, geometry: { paths } }, qo);
      const levels = levelsOfFeatures(fs, g.restLayers);
      return { state: 'ok', levels, empty: !SOURCES.some((x) => levels[x]), via: 'linie' };
    });
    const lines = await settleLimited(lineTasks, limit);
    // Ersatzweg: WMS-Punkte an Seiten, deren identify gescheitert ist (nicht nach Abbruch)
    const retry: { s: Side; lineReason: string }[] = [];
    lines.forEach((r, i) => {
      const s = list[i]!;
      if (r.status === 'fulfilled') s.groups[g.id] = r.value;
      else if (isAbort(r.reason)) s.groups[g.id] = { state: 'fail', reason: errText(r.reason), aborted: true };
      else retry.push({ s, lineReason: errText(r.reason) });
    });
    if (!retry.length) return;
    st.fallback += retry.length;
    const asks = retry.flatMap(({ s }) => s.probes.filter((p) => p.kind === 'exposed').flatMap((p) => p.points.map((at) => ({ s, at }))));
    const pts = await settleLimited(
      asks.map((a) => () => wmsGetFeatureInfo(deps, { url: UBA_NOISE_WMS, layers: g.wmsLayers, at: localToLonLat(a.at, q.ref), featureCount: 5 }, qo)),
      limit,
    );
    for (const { s, lineReason } of retry) {
      const mine = asks.map((a, i) => [a, pts[i]!] as const).filter(([a]) => a.s === s);
      const bad = mine.find(([, r]) => r.status === 'rejected');
      if (!mine.length || bad) {
        const reason = bad ? errText((bad[1] as PromiseRejectedResult).reason) : lineReason;
        s.groups[g.id] = { state: 'fail', reason: `${lineReason}; Ersatz WMS: ${reason}`, aborted: !!bad && isAbort((bad[1] as PromiseRejectedResult).reason) };
        continue;
      }
      const levels: SourceLevels = {};
      for (const [, r] of mine) mergeLevels(levels, levelsOfFeatures((r as PromiseFulfilledResult<WmsFeature[]>).value, g.wmsLayers));
      s.groups[g.id] = { state: 'ok', levels, empty: !SOURCES.some((x) => levels[x]), via: 'punkte' };
    }
  };

  // Lage zur Kartierung (nur für den Hinweistext): ein Punkt in der Mitte der Fassaden gegen die Ballungsraum-Flächen; ohne Antwort
  // „unbekannt“ (kein Grund, die Lärmwerte zu verwerfen)
  let cov: NoiseCoverageInfo = { coverage: 'unknown' };
  const mids = exposed.flatMap((s) => s.probes.map((p) => ({ x: (p.f.a.x + p.f.b.x) / 2, y: (p.f.a.y + p.f.b.y) / 2 })));
  const centre = { x: mids.reduce((a, p) => a + p.x, 0) / mids.length, y: mids.reduce((a, p) => a + p.y, 0) / mids.length };
  const covTask = arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: [AGGLOMERATION_LAYER], geometry: { point: localToLonLat(centre, q.ref) } }, qo).then(
    (fs) => { cov = coverageOfFeatures(fs); },
    () => undefined,
  );

  try {
    const [blr, hlq] = NOISE_LAYER_GROUPS;
    await Promise.all([runGroup(blr, exposed), covTask]);
    // Hauptverkehrs-Ebenen nur an Seiten ohne Ballungsraum-Treffer (außerhalb der Ballungsräume)
    const outside = exposed.filter((s) => { const x = s.groups[blr.id]; return x?.state === 'ok' && x.empty; });
    if (outside.length && !ac.signal.aborted) await runGroup(hlq, outside);
    else for (const s of outside) s.groups[hlq.id] = { state: 'fail', reason: 'abgebrochen (Gesamtzeitgrenze)', aborted: true };
    // ohne Antwort der Ballungsraum-Ebenen bleibt offen, ob die Hauptverkehrs-Ebenen nötig wären: als nicht abgefragt melden
    const unknown = exposed.filter((s) => s.groups[blr.id]?.state === 'fail');
    if (unknown.length) stat(hlq).asked += unknown.length;
    for (const s of unknown) s.groups[hlq.id] = { state: 'fail', reason: 'nicht abgefragt (Ballungsraum-Ebenen ohne Antwort)', aborted: false };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onOuter);
  }
  const timedOut = ac.signal.aborted;

  for (const s of exposed) {
    for (const g of NOISE_LAYER_GROUPS) {
      const x = s.groups[g.id];
      if (x?.state === 'fail') {
        const st = stat(g);
        st.failed++;
        st.reason ||= x.reason;
      }
    }
    if (!complete(s)) continue;
    s.mapped = true;
    for (const g of NOISE_LAYER_GROUPS) {
      const x = s.groups[g.id];
      if (x?.state === 'ok') mergeLevels(s.map, x.levels);
    }
  }

  const sources: EnvSource[] = NOISE_LAYER_GROUPS.map((g) => {
    const st = stats.get(g.id) ?? { asked: 0, failed: 0, fallback: 0, reason: '' };
    const ok = st.failed === 0;
    return {
      id: g.id,
      name_de: `${g.name_de}, ${UBA_NOISE_REST} (identify; ersatzweise WMS ${UBA_NOISE_WMS})`,
      attribution: UBA_NOISE_ATTRIBUTION,
      ok,
      ...(ok
        ? {}
        : { reason_de: `${st.failed} von ${st.asked} Fassadenseiten ohne Ergebnis (${st.reason})${st.failed === st.asked ? ' – Dienst nicht erreichbar, Rückfall auf die Annahme (Straße laut bzw. Angabe von Hand)' : ''}` }),
    };
  });

  const notes_de: string[] = [];
  const usable = exposed.filter((s) => s.mapped);
  if (timedOut) notes_de.push(`Lärm: Zeitgrenze ${Math.round(budget / 1000)} s erreicht – offene Kartenabfragen abgebrochen (Teilergebnis).`);
  if (usable.length < exposed.length) {
    notes_de.push(
      usable.length
        ? `Lärm: ${exposed.length - usable.length} von ${exposed.length} Außenfassaden ohne vollständige Kartenabfrage – dort gilt als Rückfall die Annahme (Straße laut bzw. Angabe von Hand).`
        : 'Lärm: Lärmkarte nicht abrufbar – Rückfall auf die Annahme (Straße laut bzw. Angabe von Hand).',
    );
  }
  // Treffer der Ballungsraum-Ebenen belegen den Ballungsraum auch ohne Antwort der Flächenabfrage
  if (cov.coverage !== 'agglomeration' && usable.some((s) => { const x = s.groups['uba-lk-ballungsraum']; return x?.state === 'ok' && !x.empty; })) cov = { coverage: 'agglomeration' };

  // Hofseiten ohne Bezugswert sind nur dann „unter der Schwelle“, wenn alle Außenfassaden beantwortet sind (sonst unbekannt)
  const allAnswered = usable.length === exposed.length;
  const blocks = new Map<number, BlockEnvironment>();
  let below = 0;
  for (const s of all) {
    if (s.kind === 'exposed' && !s.mapped) continue;
    // Bezug (zugewandte Fassade): Hof – die Außenseiten desselben Blocks (der Block schirmt seinen Hof ab), ohne sie die lauteste
    // Außenfassade des Gebäudes; Rückseite – die andere Längsseite; Stirnseite – die Längsseiten des Blocks
    const sameBlock = usable.filter((x) => x.block === s.block && x !== s);
    const sameMapped = sameBlock.filter((x) => SOURCES.some((src) => x.map[src]));
    const hofRefs = sameMapped.length ? sameMapped : usable;
    const peers = sameBlock.filter((x) => x.side === 'left' || x.side === 'right');
    const refs = { hof: hofRefs, peers };
    const orient = shieldedLevels(s, refs, SHIELDING_DB);
    const din = shieldedLevels(s, refs, DIN_SHIELDING_DB);
    const la = laOfSide(orient.levels);
    const laDin = laOfSide(din.levels);
    const via = [...new Set(NOISE_LAYER_GROUPS.map((g) => s.groups[g.id]).filter((x): x is Extract<GroupState, { state: 'ok' }> => x?.state === 'ok').map((x) => x.via))];
    const abfrage = s.kind === 'hof' ? 'keine (Hofseite)' : via.join('+');
    let value: SideNoise;
    if (!la || !laDin) {
      // nichts kartiert, auch kein Bezugswert: der Kartenwert „unter der Kartierungsschwelle“ – keine angenommene laute Straße
      if (s.kind === 'hof' && !allAnswered) continue;
      value = belowThresholdNoise(s.kind, cov, { abfrage, segments: s.probes.length });
      if (s.kind === 'exposed') below++;
    } else {
      const lpb = lpbOfLa(la.la);
      const lpbDin = lpbOfLa(laDin.la);
      const rwGesDin = Math.max(K_RAUMART_DB, Math.ceil(laDin.la - K_RAUMART_DB));
      const parts = SOURCES.filter((src) => orient.levels[src]).map((src) => `${SOURCE_DE[src]} Lden ${fmt(orient.levels[src]!.lden!)}/Lnight ${fmt(orient.levels[src]!.lnight!)}`);
      const sh = orient.shielding;
      const refDe = s.kind === 'hof' ? (sameMapped.length ? 'Außenseite desselben Blocks' : 'lauteste Außenfassade des Gebäudes') : sh?.kind === 'rueckseite' ? 'gegenüberliegende Längsseite' : 'lauteste Längsseite des Blocks';
      const shDe = sh ? `, ${SHIELD_DE[sh.kind]} ${sh.db} dB (Näherung ISO 9613-2)` : '';
      const dinDe = sh ? `; nach DIN 4109-2 4.4.5.1 pauschal ${din.shielding?.db ?? 0} dB: La ${fmt(laDin.la)} dB, LPB ${lpbDin}, R′w,ges ${rwGesDin} dB` : `; R′w,ges ${rwGesDin} dB`;
      value = {
        levelDbA: la.la,
        ...(la.lnight !== null ? { levelNightDbA: la.lnight } : {}),
        ...(la.lden !== null ? { levelDenDbA: la.lden } : {}),
        lpb,
        class: classOfLpb(lpb),
        source_de: `Lärmkarte UBA 2022: ${parts.join(', ')}${shDe}; La ${fmt(la.la)} dB (LPB ${lpb}, orientierend, nicht nach DIN 4109)${dinDe}`,
        detail: {
          kind: s.kind,
          sources: orient.levels,
          laPerSource: la.perSource,
          la: la.la,
          lnight: la.lnight,
          lden: la.lden,
          lpb,
          basis_de: 'Orientierungswerte (Planung): Abschirmung genähert nach ISO 9613-2, nicht nach DIN 4109',
          shielding: sh ? { ...sh, ref_de: refDe } : null,
          din: {
            la: laDin.la,
            lpb: lpbDin,
            rwGesDb: rwGesDin,
            minderungDb: din.shielding?.db ?? 0,
            hinweis_de: 'pauschale Minderung abgewandter Seiten nach DIN 4109-2:2018-01, 4.4.5.1; EU-Lärmkarten sind nach 4.4.5.2 zur Ermittlung von La nicht heranzuziehen – Schallgutachten nötig',
          },
          abfrage,
          segments: s.probes.length,
          note_de: 'orientierend, ersetzt kein Gutachten',
        },
      };
    }
    const be = blocks.get(s.block) ?? { blockIndex: s.block, sideNoise: {} };
    be.sideNoise![s.side] = value;
    blocks.set(s.block, be);
  }
  if (below) {
    notes_de.push(
      `Lärm: an ${below} von ${exposed.length} Außenfassaden zeigt die Lärmkarte nichts – dort gilt der Kartenwert unter der Kartierungsschwelle (Lden < ${MAP_THRESHOLD_DB.lden} dB, Lnight < ${MAP_THRESHOLD_DB.lnight} dB), keine angenommene laute Straße.`,
    );
    if (cov.coverage !== 'agglomeration') {
      notes_de.push(
        `Lärm: ${cov.coverage === 'major-sources' ? 'Der Standort liegt außerhalb der kartierten Ballungsräume' : 'Ob der Standort in einem kartierten Ballungsraum liegt, ließ sich nicht abfragen'} – außerhalb der Ballungsräume erfasst die Lärmkarte nur Hauptverkehrsstraßen (über 3 Mio. Kfz/Jahr), Haupteisenbahnstrecken und Großflughäfen; eine nicht kartierte Straße kann lauter sein.`,
      );
    }
  }
  notes_de.push(NOISE_DISCLAIMER_DE);
  const value = [...blocks.values()].sort((a, b) => a.blockIndex - b.blockIndex);
  const noise: NoiseMapStatus = {
    state: allAnswered ? 'map' : usable.length ? 'partial' : 'unavailable',
    coverage: cov.coverage,
    ...(cov.agglomeration ? { agglomeration: cov.agglomeration } : {}),
    facades: exposed.length,
    answered: usable.length,
    belowThreshold: below,
  };
  return { ...(value.length ? { value } : {}), sources, notes_de, noise };
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString('de-DE');
