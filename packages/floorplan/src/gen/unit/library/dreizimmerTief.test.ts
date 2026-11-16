import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveProjectOptions, SHAFT_HOST, shaftSeated } from '@/core';
import { libraryFor, prepare } from '@/gen/pipeline';
import { initData, newCaches } from '@/host';
import type { SlotContext } from '@/model';
import { profileView } from '@/rules';
import { activeLibrary, deriveUnit } from '../index';

/**
 * Z2-3Zi-TIEF-a um einen in das Bad verlegten Schacht (Leipziger 1 B3, Zweispänner-Kopf 12,3 × 6,9 m, Stand 16.11.2026).
 * Kontext aus dem Generator mitgeschnitten: der Schachtplan „Schacht am Bad“ (gen/floor planShaftsAtWet) hat einen Schacht
 * 0,5 × 1,25 m in die Ecke des Bads gestellt. Vorher verschob die Suche die Mittelzone um einen Rasterschritt, der Schacht
 * stand halb in der Diele (core.shaftSeated: nein), der Schachtplan fiel weg und die Zonen-Suche mit einer 12,9-m²-Diele
 * und einem 6,5-m²-Abstellraum gewann. Jetzt umschließt das Bad den Schacht (engine/constraints seatInteriorShaft).
 */
const load = (u: string) => JSON.parse(readFileSync(fileURLToPath(new URL(u, import.meta.url)), 'utf8'));
const ctx = load('../__tests__/fixtures/leipziger1-b3-3zi-tief-schacht.ctx.json') as SlotContext;
// Profil, Bibliothekszertifikat und Budget wie im Generatorlauf des Blocks (mit dem Testprofil fand die Suche die Lage zufällig)
const input = load('../../../../test/fixtures/leipziger1/leipziger1-b3.input.json');
const opts = resolveProjectOptions(input.options);
const prep = prepare({ ...input, pipeline: 'v2' }, initData(), 1);
const P = profileView(prep.profile);
type R = { x0: number; y0: number; x1: number; y1: number };
const overlaps = (a: R, b: R) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0;

describe('Z2-3Zi-TIEF-a: Bad um den verlegten Schacht (Leipziger 1 B3)', () => {
  it('jede Ableitung des Musters (auch die Küchenvarianten) hat den Schacht im Bad, nie in Diele oder Wohnraum; Diele ≤ 12 m²', () => {
    const inner = ctx.labels.filter((l) => l.kind === 'SHAFT' && l.rect && l.rect.y0 > ctx.box.y0 && l.rect.x0 > ctx.box.x0 && l.rect.x1 < ctx.box.x1 && l.rect.y1 < ctx.box.y1).map((l) => l.rect as R);
    expect(inner).toHaveLength(1);
    const sh = inner[0]!;
    const r = deriveUnit(ctx, activeLibrary(opts), libraryFor(initData(), prep.profile, newCaches(), opts), P, prep.budget, opts);
    const tief = r.derivations.filter((d) => d.patternId.startsWith('Z2-3Zi-TIEF-a'));
    expect(tief.length, r.derivations.map((d) => d.patternId).join(', ')).toBeGreaterThan(0);
    for (const d of tief) {
      const bad = d.rooms.find((q) => q.tag === 'b')!;
      expect(bad.rects.some((q) => q.x0 <= sh.x0 && q.y0 <= sh.y0 && q.x1 >= sh.x1 && q.y1 >= sh.y1), `${d.patternId}: Bad ${JSON.stringify(bad.rects)}`).toBe(true);
      for (const q of d.rooms) {
        if (SHAFT_HOST({ type: q.type, tag: q.tag })) continue;
        expect(q.rects.some((x) => overlaps(x, sh)), `${d.patternId}: Schacht in ${q.type}`).toBe(false);
      }
      // Stammmuster: der Schacht sitzt (Wohnküche als Nachbar ist Wasserraum); in -kg/-kn grenzt Wohnen statt Wohnküche
      // an die Schachtecke, der Plan nimmt dort das Stammmuster (gen/pipeline movedShaftsUsed)
      if (d.patternId === 'Z2-3Zi-TIEF-a') expect(shaftSeated(sh, d.rooms)).toBe(true);
      const diele = d.rooms.filter((q) => q.tag === 'd').flatMap((q) => q.rects).reduce((t, q) => t + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);
      expect(diele).toBeLessThanOrEqual(12);
    }
  });
});
