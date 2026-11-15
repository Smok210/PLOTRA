/**
 * EK-4Zi-L-a im ganzen Generatorlauf (Prüfung 15.11.2026): Eck-Matrix-Abschnitt a-O-90-70x70/g0b3 (Kerbe 5,375 × 3,25 m,
 * Kerbkante abseits des Rasters), Eingabe wie die Eck-Matrix sie an generate gibt. Vorher gewann hier – auch nach dem
 * Feinschliff – das schmale Rückfallbad 1,625 × 3,25 m (genau 1 : 2) neben einem 1,53 m breiten Abstellraum; der Test der
 * Ableitung allein (eckL4.test) erfasste den Lauf im Generator nicht.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo } from '@/host';

const input = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/eckL4/eckmatrix-a-O-90-70x70-g0b3.input.json', import.meta.url)), 'utf8'));
type R = { x0: number; y0: number; x1: number; y1: number };

describe('EK-4Zi-L-a im Generator: breites Bad bei tiefer Kerbe', () => {
  it('Eck-Matrix a-O-90-70x70/g0b3: Bad ≥ 1,875 m breit und ≤ 1 : 1,75, Abstellraum ≤ 1,375 m, Diele + Flur ≤ 15 %', () => {
    resetDeriveMemo();
    const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
    const best = r.variants.find((v) => v.report.hard.length === 0);
    expect(best).toBeDefined();
    const u = best!.floor.units.find((x) => x.patternId === 'EK-4Zi-L-a');
    expect(u, best!.floor.units.map((x) => x.patternId).join(', ')).toBeDefined();
    const one = (tag: string): R => {
      const q = u!.rooms.find((x) => x.tag === tag);
      expect(q?.axisRects, tag).toHaveLength(1);
      return q!.axisRects[0] as R;
    };
    const dims = (b: R) => [Math.min(b.x1 - b.x0, b.y1 - b.y0), Math.max(b.x1 - b.x0, b.y1 - b.y0)] as const;
    const [bLo, bHi] = dims(one('b'));
    expect(bLo, `Bad ${JSON.stringify(one('b'))}`).toBeGreaterThanOrEqual(1875);
    expect(bHi / bLo, `Bad ${JSON.stringify(one('b'))}`).toBeLessThanOrEqual(1.75);
    const [aLo, aHi] = dims(one('a'));
    expect(aLo, `Abstellraum ${JSON.stringify(one('a'))}`).toBeGreaterThanOrEqual(1250);
    expect(aLo, `Abstellraum ${JSON.stringify(one('a'))}`).toBeLessThanOrEqual(1375);
    expect(aHi / aLo).toBeLessThanOrEqual(3.0);
    const total = u!.rooms.reduce((t, q) => t + q.areaNet, 0);
    const circ = u!.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').reduce((t, q) => t + q.areaNet, 0);
    expect(circ / total).toBeLessThanOrEqual(0.15);
    expect(circ).toBeLessThanOrEqual(12);
  }, 60_000);
});
