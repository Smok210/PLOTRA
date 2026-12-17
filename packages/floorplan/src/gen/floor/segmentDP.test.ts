import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import type { GoldenId, Mm, StateId, UnitTypeKey } from '@/model';
import { resolveBudget } from '@/core';
import { analysePlate } from './plate';
import { precheck } from './precheck';
import { buildLayout } from './layout';
import { calibrateKNet, DEFAULT_KNET, NET_HARD_UNDER, NET_PER_AXIS, netBandOf, partitionCost, partitionSkeleton } from './segmentDP';
import { enumerateSkeletons } from './skeleton';

function setup(id: GoldenId, state: StateId = 'SN') {
  // Aufzugsregel aus (Büro: Aufzug ab 4 Geschossen): die Tests prüfen die Skelette ohne Aufzug (Schlüssel …|stair2|…)
  const input = { ...makeGenInput(id, state), options: { liftFromStoreys: null } };
  const P = makeProfileView(state);
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal'));
  return { input, P, plate, skeletons };
}

describe('partitionSkeleton', () => {
  it('G1 Z2: two dual slots, full coverage of the arm minus core, entries at the landing', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    const sk = skeletons.find((s) => s.key === 'Zweispaenner|facadeNorth|stair2|splitBoth')!;
    const { partitions } = partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 });
    expect(partitions.length).toBeGreaterThan(0);
    expect(partitions.length).toBeLessThanOrEqual(6);
    const p = partitions[0]!;
    expect(p.slots).toHaveLength(2);
    expect(p.pass).toBe(1);
    expect(p.kNet['Zweispaenner|3Zi']).toBe(DEFAULT_KNET.Zweispaenner);
    const [u0, u1] = p.slots;
    expect(u0!.rects).toEqual([{ x0: 350, y0: 350, x1: 11125, y1: 12650 }, { x0: 11125, y0: 350, x1: 12500, y1: 7650 }]);
    expect(u0!.entry.side).toBe('E');
    expect(u0!.entry.from).toBe('circ:landing:0');
    expect(u0!.entry.interval.hi - u0!.entry.interval.lo).toBe(1500);
    expect(u1!.entry.side).toBe('W');
    expect(u0!.partyNeighbourSlotIds).toEqual([u1!.id]);
    expect(u0!.facadeIds).toEqual(['fac:0', 'fac:2', 'fac:3']);
    expect(u0!.areaEstimate).toBeGreaterThan(105);
    // mirrored halves are detected when the types agree
    const same = partitions.find((q) => q.slots[0]!.unitType === q.slots[1]!.unitType)!;
    expect(same.slots[1]!.mirrorOfSlotId).toBe(same.slots[0]!.id);
    expect(p.trace[0]!.code).toBe('PARTITION');
  });

  it('G1 Z3: middle unit single-aspect with ≤ 2 rooms (A-05)', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    const sk = skeletons.find((s) => s.key === 'Dreispaenner|facadeNorth|stair2|middleUnit')!;
    const { partitions } = partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 });
    for (const p of partitions) {
      expect(p.slots.map((s) => s.kind)).toEqual(['dual', 'single', 'dual']);
      expect(['1Zi', '2Zi']).toContain(p.slots[1]!.unitType);
      expect(p.slots[1]!.facadeIds).toEqual(['fac:0']); // south only
    }
  });

  it('DP is optimal: brute force over all walls × types for a 2-core Zweispänner (4 slots)', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    const sk = skeletons.find((s) => s.key === 'Zweispaenner|facadeNorth,facadeNorth|stair2,stair2|splitBoth,splitBoth')!;
    const o = { K: 1, pass: 1 as const };
    const best = partitionSkeleton(sk, plate, P, input.mix, o).partitions[0]!;
    const layout = buildLayout(sk, plate, P);
    expect(layout.steps.map((s) => s.type)).toEqual(['one', 'one', 'one', 'one']);
    const wallsPerStep = layout.steps.map((s) => (s.type === 'one' ? s.walls : []));
    const types: UnitTypeKey[] = ['3Zi', '4Zi'];
    let bf = Infinity;
    let evaluated = 0;
    const rec = (i: number, acc: { xr: Mm; type: UnitTypeKey }[]) => {
      if (i === wallsPerStep.length) {
        const c = partitionCost(sk, plate, P, input.mix, o, acc);
        if (c !== null) {
          evaluated++;
          bf = Math.min(bf, c);
        }
        return;
      }
      for (const xr of wallsPerStep[i]!) for (const t of types) rec(i + 1, [...acc, { xr, type: t }]);
    };
    rec(0, []);
    // Phase C: 4 Zi is no longer assignable to the 6-m slots of this skeleton (net area below the 4-Zi programme minimum)
    expect(evaluated).toBeGreaterThanOrEqual(5);
    expect(best.cost).toBe(bf);
    // and the DP's own choice evaluates to its cost
    const choice = best.slots.map((s, i) => ({ xr: i === 1 ? s.rects.reduce((m, r) => Math.max(m, r.x1), 0) : wallsPerStep[i]![0]!, type: s.unitType }));
    expect(partitionCost(sk, plate, P, input.mix, o, choice)).toBe(best.cost);
  });

  it('G3 Laubengang: variable slot counts, every unit at the gallery', () => {
    const { input, P, plate, skeletons } = setup('G3-LG-40x11', 'BY');
    for (const sk of skeletons.slice(0, 3)) {
      const { partitions } = partitionSkeleton(sk, plate, P, input.mix, { K: 3, pass: 1 });
      expect(partitions.length).toBeGreaterThan(0);
      for (const p of partitions) {
        expect(p.slots.length).toBeGreaterThanOrEqual(4);
        for (const s of p.slots) expect(sk.circulation.find((c) => c.id === s.entry.from)).toBeDefined();
      }
    }
  });

  it('pass 2 uses the calibrated k_net', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    const sk = skeletons[0]!;
    const k = { 'Dreispaenner|3Zi': 0.7, 'Dreispaenner|4Zi': 0.7, 'Zweispaenner|3Zi': 0.7, 'Zweispaenner|4Zi': 0.7 };
    const p2 = partitionSkeleton(sk, plate, P, input.mix, { K: 2, pass: 2, kNet: k }).partitions[0]!;
    expect(p2.pass).toBe(2);
    expect(p2.trace[0]!.code).toBe('PARTITION_PASS2');
    const typ = sk.typologyByArm['arm:0']!;
    expect(p2.kNet[`${typ}|3Zi`]).toBe(0.7);
  });

  // Nutzer 05.11.2026: „Nur-5-Zi-Wohnungen sollten auch nur erzeugt werden, wenn explizit durch den Mix verlangt.
  // Regulär wäre ein Drei- oder Vierspänner immer vorzuziehen.“
  it('G1 Z2: 5 Zi only when the mix names them – not in the free pass, not from the kind fallback', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    // any core kind (with the office lift rule the core is stair2+lift from 4 storeys)
    const sk = skeletons.find((s) => /^Zweispaenner\|facadeNorth\|[^|]+\|splitBoth$/.test(s.key))!;
    expect(sk, 'Zweispänner-Skelett').toBeDefined();
    const types = (mix: typeof input.mix, freeTypes: boolean): UnitTypeKey[] =>
      partitionSkeleton(sk, plate, P, mix, { K: 6, pass: 1, freeTypes }).partitions.flatMap((p) => p.slots.map((x) => x.unitType));
    // mix 3 + 4 Zi: the free pass offers 2–4 Zi, never 5 Zi
    expect(types(input.mix, true)).not.toContain('5Zi');
    expect(types(input.mix, false)).not.toContain('5Zi');
    // kind fallback (no mix type fits the slot kind): still no 5 Zi
    expect(types([{ unitType: '1Zi', share: 1 }], false)).not.toContain('5Zi');
    // an explicit 5-Zi mix gets 5-Zi slots
    expect(types([{ unitType: '5Zi', share: 1 }], false)).toContain('5Zi');
  });
});

describe('calibrateKNet', () => {
  it('median per typology|type', () => {
    const k = calibrateKNet([
      { typology: 'Zweispaenner', unitType: '3Zi', axisAreaM2: 100, woflvM2: 80 },
      { typology: 'Zweispaenner', unitType: '3Zi', axisAreaM2: 100, woflvM2: 90 },
      { typology: 'Zweispaenner', unitType: '3Zi', axisAreaM2: 100, woflvM2: 70 },
      { typology: 'Zweispaenner', unitType: '4Zi', axisAreaM2: 100, woflvM2: 80 },
      { typology: 'Zweispaenner', unitType: '4Zi', axisAreaM2: 100, woflvM2: 84 },
      { typology: 'Dreispaenner', unitType: '2Zi', axisAreaM2: 0, woflvM2: 50 },
    ]);
    expect(k).toEqual({ 'Zweispaenner|3Zi': 0.8, 'Zweispaenner|4Zi': 0.82 });
  });
});

describe('Phase C: net-area bands of the Segment-DP', () => {
  it('net targets from the DE-scaled priors grow with the room count (≈ 70 / 83 / 94 m²)', () => {
    const P = makeProfileView('SN');
    const b3 = netBandOf('3Zi', P);
    const b4 = netBandOf('4Zi', P);
    const b5 = netBandOf('5Zi', P);
    expect(b3.target).toBeGreaterThan(60);
    expect(b3.target).toBeLessThan(80);
    expect(b4.target).toBeGreaterThan(b3.target + 8);
    expect(b5.target).toBeGreaterThan(b4.target + 5);
    expect(b4.hardMin).toBeCloseTo(b4.target * NET_HARD_UNDER, 6);
    expect(b4.lo).toBeLessThan(b4.target);
    expect(b4.hi).toBeGreaterThan(b4.target);
  });

  it('no slot gets a type whose room programme does not fit its net area', () => {
    const { input, P, plate, skeletons } = setup('G1-Z2-25x13');
    for (const sk of skeletons) {
      for (const p of partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 }).partitions) {
        for (const s of p.slots) {
          const axis = s.rects.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / 1e6;
          expect(NET_PER_AXIS * axis).toBeGreaterThanOrEqual(netBandOf(s.unitType, P).hardMin - 1e-9);
        }
      }
    }
  });

  it('a 4-Zi-only mix: 4 Zi only where the slot holds the 4-Zi programme (narrow slots get no partition)', () => {
    const { P, plate, skeletons } = setup('G1-Z2-25x13');
    const mix = [{ unitType: '4Zi' as const, share: 1 }];
    let any4 = false;
    for (const sk of skeletons) {
      for (const p of partitionSkeleton(sk, plate, P, mix, { K: 6, pass: 1 }).partitions) {
        for (const s of p.slots.filter((x) => x.unitType === '4Zi')) {
          any4 = true;
          const axis = s.rects.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / 1e6;
          expect(NET_PER_AXIS * axis).toBeGreaterThanOrEqual(netBandOf('4Zi', P).hardMin);
        }
      }
    }
    expect(any4).toBe(true);
  });
});

describe('fewestRects (Staffelecke 17.12.2026: L-Wohnung aus drei Kacheln)', () => {
  it('ein L aus drei Kacheln sind zwei Rechtecke', async () => {
    const { fewestRects } = await import('./segmentDP');
    const r = fewestRects([
      { x0: 4125, y0: 10500, x1: 16375, y1: 14000 },
      { x0: 125, y0: 4250, x1: 4125, y1: 14000 },
      { x0: 4125, y0: 4250, x1: 9625, y1: 10500 },
    ]);
    expect(r).toHaveLength(2);
    const area = r.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
    expect(area).toBe(12250 * 3500 + 4000 * 9750 + 5500 * 6250);
  });
});
