// Podestkanten aus dem Grundriss (Nutzer 02.12.2026: „Nebenräume und Schleusen nur vom Podest aus erschlossen“)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { landingEdges } from './basementPlan';
import { pointInRing, type P, type Ring } from './floorPlan';
import type { FpVariant } from './floorPlanDto';

const load = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), 'utf8')) as FpVariant;
const ring = (q: readonly { x: number; y: number }[]): Ring => q.map((p) => [p.x, p.y] as P);

describe('landingEdges', () => {
  it('Podest aus cores[].landing: freie Kanten, keine an Treppe oder Aufzug', () => {
    const v = load('planModel-neustadt-stichflur');
    const e = landingEdges([{ variant: v }]);
    expect(e.length).toBeGreaterThan(0);
    const c = v.cores[0]!;
    const blockers = [ring(c.stair), ...(c.lift ? [ring(c.lift)] : [])];
    for (const [a, b] of e) {
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThanOrEqual(1.1 - 1e-6);
      // ein Punkt 20 cm vor der Kantenmitte liegt weder auf dem Podest noch in Treppe oder Aufzug
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const L = ring(c.landing);
      const outs = [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].map(([dx, dy]) => [m[0] + dx!, m[1] + dy!] as P).filter((q) => !pointInRing(q, L));
      expect(outs.some((q) => !blockers.some((r) => pointInRing(q, r)))).toBe(true);
    }
  });
  it('ohne cores[].landing: die Kernfläche des Raums vom Typ LANDING', () => {
    const v = load('planModel-gerade');
    expect(landingEdges([{ variant: v }]).length).toBeGreaterThan(0);
  });
  it('ohne Grundriss: keine Kanten', () => {
    expect(landingEdges([])).toEqual([]);
  });
});
