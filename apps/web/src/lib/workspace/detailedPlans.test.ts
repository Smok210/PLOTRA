import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildingSignature, detailedPlans, effectiveSettings, environmentBody, planSignature, validOverrides } from './detailedPlans.svelte';
import { lawOfRegion, type SiteRegion } from './siteDefaults';
import type { BuildingObject } from '../types';
import type { SiteWind } from './siteWind';

describe('Umweltangaben der Grundriss-Anfrage (Regelwerk UMW-* des Generators)', () => {
  it('ohne Übersteuerung: keine Felder – der Server bestimmt die Windrichtung aus den Stationsdaten des Standorts', () => {
    expect(environmentBody('auto', 'auto')).toEqual({});
  });

  it('bewusst ohne Windregel: windFromDeg null geht an den Server (Vorrang der Übersteuerung)', () => {
    expect(environmentBody('auto', null)).toEqual({ windFromDeg: null });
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
    const base = planSignature(b, 'SN', 'auto', 'auto');
    expect(planSignature(b, 'SN', 'auto', 'auto')).toBe(base);
    expect(planSignature(b, 'SN', 'moderate', 'auto')).not.toBe(base);
    expect(planSignature(b, 'SN', 'auto', 270)).not.toBe(base);
    expect(planSignature(b, 'SN', 'auto', null)).not.toBe(base);
    expect(planSignature(b, 'BY', 'auto', 'auto')).not.toBe(base);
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

  it('Standort noch nicht bestimmt: Musterbauordnung (MBO); jedes Land nach seinem Profil; von Hand bleibt jedes Profil wählbar', () => {
    expect(effectiveSettings(null, {}).legalState).toBe('MBO');
    const hamburg = lawOfRegion({ country: 'de', land: 'HH', name: 'Hamburg' });
    expect(effectiveSettings(hamburg, {}).legalState).toBe('HH');
    expect(effectiveSettings(hamburg, { state: 'SN' }).legalState).toBe('SN');
    expect(effectiveSettings(sachsen, { state: 'MBO' }).legalState).toBe('MBO');
  });

  it('Übersteuerungen gelten vor dem erkannten Wert; „keine Windregel“ bleibt eine Übersteuerung', () => {
    expect(effectiveSettings(sachsen, { state: 'BY', wind: 90, streetNoise: 'loud' })).toEqual({ legalState: 'BY', streetNoise: 'loud', windFromDeg: 90 });
    expect(effectiveSettings(bayern, { wind: null }).windFromDeg).toBe(null);
    // Wert aus den Stationsdaten des Standorts: gilt ohne Übersteuerung, die Übersteuerung geht vor
    expect(effectiveSettings(sachsen, {}, 270).windFromDeg).toBe(270);
    expect(effectiveSettings(sachsen, { wind: 90 }, 270).windFromDeg).toBe(90);
    expect(effectiveSettings(sachsen, { wind: null }, 270).windFromDeg).toBe(null);
  });

  it('gespeicherte Übersteuerungen: unbekannte Werte fallen weg', () => {
    expect(validOverrides({ state: 'BY', wind: 270, streetNoise: 'quiet' })).toEqual({ state: 'BY', wind: 270, streetNoise: 'quiet' });
    expect(validOverrides({ state: 'XX', wind: 200, streetNoise: 'auto' })).toEqual({});
    expect(validOverrides({ state: 'HH' })).toEqual({ state: 'HH' });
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

  it('Berlin nach eigenem Profil; Dienst ohne Antwort: Musterbauordnung, gekennzeichnet; ohne Antwort wird nichts gemerkt', async () => {
    await detailedPlans.setSite('p-be', [13.4, 52.52], async () => region('BE', 'Berlin'));
    expect(detailedPlans.law).toMatchObject({ profile: 'BE', kind: 'exact', landName: 'Berlin' });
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
    expect(base).toBe(planSignature(b, 'SN', 'auto', 'auto'));
    detailedPlans.setLegalState('BY');
    expect(detailedPlans.signatureOf(b)).toBe(planSignature(b, 'BY', 'auto', 'auto'));
    detailedPlans.setLegalState(null);
    expect(detailedPlans.signatureOf(b)).toBe(base);
  });

  it('Hauptwindrichtung des Standorts vom Server: gilt ohne Übersteuerung; Übersteuerung hat Vorrang; die Signatur bleibt „automatisch“', async () => {
    const b = { id: 'x', footprint: { width: 12 }, transformation: { rotation: 0 }, detailing: { type: 'detailed', blocks: [] }, targets: null } as unknown as BuildingObject;
    const site: SiteWind = { revision: 1, windFromDeg: 270, source: 'station', secondaryFromDeg: 170, stations: [{ id: 1048, name: 'Dresden-Klotzsche', distanceKm: 9, from: 2020, to: 2025, weight: 1 }], attribution: 'Datenbasis: Deutscher Wetterdienst' };
    const windLookup = vi.fn(async () => site);
    // Standort im Ausland: das Landesrecht ist vor und nach der Erkennung dasselbe (Rückfall MBO), gemessen wird nur der Wind
    const pending = detailedPlans.setSite('p-wind', [13.74, 51.05], async () => ({ country: 'at', land: null, name: 'Wien' }), windLookup);
    // solange die Auskunft aussteht: Annahme für die Anzeige, an den Server geht kein Wert (er bestimmt ihn selbst)
    expect(detailedPlans.siteWind).toBeUndefined();
    expect(detailedPlans.windFromDeg).toBe(240);
    const before = detailedPlans.signatureOf(b);
    await pending;
    await Promise.resolve();
    expect(windLookup).toHaveBeenCalledWith('p-wind');
    expect(detailedPlans.siteWind).toEqual(site);
    expect(detailedPlans.windFromDeg).toBe(270);
    expect(detailedPlans.windChoice).toBe('auto');
    // die eingetroffene Auskunft macht kein Ergebnis veraltet
    expect(detailedPlans.signatureOf(b)).toBe(before);
    detailedPlans.setWindFromDeg(90);
    expect([detailedPlans.windFromDeg, detailedPlans.windChoice]).toEqual([90, 90]);
    expect(detailedPlans.signatureOf(b)).not.toBe(before);
    detailedPlans.setWindFromDeg(null);
    expect([detailedPlans.windFromDeg, detailedPlans.windChoice]).toEqual([null, null]);
    detailedPlans.setWindFromDeg('auto');
    expect(detailedPlans.windFromDeg).toBe(270);
  });

  it('Auskunft nicht abrufbar: Annahme 240° für die Anzeige, kein Fehler', async () => {
    await detailedPlans.setSite('p-wind-x', [13.74, 51.05], async () => region('SN', 'Sachsen'), async () => {
      throw new Error('offline');
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(detailedPlans.siteWind).toBeNull();
    expect(detailedPlans.windFromDeg).toBe(240);
  });
});
