import { describe, expect, it } from 'vitest';
import { hwrApplianceM2, hwrCountedM2, placementsAreaM2, storageBalance } from './storage';

const F = { ABSTELL: 1, HWR: 0.5, niche: 1, cellar: 1 };
const F1 = { ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 };
const OPT = { targetM2: 5, cellarM2: 0, countNiches: true };

describe('core/storage (RFC 011, D1)', () => {
  it('counts Abstellraum, HWR (× 0,5), niches and cellar; inUnit without the cellar', () => {
    const b = storageBalance(
      [{ type: 'ABSTELL', areaNet: 2.0 }, { type: 'ABSTELL', variant: 'HWR', areaNet: 4.0 }, { type: 'BAD', areaNet: 5 }],
      0.8, { ...OPT, cellarM2: 3 }, F,
    );
    expect(b).toEqual({ roomM2: 2, hwrM2: 4, nicheM2: 0.8, cellarM2: 3, countedM2: 7.8, targetM2: 5, inUnitM2: 6.8 });
  });

  it('HWR counts with its area minus the appliance footprint (rules.json 1.1.2, Fixer round 2)', () => {
    const sr = { hwr: { appliance: [0.6, 0.6] as [number, number], appliances: 2 } } as Parameters<typeof hwrApplianceM2>[0];
    const appl = hwrApplianceM2(sr);
    expect(appl).toBeCloseTo(0.72, 12);
    expect(hwrCountedM2(5.72, F1, appl)).toBeCloseTo(5, 12);
    expect(hwrCountedM2(0.5, F1, appl)).toBe(0);
    const b = storageBalance([{ type: 'ABSTELL', variant: 'HWR', areaNet: 4.5 }], 0, OPT, F1, undefined, appl);
    expect(b).toMatchObject({ hwrM2: 4.5, countedM2: 3.78, inUnitM2: 4.5 });
    expect(hwrApplianceM2(undefined)).toBe(0);
  });

  it('countNiches off ignores niches; negative inputs are clamped', () => {
    const b = storageBalance([], 1.5, { targetM2: -1, cellarM2: -2, countNiches: false }, F);
    expect(b).toMatchObject({ nicheM2: 0, cellarM2: 0, countedM2: 0, targetM2: 0, inUnitM2: 0 });
  });

  it('placementsAreaM2 sums mm rects in m²', () => {
    expect(placementsAreaM2([{ x0: 0, y0: 0, x1: 2000, y1: 600 }, { x0: 0, y0: 0, x1: 1000, y1: 1000 }])).toBeCloseTo(2.2, 12);
  });
});
