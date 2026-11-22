// Arbeitsmodi (Dok. 61): zentrale Voreinstellungen je Modus – Namen, Auswahlkarte, Spalten der Projektübersicht, Startansicht;
// Stufe 3: Schrittleiste (stepBar.ts), rechte Spalte in Auswerten, Generator-Voreinstellung (generatorPresets.ts), Assistent.
// Modi sind Voreinstellungen, keine Sperren: alles bleibt in jedem Modus erreichbar. Weitere Stufen (Berichtsvorlage) ergänzen
// diese Tabelle statt Abfragen über die App zu verteilen.
import { t } from '../i18n/index.svelte';
import type { Step } from '../workspace/store.svelte';
import type { MapView } from '../workspace/siteMap.svelte';
import type { OverviewColumnId } from './overviewColumns';
import type { StepLayout } from './stepBar';

export type WorkMode = 'development' | 'design' | 'urban' | 'review';
export const WORK_MODES: readonly WorkMode[] = ['development', 'design', 'urban', 'review'];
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

/**
 * Abschnitte der rechten Spalte in Auswerten (erster Reiter des Schritts, Dok. 61 §5.2 „Rechte Spalte in Auswerten“).
 * Entwicklung: Eignung, Fläche und Ertrag, Markt · Städtebau: Dichte, Maß der Nutzung, Freifläche und Grün, ÖPNV, Lärm.
 * Prüfung (Dok. 75 §4.5): Zustimmung der Gemeinde mit Fristende; der Soll-Ist-Vergleich steht in jedem Modus in den Kennzahlen.
 * Entwurf: keine Übersicht – dort steht wie bisher „Kennzahlen“ (DIN 277, Abstandsflächen) vorn, dann Sonne.
 */
export type ReviewSection = 'suitability' | 'yield' | 'market' | 'density' | 'ratios' | 'openSpace' | 'transit' | 'noise' | 'consent';

/** Generator-Voreinstellung (Dok. 61 §5.3; Werte in generatorPresets.ts) */
export type GeneratorPresetId = 'yield' | 'typology' | 'density';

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
  /** Schrittleiste (Stufe 3) */
  steps: StepLayout;
  /** Übersicht als erster Reiter in Auswerten; leer = Kennzahlen vorn (Entwurf) */
  review: ReviewSection[];
  /** Voreinstellung neuer Generierungen */
  generator: GeneratorPresetId;
  /** Assistent: Begrüßung und Vorschläge im leeren Chat (Dok. 61 §5.5) */
  assistant: { greeting: () => string; prompts: () => string[] };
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
    steps: { bar: ['site', 'location', 'design', 'review'], folded: { plans: 'design' }, hidden: [], labels: {} },
    review: ['suitability', 'yield', 'market'],
    generator: 'yield',
    assistant: {
      greeting: () => t('Ask about suitability, yield and the market of your sites.'),
      prompts: () => [t('Shall I compare the three sites?'), t('How much living space fits on the site?'), t('What speaks against this site?')],
    },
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
    steps: { bar: ['site', 'location', 'design', 'plans', 'review'], folded: {}, hidden: [], labels: {} },
    review: [],
    generator: 'typology',
    assistant: {
      greeting: () => t('Ask PLOTRA about massing, floor plans and the key figures.'),
      prompts: () => [t('Shall I calculate a variant with more two-room flats?'), t('Are the setback areas kept?'), t('Explain the GFA and usable area after DIN 277')],
    },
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
    steps: { bar: ['site', 'location', 'design', 'review'], folded: {}, hidden: ['plans'], labels: { site: 'area', design: 'development' } },
    review: ['density', 'ratios', 'openSpace', 'transit', 'noise'],
    generator: 'density',
    assistant: {
      greeting: () => t('Ask about density, open space and access of the area.'),
      prompts: () => [t('Shall I calculate a density variant with 120 homes per hectare?'), t('How green is the surrounding area?'), t('How well is the area served by public transport?')],
    },
  },
  // Prüfung (Dok. 75 §4.5): Gemeinden und Ämter prüfen ein Vorhaben gegen den Bebauungsplan. Start in Auswerten (Soll-Ist-Vergleich),
  // Übersicht nach Fristende; Bericht = Entscheidungsvorlage. Wie alle Modi eine Voreinstellung, keine Sperre und kein Rechtemodell.
  review: {
    id: 'review',
    icon: 'ruler',
    label: () => t('Plan review'),
    subtitle: () => t('Check proposals against the zoning plan'),
    example: () => t('Check a proposal with one storey more than the zoning plan allows'),
    firstProject: () => t('Add the first proposal'),
    columns: ['consent', 'planFit', 'setbacks', 'gfa', 'units', 'status'],
    start: { step: 'review' },
    steps: { bar: ['site', 'location', 'design', 'review'], folded: {}, hidden: ['plans'], labels: { design: 'proposal' } },
    review: ['consent'],
    generator: 'typology',
    assistant: {
      greeting: () => t('Ask what the zoning plan sets and where the proposal deviates.'),
      prompts: () => [t('Where does the proposal deviate from the zoning plan?'), t('How does the proposal fit into the neighbourhood?'), t('When does the deadline for the consent end?')],
    },
  },
};

export const modePreset = (m: unknown): ModePreset => MODE_PRESETS[isWorkMode(m) ? m : DEFAULT_MODE];

/** Vorauswahl aus der Rolle der Registrierung (gleich mit modeFromRole der API) */
export function modeFromRole(role: string | null | undefined): WorkMode {
  const r = (role ?? '').trim().toLowerCase();
  if (!r) return DEFAULT_MODE;
  if (/(bauaufsicht|bauordnung|baugenehmigung|genehmigungsbeh|building control|permit)/.test(r)) return 'review';
  if (/(urban|planner|municipal|stadtplan|städtebau|staedtebau|kommune|gemeinde|stadtverwaltung|planungsamt)/.test(r)) return 'urban';
  if (/(developer|entwickler|investor|makler|wohnungsunternehmen|bestandshalter)/.test(r)) return 'development';
  if (/(architect|architekt|planer|student|studium|other|sonstig)/.test(r)) return 'design';
  return DEFAULT_MODE;
}
