import { describe, expect, it } from 'vitest';
import { sectionVariants, getVariant } from '@plotra/engine/typologies';
import { DEFAULT_GLOBAL_INPUTS } from '../defaults';
import { divisionShapes, variantKey } from './divisionPreview';
import { shapeBounds } from './planThumbs';
import { extractFloor } from './floorPlan';
import type { Block, BuildingObject } from '../types';

describe('Teilungsvarianten: Vorschau aus der echten Auslegung der Engine', () => {
  const centerline = [{ x: 0, y: 0 }, { x: 30, y: 0 }];
  const cfg = DEFAULT_GLOBAL_INPUTS.blockPlanConfig;
  const variants = sectionVariants({ centerline, typologyId: 'AF3_a', variantId: '1' }, { width: 13, startGable: true, endGable: true, cfg });

  it('je Variante Umriss in echter Größe, Wohnungen wie die Variante, Kerne', async () => {
    expect(variants.length).toBeGreaterThan(3);
    const shapes = await divisionShapes({
      block: { centerline, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), isFlipped: false, zOffset: 0 },
      blockIndex: 0,
      width: 13,
      startGable: true,
      endGable: true,
      cfg,
      variants: variants.map((v) => ({ typologyId: v.typologyId, variantId: v.variantId }))
    });
    let checked = 0;
    for (const v of variants) {
      const s = shapes.get(variantKey(v))!;
      expect(s, variantKey(v)).toBeDefined();
      if (v.typologyId === 'Generic_straight') continue;
      const b = shapeBounds(s)!;
      // maßstäblich: Abschnitt 30 × 13 m, nicht auf ein festes Bildfeld gestreckt
      expect(b.maxX - b.minX).toBeCloseTo(30, 1);
      expect(b.maxY - b.minY).toBeCloseTo(13, 1);
      expect(s.units.length, variantKey(v)).toBe(getVariant(v.typologyId, v.variantId).units.length);
      expect(s.cores.length).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
    // Wohnungen und Kerne füllen das Geschoss (Wohnungsgrenzen = Achsen der Trennwände)
    const s0 = shapes.get(variantKey(variants.find((v) => v.typologyId !== 'Generic_straight')!))!;
    const area = (r: [number, number][]) => Math.abs(r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);
    const filled = [...s0.units.map((u) => u.ring), ...s0.cores].reduce((a, r) => a + area(r), 0);
    expect(filled).toBeGreaterThan(0.85 * 30 * 13);
    expect(filled).toBeLessThanOrEqual(30 * 13 + 0.5);
  });

  it('die Vorschau einer Variante zeigt genau die Wohnungen, die ein Klick (regenerateBuilding) erzeugt', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b1',
      type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 48, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const first = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    const blocks = (first.detailing as { blocks: Block[] }).blocks;
    expect(blocks.length).toBeGreaterThan(1);
    const bl = blocks[0];
    const vs = sectionVariants({ centerline: bl.centerline, typologyId: bl.typologyId, variantId: bl.variantId }, { width: 13, startGable: true, endGable: false, cfg });
    const pick = vs.find((v) => !v.current && v.typologyId !== 'Generic_straight')!;
    expect(pick).toBeDefined();
    const changed = structuredClone(first) as BuildingObject;
    Object.assign((changed.detailing as { blocks: Block[] }).blocks[0], { typologyId: pick.typologyId, variantId: pick.variantId });
    const after = eng.regenerateBuilding({ building: changed as never, options: { changedParameter: 'detailing' } }).plotraObjects[0] as unknown as BuildingObject;
    const ab = (after.detailing as { blocks: Block[] }).blocks[0];
    const shapes = await divisionShapes({ block: ab, blockIndex: 0, width: 13, startGable: true, endGable: false, cfg, variants: [pick] });
    const preview = shapes.get(variantKey(pick))!;
    const real = extractFloor(after, 1)!.units.filter((u) => u.blockIndex === 0);
    expect(real.length).toBeGreaterThan(1);
    expect(ab.variantId).toBe(pick.variantId);
    const key = (r: [number, number][]) => r.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).sort().join(';');
    expect(preview.units.map((u) => key(u.ring)).sort()).toEqual(real.map((u) => key(u.ring)).sort());
  });
});
