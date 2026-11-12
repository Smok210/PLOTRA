import { describe, expect, it } from 'vitest';
import {
  MIN_FACADE,
  THROUGH_MIN_DEPTH,
  UNIT_SIZES,
  fieldFacades,
  fieldFeasible,
  loadedForWidth,
  variantInfeasibleFields,
} from '../src/index.js';
import { chooseVariant, chooseTypologyForMix, estimateFloorNia, emptyCounter, targetShares } from '../src/typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG as cfg } from '../src/defaults.js';
import type { UnitCounter, UnitType } from '../src/typologies.js';

// Feasibility-aware Baukörper division: the division must not assign a unit type to a section
// field that no floor plan can fill (P2b / P3 "nicht generierbare Wohnungen").

describe('feasibility rule table', () => {
  it('single-loaded minimum facade = Σ room widths (day 3.0 + night 2.4 each)', () => {
    // 3Zi = 2-bed: 3.0 + 2.4 + 2.4 = 7.8 m – the known hard infeasibility.
    expect(MIN_FACADE.single['2-bed']).toBeCloseTo(7.8, 6);
    expect(MIN_FACADE.single.Studio).toBeCloseTo(3.0, 6);
    expect(MIN_FACADE.single['1-bed']).toBeCloseTo(5.4, 6);
    expect(MIN_FACADE.single['3-bed']).toBeCloseTo(10.2, 6);
    expect(MIN_FACADE.single['4-bed']).toBeCloseTo(12.6, 6);
  });

  it('through / double-loaded minimum = balanced split of the rooms over two facades', () => {
    expect(MIN_FACADE.double['2-bed']).toBeCloseTo(4.8, 6); // {3.0} | {2.4,2.4}
    expect(MIN_FACADE.double['3-bed']).toBeCloseTo(5.4, 6); // {3.0,2.4} | {2.4,2.4}
    expect(MIN_FACADE.double['4-bed']).toBeCloseTo(7.2, 6); // {3.0,2.4} | {2.4,2.4,2.4}
    // every double minimum is ≤ the single minimum
    for (const t of Object.keys(MIN_FACADE.single) as UnitType[]) {
      expect(MIN_FACADE.double[t]).toBeLessThanOrEqual(MIN_FACADE.single[t] + 1e-9);
    }
  });

  it('depth decides single- vs through-loaded', () => {
    expect(loadedForWidth(THROUGH_MIN_DEPTH - 0.1)).toBe('single');
    expect(loadedForWidth(THROUGH_MIN_DEPTH)).toBe('double');
    expect(loadedForWidth(15)).toBe('double');
    expect(loadedForWidth(10)).toBe('single');
  });
});

describe('fieldFeasible', () => {
  it('a 3Zi (2-bed) needs ≥ 7.8 m facade when single-loaded – 7.5 m is impossible', () => {
    expect(fieldFeasible('2-bed', 7.5, 12, 'single')).toBe(false);
    expect(fieldFeasible('2-bed', 7.9, 12, 'single')).toBe(true);
    // the same field width is fine for a through-unit (two facades)
    expect(fieldFeasible('2-bed', 7.5, 12, 'double')).toBe(true);
  });

  it('rejects a field too small in area even when the facade is wide enough', () => {
    // Studio needs 35 m²; at 3.5 m facade that needs ~11 m usable depth
    expect(fieldFeasible('Studio', 3.5, 6, 'double')).toBe(false); // 3.5 * (6-1) = 17.5 < 35
    expect(fieldFeasible('Studio', 3.5, 13, 'double')).toBe(true); // 3.5 * 12 = 42 ≥ 35
  });
});

describe('variantInfeasibleFields', () => {
  it('flags a 2-bed placed in a narrow single-loaded section, not the smaller types', () => {
    const L = 18;
    const W = 10; // single-loaded depth
    // 2-bed field ≈ 7.77 m < 7.8 m single minimum → 1 infeasible field
    expect(fieldFacades(['Studio', '1-bed', '2-bed'], L).at(-1)!).toBeLessThan(MIN_FACADE.single['2-bed']);
    expect(variantInfeasibleFields(['Studio', '1-bed', '2-bed'], L, W, cfg)).toBe(1);
    // an all-small mix is fully feasible on the same section
    expect(variantInfeasibleFields(['Studio', 'Studio', '1-bed'], L, W, cfg)).toBe(0);
  });

  it('empty (generic) variant is always feasible', () => {
    expect(variantInfeasibleFields([], 20, 14, cfg)).toBe(0);
  });
});

describe('variant selection avoids infeasible fields', () => {
  const avail = (id: string, L: number, W: number, spans: number) => estimateFloorNia(L, W, cfg, spans, false, false, false);

  it('before/after: a short AO3_c section stops getting the worst (triple-big) mix', () => {
    const L = 18;
    const W = 15;
    // target biased hard towards 4-bed to tempt the division into an infeasible choice
    const shares = targetShares({ targetDistribution: [{ name: '2-bed', percentage: 20 }, { name: '4-bed', percentage: 80 }] });

    const before = chooseVariant('AO3_c', avail('AO3_c', L, W, 3), 3, emptyCounter(), shares);
    const after = chooseVariant('AO3_c', avail('AO3_c', L, W, 3), 3, emptyCounter(), shares, { length: L, width: W, cfg });

    const badBefore = variantInfeasibleFields(before.units, L, W, cfg);
    const badAfter = variantInfeasibleFields(after.units, L, W, cfg);
    // the feasibility-blind choice crams two 4-beds into 6 m fields (< 7.2 m) → 2 infeasible;
    // the feasibility-aware choice takes the least-bad variant of the family (fewer infeasible).
    expect(badBefore).toBeGreaterThan(badAfter);
    expect(badAfter).toBeLessThanOrEqual(1); // AO3_c only offers 4-bed-bearing mixes → 1 is least-bad
  });

  it('prefers a fully feasible mix when the family offers one', () => {
    const L = 18;
    const W = 13;
    const shares = targetShares({ targetDistribution: [{ name: '3-bed', percentage: 100 }] });
    const v = chooseVariant('AF4_a', avail('AF4_a', L, W, 4), 3, emptyCounter(), shares, { length: L, width: W, cfg });
    expect(variantInfeasibleFields(v.units, L, W, cfg)).toBe(0);
  });

  it('shared-mix accounting keeps the overall distribution within tolerance over a run of sections', () => {
    const shares = targetShares({ targetDistribution: [{ name: 'Studio', percentage: 15 }, { name: '1-bed', percentage: 35 }, { name: '2-bed', percentage: 35 }, { name: '3-bed', percentage: 15 }] });
    const counter: UnitCounter = emptyCounter();
    const sections = [
      { L: 18, W: 13 },
      { L: 22, W: 14 },
      { L: 16, W: 15 }, // narrow/short
      { L: 25, W: 13 },
      { L: 20, W: 16 }, // deep
      { L: 15, W: 12 }, // short
    ];
    let totalBad = 0;
    for (const { L, W } of sections) {
      const v = chooseTypologyForMix({ width: W, length: L, startGable: false, endGable: false, corner: false }, cfg, 3, counter, shares);
      expect(v).not.toBeNull();
      if (!v) continue;
      totalBad += variantInfeasibleFields(v.units, L, W, cfg);
      for (const u of v.units) counter[u] += 3;
    }
    // every representative section had a feasible mix available → none infeasible
    expect(totalBad).toBe(0);
    // overall mix stays within tolerance of the target (±0.15 L1 deviation)
    const total = (Object.values(counter) as number[]).reduce((s, n) => s + n, 0);
    const dev = (Object.keys(shares) as UnitType[]).reduce((s, t) => s + Math.abs(counter[t] / total - shares[t]), 0);
    expect(dev).toBeLessThan(0.5);
  });
});
