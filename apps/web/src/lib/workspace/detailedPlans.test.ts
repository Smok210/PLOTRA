import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildingSignature, detailedPlans, effectiveSettings, environmentBody, planSignature, validOverrides } from './detailedPlans.svelte';
import { lawOfRegion, type SiteRegion } from './siteDefaults';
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

describe('Einstellungen der Berechnung: Übersteuerung vor erkanntem Wert', () => {
  const sachsen = lawOfRegion({ country: 'de', land: 'SN', name: 'Sachsen' });
  const bayern = lawOfRegion({ country: 'de', land: 'BY', name: 'Bayern' });

  it('ohne Übersteuerung: Landesrecht aus dem Standort, Wind angenommen (240°), Lärm ohne Angabe von Hand', () => {
    expect(effectiveSettings(sachsen, {})).toEqual({ legalState: 'SN', streetNoise: 'auto', windFromDeg: 240 });
    expect(effectiveSettings(bayern, {})).toEqual({ legalState: 'BY', streetNoise: 'auto', windFromDeg: 240 });
  });

  it('Standort noch nicht bestimmt oder Land ohne Profil: Musterbauordnung (MBO); von Hand bleibt jedes Profil wählbar', () => {
    expect(effectiveSettings(null, {}).legalState).toBe('MBO');
    const hamburg = lawOfRegion({ country: 'de', land: 'HH', name: 'Hamburg' });
    expect(effectiveSettings(hamburg, {}).legalState).toBe('MBO');
    expect(effectiveSettings(hamburg, { state: 'SN' }).legalState).toBe('SN');
    expect(effectiveSettings(sachsen, { state: 'MBO' }).legalState).toBe('MBO');
  });

  it('Übersteuerungen gelten vor dem erkannten Wert; „keine Windregel“ bleibt eine Übersteuerung', () => {
    expect(effectiveSettings(sachsen, { state: 'BY', wind: 90, streetNoise: 'loud' })).toEqual({ legalState: 'BY', streetNoise: 'loud', windFromDeg: 90 });
    expect(effectiveSettings(bayern, { wind: null }).windFromDeg).toBe(null);
  });

  it('gespeicherte Übersteuerungen: unbekannte Werte fallen weg', () => {
    expect(validOverrides({ state: 'BY', wind: 270, streetNoise: 'quiet' })).toEqual({ state: 'BY', wind: 270, streetNoise: 'quiet' });
    expect(validOverrides({ state: 'HH', wind: 200, streetNoise: 'auto' })).toEqual({});
    expect(validOverrides({ state: 'MBO' })).toEqual({ state: 'MBO' });
    expect(validOverrides({ wind: null })).toEqual({ wind: null });
    expect(validOverrides('kaputt')).toEqual({});
  });
});

describe('Standort des Projekts und Übersteuerungen je Projekt', () => {
  const mem = new Map<string, string>();
  beforeEach(() => {
    mem.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
  });
  const region = (land: 'SN' | 'BY' | 'BE', name: string): SiteRegion => ({ country: 'de', land, name });

  it('erkennt das Landesrecht am Bezugspunkt und merkt sich das Ergebnis je Punkt (kein zweiter Aufruf des Dienstes)', async () => {
    const lookup = vi.fn(async () => region('BY', 'Bayern'));
    await detailedPlans.setSite('p-by', [11.576, 48.137], lookup);
    expect(detailedPlans.legalState).toBe('BY');
    expect(detailedPlans.law).toMatchObject({ kind: 'exact', land: 'BY' });
    expect(detailedPlans.windFromDeg).toBe(240);
    await detailedPlans.setSite('p-by-2', [11.576, 48.137], lookup);
    expect(detailedPlans.legalState).toBe('BY');
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('Übersteuerung bleibt je Projekt erhalten; ein anderes Projekt rechnet wieder mit dem erkannten Wert', async () => {
    await detailedPlans.setSite('p-a', [13.74, 51.05], async () => region('SN', 'Sachsen'));
    expect(detailedPlans.legalState).toBe('SN');
    detailedPlans.setLegalState('BY');
    detailedPlans.setWindFromDeg(null);
    detailedPlans.setStreetNoise('loud');
    expect([detailedPlans.legalState, detailedPlans.windFromDeg, detailedPlans.streetNoise]).toEqual(['BY', null, 'loud']);

    await detailedPlans.setSite('p-b', [12.37, 51.34], async () => region('SN', 'Sachsen'));
    expect([detailedPlans.legalState, detailedPlans.windFromDeg, detailedPlans.streetNoise]).toEqual(['SN', 240, 'auto']);

    await detailedPlans.setSite('p-a', [13.74, 51.05], async () => region('SN', 'Sachsen'));
    expect([detailedPlans.legalState, detailedPlans.windFromDeg, detailedPlans.streetNoise]).toEqual(['BY', null, 'loud']);

    // zurück auf „automatisch“: es gilt wieder der erkannte bzw. angenommene Wert
    detailedPlans.setLegalState(null);
    detailedPlans.setWindFromDeg('auto');
    detailedPlans.setStreetNoise('auto');
    expect([detailedPlans.legalState, detailedPlans.windFromDeg, detailedPlans.streetNoise]).toEqual(['SN', 240, 'auto']);
    expect(detailedPlans.overrides).toEqual({});
  });

  it('Land ohne Profil und Dienst ohne Antwort: Musterbauordnung, gekennzeichnet; ohne Antwort wird nichts gemerkt', async () => {
    await detailedPlans.setSite('p-be', [13.4, 52.52], async () => region('BE', 'Berlin'));
    expect(detailedPlans.law).toMatchObject({ profile: 'MBO', kind: 'nearest', landName: 'Berlin' });
    const failing = vi.fn(async () => null);
    await detailedPlans.setSite('p-x', [9.99, 53.55], failing);
    expect(detailedPlans.law).toMatchObject({ profile: 'MBO', kind: 'unknown' });
    expect(detailedPlans.legalState).toBe('MBO');
    expect(detailedPlans.detecting).toBe(false);
    await detailedPlans.setSite('p-x', [9.99, 53.55], failing);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('frühere geräteweite Angaben (Lärmstufe, Windrichtung) gelten für Projekte ohne eigenen Eintrag weiter, das frühere Landesrecht nicht', async () => {
    mem.set('fpStreetNoise', JSON.stringify('very_loud'));
    mem.set('fpWindFromDeg', JSON.stringify(270));
    mem.set('fpLegalState', JSON.stringify('BY'));
    await detailedPlans.setSite('p-alt', [13.74, 51.05], async () => region('SN', 'Sachsen'));
    expect([detailedPlans.legalState, detailedPlans.windFromDeg, detailedPlans.streetNoise]).toEqual(['SN', 270, 'very_loud']);
  });

  it('die Signatur folgt den wirksamen Werten: eine Übersteuerung macht ein Ergebnis veraltet', async () => {
    const b = { id: 'x', footprint: { width: 12 }, transformation: { rotation: 0 }, detailing: { type: 'detailed', blocks: [] }, targets: null } as unknown as BuildingObject;
    await detailedPlans.setSite('p-sig', [13.74, 51.05], async () => region('SN', 'Sachsen'));
    const base = detailedPlans.signatureOf(b);
    expect(base).toBe(planSignature(b, 'SN', 'auto', 240));
    detailedPlans.setLegalState('BY');
    expect(detailedPlans.signatureOf(b)).toBe(planSignature(b, 'BY', 'auto', 240));
    detailedPlans.setLegalState(null);
    expect(detailedPlans.signatureOf(b)).toBe(base);
  });
});
