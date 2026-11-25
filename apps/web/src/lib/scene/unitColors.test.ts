import { describe, expect, it } from 'vitest';
import { PAL } from '../palette.gen';
import { unitTypeColor, UNIT_TYPE_GENERIC } from './SceneView';

describe('apartment-size colours', () => {
  it('colours by index in the area-span order', () => {
    expect(unitTypeColor('Studio')).toBe(PAL.frost50);
    expect(unitTypeColor('1-bed')).toBe(PAL.frost100);
    expect(unitTypeColor('2-bed')).toBe(PAL.fog75);
    expect(unitTypeColor('3-bed')).toBe(PAL.fog100);
    expect(unitTypeColor('4-bed')).toBe(PAL.graphite75);
  });
  it('uses the project order and cycles the palette', () => {
    const order = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(unitTypeColor('B', order)).toBe(PAL.frost100);
    expect(unitTypeColor('F', order)).toBe(PAL.frost50);
  });
  it('unknown / Generic → grey', () => {
    expect(unitTypeColor(undefined)).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Generic')).toBe(UNIT_TYPE_GENERIC);
    expect(unitTypeColor('Penthouse')).toBe(UNIT_TYPE_GENERIC);
  });
});
