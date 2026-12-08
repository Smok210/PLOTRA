import { describe, expect, it } from 'vitest';
import { highRiseBlocks } from './highRise';
import type { BuildingObject } from '../types';

const building = (floors: number[]): BuildingObject =>
  ({ detailing: { type: 'detailed', blocks: floors.map((n) => ({ numberOfFloors: n, firstFloorHeight: 4, floorHeight: 3 })) } }) as unknown as BuildingObject;

describe('Hochhausgrenze je Abschnitt', () => {
  it('neun Geschosse (EG 4 m, sonst 3 m): oberster Fußboden 25 m – Hochhaus; bis acht Geschosse darunter', () => {
    expect(highRiseBlocks(building([5, 9, 6]))).toEqual([{ blockIndex: 1, floors: 9, level: 25, maxFloors: 8 }]);
  });
  it('acht Geschosse liegen genau auf der Grenze (22 m) und sind kein Hochhaus', () => {
    expect(highRiseBlocks(building([7, 8]))).toEqual([]);
  });
});
