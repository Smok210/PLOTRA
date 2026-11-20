import { describe, expect, it } from 'vitest';
import { marketAreaColumns, marketAreaText, marketDistrictLine, marketHint, marketPlain, marketVintage, shortSourceName } from './suitabilityText';
import type { MarketFigure, SuitabilityMarket } from './suitabilityTypes';

describe('Quellen-Kurzname (Berichtsblatt)', () => {
  it('Erläuterungen fallen weg, Lizenz- und Urheberhinweise bleiben', () => {
    expect(shortSourceName('OpenStreetMap, eigene Wegeberechnung')).toBe('OpenStreetMap');
    expect(shortSourceName('gtfs.de, Deutschland-Feed (Daten: DELFI e.V.), CC BY 4.0')).toBe('gtfs.de, Deutschland-Feed (Daten: DELFI e.V.), CC BY 4.0');
    expect(shortSourceName('UBA Lärmkartierung 2022 (Runde 4), lauteste Stelle und ruhige Seite am Grundstücksrand')).toBe('UBA Lärmkartierung 2022 (Runde 4)');
    expect(shortSourceName('Besonnungsrechnung PLOTRA (21.3./21.12., Umgebungsgebäude des Projekts, DIN 5034-1: Sonne ≥ 6°)')).toBe('Besonnungsrechnung PLOTRA');
    expect(shortSourceName('Altlastenkataster des Landes (in PLOTRA nicht angebunden)')).toBe('Altlastenkataster des Landes (in PLOTRA nicht angebunden)');
    expect(shortSourceName('BfS Radonpotenzial und Radonvorsorgegebiete (Stand 22.06.2021)')).toBe('BfS Radonpotenzial und Radonvorsorgegebiete (Stand 22.06.2021)');
    expect(shortSourceName('Zensus 2022 (Zensusatlas, Gitterzellen 100 m / 1 km / 10 km)')).toBe('Zensus 2022');
  });
});

describe('Markt: Zahlen und neutrale Einordnung', () => {
  const f = (p: Partial<MarketFigure>): MarketFigure => ({ id: 'vacancy', unit: 'share', value: 0, km: 0.109, compare: [{ level: 'region', value: 0.038 }], source: null, ...p });
  it('Anteile in Prozent, fehlend als Strich (nie 0)', () => {
    expect(marketPlain(f({}), 0.109)).toMatch(/^10[.,]9$/);
    expect(marketPlain(f({}), null)).toBe('–');
    expect(marketPlain(f({ id: 'land_value', unit: 'eur_sqm' }), 1100)).toMatch(/^1.100$/);
  });
  it('Viertel gegen 10 km: über/unter/etwa wie; ohne Vergleich leer', () => {
    expect(marketHint(f({}))).toMatch(/above|über/);
    expect(marketHint(f({ km: 0.02 }))).toMatch(/below|unter/);
    expect(marketHint(f({ km: 0.039 }))).toMatch(/about|etwa/);
    expect(marketHint(f({ compare: [] }))).toBe('');
  });
});

describe('Markt: Gemeinde/Kreis und INKAR-Kreiszeilen', () => {
  const rent = (compare: MarketFigure['compare']): MarketFigure => ({ id: 'rent', unit: 'eur_sqm', value: 6.36, km: 10.66, compare, source: null });
  const inkar = (p: Partial<MarketFigure>): MarketFigure => ({ id: 'pop_change', unit: 'change', value: 0.0151, scope: 'district', compare: [{ level: 'germany', value: 0.0053 }], source: null, note: { year: 2023, period: '2018–2023' }, ...p });
  it('Spalten nur mit Werten; kreisfreie Stadt eine Spalte', () => {
    const none: SuitabilityMarket = { figures: [rent([{ level: 'region', value: 7.2 }])], sources: [], area: { compareMissing: 'no-access' } };
    expect(marketAreaColumns(none)).toEqual([]);
    expect(marketAreaText(none)).toMatch(/census database|Zensus-Datenbank/);
    const city: SuitabilityMarket = { figures: [rent([{ level: 'district', value: 6.95 }])], sources: [], area: { district: { key: '14612', name: 'Dresden, Stadt' }, cityDistrict: true } };
    expect(marketAreaColumns(city).map((c) => c.level)).toEqual(['district']);
    expect(marketAreaText(city)).toMatch(/Dresden, Stadt/);
    const two: SuitabilityMarket = { figures: [rent([{ level: 'municipality', value: 7.4 }, { level: 'district', value: 6.1 }])], sources: [], area: { municipality: { key: '146270210210', name: 'Radebeul' }, district: { key: '14627', name: 'Meißen' } } };
    expect(marketAreaColumns(two).map((c) => [c.level, c.title])).toEqual([['municipality', 'Radebeul'], ['district', 'Meißen']]);
  });
  it('Veränderung mit Vorzeichen, Zeitraum als Jahrgang, Einordnung gegen den Bund', () => {
    expect(marketPlain(inkar({}), 0.0151)).toMatch(/^\+1[.,]5$/);
    expect(marketPlain(inkar({}), -0.0803)).toMatch(/^−8[.,]0$/);
    expect(marketVintage(inkar({}))).toBe('2018–2023');
    expect(marketVintage(inkar({ id: 'income', unit: 'eur_month', note: { year: 2022 } }))).toBe('2022');
    expect(marketHint(inkar({}))).toMatch(/above|über/);
    expect(marketHint(inkar({ value: 0.008 }))).toMatch(/about|etwa/);
    expect(marketPlain(inkar({ id: 'offer_rent', unit: 'eur_sqm' }), 9)).toBe('9');
    expect(marketHint(inkar({ id: 'income', unit: 'eur_month', value: 1941, compare: [{ level: 'germany', value: 2170 }] }))).toMatch(/below|unter/);
  });
  it('Berichtsblatt: Kreiswerte als eine Zeile mit Jahrgang, fehlende fallen weg', () => {
    const m: SuitabilityMarket = {
      figures: [inkar({ id: 'offer_rent', unit: 'eur_sqm', value: 9, note: { year: 2024 } }), inkar({}), inkar({ id: 'income', unit: 'eur_month', value: null, missing: 'no-answer' })],
      sources: [],
      area: { district: { key: '14612', name: 'Dresden, Stadt' }, cityDistrict: true },
    };
    const line = marketDistrictLine(m, ['offer_rent', 'pop_change', 'income']);
    expect(line).toMatch(/^(County|Kreis) Dresden, Stadt \(INKAR\): /);
    expect(line).toMatch(/9 €\/m² \(2024\) · .*\+1[.,]5 % \(2018–2023\)$/);
    expect(marketDistrictLine({ figures: [], sources: [] }, ['offer_rent'])).toBe('');
  });
});
