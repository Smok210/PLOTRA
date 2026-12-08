import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveProjectOptions } from '@/core';
import { libraryFor, prepare } from '@/gen/pipeline';
import { initData, newCaches } from '@/host';
import type { SlotContext } from '@/model';
import { profileView } from '@/rules';
import { activeLibrary, deriveUnit, LIBRARY } from '../index';
import { TYPOLOGIE_PATTERNS } from './typologien';

/**
 * Typologien aus Referenzen (library/typologien.ts): jedes Muster leitet in dem Feld ab, für das es geschrieben ist (Felder
 * aus dem Generator mitgeschnitten: Dreispänner 36 × 12,5 und 48 × 11 m, Zweispänner 40 × 14 m, Stand 05.12.2026). Seit
 * 05.12.2026 Teil der Standardbibliothek.
 */
const load = (u: string) => JSON.parse(readFileSync(fileURLToPath(new URL(u, import.meta.url)), 'utf8'));
const CASES: [string, string, string][] = [
  ['TYP-2Zi-KERN_DURCH-a', 'typ-z3-ende', 'typ-z3-ende'],
  ['TYP-3Zi-KERN_DURCH-a', 'typ-z3-ende-3zi', 'typ-z3-ende'],
  ['TYP-2Zi-ZEILE-a', 'typ-z3-mitte', 'typ-z3-mitte'],
  ['TYP-4Zi-KERN-a', 'typ-z2-4zi', 'typ-z2-4zi'],
];

describe('Typologien aus Referenzen', () => {
  it('in der Standardbibliothek', () => {
    for (const p of TYPOLOGIE_PATTERNS) expect(LIBRARY.some((q) => q.id === p.id)).toBe(true);
  });
  for (const [id, ctxFile, inputFile] of CASES) {
    it(`${id} leitet in seinem Feld ab`, () => {
      const ctx = load(`../__tests__/fixtures/${ctxFile}.ctx.json`) as SlotContext;
      const input = load(`../__tests__/fixtures/${inputFile}.input.json`);
      const opts = resolveProjectOptions(input.options);
      const prep = prepare({ ...input, options: opts }, initData(), 1);
      const P = profileView(prep.profile);
      const r = deriveUnit(ctx, activeLibrary(opts), libraryFor(initData(), prep.profile, newCaches(), opts), P, { ...prep.budget, derivationsPerContext: 12 }, opts);
      const mine = r.derivations.filter((d) => d.patternId.startsWith(id));
      const why = r.rejections.filter((x) => (x as { key?: string }).key === id).slice(0, 12).map((x) => `${(x as { message_de?: string }).message_de} ×${(x as { count?: number }).count}`).join('\n');
      console.log(id, '→', r.derivations.map((d) => `${d.patternId}:${d.cost.toFixed(2)}`).join(', '));
      expect(mine.length, `${id}: ${r.derivations.map((d) => d.patternId).join(', ')}\n${why}`).toBeGreaterThan(0);
    }, 120_000);
  }
});
