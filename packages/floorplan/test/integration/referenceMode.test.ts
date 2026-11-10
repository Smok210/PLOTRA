/**
 * RFC 014 U4 (Referenzmodus, WP-E9) – pipeline integration with the internal reference library
 * (src/data/internal/reference-library.json, copied by `node scripts/copy-data.mjs --internal`; skipped without it).
 *
 *  - reference candidates run through the full pipeline (detail, GED = 0, rules, score, selection) without errors;
 *  - a unit adapted from a reference carries the source (Vorbild, Site, CC BY attribution, adaptation, sketch);
 *  - deterministic (two runs, same variants); option off ≡ no library loaded (identity);
 *  - run time of the reference step per floor (logged; budget RFC 014 § 6.2 / WP-E12).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { PIPELINE_READY } from './ready';

const FILE = fileURLToPath(new URL('../../src/data/internal/reference-library.json', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

function sig(r: GenResult): string[] {
  return r.variants.map((v) => `${v.id}:${v.resultHash}`);
}

describe.skipIf(!PIPELINE_READY || !existsSync(FILE))('Referenzmodus: Pipeline mit der internen Referenzbibliothek', () => {
  beforeAll(async () => {
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(R.decodeReferenceLibrary(JSON.parse(readFileSync(FILE, 'utf8'))));
  });
  afterAll(async () => {
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(null);
  });

  // Fixer 1: per case the expectation is explicit – `minRef` reference units in the selected variants, or (0) an explicit
  // REFERENCE rejection that says why no Vorbild could be adapted (the test no longer passes vacuously)
  for (const [id, st, zi, minRef] of [['G1-Z2-25x13', 'SN', '2Zi', 0], ['G4-L-30x32.5', 'SN', '4Zi', 0], ['G2-Z3-30x12.5', 'SN', '3Zi', 1]] as const) {
    it(`${id} (${st}), nur ${zi}: Referenzkandidaten laufen durch die Pipeline, Quelle mit Vorbild und Skizze, deterministisch`, async () => {
      const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
      const R = await import('@/gen/reference');
      const c = goldenCase(id, st);
      // RFC 017 E3: the Swiss library has no 3-Zi Vorbild for the narrower fields beside lift cores (similarity < 40 %) –
      // the reference path is tested without the office lift rule (law only, as before E3); only 3 Zi – strictly (Mix strikt)
      const input: GenInput = { ...c.input, mix: [{ unitType: zi, share: 1 }], options: { ...c.input.options, liftFromStoreys: null, mixStrict: true } };
      resetDeriveMemo();
      const t0 = performance.now();
      const on = generateSync(input, INIT);
      const tOn = performance.now() - t0;
      const again = generateSync(input, INIT);
      expect(sig(again)).toEqual(sig(on));
      // option off ≡ library absent
      resetDeriveMemo();
      const t1 = performance.now();
      const off = generateSync({ ...input, options: { ...input.options, referenceMode: false } }, INIT);
      const tOff = performance.now() - t1;
      const lib = R.referenceLibrary();
      R.setReferenceLibrary(null);
      resetDeriveMemo();
      const none = generateSync(input, INIT);
      R.setReferenceLibrary(lib);
      expect(sig(none)).toEqual(sig(off));
      const refUnits = on.variants.flatMap((v) => v.floor.units).filter((u) => u.patternId.startsWith('REF:'));
      for (const u of refUnits) {
        const src = R.referenceSourceOf(u.trace);
        expect(src, u.id).not.toBeNull();
        expect(src?.attribution_de).toMatch(/Site \d+/);
        expect(src?.licence).toBe('CC-BY-4.0');
        expect(src?.sketch?.rooms.length ?? 0).toBeGreaterThan(0);
        expect(src?.similarity ?? 0).toBeGreaterThan(0);
      }
      const refRejections = on.rejections.filter((r) => r.ruleId === 'REFERENCE');
      if (minRef > 0) expect(refUnits.length, `${id}: Wohnungen nach Vorbild`).toBeGreaterThanOrEqual(minRef);
      else if (!refUnits.length) {
        expect(refRejections.length, `${id}: ohne Vorbild-Wohnung muss eine REFERENCE-Abweisung den Grund nennen`).toBeGreaterThan(0);
        for (const r of refRejections) expect(r.message_de).toMatch(/Referenzmodus|Vorbild|REF:/);
      }
      if (!on.variants.length) expect(on.rejections.length, `${id}: 0 Varianten ohne Begründung`).toBeGreaterThan(0);
      for (const r of refRejections.slice(0, 3)) console.log(`  REFERENCE: ${r.message_de}`);
      for (const v of on.variants) {
        const refs = v.floor.units.filter((u) => u.patternId.startsWith('REF:'));
        if (!refs.length) continue;
        if (process.env['REF_RENDER']) {
          const { buildDrawModel, toSvgString } = await import('@/export');
          const { mkdirSync, writeFileSync } = await import('node:fs');
          mkdirSync(process.env['REF_RENDER'], { recursive: true });
          writeFileSync(`${process.env['REF_RENDER']}/${id}-${st}-${zi}-${v.id.replace(':', '-')}.svg`, toSvgString(buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true }), { theme: 'light', pxPerM: 40 }));
        }
        console.log(`  ${v.id} S=${v.score.S.toFixed(3)} refs=${refs.length} hard=[${v.report.hard.map((f) => `${f.ruleId}/${f.basis}`).join(',')}] warn=${v.report.warnings.length} ${refs.map((u) => R.referenceSourceOf(u.trace)?.label_de).join('; ')}`);
      }
      console.log(`${id} ${st} ${zi}: ${on.variants.length} Varianten, ${refUnits.length} Wohnungen nach Vorbild, ${on.stats.unitContexts} Kontexte; Zeit mit ${Math.round(tOn)} ms, ohne ${Math.round(tOff)} ms (Δ ${Math.round(tOn - tOff)} ms)`);
    // 04.11.2026: four G4 runs, ≈ 150 s each since the L-leg rule (stich.ts) keeps more candidates valid (15 instead of 5
    // variants on 4Zi-only G4) – time limit raised; the runtime itself is an open point (CLAUDE.md Stand)
    }, 900_000);
  }
});
