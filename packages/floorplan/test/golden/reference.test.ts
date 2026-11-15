/**
 * Fixer 1 (Review Phase E): golden hashes of the reference path (Referenzmodus ON with the internal library – the
 * default of this test build). Top-3 result hashes in hashes-ref.json, written only with `npm run golden:update`.
 * Skipped without src/data/internal/reference-library.json (public build).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenInput, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { goldenCase } from './fixtures';
import { GOLDEN_TIMEOUT_MS } from './timeout';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const UPDATE = process.env.GOLDEN_UPDATE === '1';
const LIB = fileURLToPath(new URL('../../src/data/internal/reference-library.json', import.meta.url));
const HASH_FILE = fileURLToPath(new URL('./hashes-ref.json', import.meta.url));
const stored: Record<string, string[]> = existsSync(HASH_FILE) ? (JSON.parse(readFileSync(HASH_FILE, 'utf8')) as Record<string, string[]>) : {};
const updated: Record<string, string[]> = { ...stored };

const CASES: { key: string; input: () => GenInput }[] = [
  // RFC 017 E3: the Swiss library has no 3-Zi Vorbild for the narrower fields beside lift cores (similarity < 40 %) –
  // the reference path is tested without the office lift rule (law only, as before E3); only 3 Zi – strictly (Mix strikt)
  { key: 'G2-Z3-30x12.5|SN|3Zi|ref:on', input: () => { const i = goldenCase('G2-Z3-30x12.5', 'SN').input; return { ...i, mix: [{ unitType: '3Zi', share: 1 }], options: { ...i.options, liftFromStoreys: null, mixStrict: true } }; } },
];

describe.skipIf(!PIPELINE_READY || !existsSync(LIB))('golden · Referenzmodus AN', () => {
  beforeAll(async () => {
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(R.decodeReferenceLibrary(JSON.parse(readFileSync(LIB, 'utf8'))));
  });
  afterAll(async () => {
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(null);
    if (UPDATE) {
      const out: Record<string, string[]> = {};
      for (const k of Object.keys(updated).sort()) out[k] = updated[k] as string[];
      writeFileSync(HASH_FILE, JSON.stringify(out, null, 2) + '\n');
    }
  });
  for (const c of CASES) {
    it(c.key, async () => {
      const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
      resetDeriveMemo();
      const r = generateSync(c.input(), INIT);
      expect(r.variants.flatMap((v) => v.floor.units).some((u) => u.patternId.startsWith('REF:')), 'Vorbild-Wohnung vorhanden').toBe(true);
      const top3 = r.variants.slice(0, 3).map((v) => v.resultHash);
      if (UPDATE) updated[c.key] = top3;
      else expect(stored[c.key], `${c.key}: hashes-ref.json fehlt (npm run golden:update)`).toBeDefined();
      if (!UPDATE) expect(top3, `${c.key}: resultHashes (npm run golden:update nach bewusster Änderung)`).toEqual(stored[c.key]);
    }, GOLDEN_TIMEOUT_MS);
  }
});
