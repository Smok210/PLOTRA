import { describe, expect, it } from 'vitest';
import { modelToWorld, worldToModel } from './interiorScene';

describe('Möbel aus dem Bild zurück in den Plan (Dok. 117 §5.6)', () => {
  it('worldToModel kehrt modelToWorld um, auch bei gedrehtem Gebäude und schiefem Rahmen', () => {
    const part = { frame: { o: { x: 3, y: -2 }, ox: { x: 103, y: 8 }, oy: { x: -7, y: 98 } } } as any;
    for (const rotation of [0, 37, -120]) {
      const t = { part, transformation: { position: { x: 12, y: -40 }, rotation } } as any;
      for (const p of [[0, 0], [4.2, 1.5], [-3, 7.75]] as [number, number][]) {
        const w = modelToWorld(t, p, 6);
        const back = worldToModel(t, { x: w.x, z: w.z });
        expect(back[0]).toBeCloseTo(p[0], 6);
        expect(back[1]).toBeCloseTo(p[1], 6);
      }
    }
  });
});
