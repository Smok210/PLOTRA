/**
 * Reviewer probe (round 1, rule correctness). Runs only with REVIEW_RULES=1.
 * Dumps law/funding findings (first variant) of selected golden cases for SN and BY to out/review/rules-<case>.json.
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { allFindings } from '../golden/invariants';

const RUN = process.env.REVIEW_RULES === '1';
const OUT = fileURLToPath(new URL('../../out/review/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!RUN)('rules lens dump', () => {
  for (const id of ['G1-Z2-25x13', 'G3-LG-40x11', 'G5-PH-22x22'] as const) {
    it(id, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const out: Record<string, unknown> = {};
      for (const s of ['SN', 'BY'] as const) {
        const c = goldenCase(id, s);
        const r = generateSync({ ...c.input, exploration: true }, INIT);
        const v = r.variants[0];
        if (!v) { out[s] = { precheck: r.precheck, none: true }; continue; }
        out[s] = {
          precheck: r.precheck,
          building: c.input.building,
          metrics: v.metrics,
          findings: allFindings(v).filter((f) => f.category !== 'design').map((f) => ({
            id: f.id, rule: f.ruleId, st: f.status, sev: f.severity, dem: f.demoted, ver: f.verified, msg: f.message_de,
            meas: f.measured, req: f.required, refs: f.provenance.map((p) => `${p.key}|${p.ref}|${p.verified}`),
          })),
        };
      }
      mkdirSync(OUT, { recursive: true });
      writeFileSync(`${OUT}rules-${id}.json`, JSON.stringify(out, null, 1));
    }, 300_000);
  }
});
