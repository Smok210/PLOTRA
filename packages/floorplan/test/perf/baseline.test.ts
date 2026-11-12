/**
 * Ausgangsmessung (Laufzeit je Stufe). Läuft nur mit BKG_BASELINE=1.
 * Optional: BKG_BASELINE_FILTER (Teilzeichenkette von `id|state`), BKG_BASELINE_NAME (Dateiname unter out/baseline/).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix } from '../golden/fixtures';
import { rareGoldenMatrix } from '../golden/rare-fixtures';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const FILTER = process.env.BKG_BASELINE_FILTER ?? '';
const NAME = process.env.BKG_BASELINE_NAME ?? 'baseline';
const records: Record<string, unknown>[] = [];

afterAll(() => {
  if (!records.length) return;
  const dir = new URL('../../out/baseline/', import.meta.url);
  mkdirSync(fileURLToPath(dir), { recursive: true });
  writeFileSync(fileURLToPath(new URL(`${NAME}.json`, dir)), JSON.stringify(records, null, 2));
});

const cases = [...goldenMatrix(), ...rareGoldenMatrix()].filter((c) => `${c.id}|${c.state}`.includes(FILTER));

describe.skipIf(process.env.BKG_BASELINE !== '1')('baseline', () => {
  for (const c of cases) {
    it(`${c.id}|${c.state}`, async () => {
      const { generateSync, newCaches } = await import('@/gen/pipeline');
      const { stageTimer } = await import('@/core');
      const timer = stageTimer();
      const t0 = performance.now();
      const r = generateSync(c.input, INIT, { caches: newCaches(), timer });
      const wallMs = performance.now() - t0;
      records.push({
        case: `${c.id}|${c.state}`,
        wallMs: Math.round(wallMs),
        variants: r.variants.length,
        hard: r.variants.filter((v) => v.report.hard.length > 0).length,
        topScore: r.variants[0]?.score.S ?? null,
        scores: r.variants.map((v) => v.score.S),
        stats: r.stats,
        ms: Object.fromEntries(Object.entries(timer.ms).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, Math.round(v)])),
        calls: timer.calls,
      });
      expect(Array.isArray(r.variants)).toBe(true);
    }, 600_000);
  }
});
