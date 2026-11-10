import { describe, expect, it, vi } from 'vitest';
import type { UnitPattern } from '@/model';
import { certifyLibrary } from '@/graph';
import { resolveProjectOptions } from '@/core';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { patternAppliedStep } from '../engine/derive';
import { compilePattern, patternErrors } from '../engine/extents';
import BUNDLED_CANDIDATES from '../../../data/derived/pattern-candidates.json';
import {
  activeLibrary, WOHNFLUR_LIBRARY, buildDataPatterns, candidateReviewHash, DATA_PATTERNS, guardrailViolations, HAND_LIBRARY, HAND_LIBRARY_VERSION, HAND_PREVIEW, LIBRARY, LIBRARY_PREVIEW, LIBRARY_VERSION, PatternDataError,
} from './index';

// Phase C Fixer 2: the shipped candidates file may be empty (mining_version 4) – the data-pattern tests run on the
// synthetic test candidates (renamed hand patterns, test/fixtures/syntheticCandidates.ts); the shipped file itself is
// checked in dataBundled.test.ts
vi.mock('@/data/derived/pattern-candidates.json', async () => {
  const { syntheticCandidatesFile } = await import('../__tests__/syntheticCandidates');
  return { default: syntheticCandidatesFile() };
});


/**
 * RFC 012 (AP-8): data-mined patterns – loading, licence/guardrail validation, library composition (hand ∪ approved,
 * preview adds the unreviewed candidates), LIBRARY_VERSION, trace provenance.
 */
const HAND_IDS = new Set(HAND_LIBRARY.map((p) => p.id));
type Cand = { id: string; n: number; sites: number; binding: unknown; stats: unknown; pattern: { id: string; [k: string]: unknown }; [k: string]: unknown };
const BUNDLED = structuredClone(BUNDLED_CANDIDATES) as unknown as { candidates: Cand[]; [k: string]: unknown };
/** at least 3 candidates for the decision tests: the shipped ones plus renamed copies of the first */
const CAND = (() => {
  const f = structuredClone(BUNDLED);
  for (let i = 1; f.candidates.length < 3; i++) {
    const c = structuredClone(f.candidates[0]!);
    c.id = `${c.id}-k${i}`;
    c.pattern.id = c.id;
    f.candidates.push(c);
  }
  return f;
})();
const hashOf = (id: string) => {
  const c = CAND.candidates.find((x) => x.id === id);
  return c ? candidateReviewHash(c) : '0'.repeat(16);
};
const ids = (l: readonly UnitPattern[]) => l.map((p) => p.id);
const sorted = (l: readonly string[]) => [...l].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const acceptedFile = (decisions: unknown[]) => ({ schema: 'bkgh-patterns-accepted/1', source: 'own', licence: 'proprietary-own', shippable: true, tdmIntermediate: false, decisions });
const entry = (id: string, decision: string, reviewer = 'AB', date = '2026-11-02') => ({ id, decision, reviewer, date, note: '', contentHash: hashOf(id) });
const FIRST = CAND.candidates[0]!.id;

describe('Datenmuster (RFC 012)', () => {
  it('die geladenen Kandidaten (synthetische Testkandidaten) sind gültig, alle „Kandidat“ und nicht in der Standardbibliothek', () => {
    expect(DATA_PATTERNS.candidates.length).toBe(BUNDLED.candidates.length);
    expect(DATA_PATTERNS.candidates.length).toBeGreaterThan(0);
    expect(DATA_PATTERNS.accepted).toEqual([]); // research/patterns-accepted.json starts empty
    expect(DATA_PATTERNS.attribution_de).toMatch(/Synthetische Testkandidaten/);
    for (const p of DATA_PATTERNS.preview) {
      expect(p.mining?.status).toBe('kandidat');
      expect(p.mining?.n).toBeGreaterThanOrEqual(10);
      expect(p.mining?.sites).toBeGreaterThanOrEqual(3);
      expect(p.source_de).toMatch(/Cluster SYNTH-/);
      expect(patternErrors(p)).toEqual([]);
      expect(() => compilePattern(p)).not.toThrow();
      expect(Object.isFrozen(p)).toBe(true);
    }
    for (const c of DATA_PATTERNS.candidates) expect(guardrailViolations(c)).toEqual([]);
    expect(LIBRARY.some((p) => p.mining)).toBe(false);
    expect(ids(LIBRARY)).toEqual(ids(HAND_LIBRARY));
  });

  it('LIBRARY = Hand ∪ freigegeben, Vorschau = LIBRARY ∪ Phase-D-Handmuster ∪ Kandidaten, jeweils nach id sortiert', () => {
    expect(ids(LIBRARY)).toEqual(sorted(ids(LIBRARY)));
    expect(ids(LIBRARY_PREVIEW)).toEqual(sorted(ids(LIBRARY_PREVIEW)));
    expect(sorted(ids(LIBRARY_PREVIEW))).toEqual(sorted([...ids(LIBRARY), ...ids(HAND_PREVIEW), ...ids(DATA_PATTERNS.preview)]));
    // the Phase-D hand patterns under review are not part of the default library (golden hashes unchanged)
    for (const id of ids(HAND_PREVIEW)) expect(ids(LIBRARY)).not.toContain(id);
    expect(new Set(ids(LIBRARY_PREVIEW)).size).toBe(LIBRARY_PREVIEW.length);
    expect(activeLibrary(undefined)).toBe(LIBRARY);
    // RFC 022: with the default „Vorlagenvarianten“ the library also holds the wohnflur patterns (WOHNFLUR_LIBRARY)
    expect(activeLibrary(resolveProjectOptions({ templateVariants: 'aus' }))).toBe(LIBRARY);
    expect(activeLibrary(resolveProjectOptions({ templateVariants: 'aus', dataPatternsPreview: true }))).toBe(LIBRARY_PREVIEW);
    expect(activeLibrary(resolveProjectOptions(undefined)).map((p) => p.id)).toEqual([...LIBRARY, ...WOHNFLUR_LIBRARY].map((p) => p.id).sort());
  });

  it('LIBRARY_VERSION enthält die Hashes der Freigaben und der Kandidaten', () => {
    expect(LIBRARY_VERSION.startsWith(HAND_LIBRARY_VERSION)).toBe(true);
    expect(LIBRARY_VERSION).toContain(`acc:${DATA_PATTERNS.acceptedHash}`);
    expect(LIBRARY_VERSION).toContain(`cand:${DATA_PATTERNS.candidatesHash}`);
    const other = buildDataPatterns(BUNDLED, acceptedFile([entry(FIRST, 'zurueckgestellt', '', '')]), HAND_IDS);
    expect(other.acceptedHash).not.toBe(buildDataPatterns(BUNDLED, acceptedFile([]), HAND_IDS).acceptedHash);
    expect(other.candidatesHash).toBe(DATA_PATTERNS.candidatesHash);
  });

  it('Freigabe nimmt ein Muster in die Bibliothek auf, Ablehnung nimmt es aus der Vorschau', () => {
    const [a, b, c] = CAND.candidates.map((x) => x.id) as [string, string, string];
    const set = buildDataPatterns(CAND, acceptedFile([entry(a, 'freigegeben'), entry(b, 'abgelehnt', '', ''), entry(c, 'zurueckgestellt', 'CD', '2026-11-03')]), HAND_IDS);
    expect(ids(set.accepted)).toEqual([a]);
    expect(set.accepted[0]?.mining?.status).toBe('freigegeben');
    expect(ids(set.preview)).not.toContain(a);
    expect(ids(set.preview)).not.toContain(b);
    expect(ids(set.preview)).toContain(c);
    expect(set.preview.length).toBe(CAND.candidates.length - 2);
  });

  it.each([
    ['Freigabe ohne Prüfer/in', () => acceptedFile([entry(FIRST, 'freigegeben', '', '2026-11-02')]), /ohne Prüfer\/in oder Datum/],
    ['Freigabe ohne Datum', () => acceptedFile([entry(FIRST, 'freigegeben', 'AB', '')]), /ohne Prüfer\/in oder Datum/],
    ['unbekannte Id', () => acceptedFile([entry('MN-gibt-es-nicht', 'freigegeben')]), /kein Kandidat/],
    ['doppelte Entscheidung', () => acceptedFile([entry(FIRST, 'abgelehnt'), entry(FIRST, 'freigegeben')]), /doppelt/],
    ['fremde Lizenz', () => ({ ...acceptedFile([]), licence: 'CC-BY-SA-4.0' }), /licence/],
    ['Zusatzfeld im Eintrag', () => acceptedFile([{ ...entry(FIRST, 'abgelehnt'), x0: 5 }]), /x0/],
    ['Eintrag ohne contentHash', () => acceptedFile([{ id: FIRST, decision: 'abgelehnt', reviewer: 'AB', date: '2026-11-02', note: '' }]), /contentHash/],
  ])('patterns-accepted.json: %s wird abgewiesen', (_n, make, re) => {
    expect(() => buildDataPatterns(CAND, make(), HAND_IDS)).toThrow(PatternDataError);
    expect(() => buildDataPatterns(CAND, make(), HAND_IDS)).toThrow(re);
  });

  it.each([
    ['n < 10 (P1)', (c: Record<string, unknown>) => ({ ...c, n: 9 }), /n|P1/],
    ['< 3 Sites (P1)', (c: Record<string, unknown>) => ({ ...c, sites: 2 }), /sites|P1/],
    ['Koordinaten (P1)', (c: Record<string, unknown>) => ({ ...c, stats: { ...(c['stats'] as object), polygon: [[0, 0]] } }), /Plangeometrie/],
    ['Plan-Id (P3)', (c: Record<string, unknown>) => ({ ...c, evidence: { plan_id: 12 } }), /Plangeometrie oder Einzelplan-Id/],
    ['unbekanntes Musterfeld', (c: Record<string, unknown>) => ({ ...c, pattern: { ...(c['pattern'] as object), planRef: 'x' } }), /planRef|Unrecognized/],
    ['unbekanntes Feld der Hülle', (c: Record<string, unknown>) => ({ ...c, evidenceRef: 'x' }), /evidenceRef|Unrecognized/],
    ['interne Belege _units (P3)', (c: Record<string, unknown>) => ({ ...c, stats: { ...(c['stats'] as object) }, binding: { ...(c['binding'] as object) }, _units: [[1, '9f520c6d73468e1ee7ab03a2cfe7642a']] }), /_units|Unrecognized/],
    ['Slicing-Rechteck in einem Typ-Anteil (P1)', (c: Record<string, unknown>) => ({ ...c, stats: { ...(c['stats'] as object), slotKindShares: { rect: 1 } } }), /rect|Plangeometrie/],
    ['32-stellige Wohnungs-Id als Wert (P3)', (c: Record<string, unknown>) => ({ ...c, slicing: '9f520c6d73468e1ee7ab03a2cfe7642a' }), /Einzelplan-Id/],
    ['weniger als 10 verschiedene Wohnungen (P1)', (c: Record<string, unknown>) => ({ ...c, nDistinct: 7 }), /nDistinct|P1/],
    ['Site-Anteil über 40 % (P1)', (c: Record<string, unknown>) => ({ ...c, maxSiteShare: 0.6 }), /Site-Anteil/],
    ['Vertrag aus 3 gebundenen Belegen (P1)', (c: Record<string, unknown>) => ({ ...c, binding: { ...(c['binding'] as object), boundN: 3, boundSites: 1 } }), /Vertrag nicht P1-belegt/],
  ])('pattern-candidates.json: Kandidat mit %s wird abgewiesen', (_n, mut, re) => {
    const bad = structuredClone(CAND);
    bad.candidates[0] = mut(bad.candidates[0] as Record<string, unknown>) as (typeof bad.candidates)[number];
    expect(() => buildDataPatterns(bad, undefined, HAND_IDS)).toThrow(re);
  });

  it('Freigabe gilt nur für den geprüften Inhalt (contentHash): neu geminte Grammatik ist wieder ungeprüft', () => {
    const changed = structuredClone(CAND);
    const c0 = changed.candidates[0]!;
    (c0['stats'] as { widthM: { p50: number } }).widthM.p50 += 0.5; // neuer Mining-Lauf, gleiche Id, andere Größen
    expect(candidateReviewHash(c0)).not.toBe(hashOf(FIRST));
    const set = buildDataPatterns(changed, acceptedFile([entry(FIRST, 'freigegeben')]), HAND_IDS);
    expect(ids(set.accepted)).toEqual([]);
    expect(ids(set.preview)).toContain(FIRST);
    const rej = buildDataPatterns(changed, acceptedFile([entry(FIRST, 'abgelehnt')]), HAND_IDS);
    expect(ids(rej.preview)).toContain(FIRST); // Ablehnung des alten Inhalts gilt auch nicht mehr
    expect(ids(buildDataPatterns(CAND, acceptedFile([entry(FIRST, 'freigegeben')]), HAND_IDS).accepted)).toEqual([FIRST]);
  });

  it('MSD-Quelle und Kollision mit Handmustern werden abgewiesen, fehlende Dateien sind erlaubt', () => {
    expect(() => buildDataPatterns({ ...CAND, source: 'MSD' }, undefined, HAND_IDS)).toThrow(/MSD/);
    expect(() => buildDataPatterns(CAND, undefined, new Set([CAND.candidates[0]!.id]))).toThrow(/kollidiert/);
    const none = buildDataPatterns(undefined, undefined, HAND_IDS);
    expect(none).toMatchObject({ candidatesHash: 'none', acceptedHash: 'none', accepted: [], preview: [], candidates: [] });
  });

  it('jeder Kandidat bindet an genau eine zertifizierte Instanz (SN und BY, standard)', () => {
    for (const st of ['SN', 'BY'] as const) {
      const cert = certifyLibrary(LIBRARY_PREVIEW, makeRulesJson(), makeProfileView(st));
      expect(cert.errors).toEqual([]);
      for (const p of DATA_PATTERNS.preview) expect(cert.bindings.find((b) => b.patternId === p.id)?.ok, `${st} ${p.id}`).toBe(true);
    }
  });

  it('Trace: Datenmuster tragen source_de und den Prüfstatus, Handmuster bleiben unverändert', () => {
    const hand = HAND_LIBRARY[0] as UnitPattern;
    const h = patternAppliedStep(hand);
    expect(h.source_de).toBeUndefined();
    expect(h.params).toEqual({ family: hand.family });
    const p = DATA_PATTERNS.preview[0] as UnitPattern;
    const d = patternAppliedStep(p);
    expect(d.code).toBe('PATTERN_APPLIED');
    expect(d.source_de).toBe(p.source_de);
    expect(d.message_de).toMatch(/^Muster aus Daten \(Kandidat, ungeprüft\)/);
    expect(d.params).toMatchObject({ dataPattern: 'kandidat', cluster: p.mining?.cluster, n: p.mining?.n, sites: p.mining?.sites });
  });
});
