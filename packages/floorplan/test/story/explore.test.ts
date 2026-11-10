// Erkundung für die Landing (nur mit BKG_CASE=<json>): Varianten eines Hausrechtecks mit den Bürozielen als Mängelliste
// – harte Befunde, Abstellraum an der Fassade, Wohnung über Zielgröße, Diele/Flur über 6/8 m², Verkehrsanteil > 12 %.
import { appendFileSync } from 'node:fs';
import { it } from 'vitest';
import type { GenInput } from '@/model';
import { defects } from './defects';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

interface Case { id: string; outline?: [number, number][]; w: number; d: number; storeys: number; mix: GenInput['mix']; tags?: GenInput['facadeTags']; expl?: boolean; n?: number }

it.skipIf(!process.env.BKG_CASE)('Fall', async () => {
  const { generateSync } = await import('@/gen/pipeline');
  const c = JSON.parse(process.env.BKG_CASE!) as Case;
  const base = makeGenInput('G2-Z3-30x12.5', 'SN');
  const input: GenInput = {
    ...base, outline: c.outline ? { outer: c.outline.map(([x, y]) => ({ x, y })) } : { outer: [{ x: 0, y: 0 }, { x: c.w, y: 0 }, { x: c.w, y: c.d }, { x: 0, y: c.d }] }, mix: c.mix,
    exploration: !!c.expl, nVariants: c.n ?? base.nVariants,
    building: { ...base.building, storeys: c.storeys, topFloorFFL: (c.storeys - 1) * 3000 },
  };
  if (c.tags) input.facadeTags = c.tags; else delete input.facadeTags;
  const t0 = performance.now();
  const r = generateSync(input, { rules: makeRulesJson(), stateProfiles: makeStateProfiles() });
  const lines = r.variants.map((v) => {
    const d = defects(v, c.w, c.d);
    const stairs = v.floor.cores.filter((k) => k.placement.baustein.kind !== 'liftOutside').length;
    return `  #${v.rank} S ${v.score.S.toFixed(3)} hart ${v.report.hard.length} mängel ${d.length} treppen ${stairs} | ${v.decisionPath.skeletonKey.split('|').slice(0, 1).join()} ${v.decisionPath.skeletonKey.split('|').slice(2).join('|').slice(0, 70)} | ${v.floor.units.map((u) => `${u.unitType}/${Math.round(u.metrics?.woflv ?? 0)}${process.env.BKG_CASE_PAT ? ":" + u.patternId : ""}`).join(" ")} | ${d.join('; ')}${v.report.hard.length ? ' | HART ' + v.report.hard.map((f) => f.ruleId).join(',') : ''}`;
  });
  const rej = process.env.BKG_CASE_REJ ? r.rejections.filter((x) => new RegExp(process.env.BKG_CASE_REJ!).test(x.key + ' ' + x.message_de)).slice(0, 25).map((x) => `  rej ${x.stage} ${x.ruleId} ${x.count} ${x.key.slice(0, 40)} ${x.message_de.slice(0, 200)}`) : [];
  appendFileSync(process.env.BKG_CASE_LOG!, rej.join('\n') + '\n' + `== ${c.id} ${c.w / 1000}×${c.d / 1000} ${c.storeys} G (${Math.round(performance.now() - t0)} ms)\n${lines.join('\n')}\n`);
}, 1_500_000);
