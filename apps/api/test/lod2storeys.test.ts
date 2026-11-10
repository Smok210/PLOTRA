import { describe, expect, it } from 'vitest';
import { storeysOf } from '../src/lib/lod2.js';

describe('LoD2 storeys (cadastre)', () => {
  it('reads bldg:storeysAboveGround, the highest of building and parts', () => {
    expect(storeysOf('<bldg:Building><bldg:storeysAboveGround>5</bldg:storeysAboveGround></bldg:Building>')).toBe(5);
    expect(storeysOf('<bldg:BuildingPart><bldg:storeysAboveGround>3</bldg:storeysAboveGround></bldg:BuildingPart><bldg:BuildingPart><bldg:storeysAboveGround>6</bldg:storeysAboveGround>')).toBe(6);
  });
  it('null when not recorded', () => {
    expect(storeysOf('<bldg:Building><bldg:measuredHeight>12</bldg:measuredHeight></bldg:Building>')).toBeNull();
  });
});
