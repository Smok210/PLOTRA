import { describe, expect, it } from 'vitest';
import { cellarUnitsFromPlans, hasStorageRoom } from './cellarUnits';
import type { BuildingObject } from '../types';

const unit = (rooms: [string, string][]) => ({ index: 0, unitType: '2Z', woflvM2: 50, persons: 2, polygon: [], rooms: rooms.map(([type, label]) => ({ type, label, areaM2: 2, polygon: [] })), freisitze: [] }) as never;
const apt = (blockIndex: number, floorIndex: number, unitIndex: number) => ({ properties: { type: 'apartment', blockIndex, floorIndex, unitIndex }, mesh: { positions: [], indices: [] } });
const building = (meshes: unknown[]) => ({ id: 'b', type: 'building', detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center', meshDatas: meshes } }) as unknown as BuildingObject;

describe('Kellerbedarf aus den Detailgrundrissen', () => {
  it('Abstellraum und HWR zählen, Nische und Einbauschrank nicht', () => {
    expect(hasStorageRoom(unit([['WOHNEN', 'Wohnen'], ['ABSTELL', 'Abstellraum']]))).toBe(true);
    expect(hasStorageRoom(unit([['HWR', 'HWR']]))).toBe(true);
    expect(hasStorageRoom(unit([['ABSTELL', 'Abstellnische']]))).toBe(false);
    expect(hasStorageRoom(unit([['ABSTELL', 'Einbauschrank']]))).toBe(false);
    expect(hasStorageRoom(unit([['WOHNEN', 'Wohnen']]))).toBe(false);
  });

  it('rechnet je Abschnitt auf alle Geschosse hoch; ohne Detailgrundriss keine Aussage', () => {
    // Abschnitt 0: 4 Wohnungen je Geschoss × 5 Geschosse, Abschnitt 1: 2 × 5
    const meshes = [];
    for (let f = 0; f < 5; f++) {
      for (let u = 0; u < 4; u++) meshes.push(apt(0, f, u));
      for (let u = 0; u < 2; u++) meshes.push(apt(1, f, u));
    }
    const b = building(meshes);
    expect(cellarUnitsFromPlans(b, [])).toBeNull();
    const withRoom = unit([['ABSTELL', 'Abstellraum']]);
    const without = unit([['ABSTELL', 'Abstellnische']]);
    const v = (units: unknown[]) => ({ units }) as never;
    // Abschnitt 0: eine von vier ohne Abstellraum → 5 Abteile; Abschnitt 1 ohne Plan → 0
    expect(cellarUnitsFromPlans(b, [{ blockIndex: 0, variant: v([withRoom, withRoom, withRoom, without]) }])).toBe(5);
    expect(cellarUnitsFromPlans(b, [{ blockIndex: 0, variant: v([withRoom, withRoom, withRoom, withRoom]) }, { blockIndex: 1, variant: v([without, without]) }])).toBe(10);
  });
});
