import { describe, expect, it } from 'vitest';
import type { Candidate, FloorMetrics, Id, RuleReport, ScoreTermId, UnitMetrics, Variant, Weights } from '@/model';
import { mulberry32 } from '@/core';
import {
  makeDetailedFloorZ2, makeGenInput, makePlate25x13, makeProfileView, makeRulesJson, makeVariantZ2, makeVariantZ2Plausible,
} from '../../test/fixtures/builders';
import {
  DESIGN_PENALTY, GROUP_WEIGHTS, MAXAREA_EXCESS_K, MIX_WEIGHT, SCORE_GROUP_IDS, SCORE_TERM_IDS, groupPenalties, capFor, computeMetrics, designQuality, gate, mixFactor, paretoFront, rescore, resolveWeights, scoreVariant,
  selectVariants, signature, terms,
} from './index';
import { GROUP_PENALTY_SCALE } from './groups';

const emptyReport = (hard = 0): RuleReport => {
  const r = makeVariantZ2().report;
  return { ...r, hard: Array.from({ length: hard }, () => structuredClone(r.passed[0]!)) };
};

function unitWith(t: Partial<Record<ScoreTermId, number>>, woflv: number, sBand = 1): UnitMetrics {
  const u = structuredClone(makeVariantZ2().floor.units[0]!.metrics);
  return { ...u, woflv, terms: t, band: { ...u.band, s_band: sBand, deviation: 0 } };
}

describe('terms', () => {
  it('follow Regelwerk E3', () => {
    expect(terms.sEff(0.62)).toBe(0);
    expect(terms.sEff(0.75)).toBe(1);
    expect(terms.sEff(0.685)).toBeCloseTo(0.5, 9);
    // RFC 014 (U3b): 1 up to 0,08, 0 from 0,16
    expect(terms.sCirc(0.08)).toBe(1);
    expect(terms.sCirc(0.13)).toBeCloseTo(0.375, 9);
    expect(terms.sCirc(0.196)).toBe(0);
    expect(terms.sCircWaste(0, 80)).toBe(1);
    expect(terms.sCircWaste(1.2, 80)).toBeCloseTo(0.5, 9);
    expect(terms.sCircWaste(5, 80)).toBe(0);
    expect(terms.sSun(1.4)).toBe(0);
    expect(terms.sSun(1.5)).toBe(0.5);
    expect(terms.sSun(3)).toBe(0.8);
    expect(terms.sSun(5)).toBe(1);
    expect(terms.sAspect(180)).toBe(1);
    expect(terms.sAspect(90)).toBe(0.75);
    expect(terms.sAspect(0)).toBe(0);
    expect(terms.aspectScore(1.85)).toBeCloseTo(0.5, 9);
    expect(terms.sShaft([0, 4], true)).toBeCloseTo(0.6, 9);
    expect(terms.sWalls(0.9, 1, 0)).toBeCloseTo(0.5, 9);
    expect(terms.sFurn([3, 0], [true, false])).toBeCloseTo(0.6 * 0.5 + 0.4 * 0.5, 9);
    expect(terms.facadeScore(0.15)).toBe(1);
    expect(terms.facadeScore(0.1)).toBeCloseTo(0.5, 9);
    expect(terms.depthScore({ area: 20, W: 4, H: 2.5, L: 4 / (1 / 4 + 1 / 2.5) })).toBe(1);
    expect(terms.sBand(80, null, 75, 0.15).s_band).toBeCloseTo(1 - (5 / 75) / 0.15, 9);
    expect(terms.sBand(70, null, 75).inBand).toBe(true);
    expect(terms.integrationOrderScore(0.7)).toBeCloseTo(0.75, 9);
    expect(terms.inSector(350, [315, 45])).toBe(true);
    expect(terms.inSector(180, [315, 45])).toBe(false);
  });
});

describe('resolveWeights', () => {
  const rules = makeRulesJson();
  const sum = (w: Weights) => SCORE_TERM_IDS.reduce((a, t) => a + w[t], 0);

  it('Default = rules.json weights, Σ = 1', () => {
    const w = resolveWeights(rules, 'Default');
    expect(sum(w)).toBeCloseTo(1, 8);
    expect(w.s_eff).toBeCloseTo(0.1225, 9); // rules.json 1.3.0 (RFC 014): weights of 1.1.0 × 0,80/0,8908
    expect(w.s_orient).toBe(0);
    expect(w.s_circ).toBeCloseTo(0.13, 9); // RFC 014 (U3b)
    expect(w.s_circ_waste).toBeCloseTo(0.07, 9); // RFC 014 (U3b)
    expect(w.s_novelty).toBe(0); // RFC 014 (E3): selection only
    expect(w.s_size).toBeCloseTo(0.0539, 9); // RFC 010
    expect(w.s_storage).toBeCloseTo(0.0269, 9); // RFC 011 (D1)
    expect(Object.keys(w).sort()).toEqual([...SCORE_TERM_IDS].sort());
  });

  it('presets fix their terms and scale the others proportionally', () => {
    const w = resolveWeights(rules, 'Wirtschaftlich');
    expect(sum(w)).toBeCloseTo(1, 8);
    expect(w.s_eff).toBeCloseTo(0.25, 9);
    expect(w.s_circ).toBeCloseTo(0.18, 9); // RFC 014
    expect(w.s_circ_waste).toBeCloseTo(0.08, 9); // RFC 014
    expect(w.s_walls).toBeCloseTo(0.08, 9);
    expect(w.s_light / w.s_sun).toBeCloseTo(1, 9);
    expect(w.s_light).toBeCloseTo((0.0981 * (1 - 0.25 - 0.18 - 0.08 - 0.08)) / (1 - 0.1225 - 0.13 - 0.07 - 0.0327), 9);
    const q = resolveWeights(rules, 'Wohnqualitaet');
    expect(q.s_sun).toBeCloseTo(0.16, 9);
    expect(sum(q)).toBeCloseTo(1, 8);
    expect(resolveWeights(rules, 'GefoerdertDE')).toEqual(resolveWeights(rules, 'Default'));
    // AP-6: KalibriertCH = Default until AP-11 writes learned weights (basis "Default", no numeric entries)
    expect(resolveWeights(rules, 'KalibriertCH')).toEqual(resolveWeights(rules, 'Default'));
  });

  it('a preset with `basis` inherits the fixed weights of that preset; own entries override (KalibriertCH, AP-11)', () => {
    const r = structuredClone(rules);
    (r.scoring.presets as Record<string, unknown>)['KalibriertCH'] = { basis: 'Wirtschaftlich', s_eff: 0.2, s_size: 0.1 };
    const w = resolveWeights(r, 'KalibriertCH');
    expect(w.s_eff).toBeCloseTo(0.2, 9);
    expect(w.s_circ).toBeCloseTo(0.18, 9); // inherited from Wirtschaftlich (RFC 014)
    expect(w.s_size).toBeCloseTo(0.1, 9);
    expect(sum(w)).toBeCloseTo(1, 8);
    (r.scoring.presets as Record<string, unknown>)['KalibriertCH'] = { basis: 'KalibriertCH' }; // self-reference: no loop
    expect(resolveWeights(r, 'KalibriertCH')).toEqual(resolveWeights(rules, 'Default'));
  });

  it('applies user overrides', () => {
    const w = resolveWeights(rules, 'Default', { s_orient: 0.06, s_sun: 0.06 });
    expect(w.s_orient).toBeCloseTo(0.06, 9);
    expect(sum(w)).toBeCloseTo(1, 8);
  });
});

describe('scoreVariant (formula E2 with hand numbers)', () => {
  const rules = makeRulesJson();
  const w = resolveWeights(rules, 'Default');
  const t: Partial<Record<ScoreTermId, number>> = { s_circ: 0.5, s_light: 1, s_sun: 0.8, s_furn: 0.6, s_aspect: 1, s_acoustic: 0.9, s_ar_module: 0.7, s_shaft: 1, s_graph: 0.8, s_walls: 0.5, s_orient: 1 };
  const floor = { ...makeVariantZ2().metrics, eff: 0.685 } as FloorMetrics;
  const units: Record<Id, UnitMetrics> = { 'unit:0': unitWith(t, 70, 1), 'unit:1': unitWith(t, 70, 0.5) };

  it('RFC 019/020: S = G · Σ w_k · g_k over the six groups, fixed shares inside a group', () => {
    const sc = scoreVariant({ floor, units }, emptyReport(0), w, 'Default', false, {});
    expect(sc.G).toBe(1);
    expect(sc.s_band).toBeCloseTo(0.75, 9);
    const g = sc.groups!;
    expect(Object.keys(g).sort()).toEqual([...SCORE_GROUP_IDS].sort());
    expect(sc.S).toBeCloseTo(SCORE_GROUP_IDS.reduce((a, k) => a + GROUP_WEIGHTS[k] * g[k], 0), 8);
    // verkehr (RFC 020, fixture without M_* figures ⇒ fallbacks): 0,5 · total (falls back to s_circ 0,5) + 0,3 · s_circ
    // 0,5 + 0,2 · (0,6 · Diele 1 + 0,4 · s_circ_waste 1)
    expect(g.verkehr).toBeCloseTo(0.5 * 0.5 + 0.3 * 0.5 + 0.2, 8);
    // programm: unit size 1 (fallback u_size), mix 50 % (fixture) ⇒ 0,7 · 1 + 0,3 · 0,5
    expect(floor.mixPct).toBeCloseTo(50, 9);
    expect(g.programm).toBeCloseTo(0.7 + 0.3 * 0.5, 8);
    // „Mix strikt einhalten“ (carried in reportOnly): mix 0,5
    const strict = scoreVariant({ floor: { ...floor, reportOnly: { ...floor.reportOnly, optMixStrict: 1 } }, units }, emptyReport(0), w, 'Default', false, {});
    expect(strict.groups!.programm).toBeCloseTo(0.5 + 0.5 * 0.5, 8);
    // no mix requested ⇒ only the unit size counts
    const noMix = scoreVariant({ floor: { ...floor, reportOnly: { ...floor.reportOnly, M_mixAngegeben: 0 } }, units }, emptyReport(0), w, 'Default', false, {});
    expect(noMix.groups!.programm).toBeCloseTo(1, 8);
    const geo = Math.pow(0.5, 0.1225) * Math.pow(0.5, 0.13) * Math.pow(0.8, 0.0981) * Math.pow(0.6, 0.0981) * Math.pow(0.9, 0.0654) * Math.pow(0.7, 0.049) * Math.pow(0.8, 0.0409) * Math.pow(0.5, 0.0327);
    expect(sc.S_geo).toBeCloseTo(geo, 8);
    expect(Object.keys(sc.terms).sort()).toEqual([...SCORE_TERM_IDS].sort());
    const sum = 0.1225 * 0.5 + 0.13 * 0.5 + 0.0981 * 1 + 0.0981 * 0.8 + 0.0981 * 0.6 + 0.0654 * 1 + 0.0654 * 0.9 + 0.049 * 0.7 + 0.049 * 1 + 0.0409 * 0.8 + 0.0327 * 0.5 + 0 * 1 + 0.0539 * 1 + 0.0269 * 1 + 0.07 * 1 + 0 * 1;
    expect(sc.perUnit['unit:0']).toBeCloseTo(sum, 8);
  });

  it('unit size (former factor Z) lives in programm: units far above their target lose its size part', () => {
    const big = (dev: number): UnitMetrics => ({ ...unitWith(t, 117, 0), band: { cap: 75, inBand: false, s_band: 0, deviation: dev } });
    const base = scoreVariant({ floor, units: { 'unit:0': big(0), 'unit:1': big(0) } }, emptyReport(0), w, 'Default', false, {});
    const mild = scoreVariant({ floor, units: { 'unit:0': big(0.15), 'unit:1': big(0.15) } }, emptyReport(0), w, 'Default', false, {});
    const absurd = scoreVariant({ floor, units: { 'unit:0': big(0.56), 'unit:1': big(0.56) } }, emptyReport(0), w, 'Default', false, {});
    const below = scoreVariant({ floor, units: { 'unit:0': big(-0.3), 'unit:1': big(-0.3) } }, emptyReport(0), w, 'Default', false, {});
    expect(mild.S).toBeCloseTo(base.S, 9);
    expect(below.S).toBeCloseTo(base.S, 9);
    expect(base.groups!.programm - absurd.groups!.programm).toBeCloseTo(0.7, 8);
    expect(absurd.groupTerms!['u_size']).toBe(0);
  });

  it('gate: hard findings ⇒ 0, exploration ⇒ 0,85^v; Gefördert DE uses s_band² in programm', () => {
    expect(gate(0, false)).toBe(1);
    expect(gate(2, false)).toBe(0);
    expect(gate(2, true)).toBeCloseTo(0.7225, 9);
    const hard = scoreVariant({ floor, units }, emptyReport(2), w, 'Default', false, {});
    expect(hard.S).toBe(0);
    const expl = scoreVariant({ floor, units }, emptyReport(2), w, 'Default', true, {});
    const ok = scoreVariant({ floor, units }, emptyReport(0), w, 'Default', true, {});
    expect(expl.S).toBeCloseTo(ok.S * 0.7225, 8);
    const gef = scoreVariant({ floor, units }, emptyReport(0), w, 'GefoerdertDE', false, {});
    // Förderung: the size part is s_band² (0,75²) instead of the office target (1)
    expect(ok.groups!.programm - gef.groups!.programm).toBeCloseTo(0.7 * (1 - 0.75 * 0.75), 8);
  });
});

describe('review round 2: mix factor and design-quality factor', () => {
  const rules = makeRulesJson();
  const w = resolveWeights(rules, 'Default');
  const t: Partial<Record<ScoreTermId, number>> = { s_circ: 0.5, s_light: 1, s_sun: 0.8, s_furn: 0.6 };
  const units: Record<Id, UnitMetrics> = { 'unit:0': unitWith(t, 70, 1), 'unit:1': unitWith(t, 70, 1) };
  it('a variant with the requested mix outranks one with an unrequested type, all else equal', () => {
    const good = scoreVariant({ floor: { ...makeVariantZ2().metrics, mixPct: 100 } as FloorMetrics, units }, emptyReport(0), w, 'Default', false, {});
    const off = scoreVariant({ floor: { ...makeVariantZ2().metrics, mixPct: 50 } as FloorMetrics, units }, emptyReport(0), w, 'Default', false, {});
    expect(good.groups!.programm - off.groups!.programm).toBeCloseTo(0.3 * 0.5, 8);
    expect(good.S - off.S).toBeCloseTo(GROUP_WEIGHTS.programm * 0.3 * 0.5, 8);
    expect(mixFactor(100)).toBe(1);
    expect(mixFactor(0)).toBeCloseTo(1 - MIX_WEIGHT, 9);
  });
  it('failed design warnings (B2-MAXAREA, EV-18, …) lower their group per unit; passes and other rules do not', () => {
    const floor = { ...makeVariantZ2().metrics, mixPct: 100 } as FloorMetrics;
    const rep = emptyReport(0);
    const warn = (ruleId: string, status: 'fail' | 'pass' = 'fail') => ({ ...(makeVariantZ2().report.warnings[0] ?? {}), ruleId, status, severity: 'warning', measured: undefined, required: undefined }) as RuleReport['warnings'][number];
    const base = scoreVariant({ floor, units }, rep, w, 'Default', false, {});
    const bad = scoreVariant({ floor, units }, { ...rep, warnings: [warn('B2-MAXAREA'), warn('EV-18'), warn('A-01'), warn('B2-ASPECT', 'pass')] }, w, 'Default', false, {});
    expect(designQuality({ hard: [], warnings: [warn('B2-MAXAREA'), warn('EV-18')] }, 2)).toBeCloseTo(1 - (DESIGN_PENALTY['B2-MAXAREA']! + DESIGN_PENALTY['EV-18']!) / 2, 9);
    expect(bad.groups!.nutzung / base.groups!.nutzung).toBeCloseTo(1 - GROUP_PENALTY_SCALE.nutzung * DESIGN_PENALTY['B2-MAXAREA']! / 2, 8);
    expect(bad.groups!.verkehr / base.groups!.verkehr).toBeCloseTo(1 - GROUP_PENALTY_SCALE.verkehr * DESIGN_PENALTY['EV-18']! / 2, 8);
    expect(bad.groups!.licht).toBe(base.groups!.licht);
    expect(groupPenalties({ hard: [], warnings: [warn('B2-MAXAREA'), warn('EV-18')] }, 2).nutzung).toBeCloseTo(DESIGN_PENALTY['B2-MAXAREA']! / 2, 9);
  });
  it('Q: each design rule counts once per unit (no saturation by one oversized unit), floor findings singly', () => {
    const at = (ruleId: string, el: string) => ({ ...(makeVariantZ2().report.warnings[0] ?? {}), ruleId, status: 'fail', severity: 'warning', elementIds: [el], measured: undefined, required: undefined }) as RuleReport['warnings'][number];
    const many = [at('B2-MAXAREA', 'room:unit:0:s'), at('B2-MAXAREA', 'room:unit:0:z1'), at('B2-MAXAREA', 'room:unit:0:d'), at('EV-17', 'unit:1')];
    expect(designQuality({ hard: [], warnings: many }, 2)).toBeCloseTo(1 - (DESIGN_PENALTY['B2-MAXAREA']! + DESIGN_PENALTY['EV-17']!) / 2, 9);
    // the same rule in another unit counts again
    expect(designQuality({ hard: [], warnings: [at('B2-MAXAREA', 'room:unit:0:s'), at('B2-MAXAREA', 'room:unit:1:s')] }, 2)).toBeCloseTo(1 - DESIGN_PENALTY['B2-MAXAREA']!, 9);
  });
  it('Fixer round 2: B2-MAXAREA also costs in proportion to the excess of every oversized room (≤ 2 per room)', () => {
    const at = (el: string, measured: number, required: number) => ({ ...(makeVariantZ2().report.warnings[0] ?? {}), ruleId: 'B2-MAXAREA', status: 'fail', severity: 'warning', elementIds: [el], measured, required }) as RuleReport['warnings'][number];
    // Schlafen 43 m² against a cap of 18,3 m², Zimmer 40 m² against 14,7 m² (G1, review): both excess terms count
    const q = designQuality({ hard: [], warnings: [at('room:unit:0:s', 43, 18.3), at('room:unit:0:z1', 40, 14.7)] }, 1);
    const ex = MAXAREA_EXCESS_K * (Math.min(2, 43 / 18.3 - 1) + Math.min(2, 40 / 14.7 - 1));
    expect(q).toBeCloseTo(1 - DESIGN_PENALTY['B2-MAXAREA']! - ex, 9);
    // a room just above its cap costs (almost) only the flat penalty; the excess is capped at 2 per room
    expect(designQuality({ hard: [], warnings: [at('room:unit:0:d', 12.5, 12.38)] }, 1)).toBeCloseTo(1 - DESIGN_PENALTY['B2-MAXAREA']! - MAXAREA_EXCESS_K * (12.5 / 12.38 - 1), 9);
    expect(designQuality({ hard: [], warnings: [at('room:unit:0:d', 100, 10)] }, 1)).toBeCloseTo(1 - DESIGN_PENALTY['B2-MAXAREA']! - 2 * MAXAREA_EXCESS_K, 9);
  });
});

describe('computeMetrics (Z2 fixture)', () => {
  const v = makeVariantZ2();
  const df = makeDetailedFloorZ2();
  const ug = Object.fromEntries(v.floor.units.map((u) => [u.id, u.graphs]));
  const P = makeProfileView('SN');
  const m = computeMetrics({ input: makeGenInput('G1-Z2-25x13', 'SN'), plate: makePlate25x13(), floor: df, unitGraphs: ug, floorGraph: v.floor.floorGraph, escape: [{ unitId: 'unit:0', roomId: 'room:unit:0:w', distance: 21500, path: [] }], pairTerms: {} }, P);

  it('computes WoFlV, efficiency and floor figures', () => {
    expect(m.floor.bgf).toBe(325);
    expect(m.floor.totalUnits).toBe(2);
    expect(m.floor.uniqueUnits).toBe(1);
    expect(m.floor.mixCounts).toEqual({ '3Zi': 2 });
    expect(m.floor.mixPct).toBeCloseTo(50, 9); // target 3Zi 0,5 / 4Zi 0,5
    expect(m.floor.eff).toBeCloseTo(m.floor.wfTotal / 325, 8);
    expect(m.floor.gk).toBe('GK4');
    expect(m.floor.liftRequired).toBe(false);
    expect(m.floor.barrierFreeUnitsRequired).toBe(2); // SN: units of one storey
    expect(m.floor.escape[0]).toEqual({ unitId: 'unit:0', maxDistance: 21500, status: 'ok' });
    expect(m.floor.aVF).toBeCloseTo(13.5, 6);
    const u0 = m.units['unit:0']!;
    const roomsWof = df.units[0]!.rooms.reduce((a, r) => a + r.areaWoFlV, 0) + df.units[0]!.freisitz[0]!.areaWoFlV;
    expect(u0.woflv).toBeCloseTo(roomsWof, 3);
    expect(u0.band.cap).toBe(75); // SN 3 persons
    expect(u0.aspectDeltaDeg).toBe(180);
    expect(u0.sunHoursLiving).toBe(8);
    for (const k of Object.keys(u0.terms)) {
      const x = u0.terms[k as ScoreTermId]!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
    expect(u0.terms.s_aspect).toBe(1);
    expect(u0.terms.s_sun).toBe(1);
    expect(u0.graphParts['C-S8']).toBe(1);
  });

  it('BY + lift uses max(storey, ⌈n/3⌉) barrier-free units', () => {
    const PB = makeProfileView('BY');
    const input = makeGenInput('G5-PH-22x22', 'BY');
    const df2 = makeDetailedFloorZ2();
    df2.cores[0]!.liftRect = { x0: 0, y0: 0, x1: 1, y1: 1 };
    const fl = computeMetrics({ input, plate: makePlate25x13(), floor: df2, unitGraphs: ug, floorGraph: v.floor.floorGraph, escape: [], pairTerms: {} }, PB).floor;
    expect(fl.barrierFreeUnitsRequired).toBe(Math.max(2, Math.ceil((2 * input.building.storeys) / 3)));
  });

  it('caps: SN by persons, BY by rooms-persons, extrapolation', () => {
    expect(capFor(makeProfileView('SN').get('funding.caps'), 3, 3)).toBe(75);
    expect(capFor(makeProfileView('SN').get('funding.caps'), 5, 5)).toBe(95);
    expect(capFor(makeProfileView('BY').get('funding.caps'), 2, 2)).toBe(55);
    expect(capFor(null, 2, 2)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------

function shiftCore(cores: Variant['floor']['cores'], id: string): Variant['floor']['cores'] {
  const dx = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 125;
  return cores.map((c, i) => (i === 0 ? { ...c, placement: { ...c.placement, rect: { ...c.placement.rect, x0: c.placement.rect.x0 + dx } } } : c));
}

function cand(id: string, S: number, t: Partial<Record<ScoreTermId, number>>, typ: 'Zweispaenner' | 'Dreispaenner', part = id, G = 1): Candidate {
  const base = makeVariantZ2Plausible();
  const { rank: _r, flags: _f, ...rest } = base;
  void _r; void _f;
  const terms = { ...base.score.terms, ...t };
  return {
    variant: {
      ...rest,
      id,
      // distinct geometry per id (identical plans are merged by the geometry dedupe, review round 2)
      floor: { ...rest.floor, floorGraph: { ...rest.floor.floorGraph, typology: typ }, cores: shiftCore(rest.floor.cores, id) },
      decisionPath: { ...rest.decisionPath, skeletonKey: `${typ}|facadeNorth|stair2|splitBoth`, partitionId: part },
      score: { ...rest.score, S, S_geo: S, G, terms },
    },
  };
}

describe('paretoFront', () => {
  it('returns the non-dominated items in input order', () => {
    const xs = [[1, 0], [0, 1], [0.5, 0.5], [0.4, 0.4], [1, 0]];
    expect(paretoFront(xs, (x) => x)).toEqual([[1, 0], [0, 1], [0.5, 0.5], [1, 0]]);
  });
});

describe('selectVariants', () => {
  const cands: Candidate[] = [
    cand('v:a', 0.9, { s_eff: 0.5, s_light: 0.5, s_sun: 0.5, s_furn: 0.5 }, 'Zweispaenner'),
    cand('v:b', 0.85, { s_eff: 0.5, s_light: 0.5, s_sun: 0.5, s_furn: 0.5 }, 'Zweispaenner'),
    cand('v:c', 0.6, { s_eff: 1, s_light: 0.1, s_sun: 0.1, s_furn: 0.1 }, 'Dreispaenner'),
    cand('v:d', 0.8, { s_eff: 0.4, s_light: 0.4, s_sun: 0.4, s_furn: 0.4 }, 'Dreispaenner'),
    cand('v:e', 0.7, { s_eff: 0.4, s_light: 0.4, s_sun: 0.4, s_furn: 0.4 }, 'Zweispaenner'),
    cand('v:f', 0.99, { s_eff: 0.4, s_light: 0.4, s_sun: 0.4, s_furn: 0.4 }, 'Zweispaenner', 'v:f', 0.85),
  ];
  const o = { n: 4, lambda: 0.35, exploration: false, paretoMax: 4, nicheCap: 2 };

  it('includes Pareto members, respects the niche cap and gate, ranks by S', () => {
    const sel = selectVariants(cands, o);
    const ids = sel.map((v) => v.id);
    expect(ids).toContain('v:c'); // Pareto (best s_eff) despite low S
    expect(ids).toContain('v:a');
    expect(ids).not.toContain('v:f'); // G < 1 without exploration
    expect(sel.filter((v) => v.flags.niche === 'Zweispaenner').length).toBeLessThanOrEqual(2);
    expect(sel.map((v) => v.rank)).toEqual(sel.map((_, i) => i + 1));
    for (let i = 1; i < sel.length; i++) expect(sel[i - 1]!.score.S).toBeGreaterThanOrEqual(sel[i]!.score.S);
    expect(sel.find((v) => v.id === 'v:c')!.flags.pareto).toBe(true);
  });

  it('is independent of the input order', () => {
    const ref = JSON.stringify(selectVariants(cands, o));
    const rng = mulberry32(7);
    for (let k = 0; k < 10; k++) {
      const sh = rng.shuffle([...cands]);
      expect(JSON.stringify(selectVariants(sh, o))).toBe(ref);
    }
  });

  it('exploration admits gated variants and flags them', () => {
    const sel = selectVariants(cands, { ...o, exploration: true, nicheCap: 6, n: 6 });
    const f = sel.find((v) => v.id === 'v:f')!;
    expect(f.flags.exploration).toBe(true);
  });

  it('identical plans (same rooms, other skeleton/partition/id) are one variant (review round 2)', () => {
    const a = cand('v:a', 0.9, {}, 'Zweispaenner');
    const twin: Candidate = { variant: { ...structuredClone(a.variant), id: 'v:twin', floor: { ...structuredClone(a.variant.floor), id: 'floor:twin' }, decisionPath: { ...a.variant.decisionPath, partitionId: 'other' } } };
    const sel = selectVariants([a, twin, cands[3]!], { ...o, nicheCap: 4 });
    expect(sel.map((v) => v.id)).toEqual(['v:a', 'v:d']);
  });

  it('„Mix strikt“: variants of requested unit types rank before variants with an unrequested type (review round 2, RFC 019)', () => {
    const one = (c: Candidate, t: '2Zi' | '3Zi' | '4Zi'): Candidate => ({ variant: { ...c.variant, floor: { ...c.variant.floor, units: c.variant.floor.units.map((u, i) => (i === 0 ? { ...u, unitType: t } : u)) } } });
    const types = [...new Set(cands[0]!.variant.floor.units.map((u) => u.unitType))];
    const best = one(cands[0]!, '4Zi'); // highest S but with an unrequested 4Zi (a 1Zi/2Zi of 84 m² would be implausible: Zielwerte 45/65 m²)
    // S 0,85 vs 0,9 (ratio 0,94): only „Mix strikt einhalten“ (ratio 0,85) prefers the requested mix (RFC 014 U2)
    const weak = selectVariants([best, cands[1]!, cands[3]!], { ...o, nicheCap: 4, requestedTypes: types.filter((t) => t !== '4Zi') });
    expect(weak[0]!.id).toBe('v:a');
    const sel = selectVariants([best, cands[1]!, cands[3]!], { ...o, nicheCap: 4, mixStrict: true, requestedTypes: types.filter((t) => t !== '4Zi') });
    expect(sel[0]!.id).not.toBe('v:a');
    expect(sel[sel.length - 1]!.id).toBe('v:a'); // still listed, after the requested-mix variants
    expect(sel[sel.length - 1]!.flags.signature).toContain('mix:unreq');
    // rescore keeps the preference (recovered from the flags) under the strict option
    const re = rescore(sel, makeRulesJson(), 'Default', undefined, { mixStrict: true });
    expect(re[re.length - 1]!.id).toBe('v:a');
    // RFC 019: by default the mix only weighs in S (group programm) – a near-tie no longer reorders by mix
    const near = { variant: { ...cands[1]!.variant, score: { ...cands[1]!.variant.score, S: 0.89, S_geo: 0.89 } } };
    expect(selectVariants([best, near, cands[3]!], { ...o, nicheCap: 4, requestedTypes: types.filter((t) => t !== '4Zi') })[0]!.id).toBe('v:a');
  });

  it('signature tokens contain typology and unit types', () => {
    const s = signature(cands[0]!);
    expect(s).toContain('typ:Zweispaenner');
    expect(s.some((x) => x.startsWith('u0:3Zi'))).toBe(true);
  });
});

describe('rescore', () => {
  it('re-ranks without regeneration and keeps all variants', () => {
    const v1 = makeVariantZ2();
    const c1 = structuredClone(v1);
    const v2: Variant = { ...c1, id: 'var:Z2:1', decisionPath: { ...v1.decisionPath, partitionId: 'part:1' }, floor: { ...c1.floor, cores: shiftCore(c1.floor.cores, 'x') } };
    const out = rescore([v1, v2], makeRulesJson(), 'Wirtschaftlich');
    expect(out).toHaveLength(2);
    expect(out[0]!.score.preset).toBe('Wirtschaftlich');
    expect(out[0]!.score.weights.s_eff).toBeCloseTo(0.25, 9);
    expect(out[0]!.floor).toEqual(v1.floor);
  });
});
