// Eignungsprofil (Dok. 60, Stufe 1): reine Berechnung aus vorhandenen Daten – Standort-Plan (Wege, Ziele, Grünanteil), Umweltdaten am
// Grundstück (Lärmkarte, Gefahrendienste, siteEnvironment.ts) und Standortanalyse (Schutzgebiete, Denkmal, Rückfall Hochwasser).
// Keine Abfragen, keine Datenbank – testbar mit Fixtures (test/suitability.test.ts).
//
// Regeln (Konzept §3):
// - Jedes Kriterium hat eine feste Kurve (Stützpunkte, stückweise linear) bzw. Klassennoten – die Tabelle PROFILES unten ist die
//   einzige Stelle, an der Gewichte und Kurven stehen (Anhang A des Konzepts gibt sie wieder).
// - Fehlende Daten werden aus der Gewichtung genommen und benannt; Datenbasis = gewichteter Anteil der Kriterien mit Daten.
//   Unter 70 % ist die Teilnote „vorläufig“.
// - Ausschlussgründe werden nicht verrechnet (die Teilnote zählt den Befund wie jeden anderen Wert), sondern sperren die Gesamtnote,
//   bis sie als geprüft markiert sind. Fehlt ein Kriterium, das Ausschlussgrund sein kann (Hochwasser, Störfall, Denkmal, Altlasten),
//   gibt es ebenfalls keine Gesamtnote („nicht bewertbar: … fehlt“), bis jemand die Prüfung bestätigt.
import type { EnvSource, SiteHazards } from '../environment/types.js';
import type { SiteMap } from './mapTypes.js';
import type { Planning, PlanningHit, PoiCategory } from './types.js';
import {
  SUITABILITY_PROFILE_IDS,
  type CriterionId,
  type CriterionSource,
  type CriterionUnit,
  type MissingReason,
  type SubAreaId,
  type SuitabilityBlock,
  type SuitabilityCriterion,
  type SuitabilityProfile,
  type SuitabilityProfileId,
  type SuitabilitySubArea,
} from './suitabilityTypes.js';

export * from './suitabilityTypes.js';

/* ------------------------------------------------------------------ */
/* Kurven und Gewichte                                                */
/* ------------------------------------------------------------------ */

export type Curve = readonly (readonly [number, number])[];

/** Kriterium eines Profils: Gewicht im Teilbereich und Kurve (Werte in der Einheit des Kriteriums) */
export interface CriterionDef {
  id: CriterionId;
  weight: number;
  curve?: Curve;
}

export interface ProfileDef {
  /** Gewichte der Teilbereiche in der Gesamtnote (Summe 100) */
  weights: Record<Exclude<SubAreaId, 'planning'>, number>;
  location: CriterionDef[];
  environment: CriterionDef[];
  risks: CriterionDef[];
}

/** Datenbasis, ab der eine Teilnote nicht mehr vorläufig ist */
export const MIN_DATA_BASIS = 0.7;
/** Gehweg für „Nahversorgung im 10-Minuten-Gebiet“ (m, 4,8 km/h) */
export const SUPPLY_WALK_M = 800;
/** Störfall: unterhalb dieses Abstands liegt das Grundstück in jedem Achtungsabstand nach KAS-18 (Klasse I = 200 m) */
export const SEVESO_EXCLUSION_M = 200;

/** Klassennoten (Risiken): Befunde mit Note 0 und Ausschlusskennzeichen sind Ausschlussgründe */
export const CLASS_SCORES = {
  flood: { designated: 0, 'hq100-open': 0, hq100: 15, extreme: 60, none: 100 },
  nature: { nsg: 0, natura2000: 40, none: 100 },
  water_protection: { 'zone-1-2': 0, 'zone-unknown': 0, 'zone-3': 50, none: 100 },
  monument: { monument: 0, area: 50, none: 100 },
} as const satisfies Partial<Record<CriterionId, Record<string, number>>>;
/** Klassen, die Ausschlussgrund sind (Konzept §3.3) */
export const EXCLUSION_CLASSES: Partial<Record<CriterionId, readonly string[]>> = {
  flood: ['designated', 'hq100-open'],
  nature: ['nsg'],
  water_protection: ['zone-1-2', 'zone-unknown'],
  monument: ['monument'],
};
/** Kriterien, deren Fehlen die Gesamtnote sperrt (sie können Ausschlussgrund sein) */
export const EXCLUSION_CAPABLE_MISSING: readonly CriterionId[] = ['flood', 'seveso', 'monument', 'contamination'];
/** Radonvorsorgegebiet: Note höchstens */
export const RADON_PRECAUTION_MAX = 40;

const RISKS: CriterionDef[] = [
  { id: 'flood', weight: 30 },
  { id: 'heavy_rain', weight: 15, curve: [[0.1, 100], [0.3, 80], [0.5, 50], [1, 15], [2, 0]] },
  { id: 'radon', weight: 10, curve: [[20, 100], [44, 70], [100, 20]] },
  { id: 'seveso', weight: 15, curve: [[SEVESO_EXCLUSION_M, 0], [1500, 100]] },
  { id: 'nature', weight: 10 },
  { id: 'water_protection', weight: 5 },
  { id: 'monument', weight: 10 },
  { id: 'contamination', weight: 5 },
];

/** Lärm Familie/Senioren: Lden und Lnight in dB(A); unter der Kartierungsschwelle (55 / 50) volle Note */
const LDEN_STRICT: Curve = [[55, 100], [60, 75], [65, 45], [70, 20], [75, 0]];
const LNIGHT_STRICT: Curve = [[50, 100], [55, 70], [60, 40], [65, 15], [70, 0]];

export const PROFILES: Record<SuitabilityProfileId, ProfileDef> = {
  family: {
    weights: { location: 40, environment: 35, risks: 25 },
    location: [
      { id: 'kita', weight: 20, curve: [[400, 100], [1200, 0]] },
      { id: 'primary_school', weight: 20, curve: [[600, 100], [1500, 0]] },
      { id: 'playground', weight: 10, curve: [[250, 100], [800, 0]] },
      { id: 'park', weight: 15, curve: [[300, 100], [1200, 0]] },
      { id: 'supermarket', weight: 15, curve: [[500, 100], [1500, 0]] },
      { id: 'stop', weight: 15, curve: [[300, 100], [1000, 0]] },
      { id: 'gp', weight: 5, curve: [[600, 100], [2000, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 30, curve: LDEN_STRICT },
      { id: 'noise_lnight', weight: 35, curve: LNIGHT_STRICT },
      { id: 'green_share', weight: 35, curve: [[0.05, 0], [0.3, 100]] },
    ],
    risks: RISKS,
  },
  compact: {
    weights: { location: 55, environment: 20, risks: 25 },
    location: [
      { id: 'stop', weight: 25, curve: [[200, 100], [800, 0]] },
      { id: 'rail_tram', weight: 20, curve: [[400, 100], [1500, 0]] },
      { id: 'supermarket', weight: 20, curve: [[400, 100], [1200, 0]] },
      { id: 'supply_mix', weight: 15, curve: [[0, 0], [6, 100]] },
      { id: 'culture', weight: 10, curve: [[800, 100], [2000, 0]] },
      { id: 'carsharing', weight: 10, curve: [[300, 100], [1000, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 35, curve: [[55, 100], [65, 70], [75, 20], [80, 0]] },
      { id: 'noise_lnight', weight: 40, curve: [[50, 100], [60, 60], [70, 10], [75, 0]] },
      { id: 'green_share', weight: 25, curve: [[0.05, 0], [0.25, 100]] },
    ],
    risks: RISKS,
  },
  senior: {
    weights: { location: 45, environment: 30, risks: 25 },
    location: [
      { id: 'gp', weight: 20, curve: [[400, 100], [1200, 0]] },
      { id: 'pharmacy', weight: 20, curve: [[400, 100], [1200, 0]] },
      { id: 'supermarket', weight: 20, curve: [[300, 100], [1000, 0]] },
      { id: 'stop', weight: 20, curve: [[150, 100], [600, 0]] },
      { id: 'park', weight: 10, curve: [[300, 100], [1000, 0]] },
      { id: 'doctor', weight: 10, curve: [[800, 100], [2000, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 30, curve: LDEN_STRICT },
      { id: 'noise_lnight', weight: 35, curve: LNIGHT_STRICT },
      { id: 'green_share', weight: 35, curve: [[0.05, 0], [0.3, 100]] },
    ],
    risks: RISKS,
  },
};

/** Note einer Kurve (stückweise linear zwischen den Stützpunkten, außerhalb der erste bzw. letzte Wert), gerundet auf ganze Punkte */
export function curveScore(curve: Curve, v: number): number {
  const pts = [...curve].sort((a, b) => a[0] - b[0]);
  if (!pts.length) return 0;
  if (v <= pts[0]![0]) return Math.round(pts[0]![1]);
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    if (v <= x1) {
      const [x0, y0] = pts[i - 1]!;
      return Math.round(x1 === x0 ? y1 : y0 + ((y1 - y0) * (v - x0)) / (x1 - x0));
    }
  }
  return Math.round(pts[pts.length - 1]![1]);
}

/* ------------------------------------------------------------------ */
/* Eingaben                                                           */
/* ------------------------------------------------------------------ */

export interface NearestTarget {
  /** Netzentfernung vom Grundstücksrand (m) */
  length: number;
  minutes: number;
  poiId: string;
  name?: string;
}

/** Auszug aus dem Standort-Plan (locationInputsFromSiteMap) */
export interface LocationInputs {
  /** nächstes Ziel je Kategorie zu Fuß; fehlt = kein Ziel im Ausschnitt */
  nearest: Partial<Record<PoiCategory, NearestTarget>>;
  /** nächste Haltestelle (Bahn, Straßenbahn, Bus) entlang des Netzes */
  stop?: { net: number; kind: 'tram' | 'rail' | 'bus'; name?: string };
  /** Supermärkte, Bäcker, Drogerien bis SUPPLY_WALK_M Gehweg */
  supplyWithinWalk: number;
  greenShare500: number;
  /** Ausschnitt (m): darüber hinaus „kein Ziel“ */
  radius: number;
  source: CriterionSource;
}

/** Lärm am Grundstücksrand (lauteste Stelle) aus der Lärmkarte (siteEnvironment.ts) */
export interface PlotNoise {
  /** energetische Summe aller Quellen (Klassenobergrenzen) in dB(A); null = unter der Kartierungsschwelle */
  lden: number | null;
  lnight: number | null;
  coverage: 'agglomeration' | 'major-sources' | 'unknown';
  agglomeration?: string;
}

/** Umweltdaten am Grundstück (siteEnvironment.ts) */
export interface PlotEnvironment {
  revision: number;
  computedAt: string;
  hazards?: SiteHazards;
  noise?: PlotNoise;
  /** Dienste mit Zustand (ok/Grund); Gefahren-Ids wie hazards.ts, Lärm 'uba-noise' */
  sources: EnvSource[];
}

export interface SuitabilityInputs {
  location: LocationInputs | null;
  /** Grund, wenn `location` fehlt */
  locationMissing?: MissingReason;
  environment: PlotEnvironment | null;
  environmentMissing?: MissingReason;
  planning: Pick<Planning, 'hits' | 'checked'> | null;
  planningMissing?: MissingReason;
}

/** Markierung „geprüft“ je Kriterium (Art, Zeit, Name) */
export interface SuitabilityMark {
  kind: 'found' | 'missing';
  at: string;
  by?: string;
}

const NEAREST_CATS: PoiCategory[] = ['kita', 'primary_school', 'playground', 'park', 'forest', 'supermarket', 'bakery', 'drugstore', 'gp', 'pharmacy', 'doctor', 'rail', 'tram', 'bus', 'culture', 'carsharing'];
const SUPPLY_CATS = new Set<PoiCategory>(['supermarket', 'bakery', 'drugstore']);

/** die für das Eignungsprofil nötigen Werte aus einem Standort-Plan (Wege zu Fuß) */
export function locationInputsFromSiteMap(map: Pick<SiteMap, 'pois' | 'reach' | 'structure' | 'layers' | 'sources' | 'base'>): LocationInputs {
  const walk = map.reach.walk;
  const poi = new Map(map.pois.map((p) => [p.id, p]));
  const nearest: LocationInputs['nearest'] = {};
  for (const r of walk.routes) {
    if (!NEAREST_CATS.includes(r.category)) continue;
    const cur = nearest[r.category];
    if (cur && cur.length <= r.length) continue;
    const name = poi.get(r.poiId)?.name;
    nearest[r.category] = { length: Math.round(r.length), minutes: r.minutes, poiId: r.poiId, ...(name ? { name } : {}) };
  }
  let supply = 0;
  for (const p of map.pois) if (SUPPLY_CATS.has(p.category) && (walk.poiNet[p.id] ?? Infinity) <= SUPPLY_WALK_M) supply++;
  const s = map.structure.facts.nearestStop;
  const osm = map.sources[0];
  return {
    nearest,
    ...(s ? { stop: { net: Math.round(s.net), kind: s.kind, ...(s.name ? { name: s.name } : {}) } } : {}),
    supplyWithinWalk: supply,
    greenShare500: map.layers.greenShare500,
    radius: map.base.radius,
    source: { id: 'site-map', name: `${osm?.name ?? 'OpenStreetMap'}, eigene Wegeberechnung`, ...(osm?.stand ? { stand: osm.stand } : {}) },
  };
}

/* ------------------------------------------------------------------ */
/* Kriterien                                                          */
/* ------------------------------------------------------------------ */

/** Rohwert eines Kriteriums vor der Gewichtung */
interface Raw {
  unit: CriterionUnit;
  value: number | null;
  valueClass?: string;
  below?: boolean;
  /** Note aus Klasse (sonst aus der Kurve) */
  classScore?: number;
  /** höchstens diese Note (Radonvorsorgegebiet) */
  cap?: number;
  classes?: Record<string, number>;
  source: CriterionSource | null;
  missing?: MissingReason;
  /** Befund ist Ausschlussgrund */
  excluded?: boolean;
  target?: SuitabilityCriterion['target'];
  link?: SuitabilityCriterion['link'];
  note?: SuitabilityCriterion['note'];
}

const missingRaw = (unit: CriterionUnit, reason: MissingReason, source: CriterionSource | null = null): Raw => ({ unit, value: null, source, missing: reason });

/** Lage: nächstes Ziel einer oder mehrerer Kategorien */
function nearestRaw(loc: LocationInputs, cats: PoiCategory[]): Raw {
  const best = cats.map((c) => loc.nearest[c]).filter((x): x is NearestTarget => !!x).sort((a, b) => a.length - b.length)[0];
  if (!best) return { unit: 'm', value: null, valueClass: 'none-in-area', classScore: 0, source: loc.source, link: 'reach', note: { radius: loc.radius } };
  return { unit: 'm', value: best.length, source: loc.source, link: 'reach', target: { poiId: best.poiId, minutes: best.minutes, ...(best.name ? { name: best.name } : {}) } };
}

function locationRaw(id: CriterionId, inp: SuitabilityInputs): Raw {
  const loc = inp.location;
  const unit: CriterionUnit = id === 'supply_mix' ? 'count' : 'm';
  if (!loc) return missingRaw(unit, inp.locationMissing ?? 'no-site-map');
  switch (id) {
    case 'park':
      return nearestRaw(loc, ['park', 'forest']);
    case 'rail_tram':
      return nearestRaw(loc, ['rail', 'tram']);
    case 'stop': {
      if (loc.stop) return { unit: 'm', value: loc.stop.net, source: loc.source, link: 'reach', note: { kind: loc.stop.kind, ...(loc.stop.name ? { name: loc.stop.name } : {}) } };
      return nearestRaw(loc, ['rail', 'tram', 'bus']);
    }
    case 'supply_mix':
      return { unit: 'count', value: loc.supplyWithinWalk, source: loc.source, link: 'reach', note: { walkM: SUPPLY_WALK_M } };
    default:
      return nearestRaw(loc, [id as PoiCategory]);
  }
}

const envSource = (env: PlotEnvironment | null, id: string): EnvSource | undefined => env?.sources.find((s) => s.id === id);
const srcOf = (s: EnvSource | undefined, name: string): CriterionSource => ({ id: s?.id ?? name, name });

/** fehlende Umweltdaten: abgeschaltet, läuft noch, Dienst ausgefallen */
function envMissing(inp: SuitabilityInputs, s: EnvSource | undefined): MissingReason | null {
  if (!inp.environment) return inp.environmentMissing ?? 'pending';
  if (s && !s.ok) return 'service-failed';
  return null;
}

function noiseRaw(id: 'noise_lden' | 'noise_lnight', inp: SuitabilityInputs): Raw {
  const s = envSource(inp.environment, 'uba-noise');
  const source: CriterionSource = { id: 'uba-noise', name: 'UBA Lärmkartierung 2022 (Runde 4), lauteste Stelle am Grundstücksrand' };
  const miss = envMissing(inp, s) ?? (inp.environment?.noise ? null : 'service-failed');
  if (miss) return missingRaw('db', miss, source);
  const n = inp.environment!.noise!;
  const v = id === 'noise_lden' ? n.lden : n.lnight;
  const threshold = id === 'noise_lden' ? 55 : 50;
  const note = { coverage: n.coverage, ...(n.agglomeration ? { agglomeration: n.agglomeration } : {}) };
  if (v === null) return { unit: 'db', value: threshold, below: true, source, note };
  return { unit: 'db', value: Math.round(v * 10) / 10, source, note };
}

function greenRaw(inp: SuitabilityInputs): Raw {
  const loc = inp.location;
  if (!loc) return missingRaw('share', inp.locationMissing ?? 'no-site-map');
  return { unit: 'share', value: Math.round(loc.greenShare500 * 1000) / 1000, source: { id: 'site-map', name: `${loc.source.name.split(',')[0]}, Grünanteil im Umkreis 500 m`, ...(loc.source.stand ? { stand: loc.source.stand } : {}) }, link: 'layers' };
}

/** Planungsebene: Treffer am Abfragepunkt bzw. ob die Ebene beantwortet wurde (undefined = nicht abgefragt) */
function planningLayer(inp: SuitabilityInputs, ids: readonly string[]): { checked: boolean; failed: boolean; hits: PlanningHit[]; name?: string } | undefined {
  const p = inp.planning;
  if (!p) return undefined;
  const checked = p.checked.filter((c) => ids.includes(c.layerId));
  if (!checked.length) return undefined;
  const ok = checked.some((c) => c.ok);
  return { checked: ok, failed: !ok, hits: p.hits.filter((h) => ids.includes(h.layerId)), name: checked.find((c) => c.ok)?.layerName ?? checked[0]!.layerName };
}

const FLOOD_LAYERS = ['saxony-flood-zones', 'by-ueg', 'germany-flood-hazard-bfg'];

function floodRaw(inp: SuitabilityInputs): Raw {
  const env = inp.environment;
  const h = env?.hazards;
  const classes = { ...CLASS_SCORES.flood };
  const state = ['hazards-sn-ueg', 'hazards-by-ueg'].map((id) => envSource(env, id)).filter((s): s is EnvSource => !!s);
  const bfg = envSource(env, 'hazards-bfg');
  if (h && h.floodHQ100 !== undefined) {
    const names = [bfg && bfg.ok ? 'BfG Hochwassergefahrenflächen' : null, ...state.filter((s) => s.ok).map((s) => (s.id === 'hazards-sn-ueg' ? 'LfULG Sachsen, Überschwemmungsgebiete' : 'LfU Bayern, Überschwemmungsgebiete'))].filter(Boolean);
    const source: CriterionSource = { id: 'hazards-flood', name: `${names.join('; ')} – am Grundstück` };
    const cls = h.floodDesignated ? 'designated' : h.floodHQ100 ? (h.floodDesignated === false ? 'hq100' : 'hq100-open') : h.floodHQextrem ? 'extreme' : 'none';
    return { unit: 'class', value: null, valueClass: cls, classScore: classes[cls], classes, source, excluded: EXCLUSION_CLASSES.flood!.includes(cls) };
  }
  // Rückfall: Punktabfrage der Standortanalyse (Mitte des Flurstücks)
  const pl = planningLayer(inp, FLOOD_LAYERS);
  if (pl?.checked) {
    const designated = pl.hits.some((x) => x.layerId === 'by-ueg' || (x.layerId === 'saxony-flood-zones' && /festgesetzt|^1$|überschwemmungsgebiet(?!.*gefährdet)/i.test(`${x.sublayer ?? ''} ${x.label}`)));
    const endangered = pl.hits.some((x) => x.layerId === 'saxony-flood-zones') && !designated;
    const hq100 = pl.hits.some((x) => x.layerId === 'germany-flood-hazard-bfg');
    const stateChecked = inp.planning!.checked.some((c) => (c.layerId === 'saxony-flood-zones' || c.layerId === 'by-ueg') && c.ok);
    const cls = designated ? 'designated' : hq100 ? (stateChecked ? 'hq100' : 'hq100-open') : endangered ? 'extreme' : 'none';
    return { unit: 'class', value: null, valueClass: cls, classScore: classes[cls], classes, source: { id: 'planning-flood', name: 'Kartendienste Hochwasser (BfG, Länder) – Punktabfrage in der Mitte des Flurstücks' }, excluded: EXCLUSION_CLASSES.flood!.includes(cls) };
  }
  const miss = envMissing(inp, bfg) ?? 'no-answer';
  return { ...missingRaw('class', miss, { id: 'hazards-flood', name: 'BfG Hochwassergefahrenflächen; Landesdienste Überschwemmungsgebiete' }), classes };
}

function heavyRainRaw(inp: SuitabilityInputs): Raw {
  const s = envSource(inp.environment, 'hazards-starkregen');
  const source: CriterionSource = { id: 'hazards-starkregen', name: 'BKG Starkregengefahrenhinweiskarte (Szenario extrem), am Grundstück' };
  const miss = envMissing(inp, s) ?? (s ? null : 'service-failed');
  if (miss) return missingRaw('depth', miss, source);
  const d = inp.environment!.hazards?.heavyRainDepthM;
  // beantwortet, aber keine Fläche: Wassertiefe unter 10 cm (bzw. für das Land nicht kartiert – die Karte nennt beides nicht getrennt)
  if (d === undefined) return { unit: 'depth', value: 0, valueClass: 'none', source };
  return { unit: 'depth', value: d, source };
}

function radonRaw(inp: SuitabilityInputs): Raw {
  const s = envSource(inp.environment, 'hazards-radon');
  const source: CriterionSource = { id: 'hazards-radon', name: 'BfS Radonpotenzial und Radonvorsorgegebiete (Stand 22.06.2021)' };
  const classes = { precaution: RADON_PRECAUTION_MAX };
  const miss = envMissing(inp, s) ?? (s ? null : 'service-failed');
  if (miss) return { ...missingRaw('index', miss, source), classes };
  const r = inp.environment!.hazards?.radon;
  if (!r) return { ...missingRaw('index', 'no-answer', source), classes };
  if (r.potential === undefined) {
    // nur die Gebietsangabe: Vorsorgegebiet = Obergrenze, sonst ohne Wert
    return r.precautionArea ? { unit: 'index', value: null, valueClass: 'precaution', classScore: RADON_PRECAUTION_MAX, classes, source } : { ...missingRaw('index', 'no-answer', source), classes };
  }
  return { unit: 'index', value: r.potential, ...(r.precautionArea ? { valueClass: 'precaution', cap: RADON_PRECAUTION_MAX } : {}), classes, source };
}

function sevesoRaw(inp: SuitabilityInputs): Raw {
  const s = envSource(inp.environment, 'hazards-sn-stoerfall');
  const source: CriterionSource = { id: 'hazards-sn-stoerfall', name: 'LfULG Sachsen, Betriebsbereiche nach Störfall-Verordnung (Umkreis 3 km)' };
  if (!inp.environment) return missingRaw('m', inp.environmentMissing ?? 'pending', source);
  // nur Sachsen hat einen angebundenen Dienst
  if (!s) return missingRaw('m', 'not-in-state', { id: 'seveso', name: 'Betriebsbereiche nach Störfall-Verordnung' });
  if (!s.ok) return missingRaw('m', 'service-failed', source);
  const sv = inp.environment.hazards?.seveso;
  if (!sv) return { unit: 'm', value: null, valueClass: 'none', classScore: 100, source };
  return { unit: 'm', value: sv.distanceM, source, excluded: sv.distanceM <= SEVESO_EXCLUSION_M };
}

const NATURE_LAYERS = ['germany-protected-areas'];
const WATER_LAYERS = ['germany-water-protection-areas-bfg'];
const MONUMENT_LAYERS = ['by-denkmal', 'be-denkmal'];

/** Planungsebene → Raw mit Klasse */
function planningClassRaw(inp: SuitabilityInputs, id: 'nature' | 'water_protection' | 'monument', layers: readonly string[], classify: (hits: PlanningHit[]) => string, absent: MissingReason): Raw {
  const classes: Record<string, number> = { ...CLASS_SCORES[id] };
  const pl = planningLayer(inp, layers);
  if (!inp.planning) return { ...missingRaw('class', inp.planningMissing ?? 'pending'), classes };
  if (!pl) return { ...missingRaw('class', absent), classes };
  const source: CriterionSource = { id: `planning-${id}`, name: `${pl.name ?? id} – Punktabfrage in der Mitte des Flurstücks` };
  if (pl.failed) return { ...missingRaw('class', 'service-failed', source), classes };
  const cls = classify(pl.hits);
  return { unit: 'class', value: null, valueClass: cls, classScore: classes[cls], classes, source, excluded: EXCLUSION_CLASSES[id]!.includes(cls) };
}

const hitText = (h: PlanningHit) => `${h.sublayer ?? ''} ${h.label} ${h.details.map((d) => `${d.key} ${d.value}`).join(' ')}`;

export function natureClass(hits: PlanningHit[]): string {
  if (!hits.length) return 'none';
  if (hits.some((h) => /naturschutz|nationalpark|\bnsg\b/i.test(`${h.sublayer ?? ''} ${h.label}`))) return 'nsg';
  return 'natura2000';
}

/** Schutzzone aus den Angaben des Treffers (Zone I/II/III); ohne Zonenangabe: unbekannt (wird geprüft wie Zone I/II) */
export function waterZoneClass(hits: PlanningHit[]): string {
  if (!hits.length) return 'none';
  let cls = 'zone-unknown';
  for (const h of hits) {
    const m = /zone\s*[:\-]?\s*(iii|ii|i|[123])\s*([ab])?\b/i.exec(hitText(h));
    if (!m) continue;
    const z = m[1]!.toLowerCase();
    if (z === 'iii' || z === '3') cls = cls === 'zone-unknown' ? 'zone-3' : cls;
    else return 'zone-1-2';
  }
  return cls;
}

export function monumentClass(hits: PlanningHit[]): string {
  if (!hits.length) return 'none';
  const t = hits.map((h) => h.sublayer ?? h.label).join(' ');
  if (/einzeldenkmal|baudenkmal|bodendenkmal|gartendenkmal/i.test(t)) return 'monument';
  if (/ensemble|denkmalbereich|landschaftsdenkmal/i.test(t)) return 'area';
  return 'monument';
}

function riskRaw(id: CriterionId, inp: SuitabilityInputs): Raw {
  switch (id) {
    case 'flood':
      return floodRaw(inp);
    case 'heavy_rain':
      return heavyRainRaw(inp);
    case 'radon':
      return radonRaw(inp);
    case 'seveso':
      return sevesoRaw(inp);
    case 'nature':
      return planningClassRaw(inp, 'nature', NATURE_LAYERS, natureClass, 'service-failed');
    case 'water_protection':
      return planningClassRaw(inp, 'water_protection', WATER_LAYERS, waterZoneClass, 'service-failed');
    case 'monument':
      return planningClassRaw(inp, 'monument', MONUMENT_LAYERS, monumentClass, 'not-in-state');
    case 'contamination':
      return missingRaw('class', 'not-available', { id: 'contamination', name: 'Altlastenkataster des Landes (in PLOTRA nicht angebunden)' });
    default:
      return missingRaw('class', 'not-available');
  }
}

function rawFor(id: CriterionId, area: SubAreaId, inp: SuitabilityInputs): Raw {
  if (area === 'location') return locationRaw(id, inp);
  if (id === 'noise_lden' || id === 'noise_lnight') return noiseRaw(id, inp);
  if (id === 'green_share') return greenRaw(inp);
  return riskRaw(id, inp);
}

/* ------------------------------------------------------------------ */
/* Zusammenführen                                                     */
/* ------------------------------------------------------------------ */

const r1 = (v: number) => Math.round(v * 10) / 10;

function subArea(id: Exclude<SubAreaId, 'planning'>, defs: CriterionDef[], weight: number, inp: SuitabilityInputs, marks: ReadonlyMap<CriterionId, SuitabilityMark>): SuitabilitySubArea {
  const rows = defs.map((d) => {
    const raw = rawFor(d.id, id, inp);
    let score: number | null = null;
    if (!raw.missing) {
      score = raw.classScore ?? (d.curve && raw.value !== null ? curveScore(d.curve, raw.value) : null);
      if (score !== null && raw.cap !== undefined) score = Math.min(score, raw.cap);
    }
    return { d, raw, score };
  });
  const total = defs.reduce((s, d) => s + d.weight, 0);
  const withData = rows.filter((r) => r.score !== null).reduce((s, r) => s + r.d.weight, 0);
  const criteria: SuitabilityCriterion[] = rows.map(({ d, raw, score }) => {
    const share = withData > 0 && score !== null ? d.weight / withData : null;
    const kind: 'found' | 'missing' | null = raw.excluded ? 'found' : raw.missing && EXCLUSION_CAPABLE_MISSING.includes(d.id) ? 'missing' : null;
    const mark = kind ? marks.get(d.id) : undefined;
    const checked = !!mark && mark.kind === kind;
    return {
      id: d.id,
      weight: d.weight,
      unit: raw.unit,
      value: raw.value,
      ...(raw.below ? { below: true } : {}),
      ...(raw.valueClass ? { valueClass: raw.valueClass } : {}),
      score,
      points: share !== null ? r1(share * score!) : null,
      maxPoints: share !== null ? r1(share * 100) : null,
      ...(d.curve ? { curve: d.curve.map(([x, y]) => [x, y] as [number, number]) } : {}),
      ...(raw.classes ? { classes: raw.classes } : {}),
      source: raw.source,
      ...(raw.missing ? { missing: raw.missing } : {}),
      ...(kind ? { exclusion: { kind, checked, ...(checked ? { checkedAt: mark!.at, ...(mark!.by ? { checkedBy: mark!.by } : {}) } : {}) } } : {}),
      ...(raw.target ? { target: raw.target } : {}),
      ...(raw.link ? { link: raw.link } : {}),
      ...(raw.note ? { note: raw.note } : {}),
    };
  });
  const dataBasis = total > 0 ? withData / total : 0;
  const score = withData > 0 ? Math.round(rows.reduce((s, r) => s + (r.score === null ? 0 : r.d.weight * r.score), 0) / withData) : null;
  return { id, weight, score, dataBasis: Math.round(dataBasis * 1000) / 1000, provisional: score === null || dataBasis < MIN_DATA_BASIS, criteria };
}

/** ein Profil rechnen; `marks`: als geprüft markierte Ausschlussgründe bzw. fehlende Prüfungen */
export function computeProfile(profile: SuitabilityProfileId, inp: SuitabilityInputs, marks: ReadonlyMap<CriterionId, SuitabilityMark> = new Map()): SuitabilityProfile {
  const def = PROFILES[profile];
  const areas = (['location', 'environment', 'risks'] as const).map((a) => subArea(a, def[a], def.weights[a], inp, marks));
  const planning: SuitabilitySubArea = { id: 'planning', weight: 0, score: null, dataBasis: 0, provisional: false, later: true, criteria: [] };
  const blocks: SuitabilityBlock[] = [];
  const crits = areas.flatMap((a) => a.criteria);
  for (const c of crits) if (c.exclusion?.kind === 'found' && !c.exclusion.checked) blocks.push({ reason: 'exclusion', criterion: c.id });
  for (const c of crits) if (c.exclusion?.kind === 'missing' && !c.exclusion.checked) blocks.push({ reason: 'missing', criterion: c.id });
  for (const a of areas) if (a.provisional) blocks.push({ reason: 'provisional', subArea: a.id });
  const wSum = areas.reduce((s, a) => s + a.weight, 0);
  const dataBasis = Math.round((areas.reduce((s, a) => s + a.weight * a.dataBasis, 0) / wSum) * 1000) / 1000;
  const score = blocks.length ? null : Math.round(areas.reduce((s, a) => s + a.weight * (a.score ?? 0), 0) / wSum);
  return { id: profile, subAreas: [...areas, planning], score, dataBasis, blocks };
}

/** alle Profile (der Browser wechselt ohne neue Anfrage) */
export function computeSuitability(inp: SuitabilityInputs, marks: ReadonlyMap<CriterionId, SuitabilityMark> = new Map()): Record<SuitabilityProfileId, SuitabilityProfile> {
  return Object.fromEntries(SUITABILITY_PROFILE_IDS.map((p) => [p, computeProfile(p, inp, marks)])) as Record<SuitabilityProfileId, SuitabilityProfile>;
}
