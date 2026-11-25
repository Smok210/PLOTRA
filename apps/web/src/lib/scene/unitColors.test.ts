import { describe, expect, it } from 'vitest';
import { unitTypeColor, UNIT_TYPE_GENERIC } from './SceneView';

describe('apartment-size colours', () => {
  it('colours by index in the area-span order', () => {
    expect(unitTypeColor('Studio')).toBe('#f1f1f1');
    expect(unitTypeColor('1-bed')).toBe('#e0e0e0');
    expect(unitTypeColor('2-bed')).toBe('#b6b6b6');
    expect(unitTypeColor('3-bed')).toBe('#787878');
    expect(unitTypeColor('4-bed')).toBe('#2e2e2e');
  });
  it('uses the project order and cycles the palette', () => {
    const order = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(unitTypeColor('B', order)).toBe('#e0e0e0');
    expect(unitTypeColor('F', order)).toBe('#f1f1f1');
  });
  it('unknown / Generic → grey', () => {
    expect(unitTypeColor(undefined)).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Generic')).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Penthouse')).toBe(UNIT_TYPE_GENERIC);
  });
});
