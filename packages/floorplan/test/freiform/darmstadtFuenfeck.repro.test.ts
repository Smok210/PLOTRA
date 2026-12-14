/**
 * Nachstellung Darmstadt Bezirk 5, Haus 2 (Fünfeck, Nutzer 14.12.2026: „Treppenkern in zwei Hälften gerissen, alle Grundrisse verzogen“).
 * Weg wie der Server: blocksOfBuilding → je Wohnung (fanArm) Generator, Ersatzkette fanArm.alt → placeDTO.
 */
import fs from 'node:fs';
import { describe, it } from 'vitest';
import { blockToGenInputs, blocksOfBuilding, generate, IDENTITY_FRAME, newCaches, placeDTO, resultToDTO, skewAcceptor, combinePlans, type FloorPlanDTO } from '@/host';

const b = JSON.parse(fs.readFileSync(new URL('../fixtures/darmstadt-7fccdfef.json', import.meta.url), 'utf8'));

function runOnce(blk: any, ki: number): FloorPlanDTO | null {
  const g = blockToGenInputs(blk, { state: 'HE', effort: 'normal' } as never);
  if (!g.ok) return null;
  const plans: FloorPlanDTO[] = [];
  for (const p of g.parts) {
    const accept = skewAcceptor(p.frame, p.skew);
    const res = generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
    plans.push(placeDTO(resultToDTO(res, IDENTITY_FRAME, { buildingId: 'b', blockIndex: ki, attribution: null, maxVariants: 5 }), p.frame, p.skew));
  }
  if (!plans.every((p) => p.variants.length)) return null;
  return combinePlans(plans, { buildingId: 'b', blockIndex: ki, attribution: null });
}

describe('Darmstadt Fünfeck (Nachstellung)', () => {
  it('je Wohnung: Plan, Modellstufe, Kern', () => {
    const gs = blocksOfBuilding(b);
    const out: any[] = [];
    gs.forEach((g0: any, ki: number) => {
      let g = g0, plan: FloorPlanDTO | null = null, tries = 0;
      for (; tries < 16 && !plan; tries++) {
        plan = runOnce(g, ki);
        if (!plan) { const alt = g.fanArm?.alt; if (!alt) break; g = { ...g, fanArm: alt }; }
      }
      const v = plan?.variants[0] as any;
      const md = v ? (typeof v.model === 'string' ? JSON.parse(v.model) : v.model) : null;
      out.push({ ki, tries, ok: !!plan, skew: md?.map((m: any) => m.skew), frames: md?.map((m: any) => m.frame), cores: v?.cores?.length, coreDraw: v?.drawing?.filter((d: any) => ['core', 'coreBase'].includes(d.s)).length });
      fs.writeFileSync(`/private/tmp/claude-501/s/949493142733/scratchpad/darmstadt/arm${ki}.json`, JSON.stringify({ g: { ...g, fanArm: { ...g.fanArm, alt: undefined } }, v }));
    });
    console.log(JSON.stringify(out, null, 1));
  });
});
