import { describe, expect, it } from 'vitest';
import type { DeriveResult, UnitDerivation } from '@/model';
import { resolveBudget } from '@/core';
import { makeDerivation3Zi, makeProfileView } from '../../../test/fixtures/builders';
import { assembleFloor, pairTerms, pairTermValue, toFloorFrame } from './index';
import { makePlate25x13, makeSkeletonZ2, z2Contexts, z2Derived, z2Partition, z2ShaftPlan } from '../../../test/property/a6-assembly.builders';

describe('toFloorFrame', () => {
  it('maps the canonical derivation of U1 back to LOCAL (translation by the inner face)', () => {
    const [c1] = z2Contexts();
    const rooms = toFloorFrame(makeDerivation3Zi(), c1!);
    const w = rooms.find((r) => r.tag === 'w')!;
    expect(w.rects).toEqual([{ x0: 350, y0: 350, x1: 6600, y1: 7050 }]);
    const d = rooms.find((r) => r.tag === 'd')!;
    expect(d.rects.every((r) => r.x0 >= 350 && r.x1 <= 12500)).toBe(true);
  });

  it('mirrors U2 at x = 12 500', () => {
    const [c1, c2] = z2Contexts();
    const a = toFloorFrame(makeDerivation3Zi(), c1!);
    const b = toFloorFrame(makeDerivation3Zi(), c2!);
    const wa = a.find((r) => r.tag === 'w')!.rects[0]!;
    const wb = b.find((r) => r.tag === 'w')!.rects[0]!;
    expect(wb).toEqual({ x0: 25000 - wa.x1, y0: wa.y0, x1: 25000 - wa.x0, y1: wa.y1 });
  });
});

describe('assembleFloor', () => {
  const P = makeProfileView('SN');
  const budget = resolveBudget('normal');

  it('combines the derivations of both slots and rewards mirror coherence', () => {
    const asms = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), z2Derived(), P, budget);
    expect(asms).toHaveLength(1);
    const a = asms[0]!;
    expect(a.placed.map((p) => p.slotId)).toEqual(['slot:0', 'slot:1']);
    expect(a.placed[1]!.mirrored).toBe(true);
    expect(a.pairTerms.mirrorCoherence).toBe(1);
    expect(a.trace[0]!.code).toBe('FLOOR_BEAM');
    for (const k of Object.keys(a.pairTerms)) {
      const v = a.pairTerms[k as keyof typeof a.pairTerms]!;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('keeps ≤ floorBeam assemblies, best first, deterministic', () => {
    const base = makeDerivation3Zi();
    const alt = (i: number, cost: number): UnitDerivation => ({ ...structuredClone(base), id: `${base.id}:alt${i}`, cost });
    const derived = z2Derived().map((d) => {
      const result: DeriveResult = { ...d.result, derivations: [alt(2, 0.9), base, alt(1, 0.5), alt(3, 0.95)] };
      return { ...d, result };
    });
    const b2 = { ...budget, floorBeam: 2 };
    const r1 = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), derived, P, b2);
    const r2 = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), [...derived].reverse(), P, b2);
    expect(r1).toHaveLength(2);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    // top-3 only: alt3 (highest cost) never used
    for (const a of r1) for (const p of a.placed) expect(p.derivation.id.endsWith('alt3')).toBe(false);
    // best = cheapest pair with identical derivations (mirror coherence)
    expect(r1[0]!.placed[0]!.derivation.id).toBe(base.id);
    expect(r1[0]!.placed[1]!.derivation.id).toBe(base.id);
  });

  it('returns [] when a slot has no derivation', () => {
    const derived = z2Derived();
    derived[1] = { ...derived[1]!, result: { ...derived[1]!.result, derivations: [] } };
    expect(assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), derived, P, budget)).toEqual([]);
  });
});

describe('pairTerms', () => {
  it('weights terms with the beam weights', () => {
    expect(pairTermValue({ sharedShaft: 1, acousticForeign: 1, bedroomCore: 1, windowAxis: 1, freisitzStack: 1, mirrorCoherence: 1 })).toBeCloseTo(0.05 - 0.08 - 0.1 + 0.02 + 0.02 + 0.03, 9);
  });

  it('detects bedrooms at the stair core', () => {
    const ctxs = z2Contexts();
    const der = makeDerivation3Zi();
    const placed = ctxs.map((c) => ({ slotId: c.slotId, derivation: der, roomsLocal: toFloorFrame(der, c), mirrored: c.slotId === 'slot:1' }));
    const pt = pairTerms(placed, z2ShaftPlan(), makeSkeletonZ2(), ctxs);
    // the fixture has the Abstellraum at the core, the bedrooms at the facades ⇒ no core conflict
    expect(pt.bedroomCore).toBe(0);
    expect(pt.freisitzStack).toBe(1);
    expect(pt.sharedShaft).toBe(0);
  });
});
