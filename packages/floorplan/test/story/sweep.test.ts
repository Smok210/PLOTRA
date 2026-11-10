// Messung (nur BKG_SWEEP=<Länge in mm>): Laubengang tief mit Treppenturm, Endwohnungen je Länge
import { appendFileSync } from 'node:fs';
import { it } from 'vitest';
import type { GenInput } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
it.skipIf(!process.env.BKG_SWEEP)('sweep', async () => {
  const { generateSync } = await import('@/gen/pipeline');
  const L = Number(process.env.BKG_SWEEP), D = Number(process.env.BKG_SWEEP_D ?? 12500);
  const base = makeGenInput('G2-Z3-30x12.5', 'SN');
  const input: GenInput = { ...base, outline: process.env.BKG_SWEEP_ROT ? { outer: [{ x: 0, y: 0 }, { x: D, y: 0 }, { x: D, y: L }, { x: 0, y: L }] } : { outer: [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }] },
    mix: [{ unitType: '2Zi', share: 0.6 }, { unitType: '4Zi', share: 0.4 }],
    exploration: !!process.env.BKG_SWEEP_EXPL, nVariants: process.env.BKG_SWEEP_EXPL ? 40 : base.nVariants, building: { ...base.building, storeys: Number(process.env.BKG_SWEEP_ST ?? 4), topFloorFFL: (Number(process.env.BKG_SWEEP_ST ?? 4) - 1) * 3000 }, facadeTags: [{ edgeIndex: process.env.BKG_SWEEP_ROT ? Number(process.env.BKG_SWEEP_ROT) : 2, tags: ['gallery'] }] };
  const t0 = performance.now();
  const r = generateSync(input, { rules: makeRulesJson(), stateProfiles: makeStateProfiles() });
  const lines = r.variants.map((v) => `  #${v.rank} ${v.flags.exploration ? 'X' : '·'} ${v.decisionPath.skeletonKey.replace(/^Laubengang\|facadeNorth\|/, '')} S ${v.score.S.toFixed(3)} hart ${v.report.hard.length} ${v.floor.units.map((u) => `${u.unitType}/${Math.round(u.metrics?.woflv ?? 0)}`).join(' ')}${v.report.hard.length ? ' | ' + v.report.hard.map((f) => f.ruleId).join(',') : ''}`);
  const rej = r.rejections.filter((x) => !process.env.BKG_SWEEP_ALLREJ ? /Ende|vor/.test(x.key) : true).slice(0, 30).map((x) => `  rej ${x.key.replace(/^Laubengang\|facadeNorth\|/, '')} ${x.stage} ${x.ruleId} ${x.count} ${x.message_de.slice(0, 160)}`);
  const det = process.env.BKG_SWEEP_DET ? r.variants.slice(0, 2).flatMap((v) => v.report.hard.map((f) => `  ! ${f.ruleId} ${f.message_de.slice(0, 200)} @ ${f.elementIds.map((id) => { const u = v.floor.units.find((x) => x.id === id || x.rooms.some((rm) => rm.id === id)); return u ? u.patternId + '/' + u.unitType : id; }).join(',')}`)) : [];
  appendFileSync(process.env.BKG_SWEEP_LOG!, det.join('\n') + '\n' + `L ${L / 1000} m (${Math.round(performance.now() - t0)} ms)\n${lines.join('\n')}\n${rej.join('\n')}\n`);
}, 1_200_000);
