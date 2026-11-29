/**
 * Eckkern mit Laubengängen (Nutzer 29.11.2026): Winkel aus zwei Schenkeln als ein Eckabschnitt, Kern in der Innenecke, Galerien an beiden
 * Innenseiten; nur auf Wunsch (Umriss `eckkern`).
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/index.js';
import { chooseFamily } from '../src/typologies.js';

const lBuilding = (eckkern: boolean, legs: [number, number] = [28, 28], depth = 11) => ({
  id: 'b1', type: 'building',
  footprint: { type: 'polyline', points: [{ x: 0, y: legs[1] }, { x: 0, y: 0 }, { x: legs[0], y: 0 }], width: depth, alignment: 'center', ...(eckkern ? { eckkern: true } : {}) },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: legs[1] }, { x: 0, y: 0 }, { x: legs[0], y: 0 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, typologyId: 'x', variantId: '1', floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'] }] },
  properties: { isLocked: false, isVisible: true },
}) as never;

const regen = (b: unknown) => regenerateBuilding({ projectId: 'p', building: b as never, blockPlanGenerationParamsList: [{ buildingId: 'b1', blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'floors' } } as never);

describe('Eckkern mit Laubengängen', () => {
  it('nie automatisch gewählt', () => {
    expect(chooseFamily({ width: 11, length: 56, startGable: true, endGable: true, corner: true, laubengang: true })).not.toMatch(/^LGE/);
    expect(chooseFamily({ width: 11, length: 56, startGable: true, endGable: true, corner: true, laubengang: true, eckkern: true })).toMatch(/^LGE\d_corner$/);
  });

  it('Winkel 28 × 28 m, 11 m tief: ein Eckabschnitt, ein Kern an der Innenecke, zwei Galerien an den Innenseiten', () => {
    const r: any = regen(lBuilding(true));
    expect(r.success).toBe(true);
    const b = r.plotraObjects[0];
    expect(b.footprint.eckkern).toBe(true);
    const blocks = b.detailing.blocks;
    expect(blocks).toHaveLength(1);
    const t = blocks[0].teilung;
    expect(blocks[0].typologyId).toMatch(/^LGE\d_corner$/);
    expect(t.access).toBe('laubengang');
    expect(t.eckkern).toBe(true);
    expect(t.cores).toHaveLength(1);
    expect(t.galleries).toHaveLength(2);
    // Kern an der Innenecke: Innenecke des Winkels liegt bei (+5,5, +5,5) (Schenkel entlang der Achsen, 11 m tief, Mittellinie im Ursprung)
    const c = t.cores[0].rect;
    const cx = c.reduce((s: number, p: any) => s + p.x, 0) / c.length;
    const cy = c.reduce((s: number, p: any) => s + p.y, 0) / c.length;
    expect(Math.hypot(cx - 5.5, cy - 5.5)).toBeLessThan(5);
    // Galerien an den Innenseiten (x > 0 bzw. y > 0 des jeweiligen Schenkels)
    for (const g of t.galleries) {
      const gx = g.rect.reduce((s: number, p: any) => s + p.x, 0) / 4;
      const gy = g.rect.reduce((s: number, p: any) => s + p.y, 0) / 4;
      expect(gx > 0 && gy > 0).toBe(true);
    }
    expect(t.fields.length).toBeGreaterThanOrEqual(5);
    // Vorschau ohne Ampel (der Generator plant den Winkel selbst)
    expect(t.fields.every((f: any) => f.fit === undefined)).toBe(true);
  });

  it('ohne Wunsch bzw. mit zu langen Schenkeln wie bisher', () => {
    const plain: any = regen(lBuilding(false));
    expect(plain.plotraObjects[0].detailing.blocks.some((bl: any) => /^LGE/.test(bl.typologyId))).toBe(false);
    const long: any = regen(lBuilding(true, [40, 28]));
    expect(long.plotraObjects[0].detailing.blocks.some((bl: any) => /^LGE/.test(bl.typologyId))).toBe(false);
  });
});
