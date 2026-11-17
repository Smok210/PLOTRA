import { describe, expect, it } from 'vitest';
import { windCompassKey, windLine, type JobWind, type SiteWind } from './siteWind';

describe('Windrichtung in Worten (16 Himmelsrichtungen)', () => {
  it('beliebige Gradzahlen fallen auf die nächste Himmelsrichtung', () => {
    expect(windCompassKey(0)).toBe('from the north');
    expect(windCompassKey(360)).toBe('from the north');
    expect(windCompassKey(350)).toBe('from the north');
    expect(windCompassKey(240)).toBe('from the west-south-west');
    expect(windCompassKey(260)).toBe('from the west');
    expect(windCompassKey(270)).toBe('from the west');
    expect(windCompassKey(210)).toBe('from the south-south-west');
    expect(windCompassKey(170)).toBe('from the south');
    expect(windCompassKey(160)).toBe('from the south-south-east');
    expect(windCompassKey(-90)).toBe('from the west');
  });
});

describe('Zeile „Hauptwindrichtung“: Übersteuerung vor Ergebnis des Servers vor Auskunft vor Annahme', () => {
  const site: SiteWind = {
    revision: 1,
    windFromDeg: 270,
    source: 'station',
    secondaryFromDeg: 170,
    stations: [{ id: 1048, name: 'Dresden-Klotzsche', distanceKm: 9, from: 2020, to: 2025, weight: 1 }],
    attribution: 'Datenbasis: Deutscher Wetterdienst, Stundenwerte zu Richtungsanteilen zusammengefasst'
  };
  const jobWind: JobWind = { station: 'Leipzig-Holzhausen', distanceKm: 6, from: 2022, to: 2025, stations: 1, attribution: 'Datenbasis: Deutscher Wetterdienst' };

  it('Übersteuerung: von Hand bzw. ohne Windregel – auch wenn Stationsdaten vorliegen', () => {
    expect(windLine(90, null, site, 240)).toEqual({ kind: 'manual', deg: 90 });
    expect(windLine(null, { windFromDeg: 240, windSource: 'station', wind: jobWind }, site, 240)).toEqual({ kind: 'none' });
  });

  it('Auskunft des Servers für den Standort: Station, Entfernung, Zeitraum, Zweitrichtung, Quellenvermerk', () => {
    expect(windLine(undefined, null, site, 240)).toEqual({ kind: 'station', deg: 270, station: 'Dresden-Klotzsche', distanceKm: 9, from: 2020, to: 2025, stations: 1, secondaryFromDeg: 170, attribution: site.attribution });
  });

  it('aktuelles Ergebnis: die Meldung des Servers gilt vor der Auskunft', () => {
    expect(windLine(undefined, { windFromDeg: 240, windSource: 'station', wind: jobWind }, site, 240)).toMatchObject({ kind: 'station', deg: 240, station: 'Leipzig-Holzhausen', distanceKm: 6 });
    expect(windLine(undefined, { windFromDeg: 240, windSource: 'default' }, site, 240)).toEqual({ kind: 'assumed', deg: 240 });
    // ältere Antwort ohne Herkunft: es gilt die Auskunft
    expect(windLine(undefined, { windFromDeg: 240 }, site, 240)).toMatchObject({ kind: 'station', deg: 270 });
  });

  it('außerhalb der Abdeckung, nicht abrufbar, noch unterwegs', () => {
    expect(windLine(undefined, null, { revision: 1, windFromDeg: 240, source: 'default' }, 240)).toEqual({ kind: 'assumed', deg: 240 });
    expect(windLine(undefined, null, null, 240)).toEqual({ kind: 'assumed', deg: 240 });
    expect(windLine(undefined, null, undefined, 240)).toEqual({ kind: 'pending' });
  });
});
