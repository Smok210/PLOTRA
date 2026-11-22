// Arbeitsmodi Stufe 1 (Dok. 61): Voreinstellungen, Vorauswahl aus der Rolle, Startansicht, Kennwertspalten der Projektübersicht
import { describe, expect, it } from 'vitest';
import { MODE_PRESETS, WORK_MODES, modeFromRole, modePreset } from './presets';
import { startViewFor } from './startView';
import { OVERVIEW_COLUMNS, mixText, planMark, referenceProfile, sortByColumn, suitabilityComparable, type ProjectFigures, type ScenarioFigures, type SuitabilitySummary } from './overviewColumns';

const scenario = (o: Partial<ScenarioFigures> = {}): ScenarioFigures => ({
  id: 'e',
  name: 'Scenario 1',
  updatedAt: '2026-11-20T10:00:00Z',
  hasMassing: true,
  gfa: 8897,
  nia: 6641,
  units: 90,
  unitsByType: { Studio: 15, '1-bed': 35, '2-bed': 35, '3-bed': 5 },
  siteArea: 3566,
  footprint: 1483,
  openArea: 1678,
  far: 2.5,
  scr: 0.42,
  parkingSpots: 27,
  parkingPerUnit: 0.3,
  buildings: 3,
  avgFloors: 6,
  residentsEst: 179,
  unitsPerHa: 252.4,
  residentsPerHa: 502,
  setbackViolations: 0,
  floorplans: { floors: 6, totalFloors: 18, editedBlocks: 1 },
  ...o,
});
const suit = (o: Partial<SuitabilitySummary> = {}): SuitabilitySummary => ({
  profile: 'family',
  score: 72,
  blocks: { exclusion: 0, checklist: 0, missing: 0, provisional: 0 },
  customWeights: false,
  status: 'ready',
  openChecks: 3,
  problemChecks: 0,
  transitPerHour: 24,
  noiseLden: 67,
  greenShare: 0.31,
  computedAt: '2026-11-20T10:00:00Z',
  ...o,
});
const fig = (o: Partial<ProjectFigures> = {}): ProjectFigures => ({ scenario: scenario(), pick: 'latest-massing', scenarioCount: 2, lastChanged: '2026-11-20T10:00:00Z', landValue: { value: 150, year: 2026 }, suitability: suit(), ...o });

describe('Voreinstellungen je Modus', () => {
  it('alle Modi haben 5–7 Spalten, die es gibt, und eine Startansicht', () => {
    for (const m of WORK_MODES) {
      const p = MODE_PRESETS[m];
      expect(p.columns.length).toBeGreaterThanOrEqual(5);
      expect(p.columns.length).toBeLessThanOrEqual(7);
      for (const c of p.columns) expect(OVERVIEW_COLUMNS[c]).toBeTruthy();
      expect(p.label()).toBeTruthy();
    }
    expect(MODE_PRESETS.development.start).toEqual({ step: 'location', detailTab: 'suitability' });
    expect(MODE_PRESETS.design.start).toEqual({ step: 'design' });
    expect(MODE_PRESETS.urban.start).toMatchObject({ step: 'location', mapView: 'network' });
    expect(MODE_PRESETS.review.start).toEqual({ step: 'review' });
    expect(modePreset('nonsense').id).toBe('development');
  });

  it('Vorauswahl aus der Rolle wie die API', () => {
    expect(modeFromRole('Developer')).toBe('development');
    expect(modeFromRole('Architect')).toBe('design');
    expect(modeFromRole('Urban planner')).toBe('urban');
    expect(modeFromRole('Municipality')).toBe('urban');
    expect(modeFromRole('Student')).toBe('design');
    expect(modeFromRole('Other')).toBe('design');
    expect(modeFromRole('')).toBe('development');
  });
});

describe('Startansicht', () => {
  it('gemerkter Schritt des Projekts hat Vorrang, sonst die des Modus; Freigabe-Links bleiben unberührt', () => {
    expect(startViewFor('urban', 'plans', false)).toEqual({ step: 'plans', fromMode: false });
    expect(startViewFor('development', null, false)).toEqual({ step: 'location', detailTab: 'suitability', fromMode: true });
    expect(startViewFor('design', 'bogus', false)).toEqual({ step: 'design', fromMode: true });
    expect(startViewFor('urban', null, true)).toBeNull();
    expect(startViewFor(undefined, null, false)?.step).toBe('location');
  });
});

describe('Kennwertspalten', () => {
  const ctx = { refProfile: 'family' };
  it('Entwicklung: Eignung, Flächen, Bodenrichtwert, offene Punkte', () => {
    expect(OVERVIEW_COLUMNS.suitability.cell(fig(), ctx)).toMatchObject({ text: '72', muted: false });
    expect(OVERVIEW_COLUMNS.suitability.cell(fig({ suitability: suit({ score: null, blocks: { exclusion: 1, checklist: 0, missing: 0, provisional: 0 } }) }), ctx).muted).toBe(true);
    expect(OVERVIEW_COLUMNS.suitability.cell(fig({ suitability: null }), ctx).muted).toBe(true);
    expect(OVERVIEW_COLUMNS.landValue.cell(fig(), ctx).text).toContain('150');
    expect(OVERVIEW_COLUMNS.units.cell(fig(), ctx).text).toBe('90');
    expect(OVERVIEW_COLUMNS.units.cell(fig({ scenario: scenario({ hasMassing: false }) }), ctx).muted).toBe(true);
    expect(OVERVIEW_COLUMNS.openChecks.value(fig({ suitability: suit({ blocks: { exclusion: 2, checklist: 0, missing: 0, provisional: 0 } }) }))).toBe(203);
  });

  it('Eignung nur bei gleichem Profil und Standardgewichtung vergleichbar', () => {
    expect(suitabilityComparable(suit(), ctx)).toBe(true);
    expect(suitabilityComparable(suit({ profile: 'office' }), ctx)).toBe(false);
    expect(suitabilityComparable(suit({ customWeights: true }), ctx)).toBe(false);
    expect(OVERVIEW_COLUMNS.suitability.cell(fig({ suitability: suit({ profile: 'office' }) }), ctx)).toMatchObject({ muted: true });
    expect(referenceProfile([fig(), fig({ suitability: suit({ profile: 'office' }) }), fig(), null])).toBe('family');
    expect(referenceProfile([null, fig({ suitability: null })])).toBeNull();
  });

  it('Entwurf und Städtebau: Mix, Abstandsflächen, Dichte, Freifläche, ÖPNV; Folgebedarf folgt', () => {
    expect(mixText({ Studio: 15, '1-bed': 35, '3-bed': 5 })).toBe('15× 1 rm · 35× 2 rm · 5× 4 rm');
    expect(OVERVIEW_COLUMNS.setbacks.cell(fig(), ctx).text).toBe('complied with');
    expect(OVERVIEW_COLUMNS.setbacks.cell(fig({ scenario: scenario({ setbackViolations: 3 }) }), ctx).text).toBe('3 violations');
    expect(OVERVIEW_COLUMNS.setbacks.cell(fig({ scenario: scenario({ setbackViolations: null }) }), ctx).muted).toBe(true);
    expect(OVERVIEW_COLUMNS.floorplans.cell(fig(), ctx).text).toBe('6 of 18 storeys');
    expect(OVERVIEW_COLUMNS.areaHa.cell(fig(), ctx).text).toMatch(/^0[.,]36 ha$/);
    expect(OVERVIEW_COLUMNS.density.cell(fig(), ctx).text).toBe('252 units/ha');
    expect(OVERVIEW_COLUMNS.openSpace.value(fig())).toBeCloseTo(1678 / 3566, 4);
    expect(OVERVIEW_COLUMNS.transit.cell(fig(), ctx).text).toBe('24 dep./h');
    expect(OVERVIEW_COLUMNS.noise.cell(fig(), ctx).text).toBe('67 dB');
    expect(OVERVIEW_COLUMNS.followUp.pending).toBe(true);
    expect(OVERVIEW_COLUMNS.followUp.value(fig())).toBeNull();
  });

  it('sortiert nach Spalte, fehlende Werte stehen immer am Ende', () => {
    const rows = [
      { id: 'a', figures: fig({ scenario: scenario({ units: 10 }) }) },
      { id: 'b', figures: null },
      { id: 'c', figures: fig({ scenario: scenario({ units: 40 }) }) },
    ];
    expect(sortByColumn(rows, OVERVIEW_COLUMNS.units, (r) => r.figures, false).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(sortByColumn(rows, OVERVIEW_COLUMNS.units, (r) => r.figures, true).map((r) => r.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('Modus „Prüfung“ (Dok. 75 §4.5)', () => {
  it('Rolle: Bauaufsicht → Prüfung, Kommune allgemein → Städtebau', () => {
    expect(modeFromRole('Bauaufsicht')).toBe('review');
    expect(modeFromRole('Municipality')).toBe('urban');
  });

  it('Spalte Frist: Fristende und Resttage, ohne Eingang des Ersuchens leer und am Ende der Sortierung', () => {
    const col = OVERVIEW_COLUMNS.consent;
    const none = fig({ bplan: { zone: null } });
    expect(col.value(none)).toBeNull();
    expect(col.cell(none, { refProfile: null }).muted).toBe(true);
    const far = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const open = fig({ bplan: { zone: null, requestedAt: far } });
    expect(col.value(open)).toBeGreaterThan(100);
    expect(col.cell(open, { refProfile: null }).sub).toMatch(/days left/);
    const old = fig({ bplan: { zone: null, requestedAt: '2025-01-10' } });
    expect(col.value(old)).toBeLessThan(0);
    expect(col.cell(old, { refProfile: null })).toMatchObject({ sub: 'expired' });
    expect(col.value(old)!).toBeLessThan(col.value(open)!);
  });

  it('Spalte Vorhaben / Plan: GFZ und GRZ gegen das Baugebiet, ▲ nur über dem Höchstmaß, unbestätigt grau', () => {
    const col = OVERVIEW_COLUMNS.planFit;
    expect(planMark(1.2, 1.2)).toBe('');
    expect(planMark(1.204, 1.2)).toBe('');
    expect(planMark(1.21, 1.2)).toBe('▲');
    expect(col.cell(fig(), { refProfile: null }).muted).toBe(true);
    const s = scenario({ far: 1.5, scr: 0.38 });
    const over = fig({ scenario: s, bplan: { zone: { name: 'WA 1', confirmed: true, gfz: 1.2, grz: 0.4 } } });
    const c = col.cell(over, { refProfile: null });
    expect(c.text).toMatch(/^GFZ 1[.,]50 \/ 1[.,]20 ▲$/);
    expect(c.sub).toMatch(/^GRZ 0[.,]38 \/ 0[.,]40$/);
    expect(c.muted).toBe(false);
    expect(col.value(over)).toBeCloseTo(1.25, 5);
    const onlyGrz = fig({ scenario: s, bplan: { zone: { name: 'WA 1', confirmed: false, grz: 0.3 } } });
    expect(col.cell(onlyGrz, { refProfile: null })).toMatchObject({ muted: true });
    expect(col.cell(onlyGrz, { refProfile: null }).text).toMatch(/^GRZ 0[.,]38 \/ 0[.,]30 ▲$/);
    expect(col.cell(onlyGrz, { refProfile: null }).sub).toBeUndefined();
  });
});
