import { describe, expect, it, vi } from 'vitest';
import type { UnitPattern } from '@/model';
import { UNIT_TYPE_KEYS } from '@/model';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { derivationProblems } from '../__tests__/helpers';
import { BENCH_VARIANTS, benchMatrix, benchVariantsOf, coverageReport, derivability, derivePatternOnly, forPattern } from './derivability';
import { DATA_PATTERNS, HAND_LIBRARY, HAND_PREVIEW, LIBRARY, LIBRARY_PREVIEW } from './index';

// Phase C Fixer 2: the shipped candidates file may be empty (mining_version 4) – the data-pattern tests run on the
// synthetic test candidates (renamed hand patterns, test/fixtures/syntheticCandidates.ts); the shipped file itself is
// checked in dataBundled.test.ts
vi.mock('@/data/derived/pattern-candidates.json', async () => {
  const { syntheticCandidatesFile } = await import('../__tests__/syntheticCandidates');
  return { default: syntheticCandidatesFile() };
});


/**
 * Prüfstand Ableitbarkeit (RFC 012, AP-8, datensaetze-integration §1.2.2 Stufe 2) and coverage per template instance.
 * The office review sheet (test/review/muster-review.test.ts, `npm run review:muster`) shows the full results.
 */
const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY_PREVIEW, makeRulesJson(), P);

/**
 * Candidates of the current mining run that derive in NO bench context, with the cause found by the bench (German,
 * also in the review sheet). They stay preview-only and cannot be approved (test below). The list must match the
 * bench exactly, so that a new mining run or an engine change that makes one derivable is noticed.
 */
/**
 * Phase C round 1: empty – the mining step (mining_version 2) clamps `requires` to the grammar's minimum size, checks
 * the contract against the geometry and no longer takes contracts from the nearest instance (the four former entries:
 * MN-1Zi-EINS-A2cc0472 / -B078308 now derive, MN-3Zi-DUAL-A288fc54 / MN-3Zi-KOPF-A2ca98e5 are no candidates any more).
 */
const KNOWN_NOT_DERIVABLE: Record<string, string> = {};

describe('Prüfstand Ableitbarkeit: Testmatrix', () => {
  it('ist fest und deterministisch, Felder sind wohlgeformt', () => {
    for (const t of UNIT_TYPE_KEYS) for (const v of BENCH_VARIANTS) {
      const a = benchMatrix(t, v);
      const b = benchMatrix(t, v);
      expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
      expect(a.map((c) => c.ctx.cacheKey)).toEqual(b.map((c) => c.ctx.cacheKey));
      expect(new Set(a.map((c) => c.id)).size).toBe(a.length);
      expect(a.length).toBeGreaterThan(0);
      for (const c of a) {
        const { box, voids, entry } = c.ctx;
        for (const r of voids) expect(r.x0 >= box.x0 && r.y0 >= box.y0 && r.x1 <= box.x1 && r.y1 <= box.y1).toBe(true);
        const len = entry.side === 'S' || entry.side === 'N' ? box.x1 : box.y1;
        expect(entry.interval.lo).toBeGreaterThanOrEqual(0);
        expect(entry.interval.hi).toBeLessThanOrEqual(len);
        expect(entry.interval.hi - entry.interval.lo).toBeGreaterThanOrEqual(1250);
        expect(c.W % 125).toBe(0);
        expect(c.D % 125).toBe(0);
      }
    }
  });

  it('Handmuster sind auf dem Prüfstand ableitbar (Plausibilität der Matrix), Ableitungen erfüllen 4.7.1', () => {
    for (const id of ['LG-1Zi-a', 'LG-2Zi-a', 'Z3-2Zi-EINSEITIG-a', 'Z2-2Zi-DIELE-a', 'Z2-3Zi-KERN-a', 'PH-4Zi-ECK-a']) {
      const p = HAND_LIBRARY.find((x) => x.id === id) as UnitPattern;
      const r = derivability(p, CERT, P);
      expect(r.derived, id).toBeGreaterThan(0);
      const cell = r.cells.find((c) => c.derived);
      expect(cell?.intentsOk, id).toBe(true);
    }
  });
});

describe('Prüfstand Ableitbarkeit: Datenmuster', () => {
  const results = DATA_PATTERNS.preview.map((p) => [p, derivability(p, CERT, P)] as const);

  it('jeder Kandidat ist in ≥ 1 Kontext ableitbar – oder steht mit Ursache in der Liste der nicht ableitbaren', () => {
    const notDerivable = results.filter(([, r]) => r.derived === 0).map(([p]) => p.id).sort();
    expect(notDerivable).toEqual(Object.keys(KNOWN_NOT_DERIVABLE).sort());
    for (const [p, r] of results) {
      expect(r.contexts, p.id).toBeGreaterThan(0);
      expect(r.applicable, `${p.id}: kein Prüfkontext erfüllt die Anwendungsbedingung`).toBeGreaterThan(0);
      if (r.derived > 0) for (const c of r.cells.filter((x) => x.derived)) expect(c.intentsOk, `${p.id} ${c.benchId}`).toBe(true);
    }
  });

  it('ableitbare Kandidaten liefern gültige Guillotine-Ableitungen mit Vertrag und Trace-Herkunft', () => {
    for (const [p, r] of results) {
      const cell = r.cells.find((c) => c.derived);
      if (!cell) continue;
      const bc = benchMatrix(p.contract.template, cell.variant).find((c) => c.id === cell.benchId);
      expect(bc).toBeDefined();
      const ctx = forPattern(bc!, p);
      const run = derivePatternOnly(ctx, p, CERT, P);
      const d = run.derivations[0]!;
      expect(derivationProblems(d, ctx)).toEqual([]);
      expect(d.patternId).toBe(p.id);
      expect(d.intents).toEqual(p.contract.intents);
      expect(d.trace[0]?.source_de).toBe(p.source_de);
      expect(d.trace[0]?.params?.['dataPattern']).toBe('kandidat');
    }
  });

  it('freigegebene Datenmuster müssen ableitbar sein (§1.2.2 Stufe 2 – ohne Nachweis keine Freigabe)', () => {
    for (const p of DATA_PATTERNS.accepted) expect(derivability(p, CERT, P).derived, p.id).toBeGreaterThan(0);
    for (const id of Object.keys(KNOWN_NOT_DERIVABLE)) expect(DATA_PATTERNS.accepted.some((p) => p.id === id), id).toBe(false);
  });

  it('ist deterministisch', () => {
    const p = DATA_PATTERNS.preview.find((x) => !KNOWN_NOT_DERIVABLE[x.id]) as UnitPattern;
    expect(derivability(p, CERT, P)).toEqual(derivability(p, CERT, P));
    expect(benchVariantsOf(p).length).toBeGreaterThan(0);
  });
});

describe('Coverage je Template-Instanz', () => {
  it('ordnet jede zertifizierte Instanz Hand, Mining oder nur GENERIC zu (konsistent mit graph.certifyLibrary)', () => {
    // hand coverage = authored patterns of the preview library (default hand library ∪ Phase-D hand patterns)
    const hand = certifyLibrary([...LIBRARY, ...HAND_PREVIEW], makeRulesJson(), P);
    const cov = coverageReport(CERT, LIBRARY_PREVIEW);
    expect(cov.length).toBe(hand.coverage.length);
    const covered = new Set(hand.coverage.filter((c) => c.covered).map((c) => c.instanceId));
    for (const c of cov) {
      expect(c.source === 'hand').toBe(covered.has(c.instanceId));
      if (c.source === 'mined') expect(c.minedPatternIds.length).toBeGreaterThan(0);
      if (c.source === 'GENERIC') expect(c.handPatternIds.length + c.minedPatternIds.length).toBe(0);
    }
    // every candidate appears at the instance it binds to
    for (const p of DATA_PATTERNS.preview) {
      const inst = CERT.bindings.find((b) => b.patternId === p.id)?.instanceId;
      expect(cov.find((c) => c.instanceId === inst)?.minedPatternIds.map((m) => m.id)).toContain(p.id);
    }
  });
});
