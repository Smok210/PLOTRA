import { describe, expect, it } from 'vitest';
import { blockToGenInput, blocksOfBuilding, planToBuilding, toMix, type BlockGeometry } from './adapter';

const block = (centerline: { x: number; y: number }[], extra: Partial<BlockGeometry> = {}): BlockGeometry => ({
  centerline,
  width: 13,
  numberOfFloors: 5,
  firstFloorHeight: 4,
  floorHeight: 3,
  ...extra,
});
const SN = { state: 'SN' as const };

describe('blockToGenInput', () => {
  it('Riegel entlang +x: Rechteck gegen den Uhrzeigersinn, Nord 0°, Rückabbildung auf die Mittellinie', () => {
    const r = blockToGenInput(block([{ x: 10, y: 5 }, { x: 35, y: 5 }], { partyEnds: { end: true } }), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input.outline.outer).toEqual([{ x: 0, y: 0 }, { x: 25000, y: 0 }, { x: 25000, y: 13000 }, { x: 0, y: 13000 }]);
    expect(r.input.northDeg).toBe(0);
    // Kante 1 = Endkappe (Trennwand zum Nachbarblock)
    expect(r.input.facadeTags).toEqual([{ edgeIndex: 1, tags: ['noWindows'] }]);
    expect(r.outlineM).toEqual([{ x: 10, y: -1.5 }, { x: 35, y: -1.5 }, { x: 35, y: 11.5 }, { x: 10, y: 11.5 }]);
    expect(r.input.building).toEqual({ storeys: 5, storeyHeight: 3000, slabThickness: 250, topFloorFFL: 13000 });
    expect(r.input.funding).toBe('free');
  });

  it('Riegel entlang +y: Plan-+Y zeigt nach Westen (270°); Gebäudedrehung wird berücksichtigt', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 0, y: 20 }]), SN);
    expect(r.ok && r.input.northDeg).toBe(270);
    const r2 = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }], { buildingRotationDeg: 90 }), SN);
    expect(r2.ok && r2.input.northDeg).toBe(270);
  });

  it('Winkel (rechtwinkliger Knick): L-Umriss mit 6 Ecken, Fläche = zwei Arme minus Überlappung', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], { width: 12 }), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const o = r.input.outline.outer;
    expect(o).toHaveLength(6);
    let a2 = 0;
    for (let i = 0; i < o.length; i++) a2 += o[i]!.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * o[i]!.y;
    expect(a2 / 2 / 1e6).toBeCloseTo(26 * 12 + 14 * 12, 6);
    for (const p of o) {
      expect(p.x % 125).toBe(0);
      expect(p.y % 125).toBe(0);
    }
  });

  it('schiefer Knick wird abgewiesen (Engine-Grundriss bleibt)', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 15 }]), SN);
    expect(r.ok).toBe(false);
  });

  it('Seiten-Tags landen auf den Längsseiten', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], { sideTags: { right: ['street'], left: ['court'] } }), SN);
    expect(r.ok && r.input.facadeTags).toEqual([{ edgeIndex: 0, tags: ['street'] }, { edgeIndex: 2, tags: ['court'] }]);
  });

  it('planToBuilding ist die Umkehrung des Blockrahmens', () => {
    const r = blockToGenInput(block([{ x: 3, y: 4 }, { x: 3 + 0.6 * 25, y: 4 + 0.8 * 25 }]), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Mitte der Startkappe = erster Mittellinienpunkt
    const p = planToBuilding({ x: 0, y: 6500 }, r.frame);
    expect(p.x).toBeCloseTo(3, 2);
    expect(p.y).toBeCloseTo(4, 2);
  });
});

describe('toMix', () => {
  it('Engine-Typen → Zimmerzahl, normiert', () => {
    expect(toMix({ Studio: 1, '2-bed': 2, '3-bed': 1 })).toEqual([
      { unitType: '1Zi', share: 0.25 },
      { unitType: '3Zi', share: 0.5 },
      { unitType: '4Zi', share: 0.25 },
    ]);
  });
  it('leer → Standardmix', () => {
    expect(toMix(undefined).map((m) => m.unitType)).toEqual(['2Zi', '3Zi', '4Zi']);
  });
});

describe('blocksOfBuilding', () => {
  it('erkennt Trennwände an gemeinsamen Blockenden', () => {
    const mk = (cl: { x: number; y: number }[]) => ({ centerline: cl, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 });
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 20, y: 0 }]), mk([{ x: 20, y: 0 }, { x: 45, y: 0 }])] },
      transformation: { rotation: 0 },
    });
    expect(bs.map((b) => b.partyEnds)).toEqual([{ start: false, end: true }, { start: true, end: false }]);
  });
});
