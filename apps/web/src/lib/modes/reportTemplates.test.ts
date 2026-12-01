// Arbeitsmodi Stufe 2 (Dok. 61 §5.4): Berichtsvorlage je Modus – Auswahl, Reihenfolge, Planblätter, Untertitel; „wird berechnet“
// in der Projektübersicht (Eignung im Hintergrund)
import { describe, expect, it } from 'vitest';
import { chosenWithTemplate, exportSubtitle, mapEntryKey, orderSheets, REPORT_TEMPLATES, reportSelectionKey, reportTemplate, templateIncludes, templateMapReport } from './reportTemplates';
import { WORK_MODES } from './presets';
import { OVERVIEW_COLUMNS, type ProjectFigures } from './overviewColumns';
import { reportKey, reportOf } from '../workspace/siteMapReport';

/** Blätter wie in ReportSheets (SHEETS): feste, Planblätter, Eignung mit Folgeblättern, Anhang */
const SHEETS = [
  { key: 'site' },
  { key: 'location' },
  { key: 'map-reach-walk' },
  { key: 'map-reach-bike' },
  { key: 'map-routes-walk' },
  { key: 'map-network' },
  { key: 'map-layers' },
  { key: 'suitability' },
  { key: 'suit-location', parent: 'suitability' },
  { key: 'suit-risks', parent: 'suitability' },
  { key: 'suit-annex' },
  { key: 'suit-annex-market', parent: 'suit-annex' },
  { key: 'areas' },
  { key: 'setbacks' },
  { key: 'view' },
  { key: 'plans' },
  { key: 'env' },
  { key: 'density' },
];
/** Seiten ohne gespeicherte Wahl: Vorlage entscheidet, Planblätter wie das Standort-Tool (reportOf mit der Grundauswahl) */
function defaultPages(mode: string) {
  const tpl = reportTemplate(mode);
  const maps = new Set(reportOf({}, templateMapReport(tpl)).map((s) => mapEntryKey(s)));
  const on = (k: string, parent?: string): boolean => (parent ? on(parent) : k.startsWith('map-') ? maps.has(k) : chosenWithTemplate(null, k, tpl));
  return orderSheets(SHEETS, tpl)
    .filter((s) => on(s.key, s.parent))
    .map((s) => s.key);
}

describe('Berichtsvorlage je Modus', () => {
  it('jeder Modus hat eine Vorlage mit Namen und Abschnitten; unbekannt → Entwicklung', () => {
    for (const m of WORK_MODES) {
      const tpl = REPORT_TEMPLATES[m];
      expect(tpl.mode).toBe(m);
      expect(tpl.name()).toBeTruthy();
      expect(tpl.sections().length).toBeGreaterThanOrEqual(4);
    }
    expect(reportTemplate(undefined).id).toBe('site-expose');
    expect(reportTemplate('urban').id).toBe('urban-concept');
  });

  it('Entwicklung „Grundstücksexposé“: Übersicht · Lage (Erreichbarkeit) · Eignung (3 Blätter) · Bebauung · Kennzahlen', () => {
    expect(defaultPages('development')).toEqual(['site', 'map-reach-walk', 'suitability', 'suit-location', 'suit-risks', 'view', 'areas']);
  });

  it('Entwurf „Machbarkeitsstudie“: Grundstück · Visualisierung · Grundriss · Flächen · Abstandsflächen · Umwelt, keine Planblätter', () => {
    expect(defaultPages('design')).toEqual(['site', 'view', 'plans', 'areas', 'setbacks', 'env']);
    expect(templateMapReport(REPORT_TEMPLATES.design)).toEqual([]);
  });

  it('Städtebau „Städtebauliches Konzept“: Gebiet · Netz & Struktur · Schichten · Bebauung · Dichte und Freiraum · Erschließung (Wege)', () => {
    expect(defaultPages('urban')).toEqual(['site', 'map-network', 'map-layers', 'view', 'density', 'map-routes-walk']);
    expect(templateMapReport(REPORT_TEMPLATES.urban).map(reportKey)).toEqual(['network', 'layers', 'routes-walk']);
  });

  it('Prüfung „Entscheidungsvorlage“: Übersicht · Visualisierung · Vorhaben und Abweichungen · Abstandsflächen, keine Planblätter', () => {
    expect(reportTemplate('review').id).toBe('decision-paper');
    expect(templateIncludes(REPORT_TEMPLATES.review, 'bplan')).toBe(true);
    expect(templateIncludes(REPORT_TEMPLATES.review, 'areas')).toBe(false);
    expect(templateMapReport(REPORT_TEMPLATES.review)).toEqual([]);
  });

  it('gespeicherte Wahl gilt vor der Vorlage, auch für Blätter außerhalb der Vorlage', () => {
    const tpl = REPORT_TEMPLATES.design;
    expect(chosenWithTemplate({ view: false }, 'view', tpl)).toBe(false);
    expect(chosenWithTemplate({ density: true }, 'density', tpl)).toBe(true);
    expect(chosenWithTemplate({ density: true }, 'plans', tpl)).toBe(true); // nicht gespeichert → Vorlage
    expect(chosenWithTemplate({}, 'location', tpl)).toBe(false);
    expect(templateIncludes(REPORT_TEMPLATES.development, 'suitability')).toBe(true);
    expect(templateIncludes(REPORT_TEMPLATES.urban, 'suitability')).toBe(false);
  });

  it('Reihenfolge: Vorlage zuerst, Rad neben zu Fuß, übrige dahinter in alter Reihenfolge, Folgeblätter hinter dem Elternblatt', () => {
    const keys = orderSheets(SHEETS, REPORT_TEMPLATES.development).map((s) => s.key);
    expect(keys.slice(0, 9)).toEqual(['site', 'map-reach-walk', 'map-reach-bike', 'suitability', 'suit-location', 'suit-risks', 'view', 'areas', 'location']);
    expect(keys.indexOf('suit-annex-market')).toBe(keys.indexOf('suit-annex') + 1);
    expect(keys).toHaveLength(SHEETS.length);
    // Eingabe unverändert
    expect(SHEETS[0]!.key).toBe('site');
  });

  it('Planblätter: gespeicherte Auswahl des Projekts gilt vor der Vorlage, leere Auswahl bleibt leer', () => {
    const urban = templateMapReport(REPORT_TEMPLATES.urban);
    expect(reportOf({ report: [] }, urban)).toEqual([]);
    expect(reportOf({ report: [{ view: 'reach', mode: 'bike', groups: ['green'], sheets: [] }] }, urban).map(reportKey)).toEqual(['reach-bike']);
    // ohne Vorgabe wie bisher
    expect(reportOf({}).map(reportKey)).toEqual(['reach-walk', 'routes-walk', 'network']);
  });

  it('Untertitel im Exportdialog nennt Vorlage und Abschnitte; Speicherschlüssel je Projekt', () => {
    expect(exportSubtitle(REPORT_TEMPLATES.development)).toBe('Site exposé – Overview, Location, Suitability, Proposed development, Key figures');
    expect(exportSubtitle(REPORT_TEMPLATES.urban)).toContain('Density and open space');
    expect(reportSelectionKey('p1')).toBe('reportSheets:p1');
  });
});

describe('Projektübersicht: Eignung im Hintergrund', () => {
  const base: ProjectFigures = { scenario: null, pick: null, scenarioCount: 1, lastChanged: '2026-11-20T10:00:00Z', landValue: null, suitability: null };
  it('„calculating…“ solange suitabilityPending, sonst Strich', () => {
    const pending = { ...base, suitabilityPending: true };
    expect(OVERVIEW_COLUMNS.suitability.cell(pending, { refProfile: null }).text).toBe('calculating…');
    expect(OVERVIEW_COLUMNS.transit.cell(pending, { refProfile: null }).text).toBe('calculating…');
    expect(OVERVIEW_COLUMNS.noise.cell(pending, { refProfile: null }).text).toBe('calculating…');
    expect(OVERVIEW_COLUMNS.openChecks.cell(pending, { refProfile: null }).text).toBe('calculating…');
    expect(OVERVIEW_COLUMNS.suitability.cell(base, { refProfile: null }).text).toBe('–');
  });
});
