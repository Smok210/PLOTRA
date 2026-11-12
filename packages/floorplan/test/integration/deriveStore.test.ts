/**
 * Persistenter Wohnungs-Cache: ein Lauf mit kaltem Speicher und ein zweiter Lauf in einer neuen Speicher-Instanz
 * (wie nach einem Neustart) liefern dieselben Ergebnis-Hashes wie der Referenzlauf ohne Speicher; der zweite Lauf
 * bedient jede Wohnungsform aus dem Speicher.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GenResult, WorkerInitData } from '@/model';
import { PersistentDeriveMap } from '@/worker/deriveStore';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const hashes = (r: GenResult) => r.variants.map((v) => `${v.rank}:${v.id}:${v.resultHash}`);
const dir = mkdtempSync(join(tmpdir(), 'plotra-derive-int-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!PIPELINE_READY)('persistenter Wohnungs-Cache', () => {
  it('G1 SN: kalter und warmer Speicher ≡ Referenzlauf', async () => {
    const { generateSync, newCaches, resetDeriveMemo } = await import('@/gen/pipeline');
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    resetDeriveMemo();
    const ref = generateSync(input, INIT, { caches: newCaches() });
    expect(ref.variants.length).toBeGreaterThan(0);

    const path = join(dir, 'units.sqlite');
    resetDeriveMemo();
    const s1 = new PersistentDeriveMap({ path, version: 'test' });
    const cold = generateSync(input, INIT, { caches: { ...newCaches(), derive: s1 } });
    expect(hashes(cold)).toEqual(hashes(ref));
    expect(s1.stats.errors).toBe(0);
    expect(s1.stats.writes).toBeGreaterThan(0);
    s1.close();

    resetDeriveMemo();
    const s2 = new PersistentDeriveMap({ path, version: 'test' });
    const warm = generateSync(input, INIT, { caches: { ...newCaches(), derive: s2 } });
    expect(hashes(warm)).toEqual(hashes(ref));
    expect(s2.stats.errors).toBe(0);
    expect(s2.stats.hits).toBeGreaterThan(0);
    expect(s2.stats.writes).toBe(0);
    expect(warm.stats.cacheHits).toBe(warm.stats.unitContexts);
    s2.close();
  }, 1_200_000);
});
