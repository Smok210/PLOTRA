/**
 * Phase C (SLOTS+4Zi+PERF) analysis dump – runs only with SLOTS_DUMP=<dir>: per golden case and skeleton the
 * Segment-DP partitions (types, area estimates, slot boxes), per slot the derivation outcome (synthesizer, WoFlV of
 * the best layout) or the dominant rejection reasons of the zone search, and the job time. `SLOTS_MIX=4Zi` replaces
 * the mix by 4 Zi only.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';

const DIR = process.env.SLOTS_DUMP ?? '';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!DIR)('slots dump', () => {
  const only = (process.env.SLOTS_CASES ?? '').split(',').filter(Boolean);
  for (const c of goldenMatrix().filter((x) => !only.length || only.some((o) => hashKey(x).startsWith(o)))) {
    it(hashKey(c), async () => {
      const { prepare, solveSkeleton, newCaches, libraryFor, finalizeResult } = await import('@/gen/pipeline');
      const { partitionSkeleton, planShafts, buildSlotContexts, canonicalizeContext } = await import('@/gen/floor');
      const { deriveUnit, LIBRARY, zoneDerive } = await import('@/gen/unit');
      const { safetyBrake, resolveProjectOptions } = await import('@/core');
      const { profileView } = await import('@/rules');
      const input = process.env.SLOTS_MIX ? { ...c.input, mix: process.env.SLOTS_MIX.split('/').map((s) => { const [t, v] = s.split(':'); return { unitType: t as '4Zi', share: Number(v ?? 1) }; }) } : c.input;
      const out: string[] = [`== ${hashKey(c)} mix ${input.mix.map((m) => `${m.unitType}:${m.share}`).join('/')}`];
      const insp = process.env.SLOTS_PROF ? await import('node:inspector') : null;
      const session = insp ? new insp.Session() : null;
      if (session) {
        session.connect();
        await new Promise<void>((r) => session.post('Profiler.enable', () => session.post('Profiler.start', () => r())));
      }
      const prep = prepare(input, INIT, 0);
      const P = profileView(prep.profile);
      const caches = newCaches();
      const opts = resolveProjectOptions(input.options);
      const lib = libraryFor(INIT, prep.profile, caches, opts);
      const results = [];
      let tot = 0;
      for (const sk of prep.skeletons) {
        const t0 = performance.now();
        const r = solveSkeleton(prep, INIT, sk.id, caches, safetyBrake(Number.POSITIVE_INFINITY));
        const ms = Math.round(performance.now() - t0);
        tot += ms;
        results.push(r);
        out.push(` sk ${sk.key} ${ms} ms cands ${r.candidates.length} ctx ${r.stats.unitContexts} hits ${r.stats.cacheHits} exp ${r.stats.expansions}`);
        if (!process.env.SLOTS_PARTS) continue;
        const p1 = partitionSkeleton(sk, prep.plate, P, input.mix, { K: prep.budget.maxPartitionsPerSkeleton, pass: 1 });
        for (const part of p1.partitions) {
          out.push(`  part cost ${part.cost} ${JSON.stringify(part.costTerms)} :: ${part.slots.map((s) => `${s.unitType}≈${s.areaEstimate}[${(s.bbox.x1 - s.bbox.x0) / 1000}x${(s.bbox.y1 - s.bbox.y0) / 1000}${s.rects.length > 1 ? 'L' : ''}]`).join(' | ')}`);
          if (!process.env.SLOTS_DERIVE) continue;
          const sp = planShafts(part, sk, prep.plate, P);
          for (const ctx of buildSlotContexts(part, sk, sp, prep.plate, P.track('slotContext'), input.seed)) {
            const cc = canonicalizeContext(ctx);
            const d = deriveUnit(cc, LIBRARY, lib, P, prep.budget, opts);
            const best = d.derivations[0];
            const fails = new Map<string, number>();
            let line = `   slot ${ctx.slotId} ${ctx.unitType} ${best ? `${best.synthesizer} ${best.patternId} rooms ${best.rooms.map((r) => `${r.type.slice(0, 4)}${(r.rects.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0) / 1e6).toFixed(1)}`).join(' ')}` : 'NONE'}`;
            if (!best || process.env.SLOTS_FAILS) {
              zoneDerive(cc, lib, P, prep.budget, fails, opts);
              const top = [...fails].filter(([k]) => !k.startsWith('EX|')).sort((a, b) => b[1] - a[1]).slice(0, 8);
              line += ` :: ${top.map(([k, n]) => `${k} x${n}`).join(' ; ')}`;
            }
            out.push(line);
          }
        }
      }
      if (session) {
        const prof = await new Promise<unknown>((r) => session.post('Profiler.stop', (_e, res) => r((res as { profile: unknown }).profile)));
        mkdirSync(DIR, { recursive: true });
        writeFileSync(`${DIR}/${hashKey(c).replace('|', '-')}.cpuprofile`, JSON.stringify(prof));
      }
      const f = finalizeResult(prep, results, lib, { token: 0, done: true });
      out.push(` total ${tot} ms, variants ${f.variants.length}`);
      const { wetNotAtShaft } = await import('../golden/invariants');
      f.variants.slice(0, 3).forEach((v) => {
        if (process.env.SLOTS_WET) {
          const bad = wetNotAtShaft(v);
          for (const u of v.floor.units.filter((x) => bad.includes(x.id))) {
            const sh = v.floor.shafts.filter((q) => u.shaftIds.includes(q.id)).map((q) => `${q.kind}:${JSON.stringify(q.rect)}`);
            out.push(`   WET ${u.id} ${u.unitType} shafts ${sh.join(' ')} bad ${u.rooms.filter((r) => r.type === 'BAD' || r.type === 'WC').map((r) => `${r.type}:${JSON.stringify(r.axisRects)}`).join(' ')} trace ${v.decisionPath.shaftPlanId}`);
          }
        }
        out.push(` #${v.rank} S=${v.score.S.toFixed(3)} ${v.floor.floorGraph?.typology} ${v.floor.units.map((u) => `${u.unitType}/${u.synthesizer}/${u.metrics.woflv.toFixed(0)}`).join(' ')}`);
      });
      mkdirSync(DIR, { recursive: true });
      writeFileSync(`${DIR}/${hashKey(c).replace('|', '-')}.txt`, out.join('\n') + '\n');
      expect(true).toBe(true);
    }, 600_000);
  }
});
