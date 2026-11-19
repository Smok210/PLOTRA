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
import { blockText, criterionValue, curveText } from './suitabilityText';
import type { SuitabilityCriterion, SuitabilityProfile, SuitabilityResponse } from './suitabilityTypes';

const prof = (id: SuitabilityProfile['id'], score: number | null): SuitabilityProfile => ({ id, subAreas: [], score, dataBasis: 0.9, blocks: score === null ? [{ reason: 'missing', criterion: 'contamination' }] : [] });
const resp = (over: Partial<SuitabilityResponse> = {}): SuitabilityResponse => ({
  status: 'ready',
  revision: 1,
  profile: 'family',
  profiles: { family: prof('family', null), compact: prof('compact', 80), senior: prof('senior', 70) },
  inputs: { siteMap: 'ready', environment: 'ready', analysis: 'ready' },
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
});

describe('Texte', () => {
  const c = (over: Partial<SuitabilityCriterion>): SuitabilityCriterion => ({ id: 'kita', weight: 20, unit: 'm', value: 480, score: 90, points: 9, maxPoints: 10, source: null, ...over });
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
  });
});
