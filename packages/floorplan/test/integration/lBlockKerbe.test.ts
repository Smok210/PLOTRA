/**
 * Nutzer 04./05.12.2026 (L-Block, Abschnitte B0 und B2 ohne Grundriss): durchgesteckte Wohnungen, die einen Kern bzw. den Nachbarn
 * als L umgreifen, fand die Zonen-Suche nicht. Zwei eigene Strukturen schließen die Lücke: die Kerbe an der Rückfassade (B2, 3Zi
 * um den Längskern) und der Schenkel zur schmalen Fassade (B0, 2Zi mit 3 m Fassade am Schenkelende).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { GenInput, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const FIX = JSON.parse(readFileSync(new URL('../fixtures/lBlockKerbe.json', import.meta.url), 'utf8')) as Record<'b0' | 'b2', GenInput>;

describe('L-Wohnungen um Kern und Nachbarn', () => {
  for (const [name, wanted] of [['b0', ['3Zi', '2Zi', '2Zi']], ['b2', ['3Zi', '3Zi']]] as const) {
    it.skipIf(!PIPELINE_READY)(`${name.toUpperCase()}: Plan mit allen Wohnungen, Bad und Diele je Wohnung`, async () => {
      const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
      resetDeriveMemo();
      const r = generateSync(FIX[name], INIT);
      expect(r.variants.length).toBeGreaterThan(0);
      for (const v of r.variants) {
        expect(v.floor.units.map((u) => u.unitType).sort()).toEqual([...wanted].sort());
        for (const u of v.floor.units) {
          expect(u.rooms.some((x) => x.type === 'BAD')).toBe(true);
          expect(u.rooms.some((x) => x.type === 'DIELE')).toBe(true);
        }
      }
    }, 600_000);
  }
});
