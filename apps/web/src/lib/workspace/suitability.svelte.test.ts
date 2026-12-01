// Eignungsprofil im Browser: Speicher (Variante, Profilwahl mit/ohne Schreibrecht, Prüfmarken, Ereignisse) und Texte der Werte.
// Kein Netz: http und Socket sind ersetzt.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const handlers = new Map<string, (p: unknown) => void>();
  return { handlers, get: vi.fn(), put: vi.fn(), notify: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } };
});

vi.mock('../api/http', () => ({ TIMEOUT: { default: 10_000, long: 60_000 }, http: { get: h.get, put: h.put } }));
vi.mock('../socket', () => ({
  on: (ev: string, fn: (p: unknown) => void) => {
    h.handlers.set(ev, fn);
    return () => h.handlers.delete(ev);
  }
}));
vi.mock('../stores/ui', () => ({ notify: h.notify, storage: { get: (_k: string, f: unknown) => f, set: () => {} } }));

import { suitability } from './suitability.svelte';
import { blockText, criterionDetail, criterionValue, curveText, exclusionText, normalizeWeights, weightingNote } from './suitabilityText';
import type { SuitabilityCriterion, SuitabilityProfile, SuitabilityResponse, SuitabilitySubArea } from './suitabilityTypes';

const prof = (id: SuitabilityProfile['id'], score: number | null, subAreas: SuitabilitySubArea[] = [], customWeights = false): SuitabilityProfile => ({
  id,
  subAreas,
  score,
  dataBasis: 0.9,
  blocks: score === null ? [{ reason: 'missing', criterion: 'contamination' }] : [],
  customWeights
});
const crit0 = (id: SuitabilityCriterion['id'], w: number, input = w): SuitabilityCriterion => ({ id, weight: w, defaultWeight: w, inputWeight: input, unit: 'm', value: 100, score: 100, points: w, maxPoints: w, source: null });
const sub0 = (id: SuitabilitySubArea['id'], w: number, criteria: SuitabilityCriterion[] = []): SuitabilitySubArea => ({ id, weight: w, defaultWeight: w, inputWeight: w, score: 80, dataBasis: 1, provisional: false, criteria });
/** Senioren mit echten Teilbereichen und zwei Lagekriterien (für die Gewichte) */
const seniorAreas = () => [sub0('location', 40, [crit0('gp', 15), crit0('pharmacy', 85)]), sub0('environment', 25), sub0('risks', 20), sub0('planning', 15)];
const resp = (over: Partial<SuitabilityResponse> = {}): SuitabilityResponse => ({
  status: 'ready',
  revision: 1,
  profile: 'family',
  profiles: { family: prof('family', null), compact: prof('compact', 80), senior: prof('senior', 70, seniorAreas()), office: prof('office', 75), mixed: prof('mixed', 72) },
  inputs: { siteMap: 'ready', environment: 'ready', analysis: 'ready' },
  checklist: [],
  report: false,
  computedAt: '2026-11-19T10:00:00Z',
  ...over
});
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.get.mockResolvedValue(resp());
  h.put.mockResolvedValue(resp({ profile: 'compact' }));
});
afterEach(() => {
  suitability.close();
  vi.useRealTimers();
});

describe('suitability store', () => {
  it('lädt je Variante und neu bei Variantenwechsel und Ereignissen', async () => {
    suitability.open('p1', 'A', true);
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/suitability/p1?scenario=A', expect.anything());
    expect(suitability.profile?.id).toBe('family');
    suitability.open('p1', 'B', true);
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/suitability/p1?scenario=B', expect.anything());
    h.handlers.get('siteMapUpdated')?.('p1');
    await flush();
    expect(h.get).toHaveBeenCalledTimes(3);
    h.handlers.get('suitabilityUpdated')?.({ projectId: 'other' });
    await flush();
    expect(h.get).toHaveBeenCalledTimes(3);
  });

  it('fragt nach, solange gerechnet wird', async () => {
    h.get.mockResolvedValueOnce(resp({ status: 'running' }));
    suitability.open('p1', null, true);
    await flush();
    expect(suitability.status).toBe('running');
    await vi.advanceTimersByTimeAsync(6000);
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(suitability.status).toBe('ready');
  });

  it('Profil: mit Schreibrecht am Projekt gespeichert, ohne nur lokal', async () => {
    suitability.open('p1', null, true);
    await flush();
    await suitability.setProfile('compact');
    expect(h.put).toHaveBeenCalledWith('/suitability/p1/profile', { profile: 'compact' });
    expect(suitability.profileId).toBe('compact');
    suitability.close();
    suitability.open('p2', null, false);
    await flush();
    await suitability.setProfile('senior');
    expect(h.put).toHaveBeenCalledTimes(1);
    expect(suitability.profile?.score).toBe(70);
    // eine spätere Antwort mit dem Projektprofil überschreibt die lokale Wahl nicht
    h.handlers.get('suitabilityUpdated')?.({ projectId: 'p2' });
    await flush();
    expect(suitability.profileId).toBe('senior');
  });

  it('Prüfmarke geht mit Variante an den Server; ohne Schreibrecht nicht', async () => {
    suitability.open('p1', 'A', true);
    await flush();
    await suitability.setChecked('contamination', 'missing', true);
    expect(h.put).toHaveBeenCalledWith('/suitability/p1/marks?scenario=A', { criterion: 'contamination', kind: 'missing', checked: true });
    suitability.close();
    suitability.open('p1', 'A', false);
    await flush();
    await suitability.setChecked('flood', 'found', true);
    expect(h.put).toHaveBeenCalledTimes(1);
  });

  it('Prüfliste und Berichtsblatt: mit Variante bzw. am Projekt; ohne Schreibrecht nichts', async () => {
    suitability.open('p1', 'A', true);
    await flush();
    h.put.mockResolvedValueOnce(resp({ checklist: [{ id: 'soil', group: 'ground', status: 'problem', note: 'Auffüllung' }] }));
    await suitability.setChecklist('soil', 'problem', 'Auffüllung');
    expect(h.put).toHaveBeenLastCalledWith('/suitability/p1/checklist?scenario=A', { item: 'soil', status: 'problem', note: 'Auffüllung' });
    expect(suitability.data?.checklist[0]?.status).toBe('problem');
    await suitability.setChecklist('soil', 'checked');
    expect(h.put).toHaveBeenLastCalledWith('/suitability/p1/checklist?scenario=A', { item: 'soil', status: 'checked' });
    h.put.mockResolvedValueOnce(resp({ report: true }));
    expect(await suitability.setReport(true)).toBe(true);
    expect(h.put).toHaveBeenLastCalledWith('/suitability/p1/report?scenario=A', { report: true });
    expect(suitability.data?.report).toBe(true);
    suitability.close();
    suitability.open('p1', 'A', false);
    await flush();
    await suitability.setChecklist('soil', 'open');
    expect(await suitability.setReport(false)).toBe(false);
    expect(h.put).toHaveBeenCalledTimes(3);
  });
});

describe('Gewichte (Stufe 5, Entscheidung B)', () => {
  it('Zähler ändern den Entwurf (Anteil sofort), gespeichert wird gebündelt; Antwort ersetzt den Entwurf', async () => {
    h.get.mockResolvedValue(resp({ profile: 'senior' }));
    suitability.open('p1', 'A', true);
    await flush();
    expect(suitability.profileId).toBe('senior');
    expect(suitability.shares('sub')).toEqual({ location: 40, environment: 25, risks: 20, planning: 15 });
    expect(suitability.setWeight('crit', 'gp', 30)).toBe(true);
    expect(suitability.setWeight('sub', 'risks', 0)).toBe(true);
    expect(suitability.inputWeight('crit', 'gp')).toBe(30);
    // 30 von 115 → 26 %
    expect(suitability.shares('crit', 'location')).toEqual({ gp: 26, pharmacy: 74 });
    expect(suitability.shares('sub')).toEqual({ location: 50, environment: 31, risks: 0, planning: 19 });
    expect(suitability.customWeights).toBe(true);
    expect(h.put).not.toHaveBeenCalled();
    const areas = seniorAreas();
    areas[0]!.criteria[0] = { ...crit0('gp', 26), defaultWeight: 15, inputWeight: 30 };
    h.put.mockResolvedValueOnce(resp({ profile: 'senior', profiles: { ...resp().profiles!, senior: prof('senior', 71, areas, true) } }));
    await vi.advanceTimersByTimeAsync(400);
    expect(h.put).toHaveBeenCalledTimes(1);
    expect(h.put).toHaveBeenCalledWith('/suitability/p1/weights?scenario=A', { profile: 'senior', subAreas: { risks: 0 }, criteria: { gp: 30 } });
    await flush();
    expect(suitability.weightDraft).toBeNull();
    expect(suitability.profile?.customWeights).toBe(true);
    expect(suitability.inputWeight('crit', 'gp')).toBe(30);
  });

  it('eine Ebene bleibt über 0; Standard wiederherstellen; ohne Schreibrecht nichts', async () => {
    h.get.mockResolvedValue(resp({ profile: 'senior' }));
    suitability.open('p1', null, true);
    await flush();
    expect(suitability.setWeight('crit', 'gp', 0)).toBe(true);
    expect(suitability.setWeight('crit', 'pharmacy', 0)).toBe(false);
    h.put.mockResolvedValueOnce(resp({ profile: 'senior' }));
    await suitability.resetWeights();
    expect(h.put).toHaveBeenLastCalledWith('/suitability/p1/weights', { profile: 'senior', reset: true });
    expect(suitability.weightDraft).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.put).toHaveBeenCalledTimes(1);
    suitability.close();
    suitability.open('p1', null, false);
    await flush();
    expect(suitability.setWeight('crit', 'gp', 50)).toBe(false);
    await suitability.resetWeights();
    expect(h.put).toHaveBeenCalledTimes(1);
  });

  it('Normieren wie der Server; Kennzeichnung im Text (Reiter und Berichtsblatt)', () => {
    expect(normalizeWeights([1, 1, 1])).toEqual([34, 33, 33]);
    expect(normalizeWeights([0, 0])).toEqual([0, 0]);
    expect(weightingNote({ customWeights: true })).toMatch(/^Adjusted weighting/);
    expect(weightingNote({ customWeights: false })).toMatch(/^Standard weighting\./);
  });
});

describe('Texte', () => {
  const c = (over: Partial<SuitabilityCriterion>): SuitabilityCriterion => ({ id: 'kita', weight: 20, defaultWeight: 20, inputWeight: 20, unit: 'm', value: 480, score: 90, points: 9, maxPoints: 10, source: null, ...over });
  it('Werte je Einheit', () => {
    expect(criterionValue(c({ target: { poiId: 'n1', minutes: 6 } }))).toBe('6 min · 480 m');
    expect(criterionValue(c({ id: 'noise_lden', unit: 'db', value: 55, below: true }))).toBe('< 55 dB(A)');
    expect(criterionValue(c({ id: 'noise_lnight', unit: 'db', value: 70.2 }))).toMatch(/^70[.,]2 dB\(A\)$/);
    expect(criterionValue(c({ id: 'green_share', unit: 'share', value: 0.23 }))).toBe('23 %');
    expect(criterionValue(c({ id: 'monument', unit: 'class', value: null, missing: 'not-in-state', score: null }))).toBe('no service for this federal state');
    expect(criterionValue(c({ id: 'flood', unit: 'class', value: null, valueClass: 'designated', score: 0 }))).toBe('designated flood area');
    expect(criterionValue(c({ value: null, valueClass: 'none-in-area', score: 0, note: { radius: 1600 } }))).toMatch(/^none within 1[.,]6 km$/);
  });
  it('Kurve und Sperrgrund', () => {
    expect(curveText(c({ curve: [[400, 100], [1200, 0]] }))).toMatch(/^400 m → 100 · 1[.,]2 km → 0$/);
    expect(blockText([{ reason: 'exclusion', criterion: 'flood' }, { reason: 'missing', criterion: 'contamination' }])).toBe('blocked: exclusion reason not checked (Flooding)');
    expect(blockText([{ reason: 'missing', criterion: 'monument' }, { reason: 'missing', criterion: 'contamination' }])).toBe('not assessable: monument information, contaminated land information are missing');
    expect(blockText([{ reason: 'provisional', subArea: 'environment' }])).toBe('not assessable: data basis below 70 % (Environment)');
    expect(blockText([{ reason: 'checklist', item: 'soil' }, { reason: 'missing', criterion: 'contamination' }])).toBe('blocked: problem in the site checklist (Subsoil (geotechnical report))');
  });
  it('Stufe 2: Lärm laut/ruhig, GFZ, Winkel, Breite, Zufahrt, § 35', () => {
    const noise = c({ id: 'noise_lden', unit: 'db', value: 77, score: 63, sides: { loud: { value: 77, score: 0 }, quiet: { value: 55, below: true, score: 100 }, loudShare: 0.4 }, note: { quietDistance: 48 } });
    expect(criterionValue(noise)).toBe('77 / < 55 dB(A)');
    expect(criterionDetail(noise)).toBe('loud side 0 points, quiet side 100 points (weighted 40 / 60 %) · quiet side 48 m from the loudest point');
    expect(criterionValue(c({ id: 'floor_area', unit: 'ratio', value: 2.88 }))).toMatch(/^FAR 2[.,]88$/);
    expect(criterionValue(c({ id: 'plot_angle', unit: 'deg', value: 45 }))).toBe('45°');
    expect(criterionValue(c({ id: 'plot_width', unit: 'm', value: 31.4 }))).toBe('31 m');
    expect(criterionValue(c({ id: 'access', unit: 'class', value: null, valueClass: 'none' }))).toBe('no street at the site boundary');
    expect(criterionValue(c({ id: 'floor_area', unit: 'ratio', value: null, missing: 'no-massing', score: null }))).toBe('no massing yet');
    expect(exclusionText(c({ id: 'planning_basis', unit: 'class', value: null, valueClass: 'outer', score: 0 }))).toBe('Outer area – clarify whether building is permitted');
  });
  it('Stufe 5: Gastronomie, Steigung, Straßenanbindung, Erdgeschoss-Frequenz', () => {
    const g = c({ id: 'gastro', unit: 'count', value: 12, target: { poiId: 'x', minutes: 1, name: 'Café Prag' }, note: { walkM: 500, nearestM: 60 } });
    expect(criterionValue(g)).toBe('12 places');
    expect(criterionDetail(g)).toBe('nearest 60 m: Café Prag · restaurants, cafés, snack bars, bars and pubs within 500 m walk');
    expect(criterionValue(c({ id: 'gastro', unit: 'count', value: null, missing: 'no-gastro-data', score: null }))).toBe('restaurant data missing (POI file not yet rebuilt)');
    const gr = c({ id: 'gradient', unit: 'percent', value: 4.2, curve: [[3, 100], [6, 50], [10, 0]], note: { grade_gp: 4.2, grade_stop: 1, climb: 6, window: 50, worst: 'gp' } });
    expect(criterionValue(gr)).toMatch(/^max\. 4[.,]2 %$/);
    expect(criterionDetail(gr)).toMatch(/^General practitioner 4[.,]2 % · Public transport stop 1[.,]0 % · steepest 50 m section, climb up to 6 m; DIN 18040/);
    expect(curveText(gr)).toBe('3 % → 100 · 6 % → 50 · 10 % → 0');
    expect(criterionValue(c({ id: 'road_access', value: 0 }))).toBe('at the site boundary');
    expect(criterionValue(c({ id: 'ground_floor', value: 42 }))).toBe('42 m');
    expect(criterionDetail(c({ id: 'ground_floor', value: 42, note: { arterial: 30, collector: 24, street: 'Bautzner Straße' } }))).toBe('main road 30 m, collector road 24 m (counted half) · Bautzner Straße');
  });
});
