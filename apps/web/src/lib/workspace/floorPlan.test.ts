import { describe, expect, it } from 'vitest';
import { boundaryRings, ringArea, roomSchema, type FloorPlan, type PlanUnit } from './floorPlan';

const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1]
];

describe('floorPlan', () => {
  it('finds the outer boundary of a triangulated rectangle', () => {
    const tris = [
      [[0, 0], [10, 0], [10, 6]],
      [[0, 0], [10, 6], [0, 6]]
    ] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(1);
    expect(Math.abs(ringArea(rings[0]))).toBeCloseTo(60, 5);
    expect(rings[0]).toHaveLength(4);
  });

  it('returns one outline for an L-shaped unit made of two rectangles (T-junction)', () => {
    // A: 0–4 × 0–2, B: 0–6 × 2–5 – A's corner (4, 2) lies on B's lower edge
    const tris = [
      [[0, 0], [4, 0], [4, 2]],
      [[0, 0], [4, 2], [0, 2]],
      [[0, 2], [6, 2], [6, 5]],
      [[0, 2], [6, 5], [0, 5]]
    ] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(1);
    expect(Math.abs(ringArea(rings[0]))).toBeCloseTo(26, 5);
    expect(rings[0]).toHaveLength(6);
  });

  it('zones a one-sided 2-bed unit: rooms on the facade, bath and hall at the core', () => {
    // unit 12 m along the facade (y = 0), 7 m deep; core behind it at y > 7
    const unit: PlanUnit = { key: '0:0', blockIndex: 0, unitIndex: 0, type: '2-bed', nia: 84, gfa: 90, ring: rect(0, 0, 12, 7), rings: [rect(0, 0, 12, 7)], tris: [] };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [rect(3, 7.2, 9, 12)], outline: [], bounds: { minX: 0, minY: 0, maxX: 12, maxY: 12 } };
    const s = roomSchema(unit, plan)!;
    expect(s).not.toBeNull();
    expect(s.through).toBe(false);
    const kinds = s.rooms.map((r) => r.kind);
    expect(kinds.filter((k) => k === 'bed')).toHaveLength(2);
    expect(kinds).toContain('living');
    expect(kinds).toContain('bath');
    // room areas add up to the unit
    expect(s.rooms.reduce((a, r) => a + r.area, 0)).toBeCloseTo(84, 3);
    // every habitable room has daylight
    expect(s.rooms.filter((r) => r.kind === 'living' || r.kind === 'bed').every((r) => r.daylight)).toBe(true);
  });

  it('reports too narrow rooms instead of hiding them', () => {
    const unit: PlanUnit = { key: '0:1', blockIndex: 0, unitIndex: 1, type: '3-bed', nia: 50, gfa: 55, ring: rect(0, 0, 8, 6.2), rings: [rect(0, 0, 8, 6.2)], tris: [] };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [rect(2, 6.4, 6, 9)], outline: [], bounds: { minX: 0, minY: 0, maxX: 8, maxY: 9 } };
    const s = roomSchema(unit, plan)!;
    expect(s.issues.length).toBeGreaterThan(0);
  });

  it('leaves non-rectangular units to the later generator', () => {
    const unit: PlanUnit = { key: '0:2', blockIndex: 0, unitIndex: 2, type: '2-bed', nia: 80, gfa: 85, ring: [[0, 0], [10, 0], [10, 4], [5, 4], [5, 10], [0, 10]], rings: [], tris: [] };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [], outline: [], bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } };
    expect(roomSchema(unit, plan)).toBeNull();
  });
});
