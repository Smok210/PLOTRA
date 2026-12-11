import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { stripAbsorbPlan } from '@plotra/planedit/planStripAbsorb';
import { wallChain } from './planWall';
import type { FpVariant } from './floorPlanDto';
// Nutzer 11.12.2026: Innenwand mit leichtem Versatz zur Nachbarwand – auf sie ziehen, der schmale Streifen kommt zum gezogenen Raum
it('schmaler Streifen vor einer Wand wird beim Ziehen aufgenommen', () => {
  const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-kuechenzeile-gleiten.json', import.meta.url), 'utf8')) as { base: FpVariant };
  const base = fx.base;
  const p0 = applyPlanOps(base, []).parts![0]!;
  let tried = 0, ok = 0;
  for (const W of p0.walls.filter((w) => w.kind === 'innen')) {
    const len = Math.hypot(W.b[0] - W.a[0], W.b[1] - W.a[1]);
    if (len < 2) continue;
    const ex = (W.b[0] - W.a[0]) / len, ey = (W.b[1] - W.a[1]) / len;
    for (const s of [1, -1]) {
      const o = s * (W.thickness / 2 + 0.3 + 0.05);
      // Wand parallel, über die ganze Länge (etwas länger, sie schneidet die Querwände)
      const a: [number, number] = [W.a[0] - ex * 0.0 - ey * o, W.a[1] - ey * 0.0 + ex * o], b: [number, number] = [W.b[0] + ex * 0.0 - ey * o, W.b[1] + ey * 0.0 + ex * o];
      const draw: PlanOp = { op: 'wall.draw', id: 'dx', a, b, thickness: 0.1, type: 'ABSTELL' } as PlanOp;
      const r1 = applyPlanOps(base, [draw]);
      if (r1.skipped) continue;
      const p1 = r1.parts![0]!;
      const D = p1.walls.find((w) => w.id === 'dx' || w.id.startsWith('dx'));
      if (!D) continue;
      const ch = wallChain(p1, D.id);
      if (!ch) continue;
      tried++;
      // zur Wand W hin ziehen: Normale der Kette Richtung W
      const toW = -(ch.n[0] * -ey * s + ch.n[1] * ex * s) > 0 ? 1 : -1;
      const res = stripAbsorbPlan(base, [draw], D.id, toW * 0.35, (seed) => `nw-${seed.length}`);
      if ('ops' in res) {
        ok++;
        const r2 = applyPlanOps(base, [draw, ...res.ops]);
        expect(r2.skipped).toBe(r1.skipped);
        expect(r2.parts![0]!.rooms.length).toBe(p1.rooms.length - 1);
      }
    }
  }
  console.log('versucht', tried, 'aufgenommen', ok);
  expect(ok).toBeGreaterThanOrEqual(15);
});
