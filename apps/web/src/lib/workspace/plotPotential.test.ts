import { describe, expect, it } from 'vitest';
import { ASSUMED_GRZ, plotPotential, storeysFromContext } from './plotPotential';

describe('plotPotential', () => {
  it('rechnet mit GRZ und GFZ aus dem Bebauungsplan', () => {
    const p = plotPotential(3566, { grz: 0.4, gfz: 1.2, storeys: 3 }, null)!;
    expect(p.basis).toBe('bplan');
    expect(p.footprint).toBeCloseTo(1426.4, 1);
    expect(p.gfa).toBeCloseTo(4279.2, 1);
    expect(p.units).toEqual([42, 53]);
    expect(p.assumed).toEqual([]);
  });

  it('leitet die GFZ aus GRZ und Vollgeschossen ab', () => {
    const p = plotPotential(1000, { grz: 0.3, storeys: 4 }, null)!;
    expect(p.gfa).toBeCloseTo(1200);
    expect(p.gfz).toBeCloseTo(1.2);
  });

  it('leitet die GRZ aus GFZ und Geschossen ab, ohne sie als angenommen zu kennzeichnen', () => {
    const p = plotPotential(1000, { gfz: 1.5, storeys: 5 }, null)!;
    expect(p.grz).toBeCloseTo(0.3);
    expect(p.assumed).toEqual([]);
  });

  it('nimmt Geschosse aus der Umgebung, wenn der Plan keine nennt', () => {
    const p = plotPotential(1000, { grz: 0.4 }, { storeysMedian: 4.4 })!;
    expect(p.storeys).toBe(4);
    expect(p.assumed).toContain('storeys');
  });

  it('schätzt nach § 34 mit angenommener GRZ und mittlerer Geschosszahl', () => {
    const p = plotPotential(2000, null, { storeysMedian: 5, storeysMax: 6 })!;
    expect(p.basis).toBe('surroundings');
    expect(p.grz).toBe(ASSUMED_GRZ);
    expect(p.gfa).toBeCloseTo(4000);
    expect(p.assumed).toEqual(['grz']);
  });

  it('gibt ohne Grundlage null zurück', () => {
    expect(plotPotential(1000, null, null)).toBeNull();
    expect(plotPotential(1000, { grz: 0.4 }, null)).toBeNull();
    expect(plotPotential(0, { gfz: 1 }, null)).toBeNull();
  });
});

describe('storeysFromContext', () => {
  const sq = (x: number, y: number, s: number) => [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s }
  ];
  const plot = sq(0, 0, 40);
  it('nimmt Gebäude im Umkreis, je Gebäude den höchsten Teil, ohne Gebäude im Grundstück', () => {
    const r = storeysFromContext(plot, [
      { id: 'a1', buildingId: 'a', polygon: sq(60, 0, 15), height: 12 },
      { id: 'a2', buildingId: 'a', polygon: sq(60, 20, 15), height: 18 },
      { id: 'b', polygon: sq(-40, 0, 15), height: 9 },
      { id: 'c', polygon: sq(10, 10, 10), height: 30 },
      { id: 'd', polygon: sq(500, 0, 15), height: 30 },
      { id: 'e', polygon: sq(0, 60, 4), height: 6 }
    ])!;
    expect(r).toEqual({ storeysMin: 3, storeysMax: 6, storeysMedian: 4.5 });
  });
  it('gibt ohne passende Gebäude null zurück', () => {
    expect(storeysFromContext(plot, [])).toBeNull();
  });
});
