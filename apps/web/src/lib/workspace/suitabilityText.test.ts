import { describe, expect, it } from 'vitest';
import { marketHint, marketPlain, shortSourceName } from './suitabilityText';
import type { MarketFigure } from './suitabilityTypes';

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
