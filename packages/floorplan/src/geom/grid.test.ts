import { describe, expect, it } from 'vitest';
import { axisPositions, nearestOf, snapPolygon } from './grid';

describe('grid', () => {
  it('axisPositions honours phase and bounds', () => {
    expect(axisPositions(350, 5000, 0)).toEqual([1250, 2500, 3750, 5000]);
    expect(axisPositions(0, 2000, 625, 1250)).toEqual([625, 1875]);
    expect(axisPositions(-1000, 0, 0, 625)).toEqual([-625, 0]);
    expect(axisPositions(10, 20, 0)).toEqual([]);
    expect(() => axisPositions(0, 10, 0, 0)).toThrow();
  });
  it('nearestOf, ties to the smaller position', () => {
    expect(nearestOf(1300, [0, 1250, 2500])).toBe(1250);
    expect(nearestOf(625, [0, 1250])).toBe(0);
    expect(() => nearestOf(1, [])).toThrow();
  });
  it('snapPolygon removes duplicates created by snapping', () => {
    const p = snapPolygon({ outer: [{ x: 10, y: 0 }, { x: 1010, y: 20 }, { x: 1040, y: 30 }, { x: 990, y: 990 }, { x: 0, y: 1010 }] }, 125);
    expect(p.outer).toEqual([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }]);
  });
});
