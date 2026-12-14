import { describe, expect, it } from 'vitest';
import type { BuildingObject, PlotraObject } from '../types';
import { stepReach } from './stepReach';

function building(floorplanKey?: string): BuildingObject {
  return {
    id: 'b1',
    type: 'building',
    detailing: { type: 'detailed', blocks: [{ floorplanKey } as never], facadeAlignment: 'center', meshDatas: [{} as never] }
  } as unknown as BuildingObject;
}

describe('stepReach', () => {
  it('ohne Gebäude sind nur Grundstück und Standort erreicht', () => {
    expect(stepReach([])).toEqual({ site: true, location: true, program: false, design: false, plans: false, review: false, visualize: false });
  });
  it('ein Baukörper mit Wohnungsumrissen erreicht noch keine Grundrisse', () => {
    const r = stepReach([building()] as PlotraObject[]);
    expect(r.design).toBe(true);
    expect(r.review).toBe(true);
    expect(r.plans).toBe(false);
    expect(r.location).toBe(true);
  });
  it('übernommener Grundriss (floorplanKey) erreicht die Grundrisse', () => {
    expect(stepReach([building('0:a')] as PlotraObject[]).plans).toBe(true);
  });
  it('in der Sitzung berechneter Grundriss erreicht die Grundrisse', () => {
    expect(stepReach([building()] as PlotraObject[], () => true).plans).toBe(true);
  });
});
