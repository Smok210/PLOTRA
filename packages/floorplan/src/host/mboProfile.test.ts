/**
 * Stufe 1 der Länderprofile: ein Riegel (Golden-Fall G1, 25 × 13 m) wird mit dem Landesprofil MBO gerechnet – es
 * entsteht ein regelkonformer Grundriss, der Bericht zitiert die Musterbauordnung statt SächsBO/BayBO und nennt die
 * Annahmen des Profils. Ein Land ohne eigenes Profil (hier Berlin) liefert dasselbe Ergebnis wie MBO.
 */
import { describe, expect, it } from 'vitest';
import type { Finding, GenInput, GenResult, Variant } from '@/model';
import { makeGenInput } from '../../test/fixtures/builders';
import { GOLDEN_TIMEOUT_MS } from '../../test/golden/timeout';
import { generate, newCaches, resetDeriveMemo } from './index';

const relaxed = (i: GenInput): GenInput => ({ ...i, pipeline: 'v2', budgetOverride: { ...i.budgetOverride, safetyMs: 3_600_000 } }) as GenInput;
const run = (i: GenInput): GenResult => {
  resetDeriveMemo();
  return generate(relaxed(i), { caches: newCaches() });
};
const findings = (v: Variant): Finding[] => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.notCheckable, ...v.report.passed];

describe('Grundriss nach dem Landesprofil MBO', () => {
  let mbo: GenResult;

  it('G1 Riegel 25 × 13 m: regelkonformer Grundriss nach MBO', () => {
    mbo = run(makeGenInput('G1-Z2-25x13', 'MBO'));
    expect(mbo.precheck.ok).toBe(true);
    expect(mbo.variants.length).toBeGreaterThan(0);
    const conform = mbo.variants.filter((v) => v.report.hard.length === 0);
    expect(conform.length, 'mindestens eine Variante ohne harten Verstoß').toBeGreaterThan(0);
    expect(mbo.profile.id.startsWith('MBO|free|standard|')).toBe(true);
    expect(mbo.profile.gaps).toEqual([]);
    for (const v of mbo.variants) expect(v.state).toBe('MBO');
  }, GOLDEN_TIMEOUT_MS);

  it('der Bericht zitiert die Musterbauordnung und nennt die Annahmen', () => {
    const refs = new Set(mbo.variants.flatMap((v) => findings(v).flatMap((f) => f.provenance.map((p) => p.ref))));
    expect([...refs].filter((r) => /SächsBO|BayBO/.test(r))).toEqual([]);
    expect([...refs].some((r) => /§ \d+.* MBO/.test(r))).toBe(true);
    const texts = mbo.variants.flatMap((v) => findings(v).map((f) => f.message_de));
    expect(texts.filter((t) => /SächsBO|BayBO/.test(t))).toEqual([]);
    expect(mbo.profile.warnings_de.some((w) => /kein geltendes Recht/.test(w))).toBe(true);
    expect(mbo.profile.warnings_de.some((w) => w.startsWith('ANNAHME im Profil MBO'))).toBe(true);
  });

  it('Berlin (kein eigenes Profil) rechnet wie MBO und sagt es', () => {
    const be = run(makeGenInput('G1-Z2-25x13', 'BE'));
    expect(be.profile.id).toBe(mbo.profile.id);
    expect(be.variants.map((v) => v.resultHash)).toEqual(mbo.variants.map((v) => v.resultHash));
    expect(be.profile.warnings_de[0]).toBe('Für BE liegt kein Landesprofil vor – gerechnet wird nach der Musterbauordnung (MBO).');
  }, GOLDEN_TIMEOUT_MS);
});
