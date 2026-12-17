// Einstellungen des Reiters „Solar“ je Variante (Dok. 129 §3): Belegung und Annahmen. Stufe 1 hält sie im Browser je Variante;
// Rechnung und Pflicht (solar.ts, solarLaw.ts) sind für Panel und Prüfzeile dieselben.
import { get } from 'svelte/store';
import { persisted } from '../stores/ui';
import { detailedPlans } from './detailedPlans.svelte';
import { SOLAR_DEFAULTS, solarOf, type RoofFace, type SolarCoverage, type SolarRacking, type SolarResult } from './solar';
import { solarDutyOf, solarLawOf, type SolarLaw } from './solarLaw';
import type { PlotraObject } from '../types';

export interface SolarSettings {
  coverage: SolarCoverage;
  racking: SolarRacking;
  margin: number;
  kwpPerM2: number;
  /** in 3D ausgeschaltete Dachflächen (RoofFace.id, Stufe 2) */
  excluded: string[];
}

export const SOLAR_SETTINGS_DEFAULT: SolarSettings = {
  coverage: SOLAR_DEFAULTS.coverage,
  racking: SOLAR_DEFAULTS.racking,
  margin: SOLAR_DEFAULTS.margin,
  kwpPerM2: SOLAR_DEFAULTS.kwpPerM2,
  excluded: []
};

export const solarSettingsStore = persisted<Record<string, Partial<SolarSettings>>>('solarSettings', {});

export function solarSettingsOf(all: Record<string, Partial<SolarSettings>>, evaluationId: string): SolarSettings {
  return { ...SOLAR_SETTINGS_DEFAULT, ...(all[evaluationId] ?? {}) };
}

export function setSolarSettings(evaluationId: string, patch: Partial<SolarSettings> | null): void {
  solarSettingsStore.update((m) => {
    if (!patch) {
      const { [evaluationId]: _drop, ...rest } = m;
      return rest;
    }
    return { ...m, [evaluationId]: { ...(m[evaluationId] ?? {}), ...patch } };
  });
}

/** Land wie in Bericht und Fassade: Vorgabe des Nutzers, sonst erkannt; „MBO“ = kein Land */
export function solarLand(): string | null {
  const ov = detailedPlans.overrides.state;
  return ov === 'MBO' ? null : (ov ?? detailedPlans.law?.land ?? null);
}

export function solarFor(objects: readonly PlotraObject[], s: SolarSettings, land: string | null, kwhOf?: (f: RoofFace) => number): { result: SolarResult; law: SolarLaw } {
  const law = solarLawOf(land);
  const duty = solarDutyOf(land);
  // „Pflicht“ ohne Pflicht im Land: wie „Sinnvoll“
  const coverage = s.coverage === 'duty' && !duty ? 'sensible' : s.coverage;
  const { excluded, ...rest } = s;
  return { result: solarOf(objects, { ...rest, coverage, excluded: new Set(excluded), ...(kwhOf ? { kwhOf } : {}) }, duty), law };
}

/** eine Fläche in 3D ein- oder ausschalten */
export function toggleSolarFace(evaluationId: string, faceId: string): void {
  const cur = solarSettingsOf(get(solarSettingsStore), evaluationId).excluded;
  setSolarSettings(evaluationId, { excluded: cur.includes(faceId) ? cur.filter((x) => x !== faceId) : [...cur, faceId] });
}

export const currentSolarSettings = (evaluationId: string): SolarSettings => solarSettingsOf(get(solarSettingsStore), evaluationId);
