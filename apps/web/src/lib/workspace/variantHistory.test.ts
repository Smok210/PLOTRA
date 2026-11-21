import { describe, expect, it } from 'vitest';
import type { PlotraObject } from '../types';
import {
  VARIANT_HISTORY_LIMIT,
  currentVariantIndex,
  footprintShape,
  pushVariant,
  replaceZoneObjects,
  shapeCounts,
  shapeSummary,
  type GenerationVariant,
  type VariantHistory
} from './variantHistory';

const P = (x: number, y: number) => ({ x, y });
const tf = { position: P(0, 0), rotation: 0 };
const props = { isLocked: false, isVisible: true };

function building(id: string, points: { x: number; y: number }[], locked = false): PlotraObject {
  return { id, type: 'building', footprint: { type: 'polyline', points, width: 12, alignment: 'center' }, transformation: tf, properties: { ...props, isLocked: locked } } as unknown as PlotraObject;
}
function tree(id: string, x: number, y: number): PlotraObject {
  return { id, type: 'tree', transformation: { position: P(x, y), rotation: 0 }, properties: props } as unknown as PlotraObject;
}
const zone = { id: 'z1', type: 'zone', properties: { ...props, type: 'generative-zone' } } as unknown as PlotraObject;
const zonePoly = [P(0, 0), P(100, 0), P(100, 100), P(0, 100)];

function variant(seed: number, objects: PlotraObject[]): Omit<GenerationVariant, 'nr'> {
  return { at: seed, seed, buildings: objects.filter((o) => o.type === 'building').length, shapes: shapeCounts(objects), objects };
}

describe('Variantenverlauf', () => {
  it('erkennt die Formen aus der Mittellinie', () => {
    expect(footprintShape({ type: 'polyline', points: [P(0, 0), P(30, 0)], width: 12, alignment: 'center' })).toBe('row');
    expect(footprintShape({ type: 'polyline', points: [P(0, 0), P(30, 0), P(30, 30)], width: 12, alignment: 'center' })).toBe('l');
    expect(footprintShape({ type: 'polyline', points: [P(0, 0), P(30, 0), P(30, 30), P(0, 30)], width: 12, alignment: 'center' })).toBe('u');
    expect(footprintShape({ type: 'polyline', points: [P(0, 0), P(30, 0), P(30, 30), P(0, 30), P(0, 0)], width: 12, alignment: 'center' })).toBe('ring');
    expect(footprintShape({ type: 'polygon', polygon: [P(0, 0), P(10, 0), P(10, 10)] })).toBe('block');
    const objs = [building('a', [P(10, 10), P(10, 40), P(40, 40), P(40, 10)]), building('b', [P(60, 10), P(90, 10)]), building('c', [P(60, 50), P(90, 50)])];
    expect(shapeSummary(shapeCounts(objs))).toBe('U + 2 rows');
  });

  it('merkt höchstens 8 Generierungen je Zone, getrennt nach Zone, neueste zuerst', () => {
    let h: VariantHistory = {};
    for (let i = 1; i <= 11; i++) h = pushVariant(h, 'z1', variant(i, [building(`b${i}`, [P(10, 10), P(40, 10)])]));
    h = pushVariant(h, 'z2', variant(99, [building('x', [P(10, 10), P(40, 10)])]));
    expect(h.z1).toHaveLength(VARIANT_HISTORY_LIMIT);
    expect(h.z1.map((v) => v.seed)).toEqual([11, 10, 9, 8, 7, 6, 5, 4]);
    expect(h.z1[0].nr).toBe(11);
    expect(h.z2).toHaveLength(1);
    expect(h.z2[0].nr).toBe(1);
  });

  it('Wiederherstellen setzt die gemerkten Objekte ein und ersetzt die aktuelle Bebauung der Zone', () => {
    const first = [building('a1', [P(10, 10), P(40, 10)]), tree('t1', 50, 50)];
    const second = [building('b1', [P(10, 10), P(10, 40), P(40, 40)])];
    const outside = building('out', [P(200, 10), P(240, 10)]);
    const lockedIn = building('lock', [P(70, 70), P(90, 70)], true);
    let h: VariantHistory = {};
    h = pushVariant(h, 'z1', variant(1, first));
    h = pushVariant(h, 'z1', variant(2, second));
    // Stand nach der zweiten Generierung
    let scene = replaceZoneObjects(replaceZoneObjects([zone, outside, lockedIn], first, zonePoly), second, zonePoly);
    expect(scene.map((o) => o.id)).toEqual(['z1', 'out', 'lock', 'b1']);
    expect(currentVariantIndex(h.z1, scene)).toBe(0);
    // erste wiederherstellen
    scene = replaceZoneObjects(scene, h.z1[1].objects, zonePoly);
    expect(scene.map((o) => o.id)).toEqual(['z1', 'out', 'lock', 'a1', 't1']);
    expect(scene.find((o) => o.id === 'a1')).toBe(first[0]);
    expect(currentVariantIndex(h.z1, scene)).toBe(1);
    // nochmals dieselbe: keine doppelten ids
    scene = replaceZoneObjects(scene, h.z1[1].objects, zonePoly);
    expect(scene.map((o) => o.id)).toEqual(['z1', 'out', 'lock', 'a1', 't1']);
    // nach einer Bearbeitung (neues Objekt, gleiche id) gilt die Variante nicht mehr als eingesetzt (Review 21.11.2026)
    scene = scene.map((o) => (o.id === 'a1' ? { ...o } : o));
    expect(currentVariantIndex(h.z1, scene)).toBe(-1);
  });
});
