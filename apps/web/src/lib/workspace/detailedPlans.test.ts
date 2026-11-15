import { describe, expect, it } from 'vitest';
import { buildingSignature, environmentBody, planSignature } from './detailedPlans.svelte';
import type { BuildingObject } from '../types';

describe('Umweltangaben der Grundriss-Anfrage (Regelwerk UMW-* des Generators)', () => {
  it('Standard ohne Angaben: keine Felder, damit der Cache-Schlüssel des Servers unverändert bleibt', () => {
    expect(environmentBody('auto', null)).toEqual({});
  });

  it('gesetzte Stufe und Windrichtung gehen als streetNoise und windFromDeg an den Server', () => {
    expect(environmentBody('very_loud', 225)).toEqual({ streetNoise: 'very_loud', windFromDeg: 225 });
    expect(environmentBody('quiet', 0)).toEqual({ streetNoise: 'quiet', windFromDeg: 0 });
  });
});

describe('Signatur eines Grundriss-Ergebnisses', () => {
  const building = (sideNoise?: unknown) =>
    ({
      footprint: { width: 12 },
      transformation: { rotation: 0 },
      detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, ...(sideNoise ? { sideNoise } : {}) }] },
      targets: null
    }) as unknown as BuildingObject;

  it('geänderte Lärm-, Wind- oder Bundeslandeinstellung macht das Ergebnis veraltet', () => {
    const b = building();
    const base = planSignature(b, 'SN', 'auto', null);
    expect(planSignature(b, 'SN', 'auto', null)).toBe(base);
    expect(planSignature(b, 'SN', 'moderate', null)).not.toBe(base);
    expect(planSignature(b, 'SN', 'auto', 270)).not.toBe(base);
    expect(planSignature(b, 'BY', 'auto', null)).not.toBe(base);
  });

  it('Lärmkarten-Werte je Fassade (sideNoise) gehören zur Gebäudesignatur', () => {
    expect(buildingSignature(building({ right: { lpb: 'IV' } }))).not.toBe(buildingSignature(building()));
  });

  it('Besonnungswerte je Fassade (sideSun, Korrektur im Panel „Umwelt“) gehören zur Gebäudesignatur', () => {
    const withSun = { ...building(), detailing: { ...building().detailing, blocks: [{ ...(building().detailing as { blocks: object[] }).blocks[0], sideSun: { left: { hours21Mar: 2 } } }] } } as unknown as BuildingObject;
    expect(buildingSignature(withSun)).not.toBe(buildingSignature(building()));
  });
});
