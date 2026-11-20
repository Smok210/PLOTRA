// Arbeitsmodi (Dok. 61): zentrale Voreinstellungen je Modus – Namen, Auswahlkarte, Spalten der Projektübersicht, Startansicht.
// Modi sind Voreinstellungen, keine Sperren: alles bleibt in jedem Modus erreichbar. Spätere Stufen (Schrittleiste, Generator,
// Assistent, Berichtsvorlage) ergänzen diese Tabelle statt Abfragen über die App zu verteilen.
import { t } from '../i18n/index.svelte';
import type { Step } from '../workspace/store.svelte';
import type { MapView } from '../workspace/siteMap.svelte';
import type { OverviewColumnId } from './overviewColumns';

export type WorkMode = 'development' | 'design' | 'urban';
export const WORK_MODES: readonly WorkMode[] = ['development', 'design', 'urban'];
/** Standard ohne Rolle (gleich mit DEFAULT_MODE der API) */
export const DEFAULT_MODE: WorkMode = 'development';
export const isWorkMode = (v: unknown): v is WorkMode => typeof v === 'string' && (WORK_MODES as readonly string[]).includes(v);

/** Startansicht beim ersten Öffnen eines Projekts (Dok. 61 §5.2 „Start im Projekt“) */
export interface StartView {
  step: Step;
  /** Schritt „Standort“: Ansicht des Plans und Reiter der rechten Spalte */
  mapView?: MapView;
  detailTab?: 'view' | 'profile' | 'suitability';
}

export interface ModePreset {
  id: WorkMode;
  icon: string;
  /** Kurzname in der App */
  label: () => string;
  /** Untertitel bei der Auswahl */
  subtitle: () => string;
  /** Beispielsatz auf der Auswahlkarte */
  example: () => string;
  /** erster Schritt auf der leeren Startseite */
  firstProject: () => string;
  /** Kennwertspalten der Projektübersicht (Tabelle); die ersten drei stehen in der Kachel unter dem Vorschaubild */
  columns: OverviewColumnId[];
  start: StartView;
}

export const MODE_PRESETS: Record<WorkMode, ModePreset> = {
  development: {
    id: 'development',
    icon: 'potential',
    label: () => t('Development'),
    subtitle: () => t('Assess and compare sites'),
    example: () => t('Compare three sites in Leipzig'),
    firstProject: () => t('Add your first site'),
    columns: ['suitability', 'siteArea', 'livingArea', 'units', 'landValue', 'openChecks', 'status'],
    start: { step: 'location', detailTab: 'suitability' },
  },
  design: {
    id: 'design',
    icon: 'building',
    label: () => t('Design'),
    subtitle: () => t('Feasibility and building design'),
    example: () => t('Plan a residential building with 30 units on parcel 848/a'),
    firstProject: () => t('Choose a site for the design'),
    columns: ['gfa', 'nia', 'unitsMix', 'ratios', 'setbacks', 'parkingPerUnit', 'floorplans'],
    start: { step: 'design' },
  },
  urban: {
    id: 'urban',
    icon: 'view-network',
    label: () => t('Urban design'),
    subtitle: () => t('Neighbourhoods and zoning plans'),
    example: () => t('Study a neighbourhood at the station with 400 homes'),
    firstProject: () => t('Define the study area'),
    columns: ['areaHa', 'density', 'ratios', 'openSpace', 'transit', 'noise', 'followUp'],
    start: { step: 'location', mapView: 'network', detailTab: 'view' },
  },
};

export const modePreset = (m: unknown): ModePreset => MODE_PRESETS[isWorkMode(m) ? m : DEFAULT_MODE];

/** Vorauswahl aus der Rolle der Registrierung (gleich mit modeFromRole der API) */
export function modeFromRole(role: string | null | undefined): WorkMode {
  const r = (role ?? '').trim().toLowerCase();
  if (!r) return DEFAULT_MODE;
  if (/(urban|planner|municipal|stadtplan|städtebau|staedtebau|kommune|gemeinde|stadtverwaltung|planungsamt)/.test(r)) return 'urban';
  if (/(developer|entwickler|investor|makler|wohnungsunternehmen|bestandshalter)/.test(r)) return 'development';
  if (/(architect|architekt|planer|student|studium|other|sonstig)/.test(r)) return 'design';
  return DEFAULT_MODE;
}
