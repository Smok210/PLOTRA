import { describe, expect, it } from 'vitest';
import { unitTypeColor, UNIT_TYPE_GENERIC } from './SceneView';

describe('apartment-size colours', () => {
  it('colours by index in the area-span order', () => {
    expect(unitTypeColor('Studio')).toBe('#efe9fc');
    expect(unitTypeColor('1-bed')).toBe('#e4d6ff');
    expect(unitTypeColor('2-bed')).toBe('#ccb4fa');
    expect(unitTypeColor('3-bed')).toBe('#c8aefa');
    expect(unitTypeColor('4-bed')).toBe('#744dbe');
  });
  it('uses the project order and cycles the palette', () => {
    const order = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(unitTypeColor('B', order)).toBe('#e4d6ff');
    expect(unitTypeColor('F', order)).toBe('#efe9fc');
  });
  it('unknown / Generic → grey', () => {
    expect(unitTypeColor(undefined)).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Generic')).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Penthouse')).toBe(UNIT_TYPE_GENERIC);
  });
});
