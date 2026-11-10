/** Phase B round 2 (D5 "Bad am Schacht"): access-end shaft plan and wet-led shaft plan (the shaft follows the bath). */
import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import type { GoldenId, Rect, RoomRect, Slot } from '@/model';
import { resolveBudget } from '@/core';
import { intersects } from '@/geom';
import { analysePlate } from './plate';
import { precheck } from './precheck';
import { partitionSkeleton } from './segmentDP';
import { planShafts, planShaftsAtWet } from './shafts';
import { enumerateSkeletons } from './skeleton';

function setup(id: GoldenId) {
  const input = makeGenInput(id, 'SN');
  const P = makeProfileView('SN');
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal'));
  // the first Zwei-/Dreispänner skeleton (the shaft plans of these tests were written for them; RFC 018 Vierspänner later)
  const sk = skeletons.find((s) => !Object.values(s.typologyByArm).includes('Vierspaenner'))!;
  const part = partitionSkeleton(sk, plate, P, input.mix, { K: 2, pass: 1 }).partitions[0]!;
  return { P, plate, sk, part };
}

const gap = (a: Rect, b: Rect) => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
const mainRect = (s: Slot): Rect => s.rects.reduce((m, q) => ((q.x1 - q.x0) * (q.y1 - q.y0) > (m.x1 - m.x0) * (m.y1 - m.y0) ? q : m));

/** a fake placed unit per slot: one 2,25 × 2,0 m bath in a corner of the slot's main rect, far from / at its shaft */
function placedWithBath(slots: readonly Slot[], at: (s: Slot) => Rect): { slotId: string; roomsLocal: RoomRect[] }[] {
  return slots.map((s) => ({ slotId: s.id, roomsLocal: [{ tag: 'b', type: 'BAD', rects: [at(s)] } as unknown as RoomRect] }));
}

describe('planShafts – access-end variant (Laubengang)', () => {
  it('G3: the access plan moves pair shafts to the gallery end of the party walls, the default plan is unchanged', () => {
    const { P, plate, sk, part } = setup('G3-LG-40x11');
    const def = planShafts(part, sk, plate, P);
    const acc = planShafts(part, sk, plate, P, 'access');
    expect(planShafts(part, sk, plate, P, 'default')).toEqual(def);
    expect(acc.id).not.toBe(def.id);
    const galleries = sk.circulation.filter((c) => c.kind === 'GALLERY').map((c) => c.rect);
    const near = (sp: typeof def) => sp.shafts.filter((s) => galleries.some((g) => gap(g, s.rect) <= 600)).length;
    expect(near(acc)).toBeGreaterThan(near(def));
    const served = new Set(acc.shafts.flatMap((s) => s.servesSlotIds));
    for (const s of part.slots) expect(served.has(s.id)).toBe(true);
    expect(acc.trace[0]!.params?.['access']).toBe(1);
  });
});

describe('planShaftsAtWet – the shaft follows the bath (D5)', () => {
  it('a bath away from every shaft gets its own shaft inside the bath; the plan still serves every slot', () => {
    const { P, plate, sk, part } = setup('G2-Z3-30x12.5');
    const base = planShafts(part, sk, plate, P);
    // bath in the corner of the main rect that is farthest from all base shafts
    const far = (s: Slot): Rect => {
      const r = mainRect(s);
      const cands: Rect[] = [
        { x0: r.x0, y0: r.y0, x1: r.x0 + 2250, y1: r.y0 + 2000 }, { x0: r.x1 - 2250, y0: r.y0, x1: r.x1, y1: r.y0 + 2000 },
        { x0: r.x0, y0: r.y1 - 2000, x1: r.x0 + 2250, y1: r.y1 }, { x0: r.x1 - 2250, y0: r.y1 - 2000, x1: r.x1, y1: r.y1 },
      ];
      return cands.sort((a, b) => Math.min(...base.shafts.map((h) => gap(b, h.rect))) - Math.min(...base.shafts.map((h) => gap(a, h.rect))))[0]!;
    };
    const placed = placedWithBath(part.slots, far);
    const wet = planShaftsAtWet(part, sk, base, placed);
    expect(wet).not.toBeNull();
    const sp = wet!;
    expect(sp.trace.at(-1)!.code).toBe('SHAFT_PLAN_WET');
    const served = new Set(sp.shafts.flatMap((s) => s.servesSlotIds));
    for (const s of part.slots) expect(served.has(s.id), s.id).toBe(true);
    for (const p of placed) {
      const bath = p.roomsLocal[0]!.rects[0]!;
      const own = sp.shafts.filter((s) => s.servesSlotIds.includes(p.slotId));
      expect(own.some((s) => gap(bath, s.rect) <= 250), `${p.slotId}: Bad am Schacht`).toBe(true);
    }
    // fresh shafts lie inside their slot, never in cores/circulation, never overlap each other
    const obs = [...sk.cores.map((c) => c.rect), ...sk.circulation.map((c) => c.rect)];
    for (const [i, s] of sp.shafts.entries()) {
      for (const o of obs) expect(intersects(o, s.rect)).toBe(false);
      for (const t of sp.shafts.slice(i + 1)) expect(intersects(t.rect, s.rect)).toBe(false);
    }
    // deterministic
    expect(planShaftsAtWet(part, sk, base, placed)).toEqual(sp);
  });

  it('null when every bath already touches a shaft of its slot', () => {
    const { P, plate, sk, part } = setup('G2-Z3-30x12.5');
    const base = planShafts(part, sk, plate, P);
    const atShaft = (s: Slot): Rect => {
      const sh = base.shafts.find((x) => x.servesSlotIds.includes(s.id))!.rect;
      return { x0: sh.x0 - 2000, y0: sh.y0, x1: sh.x0, y1: sh.y1 + 750 };
    };
    expect(planShaftsAtWet(part, sk, base, placedWithBath(part.slots, atShaft))).toBeNull();
  });
});
