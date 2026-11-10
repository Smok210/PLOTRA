/**
 * Kostenmodell der Erschließung (Nutzer 06.11.2026, nur mit BKG_KOSTEN=1): Rang 1–5 der Golden-Geschosse und des tiefen
 * Laubengangs mit Typologie, S, Erschließungskosten je m² WF (Bau + 30 Jahre Unterhalt), WF/BGF(R) und Gruppe wirtschaft.
 */
import { describe, it } from 'vitest';
import { appendFileSync } from 'node:fs';
import type { WorkerInitData } from '@/model';
import { GOLDEN_IDS, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';

const RUN = process.env.BKG_KOSTEN === '1';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!RUN)('Erschließungskosten', () => {
  it('Golden G1–G5 SN', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const ids = (process.env.BKG_KOSTEN_IDS ?? GOLDEN_IDS.filter((x) => !x.startsWith('G6')).join(',')).split(',');
    for (const id of ids) {
      resetDeriveMemo();
      const c = goldenCase(id as never, 'SN');
      const r = generateSync(c.input, INIT);
      for (const v of r.variants.slice(0, 5)) {
        const ro = v.metrics.reportOnly ?? {};
        appendFileSync(process.env.BKG_KOSTEN_OUT ?? '/dev/null', `${id} #${v.rank} ${v.floor.floorGraph.typology} S ${v.score.S.toFixed(3)} kosten ${ro['erschlKostenProM2WF']} WF/BGF ${ro['WF_BGF']} wirtschaft ${(v.score.groups?.['wirtschaft'] ?? 0).toFixed(3)} WE ${v.floor.units.length}\n`);
      }
    }
  }, 1_800_000);
});
