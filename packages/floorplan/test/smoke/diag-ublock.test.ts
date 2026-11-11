// Diagnose U-Block (Nutzer 11.11.2026): Platte, Gelenke, Skelette. Nur mit DIAG=1.
import { describe, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockToGenInput, initData, rectifyBends, wingsOfBuilding } from '@/host';
import { libraryFor, newCaches, prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { resolveProjectOptions } from '@/core';
import { partitionSkeleton } from '@/gen/floor';
import { profileView } from '@/rules';

describe.runIf(process.env.DIAG)('diag U-Block', () => {
  it('lists plate and skeletons', () => {
    const ortho = [{ x: 54, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 27.2 }, { x: 54.2, y: 27.2 }];
    const real = [{ x: 26.782, y: -12.416 }, { x: -4.694, y: 31.436 }, { x: -26.783, y: 15.582 }, { x: 0.139, y: -31.436 }];
    const wing = process.env.B ? wingsOfBuilding(JSON.parse(readFileSync(process.env.B, 'utf8')))[Number(process.env.WING ?? 0)]!.geom : null;
    const wingRect = wing ? (rectifyBends(wing)?.block ?? wing) : null;
    const a = blockToGenInput(wingRect ?? { centerline: process.env.REAL ? real : ortho, width: 13, numberOfFloors: 5, firstFloorHeight: 3.5, floorHeight: 3.0 }, { state: 'SN', effort: 'fast', ...(process.env.MIX ? { mix: JSON.parse(process.env.MIX) } : {}) });
    if (!a.ok) throw new Error(a.reason_de);
    const p = prepare(a.input, initData(), 1);
    console.log('shape', p.plate.shapeClass, 'rectilinear', p.plate.isRectilinear, 'approx', a.approximated, 'outline', JSON.stringify(a.input.outline.outer.map((q) => [Math.round(q.x), Math.round(q.y)])));
    console.log('inner', JSON.stringify(p.plate.innerLocal.outer?.map((q) => [q.x, q.y]) ?? p.plate.innerLocal), 'residual', JSON.stringify(p.plate.residualLocal ?? null).slice(0, 300));
    console.log('pre', p.precheck.ok, p.rejections.slice(0, 4).map((r) => r.ruleId + ' ' + r.message_de).join(' | '));
    console.log('arms', p.plate.arms.map((x) => `${x.id} ${x.longAxis} L${x.length} D${x.depth}`).join(' | '));
    console.log('joints', p.plate.joints.map((j) => `${j.id} [${j.armIds}] ${JSON.stringify(j.rect)}`).join(' | '));
    console.log('skeletons', p.skeletons.map((s) => s.key.slice(0, 140)).join('\n  '));
    for (const sk of p.skeletons.filter((x) => x.key.startsWith('corner:')).slice(0, Number(process.env.NSK ?? 2))) {
    {
      console.log('SK', sk.key.slice(0, 90));
      const P = profileView(p.profile);
      const r = partitionSkeleton(sk, p.plate, P, a.input.mix, { K: 3, pass: 1, freeTypes: !!process.env.FREE });
      console.log('partitions', r.partitions.length, 'rej', r.rejections.slice(0, 5).map((x) => x.message_de).join(' | '));
      for (const [pi, part] of r.partitions.entries()) {
        const opts = resolveProjectOptions(a.input.options);
        const lib = libraryFor(initData(), p.profile, newCaches(), opts);
        const sp = planShafts(part, sk, p.plate, P);
        const ctxs = buildSlotContexts(part, sk, sp, p.plate, P.track('slotContext'), a.input.seed);
        for (const c of ctxs) {
          const slot = part.slots.find((x) => x.id === c.slotId)!;
          const res = deriveUnit(canonicalizeContext(c), activeLibrary(opts), lib, P, p.budget, opts);
          const xs = slot.rects.flatMap((q) => [q.x0, q.x1]), ys = slot.rects.flatMap((q) => [q.y0, q.y1]);
          if (res.derivations.length) continue;
          console.log('  part', pi, 'slot', slot.unitType, `${((Math.max(...xs) - Math.min(...xs)) / 1000).toFixed(1)}x${((Math.max(...ys) - Math.min(...ys)) / 1000).toFixed(1)}`, 'r' + slot.rects.length, 'derivs', res.derivations.length, res.derivations.length ? '' : res.rejections.slice(0, 2).map((x) => x.message_de.slice(0, 110)).join(' || '));
        }
      }
      }
    }
    console.log('rejections', p.rejections.filter((r) => /corner|Eckkern/i.test(r.key + r.message_de)).map((r) => r.message_de).join(' | '));
  });
});
