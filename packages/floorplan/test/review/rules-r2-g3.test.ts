/** Reviewer probe r2: which window LBO-2RW picks as Rettungsfenster in the G3 Laubengang (gallery side?). REVIEW_RULES=1 only. */
import { it, expect } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { allFindings } from '../golden/invariants';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

it.skipIf(process.env.REVIEW_RULES !== '1')('G3 rescue windows', async () => {
  const { generateSync } = await import('@/gen/pipeline');
  for (const s of ['SN', 'BY'] as const) {
    const r = generateSync({ ...goldenCase('G3-LG-40x11', s).input, exploration: true }, INIT);
    let gal = 0; let tot = 0;
    for (const v of r.variants) {
      const wins = new Map(v.floor.units.flatMap((u) => u.windows.map((w) => [w.id, w] as const)));
      for (const f of allFindings(v).filter((x) => x.ruleId === 'LBO-2RW' && x.status === 'pass')) {
        const w = wins.get(f.elementIds[1] ?? '');
        tot++; if (w?.onGallery) gal++;
      }
      const lg = allFindings(v).filter((x) => x.ruleId === 'LBO-LAUBENGANG-STICH' || x.ruleId === 'LBO-NOTW-FLUR').map((x) => `${x.ruleId}:${x.status}:${x.message_de.slice(0, 120)}`);
      if (v === r.variants[0]) console.log(s, v.floor.cores.length, 'cores', lg.join(' || '));
    }
    console.log(s, 'rescue windows on gallery', gal, 'of', tot);
    expect(tot).toBeGreaterThan(0);
  }
}, 300_000);
