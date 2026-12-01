/**
 * Rechenfall je Landesprofil (Anleitung docs/landesprofil-anlegen.md): der Riegel G1 (25 × 13 m) mit dem Profil jedes der 14
 * am 29.11.2026 angelegten Länder – Vorprüfung ok, mindestens eine Variante ohne harten Rechtsverstoß, keine Profillücke, der
 * Bericht zitiert das Gesetz des Landes und nicht SächsBO, BayBO oder die MBO.
 */
import { describe, expect, it } from 'vitest';
import { stateLaw } from '@/core';
import type { Finding, GenInput, GenResult, StateId, Variant } from '@/model';
import { makeGenInput } from '../../test/fixtures/builders';
import { GOLDEN_TIMEOUT_MS } from '../../test/golden/timeout';
import { generate, newCaches, resetDeriveMemo } from './index';

const relaxed = (i: GenInput): GenInput => ({ ...i, pipeline: 'v2', budgetOverride: { ...i.budgetOverride, safetyMs: 3_600_000 } }) as GenInput;
const run = (i: GenInput): GenResult => {
  resetDeriveMemo();
  return generate(relaxed(i), { caches: newCaches() });
};
const findings = (v: Variant): Finding[] => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.notCheckable, ...v.report.passed];
const NEW: StateId[] = ['BW', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'ST', 'SH', 'TH'];
/** alle Wohnungen barrierefrei: HB bei Aufzugspflicht (§ 50 Abs. 1 BremLBO), NI ab 5 Wohnungen (§ 49 Abs. 1 NBauO), NW in GK 3–5 (§ 49 Abs. 1 BauO NRW) */
const ALL_BF = new Set<StateId>(['HB', 'NI', 'NW']);

describe.each(NEW)('Grundriss nach dem Landesprofil %s', (state) => {
  it('G1 Riegel 25 × 13 m: regelkonform, Bericht nach Landesrecht', () => {
    const r = run({ ...makeGenInput('G1-Z2-25x13', state), ...(ALL_BF.has(state) ? { mode: 'BF' as const } : {}) });
    expect(r.precheck.ok).toBe(true);
    expect(r.profile.id.startsWith(`${state}|`)).toBe(true);
    expect(r.profile.gaps).toEqual([]);
    expect(r.variants.length).toBeGreaterThan(0);
    const conform = r.variants.filter((v) => !v.report.hard.some((f) => f.category === 'law'));
    expect(conform.length, `${state}: Variante ohne harten Rechtsverstoß`).toBeGreaterThan(0);
    const own = new RegExp(stateLaw(state).texts.refPattern);
    const refs = [...new Set(r.variants.flatMap((v) => findings(v).filter((f) => f.category === 'law').flatMap((f) => f.provenance.map((p) => p.ref))))];
    // ein Vergleichshinweis („vgl. § 37 Abs. 3 MBO“) neben der Landesfundstelle ist erlaubt
    expect(refs.filter((x) => /SächsBO|BayBO|\bMBO\b/.test(x) && !own.test(x)), `${state}: fremde Fundstellen`).toEqual([]);
    expect(refs.some((x) => own.test(x)), `${state}: eigene Fundstellen`).toBe(true);
  }, GOLDEN_TIMEOUT_MS);
});

describe('Länder, die alle Wohnungen barrierefrei verlangen', () => {
  it('NI im Modus Standard: LBO-BARRIEREFREI hart, mit Hinweis auf den Modus „barrierefrei“', () => {
    const r = run(makeGenInput('G1-Z2-25x13', 'NI'));
    const v = r.variants[0]!;
    const bf = v.report.hard.filter((f) => f.ruleId === 'LBO-BARRIEREFREI');
    expect(bf[0]?.message_de).toMatch(/alle \d+ Wohnungen.*NBauO.*Modus „barrierefrei“/);
    expect(v.report.hard.filter((f) => f.category === 'law' && f.ruleId !== 'LBO-BARRIEREFREI')).toEqual([]);
  }, GOLDEN_TIMEOUT_MS);
});

describe('Option „Rollstuhlgerechte Wohnungen mitplanen“', () => {
  it('NI im Modus BF: die geforderte R-Wohnung wird im Regelgeschoss mitgeplant; der Bericht prüft sie nach „R“', () => {
    const r = run({ ...makeGenInput('G1-Z2-25x13', 'NI'), mode: 'BF', exploration: true, options: { wheelchairUnits: true } } as GenInput);
    const v = r.variants[0]!;
    expect(v.floor.units.some((u) => u.mode === 'R')).toBe(true);
    expect(v.floor.units.some((u) => u.mode === 'BF')).toBe(true);
    const all = findings(v);
    expect(all.find((f) => f.ruleId === 'LBO-BARRIEREFREI' && f.id.endsWith('rollstuhl'))?.status).toBe('pass');
    expect(all.some((f) => f.ruleId === 'BF-R')).toBe(true);
  }, GOLDEN_TIMEOUT_MS);
});
