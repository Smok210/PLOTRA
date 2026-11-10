import { describe, expect, it } from 'vitest';
import { getVariants, mixCompliance, optimizeUnitMix } from '../src/index.js';
import type { Building, DetailedDetailing } from '../src/types.js';
import { rect, run } from './helpers.js';

/** unit counts from the blocks (variant units × apartment floors) */
function counts(buildings: Building[]) {
  const c: Record<string, number> = {};
  for (const b of buildings) {
    if (b.detailing.type !== 'detailed') continue;
    for (const bl of (b.detailing as DetailedDetailing).blocks) {
      const v = getVariants(bl.typologyId).find((x) => x.variantId === bl.variantId);
      const floors = bl.floorFunctionIds.slice(0, bl.numberOfFloors).filter((f) => f !== 'commercial').length;
      for (const u of v?.units ?? []) c[u] = (c[u] ?? 0) + floors;
    }
  }
  return c;
}

describe('unit mix compliance and optimiser', () => {
  it('compliance is the overlap of target and actual shares', () => {
    const target = { targetDistribution: [{ name: 'Studio', percentage: 20 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 30 }, { name: '3-bed', percentage: 10 }] };
    // example: actual 0 / 36 / 50 / 14 % → 0 + 36 + 30 + 10 = 76 %
    expect(mixCompliance({ Studio: 0, '1-bed': 36, '2-bed': 50, '3-bed': 14 }, target)).toBeCloseTo(0.76, 6);
    expect(mixCompliance({ Studio: 20, '1-bed': 40, '2-bed': 30, '3-bed': 10 }, target)).toBeCloseTo(1, 6);
  });

  it('moves a generated scenario towards a skewed target without breaking the buildings', () => {
    const r = run(rect(110, 70), { targetFloorAreaRatio: 1.6 });
    const target = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 10 }, { name: '2-bed', percentage: 20 }, { name: '3-bed', percentage: 40 }, { name: '4-bed', percentage: 30 }] };
    const before = mixCompliance(counts(r.buildings), target);
    const res = optimizeUnitMix({ buildings: r.buildings, targetUnitDistribution: target });
    expect(res.success).toBe(true);
    expect(res.complianceBefore).toBeCloseTo(before, 6);
    expect(res.complianceAfter).toBeGreaterThan(before + 0.05);
    // the reported value matches the re-planned buildings
    expect(mixCompliance(counts(res.plotraObjects), target)).toBeCloseTo(res.complianceAfter, 6);
    // same buildings, ids kept, every block still has unit meshes
    expect(res.plotraObjects.map((b) => b.id)).toEqual(r.buildings.map((b) => b.id));
    for (const b of res.plotraObjects) expect((b.detailing as DetailedDetailing).meshDatas?.some((m) => m.properties.type === 'apartment')).toBe(true);
    // optimising again changes nothing (local optimum)
    const again = optimizeUnitMix({ buildings: res.plotraObjects, targetUnitDistribution: target });
    expect(again.changedBlocks).toBe(0);
  });
});
