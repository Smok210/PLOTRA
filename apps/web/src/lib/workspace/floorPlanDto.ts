// Ergebnisformat der Grundriss-Aufträge (Server: @plotra/floorplan, Schema plotra-floorplan/1).
// Variante und Bauteilmodell liegen in @plotra/planedit (gemeinsam mit der API, Dok. 57 E4); hier nur der Auftrag mit den
// Einstellungen des Web.

import type { NoiseMapStatus } from './environment';
import type { FpPlan, FpProgress, FpBlockStatus, FpJobStatus } from '@plotra/planedit/floorPlanDto';
export * from '@plotra/planedit/floorPlanDto';

export interface FpJob {
  id: string;
  status: FpJobStatus;
  buildingId: string;
  createdAt: string;
  finishedAt: string | null;
  cost: number;
  progress: FpProgress | null;
  position: number;
  error: string | null;
  /** Generatorstand des Dienstes (ab 17.11.2026); der Editor friert ihn mit der Ausgangsfassung ein */
  generatorVersion?: string | null;
  /** `preview`: vorläufige beste Auswahl, solange der Block rechnet */
  blocks: { blockIndex: number; status: FpBlockStatus; reason: string | null; split?: boolean; /** Staffelgeschoss: Fläche ohne Wohnung in m² (Server staffelGap) */ gapM2?: number; plan: FpPlan | null; preview?: FpPlan | null; /** Grundriss aus der Ersatzteilung dieser Stufe (Teilung.alt) */ teilungAlt?: number }[];
  /** Blöcke, deren Ersatzteilung der Server in das Gebäude übernommen hat (Antwort mit `building`) */
  teilungAdopted?: number[];
  /** Regel UMW-L12: Blöcke, deren Teilung der Server mit den Lärmwerten neu abgeleitet hat, und die bewertete Laubengang-Alternative */
  noiseTeilung?: { blocks: number[]; alternative: { kind: string; selected: boolean; summary_de: string; depthReducedM: number } | null } | null;
  /**
   * Einstellungen, mit denen der Server rechnet (apps/api JobSettings): Landesrecht, Hauptwindrichtung (null = keine Windregel),
   * Straßenlärm von Hand (null = keiner) und Herkunft des Lärms – 'map' Lärmkarte, 'manual' Angabe von Hand, 'default' Standardannahme;
   * Herkunft der Windrichtung (`windSource`: 'station' = Windrosen der DWD-Stationen mit `wind`, 'manual', 'default' = Annahme)
   */
  settings?: { state: import('./siteDefaults').LegalState; windFromDeg: number | null; windSource?: import('./siteWind').WindSource; wind?: import('./siteWind').JobWind; streetNoise: 'quiet' | 'moderate' | 'loud' | 'very_loud' | null; noiseSource: 'map' | 'partial' | 'manual' | 'default'; noiseMap?: NoiseMapStatus; /** gelernte Präferenzen der Berechnung (Dok. 52 §3); fehlt = ohne */ learned?: import('../api/learning').LearnedInfo; /** eigene Wohnungsmuster des Büros (Bezeichnungen); fehlt = ohne */ customPatterns?: string[] };
}
