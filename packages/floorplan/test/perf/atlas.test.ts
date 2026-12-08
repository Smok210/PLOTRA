/**
 * Atlas: für ein Raster von Wohnungsfeldern (Typ × Feldart × Breite × Tiefe) messen, ob der volle Wohnungsgenerator
 * (deriveUnit) einen Grundriss findet. Reine Messung. Läuft nur mit BKG_ATLAS=1.
 * Optional: BKG_ATLAS_SHARD (i/n, Standard 0/1), BKG_ATLAS_FILTER (Teilzeichenkette der Kontext-Id).
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { benchContext, derivationQuality, type BenchNotch, type BenchVariant } from '@/gen/unit/library/derivability';
import { canonicalizeContext } from '@/gen/floor';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';

const TYPES = ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as const;
const VARIANTS = ['dual', 'head', 'L-dual', 'L-head', 'corner', 'single'] as const; // BenchVariant
const WIDTHS: number[] = [];
for (let w = 3.75; w <= 14.376; w += 0.625) WIDTHS.push(Math.round(w * 1000) / 1000);
const DEPTHS = [10, 11.25, 12.25, 13, 14];
const SHAFTS = ['schacht', 'paar'] as const;

const [SHARD_I, SHARD_N] = (process.env.BKG_ATLAS_SHARD ?? '0/1').split('/').map(Number) as [number, number];
const FILTER = process.env.BKG_ATLAS_FILTER ?? '';

describe.skipIf(process.env.BKG_ATLAS !== '1')('atlas', () => {
  it('Atlas', () => {
    const P = makeProfileView('SN');
    const opts = resolveProjectOptions(undefined);
    const lib = activeLibrary(opts);
    const cert = certifyLibrary(lib, makeRulesJson(), P);
    const budget = BUDGETS.normal;

    const records: Record<string, unknown>[] = [];
    const dir = new URL('../../out/atlas/', import.meta.url);
    mkdirSync(fileURLToPath(dir), { recursive: true });
    const file = fileURLToPath(new URL(`atlas-${SHARD_I}-of-${SHARD_N}.json`, dir));
    const flush = () => writeFileSync(file, JSON.stringify(records, null, 2));

    let k = -1;
    let computed = 0;
    let okCount = 0;
    let errCount = 0;
    let sumMs = 0;
    for (const unitType of TYPES) {
      for (const variant of VARIANTS) {
        for (const W of WIDTHS) {
          for (const D of DEPTHS) {
            for (const shaft of SHAFTS) {
              const notches: (BenchNotch | null)[] = variant.startsWith('L-') ? ['schmal', 'breit'] : [null];
              for (const notch of notches) {
                k++;
                if (k % SHARD_N !== SHARD_I) continue;
                const bc = benchContext(unitType, variant as BenchVariant, shaft, W, D, notch);
                if (!bc) continue;
                if (FILTER && !bc.id.includes(FILTER)) continue;
                const t0 = performance.now();
                let res: ReturnType<typeof deriveUnit> | undefined;
                let err: string | null = null;
                try {
                  res = deriveUnit(canonicalizeContext(bc.ctx), lib, cert, P, budget, opts);
                } catch (e) {
                  err = String(e).slice(0, 200);
                }
                const ms = Math.round(performance.now() - t0);
                const best = res && res.derivations[0] ? res.derivations[0] : null;
                let quality: unknown = null;
                if (best) {
                  try {
                    quality = derivationQuality(best, bc.ctx, P, opts);
                  } catch (e) {
                    quality = { error: String(e).slice(0, 120) };
                  }
                }
                const rec = {
                  id: bc.id, unitType, variant, shaft, notch, wMm: bc.W, dMm: bc.D, ms, err,
                  ok: !!res && res.derivations.length > 0,
                  n: res ? res.derivations.length : 0,
                  best: best ? { cost: best.cost, synth: best.synthesizer, pattern: best.patternId } : null,
                  quality,
                  synths: res ? [...new Set(res.derivations.map((d) => d.synthesizer))] : [],
                  exhausted: res ? res.stats.budgetExhausted : null,
                  topRejections: res && !res.derivations.length ? res.rejections.slice(0, 3).map((r) => `${r.ruleId}: ${r.message_de}`.slice(0, 160)) : [],
                };
                records.push(rec);
                computed++;
                sumMs += ms;
                if (rec.ok) okCount++;
                if (err) errCount++;
                if (computed % 200 === 0) {
                  flush();
                  console.log(`atlas ${SHARD_I}/${SHARD_N}: ${computed} gerechnet, ${okCount} ok, ${errCount} Fehler, ${sumMs} ms`);
                }
              }
            }
          }
        }
      }
    }
    flush();
    console.log(`atlas ${SHARD_I}/${SHARD_N}: gerechnet ${computed}, ok ${okCount}, Fehler ${errCount}, Summe ms ${sumMs}`);
    expect(records.length).toBeGreaterThan(0);
  }, 7_200_000);
});
