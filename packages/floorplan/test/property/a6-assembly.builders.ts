/**
 * Test builder of A6 (owner A6; used by src/gen/assemble and src/gen/detail tests): FloorAssembly inputs for the Z2 fixture of test/fixtures/builders.ts –
 * two mirrored 3Zi slots (U1 left, U2 mirrored at x = 12 500), one unit shaft per slot.
 */
import type { DeriveResult, LibraryCertification, ShaftPlan, Slot, SlotContext, SlotPartition, Transform2, UnitTypeKey } from '@/model';
import { applyD4Rect, axisPositions, composeT } from '@/geom';
import {
  makeCertifiedInstance3Zi, makeDerivation3Zi, makePlate25x13, makeSkeletonZ2, makeSlotContext3Zi,
} from '../fixtures/builders';
import type { DerivedSlot } from '@/gen/assemble';

export const U1_TO_FLOOR: Transform2 = { d4: 0, tx: 350, ty: 350 };
export const MIRROR_U2: Transform2 = { d4: 4, tx: 25000, ty: 0 };
const SHAFT_SL = { x0: 9150, y0: 4250, x1: 9750, y1: 6700 };

export function z2Contexts(): SlotContext[] {
  const c1 = makeSlotContext3Zi();
  const c2: SlotContext = { ...structuredClone(c1), slotId: 'slot:1', toFloor: composeT(MIRROR_U2, U1_TO_FLOOR) };
  return [c1, c2];
}

export function z2Slots(): Slot[] {
  const ctxs = z2Contexts();
  return ctxs.map((c, i) => {
    const main = applyD4Rect(c.toFloor, { x0: 0, y0: 0, x1: 10800, y1: 12300 });
    const annex = applyD4Rect(c.toFloor, { x0: 10800, y0: 0, x1: 12150, y1: 7300 });
    const s: Slot = {
      id: c.slotId,
      index: i,
      armId: 'arm:0',
      unitType: '3Zi',
      kind: 'dual',
      rects: [main, annex],
      bbox: applyD4Rect(c.toFloor, c.box),
      entry: { ...c.entry, local: { a: { x: 0, y: 0 }, b: { x: 0, y: 0 } } },
      facadeIds: ['fac:0', 'fac:2'],
      partyNeighbourSlotIds: [i === 0 ? 'slot:1' : 'slot:0'],
      targetArea: 72,
      areaBand: [65, 75],
      areaEstimate: 72,
    };
    if (i === 1) s.mirrorOfSlotId = 'slot:0';
    return s;
  });
}

export function z2Partition(): SlotPartition {
  return { id: 'part:0', skeletonId: makeSkeletonZ2().id, pass: 1, kNet: {}, slots: z2Slots(), mixCounts: { '3Zi': 2 }, cost: 0, costTerms: {}, trace: [] };
}

export function z2ShaftPlan(): ShaftPlan {
  const ctxs = z2Contexts();
  return {
    id: 'shp:0',
    partitionId: 'part:0',
    shafts: ctxs.map((c, i) => ({ id: `shaft:unit:${i}`, rect: applyD4Rect(c.toFloor, SHAFT_SL), kind: 'unit' as const, servesSlotIds: [c.slotId], stackKey: `stack:${i}` })),
    facadeAxisGrid: { 'arm:0': axisPositions(350, 24650, 0, 1250) },
    axisPhase: { 'arm:0': 0 },
    trace: [],
  };
}

export function z2Derived(): DerivedSlot[] {
  const der = makeDerivation3Zi();
  const result: DeriveResult = { derivations: [der], rejections: [], stats: { expansions: 1, memoHits: 0, patternsTried: 1, repairNodes: 1, budgetExhausted: false } };
  return z2Contexts().map((ctx) => ({ ctx, result: structuredClone(result) }));
}

export function z2Cert(): LibraryCertification {
  const inst = makeCertifiedInstance3Zi();
  const byType = { '1Zi': [], '2Zi': [], '3Zi': [inst], '4Zi': [], '5Zi': [] } as Record<UnitTypeKey, (typeof inst)[]>;
  return { profileHash: inst.profileHash, instancesByType: byType, bindings: [], coverage: [], errors: [] };
}

export { makePlate25x13, makeSkeletonZ2 };
