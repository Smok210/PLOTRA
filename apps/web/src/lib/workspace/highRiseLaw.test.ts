import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HIGH_RISE_LAWS, highRiseBuilding, highRiseLawOf, highRiseRequirements, highRiseTier, storeyMarks } from './highRiseLaw';
import type { BuildingObject } from '../types';

const building = (floors: number[], first = 3, fh = 3): BuildingObject =>
  ({ detailing: { type: 'detailed', blocks: floors.map((n) => ({ numberOfFloors: n, firstFloorHeight: first, floorHeight: fh })) } }) as unknown as BuildingObject;

describe('Hochhaus: Richtlinie je Land (Dok. 77 §1)', () => {
  it('jedes Land nach seiner Richtlinie; ohne eingeführte Richtlinie die MHHR als Näherung', () => {
    expect(highRiseLawOf('SN')).toMatchObject({ id: 'SN', exact: true, twoStairsUpTo: 30, exteriorIfNoSprinkler: true, unitsAtLobby: 2 });
    expect(highRiseLawOf('BY')).toMatchObject({ id: 'BY', exact: true, sharedLobby: true });
    expect(highRiseLawOf(null)).toMatchObject({ id: 'MBO', exact: true, twoStairsUpTo: null, exteriorIfNoSprinkler: false, unitsAtLobby: 0 });
    expect(highRiseLawOf('NW')).toMatchObject({ id: 'NW', exact: true, twoStairsUpTo: 30, sharedLobby: true, unitsAtLobby: 2 });
    expect(highRiseLawOf('HE')).toMatchObject({ id: 'HE', short: 'H-HHR', exact: true });
    for (const l of ['BW', 'NI', 'RP', 'ST', 'TH']) expect(highRiseLawOf(l), l).toMatchObject({ id: l, exact: false, short: 'MHHR' });
  });
  it('gleiche Werte wie das Landesprofil des Generators (state-profiles.json, hochhaus)', () => {
    const sp = JSON.parse(readFileSync(new URL('../../../../../packages/floorplan/src/data/state-profiles.json', import.meta.url), 'utf8')) as Record<string, Record<string, { value: Record<string, unknown> }>>;
    for (const id of ['SN', 'BY', 'MBO', 'BW', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'ST', 'SH', 'TH']) {
      const v = sp[id]!['hochhaus']!.value;
      const law = id in HIGH_RISE_LAWS ? HIGH_RISE_LAWS[id as keyof typeof HIGH_RISE_LAWS] : highRiseLawOf(id);
      expect(v['tierHeights']).toEqual(law.twoStairsUpTo === null ? [law.oneSafetyStairUpTo] : [law.twoStairsUpTo, law.oneSafetyStairUpTo]);
      expect(v['twoStairwellsUpTo30m']).toBe(law.twoStairsUpTo === 30);
      expect(v['exteriorIfNoSprinkler'] ?? false).toBe(law.exteriorIfNoSprinkler);
      expect(v['sharedLobbyUpTo60m']).toBe(law.sharedLobby);
      expect(v['unitsAtLobbyWithSprinkler']).toBe(law.unitsAtLobby);
      expect(v['escapeRouteWidth']).toBe(law.escapeRouteWidth);
      expect(v['unitDoorToCorridor']).toBe(law.unitDoor);
      expect(v['maxDistance']).toBe(law.maxDistance);
      expect(v['deadEnd']).toBe(law.deadEnd);
      expect(v['stairDoorDistance']).toBe(law.doorDistance);
      expect(v['fireLiftCoverage']).toBe(law.fireLiftCoverage);
      expect(v['fireLiftLobbyMinArea']).toBe(law.fireLiftLobby);
      expect(v['fireLiftDoorToCorridorDoor']).toBe(law.doorDistance);
      expect(v['fireLiftCar']).toEqual(law.fireLiftCar);
      expect(v['liftsPerStorey']).toBe(law.lifts);
      expect(v['cellMaxUnitArea']).toBe(law.cellMaxUnit);
      expect(v['cellParapet']).toBe(law.cellParapet);
    }
  });
});

describe('Hochhaus: Höhenstufen', () => {
  const sn = highRiseLawOf('SN');
  const mbo = highRiseLawOf(null);
  it('22 m ist kein Hochhaus; 30 m und 60 m gehören zur unteren Stufe', () => {
    expect(highRiseTier(22, sn)).toBeNull();
    expect(highRiseTier(22.5, sn)).toBe('twoStairs');
    expect(highRiseTier(30, sn)).toBe('twoStairs');
    expect(highRiseTier(30.5, sn)).toBe('oneSafetyStair');
    expect(highRiseTier(60, sn)).toBe('oneSafetyStair');
    expect(highRiseTier(63, sn)).toBe('above');
  });
  it('die Muster-Richtlinie kennt die Stufe bis 30 m nicht', () => {
    expect(highRiseTier(25, mbo)).toBe('oneSafetyStair');
    expect(storeyMarks(3, 3, mbo).twoStairs).toBeNull();
  });
  it('Geschosszahlen an den Grenzen bei 3 m Geschosshöhe: 8, 11, 21', () => {
    expect(storeyMarks(3, 3, sn)).toEqual({ below: 8, twoStairs: 11, oneSafetyStair: 21 });
  });
  it('Gebäude nach dem höchsten Abschnitt; niedrige Abschnitte zählen mit', () => {
    expect(highRiseBuilding(building([5, 8]), sn)).toBeNull();
    expect(highRiseBuilding(building([5, 10, 6]), sn)).toMatchObject({ blockIndex: 1, floors: 10, level: 27, tier: 'twoStairs', sectionsAbove: 1, sections: 3 });
    expect(highRiseBuilding(building([14]), sn)).toMatchObject({ level: 39, tier: 'oneSafetyStair' });
    expect(highRiseBuilding(building([24]), sn)?.tier).toBe('above');
  });
});

describe('Hochhaus: Anforderungen je Stufe', () => {
  const ids = (l: ReturnType<typeof highRiseLawOf>, tier: Parameters<typeof highRiseRequirements>[1]) => highRiseRequirements(l, tier).map((r) => r.id);
  it('Sachsen bis 30 m: Treppe außen ohne Sprinkler, zwei Treppenräume als Alternative, zwei Wohnungen am Vorraum mit Sprinkler', () => {
    const rows = highRiseRequirements(highRiseLawOf('SN'), 'twoStairs');
    expect(rows.find((r) => r.id === 'HH-STR-LAGE')!.structural!.text).toContain('outside');
    expect(rows.find((r) => r.id === 'HH-TR-30')).toMatchObject({ titleParams: { h: 30 }, ref: 'SächsHHBauR Nr. 4.2.3' });
    expect(rows.find((r) => r.id === 'HH-FLUR-PFLICHT')!.sprinkler).toMatchObject({ params: { n: 2 } });
    expect(rows.find((r) => r.id === 'HH-FWA-VORRAUM')!.ref).toContain('8.3');
  });
  it('über 30 m entfällt die Alternative', () => {
    expect(ids(highRiseLawOf('SN'), 'oneSafetyStair')).not.toContain('HH-TR-30');
  });
  it('Muster-Richtlinie: kein außenliegender Zwang, kein gemeinsamer Vorraum, Fundstelle Nr. 8', () => {
    const rows = highRiseRequirements(highRiseLawOf(null), 'oneSafetyStair');
    expect(rows.find((r) => r.id === 'HH-STR-LAGE')!.structural!.text).not.toContain('outside');
    expect(rows.find((r) => r.id === 'HH-FWA-VORRAUM')!.structural!.text).toContain('separate');
    expect(rows.find((r) => r.id === 'HH-ZELLE-NE')!.ref).toBe('MHHR Nr. 8');
    expect(rows.find((r) => r.id === 'HH-FLUR-PFLICHT')!.sprinkler!.params).toBeUndefined();
  });
  it('über 60 m nur der Weg mit Sprinkler, zwei Sicherheitstreppenräume, 120 Minuten', () => {
    const rows = highRiseRequirements(highRiseLawOf('SN'), 'above');
    expect(rows.every((r) => r.structural === null)).toBe(true);
    expect(rows.every((r) => !!r.sprinkler)).toBe(true);
    expect(rows.map((r) => r.id)).toContain('HH-STR-ZAHL');
    expect(rows.find((r) => r.id === 'HH-FASSADE-NB')!.sprinkler!.text).toContain('120');
    expect(rows.find((r) => r.id === 'HH-FWA-VORRAUM')!.sprinkler!.text).toContain('separate');
  });
});

describe('Dok. 81 Phase F: Brandwand am Stoß an niedrige Abschnitte (Dok. 77 §7 Nr. 8)', () => {
  const sn = highRiseLawOf('SN');
  const b = (blocks: { cl: [number, number][]; n: number; w?: number }[]): BuildingObject =>
    ({ footprint: { width: 12 }, detailing: { type: 'detailed', blocks: blocks.map((x) => ({ centerline: x.cl.map(([px, py]) => ({ x: px, y: py })), ...(x.w ? { widths: [x.w] } : {}), numberOfFloors: x.n, firstFloorHeight: 3, floorHeight: 3 })) } }) as unknown as BuildingObject;
  it('gerader Stoß gleicher Tiefe: Brandwand 12 m bis Dach des niedrigen Teils, ohne innere Ecke', () => {
    const hr = highRiseBuilding(b([{ cl: [[0, 0], [30, 0]], n: 10 }, { cl: [[30, 0], [50, 0]], n: 6 }]), sn)!;
    expect(hr.fireWalls).toHaveLength(1);
    expect(hr.fireWalls[0]).toMatchObject({ high: 0, low: 1, lengthM: 12, lowRoofM: 18, floorsHigh: 10, floorsLow: 6, innerCorner: false });
  });
  it('tieferer Turm: die Wand läuft am niedrigen Teil vorbei – innere Ecke', () => {
    const hr = highRiseBuilding(b([{ cl: [[0, 0], [30, 0]], n: 10, w: 18 }, { cl: [[30, 0], [50, 0]], n: 6 }]), sn)!;
    expect(hr.fireWalls[0]).toMatchObject({ lengthM: 12, innerCorner: true });
  });
  it('niedriger Flügel stößt an die Längsseite (Winkel): innere Ecke; zwei hohe oder zwei niedrige Abschnitte: keine Brandwand', () => {
    expect(highRiseBuilding(b([{ cl: [[0, 0], [30, 0]], n: 10 }, { cl: [[10, 6], [10, 30]], n: 5 }]), sn)!.fireWalls[0]).toMatchObject({ lengthM: 12, lowRoofM: 15, innerCorner: true });
    expect(highRiseBuilding(b([{ cl: [[0, 0], [30, 0]], n: 10 }, { cl: [[30, 0], [50, 0]], n: 12 }]), sn)!.fireWalls).toEqual([]);
    expect(highRiseBuilding(b([{ cl: [[0, 0], [30, 0]], n: 10 }, { cl: [[40, 0], [50, 0]], n: 6 }]), sn)!.fireWalls).toEqual([]);
  });
});
