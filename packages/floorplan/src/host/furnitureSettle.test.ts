import { describe, expect, it } from 'vitest';
import { checkClearances, type CPart } from '@plotra/engine/clearances';
import { settleFurniture, settleVariantFurniture } from './furnitureSettle';
import type { FloorPlanModelDTO } from './model';
import type { FloorPlanVariantDTO } from './dto';

/** Raum 4 × 4 m (Achsen), Wände 0,20 m; Modellrahmen = Gebäuderahmen */
function room(furniture: FloorPlanModelDTO['furniture']): FloorPlanModelDTO {
  const wall = (id: string, a: [number, number], b: [number, number]) => ({ id, a, b, thickness: 0.2, kind: 'innen' }) as unknown as FloorPlanModelDTO['walls'][number];
  return {
    frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
    walls: [wall('w1', [0, 0], [4, 0]), wall('w2', [4, 0], [4, 4]), wall('w3', [4, 4], [0, 4]), wall('w4', [0, 4], [0, 0])],
    doors: [], windows: [], openings: [], balconies: [], furniture,
    rooms: [{ id: 'r1', type: 'ZIMMER', at: [2, 2] } as unknown as FloorPlanModelDTO['rooms'][number]],
  };
}
const poly = [{ x: 0.1, y: 0.1 }, { x: 3.9, y: 0.1 }, { x: 3.9, y: 3.9 }, { x: 0.1, y: 3.9 }];
const wardrobe = (offset: number, t = 2) => ({ id: 'm1', type: 'kleiderschrank', roomId: 'r1', refWallId: 'w1', t, offset, rotation: 0, w: 1.2, d: 0.6 }) as FloorPlanModelDTO['furniture'][number];
const errors = (md: FloorPlanModelDTO) => checkClearances(md as unknown as CPart).filter((f) => f.severity === 'error');

describe('Möbel aus den Wänden rücken', () => {
  it('Schrank 5 cm in der Wand: rückt an die Wandfläche, ohne Fehler', () => {
    const md = room([wardrobe(0.05)]);
    expect(errors(md).map((f) => f.code)).toContain('MOEBEL-STELLFLAECHE');
    const r = settleFurniture(md, [poly]);
    expect(errors(r.model)).toEqual([]);
    const f = r.model.furniture[0]!;
    expect(f.offset).toBeGreaterThanOrEqual(0.09);
    expect(f.offset).toBeLessThan(0.2);
    expect(r.moved.get('m1')!.y).toBeGreaterThan(0);
  });
  it('ohne Fehler bleibt alles unverändert', () => {
    const md = room([wardrobe(0.1)]);
    const r = settleFurniture(md, [poly]);
    expect(r.moved.size).toBe(0);
    expect(r.model.furniture[0]).toEqual(md.furniture[0]);
  });
  it('Zeichnung rückt mit dem Modell', () => {
    const md = room([wardrobe(0.05)]);
    const v = { model: [md], units: [{ index: 1, rooms: [{ polygon: poly }] }], drawing: [{ s: 'furniture', k: 'poly', e: 'm1', p: [{ x: 1.4, y: 0.05 }, { x: 2.6, y: 0.05 }] }, { s: 'wall', k: 'poly', p: [{ x: 0, y: 0 }] }] } as unknown as FloorPlanVariantDTO;
    const out = settleVariantFurniture(v);
    const dy = out.drawing[0]!.p[0]!.y - 0.05;
    expect(dy).toBeCloseTo(out.model![0]!.furniture[0]!.offset - 0.05, 3);
    expect(out.drawing[1]).toBe(v.drawing[1]);
  });
});
