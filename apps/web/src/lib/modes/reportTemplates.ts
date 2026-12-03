// Arbeitsmodi Stufe 2 (Dok. 61 §5.4): Berichtsvorlage je Modus – welche Präsentationsblätter ein Projekt ohne gespeicherte Auswahl
// zeigt, in welcher Reihenfolge, und wie Bericht und Exportdialog heißen. Eigene Datei neben presets.ts (Stufe 3 ergänzt dort
// Schrittleiste und rechte Spalte); die Vorlage hängt nur am Modus.
//
// Blattschlüssel wie in ReportSheets.svelte: site · location (Steckbrief) · map-<Ansicht>[-<Fortbewegung>] (Planblätter des
// Standort-Tools: reach, routes, network, layers) · suitability (Eignung, 3 Blätter) · suit-annex · areas · view · sun (Besonnungsstudie) · plans · env ·
// density (Dichte und Freiraum) · setbacks (Abstandsflächen: Lageplan mit Flächen und Verstößen, Vorlage Entwurf).
import { t } from '../i18n/index.svelte';
import type { MapReportSheet } from '../workspace/siteMapReport';
import { DEFAULT_MODE, isWorkMode, type WorkMode } from './presets';

/** Blätter mit eigenem Schalter (Folgeblätter wie suit-location gehören zu ihrem Elternblatt) */
export type TemplateSheetKey = 'site' | 'location' | 'suitability' | 'suit-annex' | 'areas' | 'setbacks' | 'view' | 'sun' | 'plans' | 'env' | 'density' | 'bplan';
/** Eintrag der Vorlage: ein festes Blatt oder ein Planblatt des Standort-Tools */
export type TemplateEntry = { key: TemplateSheetKey } | { map: MapReportSheet };

export interface ReportTemplate {
  id: 'site-expose' | 'feasibility' | 'urban-concept' | 'decision-paper';
  mode: WorkMode;
  /** Name der Vorlage (Bericht, Druck, Exportdialog) */
  name: () => string;
  /** Abschnitte für den Untertitel im Exportdialog, in Reihenfolge */
  sections: () => string[];
  /** Blätter in Reihenfolge; alles andere ist abgewählt, bleibt aber zuschaltbar */
  entries: TemplateEntry[];
}

const ALL_GROUPS: MapReportSheet['groups'] = ['education', 'supply', 'mobility', 'leisure', 'green'];
const ALL_LAYERS: MapReportSheet['sheets'] = ['planning', 'use', 'access', 'green', 'ground'];
const mapSheet = (view: MapReportSheet['view'], mode: MapReportSheet['mode'] = 'walk'): TemplateEntry => ({ map: { view, mode, groups: [...ALL_GROUPS], sheets: [...ALL_LAYERS] } });

export const REPORT_TEMPLATES: Record<WorkMode, ReportTemplate> = {
  development: {
    id: 'site-expose',
    mode: 'development',
    name: () => t('Site exposé'),
    sections: () => [t('Overview'), t('Location'), t('Suitability'), t('Proposed development'), t('Key figures')],
    // Übersicht/Grundstückspotenzial · Lage (Erreichbarkeit zu Fuß) · Eignung (Übersicht, Lage und Umwelt, Risiken/Recht/Markt) ·
    // Bebauungsvorschlag (Visualisierung) · Kennzahlen (Flächen und Wohnungen)
    entries: [{ key: 'site' }, mapSheet('reach'), { key: 'suitability' }, { key: 'view' }, { key: 'bplan' }, { key: 'areas' }],
  },
  design: {
    id: 'feasibility',
    mode: 'design',
    name: () => t('Feasibility study'),
    sections: () => [t('Site'), t('Massing'), t('Floor plans'), t('Areas DIN 277'), t('Setback areas'), t('Environment')],
    // Grundstück · Baukörper/Visualisierung · Grundrisse · Flächen DIN 277 · Abstandsflächen · Umwelt (Sonne, Lärm an den Fassaden) ·
    // Besonnungsstudie (Schattenstände, Sonnenstunden, VSC; Nutzer 03.12.2026)
    entries: [{ key: 'site' }, { key: 'view' }, { key: 'plans' }, { key: 'areas' }, { key: 'setbacks' }, { key: 'env' }, { key: 'sun' }],
  },
  urban: {
    id: 'urban-concept',
    mode: 'urban',
    name: () => t('Urban design concept'),
    sections: () => [t('Area and context'), t('Development concept'), t('Density and open space'), t('Access')],
    // Gebiet und Bestand (Grundstückspotenzial, Netz & Struktur, Schichten) · Bebauungskonzept (Visualisierung) · Dichte und Freiraum ·
    // Erschließung (Wege zu Fuß)
    entries: [{ key: 'site' }, mapSheet('network'), mapSheet('layers'), { key: 'view' }, { key: 'density' }, mapSheet('routes')],
  },
  // Prüfung (Dok. 75 §4.4/§4.5): die Blätter der Entscheidungsvorlage – Übersicht, Visualisierung, Vorhaben und Abweichungen (mit
  // den Folgeblättern Nachbarschaft und Belange), Abstandsflächen
  review: {
    id: 'decision-paper',
    mode: 'review',
    name: () => t('Decision paper'),
    sections: () => [t('Overview'), t('Visualisation'), t('Project and deviations'), t('Neighbourhood'), t('Public concerns'), t('Setback areas')],
    entries: [{ key: 'site' }, { key: 'view' }, { key: 'bplan' }, { key: 'setbacks' }],
  },
};

export const reportTemplate = (mode: unknown): ReportTemplate => REPORT_TEMPLATES[isWorkMode(mode) ? mode : DEFAULT_MODE];

/** Schlüssel eines Planblatts wie in ReportSheets (`map-reach-walk`, `map-network` …) */
export function mapEntryKey(s: Pick<MapReportSheet, 'view' | 'mode'>): string {
  return s.view === 'reach' || s.view === 'routes' ? `map-${s.view}-${s.mode}` : `map-${s.view}`;
}

const entryKey = (e: TemplateEntry): string => ('key' in e ? e.key : mapEntryKey(e.map));

/** Planblätter der Vorlage (Grundauswahl des Standort-Tools, solange im Projekt nie gewählt wurde) */
export function templateMapReport(tpl: ReportTemplate): MapReportSheet[] {
  return tpl.entries.flatMap((e) => ('map' in e ? [{ ...e.map, groups: [...e.map.groups], sheets: [...e.map.sheets] }] : []));
}

/** Vorgabe eines festen Blatts: gewählt, wenn die Vorlage es führt */
export function templateIncludes(tpl: ReportTemplate, key: string): boolean {
  return tpl.entries.some((e) => entryKey(e) === key);
}

/** gewählt? gespeicherte Wahl des Projekts, sonst die Vorlage */
export function chosenWithTemplate(saved: Partial<Record<string, boolean>> | null | undefined, key: string, tpl: ReportTemplate): boolean {
  const v = saved?.[key];
  return typeof v === 'boolean' ? v : templateIncludes(tpl, key);
}

/**
 * Blätter in Berichtsreihenfolge: zuerst die der Vorlage in ihrer Reihenfolge (Planblätter auch mit anderer Fortbewegung an der
 * Stelle ihrer Ansicht, zu Fuß vor Rad), dann alle übrigen in ihrer bisherigen Reihenfolge; Folgeblätter (`parent`) direkt hinter
 * ihrem Elternblatt. Stabil, verändert die Eingabe nicht.
 */
export function orderSheets<T extends { key: string; parent?: string }>(defs: readonly T[], tpl: ReportTemplate): T[] {
  const keys = tpl.entries.map(entryKey);
  const rank = (k: string): number => {
    const exact = keys.indexOf(k);
    if (exact >= 0) return exact;
    // Planblatt der Vorlage mit anderer Fortbewegung (map-reach-bike neben map-reach-walk)
    const m = /^map-(reach|routes)-/.exec(k);
    if (m) {
      const i = keys.findIndex((x) => x.startsWith(`map-${m[1]}-`));
      if (i >= 0) return i + 0.5;
    }
    return Infinity;
  };
  const tops = defs.filter((d) => !d.parent);
  const sorted = tops
    .map((d, i) => ({ d, i, r: rank(d.key) }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r))
    .map((x) => x.d);
  const out: T[] = [];
  for (const d of sorted) {
    out.push(d);
    for (const c of defs) if (c.parent === d.key) out.push(c);
  }
  // Folgeblätter ohne vorhandenes Elternblatt hinten (sollte nicht vorkommen)
  for (const c of defs) if (c.parent && !out.includes(c)) out.push(c);
  return out;
}

/** Untertitel im Exportdialog: „Präsentationsblätter: Grundstücksexposé – Übersicht, Lage, Eignung, Bebauung, Kennzahlen“ */
export function exportSubtitle(tpl: ReportTemplate): string {
  return t('{template} – {sections}', { template: tpl.name(), sections: tpl.sections().join(', ') });
}

/** Schlüssel der gespeicherten Blattauswahl je Projekt (Gerät); ohne Eintrag gilt die Vorlage */
export const reportSelectionKey = (projectId: string | null | undefined) => `reportSheets:${projectId ?? ''}`;
