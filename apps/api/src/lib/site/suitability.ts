// Eignungsprofil (Dok. 60, Stufen 1–3): reine Berechnung aus vorhandenen Daten – Standort-Plan (Wege, Ziele, Grünanteil, Straßen
// am Grundstück), Umweltdaten am Grundstück (Lärmkarte laut/ruhig, Gefahrendienste, siteEnvironment.ts), Standortanalyse
// (Schutzgebiete, Denkmal, planungsrechtlicher Hinweis, Rückfall Hochwasser), Grundstücksring (Zuschnitt), Kennzahlen der Variante
// (BGF, GFZ) und Prüfliste; Stufe 3 Besonnung des Baufelds (plotSun.ts), Querungen auf dem Schulweg (schoolRoute.ts) und
// Abfahrten 7–9 Uhr (gtfs.ts); Stufe 4 Denkmal und Bergbau aus Landesdiensten am Grundstück (stateSources.ts), Störfall auch Hamburg
// und Saarland (hazards.ts); Stufe 5 Profile Büro und Mischnutzung, Gastronomie, Steigung auf den Alltagswegen (terrain.ts),
// Straßenanbindung, Erdgeschoss-Frequenz und Gewichte je Projekt (Entscheidung B). Keine Abfragen, keine Datenbank – testbar mit
// Fixtures (test/suitability.test.ts).
//
// Regeln (Konzept §3):
// - Jedes Kriterium hat eine feste Kurve (Stützpunkte, stückweise linear) bzw. Klassennoten – die Tabelle PROFILES unten ist die
//   einzige Stelle, an der Gewichte und Kurven stehen (Anhang A des Konzepts gibt sie wieder).
// - Fehlende Daten werden aus der Gewichtung genommen und benannt; Datenbasis = gewichteter Anteil der Kriterien mit Daten.
//   Unter 70 % ist die Teilnote „vorläufig“.
// - Ausschlussgründe werden nicht verrechnet (die Teilnote zählt den Befund wie jeden anderen Wert), sondern sperren die Gesamtnote,
//   bis sie als geprüft markiert sind. Fehlt ein Kriterium, das Ausschlussgrund sein kann (Hochwasser, Störfall, Denkmal, Altlasten),
//   gibt es ebenfalls keine Gesamtnote („nicht bewertbar: … fehlt“), bis jemand die Prüfung bestätigt.
// - Prüfliste (Stufe 2): ein Punkt mit Status „Problem“ sperrt die Gesamtnote wie ein Ausschlussgrund. Die Altlastenauskunft der
//   Prüfliste ist dieselbe Sache wie die fehlende Auskunft beim Kriterium „Altlasten“ (eine Stelle, kein zweites Häkchen).
import type { EnvSource, SiteHazards } from '../environment/types.js';
import type { Point2 } from '../geo.js';
import type { SiteMap, StreetClass } from './mapTypes.js';
import type { PlotMining, PlotMonument } from './stateSources.js';
import type { Planning, PlanningHit, PoiCategory } from './types.js';
import { FLOOD_ZONE_LAYERS } from './planning.js';
import {
  CHECKLIST_GROUP,
  CHECKLIST_ITEM_IDS,
  SUITABILITY_PROFILE_IDS,
  WEIGHT_MAX,
  WEIGHT_MIN,
  type ChecklistItemId,
  type ChecklistStatus,
  type SuitabilityChecklistItem,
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
  type SuitabilityWeights,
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
  weights: Record<SubAreaId, number>;
  location: CriterionDef[];
  environment: CriterionDef[];
  risks: CriterionDef[];
  planning: CriterionDef[];
  /** Lärm: Anteil der lauten Seite an der Note (Rest: ruhige Seite – sie macht ruhige Schlafräume möglich) */
  noiseLoudShare: number;
  /** Erschließung: Note je Klasse der Zufahrtsstraße */
  accessScores: Record<AccessClass, number>;
}

export const SUB_AREA_IDS: readonly SubAreaId[] = ['location', 'environment', 'risks', 'planning'];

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
  mining: { cavity: 0, restriction: 20, operation: 50, permit: 70, none: 100 },
} as const satisfies Partial<Record<CriterionId, Record<string, number>>>;
/** Klassen, die Ausschlussgrund sind (Konzept §3.3) */
export const EXCLUSION_CLASSES: Partial<Record<CriterionId, readonly string[]>> = {
  flood: ['designated', 'hq100-open'],
  nature: ['nsg'],
  water_protection: ['zone-1-2', 'zone-unknown'],
  monument: ['monument'],
  mining: ['cavity', 'restriction'],
  planning_basis: ['outer'],
};
/** Kriterien, deren Fehlen die Gesamtnote sperrt (sie können Ausschlussgrund sein) */
export const EXCLUSION_CAPABLE_MISSING: readonly CriterionId[] = ['flood', 'seveso', 'monument', 'contamination'];
/** Radonvorsorgegebiet: Note höchstens */
export const RADON_PRECAUTION_MAX = 40;

/** Planungsrecht (Hinweis der Standortanalyse): § 30 b-plan, § 34 inner, § 35 outer (Ausschlussgrund „Bebaubarkeit klären“), unbekannt */
export const PLANNING_BASIS_SCORES = { 'b-plan': 100, inner: 85, unknown: 50, outer: 0 } as const;
/** Klasse der Zufahrtsstraße: Wohn-/Anliegerstraße, Sammelstraße (tertiary), Hauptstraße (primary/secondary), nur Wirtschaftsweg */
export type AccessClass = 'local' | 'collector' | 'arterial' | 'service' | 'none';
const ACCESS_QUIET: Record<AccessClass, number> = { local: 100, collector: 80, arterial: 50, service: 40, none: 0 };
const ACCESS_URBAN: Record<AccessClass, number> = { local: 100, collector: 100, arterial: 80, service: 40, none: 0 };
/** Büro / Gewerbe (Stufe 5): Zufahrt von der Hauptstraße ist ein Vorteil (Anlieferung, Besucher), Wohnstraße etwas schwächer */
const ACCESS_OFFICE: Record<AccessClass, number> = { local: 80, collector: 100, arterial: 100, service: 40, none: 0 };
/** Zuschnitt und Erschließung (alle Profile gleich) */
const COMPACTNESS: Curve = [[0.5, 0], [0.75, 60], [0.9, 100]];
const PLOT_WIDTH: Curve = [[12, 0], [20, 50], [30, 100]];
const PLOT_ANGLE: Curve = [[30, 0], [60, 60], [80, 100]];
const FRONTAGE: Curve = [[0, 0], [6, 30], [15, 80], [25, 100]];

/** Planungsrecht und Baupotenzial: Gewichte je Profil; GFZ-Kurve je Profil (kompakt rechnet dichter) */
function planningDefs(w: { basis: number; floor: number; access: number }, floorCurve: Curve): CriterionDef[] {
  return [
    { id: 'planning_basis', weight: w.basis },
    { id: 'floor_area', weight: w.floor, curve: floorCurve },
    { id: 'plot_compactness', weight: 10, curve: COMPACTNESS },
    { id: 'plot_width', weight: 10, curve: PLOT_WIDTH },
    { id: 'plot_angle', weight: 5, curve: PLOT_ANGLE },
    { id: 'frontage', weight: 15, curve: FRONTAGE },
    { id: 'access', weight: w.access },
  ];
}

const RISKS: CriterionDef[] = [
  { id: 'flood', weight: 30 },
  { id: 'heavy_rain', weight: 15, curve: [[0.1, 100], [0.3, 80], [0.5, 50], [1, 15], [2, 0]] },
  { id: 'radon', weight: 10, curve: [[20, 100], [44, 70], [100, 20]] },
  // Stufe 4: Störfall 15 → 10, dafür Bergbau 5 (fehlt außerhalb Sachsens; so bleibt die Datenbasis dort bei 70 %)
  { id: 'seveso', weight: 10, curve: [[SEVESO_EXCLUSION_M, 0], [1500, 100]] },
  { id: 'mining', weight: 5 },
  { id: 'nature', weight: 10 },
  { id: 'water_protection', weight: 5 },
  { id: 'monument', weight: 10 },
  { id: 'contamination', weight: 5 },
];

/**
 * Stufe 3. Schulweg: Note aus der Zahl ungesicherter Querungen von Hauptstraßen (Kurve), je gesicherter Querung (Ampel, markiert,
 * Mittelinsel) SCHOOL_SECURED_PENALTY Punkte Abzug, höchstens SCHOOL_SECURED_MAX Querungen.
 */
export const SCHOOL_ROUTE_CURVE: Curve = [[0, 100], [1, 50], [2, 20], [3, 0]];
export const SCHOOL_SECURED_PENALTY = 8;
export const SCHOOL_SECURED_MAX = 3;
/** Besonnung: Anteil der Grundstücksfläche über der Schwelle (21.3. ≥ 4 h, 21.12. ≥ 2 h) */
const SUN_MARCH: Curve = [[0.3, 0], [0.6, 50], [0.9, 100]];
const SUN_WINTER: Curve = [[0.1, 0], [0.4, 50], [0.7, 100]];

/** Lärm Familie/Senioren: Lden und Lnight in dB(A); unter der Kartierungsschwelle (55 / 50) volle Note */
const LDEN_STRICT: Curve = [[55, 100], [60, 75], [65, 45], [70, 20], [75, 0]];
const LNIGHT_STRICT: Curve = [[50, 100], [55, 70], [60, 40], [65, 15], [70, 0]];
/** Lärm städtisch (kompakt, Mischnutzung) */
const LDEN_URBAN: Curve = [[55, 100], [65, 70], [75, 20], [80, 0]];
const LNIGHT_URBAN: Curve = [[50, 100], [60, 60], [70, 10], [75, 0]];
/** Lärm Büro: nur tagsüber, Schallschutzfenster üblich – erst ab 65 dB(A) Abzug */
const LDEN_OFFICE: Curve = [[65, 100], [70, 70], [75, 40], [80, 0]];
/** Takt städtisch (kompakt, Büro, Mischnutzung): Abfahrten je Stunde werktags 7–9 Uhr */
const TRANSIT_URBAN: Curve = [[0, 0], [12, 40], [24, 75], [40, 100]];
const TRANSIT_RESIDENTIAL: Curve = [[0, 0], [6, 40], [12, 70], [24, 100]];

/** Stufe 5. Gastronomie: Anzahl (Restaurant, Café, Imbiss, Bar, Kneipe) bis GASTRO_WALK_M Gehweg */
export const GASTRO_WALK_M = 500;
const GASTRO: Curve = [[0, 0], [1, 30], [4, 70], [10, 100]];
/** Stufe 5. Steigung auf den Alltagswegen (steilstes 50-m-Stück, %): DIN 18040 – Rampen höchstens 6 % */
export const GRADIENT_CURVE: Curve = [[3, 100], [6, 50], [10, 0]];
/** Stufe 5. Straßenanbindung: Luftlinie vom Grundstücksrand zur nächsten Hauptstraße (primary/secondary inkl. trunk), m */
const ROAD_ACCESS: Curve = [[0, 100], [300, 75], [1000, 30], [2000, 0]];
/** Stufe 5. Erdgeschoss-Frequenz: Front an Hauptachsen (Hauptstraße voll, Sammelstraße halb), m */
const GROUND_FLOOR: Curve = [[0, 0], [10, 40], [30, 80], [60, 100]];

export const PROFILES: Record<SuitabilityProfileId, ProfileDef> = {
  family: {
    weights: { location: 35, environment: 30, risks: 20, planning: 15 },
    noiseLoudShare: 0.4,
    accessScores: ACCESS_QUIET,
    location: [
      { id: 'kita', weight: 20, curve: [[400, 100], [1200, 0]] },
      { id: 'primary_school', weight: 15, curve: [[600, 100], [1500, 0]] },
      { id: 'school_route', weight: 10, curve: SCHOOL_ROUTE_CURVE },
      { id: 'playground', weight: 10, curve: [[250, 100], [800, 0]] },
      { id: 'park', weight: 10, curve: [[300, 100], [1200, 0]] },
      { id: 'supermarket', weight: 15, curve: [[500, 100], [1500, 0]] },
      { id: 'stop', weight: 10, curve: [[300, 100], [1000, 0]] },
      { id: 'transit_frequency', weight: 5, curve: TRANSIT_RESIDENTIAL },
      { id: 'gp', weight: 5, curve: [[600, 100], [2000, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 25, curve: LDEN_STRICT },
      { id: 'noise_lnight', weight: 30, curve: LNIGHT_STRICT },
      { id: 'green_share', weight: 25, curve: [[0.05, 0], [0.3, 100]] },
      { id: 'sun_march', weight: 10, curve: SUN_MARCH },
      { id: 'sun_winter', weight: 10, curve: SUN_WINTER },
    ],
    risks: RISKS,
    planning: planningDefs({ basis: 25, floor: 15, access: 20 }, [[0.2, 0], [0.6, 60], [1.2, 100]]),
  },
  compact: {
    weights: { location: 45, environment: 15, risks: 20, planning: 20 },
    noiseLoudShare: 0.6,
    accessScores: ACCESS_URBAN,
    location: [
      { id: 'stop', weight: 15, curve: [[200, 100], [800, 0]] },
      { id: 'transit_frequency', weight: 25, curve: TRANSIT_URBAN },
      { id: 'rail_tram', weight: 15, curve: [[400, 100], [1500, 0]] },
      // Stufe 5: Gastronomie 10 (Supermarkt und Kultur je −5)
      { id: 'supermarket', weight: 10, curve: [[400, 100], [1200, 0]] },
      { id: 'supply_mix', weight: 10, curve: [[0, 0], [6, 100]] },
      { id: 'gastro', weight: 10, curve: GASTRO },
      { id: 'culture', weight: 5, curve: [[800, 100], [2000, 0]] },
      { id: 'carsharing', weight: 10, curve: [[300, 100], [1000, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 35, curve: LDEN_URBAN },
      { id: 'noise_lnight', weight: 40, curve: LNIGHT_URBAN },
      { id: 'green_share', weight: 15, curve: [[0.05, 0], [0.25, 100]] },
      { id: 'sun_march', weight: 5, curve: SUN_MARCH },
      { id: 'sun_winter', weight: 5, curve: SUN_WINTER },
    ],
    risks: RISKS,
    planning: planningDefs({ basis: 25, floor: 25, access: 10 }, [[0.4, 0], [1.2, 60], [2, 100]]),
  },
  senior: {
    weights: { location: 40, environment: 25, risks: 20, planning: 15 },
    noiseLoudShare: 0.4,
    accessScores: ACCESS_QUIET,
    location: [
      // Stufe 5: Steigung 10 (Hausarzt und Supermarkt je −5)
      { id: 'gp', weight: 15, curve: [[400, 100], [1200, 0]] },
      { id: 'pharmacy', weight: 15, curve: [[400, 100], [1200, 0]] },
      { id: 'supermarket', weight: 10, curve: [[300, 100], [1000, 0]] },
      { id: 'stop', weight: 15, curve: [[150, 100], [600, 0]] },
      { id: 'transit_frequency', weight: 15, curve: TRANSIT_RESIDENTIAL },
      { id: 'park', weight: 10, curve: [[300, 100], [1000, 0]] },
      { id: 'doctor', weight: 10, curve: [[800, 100], [2000, 0]] },
      { id: 'gradient', weight: 10, curve: GRADIENT_CURVE },
    ],
    environment: [
      { id: 'noise_lden', weight: 25, curve: LDEN_STRICT },
      { id: 'noise_lnight', weight: 30, curve: LNIGHT_STRICT },
      { id: 'green_share', weight: 20, curve: [[0.05, 0], [0.3, 100]] },
      { id: 'sun_march', weight: 10, curve: SUN_MARCH },
      { id: 'sun_winter', weight: 15, curve: SUN_WINTER },
    ],
    risks: RISKS,
    planning: planningDefs({ basis: 25, floor: 15, access: 20 }, [[0.3, 0], [0.8, 60], [1.6, 100]]),
  },
  // Stufe 5: Büro / Gewerbe – ÖPNV-Knoten und Takt, Straßenanbindung, Gastronomie; Lärm kaum, Besonnung wenig
  office: {
    weights: { location: 45, environment: 10, risks: 20, planning: 25 },
    noiseLoudShare: 0.6,
    accessScores: ACCESS_OFFICE,
    location: [
      { id: 'rail_tram', weight: 20, curve: [[400, 100], [1500, 0]] },
      { id: 'transit_frequency', weight: 25, curve: TRANSIT_URBAN },
      { id: 'stop', weight: 10, curve: [[200, 100], [800, 0]] },
      { id: 'road_access', weight: 20, curve: ROAD_ACCESS },
      { id: 'gastro', weight: 15, curve: GASTRO },
      { id: 'supermarket', weight: 10, curve: [[500, 100], [1500, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 40, curve: LDEN_OFFICE },
      { id: 'green_share', weight: 40, curve: [[0.05, 0], [0.25, 100]] },
      { id: 'sun_march', weight: 10, curve: SUN_MARCH },
      { id: 'sun_winter', weight: 10, curve: SUN_WINTER },
    ],
    risks: RISKS,
    planning: planningDefs({ basis: 25, floor: 25, access: 10 }, [[0.5, 0], [1.5, 60], [2.5, 100]]),
  },
  // Stufe 5: Mischnutzung – mittlere Gewichte, dazu Erdgeschoss-Frequenz (Front an einer Hauptachse)
  mixed: {
    weights: { location: 40, environment: 20, risks: 20, planning: 20 },
    noiseLoudShare: 0.6,
    accessScores: ACCESS_URBAN,
    location: [
      { id: 'ground_floor', weight: 20, curve: GROUND_FLOOR },
      { id: 'stop', weight: 10, curve: [[200, 100], [800, 0]] },
      { id: 'transit_frequency', weight: 15, curve: TRANSIT_URBAN },
      { id: 'rail_tram', weight: 10, curve: [[400, 100], [1500, 0]] },
      { id: 'supermarket', weight: 10, curve: [[400, 100], [1200, 0]] },
      { id: 'supply_mix', weight: 10, curve: [[0, 0], [6, 100]] },
      { id: 'gastro', weight: 15, curve: GASTRO },
      { id: 'gp', weight: 5, curve: [[600, 100], [2000, 0]] },
      { id: 'park', weight: 5, curve: [[300, 100], [1200, 0]] },
    ],
    environment: [
      { id: 'noise_lden', weight: 30, curve: LDEN_URBAN },
      { id: 'noise_lnight', weight: 30, curve: LNIGHT_URBAN },
      { id: 'green_share', weight: 20, curve: [[0.05, 0], [0.25, 100]] },
      { id: 'sun_march', weight: 10, curve: SUN_MARCH },
      { id: 'sun_winter', weight: 10, curve: SUN_WINTER },
    ],
    risks: RISKS,
    planning: planningDefs({ basis: 25, floor: 20, access: 15 }, [[0.4, 0], [1.2, 60], [2.2, 100]]),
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
  /** Stufe 5: Gastronomie bis GASTRO_WALK_M Gehweg (fehlt bei älteren Auszügen) */
  gastroWithinWalk?: number;
  /** Stufe 5: nächste Hauptstraße (primary/secondary inkl. trunk), Luftlinie vom Grundstücksrand; fehlt = keine im Ausschnitt */
  mainRoad?: { distance: number; name?: string };
  /** Stufe 5: Hauptachsen des Plans, die das Grundstück berühren (≤ 30 m) */
  axesAtPlot?: number;
  greenShare500: number;
  /** Straßenfront und Zufahrt aus den Straßen des Plans am Grundstücksrand (plotAccess); fehlt bei Plänen ohne Grundstück */
  access?: PlotAccess;
  /** Ausschnitt (m): darüber hinaus „kein Ziel“ */
  radius: number;
  source: CriterionSource;
}

/**
 * Lärm am Grundstücksrand aus der Lärmkarte (siteEnvironment.ts): lauteste Stelle (identify entlang des ganzen Rands) und ruhige
 * Seite (leiseste Messstelle auf der von der lautesten Messstelle abgewandten Hälfte des Rands, siehe quietSide).
 */
export interface PlotNoise {
  /** energetische Summe aller Quellen (Klassenobergrenzen) in dB(A); null = unter der Kartierungsschwelle */
  lden: number | null;
  lnight: number | null;
  /** ruhige Seite; fehlt bei älteren Ständen bzw. wenn zu wenige Messstellen antworteten */
  quiet?: { lden: number | null; lnight: number | null; distanceM: number; samples: number };
  coverage: 'agglomeration' | 'major-sources' | 'unknown';
  agglomeration?: string;
}

/** Umweltdaten am Grundstück (siteEnvironment.ts) */
export interface PlotEnvironment {
  revision: number;
  computedAt: string;
  hazards?: SiteHazards;
  noise?: PlotNoise;
  /** Stufe 4: Denkmal aus Landesdiensten am Grundstück (stateSources.ts); fehlt ohne Dienst für das Land (BY/BE: Standortanalyse) */
  monument?: PlotMonument;
  /** Stufe 4: Bergbau/Altbergbau (Sachsen, Oberbergamt) */
  mining?: PlotMining;
  /** Dienste mit Zustand (ok/Grund); Gefahren-Ids wie hazards.ts, Lärm 'uba-noise' */
  sources: EnvSource[];
}

/** Besonnung des Grundstücks (plotSun.ts): je Stichtag mittlere Stunden und Anteil der Messpunkte über der Schwelle (DIN 5034-1) */
export interface PlotSunDay {
  meanHours: number;
  share: number;
  /** Schwelle (h) */
  minHours: number;
  /** ohne Verschattung mögliche Stunden (Sonne ≥ 6°) */
  freeHours: number;
}
export interface PlotSun {
  revision: number;
  march: PlotSunDay;
  winter: PlotSunDay;
  points: number;
  /** Rasterweite (m) */
  spacing: number;
  /** verschattende Gebäude im Umkreis, Bestandsgebäude auf dem Grundstück (nicht gezählt) */
  buildings: number;
  onPlot: number;
  /** context = Umgebungsgebäude des Projekts (3D-Szene), plan = nur Gebäude der Plan-Datei mit geschätzter Höhe */
  basis: 'context' | 'plan';
  /** davon Gebäude der Plan-Datei außerhalb des Ausschnitts der Umgebungsgebäude (Höhe geschätzt) */
  fromPlan?: number;
  ms: number;
}

/** Querungen auf dem Weg zur nächsten Grundschule (schoolRoute.ts) */
export interface SchoolRouteInputs {
  school: { poiId: string; name?: string; length: number; minutes: number };
  crossings: { street?: string; aid: 'signals' | 'marked' | 'island' | 'none' }[];
  secured: number;
  unsecured: number;
  source: CriterionSource;
}

/** Abfahrten werktags 7–9 Uhr im 10-Minuten-Gebiet (gtfs.ts), je Stunde nach Verkehrsmittel */
export interface TransitInputs {
  perHour: Record<'bus' | 'tram' | 'subway' | 'rail' | 'other', number>;
  /** Linien je Verkehrsmittel (Kurznamen, sortiert) */
  lines: Partial<Record<'bus' | 'tram' | 'subway' | 'rail' | 'other', string[]>>;
  /** Stationen mit Abfahrten im Zeitfenster */
  stops: number;
  refDate: string;
  method: 'isochrone' | 'air';
  source: CriterionSource;
}

export interface SuitabilityInputs {
  location: LocationInputs | null;
  /** Grund, wenn `location` fehlt */
  locationMissing?: MissingReason;
  environment: PlotEnvironment | null;
  environmentMissing?: MissingReason;
  planning: (Pick<Planning, 'hits' | 'checked'> & { hint?: Planning['hint'] }) | null;
  planningMissing?: MissingReason;
  /** Zuschnitt des Grundstücks (plotShape); null ohne Grundstück */
  plot?: PlotShape | null;
  /** Kennzahlen des Baukörpers der Variante; null = noch kein Baukörper */
  massing?: MassingInputs | null;
  /** Stufe 3: Besonnung des Grundstücks; fehlt → sunMissing */
  sun?: PlotSun | null;
  sunMissing?: MissingReason;
  sunSource?: CriterionSource;
  /** Stufe 3: Querungen auf dem Schulweg; fehlt → schoolRouteMissing */
  schoolRoute?: SchoolRouteInputs | null;
  schoolRouteMissing?: MissingReason;
  /** Stufe 3: ÖPNV-Takt; fehlt → transitMissing */
  transit?: TransitInputs | null;
  transitMissing?: MissingReason;
  /** Stufe 5: Ziel-Datei ohne Gastronomie (vor dem Neuaufbau) */
  gastroMissing?: MissingReason;
  /** Stufe 5: Steigung auf den Alltagswegen; fehlt → gradientMissing */
  gradient?: GradientInputs | null;
  gradientMissing?: MissingReason;
}

/** Stufe 5: Steigung auf dem Fußweg zu einem Alltagsziel (terrain.ts) */
export interface GradientTarget {
  category: 'gp' | 'pharmacy' | 'supermarket' | 'stop';
  poiId: string;
  name?: string;
  length: number;
  minutes: number;
  /** steilstes 50-m-Stück (%) */
  maxGrade: number;
  /** größerer Wert von Anstieg und Abstieg (m) */
  climb: number;
}
export interface GradientInputs {
  targets: GradientTarget[];
  /** Messlänge der Steigung (m) */
  window: number;
  source: CriterionSource;
}

/** Kennzahlen der Variante (Statistik des Szenarios) */
export interface MassingInputs {
  /** BGF in m² */
  gfa: number;
  /** GFZ (BGF / Grundstücksfläche) */
  far: number;
  grz?: number;
  units?: number;
}

/** Eintrag der Prüfliste (gespeichert); fehlt = offen */
export interface ChecklistEntry {
  status: ChecklistStatus;
  note?: string;
  at: string;
  by?: string;
}

/** Markierung „geprüft“ je Kriterium (Art, Zeit, Name) */
export interface SuitabilityMark {
  kind: 'found' | 'missing';
  at: string;
  by?: string;
}

const NEAREST_CATS: PoiCategory[] = ['kita', 'primary_school', 'playground', 'park', 'forest', 'supermarket', 'bakery', 'drugstore', 'gp', 'pharmacy', 'doctor', 'rail', 'tram', 'bus', 'culture', 'carsharing', 'gastro'];
/** Hauptstraßen für die Straßenanbindung (trunk ist im Plan primary) */
const MAIN_ROAD = new Set<StreetClass>(['primary', 'secondary']);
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
  let gastro = 0;
  for (const p of map.pois) {
    const net = walk.poiNet[p.id] ?? Infinity;
    if (SUPPLY_CATS.has(p.category) && net <= SUPPLY_WALK_M) supply++;
    if (p.category === 'gastro' && net <= GASTRO_WALK_M) gastro++;
  }
  const s = map.structure.facts.nearestStop;
  const osm = map.sources[0];
  const pts = (f: number[]): Point2[] => {
    const out: Point2[] = [];
    for (let i = 0; i + 1 < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
    return out;
  };
  const ring = pts(map.base.plot ?? []);
  const streets = (map.base.streets ?? []).map((st) => ({ pts: pts(st.pts), cls: st.cls, ...(st.name ? { name: st.name } : {}) }));
  const access = ring.length >= 3 ? plotAccess(ring, streets) : undefined;
  const mainRoad = ring.length >= 3 ? nearestStreet(ring, streets.filter((st) => MAIN_ROAD.has(st.cls))) : undefined;
  return {
    nearest,
    ...(s ? { stop: { net: Math.round(s.net), kind: s.kind, ...(s.name ? { name: s.name } : {}) } } : {}),
    supplyWithinWalk: supply,
    gastroWithinWalk: gastro,
    ...(mainRoad ? { mainRoad } : {}),
    axesAtPlot: map.structure.facts.axesAtPlot ?? 0,
    greenShare500: map.layers.greenShare500,
    ...(access ? { access } : {}),
    radius: map.base.radius,
    source: { id: 'site-map', name: `${osm?.name ?? 'OpenStreetMap'}, eigene Wegeberechnung`, ...(osm?.stand ? { stand: osm.stand } : {}) },
  };
}

/* ------------------------------------------------------------------ */
/* Zuschnitt und Erschließung (Grundstücksring in Metern)             */
/* ------------------------------------------------------------------ */

export interface PlotShape {
  /** Fläche (m²) */
  area: number;
  /** Fläche / kleinstes umschließendes Rechteck (1 = Rechteck) */
  compactness: number;
  /** Mindestbreite: kleinste Ausdehnung der konvexen Hülle über alle Richtungen (m) */
  width: number;
  /** Tiefe quer zur Mindestbreite (m) */
  depth: number;
  /** kleinster Innenwinkel an einer konvexen Ecke (Grad), nach Glätten von Knicken unter 0,5 m Stich */
  minAngle: number;
}

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;
const dot = (a: Point2, b: Point2) => a.x * b.x + a.y * b.y;
const len = (a: Point2) => Math.hypot(a.x, a.y);
const signedArea = (r: readonly Point2[]) => r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]!), 0) / 2;

/** Abstand eines Punkts zur Strecke a–b und der nächste Punkt darauf */
function nearestOnSegment(p: Point2, a: Point2, b: Point2): { d: number; q: Point2 } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  const q = { x: a.x + ab.x * t, y: a.y + ab.y * t };
  return { d: len(sub(p, q)), q };
}

function pointInRing(p: Point2, r: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Ecken mit weniger als `tol` m Stich zur Verbindung der Nachbarn entfernen (kleinste zuerst) – Vermessungsknicke zählen nicht als Ecke */
function simplifyRing(ring: readonly Point2[], tol = 0.5): Point2[] {
  const r = ring.filter((p, i) => len(sub(p, ring[(i + 1) % ring.length]!)) > 0.01);
  while (r.length > 3) {
    let best = -1;
    let bestD = tol;
    for (let i = 0; i < r.length; i++) {
      const d = nearestOnSegment(r[i]!, r[(i - 1 + r.length) % r.length]!, r[(i + 1) % r.length]!).d;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) break;
    r.splice(best, 1);
  }
  return r;
}

function convexHull(pts: readonly Point2[]): Point2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const half = (list: Point2[]) => {
    const h: Point2[] = [];
    for (const q of list) {
      while (h.length >= 2 && cross(sub(h[h.length - 1]!, h[h.length - 2]!), sub(q, h[h.length - 2]!)) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}

/** Zuschnitt aus dem Grundstücksring (lokale Meter): Fläche, Rechteckigkeit, Mindestbreite und -tiefe, spitzester Winkel */
export function plotShape(ring: readonly Point2[]): PlotShape | null {
  const r = simplifyRing(ring);
  if (r.length < 3) return null;
  const area = Math.abs(signedArea(r));
  if (!(area > 1)) return null;
  const hull = convexHull(r);
  let width = Infinity;
  let depth = 0;
  let rect = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const e = sub(hull[(i + 1) % hull.length]!, a);
    const l = len(e);
    if (l < 1e-6) continue;
    const u = { x: e.x / l, y: e.y / l };
    const v = { x: -u.y, y: u.x };
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const q of hull) {
      const d = sub(q, a);
      const pu = dot(d, u);
      const pv = dot(d, v);
      u0 = Math.min(u0, pu);
      u1 = Math.max(u1, pu);
      v0 = Math.min(v0, pv);
      v1 = Math.max(v1, pv);
    }
    const w = v1 - v0;
    if (w < width) {
      width = w;
      depth = u1 - u0;
    }
    rect = Math.min(rect, w * (u1 - u0));
  }
  const ccw = signedArea(r) > 0;
  let minAngle = 180;
  for (let i = 0; i < r.length; i++) {
    const b = r[i]!;
    const ba = sub(r[(i - 1 + r.length) % r.length]!, b);
    const bc = sub(r[(i + 1) % r.length]!, b);
    // konvexe Ecke: Drehung im Umlaufsinn des Rings
    const turn = cross(sub(b, r[(i - 1 + r.length) % r.length]!), sub(r[(i + 1) % r.length]!, b));
    if (ccw ? turn <= 0 : turn >= 0) continue;
    const ang = (Math.acos(Math.max(-1, Math.min(1, dot(ba, bc) / (len(ba) * len(bc) || 1)))) * 180) / Math.PI;
    minAngle = Math.min(minAngle, ang);
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { area: Math.round(area), compactness: Math.round((area / rect) * 1000) / 1000, width: r1(width), depth: r1(depth), minAngle: Math.round(minAngle) };
}

/** nächste Straße (Luftlinie vom Grundstücksrand, 0 = berührt bzw. im Grundstück) */
export function nearestStreet(ring: readonly Point2[], streets: readonly { pts: readonly Point2[]; name?: string }[]): { distance: number; name?: string } | undefined {
  let best: { distance: number; name?: string } | undefined;
  for (const st of streets) {
    for (let i = 0; i < st.pts.length; i++) {
      const p = st.pts[i]!;
      // Punkt im Grundstück: 0
      let d = pointInRing(p, ring) ? 0 : Infinity;
      for (let k = 0; k < ring.length && d > 0; k++) d = Math.min(d, nearestOnSegment(p, ring[k]!, ring[(k + 1) % ring.length]!).d);
      // Streckenmitte gegen die Ecken des Grundstücks (lange Stücke ohne Stützpunkt nahe am Grundstück)
      if (i > 0) for (const q of ring) d = Math.min(d, nearestOnSegment(q, st.pts[i - 1]!, p).d);
      if (!best || d < best.distance) best = { distance: Math.round(d), ...(st.name ? { name: st.name } : {}) };
    }
  }
  return best;
}

export interface PlotAccess {
  /** Länge des Grundstücksrands mit befahrbarer Straße davor (m) */
  frontage: number;
  /**
   * Stufe 5: Front an Hauptachsen für die Erdgeschoss-Frequenz – je Messpunkt Hauptstraße 1, sonst Sammelstraße 0,5 (m); fehlt bei
   * älteren Eingaben
   */
  mainFrontage?: number;
  /** Stufe 5: Name der Hauptachse (Haupt- vor Sammelstraße) mit der längsten Front */
  mainStreet?: string;
  /** beste Zufahrt (mind. ACCESS_MIN_M Front): Anliegerstraße vor Sammelstraße vor Hauptstraße vor Wirtschaftsweg */
  cls: AccessClass;
  /** Name der Straße dieser Klasse mit der längsten Front */
  street?: string;
  /** Front je Klasse (m) */
  byClass: Partial<Record<AccessClass, number>>;
}

/** Straßenklasse des Plans → Klasse der Zufahrt (nicht befahrbar bzw. Autobahn: keine) */
const ACCESS_OF: Partial<Record<StreetClass, Exclude<AccessClass, 'none'>>> = { primary: 'arterial', secondary: 'arterial', tertiary: 'collector', residential: 'local', service: 'service' };
/** höchster Abstand Grundstücksrand – Straßenachse (m), je Klasse (halbe Straßenbreite mit Gehweg und Vorgarten) */
export const ACCESS_REACH_M: Record<Exclude<AccessClass, 'none'>, number> = { arterial: 25, collector: 18, local: 14, service: 8 };
/** so viel Front braucht eine Klasse, um als Zufahrt zu zählen (m) */
export const ACCESS_MIN_M = 5;
const ACCESS_RANK: Exclude<AccessClass, 'none'>[] = ['local', 'collector', 'arterial', 'service'];
/** Abstand der Messpunkte entlang des Rands (m) */
const ACCESS_STEP_M = 2;

/**
 * Straßenfront und Zufahrt: Messpunkte alle 2 m entlang des Rands; ein Punkt liegt an einer Straße, wenn die Achse einer befahrbaren
 * Straße höchstens ACCESS_REACH_M entfernt ist, außerhalb des Grundstücks liegt und nach außen zeigt (innerhalb ±70° der
 * Außennormalen; berührt die Achse den Rand, zählt sie immer). Die Straße kann vor einem Nachbarhaus liegen, wenn das Grundstück
 * nur über Eck angrenzt – die Richtungsprüfung hält das klein.
 */
export function plotAccess(plot: readonly Point2[], streets: readonly { pts: readonly Point2[]; cls: StreetClass; name?: string }[]): PlotAccess {
  const ring = [...plot];
  const ccw = signedArea(ring) > 0;
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const m = Math.max(...Object.values(ACCESS_REACH_M)) + 1;
  const box = { x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, y0: Math.min(...ys) - m, y1: Math.max(...ys) + m };
  type Seg = { a: Point2; b: Point2; cls: Exclude<AccessClass, 'none'>; name?: string };
  const segs: Seg[] = [];
  for (const st of streets) {
    const cls = ACCESS_OF[st.cls];
    if (!cls) continue;
    for (let i = 1; i < st.pts.length; i++) {
      const a = st.pts[i - 1]!;
      const b = st.pts[i]!;
      if (Math.max(a.x, b.x) < box.x0 || Math.min(a.x, b.x) > box.x1 || Math.max(a.y, b.y) < box.y0 || Math.min(a.y, b.y) > box.y1) continue;
      segs.push({ a, b, cls, ...(st.name ? { name: st.name } : {}) });
    }
  }
  const byClass: Partial<Record<AccessClass, number>> = {};
  const byName = new Map<string, number>();
  let frontage = 0;
  let mainFrontage = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const e = sub(ring[(i + 1) % ring.length]!, p);
    const l = len(e);
    if (l < 0.01) continue;
    const n = ccw ? { x: e.y / l, y: -e.x / l } : { x: -e.y / l, y: e.x / l };
    const k = Math.max(1, Math.round(l / ACCESS_STEP_M));
    const piece = l / k;
    for (let j = 0; j < k; j++) {
      const t = (j + 0.5) / k;
      const sp = { x: p.x + e.x * t, y: p.y + e.y * t };
      const hit = new Map<Exclude<AccessClass, 'none'>, string | undefined>();
      for (const sg of segs) {
        const { d, q } = nearestOnSegment(sp, sg.a, sg.b);
        if (d > ACCESS_REACH_M[sg.cls]) continue;
        if (d >= 1.5 && (dot(sub(q, sp), n) < Math.cos((70 * Math.PI) / 180) * d || pointInRing(q, ring))) continue;
        if (!hit.has(sg.cls) || (!hit.get(sg.cls) && sg.name)) hit.set(sg.cls, sg.name);
      }
      if (!hit.size) continue;
      frontage += piece;
      mainFrontage += hit.has('arterial') ? piece : hit.has('collector') ? piece / 2 : 0;
      for (const [c, name] of hit) {
        byClass[c] = (byClass[c] ?? 0) + piece;
        if (name) byName.set(`${c}|${name}`, (byName.get(`${c}|${name}`) ?? 0) + piece);
      }
    }
  }
  const cls: AccessClass = ACCESS_RANK.find((c) => (byClass[c] ?? 0) >= ACCESS_MIN_M) ?? (frontage > 0 ? (ACCESS_RANK.find((c) => byClass[c]) ?? 'none') : 'none');
  let street: string | undefined;
  let best = 0;
  for (const [k, v] of byName) {
    const [c, name] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    if (c === cls && v > best) {
      best = v;
      street = name;
    }
  }
  let mainStreet: string | undefined;
  for (const c of ['arterial', 'collector']) {
    let bestMain = 0;
    for (const [k, v] of byName) {
      if (k.startsWith(`${c}|`) && v > bestMain) {
        bestMain = v;
        mainStreet = k.slice(c.length + 1);
      }
    }
    if (mainStreet) break;
  }
  for (const c of Object.keys(byClass) as AccessClass[]) byClass[c] = Math.round(byClass[c]!);
  return { frontage: Math.round(frontage), mainFrontage: Math.round(mainFrontage), cls, ...(street ? { street } : {}), ...(mainStreet ? { mainStreet } : {}), byClass };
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
  /** Lärm: ruhige Seite (gleiche Einheit wie `value`) */
  quiet?: { value: number; below?: boolean };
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

const TRANSIT_SOURCE: CriterionSource = { id: 'gtfs', name: 'gtfs.de, Deutschland-Feed (Daten: DELFI e.V.), CC BY 4.0 – Abfahrten werktags 7–9 Uhr' };
const SCHOOL_SOURCE: CriterionSource = { id: 'school-route', name: 'OpenStreetMap, eigene Wegeberechnung – Querungen von Hauptstraßen auf dem Weg zur nächsten Grundschule' };

function schoolRouteRaw(inp: SuitabilityInputs, def: CriterionDef): Raw {
  const sr = inp.schoolRoute;
  if (!sr) return missingRaw('count', inp.schoolRouteMissing ?? (inp.location ? 'no-answer' : (inp.locationMissing ?? 'no-site-map')), inp.schoolRouteMissing === 'no-crossing-data' ? SCHOOL_SOURCE : null);
  const count = (a: string) => sr.crossings.filter((c) => c.aid === a).length;
  const base = curveScore(def.curve ?? SCHOOL_ROUTE_CURVE, sr.unsecured);
  const score = Math.max(0, base - SCHOOL_SECURED_PENALTY * Math.min(SCHOOL_SECURED_MAX, sr.secured));
  const streets = [...new Set(sr.crossings.map((c) => c.street).filter((x): x is string => !!x))].join(', ');
  return {
    unit: 'count',
    value: sr.unsecured,
    classScore: score,
    source: sr.source,
    link: 'reach',
    target: { poiId: sr.school.poiId, minutes: sr.school.minutes, ...(sr.school.name ? { name: sr.school.name } : {}) },
    note: { secured: sr.secured, unsecured: sr.unsecured, signals: count('signals'), marked: count('marked'), island: count('island'), securedPenalty: SCHOOL_SECURED_PENALTY, ...(streets ? { streets } : {}) },
  };
}

function transitRaw(inp: SuitabilityInputs): Raw {
  const tr = inp.transit;
  if (!tr) return missingRaw('perhour', inp.transitMissing ?? 'no-timetable', TRANSIT_SOURCE);
  const total = Object.values(tr.perHour).reduce((a, b) => a + b, 0);
  const note: Record<string, string | number> = { stops: tr.stops, refDate: tr.refDate, method: tr.method };
  for (const [m, v] of Object.entries(tr.perHour)) if (v > 0) note[m] = v;
  for (const [m, l] of Object.entries(tr.lines)) if (l?.length) note[`lines_${m}`] = l.join(', ');
  return { unit: 'perhour', value: Math.round(total * 10) / 10, source: tr.source, link: 'reach', note };
}

function sunRaw(id: 'sun_march' | 'sun_winter', inp: SuitabilityInputs): Raw {
  const s = inp.sun;
  const source = inp.sunSource ?? { id: 'plot-sun', name: 'Besonnungsrechnung PLOTRA (21.3./21.12., Nachbargebäude) – orientierend, ersetzt kein Gutachten' };
  if (!s) return missingRaw('share', inp.sunMissing ?? 'pending', source);
  const d = id === 'sun_march' ? s.march : s.winter;
  return { unit: 'share', value: d.share, source, note: { meanHours: d.meanHours, minHours: d.minHours, freeHours: d.freeHours, points: s.points, spacing: s.spacing, buildings: s.buildings, basis: s.basis, ...(s.fromPlan ? { fromPlan: s.fromPlan } : {}) } };
}

/** Stufe 5: Steigung auf den Wegen zu Hausarzt, Apotheke, Supermarkt und Haltestelle – maßgebend ist der steilste Weg */
function gradientRaw(inp: SuitabilityInputs): Raw {
  const g = inp.gradient;
  const fallback: CriterionSource = { id: 'terrain', name: 'AWS Terrain Tiles (Mapzen/Joerd, Terrarium) – Steigung auf den Fußwegen' };
  if (!g) return missingRaw('percent', inp.gradientMissing ?? (inp.location ? 'pending' : (inp.locationMissing ?? 'no-site-map')), fallback);
  const worst = [...g.targets].sort((a, b) => b.maxGrade - a.maxGrade)[0]!;
  const note: Record<string, string | number> = { worst: worst.category, window: g.window, climb: Math.max(...g.targets.map((t) => t.climb)) };
  for (const t of g.targets) {
    note[`grade_${t.category}`] = t.maxGrade;
    note[`climb_${t.category}`] = t.climb;
  }
  return { unit: 'percent', value: worst.maxGrade, source: g.source, link: 'reach', target: { poiId: worst.poiId, minutes: worst.minutes, ...(worst.name ? { name: worst.name } : {}) }, note };
}

function locationRaw(id: CriterionId, inp: SuitabilityInputs, def: CriterionDef): Raw {
  if (id === 'school_route') return schoolRouteRaw(inp, def);
  if (id === 'transit_frequency') return transitRaw(inp);
  if (id === 'gradient') return gradientRaw(inp);
  const loc = inp.location;
  const unit: CriterionUnit = id === 'supply_mix' || id === 'gastro' ? 'count' : 'm';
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
    case 'gastro': {
      if (inp.gastroMissing || loc.gastroWithinWalk === undefined) return missingRaw('count', inp.gastroMissing ?? 'no-gastro-data', loc.source);
      const near = loc.nearest.gastro;
      return {
        unit: 'count',
        value: loc.gastroWithinWalk,
        source: loc.source,
        link: 'reach',
        ...(near ? { target: { poiId: near.poiId, minutes: near.minutes, ...(near.name ? { name: near.name } : {}) } } : {}),
        note: { walkM: GASTRO_WALK_M, ...(near ? { nearestM: near.length } : {}) },
      };
    }
    case 'road_access': {
      const src: CriterionSource = { id: 'site-map', name: `${loc.source.name} – Hauptstraßen im Ausschnitt (Luftlinie vom Grundstücksrand)`, ...(loc.source.stand ? { stand: loc.source.stand } : {}) };
      if (!loc.mainRoad) return { unit: 'm', value: null, valueClass: 'none-in-area', classScore: 0, source: src, note: { radius: loc.radius } };
      return { unit: 'm', value: loc.mainRoad.distance, source: src, link: 'layers', note: { ...(loc.mainRoad.name ? { name: loc.mainRoad.name } : {}) } };
    }
    case 'ground_floor': {
      const src: CriterionSource = { id: 'site-map', name: `${loc.source.name} – Hauptachsen und Straßenfront am Grundstücksrand`, ...(loc.source.stand ? { stand: loc.source.stand } : {}) };
      const a = loc.access;
      if (!a || a.mainFrontage === undefined) return missingRaw('m', 'no-answer', src);
      return {
        unit: 'm',
        value: a.mainFrontage,
        source: src,
        link: 'layers',
        note: { arterial: a.byClass.arterial ?? 0, collector: a.byClass.collector ?? 0, axes: loc.axesAtPlot ?? 0, ...(a.mainStreet ? { street: a.mainStreet } : {}) },
      };
    }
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
  const source: CriterionSource = { id: 'uba-noise', name: 'UBA Lärmkartierung 2022 (Runde 4), lauteste Stelle und ruhige Seite am Grundstücksrand' };
  const miss = envMissing(inp, s) ?? (inp.environment?.noise ? null : 'service-failed');
  if (miss) return missingRaw('db', miss, source);
  const n = inp.environment!.noise!;
  const m = id === 'noise_lden' ? 'lden' : 'lnight';
  const threshold = m === 'lden' ? 55 : 50;
  const side = (v: number | null) => (v === null ? { value: threshold, below: true } : { value: Math.round(v * 10) / 10 });
  const loud = side(n[m]);
  // die ruhige Seite ist nie lauter als die lauteste Stelle (identify entlang des ganzen Rands)
  const q = n.quiet ? side(n.quiet[m]) : null;
  const quiet = q && !loud.below && (q.below || q.value <= loud.value) ? q : q ? loud : null;
  const note = { coverage: n.coverage, ...(n.agglomeration ? { agglomeration: n.agglomeration } : {}), ...(n.quiet ? { quietDistance: Math.round(n.quiet.distanceM) } : { quietMissing: 1 }) };
  return { unit: 'db', ...loud, ...(quiet ? { quiet } : {}), source, note };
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

const FLOOD_LAYERS = ['saxony-flood-zones', 'by-ueg', 'germany-flood-hazard-bfg', ...FLOOD_ZONE_LAYERS];

/**
 * Überschwemmungsgebiete der übrigen Länder und der BfG (Punktabfrage in der Mitte des Flurstücks, Dok. 128 §C2): ein Treffer heißt
 * festgesetzt oder vorläufig gesichert (§ 76 WHG, beides mit den Bauverboten des § 78 WHG); eine Antwort ohne Treffer klärt die
 * Festsetzung (eine HQ100-Fläche ist dann nur Gefahrenfläche).
 */
function floodZones(inp: SuitabilityInputs): { hit?: PlanningHit; checked: boolean } {
  const pl = planningLayer(inp, FLOOD_ZONE_LAYERS);
  const hit = pl?.hits.find((h) => h.layerId !== 'de-uesg-bfg') ?? pl?.hits[0];
  return { ...(hit ? { hit } : {}), checked: !!pl?.checked };
}

function floodRaw(inp: SuitabilityInputs): Raw {
  const env = inp.environment;
  const h = env?.hazards;
  const classes = { ...CLASS_SCORES.flood };
  const state = ['hazards-sn-ueg', 'hazards-by-ueg'].map((id) => envSource(env, id)).filter((s): s is EnvSource => !!s);
  const bfg = envSource(env, 'hazards-bfg');
  if (h && h.floodHQ100 !== undefined) {
    const names = [bfg && bfg.ok ? 'BfG Hochwassergefahrenflächen' : null, ...state.filter((s) => s.ok).map((s) => (s.id === 'hazards-sn-ueg' ? 'LfULG Sachsen, Überschwemmungsgebiete' : 'LfU Bayern, Überschwemmungsgebiete'))].filter(Boolean);
    const source: CriterionSource = { id: 'hazards-flood', name: `${names.join('; ')} – am Grundstück` };
    const zones = floodZones(inp);
    if (zones.checked) source.name = `${source.name}; Überschwemmungsgebiete ${zones.hit ? `(${zones.hit.layerName}: ${zones.hit.label})` : 'der Länder/BfG'} – Mitte des Flurstücks`;
    const designated = h.floodDesignated || !!zones.hit;
    const cleared = h.floodDesignated === false || zones.checked;
    const cls = designated ? 'designated' : h.floodHQ100 ? (cleared ? 'hq100' : 'hq100-open') : h.floodHQextrem ? 'extreme' : 'none';
    return { unit: 'class', value: null, valueClass: cls, classScore: classes[cls], classes, source, excluded: EXCLUSION_CLASSES.flood!.includes(cls) };
  }
  // Rückfall: Punktabfrage der Standortanalyse (Mitte des Flurstücks)
  const pl = planningLayer(inp, FLOOD_LAYERS);
  if (pl?.checked) {
    const designated = pl.hits.some((x) => x.layerId === 'by-ueg' || (FLOOD_ZONE_LAYERS as readonly string[]).includes(x.layerId) || (x.layerId === 'saxony-flood-zones' && /festgesetzt|^1$|überschwemmungsgebiet(?!.*gefährdet)/i.test(`${x.sublayer ?? ''} ${x.label}`)));
    const endangered = pl.hits.some((x) => x.layerId === 'saxony-flood-zones') && !designated;
    const hq100 = pl.hits.some((x) => x.layerId === 'germany-flood-hazard-bfg');
    const stateChecked = inp.planning!.checked.some((c) => (c.layerId === 'saxony-flood-zones' || c.layerId === 'by-ueg' || (FLOOD_ZONE_LAYERS as readonly string[]).includes(c.layerId)) && c.ok);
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

/** Störfalldienste der Länder (hazards.ts) */
const SEVESO_SOURCES: Record<string, string> = {
  'hazards-sn-stoerfall': 'LfULG Sachsen, Betriebsbereiche nach Störfall-Verordnung',
  'hazards-hh-stoerfall': 'Hamburg BUE, Störfallbetriebe',
  'hazards-sl-stoerfall': 'Saarland LUA, Seveso-Betriebsbereiche',
};

/**
 * Störfall (Stufe 4: Sachsen, Hamburg, Saarland). Ausschlussgrund ≤ SEVESO_EXCLUSION_M oder innerhalb des Achtungsabstands, den das
 * Land nennt (Saarland). Ohne Dienst für alle Länder im Umkreis von 1,5 km fehlt der Wert.
 */
function sevesoRaw(inp: SuitabilityInputs): Raw {
  const used = Object.keys(SEVESO_SOURCES).map((id) => envSource(inp.environment, id)).filter((x): x is EnvSource => !!x);
  const source: CriterionSource = used.length
    ? { id: used.length === 1 ? used[0]!.id : 'hazards-stoerfall', name: `${used.map((u) => SEVESO_SOURCES[u.id]).join('; ')} (Umkreis 3 km)` }
    : { id: 'seveso', name: 'Betriebsbereiche nach Störfall-Verordnung' };
  if (!inp.environment) return missingRaw('m', inp.environmentMissing ?? 'pending', source);
  if (!used.length) return missingRaw('m', 'not-in-state', source);
  if (used.some((u) => !u.ok)) return missingRaw('m', 'service-failed', source);
  const sv = inp.environment.hazards?.seveso;
  if (!sv) return { unit: 'm', value: null, valueClass: 'none', classScore: 100, source };
  const inside = sv.guidanceDistanceM !== undefined && sv.distanceM <= sv.guidanceDistanceM;
  const note = { ...(sv.name ? { name: sv.name } : {}), ...(sv.guidanceDistanceM !== undefined ? { guidance: sv.guidanceDistanceM } : {}) };
  return { unit: 'm', value: sv.distanceM, source, excluded: sv.distanceM <= SEVESO_EXCLUSION_M || inside, ...(Object.keys(note).length ? { note } : {}) };
}

const MONUMENT_SOURCE_IDS = /^denkmal-/;

/** Denkmal: Landesdienste am Grundstück (Stufe 4), sonst Standortanalyse (Bayern, Berlin) */
function monumentRaw(inp: SuitabilityInputs): Raw {
  const classes: Record<string, number> = { ...CLASS_SCORES.monument };
  const env = inp.environment;
  const m = env?.monument;
  const srcs = (env?.sources ?? []).filter((s) => MONUMENT_SOURCE_IDS.test(s.id));
  if (m) {
    const used = srcs.filter((s) => m.sourceIds.includes(s.id));
    const source: CriterionSource = { id: used.length === 1 ? used[0]!.id : 'denkmal', name: `${used.map((s) => s.name_de.replace(/, Datenbezug.*$/, '')).join('; ') || 'Denkmaldienst des Landes'} – am Grundstück` };
    const note = m.names?.length ? { name: m.names.join('; ') } : undefined;
    if (m.cls === 'none' && m.partial) return { ...missingRaw('class', 'partial-coverage', source), classes };
    return { unit: 'class', value: null, valueClass: m.cls, classScore: classes[m.cls], classes, source, excluded: EXCLUSION_CLASSES.monument!.includes(m.cls), ...(note ? { note } : {}) };
  }
  const viaPlanning = planningClassRaw(inp, 'monument', MONUMENT_LAYERS, monumentClass, 'not-in-state');
  if (!viaPlanning.missing || viaPlanning.missing !== 'not-in-state') return viaPlanning;
  // kein Katalogdienst: Landesdienst ausgefallen, Umweltdaten noch offen oder kein Dienst für das Land
  if (!env) return { ...missingRaw('class', inp.environmentMissing ?? 'pending'), classes };
  if (srcs.some((s) => !s.ok)) return { ...missingRaw('class', 'service-failed', { id: 'denkmal', name: srcs.map((s) => s.name_de.replace(/, Datenbezug.*$/, '')).join('; ') }), classes };
  return viaPlanning;
}

/** Bergbau/Altbergbau (Stufe 4, Sachsen): Hohlraum/Sperrbereich und Baubeschränkungsgebiet am Grundstück sind Ausschlussgründe */
function miningRaw(inp: SuitabilityInputs): Raw {
  const classes: Record<string, number> = { ...CLASS_SCORES.mining };
  const env = inp.environment;
  const srcs = (env?.sources ?? []).filter((s) => s.id.startsWith('mining-'));
  const source: CriterionSource = { id: 'mining-sn', name: 'Sächsisches Oberbergamt: Hohlraumkarte, Berechtsamskarte, Bergaufsicht – am Grundstück' };
  if (!env) return { ...missingRaw('class', inp.environmentMissing ?? 'pending', source), classes };
  if (!srcs.length) return { ...missingRaw('class', 'not-in-state', { id: 'mining', name: 'Bergbaudienste der Länder' }), classes };
  if (srcs.some((s) => !s.ok) || !env.mining) return { ...missingRaw('class', 'service-failed', source), classes };
  const m = env.mining;
  const note = { ...(m.names?.length ? { name: m.names.join('; ') } : {}), ...(m.operationM !== undefined ? { operationM: m.operationM } : {}) };
  return { unit: 'class', value: null, valueClass: m.cls, classScore: classes[m.cls], classes, source, excluded: EXCLUSION_CLASSES.mining!.includes(m.cls), ...(Object.keys(note).length ? { note } : {}) };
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
      return monumentRaw(inp);
    case 'mining':
      return miningRaw(inp);
    case 'contamination':
      return missingRaw('class', 'not-available', { id: 'contamination', name: 'Altlastenkataster des Landes (in PLOTRA nicht angebunden)' });
    default:
      return missingRaw('class', 'not-available');
  }
}

const PARAGRAPH_CLASS: Record<Planning['hint']['paragraph'], keyof typeof PLANNING_BASIS_SCORES> = { '30': 'b-plan', '34': 'inner', '35': 'outer', unknown: 'unknown' };

function planningRaw(id: CriterionId, inp: SuitabilityInputs, def: ProfileDef): Raw {
  switch (id) {
    case 'planning_basis': {
      const classes: Record<string, number> = { ...PLANNING_BASIS_SCORES };
      const source: CriterionSource = { id: 'planning-basis', name: 'Standortanalyse: Hinweis aus Bebauungsplänen und Umgebungsbebauung (100 m) – keine Auskunft der Behörde' };
      if (!inp.planning) return { ...missingRaw('class', inp.planningMissing ?? 'pending', source), classes };
      if (!inp.planning.hint) return { ...missingRaw('class', 'no-answer', source), classes };
      const cls = PARAGRAPH_CLASS[inp.planning.hint.paragraph] ?? 'unknown';
      return { unit: 'class', value: null, valueClass: cls, classScore: classes[cls], classes, source, excluded: EXCLUSION_CLASSES.planning_basis!.includes(cls) };
    }
    case 'floor_area': {
      const source: CriterionSource = { id: 'scenario', name: 'Kennzahlen der Variante (Baukörper aus Generator oder eigener Planung)' };
      const mm = inp.massing;
      if (!mm || !(mm.gfa > 0) || !(mm.far > 0)) return missingRaw('ratio', 'no-massing', source);
      return { unit: 'ratio', value: Math.round(mm.far * 100) / 100, source, note: { gfa: Math.round(mm.gfa), ...(mm.grz !== undefined ? { grz: Math.round(mm.grz * 100) / 100 } : {}), ...(mm.units !== undefined ? { units: mm.units } : {}) } };
    }
    case 'plot_compactness':
    case 'plot_width':
    case 'plot_angle': {
      const unit: CriterionUnit = id === 'plot_compactness' ? 'share' : id === 'plot_width' ? 'm' : 'deg';
      const source: CriterionSource = { id: 'plot', name: 'Grundstücksgrenze der Variante, eigene Berechnung' };
      const sh = inp.plot;
      if (!sh) return missingRaw(unit, 'no-plot', source);
      if (id === 'plot_compactness') return { unit, value: sh.compactness, source, note: { area: sh.area } };
      if (id === 'plot_width') return { unit, value: sh.width, source, note: { depth: sh.depth, area: sh.area } };
      return { unit, value: sh.minAngle, source };
    }
    case 'frontage':
    case 'access': {
      const loc = inp.location;
      const unit: CriterionUnit = id === 'frontage' ? 'm' : 'class';
      const classes = id === 'access' ? { ...def.accessScores } : undefined;
      const base = (r: Raw): Raw => (classes ? { ...r, classes } : r);
      if (!loc) return base(missingRaw(unit, inp.locationMissing ?? 'no-site-map'));
      const source: CriterionSource = { id: 'site-map', name: `${loc.source.name.split(',')[0]}, Straßen am Grundstücksrand (eigene Berechnung)`, ...(loc.source.stand ? { stand: loc.source.stand } : {}) };
      const a = loc.access;
      if (!a) return base(missingRaw(unit, 'no-answer', source));
      const note = { ...(a.street ? { street: a.street } : {}) };
      if (id === 'frontage') return { unit, value: a.frontage, source, note };
      return { unit, value: null, valueClass: a.cls, classScore: def.accessScores[a.cls], classes, source, note };
    }
    default:
      return missingRaw('class', 'not-available');
  }
}

function rawFor(d: CriterionDef, area: SubAreaId, inp: SuitabilityInputs, def: ProfileDef): Raw {
  const id = d.id;
  if (area === 'location') return locationRaw(id, inp, d);
  if (area === 'planning') return planningRaw(id, inp, def);
  if (id === 'noise_lden' || id === 'noise_lnight') return noiseRaw(id, inp);
  if (id === 'sun_march' || id === 'sun_winter') return sunRaw(id, inp);
  if (id === 'green_share') return greenRaw(inp);
  return riskRaw(id, inp);
}

/* ------------------------------------------------------------------ */
/* Zusammenführen                                                     */
/* ------------------------------------------------------------------ */

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Gewichte einer Ebene auf 100 normieren (ganze Zahlen, Summe genau 100, Verfahren der größten Reste); Summe 0 → alle 0.
 * Stufe 5 (Entscheidung B): Eingabewerte sind frei (0–100), angezeigt und gerechnet wird der normierte Anteil.
 */
export function normalizeWeights(input: readonly number[]): number[] {
  const sum = input.reduce((a, b) => a + Math.max(0, b), 0);
  if (!(sum > 0)) return input.map(() => 0);
  const exact = input.map((w) => (Math.max(0, w) * 100) / sum);
  const out = exact.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, f: e - Math.floor(e) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    out[i]!++;
    rest--;
  }
  return out;
}

/** Gewichte eines Profils mit Anpassungen: normierte Rechengewichte, Standard und Eingabe je Teilbereich und Kriterium */
interface WeightView {
  def: ProfileDef;
  subDefault: Record<SubAreaId, number>;
  subInput: Record<SubAreaId, number>;
  critDefault: Map<CriterionId, number>;
  critInput: Map<CriterionId, number>;
  custom: boolean;
}

/** Eingabewert gültig: ganze Zahl im Bereich */
const validWeight = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= WEIGHT_MIN && v <= WEIGHT_MAX;

/**
 * Angepasste Gewichte anwenden. Ungültige Einträge und Ebenen mit Summe 0 fallen auf den Standard zurück (die Route prüft vorher);
 * Kriterien, die das Profil nicht hat, werden ignoriert.
 */
export function weightView(profile: SuitabilityProfileId, custom?: SuitabilityWeights | null): WeightView {
  const base = PROFILES[profile];
  const subDefault = { ...base.weights };
  const subInput = { ...base.weights };
  for (const a of SUB_AREA_IDS) {
    const v = custom?.subAreas?.[a];
    if (validWeight(v)) subInput[a] = v;
  }
  if (!SUB_AREA_IDS.some((a) => subInput[a] > 0)) Object.assign(subInput, subDefault);
  const subNorm = normalizeWeights(SUB_AREA_IDS.map((a) => subInput[a]));
  const critDefault = new Map<CriterionId, number>();
  const critInput = new Map<CriterionId, number>();
  const def: ProfileDef = { ...base, weights: Object.fromEntries(SUB_AREA_IDS.map((a, i) => [a, subNorm[i]!])) as Record<SubAreaId, number> };
  for (const a of SUB_AREA_IDS) {
    const list = base[a];
    let inputs = list.map((d) => {
      const v = custom?.criteria?.[d.id];
      return validWeight(v) ? v : d.weight;
    });
    if (!inputs.some((v) => v > 0)) inputs = list.map((d) => d.weight);
    const norm = normalizeWeights(inputs);
    list.forEach((d, i) => {
      critDefault.set(d.id, d.weight);
      critInput.set(d.id, inputs[i]!);
    });
    def[a] = list.map((d, i) => ({ ...d, weight: norm[i]! }));
  }
  const custom_ = SUB_AREA_IDS.some((a) => subInput[a] !== subDefault[a]) || [...critInput].some(([id, v]) => critDefault.get(id) !== v);
  return { def, subDefault, subInput, critDefault, critInput, custom: custom_ };
}

/** gespeicherte Anpassung auf das Nötige kürzen: nur gültige, vom Standard abweichende Einträge; null = Standard */
export function compactWeights(profile: SuitabilityProfileId, w: SuitabilityWeights | null | undefined): SuitabilityWeights | null {
  if (!w) return null;
  const v = weightView(profile, w);
  if (!v.custom) return null;
  const subAreas = Object.fromEntries(SUB_AREA_IDS.filter((a) => v.subInput[a] !== v.subDefault[a]).map((a) => [a, v.subInput[a]]));
  const criteria = Object.fromEntries([...v.critInput].filter(([id, x]) => v.critDefault.get(id) !== x));
  return { ...(Object.keys(subAreas).length ? { subAreas } : {}), ...(Object.keys(criteria).length ? { criteria } : {}) };
}

function subArea(id: SubAreaId, wv: WeightView, inp: SuitabilityInputs, marks: ReadonlyMap<CriterionId, SuitabilityMark>): SuitabilitySubArea {
  const def = wv.def;
  const defs = def[id];
  const weight = def.weights[id];
  const rows = defs.map((d) => {
    const raw = rawFor(d, id, inp, def);
    let score: number | null = null;
    let sides: SuitabilityCriterion['sides'];
    if (!raw.missing) {
      score = raw.classScore ?? (d.curve && raw.value !== null ? curveScore(d.curve, raw.value) : null);
      if (score !== null && raw.cap !== undefined) score = Math.min(score, raw.cap);
      // Lärm: laute und ruhige Seite gewichtet (die ruhige Seite macht ruhige Schlafräume möglich)
      if (raw.quiet && d.curve && score !== null && raw.value !== null) {
        const qs = curveScore(d.curve, raw.quiet.value);
        sides = { loud: { value: raw.value, ...(raw.below ? { below: true } : {}), score }, quiet: { ...raw.quiet, score: qs }, loudShare: def.noiseLoudShare };
        score = Math.round(def.noiseLoudShare * score + (1 - def.noiseLoudShare) * qs);
      }
    }
    return { d, raw, score, sides };
  });
  const total = defs.reduce((s, d) => s + d.weight, 0);
  const withData = rows.filter((r) => r.score !== null).reduce((s, r) => s + r.d.weight, 0);
  const criteria: SuitabilityCriterion[] = rows.map(({ d, raw, score, sides }) => {
    const share = withData > 0 && score !== null ? d.weight / withData : null;
    const kind: 'found' | 'missing' | null = raw.excluded ? 'found' : raw.missing && EXCLUSION_CAPABLE_MISSING.includes(d.id) ? 'missing' : null;
    const mark = kind ? marks.get(d.id) : undefined;
    const checked = !!mark && mark.kind === kind;
    return {
      id: d.id,
      weight: d.weight,
      defaultWeight: wv.critDefault.get(d.id) ?? d.weight,
      inputWeight: wv.critInput.get(d.id) ?? d.weight,
      unit: raw.unit,
      value: raw.value,
      ...(raw.below ? { below: true } : {}),
      ...(sides ? { sides } : {}),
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
  return { id, weight, defaultWeight: wv.subDefault[id], inputWeight: wv.subInput[id], score, dataBasis: Math.round(dataBasis * 1000) / 1000, provisional: score === null || dataBasis < MIN_DATA_BASIS, criteria };
}

/** Prüfliste ↔ Kriterium: derselbe Sachverhalt (die Prüfliste ist die einzige Stelle, an der er bestätigt wird) */
export const CHECKLIST_CRITERION: Partial<Record<ChecklistItemId, CriterionId>> = { contamination: 'contamination' };
const CRITERION_CHECKLIST = new Map(Object.entries(CHECKLIST_CRITERION).map(([k, v]) => [v, k as ChecklistItemId]));

/**
 * Markierungen, wie sie in die Rechnung eingehen: fehlende Auskunft eines Kriteriums mit Prüflistenpunkt (Altlasten) gilt als
 * geprüft, sobald der Punkt nicht mehr offen ist – frühere Häkchen „Altlastenauskunft fehlt“ zählen nicht mehr (die Datenbank
 * überführt sie in die Prüfliste).
 */
function effectiveMarks(marks: ReadonlyMap<CriterionId, SuitabilityMark>, checklist: ReadonlyMap<ChecklistItemId, ChecklistEntry>): Map<CriterionId, SuitabilityMark> {
  const out = new Map(marks);
  for (const [crit, item] of CRITERION_CHECKLIST) {
    if (out.get(crit)?.kind === 'missing') out.delete(crit);
    const e = checklist.get(item);
    if (e && e.status !== 'open') out.set(crit, { kind: 'missing', at: e.at, ...(e.by ? { by: e.by } : {}) });
  }
  return out;
}

/** Prüfliste für die Antwort: alle Punkte in fester Reihenfolge, offene ohne Eintrag */
export function checklistItems(checklist: ReadonlyMap<ChecklistItemId, ChecklistEntry>): SuitabilityChecklistItem[] {
  return CHECKLIST_ITEM_IDS.map((id) => {
    const e = checklist.get(id);
    const crit = CHECKLIST_CRITERION[id];
    return {
      id,
      group: CHECKLIST_GROUP[id],
      status: e?.status ?? 'open',
      ...(e?.note ? { note: e.note } : {}),
      ...(e ? { updatedAt: e.at, ...(e.by ? { updatedBy: e.by } : {}) } : {}),
      ...(crit ? { criterion: crit, ...(EXCLUSION_CAPABLE_MISSING.includes(crit) ? { blocksWhenOpen: true } : {}) } : {}),
    };
  });
}

/**
 * ein Profil rechnen; `marks`: als geprüft markierte Ausschlussgründe bzw. fehlende Prüfungen; `checklist`: Prüfliste Grundstück
 * (Status „Problem“ sperrt die Gesamtnote); `weights`: am Projekt angepasste Gewichte (Stufe 5). Gewichte ändern nur die Noten –
 * Ausschlussgründe und fehlende Ausschlusskriterien sperren auch bei Gewicht 0 (sie werden nie verrechnet).
 */
export function computeProfile(
  profile: SuitabilityProfileId,
  inp: SuitabilityInputs,
  marks: ReadonlyMap<CriterionId, SuitabilityMark> = new Map(),
  checklist: ReadonlyMap<ChecklistItemId, ChecklistEntry> = new Map(),
  weights?: SuitabilityWeights | null,
): SuitabilityProfile {
  const wv = weightView(profile, weights);
  const eff = effectiveMarks(marks, checklist);
  const areas = SUB_AREA_IDS.map((a) => subArea(a, wv, inp, eff));
  const blocks: SuitabilityBlock[] = [];
  const crits = areas.flatMap((a) => a.criteria);
  for (const c of crits) if (c.exclusion?.kind === 'found' && !c.exclusion.checked) blocks.push({ reason: 'exclusion', criterion: c.id });
  for (const id of CHECKLIST_ITEM_IDS) if (checklist.get(id)?.status === 'problem') blocks.push({ reason: 'checklist', item: id });
  for (const c of crits) if (c.exclusion?.kind === 'missing' && !c.exclusion.checked) blocks.push({ reason: 'missing', criterion: c.id });
  // ein Teilbereich mit Gewicht 0 zählt nicht in die Gesamtnote – vorläufig sperrt er dann nicht
  for (const a of areas) if (a.provisional && a.weight > 0) blocks.push({ reason: 'provisional', subArea: a.id });
  const wSum = areas.reduce((s, a) => s + a.weight, 0) || 1;
  const dataBasis = Math.round((areas.reduce((s, a) => s + a.weight * a.dataBasis, 0) / wSum) * 1000) / 1000;
  const score = blocks.length ? null : Math.round(areas.reduce((s, a) => s + a.weight * (a.score ?? 0), 0) / wSum);
  return { id: profile, subAreas: areas, score, dataBasis, blocks, customWeights: wv.custom };
}

/** alle Profile (der Browser wechselt ohne neue Anfrage) */
export function computeSuitability(
  inp: SuitabilityInputs,
  marks: ReadonlyMap<CriterionId, SuitabilityMark> = new Map(),
  checklist: ReadonlyMap<ChecklistItemId, ChecklistEntry> = new Map(),
  weights: Partial<Record<SuitabilityProfileId, SuitabilityWeights>> = {},
): Record<SuitabilityProfileId, SuitabilityProfile> {
  return Object.fromEntries(SUITABILITY_PROFILE_IDS.map((p) => [p, computeProfile(p, inp, marks, checklist, weights[p])])) as Record<SuitabilityProfileId, SuitabilityProfile>;
}
