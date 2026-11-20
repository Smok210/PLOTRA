// Berichtsblatt „Dichte und Freiraum“ (Dok. 61 §5.4, Stufe 2): Kennwerte wie die Projektübersicht, Aussage als Überschrift
import { describe, expect, it } from 'vitest';
import { densityBand, densityFigures, densityHeadline, fitsBaugebiet, suitabilityValue, type DensityInputs } from './densitySheet';
import type { SuitabilityProfile } from './suitabilityTypes';

// gleiche Variante wie der Test der Übersicht (API modes.test.ts): 90 Wohnungen auf 3565,7 m²
const RAW: DensityInputs = {
  siteArea: 3565.7,
  units: 90,
  unitsByType: { Studio: 15, '1-bed': 35, '2-bed': 35, '3-bed': 5, '4-bed': 0 },
  far: 2.4952,
  scr: 0.4159,
  openArea: 1677.8,
};

describe('Kennwerte', () => {
  it('WE/ha, EW/ha (Belegung je Typ wie die Übersicht), GRZ/GFZ, Freifläche', () => {
    const f = densityFigures(RAW);
    expect(f.ha).toBeCloseTo(0.35657, 4);
    expect(f.unitsPerHa).toBeCloseTo(252.4, 1);
    // 15·1,3 + 35·1,7 + 35·2,4 + 5·3,1 = 178,5 → 179 (wie residentsEst der API)
    expect(f.residents).toBe(179);
    expect(f.residentsPerHa).toBeCloseTo(502, 0);
    expect(f.gfz).toBeCloseTo(2.4952);
    expect(f.openShare).toBeCloseTo(0.4705, 3);
    expect(f.greenShare).toBeNull();
  });
  it('ohne Grundstück keine Dichte; Wohnungen ohne Typ mit 2,0 Einwohnern', () => {
    const f = densityFigures({ units: 10 });
    expect(f.ha).toBeNull();
    expect(f.unitsPerHa).toBeNull();
    expect(f.residents).toBe(20);
  });
  it('Umfeldwerte aus dem ersten Profil mit Wert', () => {
    const profiles = {
      family: { subAreas: [{ id: 'location', criteria: [{ id: 'transit_frequency', value: null }] }] },
      senior: { subAreas: [{ id: 'location', criteria: [{ id: 'transit_frequency', value: 24 }] }] },
    } as unknown as Record<string, SuitabilityProfile>;
    expect(suitabilityValue(profiles, 'transit_frequency')?.value).toBe(24);
    expect(suitabilityValue(profiles, 'noise_lden')).toBeNull();
    expect(suitabilityValue(null, 'noise_lden')).toBeNull();
  });
});

describe('Einordnung', () => {
  it('Spannen WE/ha und Orientierungswerte § 17 BauNVO', () => {
    expect(densityBand(null)).toBeNull();
    expect(densityBand(8)).toBe('detached');
    expect(densityBand(30)).toBe('terraced');
    expect(densityBand(90)).toBe('multi');
    expect(densityBand(180)).toBe('block');
    expect(densityBand(400)).toBe('block');
    expect(fitsBaugebiet(0.35, 1.1)).toBe('WA');
    expect(fitsBaugebiet(0.55, 1.2)).toBe('MI');
    expect(fitsBaugebiet(0.42, 2.5)).toBe('MU');
    expect(fitsBaugebiet(0.9, 2.9)).toBe('MK');
    expect(fitsBaugebiet(0.6, 3.4)).toBeNull();
    expect(fitsBaugebiet(null, null)).toBeNull();
  });
});

describe('Überschrift', () => {
  it('Dichteklasse und höchstens zwei Zusätze in Rangfolge', () => {
    const f = densityFigures({ ...RAW, noiseLden: 67, transitPerHour: 30 });
    // 252 WE/ha > 250 → sehr hohe Dichte; laut, GFZ > 1,2 (Freifläche 47 % und ÖPNV fallen weg: höchstens zwei Zusätze)
    expect(densityHeadline(f)).toBe('Very high density, above an inner-city block, loud location, FAR above the guide value for residential areas');
  });
  it('Geschosswohnungsbau mit viel Freifläche und gutem ÖPNV', () => {
    const f = densityFigures({ siteArea: 10_000, units: 80, far: 1.0, scr: 0.25, openArea: 6000, transitPerHour: 24, noiseLden: 60 });
    expect(densityHeadline(f)).toBe('Density like multi-storey housing, plenty of open space, good public transport');
  });
  it('Lärm unter der Kartierungsschwelle zählt nicht als laut; wenig Freifläche, schwacher ÖPNV', () => {
    const f = densityFigures({ siteArea: 10_000, units: 30, far: 0.8, scr: 0.4, openArea: 2000, transitPerHour: 3, noiseLden: 70, noiseBelow: true });
    expect(densityHeadline(f)).toBe('Density like terraced houses, little open space, weak public transport');
  });
  it('ohne Grundstück bzw. ohne Wohnungen ein Hinweis statt einer Aussage', () => {
    expect(densityHeadline(densityFigures({ units: 10 }))).toBe('Draw a site boundary to assess the density');
    expect(densityHeadline(densityFigures({ siteArea: 5000, units: 0 }))).toBe('No apartments in the scenario yet');
  });
});
