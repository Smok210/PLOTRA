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
import { hash64Hex } from '@/core';
import { planToBuilding, type BlockFrame } from './adapter';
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

/**
 * Kurze CC-BY-4.0-Namensnennung für Oberfläche und Exporte (Urheber, Titel, Lizenz, Quelle, Hinweis auf Änderung).
 * Der vollständige interne Text (bundledAttributionText) beschreibt die Datenaufbereitung und wird nicht ausgeliefert.
 */
export const PUBLIC_ATTRIBUTION =
  'Raumgrößen-Statistik abgeleitet aus: Swiss Dwellings v3.0.0 (Archilyse AG, doi:10.5281/zenodo.7788422) und 3C-SD (Carlone, Albrecht, Huhnt, TU Berlin, doi:10.14279/depositonce-26718), jeweils CC BY 4.0 (creativecommons.org/licenses/by/4.0), verändert.';

export function attributionText(): string | null {
  return bundledAttributionText() ? PUBLIC_ATTRIBUTION : null;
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

export { blockToGenInput, blockToGenInputs, splitObliqueCorners, blocksOfBuilding, wingsOfBuilding, type Wing, type EngineBuildingLike, planToBuilding, toMix, ENGINE_UNIT_TO_ZI, ZI_TO_ENGINE_UNIT, DEFAULT_MIX, type BlockGeometry, type BlockFrame, type ProjectSettings, type AdapterResult, type PtM } from './adapter';
export { rectifyBend, rectifyBends, skewDTO, skewDTOAll, MAX_SKEW_DEG, type SkewBend } from './skew';
export { variantToDTO, resultToDTO, combinePlans, FLOORPLAN_DTO_SCHEMA, type FloorPlanDTO, type FloorPlanVariantDTO, type FloorPlanUnitDTO, type FloorPlanRoomDTO, type FloorPlanDoorDTO, type FloorPlanWindowDTO, type FloorPlanFindingDTO } from './dto';

const PACKAGE_VERSION = '0.1.0';
/** bei jeder Änderung am Inhalt des FloorPlanDTO oder am Ergebnis des Generators erhöhen (Cache-Schlüssel) */
const DTO_REVISION = 5;
let VERSION: string | null = null;
/**
 * Stand des Generators für Cache-Schlüssel: Paketversion + Hash der Regel- und Landesdaten. Ändert sich bei jeder
 * Daten- oder Versionsänderung, damit alte Ergebnisse nicht wiederverwendet werden.
 */
export function generatorVersion(): string {
  VERSION ??= `${PACKAGE_VERSION}+dto${DTO_REVISION}+${hash64Hex({ r: rulesJson, s: stateProfilesJson })}`;
  return VERSION;
}

/** Blockrahmen ohne Verschiebung: DTO-Koordinaten = Plan-Meter (für den Cache, unabhängig von der Blocklage). */
export const IDENTITY_FRAME: BlockFrame = { origin: { x: 0, y: 0 }, ex: { x: 1, y: 0 }, ey: { x: 0, y: 1 }, shift: { x: 0, y: 0 } };

/** Bildet ein in Plan-Metern (IDENTITY_FRAME) erzeugtes DTO in den Gebäuderahmen eines Blocks ab. */
export function placeDTO<T>(dto: T, frame: BlockFrame): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 2 && typeof o.x === 'number' && typeof o.y === 'number') return planToBuilding({ x: o.x * 1000, y: o.y * 1000 }, frame);
      const out: Record<string, unknown> = {};
      for (const k of keys) out[k] = walk(o[k]);
      return out;
    }
    return v;
  };
  return walk(dto) as T;
}
