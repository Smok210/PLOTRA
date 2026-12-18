// Dok. 131 §17: gespeicherte Muster greifen im echten Generator – auch wo die Ableitung vorher scheiterte:
// Budget verbraucht vor dem eigenen Muster (Riegel Whg. 1), Tagseite an einer anderen Fassade (Winkel Whg. 7),
// abgeleitet, aber gegen eingebaute Muster verloren (Lang Whg. 2). Messung 18.12.2026: 15 von 16 Wohnungen.
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, resultToDTO, type BlockGeometry } from '../../src/host';
import { planPatternFromPlan } from '../../src/host/planPatternRequest';

const BLOCKS: Record<string, BlockGeometry> = {
  Riegel: {
    centerline: [
      { x: -12.5, y: 0 },
      { x: 12.5, y: 0 },
    ],
    width: 13,
    numberOfFloors: 5,
    firstFloorHeight: 3,
    floorHeight: 3,
  },
  Winkel: {
    centerline: [
      { x: 0, y: 0 },
      { x: 24, y: 0 },
      { x: 24, y: 24 },
    ],
    width: 12.5,
    numberOfFloors: 5,
    firstFloorHeight: 3,
    floorHeight: 3,
  },
  Lang: {
    centerline: [
      { x: -20, y: 0 },
      { x: 20, y: 0 },
    ],
    width: 12,
    numberOfFloors: 4,
    firstFloorHeight: 3,
    floorHeight: 3,
  },
};
const SETTINGS = {
  state: 'SN' as const,
  mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 },
  effort: 'fast' as const,
  // wie die Aufträge der App (apps/api floorplans.ts); mit 4 Varianten lässt die Auswahl je Typologie nur 2 Pläne zu
  nVariants: 10,
};

/** Wohnung `index` des besten Plans als Muster speichern (Grundzuschlag) und neu rechnen: Wohnungen aus dem Muster je Variante */
function useOf(block: keyof typeof BLOCKS, index: number): { hits: number[]; derivations: string[] } {
  const g = BLOCKS[block]!;
  const a = blockToGenInput(g, SETTINGS);
  if (!a.ok) throw new Error('Eingabe');
  const v = resultToDTO(generate(a.input), a.frame, {
    buildingId: 'b',
    blockIndex: 0,
    attribution: null,
    maxVariants: 1,
  }).variants[0]!;
  const r = planPatternFromPlan({
    after: v,
    unitIndex: index,
    label_de: `Einsatz ${block} ${index}`,
    state: 'SN',
  } as never);
  expect(r.reproduced).toBe(true);
  const p = r.pattern as { id: string };
  const b = blockToGenInput(g, { ...SETTINGS, customPatterns: [p as never] });
  if (!b.ok) throw new Error('Eingabe');
  const w = generate(b.input);
  const units = w.variants.flatMap((x) => x.floor.units.filter((u) => u.patternId === p.id));
  return {
    hits: w.variants.map((x) => x.floor.units.filter((u) => u.patternId === p.id).length),
    derivations: units.map((u) => u.derivationId),
  };
}

describe('gespeicherte Muster greifen im Generator (Dok. 131 §17)', () => {
  it('Winkel Whg. 2: Muster im besten Plan (mit 10 Varianten wie in der App)', () => {
    const { hits } = useOf('Winkel', 2);
    expect(hits[0]).toBeGreaterThan(0);
  }, 1_800_000);

  it('Riegel Whg. 1: eigenes Muster wird vor dem Budgetende versucht', () => {
    const { hits } = useOf('Riegel', 1);
    expect(hits[0]).toBeGreaterThan(0);
  }, 1_800_000);

  it('Winkel Whg. 7: Muster mit der Giebelwand als Tagseite', () => {
    const { hits, derivations } = useOf('Winkel', 7);
    expect(Math.max(...hits)).toBeGreaterThan(0);
    // abgeleitet mit einer anderen Fassade als Tagseite (Kennung …:tag<Seite>)
    expect(derivations.some((d) => /:tag[SNWE]/.test(d))).toBe(true);
  }, 1_800_000);

  it('Lang Whg. 2: abgeleitetes Muster geht den eingebauten vor', () => {
    const { hits } = useOf('Lang', 2);
    expect(hits[0]).toBeGreaterThan(0);
  }, 1_800_000);
});
