// Umweltdaten des Standorts (Dok. 49 „Umweltfaktoren aus echten Daten“): gemeinsamer Vertrag der Anbieter Lärm (noise.ts),
// Besonnung (sun.ts) und Gefahren (hazards.ts). Die Feldnamen der Werte entsprechen den Generator-Typen FacadeNoiseLevel,
// FacadeSunLevel und SiteHazardsInput (@plotra/floorplan model), damit applyEnvironment sie unverändert in die Blockdaten
// (detailing.blocks[i].sideNoise / sideSun, building.environment.hazards) schreiben kann.

import type { LonLat, Point2 } from '../geo.js';

export type FacadeSide = 'right' | 'left' | 'start' | 'end';

/** Ein gerader Fassadenabschnitt eines Blocks in Projekt-Koordinaten (Meter, Ost = +x, Nord = +y). */
export interface FacadeSegment {
  blockIndex: number;
  side: FacadeSide;
  /** Index des Mittellinien-Segments (Längsseiten) bzw. 0 (Stirnseiten) */
  seg: number;
  a: Point2;
  b: Point2;
  /** Einheitsnormale nach außen */
  outward: Point2;
  /** Höhe Fußboden 1. Wohngeschoss und Traufe über Gelände (m) */
  zFirst: number;
  zTop: number;
  numberOfFloors: number;
  floorHeight: number;
  /** Mittellinien-Segment im Gebäude-Koordinatensystem (detailing.blocks[i].centerline), Längsseiten; für die Zuordnung je Abschnitt */
  center?: { a: Point2; b: Point2 };
}

export type NoiseClass = 'quiet' | 'moderate' | 'loud' | 'very_loud';
export type Lpb = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

/** Lärmwert einer Fassadenseite (wie FacadeNoiseLevel des Generators) plus Herleitung für Bericht und App */
export interface SideNoise {
  /** maßgeblicher Außenlärmpegel La (DIN 4109-2, UMW-L8) */
  levelDbA?: number;
  /** Lnight aller Quellen energetisch addiert, mit Eigenabschirmung (UMW-L9, Schlafräume) */
  levelNightDbA?: number;
  /** Lden aller Quellen energetisch addiert, mit Eigenabschirmung (UMW-L11, Freisitz) */
  levelDenDbA?: number;
  lpb?: Lpb;
  class?: NoiseClass;
  source_de?: string;
  /** Herleitung: Werte je Quelle (dB(A), Klassenobergrenze), Lnight, Abschirmung */
  detail?: Record<string, unknown>;
}

/** Besonnungswert einer Fassadenseite (wie FacadeSunLevel des Generators) */
export interface SideSun {
  /** Besonnungsdauer am 21.3. nach DIN 5034-1 (Sonne ≥ 6°), ungünstigstes Wohngeschoss */
  hours21Mar?: number;
  /** Besonnungsdauer am 17.1. nach DIN 5034-1 (Sonne ≥ 6°), ungünstigstes Wohngeschoss */
  hours17Jan?: number;
  vscPct?: number;
  source_de?: string;
  /**
   * Werte je Mittellinien-Segment der Seite (Längsseiten mit Knick haben je Abschnitt eine eigene Lage zur Sonne), mit dem
   * Segment im Gebäude-Koordinatensystem (a, b wie detailing.blocks[i].centerline). Der Host-Adapter ordnet sie über die Lage
   * den Umrisskanten zu (auch nach Teilung an schiefen Ecken); ohne passenden Eintrag gilt der Wert der Seite.
   */
  bySeg?: SunSegment[];
  detail?: Record<string, unknown>;
}

/** Besonnung eines Mittellinien-Segments (SideSun.bySeg) */
export interface SunSegment {
  a: Point2;
  b: Point2;
  hours21Mar?: number;
  hours17Jan?: number;
  vscPct?: number;
}

/** Gefahren am Baukörper eines Blocks (Paket U3): die Hochwasser-/Starkregenwerte gelten je Block, Radon und Störfall je Gebäude */
export interface BlockHazards {
  blockIndex: number;
  floodHQ100?: boolean;
  floodHQextrem?: boolean;
  floodDesignated?: boolean;
  heavyRainDepthM?: number;
}

/** Standortgefahren (wie SiteHazardsInput des Generators) */
export interface SiteHazards {
  floodHQ100?: boolean;
  floodHQextrem?: boolean;
  /** festgesetztes oder vorläufig gesichertes Überschwemmungsgebiet laut Landesdienst (sonst nur Gefahrenfläche HQ100) */
  floodDesignated?: boolean;
  floodDepthM?: number;
  heavyRainDepthM?: number;
  radon?: { potential?: number; precautionArea?: boolean };
  /** nächster Betriebsbereich (Name laut Landesdienst; Achtungsabstand nur, wo das Land ihn nennt, z. B. Saarland) */
  seveso?: { distanceM: number; guidanceDistanceM?: number; name?: string };
  sources_de?: string[];
  /** Werte je Block (Hochwasser/Starkregen am jeweiligen Baukörper); die Felder oben sind das Gebäude insgesamt */
  blocks?: BlockHazards[];
}

export interface EnvSource {
  id: string;
  /** Dienst/Ebene, Datenstand, Namensnennung (Lizenz) */
  name_de: string;
  attribution: string;
  ok: boolean;
  /** Grund, wenn ok = false (Zeitüberschreitung, kein Abdeckungsgebiet …) */
  reason_de?: string;
}

export interface BlockEnvironment {
  blockIndex: number;
  sideNoise?: Partial<Record<FacadeSide, SideNoise>>;
  sideSun?: Partial<Record<FacadeSide, SideSun>>;
}

/**
 * Stand der Lärmkarte für ein Gebäude (Nutzer 17.11.2026: „Straße immer nach den genauen Werten der Lärmkarte“).
 * `state`: 'map' = alle Außenfassaden beantwortet (auch „nichts kartiert“ ist dann ein Kartenwert: unter der Kartierungsschwelle);
 * 'partial' = nur ein Teil beantwortet (übrige Seiten: Rückfall auf die Annahme); 'unavailable' = Karte nicht abrufbar (Rückfall).
 * `coverage`: 'agglomeration' = Standort in einem kartierten Ballungsraum (Straßenlärm flächig kartiert); 'major-sources' =
 * außerhalb (nur Hauptverkehrsstraßen, Haupteisenbahnstrecken, Großflughäfen erfasst); 'unknown' = nicht abfragbar.
 */
export interface NoiseMapStatus {
  state: 'map' | 'partial' | 'unavailable';
  coverage: 'agglomeration' | 'major-sources' | 'unknown';
  /** Name des Ballungsraums (Ebene Ballungsraeume_BZ) */
  agglomeration?: string;
  /** Außenfassaden (Blockseiten), davon beantwortet, davon ohne Kartierung (unter der Schwelle) */
  facades: number;
  answered: number;
  belowThreshold: number;
}

export interface SiteEnvironment {
  /** Version des Ableitungsverfahrens; Teil des Cache-Schlüssels */
  revision: number;
  blocks: BlockEnvironment[];
  /** Stand der Lärmkarte; fehlt, wenn der Lärm-Anbieter nicht gelaufen ist (keine Außenfassade, Fehler) */
  noise?: NoiseMapStatus;
  hazards?: SiteHazards;
  sources: EnvSource[];
  notes_de: string[];
}

/** Eingabe aller Anbieter */
export interface EnvQuery {
  /** Bezugspunkt der Projekt-Koordinaten */
  ref: LonLat;
  facades: FacadeSegment[];
  /** Grundfläche(n) des Gebäudes in Projekt-Koordinaten (für Gefahren am Baukörper) */
  footprints: Point2[][];
  /** Umgebungsgebäude in Projekt-Koordinaten (für die Sonnenrechnung) */
  context: { polygon: Point2[]; height: number }[];
  /**
   * eigene Baukörper aller Gebäude des Szenarios in Projekt-Koordinaten (Verschattung durch eigene Flügel und Nachbargebäude
   * des Szenarios): die Blöcke des geplanten Gebäudes mit Gehrung, dazu die Prismen der übrigen Szenario-Gebäude, die die
   * App mitsendet (wie die Sonnenanalyse der App)
   */
  /** `base`: Unterkante über Gelände (Geschossstapel, Auskragung – Dok. 68); fehlt = 0 */
  own: { polygon: Point2[]; height: number; base?: number }[];
}

/** Abhängigkeiten der Anbieter (in Tests ersetzt: nie Live-Dienste in Tests) */
export interface EnvDeps {
  fetch: (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
  /** Zeitgrenze je Abfrage (ms) */
  timeoutMs: number;
}

export interface ProviderResult<T> {
  value?: T;
  sources: EnvSource[];
  notes_de?: string[];
}
