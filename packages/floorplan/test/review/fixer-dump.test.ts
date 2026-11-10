/**
 * Fixer round 2 analysis dump (runs only with FIXER_DUMP=<dir>): compact summary of the top-3 variants of every
 * golden case – unit types and sizes against the funding cap, room sizes / proportions, failing design warnings.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';

const DIR = process.env.FIXER_DUMP ?? '';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const WATCH = ['B2-MAXAREA', 'B2-ASPECT', 'EV-04', 'EV-17', 'EV-18', 'B-05', 'C-H8', 'FOE-FLAECHE', 'A-01', 'B-07'];

describe.skipIf(!DIR)('fixer dump', () => {
  const lines: string[] = [];
  const only = (process.env.FIXER_CASES ?? '').split(',').filter(Boolean);
  for (const c of goldenMatrix().filter((x) => !only.length || only.some((o) => hashKey(x).startsWith(o)))) {
    it(hashKey(c), async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const t0 = performance.now();
      const r = generateSync(c.input, INIT);
      const ms = Math.round(performance.now() - t0);
      const out: string[] = [`== ${hashKey(c)} (${ms} ms, ${r.variants.length} var, cands ${r.stats.candidates}, ${JSON.stringify(r.stats).slice(0, 260)} mix ${c.input.mix.map((m) => `${m.unitType}:${m.share}`).join('/')})`];
      if (process.env.FIXER_CANDS) {
        const { prepare, solveSkeleton, newCaches } = await import('@/gen/pipeline');
        const { safetyBrake } = await import('@/core');
        const { geometryKey } = await import('@/score/select');
        const prep = prepare(c.input, INIT, 0);
        const caches = newCaches();
        for (const sk of prep.skeletons) {
          for (const cd of solveSkeleton(prep, INIT, sk.id, caches, safetyBrake(Number.POSITIVE_INFINITY)).candidates) {
            const v = cd.variant;
            out.push(`  cand ${v.id} ${sk.key} S=${v.score.S.toFixed(3)} G=${v.score.G} geo=${geometryKey(v)} hard=${[...new Set(v.report.hard.map((f) => f.ruleId))].join(',')} types=${v.floor.units.map((u) => u.unitType).join('/')}`);
          }
        }
      }
      if (process.env.FIXER_REJ) for (const j of r.rejections.filter((x) => (process.env.FIXER_REJ === 'all' || x.stage !== 'fallback') && (!process.env.FIXER_REJKEY || x.key.includes(process.env.FIXER_REJKEY))).slice(0, 15)) out.push(`  rej ${j.stage} ${j.ruleId} x${j.count} ${j.key} ${j.message_de.slice(0, 140)}`);
      r.variants.slice(0, 3).forEach((v) => {
        const fails: Record<string, number> = {};
        for (const f of [...v.report.hard, ...v.report.warnings]) if (f.status === 'fail' && WATCH.includes(f.ruleId)) fails[f.ruleId] = (fails[f.ruleId] ?? 0) + 1;
        out.push(`#${v.rank} ${v.id} ${v.floor.floorGraph?.typology} S=${v.score.S.toFixed(3)} G=${v.score.G} mix=${v.metrics.mixPct.toFixed(0)}% hard=${v.report.hard.length} fails=${JSON.stringify(fails)}`);
        for (const u of v.floor.units) {
          const rooms = u.rooms.map((x) => {
            const xs = x.axisRects.flatMap((q) => [q.x0, q.x1]);
            const ys = x.axisRects.flatMap((q) => [q.y0, q.y1]);
            const w = (Math.max(...xs) - Math.min(...xs)) / 1000;
            const h = (Math.max(...ys) - Math.min(...ys)) / 1000;
            return `${x.type.slice(0, 4)}${x.areaNet.toFixed(1)}(${w.toFixed(2)}x${h.toFixed(2)})`;
          }).join(' ');
          out.push(`   ${u.id} ${u.unitType} ${u.synthesizer} wofl=${u.metrics.woflv.toFixed(1)} cap=${u.metrics.band.cap ?? '-'} :: ${rooms}`);
        }
      });
      lines.push(...out);
      mkdirSync(DIR, { recursive: true });
      writeFileSync(`${DIR}/${hashKey(c).replace('|', '-')}.txt`, out.join('\n') + '\n');
      expect(true).toBe(true);
    }, 300_000);
  }
});
