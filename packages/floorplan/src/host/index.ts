/**
 * Öffentliche Server-Schnittstelle von @plotra/floorplan.
 *
 * Dieses Paket läuft ausschließlich serverseitig (apps/api). Es darf nie in ein Browser-Bundle gelangen
 * (siehe docs: Schutz des Algorithmus). Die Host-Schicht setzt die Voreinstellungen für den öffentlichen Betrieb:
 *  - Referenzmodus aus (Referenzbibliothek ist nur für interne Testbuilds freigegeben),
 *  - Strategie-Katalog aus (nicht zur Auslieferung freigegeben).
 */
import type { GenInput, GenResult, RulesJson, StateProfilesFile, WorkerInitData } from '@/model';
import rulesJson from '@/data/rules.json';
import stateProfilesJson from '@/data/state-profiles.json';
import { generateSync, newCaches, type GenerateSyncOptions, type PipelineCaches } from '@/gen/pipeline';
import { bundledAttributionText, loadBundledData } from '@/rules';
import { createNodeGenerator, serverWorkerCount, type Generator, type NodeGeneratorOptions } from '@/worker';

export type { GenInput, GenResult, Variant, FloorPlan, WorkerInitData } from '@/model';
export { newCaches, type PipelineCaches, type GenerateSyncOptions };
export { resolveProjectOptions, defaultProjectOptions } from '@/core';

let INIT: WorkerInitData | null = null;

/**
 * Regel- und Landesdaten (rules.json, state-profiles.json), einmal je Prozess geladen. Die Dateien werden mit zod
 * geprüft (Abbruch bei Paketfehlern), an den Generator gehen aber – wie in den Golden-Tests und im bisherigen
 * Browser-Host – die Rohdaten; die Normalisierung von loadRules würde die Ergebnis-Hashes verändern.
 */
export function initData(): WorkerInitData {
  if (!INIT) {
    loadBundledData();
    INIT = { rules: structuredClone(rulesJson) as unknown as RulesJson, stateProfiles: structuredClone(stateProfilesJson) as unknown as StateProfilesFile };
  }
  return INIT;
}

/** CC-BY-4.0-Namensnennung der ausgelieferten Ableitungen (Anzeige unter „Quellen“, Export-Metadaten). */
export function attributionText(): string | null {
  return bundledAttributionText();
}

/** Erzwingt die Optionen des öffentlichen Betriebs; alle übrigen Eingaben bleiben unverändert. */
export function publicInput(input: GenInput): GenInput {
  return { ...input, options: { ...input.options, referenceMode: false, strategies: 'aus' } };
}

export interface GenerateOptions extends GenerateSyncOptions {
  /** nur für interne Tests: Eingabe unverändert durchreichen (Referenzmodus/Strategien wie angegeben) */
  internal?: boolean;
}

/** Erzeugt Grundrissvarianten in einem Thread (deterministisch; gleiche Eingabe → gleiche resultHash-Werte). */
export function generate(input: GenInput, opts: GenerateOptions = {}): GenResult {
  const { internal, ...rest } = opts;
  return generateSync(internal ? input : publicInput(input), initData(), rest);
}

export { serverWorkerCount, type Generator };
export type { GenerationHandle, GenProgress } from '@/model';

/**
 * Generator mit Rechenprozessen für den Server (worker_threads, Work-Stealing, Zwischenergebnisse). Erzwingt die
 * Optionen des öffentlichen Betriebs (publicInput). Ergebnisse sind identisch mit `generate` (Determinismus).
 */
export function createServerGenerator(o: Omit<NodeGeneratorOptions, 'init'> & { internal?: boolean } = {}): Generator {
  const { internal, ...rest } = o;
  const g = createNodeGenerator({ ...rest, init: initData() });
  return {
    generate: (input) => g.generate(internal ? input : publicInput(input)),
    rescore: (...a) => g.rescore(...a),
    dispose: () => g.dispose(),
  };
}

export { blockToGenInput, blocksOfBuilding, type EngineBuildingLike, planToBuilding, toMix, ENGINE_UNIT_TO_ZI, ZI_TO_ENGINE_UNIT, DEFAULT_MIX, type BlockGeometry, type BlockFrame, type ProjectSettings, type AdapterResult, type PtM } from './adapter';
export { variantToDTO, resultToDTO, FLOORPLAN_DTO_SCHEMA, type FloorPlanDTO, type FloorPlanVariantDTO, type FloorPlanUnitDTO, type FloorPlanRoomDTO, type FloorPlanDoorDTO, type FloorPlanWindowDTO, type FloorPlanFindingDTO } from './dto';
