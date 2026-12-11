// Schacht wandert mit dem Bad (Nutzer 11.12.2026): Tausch Bad ↔ trockener Raum fern der Leitungen setzt shaft.move, der Schacht steht
// danach ganz im neuen Bad, die Zeichnung wandert über coreMoves mit.
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, dtoRoomOf } from './planEdit';
import { roomDragPlan, roomDragStep } from './planRoomDrag';
import { fixture } from './__fixtures__/fixture';
import { fpModelToBuilding, type FpVariant } from './floorPlanDto';
import { toLocal } from '@plotra/planedit/planWall';

const inRing = (p: readonly number[], ring: readonly (readonly number[])[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if (a[1]! > p[1]! !== b[1]! > p[1]! && p[0]! < ((b[0]! - a[0]!) * (p[1]! - a[1]!)) / (b[1]! - a[1]!) + a[0]!) c = !c; } return c; };

it('Bad tauschen: der Schacht wandert ins neue Bad', () => {
  const v848 = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-848a-diele-flur.json', import.meta.url), 'utf8')).base as FpVariant;
  let moved = 0, swaps = 0;
  for (const [name, base] of [['848a', v848], ['stichflur', fixture('planModel-neustadt-stichflur')], ['hochhaus', fixture('planModel-hochhaus-punkthaus')]] as const) {
    const res = applyPlanOps(base, []);
    for (const part of res.parts ?? []) for (const S of part.rooms.filter((r) => r.type === 'BAD')) {
      const plan = roomDragPlan(base, [], part, res.variant.units, S.id);
      for (const c of plan.candidates.filter((x) => x.kind === 'swap' && x.notes.includes('shaft'))) {
        swaps++;
        const st = roomDragStep(base, [], part, res.variant.units, plan, c, (k, i) => `n${k[0]}${i}`);
        if (!st.shafts) continue;
        moved++;
        const r = applyPlanOps(base, st.ops.map((o) => ({ ...o, group: 'g1:roomswap' })));
        expect(r.skipped, `${name} ${S.id} ↔ ${c.target}`).toBe(0);
        const p = r.parts!.find((q) => q.rooms.some((x) => x.id === c.target))!;
        const poly = dtoRoomOf(r.variant, p, c.target)!.room.polygon.map((q) => toLocal(p.frame, q));
        const sh = st.ops.filter((o) => o.op === 'shaft.move');
        for (const o of sh) if (o.op === 'shaft.move') {
          const c1 = [o.p[0] + o.d[0], o.p[1] + o.d[1]];
          expect(inRing(c1, poly), `${name} Schacht im neuen Bad`).toBe(true);
          expect(p.keepOut!.some((k) => inRing(c1, k))).toBe(true);
        }
        expect(p.coreMoves?.length).toBeGreaterThanOrEqual(sh.length);
        // Schächte der Variante (Quelle für EG und UG) an der neuen Stelle
        for (const o of sh) if (o.op === 'shaft.move') {
          const b = fpModelToBuilding(p.frame, [o.p[0] + o.d[0], o.p[1] + o.d[1]]), b0 = fpModelToBuilding(p.frame, o.p);
          expect(r.variant.shafts.some((q) => inRing([b.x, b.y], q.map((x) => [x.x, x.y]))), `${name} shafts`).toBe(true);
          expect(r.variant.shafts.some((q) => inRing([b0.x, b0.y], q.map((x) => [x.x, x.y])))).toBe(false);
        }
      }
    }
  }
  console.log('Tausche fern der Leitungen', swaps, 'Schacht gewandert', moved);
  expect(moved).toBeGreaterThan(0);
}, 600000);
