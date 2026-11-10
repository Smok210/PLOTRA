/**
 * S1–S6 on all golden plates (module-contracts §8: skeleton keys and slot counts per fixture) with the geometric
 * invariants the downstream stages rely on: no overlap, full coverage of the inner face, entries at circulation,
 * 125-mm grid (absolute, or relative to an inner face – the 350-mm outer wall puts the inner face off-grid, see
 * test/fixtures/builders), deterministic output.
 */
import { describe, expect, it } from 'vitest';
import { GOLDEN_IDS, makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { GRID_MM, type Rect, type StateId } from '@/model';
import { resolveBudget } from '@/core';
import { areaMm2, intersection, overlapsAny, polygonArea } from '@/geom';
import {
  analysePlate, buildSlotContexts, enumerateSkeletons, partitionSkeleton, planShafts, precheck,
} from '.';
import { entryMin } from './util';

function runFloor(id: (typeof GOLDEN_IDS)[number], state: StateId) {
  const input = makeGenInput(id, state);
  const P = makeProfileView(state);
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const { skeletons, rejections } = enumerateSkeletons(plate, pre, P, input, resolveBudget(input.effort));
  const out = skeletons.map((sk) => {
    const { partitions } = partitionSkeleton(sk, plate, P, input.mix, { K: 3, pass: 1 });
    return {
      sk,
      parts: partitions.map((part) => {
        const sp = planShafts(part, sk, plate, P);
        return { part, sp, ctxs: buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed) };
      }),
    };
  });
  return { input, P, plate, pre, skeletons, rejections, out };
}

describe('gen/floor on the golden plates', () => {
  for (const id of GOLDEN_IDS) {
    for (const state of ['SN', 'BY'] as const) {
      it(`${id} ${state}`, () => {
        const r = runFloor(id, state);
        if (id === 'G6-IMPOSSIBLE') {
          expect(r.pre.ok).toBe(false);
          expect(r.skeletons).toEqual([]);
          return;
        }
        expect(r.pre.ok).toBe(true);
        expect(r.skeletons.length).toBeGreaterThan(0);
        const innerArea = polygonArea(r.plate.innerLocal);
        // grid: multiples of 125 in LOCAL or on the 125 raster of an inner face (outer wall 350 ⇒ inner face off-grid)
        const mod = (v: number) => ((v % GRID_MM) + GRID_MM) % GRID_MM;
        const innerXs = new Set(r.plate.innerLocal.outer.map((p) => mod(p.x)));
        const innerYs = new Set(r.plate.innerLocal.outer.map((p) => mod(p.y)));
        const eMin = entryMin(r.P);
        let partitions = 0;
        // Phase C: a skeleton whose slots cannot hold the room programme of any mix type (net-area bands) has no
        // partition – every plate keeps at least one skeleton with partitions
        expect(r.out.some((x) => x.parts.length > 0), 'no skeleton with a partition').toBe(true);
        for (const { sk, parts } of r.out) {
          for (const { part, sp, ctxs } of parts) {
            partitions++;
            const slotRects = part.slots.flatMap((s) => s.rects);
            // an open Außentreppe stands outside the outline (RFC 018 §4.6)
            // RFC 023: the stair tower in front of a deep gallery stands outside the outline – only its part inside counts
            const xs = r.plate.innerLocal.outer.map((p) => p.x);
            const ys = r.plate.innerLocal.outer.map((p) => p.y);
            const ib: Rect = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
            const inside = (x: Rect): Rect | null => intersection(x, ib);
            const all: Rect[] = [
              ...slotRects,
              ...sk.cores.filter((c) => c.baustein.kind !== 'stairOutside').map((c) => inside(c.rect)).filter((x): x is Rect => x !== null),
              ...sk.circulation.filter((c) => c.kind === 'GALLERY').map((c) => c.rect),
            ];
            expect(overlapsAny(all)).toBe(false);
            expect(all.reduce((s, x) => s + areaMm2(x), 0)).toBe(innerArea);
            for (const x of slotRects) {
              for (const v of [x.x0, x.x1]) expect(mod(v) === 0 || innerXs.has(mod(v))).toBe(true);
              for (const v of [x.y0, x.y1]) expect(mod(v) === 0 || innerYs.has(mod(v))).toBe(true);
            }
            for (const s of part.slots) {
              expect(s.entry.interval.hi - s.entry.interval.lo).toBeGreaterThanOrEqual(eMin);
              expect(s.areaBand[0]).toBeLessThanOrEqual(s.areaBand[1]);
              expect(s.facadeIds.length).toBeGreaterThan(0);
            }
            // single-aspect units have ≤ 2 rooms (A-05/D-04)
            for (const s of part.slots) if (s.kind === 'single') expect(['1Zi', '2Zi']).toContain(s.unitType);
            expect(ctxs.map((c) => c.slotId)).toEqual(part.slots.map((s) => s.id));
            expect(sp.shafts.length).toBeGreaterThan(0);
          }
        }
        expect(partitions).toBeGreaterThan(0);
        // determinism
        expect(runFloor(id, state).out.map((o) => o.parts.map((p) => p.ctxs.map((c) => c.cacheKey)))).toEqual(r.out.map((o) => o.parts.map((p) => p.ctxs.map((c) => c.cacheKey))));
      });
    }
  }

  it('golden expectations on skeleton level', () => {
    const g1 = runFloor('G1-Z2-25x13', 'SN');
    const t1 = new Set(g1.skeletons.flatMap((s) => Object.values(s.typologyByArm)));
    // RFC 023: the deep Laubengang is enumerated on 12,3 m too (behind the Spänner in the bound)
    expect(t1).toEqual(new Set(['Laubengang', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner']));
    expect(g1.skeletons.filter((s) => s.typologyByArm['arm:0'] === 'Zweispaenner').every((s) => s.cores.every((c) => c.position === 'facadeNorth' || c.position === 'facadeOther'))).toBe(true);
    // mirrored halves ⇒ cache hits over the partitions of the G1 skeletons
    const keys = g1.out.flatMap((o) => o.parts.flatMap((p) => p.ctxs.map((c) => c.cacheKey)));
    expect(new Set(keys).size).toBeLessThan(keys.length);

    const g2 = runFloor('G2-Z3-30x12.5', 'SN');
    const z3 = g2.out.find((o) => o.sk.key.startsWith('Dreispaenner|facadeNorth|'))!;
    const mid = z3.parts[0]!.part.slots.find((s) => s.kind === 'single')!;
    expect(['1Zi', '2Zi']).toContain(mid.unitType);
    expect(g2.plate.facades.filter((f) => mid.facadeIds.includes(f.id)).map((f) => f.sector)).toEqual(['S']);

    const g3sn = runFloor('G3-LG-40x11', 'SN');
    const g3by = runFloor('G3-LG-40x11', 'BY');
    // 15-m gallery limit only towards a Sicherheitstreppenraum (RFC 008) ⇒ 1-core Laubengang in both states
    expect(g3sn.skeletons.some((s) => s.cores.length === 1)).toBe(true);
    expect(g3by.skeletons.some((s) => s.cores.length === 1)).toBe(true);

    const g4 = runFloor('G4-L-30x32.5', 'SN');
    expect(g4.out.some((o) => o.parts.some((p) => p.part.slots.some((s) => s.kind === 'corner')))).toBe(true);

    const g5 = runFloor('G5-PH-22x22', 'SN');
    expect(g5.out[0]!.parts[0]!.part.slots).toHaveLength(4);
  });
});

describe('gen/floor with the real profile resolver (rules.resolveProfileForInput)', () => {
  it('S1–S6 run on all golden plates with A2 profiles', async () => {
    const { loadBundledData, profileView, resolveProfileForInput } = await import('@/rules');
    const init = loadBundledData();
    for (const id of GOLDEN_IDS) {
      for (const state of ['SN', 'BY'] as const) {
        const input = makeGenInput(id, state);
        const P = profileView(resolveProfileForInput(init, input));
        const plate = analysePlate(input, P);
        const pre = precheck(plate, input, P);
        expect(pre.ok).toBe(id !== 'G6-IMPOSSIBLE');
        const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget(input.effort));
        if (id !== 'G6-IMPOSSIBLE') expect(skeletons.length).toBeGreaterThan(0);
        let withParts = 0;
        for (const sk of skeletons.slice(0, 3)) {
          const { partitions, rejections } = partitionSkeleton(sk, plate, P, input.mix, { K: 2, pass: 1 });
          // Phase C: none only with the DP's A-04 explanation (slots too small for the mix types)
          if (!partitions.length) expect(rejections.map((x) => x.ruleId), `${id} ${state} ${sk.key}`).toContain('A-04');
          else withParts++;
          for (const part of partitions) {
            const sp = planShafts(part, sk, plate, P);
            const ctxs = buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed);
            expect(ctxs).toHaveLength(part.slots.length);
          }
        }
        if (id !== 'G6-IMPOSSIBLE') expect(withParts, `${id} ${state}`).toBeGreaterThan(0);
      }
    }
    // G1 SN: same funding warning with the real resolver
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    const P = profileView(resolveProfileForInput(init, input));
    const pre = precheck(analysePlate(input, P), input, P);
    expect(pre.warnings.some((f) => f.ruleId === 'FOE-FLAECHE')).toBe(true);
    expect(pre.suggestedTypologies).toContain('Dreispaenner');
  });
});
