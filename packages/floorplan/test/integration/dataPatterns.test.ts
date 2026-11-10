/**
 * RFC 012 (AP-8): the option „Datenmuster (ungeprüft, Vorschau)“ reaches the pipeline – the library certification of a
 * generation binds the mined candidates only with the option on, and the default library (option off) is the hand
 * library ∪ office-approved patterns. Cheap: no full generation (the review sheet runs G1–G5 with the option).
 */
import { describe, expect, it, vi } from 'vitest';
import type { WorkerInitData } from '@/model';
import { resolveProjectOptions } from '@/core';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

// Phase C Fixer 2: the shipped candidates file may be empty (mining_version 4) – the data-pattern tests run on the
// synthetic test candidates (renamed hand patterns, test/fixtures/syntheticCandidates.ts); the shipped file itself is
// checked in dataBundled.test.ts
vi.mock('@/data/derived/pattern-candidates.json', async () => {
  const { syntheticCandidatesFile } = await import('@/gen/unit/__tests__/syntheticCandidates');
  return { default: syntheticCandidatesFile() };
});


const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!PIPELINE_READY)('Datenmuster in der Pipeline (RFC 012)', () => {
  it('libraryFor: Kandidaten nur mit der Vorschau-Option, eigener Cache-Schlüssel, Speicher-Schlüssel der Ableitung unterscheidet sich', async () => {
    const { libraryFor, newCaches, deriveMemoKey } = await import('@/gen/pipeline');
    const { DATA_PATTERNS, LIBRARY, WOHNFLUR_LIBRARY } = await import('@/gen/unit');
    const { resolveProfile } = await import('@/rules');
    const profile = resolveProfile(INIT.rules, INIT.stateProfiles, { state: 'SN', funding: 'SN', mode: 'standard' });
    const caches = newCaches();
    const off = libraryFor(INIT, profile, caches, resolveProjectOptions(undefined));
    const on = libraryFor(INIT, profile, caches, resolveProjectOptions({ dataPatternsPreview: true }));
    expect(on).not.toBe(off);
    const ids = (c: typeof off) => new Set(c.bindings.filter((b) => b.ok).map((b) => b.patternId));
    for (const p of DATA_PATTERNS.preview) {
      expect(ids(on).has(p.id), p.id).toBe(true);
      expect(ids(off).has(p.id), p.id).toBe(false);
    }
    // RFC 022: the default options („Vorlagenvarianten“) add the wohnflur patterns
    expect(off.bindings.length).toBe(LIBRARY.length + WOHNFLUR_LIBRARY.length);
    expect(on.errors).toEqual([]);
    expect(libraryFor(INIT, profile, caches, resolveProjectOptions({ dataPatternsPreview: true }))).toBe(on);
    const budget = { derivationsPerContext: 4 } as unknown as Parameters<typeof deriveMemoKey>[1];
    expect(deriveMemoKey('ctx:x', budget, 1, resolveProjectOptions({ dataPatternsPreview: true }))).not.toBe(deriveMemoKey('ctx:x', budget, 1, resolveProjectOptions(undefined)));
  });
});
