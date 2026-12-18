// Einstellungen des Reiters „Solar“ je Variante (Dok. 129 §3): Belegung und Annahmen. Stufe 1 hält sie im Browser je Variante;
// Rechnung und Pflicht (solar.ts, solarLaw.ts) sind für Panel und Prüfzeile dieselben.
import { get } from 'svelte/store';
import { persisted } from '../stores/ui';
import { detailedPlans } from './detailedPlans.svelte';
import { SOLAR_DEFAULTS, isResidential, solarOf, type RoofFace, type SolarCoverage, type SolarRacking, type SolarResult } from './solar';
import { solarDutyOf, solarLawOf, type SolarLaw } from './solarLaw';
import type { BuildingObject, PlotraObject } from '../types';
import type { SolarUse } from './solarEconomics';
import { RACK_TILT, moduleById, type PvModule } from './solarLayout';

/** Modul der Einstellung (Typ, ggf. eigene Nennleistung) */
export function moduleOf(s: Pick<SolarSettings, 'moduleId' | 'wp'>): PvModule {
  const m = moduleById(s.moduleId);
  return s.wp ? { ...m, wp: s.wp } : m;
}

/** Neigung der aufgeständerten Module, im Bereich des Systems */
export function rackTiltOf(s: Pick<SolarSettings, 'racking' | 'tilt'>): number {
  const r = RACK_TILT[s.racking];
  return s.tilt === null || s.tilt === undefined ? r.def : Math.min(r.max, Math.max(r.min, s.tilt));
}

export interface SolarSettings {
  coverage: SolarCoverage;
  racking: SolarRacking;
  margin: number;
  /** Modultyp (solarLayout.ts PV_MODULES) */
  moduleId: string;
  /** eigene Nennleistung je Modul (Wp; null: Datenblatt des Typs) */
  wp: number | null;
  /** Neigung aufgeständerter Module (null: Vorgabe des Systems) */
  tilt: number | null;
  /** in 3D ausgeschaltete Dachflächen (RoofFace.id, Stufe 2) */
  excluded: string[];
  /** Stromnutzung (Stufe 3): Vorgabe nach Nutzung (Wohnen = Mieterstrom) */
  use: 'auto' | SolarUse;
  /** eigene Investition je kWp (null: nach Anlagengröße) */
  costPerKwp: number | null;
}

export const SOLAR_SETTINGS_DEFAULT: SolarSettings = {
  coverage: SOLAR_DEFAULTS.coverage,
  racking: SOLAR_DEFAULTS.racking,
  margin: SOLAR_DEFAULTS.margin,
  moduleId: SOLAR_DEFAULTS.module.id,
  wp: null,
  tilt: null,
  excluded: [],
  use: 'auto',
  costPerKwp: null
};

export const solarSettingsStore = persisted<Record<string, Partial<SolarSettings>>>('solarSettings', {});

export function solarSettingsOf(all: Record<string, Partial<SolarSettings>>, evaluationId: string): SolarSettings {
  // ältere Einstellungen trugen `kwpPerM2` statt eines Modultyps: fällt weg
  const { kwpPerM2: _old, ...own } = (all[evaluationId] ?? {}) as Partial<SolarSettings> & { kwpPerM2?: number };
  return { ...SOLAR_SETTINGS_DEFAULT, ...own };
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
  const opts = { coverage, racking: s.racking, margin: s.margin, module: moduleOf(s), tilt: rackTiltOf(s), excluded: new Set(s.excluded), ...(kwhOf ? { kwhOf } : {}) };
  return { result: solarOf(objects, opts, duty), law };
}

/** Stromnutzung: eigene Wahl, sonst Mieterstrom, sobald ein Gebäude Wohnungen hat */
export function solarUseOf(objects: readonly PlotraObject[], s: SolarSettings): SolarUse {
  if (s.use !== 'auto') return s.use;
  return objects.some((o) => o.type === 'building' && o.properties?.isVisible !== false && isResidential(o as BuildingObject)) ? 'tenant' : 'feed-in';
}

/** eine Fläche in 3D ein- oder ausschalten */
export function toggleSolarFace(evaluationId: string, faceId: string): void {
  const cur = solarSettingsOf(get(solarSettingsStore), evaluationId).excluded;
  setSolarSettings(evaluationId, { excluded: cur.includes(faceId) ? cur.filter((x) => x !== faceId) : [...cur, faceId] });
}

export const currentSolarSettings = (evaluationId: string): SolarSettings => solarSettingsOf(get(solarSettingsStore), evaluationId);
