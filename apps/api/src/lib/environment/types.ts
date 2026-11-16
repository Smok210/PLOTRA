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
}

export type NoiseClass = 'quiet' | 'moderate' | 'loud' | 'very_loud';
export type Lpb = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

/** Lärmwert einer Fassadenseite (wie FacadeNoiseLevel des Generators) plus Herleitung für Bericht und App */
export interface SideNoise {
  levelDbA?: number;
  lpb?: Lpb;
  class?: NoiseClass;
  source_de?: string;
  /** Herleitung: Werte je Quelle (dB(A), Klassenobergrenze), Lnight, Abschirmung */
  detail?: Record<string, unknown>;
}

/** Besonnungswert einer Fassadenseite (wie FacadeSunLevel des Generators) */
export interface SideSun {
  hours21Mar?: number;
  hours17Jan?: number;
  vscPct?: number;
  source_de?: string;
  detail?: Record<string, unknown>;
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
  seveso?: { distanceM: number; guidanceDistanceM?: number };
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

export interface SiteEnvironment {
  /** Version des Ableitungsverfahrens; Teil des Cache-Schlüssels */
  revision: number;
  blocks: BlockEnvironment[];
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
  /** eigene Baukörper aller Gebäude des Szenarios in Projekt-Koordinaten (Verschattung durch eigene Flügel) */
  own: { polygon: Point2[]; height: number }[];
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
