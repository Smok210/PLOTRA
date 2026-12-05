/**
 * Nutzer 04.12.2026: „Die Eckgeometrie der Treppenhäuser besteht immer noch aus versetzten Wänden, die sich durch die Knotenbildung
 * auch nicht wirklich ändern lassen.“ Winkel aus dem Projekt Neustadt mit festem Eckkern der Teilung: die Engine legt den Kern an die
 * Umrisslinie, die Außenwand liegt auf ihrer Achse eine halbe Wandstärke weiter innen – Kern- und Außenwand liefen an der Innenecke
 * 17,5 cm versetzt weiter. Jetzt laufen sie in einer Flucht durch einen gemeinsamen Knoten.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { GenInput, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe('Eckkern in der Flucht der Außenwände', () => {
  it.skipIf(!PIPELINE_READY)('Winkel mit festem Eckkern: keine Kernwand neben der Achse einer anschließenden Außenwand', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const { input } = JSON.parse(readFileSync(new URL('../fixtures/eckKernFlucht.json', import.meta.url), 'utf8')) as { input: GenInput };
    resetDeriveMemo();
    const r = generateSync(input, INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    for (const v of r.variants) {
      const walls = v.floor.walls;
      const outer = walls.filter((w) => w.kind === 'outer');
      const core = walls.filter((w) => w.kind === 'core');
      expect(core.length).toBeGreaterThan(0);
      // parallele Kern-/Außenwand, deren Enden höchstens eine Außenwandstärke auseinander liegen: gleiche Achse
      for (const k of core) for (const o of outer) {
        const h = k.a.y === k.b.y;
        if (h !== (o.a.y === o.b.y)) continue;
        const ends = [k.a, k.b].flatMap((p) => [o.a, o.b].map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
        if (Math.min(...ends) > o.thickness) continue;
        const d = Math.abs(h ? k.a.y - o.a.y : k.a.x - o.a.x);
        expect(d === 0 || d > o.thickness, `${k.id} ↔ ${o.id}: Achsversatz ${d} mm`).toBe(true);
      }
    }
  }, 300_000);
});
