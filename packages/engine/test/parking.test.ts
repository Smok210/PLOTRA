import { describe, expect, it } from 'vitest';
import { availableTypologies, parkingLayout } from '../src/parking.js';

// Reference values for fixed inputs – the layout must reproduce them exactly.
const CASES = [{"poly": [{"x": 0, "y": 0}, {"x": 60, "y": 0}, {"x": 60, "y": 40}, {"x": 0, "y": 40}], "props": {}, "expected": {"spotCount": 88, "markings": 101, "hatching": 0}}, {"poly": [{"x": 0, "y": 0}, {"x": 60, "y": 0}, {"x": 60, "y": 40}, {"x": 0, "y": 40}], "props": {"spotAngle": 75, "spotDepth": 5.3, "aisleWidth": 5.2}, "expected": {"spotCount": 84, "markings": 121, "hatching": 76}}, {"poly": [{"x": 0, "y": 0}, {"x": 80, "y": 0}, {"x": 70, "y": 55}, {"x": 5, "y": 45}], "props": {"spotAngle": 45, "spotDepth": 4.8, "aisleWidth": 3.5, "typology": "double-rows"}, "expected": {"spotCount": 122, "markings": 150, "hatching": 0}}, {"poly": [{"x": 0, "y": 0}, {"x": 50, "y": 0}, {"x": 50, "y": 8}, {"x": 0, "y": 8}], "props": {"typology": "single-row"}, "expected": {"spotCount": 20, "markings": 23, "hatching": 0}}, {"poly": [{"x": 0, "y": 0}, {"x": 50, "y": 0}, {"x": 50, "y": 4.5}, {"x": 0, "y": 4.5}], "props": {"typology": "parallel"}, "expected": {"spotCount": 16, "markings": 21, "hatching": 0}}, {"poly": [{"x": 0, "y": 0}, {"x": 90, "y": 20}, {"x": 70, "y": 80}, {"x": -10, "y": 60}], "props": {"spotAngle": 60, "spotDepth": 5.3, "aisleWidth": 3.5, "maxSpotsPerRow": 6}, "expected": {"spotCount": 190, "markings": 267, "hatching": 93}}];

describe('surface parking layout (reference values)', () => {
  CASES.forEach((c, i) => {
    it(`case ${i + 1}: ${JSON.stringify(c.props)}`, () => {
      const r = parkingLayout(c.poly, c.props as any);
      expect({ spotCount: r.spotCount, markings: r.markings.length, hatching: r.hatching.length }).toEqual(c.expected);
    });
  });
  it('available typologies of a 60 × 40 m area', () => {
    const r = availableTypologies([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]);
    expect(r.automatic).toBe('perimeter');
    expect(r.available).toContain('double-rows');
  });
});
