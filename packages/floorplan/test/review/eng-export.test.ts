/** Engineering review (round 1): dump real exports of G1/G4 for structural validation (REVIEW_EXPORT=1). */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkerInitData } from '@/model';
import { defaultExportOptions, exportVariant } from '@/export';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const RUN = process.env.REVIEW_EXPORT === '1';
const OUT = fileURLToPath(new URL('../../out/review-eng/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!RUN)('review export dump', () => {
  for (const id of ['G1-Z2-25x13', 'G4-L-30x32.5'] as const) {
    it(id, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const r = generateSync(makeGenInput(id, 'BY'), INIT);
      mkdirSync(OUT, { recursive: true });
      const v = r.variants[0]!;
      for (const f of ['dxf', 'csv-rooms', 'csv-units', 'csv-findings', 'svg'] as const) {
        const a = await exportVariant(v, { ...defaultExportOptions(f), isoDate: '2026-10-30' }, r.variants);
        writeFileSync(`${OUT}${id}-${a.filename}`, typeof a.data === 'string' ? a.data : Buffer.from(a.data as Uint8Array));
      }
      expect(true).toBe(true);
    }, 120_000);
  }
});
