import { describe, expect, it } from 'vitest';
import { ASSUMED_WIND_DEG, hasNoiseValues, landOfShortCode, lawOfRegion, noiseSourceOf, regionOfFeatures, resolveSetting, windDirectionKey } from './siteDefaults';

/** Antwort des Geocodings (Typen region, country), gekürzt auf die gelesenen Felder */
const features = (regionCode: string | null, regionText: string, countryCode: string) => [
  ...(regionCode ? [{ place_type: ['region'], text: regionText, properties: { short_code: regionCode } }] : []),
  { place_type: ['country'], text: 'x', properties: { short_code: countryCode } }
];

describe('Bundesland aus dem Standort', () => {
  it('ISO-Kürzel der Region: nur deutsche Länder', () => {
    expect(landOfShortCode('DE-SN')).toBe('SN');
    expect(landOfShortCode('de-by')).toBe('BY');
    expect(landOfShortCode('DE-XX')).toBe(null);
    expect(landOfShortCode('AT-9')).toBe(null);
    expect(landOfShortCode(undefined)).toBe(null);
  });

  it('liest Land und Staat aus der Antwort des Geocodings', () => {
    expect(regionOfFeatures(features('DE-SN', 'Sachsen', 'de'))).toEqual({ country: 'de', land: 'SN', name: 'Sachsen' });
    expect(regionOfFeatures(features('AT-9', 'Wien', 'at'))).toEqual({ country: 'at', land: null, name: 'Wien' });
    expect(regionOfFeatures([])).toBe(null);
    expect(regionOfFeatures(undefined)).toBe(null);
  });

  it('Sachsen und Bayern haben ein eigenes Profil', () => {
    expect(lawOfRegion({ country: 'de', land: 'SN', name: 'Sachsen' })).toEqual({ profile: 'SN', kind: 'exact', land: 'SN', landName: 'Sachsen' });
    expect(lawOfRegion({ country: 'de', land: 'BY', name: 'Bayern' })).toMatchObject({ profile: 'BY', kind: 'exact' });
  });

  it('andere Länder: nächstliegendes Profil SächsBO, als Näherung gekennzeichnet, mit dem Namen des Landes', () => {
    expect(lawOfRegion({ country: 'de', land: 'BE', name: 'Berlin' })).toEqual({ profile: 'SN', kind: 'nearest', land: 'BE', landName: 'Berlin' });
    expect(lawOfRegion({ country: 'de', land: 'NW', name: null })).toMatchObject({ profile: 'SN', kind: 'nearest', landName: 'Nordrhein-Westfalen' });
  });

  it('Ausland und nicht erkannter Standort: SächsBO, jeweils eigens gekennzeichnet', () => {
    expect(lawOfRegion({ country: 'at', land: null, name: 'Wien' })).toMatchObject({ profile: 'SN', kind: 'abroad' });
    expect(lawOfRegion(null)).toMatchObject({ profile: 'SN', kind: 'unknown' });
    expect(lawOfRegion({ country: 'de', land: null, name: null })).toMatchObject({ profile: 'SN', kind: 'unknown' });
  });
});

describe('Vorrang Übersteuerung vor erkanntem Wert', () => {
  it('ohne Übersteuerung gilt der erkannte Wert', () => {
    expect(resolveSetting(undefined, 'SN')).toEqual({ value: 'SN', overridden: false });
  });
  it('die Übersteuerung gilt, auch ein bewusst leerer Wert (keine Windregel)', () => {
    expect(resolveSetting('BY', 'SN')).toEqual({ value: 'BY', overridden: true });
    expect(resolveSetting<number | null>(null, ASSUMED_WIND_DEG)).toEqual({ value: null, overridden: true });
  });
});

describe('Hauptwindrichtung', () => {
  it('angenommener Standardwert West-Südwest (240°) hat einen eigenen Text', () => {
    expect(ASSUMED_WIND_DEG).toBe(240);
    expect(windDirectionKey(240)).toBe('from the west-south-west');
    expect(windDirectionKey(225)).toBe('from the south-west');
    expect(windDirectionKey(360)).toBe('from the north');
    expect(windDirectionKey(200)).toBe(null);
  });
});

describe('Herkunft des Lärms', () => {
  it('die Meldung des Servers zum aktuellen Ergebnis geht vor', () => {
    expect(noiseSourceOf('map', false, true)).toBe('map');
    expect(noiseSourceOf('default', true, true)).toBe('default');
  });
  it('ohne Ergebnis: geladene Lärmdaten → Karte; geladen ohne Werte → Angabe von Hand bzw. Standard; nicht geladen → Abfrage beim Berechnen', () => {
    expect(noiseSourceOf(null, true, true)).toBe('map');
    expect(noiseSourceOf(null, false, true)).toBe('manual');
    expect(noiseSourceOf(null, false, false)).toBe('default');
    expect(noiseSourceOf(undefined, null, true)).toBe('pending');
  });
  it('Lärmwerte liegen vor, sobald eine Fassade Pegel, Lärmpegelbereich oder Klasse hat', () => {
    expect(hasNoiseValues(null)).toBe(false);
    expect(hasNoiseValues({ blocks: [{}, { sideNoise: {} }] })).toBe(false);
    expect(hasNoiseValues({ blocks: [{ sideNoise: { left: { levelDbA: 62 } } }] })).toBe(true);
    expect(hasNoiseValues({ blocks: [{ sideNoise: { right: { class: 'loud' } } }] })).toBe(true);
  });
});
