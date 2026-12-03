import { describe, expect, it } from 'vitest';
import { buildingToContext } from './buildingToContext';
import { normalizeContextBuildings } from '../scene/contextData';
import type { BuildingObject } from '../types';

const ref: [number, number] = [13.74, 51.05];
const quader = (): BuildingObject =>
  ({
    id: 'b1',
    type: 'building',
    footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }] },
    transformation: { position: { x: 100, y: 50 }, rotation: 0 },
    detailing: { type: 'volume', height: 15, functionId: 'f' },
    properties: { isVisible: true, isLocked: false }
  }) as unknown as BuildingObject;

describe('Gebäude → Umgebungsgebäude', () => {
  it('Volumen: ein Teil mit Grundriss an derselben Stelle und gleicher Höhe, Quelle „user“', () => {
    const e = buildingToContext(quader(), ref, -1)!;
    expect(e.source).toBe('user');
    expect(e.mapboxBuildingId).toBe(-1);
    expect(e.parts).toHaveLength(1);
    expect(e.parts[0]!.height).toBe(15);
    const n = normalizeContextBuildings([e], ref);
    expect(n).toHaveLength(1);
    const xs = n[0]!.polygon.map((p) => p.x), ys = n[0]!.polygon.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(100, 1);
    expect(Math.max(...xs)).toBeCloseTo(120, 1);
    expect(Math.min(...ys)).toBeCloseTo(50, 1);
    expect(Math.max(...ys)).toBeCloseTo(62, 1);
    expect(n[0]!.height).toBe(15);
  });
});
