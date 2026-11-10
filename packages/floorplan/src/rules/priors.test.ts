/**
 * AP-3: priors loader (zod + licence gate), two-step DE scaling cross-checked against the Python reference
 * (datapipeline/bkgh_data/de_scaling.py, values recorded in __fixtures__/de-scaling-reference.json by
 * __fixtures__/gen_de_scaling_fixture.py) and the profile integration (ResolvedProfileData.priors, hash, view).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RulesSchemaError, deScaleFromPriors, deScaleTwoStep, type DeScalingPriors, type DeScalingResult, type FundingCapsExt } from '@/core';
import type { Mode, ResolvedProfileData, StateId, FundingId } from '@/model';
import fixtureJson from './__fixtures__/de-scaling-reference.json';
import { bundledAttributionText, loadAccessPriors, loadBundledAccessPriors, loadBundledData, loadBundledPriors, loadPriors } from './loader';
import { priorsProvenanceLabel, priorsWoflvTarget } from './priors';
import { profileView, resolveProfile } from './profile';

const D = loadBundledData();
const LOADED = loadBundledPriors();
const PRIORS_PATH = new URL('../data/derived/priors.json', import.meta.url);

interface FixtureOut {
  netDeM2: number; remainderM2: number; sumM2: number; overshootM2: number; remainderNonPositive: boolean;
  rooms: Record<string, { stage: number; count: number; targetM2: number; capM2: number | null; weight: number | null; minBinding: boolean }>;
}

type Num = Record<string, number>;
interface Fixture {
  priorsSha256: string;
  cases: { profile: string; zi: number; programme: Num; woflvTargetM2: number; minArea: Num; out: FixtureOut }[];
  synthetic: { name: string; zi: number; netDeM2: number; programme: Num; areaP50: Num; areaP90: Num; remainderShareP50: Num; minArea: Num; out: FixtureOut }[];
}
const fixture = fixtureJson as unknown as Fixture;

/** Bit-exact comparison (same iteration and summation order as the reference); tolerance only for printing noise. */
function expectSame(ts: DeScalingResult, py: FixtureOut, tol = 1e-12): void {
  expect(ts.netDeM2).toBeCloseTo(py.netDeM2, 12);
  expect(Math.abs(ts.remainderM2 - py.remainderM2)).toBeLessThanOrEqual(tol);
  expect(Math.abs(ts.sumM2 - py.sumM2)).toBeLessThanOrEqual(tol);
  expect(Math.abs(ts.overshootM2 - py.overshootM2)).toBeLessThanOrEqual(tol);
  expect(ts.remainderNonPositive).toBe(py.remainderNonPositive);
  expect(Object.keys(ts.rooms).sort()).toEqual(Object.keys(py.rooms).sort());
  for (const [k, r] of Object.entries(py.rooms)) {
    const t = ts.rooms[k]!;
    expect({ k, stage: t.stage, count: t.count, minBinding: t.minBinding }).toEqual({ k, stage: r.stage, count: r.count, minBinding: r.minBinding });
    expect(Math.abs(t.targetM2 - r.targetM2), `${k} target`).toBeLessThanOrEqual(tol);
    if (r.capM2 === null) expect(t.capM2).toBeNull();
    else expect(Math.abs((t.capM2 as number) - r.capM2), `${k} cap`).toBeLessThanOrEqual(tol);
    if (r.weight === null) expect(t.weight).toBeNull();
    else expect(Math.abs((t.weight as number) - r.weight), `${k} weight`).toBeLessThanOrEqual(tol);
  }
}

describe('core.deScaleTwoStep ≡ datapipeline de_scaling.py (synthetic cases of test_priors.py)', () => {
  for (const c of fixture.synthetic) {
    it(c.name, () => {
      const ts = deScaleTwoStep(c.zi, c.netDeM2, c.programme, c.areaP50, c.remainderShareP50, c.minArea, c.areaP90);
      expectSame(ts, c.out);
    });
  }

  it('hand example: K1 – individual rooms fixed, remainder normalised (Σ w = 1)', () => {
    const r = deScaleTwoStep(3, 70, { SCHLAFEN: 1, ZIMMER: 1, WOHNEN: 1, KUECHE: 1, DIELE: 1, BAD: 1, ABSTELL: 1 },
      { SCHLAFEN: 15, ZIMMER: 12 }, { WOHNEN: 0.3, KUECHE: 0.1, DIELE: 0.1, BAD: 0.06, ABSTELL: 0.04 }, { WOHNEN: 14, KUECHE: 6, BAD: 3.8, DIELE: 3, ABSTELL: 1 });
    expect(r.rooms.WOHNEN!.targetM2).toBeCloseTo(21.5, 12);
    const w = Object.values(r.rooms).filter((x) => x.stage === 2).reduce((a, x) => a + (x.weight ?? 0), 0);
    expect(w).toBeCloseTo(1, 12);
  });
});

describe('core.deScaleFromPriors ≡ Python reference on the shipped priors.json', () => {
  const sha = createHash('sha256').update(readFileSync(PRIORS_PATH)).digest('hex');
  // Fixer round 1: a mismatch FAILS (it used to skip the TS ≡ Python cross-check with a console warning only)
  it('fixture belongs to the shipped priors.json (else regenerate __fixtures__/de-scaling-reference.json)', () => {
    expect(sha, `priors.json ${sha.slice(0, 12)} ≠ Fixture ${fixture.priorsSha256.slice(0, 12)} – Fixture mit gen_de_scaling_fixture.py neu erzeugen`).toBe(fixture.priorsSha256);
    expect(fixture.cases.length).toBe(25);
  });
  for (const c of fixture.cases) {
    it(`${c.profile} ${c.zi} Zi`, () => {
      const ts = deScaleFromPriors(LOADED!.file as unknown as DeScalingPriors, c.zi, c.programme, c.woflvTargetM2, c.minArea);
      expectSame(ts, c.out);
    });
  }
});

describe('loader: priors.json / access-priors.json (zod, licence gate §2.4)', () => {
  it('ships priors and access priors (bkgh-…/2) with attribution', async () => {
    expect(LOADED?.file.schema).toBe('bkgh-priors/2');
    expect(LOADED?.hash).toMatch(/^[0-9a-f]{16}$/);
    expect((await loadBundledAccessPriors())?.file.schema).toBe('bkgh-access-priors/2');
    expect(bundledAttributionText()).toContain('CC BY 4.0');
    expect(priorsProvenanceLabel(LOADED!.file)).toBe('Kalibrierung SD v3 (CC BY 4.0, Archilyse AG)');
  });

  it('accepts schema ids /1 and /2', async () => {
    const p = structuredClone(LOADED!.file) as unknown as Record<string, unknown>;
    p['schema'] = 'bkgh-priors/1';
    expect(loadPriors(p).schema).toBe('bkgh-priors/1');
    const a = structuredClone((await loadBundledAccessPriors())!.file) as unknown as Record<string, unknown>;
    a['schema'] = 'bkgh-access-priors/1';
    expect(loadAccessPriors(a).schema).toBe('bkgh-access-priors/1');
  });

  it.each([
    ['licence', 'CC-BY-SA-4.0', /priors\.json:licence/],
    ['source', 'MSD', /priors\.json:source/],
    ['shippable', false, /priors\.json:shippable/],
    ['tdmIntermediate', true, /priors\.json:tdmIntermediate/],
  ] as const)('rejects %s = %s (never ship MSD / BY-SA / internal)', async (field, value, re) => {
    const p = structuredClone(LOADED!.file) as unknown as Record<string, unknown>;
    p[field] = value;
    expect(() => loadPriors(p)).toThrow(RulesSchemaError);
    expect(() => loadPriors(p)).toThrow(re);
    const a = structuredClone((await loadBundledAccessPriors())!.file) as unknown as Record<string, unknown>;
    a[field] = value;
    expect(() => loadAccessPriors(a)).toThrow(RulesSchemaError);
  });

  it('rejects structural errors with a path', () => {
    const p = structuredClone(LOADED!.file) as unknown as { deCorrection: Record<string, unknown> };
    p.deCorrection['method'] = 'share×netDE';
    expect(() => loadPriors(p)).toThrow(/priors\.json:deCorrection\.method/);
    const q = structuredClone(LOADED!.file) as unknown as { rooms: { BAD: Record<string, { areaM2: Record<string, number> }> } };
    q.rooms.BAD['3']!.areaM2['p50'] = 99;
    expect(() => loadPriors(q)).toThrow(/rooms\.BAD\.3\.areaM2/);
  });
});

const resolve = (state: StateId, funding: FundingId, mode: Mode, priors?: null): ResolvedProfileData =>
  resolveProfile(D.rules, D.stateProfiles, { state, funding, mode, ...(priors === null ? { priors: null } : {}) });

describe('profile: ResolvedProfileData.priors (DE-scaled per state, funding, mode)', () => {

  it.each([
    ['SN', 'SN', 'standard'], ['BY', 'BY', 'standard'], ['SN', 'free', 'standard'], ['SN', 'SN', 'BF'], ['BY', 'BY', 'R'],
  ] as const)('%s/%s/%s: WoFlV target and targets equal the Python reference', (state, funding, mode) => {
    const data = resolve(state, funding, mode);
    const P = profileView(data);
    const key = `${state}/${funding}/${mode}`;
    const cases = fixture.cases.filter((c) => c.profile === key);
    expect(cases).toHaveLength(5);
    const caps = (data.params['funding.caps']?.value ?? null) as FundingCapsExt | null;
    for (const c of cases) {
      const wt = priorsWoflvTarget({ unit: P.get('design.unit'), caps, mode }, c.zi);
      expect(wt?.m2, `${key} ${c.zi} Zi WoFlV`).toBe(c.woflvTargetM2);
      for (const [k, r] of Object.entries(c.out.rooms)) {
        const pr = P.roomPrior!(k as never, c.zi);
        expect(pr, `${key} ${c.zi} ${k}`).not.toBeNull();
        const max = P.room(k as never).maxArea ?? Number.POSITIVE_INFINITY;
        expect(pr!.targetM2).toBeCloseTo(Math.min(r.targetM2, max), 4);
        expect(pr!.capM2).toBeCloseTo(Math.max(Math.min(r.capM2 ?? r.targetM2 * 1.2, max), Math.min(r.targetM2, max)), 4);
        expect(pr!.provenance_de).toContain('Kalibrierung SD v3 (CC BY 4.0, Archilyse AG), zweistufig DE-skaliert');
        expect(pr!.sigmaLn).toBeGreaterThanOrEqual(0.05);
      }
    }
  });

  it('funding binding (R8): BY 1 Zi capped at 40 m², SN at the default target 42 m²; mode R adds the wheelchair bonus', () => {
    const sn = profileView(resolve('SN', 'SN', 'standard'));
    const by = profileView(resolve('BY', 'BY', 'standard'));
    expect(sn.roomPrior!('WOHNEN', 1)!.targetM2).toBeGreaterThan(by.roomPrior!('WOHNEN', 1)!.targetM2);
    const byR = profileView(resolve('BY', 'BY', 'R'));
    expect(byR.roomPrior!('WOHNEN', 3)!.targetM2).toBeGreaterThan(by.roomPrior!('WOHNEN', 3)!.targetM2);
    // BF/R: Bad minimum 4,5 m² (minAreaBF) governs the target – larger bath in barrier-free modes
    expect(byR.roomPrior!('BAD', 2)!.targetM2).toBeGreaterThanOrEqual(4.5);
    expect(by.roomPrior!('BAD', 2)!.targetM2).toBeLessThan(4.5);
  });

  it('D3: WC target and cap never exceed roomTypes.WC.maxArea (3,8 m²); Bad cap ≈ CH p90 instead of ≥ 9 m²', () => {
    for (const [s, f, m] of [['SN', 'SN', 'standard'], ['BY', 'BY', 'R'], ['SN', 'free', 'BF']] as const) {
      const d = resolve(s, f, m);
      for (const r of d.priors!.rooms.filter((x) => x.type === 'WC')) expect(r.capM2).toBeLessThanOrEqual(3.8);
      for (const r of d.priors!.rooms.filter((x) => x.type === 'BAD' && m === 'standard')) expect(r.capM2).toBeLessThan(7);
    }
  });

  it('types without prior return null (generator keeps built-in values); zi is clamped to 1..5', () => {
    const P = profileView(resolve('SN', 'SN', 'standard'));
    expect(P.roomPrior!('KOCHNISCHE', 1)).toBeNull();
    expect(P.roomPrior!('ESSEN', 3)).toBeNull();
    expect(P.roomPrior!('SCHLAFEN', 1)).toBeNull();
    expect(P.roomPrior!('ZIMMER', 7)).toEqual(P.roomPrior!('ZIMMER', 5));
    expect(P.roomPrior!('BAD', 3)!.widthM).toBeGreaterThanOrEqual(1.5);
  });

  it('priors enter the profile hash; priors: null keeps the previous hash and no priors', () => {
    const withP = resolve('SN', 'SN', 'standard');
    const without = resolve('SN', 'SN', 'standard', null);
    expect(without.priors).toBeUndefined();
    expect(profileView(without).priorsHash).toBeUndefined();
    expect(profileView(without).roomPrior!('BAD', 3)).toBeNull();
    expect(withP.priors?.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(profileView(withP).priorsHash).toBe(withP.priors?.hash);
    expect(withP.hash).not.toBe(without.hash);
    expect(resolve('SN', 'SN', 'standard').hash).toBe(withP.hash); // deterministic
    expect(withP.priors?.attribution_de).toMatch(/Archilyse AG.*CC BY 4\.0/);
    expect(withP.priors?.provenance_de).toBe('Kalibrierung SD v3 (CC BY 4.0, Archilyse AG)');
    expect(JSON.parse(JSON.stringify(withP))).toEqual(withP); // plain, transferable data
  });

  it('project override of design.rooms flows into the priors (minima of the scaling)', () => {
    const rooms = structuredClone(D.rules.roomTypes);
    rooms.BAD.minArea = 6;
    const d = resolveProfile(D.rules, D.stateProfiles, { state: 'SN', funding: 'SN', mode: 'standard', projectOverrides: { 'design.rooms': rooms } });
    expect(profileView(d).roomPrior!('BAD', 3)!.targetM2).toBe(6);
  });

  it('tracked views: priors enter subsetHash only when a stage read them', () => {
    const P = profileView(resolve('SN', 'SN', 'standard'));
    const a = P.track('derive');
    const b = P.track('derive');
    a.get('design.rooms');
    b.get('design.rooms');
    expect(a.subsetHash()).toBe(b.subsetHash());
    b.roomPrior!('BAD', 3);
    expect(b.subsetHash()).not.toBe(a.subsetHash());
    expect(b.reads()).toEqual(['design.rooms']);
  });
});
