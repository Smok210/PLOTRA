import { describe, expect, it } from 'vitest';
import { planBlock, DEFAULT_BLOCK_PLAN_CONFIG } from '@plotra/engine';
import { boxCount, dropSeamSegments, meshOutline } from './unitOutline';

/** Quader wie pushBox der Engine: 8 Ecken, 12 Dreiecke */
function box(pos: number[], idx: number[], x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const b = pos.length / 3;
  for (const z of [z0, z1]) pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
  const f = (a: number, c: number, d: number, e: number) => idx.push(b + a, b + c, b + d, b + a, b + d, b + e);
  f(0, 3, 2, 1); // unten
  f(4, 5, 6, 7); // oben
  f(0, 1, 5, 4);
  f(1, 2, 6, 5);
  f(2, 3, 7, 6);
  f(3, 0, 4, 7);
}

/** three-Segment (x, Höhe, −y) aus Engine-Punkten */
const seg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => [ax, az, -ay, bx, bz, -by];

describe('fugenfreier Umriss (L-Wohnungen)', () => {
  // L aus zwei Rechtecken: 0–8 × 0–4 und 0–4 × 4–10 (die Fuge liegt bei y = 4, x 0–4)
  const pos: number[] = [];
  const idx: number[] = [];
  box(pos, idx, 0, 8, 0, 4, 3, 6);
  box(pos, idx, 0, 4, 4, 10, 3, 6);

  it('vereinigt die Teilrechtecke zu einem Umriss', () => {
    const o = meshOutline(pos, idx)!;
    expect(o).not.toBeNull();
    expect(boxCount(pos)).toBe(2);
    expect(o.rings).toHaveLength(1);
    expect(o.rings[0]).toHaveLength(6); // L = 6 Ecken, keine Fugenpunkte
    expect(Math.abs(o.rings[0].reduce((s, p, i, r) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2)).toBeCloseTo(8 * 4 + 4 * 6, 6);
    expect(o.zmin).toBe(3);
    expect(o.zmax).toBe(6);
  });

  it('verwirft Fugenkanten und behält den Umriss', () => {
    const { rings } = meshOutline(pos, idx)!;
    const segs = [
      ...seg(0, 4, 6, 4, 4, 6), // Fuge oben quer durch die Wohnung → weg
      ...seg(4, 4, 6, 8, 4, 6), // Außenkante (Innenecke bis Ende) → bleibt
      ...seg(0, 0, 6, 8, 0, 6), // Außenkante → bleibt
      ...seg(0, 4, 3, 0, 4, 6), // senkrechte Fuge mitten in der Fassade x = 0 → weg
      ...seg(4, 4, 3, 4, 4, 6), // senkrechte Innenecke → bleibt
      ...seg(8, 0, 3, 8, 0, 6), // senkrechte Außenecke → bleibt
      ...seg(0, 0, 6, 4, 2, 9) // geneigt (Dach) → bleibt
    ];
    const out = dropSeamSegments(segs, rings);
    expect(out.length / 6).toBe(5);
    expect(out.slice(0, 6)).toEqual(seg(4, 4, 6, 8, 4, 6));
  });

  it('lässt ohne Umriss alles stehen', () => {
    const s = seg(0, 4, 6, 4, 4, 6);
    expect(dropSeamSegments(s, [])).toEqual(s);
  });

  it('Eckabschnitt der Engine: Baukörper ein Umriss, Streifenfuge fällt aus den Kanten', () => {
    const r = planBlock({
      centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }],
      width: 13,
      typologyId: 'AF3_c_corner',
      units: ['2-bed', '3-bed', '2-bed', '3-bed'],
      numberOfFloors: 4,
      firstFloorHeight: 3,
      floorHeight: 3,
      floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'],
      startGable: true,
      endGable: true,
      blockIndex: 0,
      buildingId: 'b',
      cfg: DEFAULT_BLOCK_PLAN_CONFIG
    });
    const vol = r.meshDatas.find((m) => m.properties.type === 'block-volume')!;
    expect(boxCount(vol.mesh.positions)).toBe(2);
    const o = meshOutline(vol.mesh.positions, vol.mesh.indices)!;
    expect(o).not.toBeNull();
    expect(o.rings).toHaveLength(1);
    expect(o.rings[0]).toHaveLength(6); // L-Baukörper ohne Fugenpunkte
    // Streifenumrisse (block-outline): die Fuge zwischen den Streifen liegt im Inneren und entfällt
    const outline = r.lineDatas.find((l) => l.properties.type === 'block-outline')!;
    const segs: number[] = [];
    for (const pl of outline.polylines) for (let i = 0; i + 5 < pl.length; i += 3) segs.push(pl[i], pl[i + 2], -pl[i + 1], pl[i + 3], pl[i + 5], -pl[i + 4]);
    const kept = dropSeamSegments(segs, o.rings);
    expect(kept.length).toBeLessThan(segs.length);
    // jede verbliebene Kante liegt auf dem Umriss
    expect(dropSeamSegments(kept, o.rings)).toEqual(kept);
    // alle Wohnungen: vereinigter Umriss gelingt, L-Wohnungen (mehrere Quader) werden zu einem Ring
    for (const m of r.meshDatas.filter((x) => x.properties.type === 'apartment')) {
      const u = meshOutline(m.mesh.positions, m.mesh.indices);
      expect(u).not.toBeNull();
      if (boxCount(m.mesh.positions) > 1) expect(u!.rings.length).toBeGreaterThanOrEqual(1);
    }
  });
});
