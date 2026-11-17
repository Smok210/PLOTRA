import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, IDENTITY_FRAME, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, type BlockFrame, type FloorPlanDTO, type FloorPlanVariantDTO, type SkewBend } from '@/host';
import { mergeLandings } from './landing';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const area = (r: readonly P[]): number => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
function variant(p: Partial<FloorPlanVariantDTO>): FloorPlanVariantDTO {
  return {
    key: 'k', rank: 0, aborted: false, outline: rect(0, 0, 20, 10), units: [], walls: [], doors: [], windows: [], cores: [], shafts: [],
    circulation: [], drawing: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, ...p,
  } as FloorPlanVariantDTO;
}

describe('mergeLandings: Podest und Stichflur als eine Fläche', () => {
  // Podest 3 × 1,5 m, Stichflur 1,5 × 4 m an seiner rechten Kante nach oben: zusammen ein L
  const podest = rect(0, 0, 3, 1.5);
  const stich = rect(3, 0, 4.5, 4);
  const stair = rect(0, 1.5, 3, 5);
  const base = (): FloorPlanVariantDTO => variant({
    cores: [{ stair, landing: podest }],
    circulation: [{ kind: 'LANDING', polygon: podest }, { kind: 'LANDING', polygon: stich }, { kind: 'CORRIDOR', polygon: rect(10, 0, 12, 5) }],
    drawing: [
      { s: 'core', k: 'poly', p: podest, e: 'r20' }, { s: 'core', k: 'poly', p: stich, e: 'r21' },
      { s: 'core', k: 'poly', p: stair }, { s: 'core', k: 'line', p: [{ x: 0, y: 2 }, { x: 3, y: 2 }] }, { s: 'core', k: 'poly', p: podest },
    ],
  });

  it('eine Podestfläche in Erschließung, Kern und Zeichnung; Treppe und Gang bleiben', () => {
    const m = mergeLandings(base());
    const landings = m.circulation.filter((c) => c.kind === 'LANDING');
    expect(landings).toHaveLength(1);
    expect(landings[0]!.polygon).toHaveLength(6);
    expect(area(landings[0]!.polygon)).toBeCloseTo(3 * 1.5 + 1.5 * 4, 3);
    expect(m.circulation.filter((c) => c.kind === 'CORRIDOR')).toHaveLength(1);
    expect(m.cores[0]!.landing).toEqual(landings[0]!.polygon);
    expect(m.cores[0]!.stair).toEqual(stair);
    const polys = m.drawing!.filter((d) => d.s === 'core' && d.k === 'poly');
    // vorher drei Podest-Teilflächen (Podest doppelt, Stichflur), jetzt eine – keine Linie mehr zwischen Podest und Stichflur
    expect(polys).toHaveLength(2);
    expect(polys[0]!.p).toEqual(landings[0]!.polygon);
    expect(polys[0]!.e).toBe('r20');
    expect(polys[1]!.p).toEqual(stair);
    expect(m.drawing!.filter((d) => d.k === 'line')).toHaveLength(1);
  });
  it('Fuge bis 15 mm (nach dem Rückdrehen) gilt als verbunden; getrennte Podeste bleiben getrennt', () => {
    const gap = base();
    gap.circulation[1] = { kind: 'LANDING', polygon: rect(3.012, 0, 4.5, 4) };
    expect(mergeLandings(gap).circulation.filter((c) => c.kind === 'LANDING')).toHaveLength(1);
    const far = base();
    far.circulation[1] = { kind: 'LANDING', polygon: rect(6, 0, 7.5, 4) };
    const same = mergeLandings(far);
    expect(same).toBe(far);
  });
  it('ein einzelnes Podest bleibt unverändert', () => {
    const v = variant({ cores: [{ stair, landing: podest }], circulation: [{ kind: 'LANDING', polygon: podest }] });
    expect(mergeLandings(v)).toBe(v);
  });
});

describe('ausgelieferter Plan (placeDTO): Eckkern mit Stichflur', () => {
  type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
  const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../../test/fixtures/${p}`, import.meta.url)), 'utf8'));
  it('Ecke 96° (a-O-96-70x70 B6): rechtwinklig und zurückgedreht je Kern eine Podestfläche, Fläche = Podest + Stichflur', () => {
    const f = fx('eckMatrix/a-O-96-70x70-b6.skew.json');
    resetDeriveMemo();
    const accept = skewAcceptor(f.frame, f.skew);
    const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
    const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 3 });
    const before = raw.variants[0]!.circulation.filter((c) => c.kind === 'LANDING');
    expect(before.length, 'Fall ohne Stichflur – Testfall prüfen').toBeGreaterThan(1);
    const sum = before.reduce((s, c) => s + area(c.polygon), 0);
    for (const placed of [placeDTO<FloorPlanDTO>(raw, f.frame), placeDTO<FloorPlanDTO>(raw, f.frame, f.skew)]) {
      expect(placed.variants.length).toBeGreaterThan(0);
      for (const v of placed.variants) {
        const landings = v.circulation.filter((c) => c.kind === 'LANDING');
        expect(landings).toHaveLength(v.cores.length);
        // zurückgedreht nimmt der Kern den Keil der Ecke auf (hier rund 2 m²); rechtwinklig ist die Fläche exakt die Summe
        expect(Math.abs(area(landings[0]!.polygon) - sum)).toBeLessThan(v.skewStage ? 3 : 0.01);
        expect(v.cores[0]!.landing).toEqual(landings[0]!.polygon);
        // in der Zeichnung genau eine Fläche mit diesem Umriss
        expect(v.drawing!.filter((d) => d.s === 'core' && d.k === 'poly' && d.p === landings[0]!.polygon)).toHaveLength(1);
      }
    }
  }, 900_000);
});
