import { describe, expect, it } from 'vitest';
import { unitTypeColor, UNIT_TYPE_GENERIC } from './SceneView';

describe('apartment-size colours', () => {
  it('colours by index in the area-span order', () => {
    expect(unitTypeColor('Studio')).toBe('#ece8f7');
    expect(unitTypeColor('1-bed')).toBe('#d9d1ee');
    expect(unitTypeColor('2-bed')).toBe('#bcb0e0');
    expect(unitTypeColor('3-bed')).toBe('#9c8ad0');
    expect(unitTypeColor('4-bed')).toBe('#5b4ba3');
  });
  it('uses the project order and cycles the palette', () => {
    const order = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(unitTypeColor('B', order)).toBe('#d9d1ee');
    expect(unitTypeColor('F', order)).toBe('#ece8f7');
  });
  it('unknown / Generic → grey', () => {
    expect(unitTypeColor(undefined)).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Generic')).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Penthouse')).toBe(UNIT_TYPE_GENERIC);
  });
});
