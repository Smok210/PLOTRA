/**
 * Landesvergleich (architektur-generator §10.3): the same input run with state SN and BY must show the expected
 * differences (GoldenExpectations.stateDiff). Runs in exploration mode so that hard-failing candidates
 * (e.g. the 1-core Laubengang skeleton in SN) are visible.
 */
import { describe, expect, it } from 'vitest';
import type { Finding, GenResult, StateId, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { allFindings } from '../golden/invariants';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const IDS = ['G3-LG-40x11', 'G5-PH-22x22'] as const;

const has = (r: GenResult, q: { ruleId: string; status: string; severity?: string }) =>
  r.variants.some((v) => allFindings(v).some((f: Finding) => f.ruleId === q.ruleId && f.status === q.status && (q.severity === undefined || f.severity === q.severity)));

describe.skipIf(!PIPELINE_READY)('stateDiff SN ↔ BY', () => {
  for (const id of IDS) {
    it(id, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const res = {} as Record<StateId, GenResult>;
      for (const s of ['SN', 'BY'] as const) {
        const c = goldenCase(id, s);
        res[s] = generateSync({ ...c.input, exploration: true }, INIT);
        expect(res[s].precheck.ok).toBe(true);
      }
      for (const d of goldenCase(id).expect.stateDiff ?? []) {
        expect(has(res.SN, { ruleId: d.ruleId, ...d.SN }), `SN ${d.ruleId} ${JSON.stringify(d.SN)}`).toBe(true);
        expect(has(res.BY, { ruleId: d.ruleId, ...d.BY }), `BY ${d.ruleId} ${JSON.stringify(d.BY)}`).toBe(true);
      }
      const extra = goldenCase(id).extra;
      if (extra.barrierFreeRequired) {
        for (const s of ['SN', 'BY'] as const) {
          const want = extra.barrierFreeRequired[s];
          if (want !== undefined) for (const v of res[s].variants) expect(v.metrics.barrierFreeUnitsRequired, s).toBe(want);
        }
      }
    }, 300_000);
  }
});

describe.skipIf(PIPELINE_READY)('stateDiff · wartet auf Module', () => {
  it.skip(NOT_READY_REASON, () => undefined);
});
