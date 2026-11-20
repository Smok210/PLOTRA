/**
 * Markt im Eignungsprofil (Dok. 60 §4.6, Entscheidung D): Zensus-Antworten lesen (Fixtures: echte Antworten des Zensusatlas-WMS für
 * Dresden-Neustadt, abgefragt 19.11.2026), Kennzahlen zusammensetzen (fehlend = benannt, nie 0) – nie Live-Dienste in Tests.
 */
import { describe, expect, it } from 'vitest';
import { buildMarket, GERMANY_RENT_2022, marketInfoUrl, marketZensusAt, parseMarketInfo, type MarketZensus } from '../src/lib/site/market.js';
import type { LandValues } from '../src/lib/site/types.js';
import { fakeMarketFetch, ZENSUS_MARKET_100M, ZENSUS_MARKET_10KM, ZENSUS_MARKET_1KM } from './fixtures/market.js';

const LV: LandValues = {
  current: { value: 1100, year: 2026, stand: '01.01.2026', use: 'M – gemischte Baufläche', zone: '1234' },
  series: [
    { year: 2020, value: 650 },
    { year: 2026, value: 1100 },
  ],
  changePa: 0.092,
  source: { id: 'boris-sn', name: 'BORIS Sachsen', attribution: '© Gutachterausschüsse Sachsen, GeoSN', license: 'Datenlizenz Deutschland – Namensnennung 2.0', url: 'https://www.boris.sachsen.de' },
};

describe('Markt: Zensus-Gitterzellen lesen', () => {
  it('100 m und 1 km: Kennzahl nach dem Titel, Anteile in Prozent, 0 bleibt 0', () => {
    expect(parseMarketInfo(ZENSUS_MARKET_100M)).toEqual({ rent: 6.36, vacancy: 0, market_vacancy: 0, owner_share: 0, flat_size: 73.2 });
    expect(parseMarketInfo(ZENSUS_MARKET_1KM)).toEqual({ rent: 10.66, vacancy: 0.109, market_vacancy: 0.061, owner_share: 0.085, flat_size: 54.2 });
  });
  it('10 km: OBJECTID zuerst – nicht als Kennzahl gelesen', () => {
    expect(parseMarketInfo(ZENSUS_MARKET_10KM)).toEqual({ rent: 7.2, vacancy: 0.038, market_vacancy: 0.024, owner_share: 0.122, flat_size: 70.5 });
  });
  it('leere/geheime Zellen fehlen statt 0', () => {
    expect(parseMarketInfo('No features found')).toEqual({});
    expect(parseMarketInfo('@Leerstandsquote_100mLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;Null;Null;1;')).toEqual({});
  });
  it('Abfrage: drei Zellgrößen, Ausschnitt passend zur Zelle', async () => {
    const u = new URL(marketInfoUrl([13.7358, 51.0638], '10km'));
    const b = u.searchParams.get('BBOX')!.split(',').map(Number);
    expect(b[2]! - b[0]!).toBeCloseTo(1000, 6);
    expect(u.searchParams.get('LAYERS')).toBe('durchschnittMiete_10km,leerstandsquote_10km,marktleerstandsquote_10km,eigentuemerquote_10km,wohnflaecheWohnung_10km');
    const z = await marketZensusAt({ fetch: fakeMarketFetch, timeoutMs: 1000 }, [13.7358, 51.0638]);
    expect(z.region.rent).toBe(7.2);
    expect(z.km.vacancy).toBe(0.109);
  });
});

describe('Markt: Kennzahlen ohne Note', () => {
  const zensus: MarketZensus = { cell: parseMarketInfo(ZENSUS_MARKET_100M), km: parseMarketInfo(ZENSUS_MARKET_1KM), region: parseMarketInfo(ZENSUS_MARKET_10KM) };
  it('alle Kennzahlen mit Vergleich; Bundeswert nur bei der Miete', () => {
    const m = buildMarket({ zensus, landValues: LV });
    expect(m.figures.map((f) => f.id)).toEqual(['land_value', 'rent', 'vacancy', 'market_vacancy', 'owner_share', 'flat_size']);
    const rent = m.figures.find((f) => f.id === 'rent')!;
    expect(rent).toMatchObject({ unit: 'eur_sqm', value: 6.36, km: 10.66, compare: [{ level: 'region', value: 7.2 }, { level: 'germany', value: GERMANY_RENT_2022 }] });
    expect(m.figures.find((f) => f.id === 'owner_share')!.compare).toEqual([{ level: 'region', value: 0.122 }]);
    expect(m.figures[0]).toMatchObject({ id: 'land_value', value: 1100, note: { year: 2026, changePa: 0.092, since: 2020, zone: '1234' }, source: { id: 'boris-sn', stand: '01.01.2026' } });
    expect(m.sources.map((s) => s.id)).toEqual(['boris-sn', 'zensus2022']);
    expect(m.sources.every((s) => s.license && s.attribution)).toBe(true);
    // keine Noten im Markt
    expect(JSON.stringify(m)).not.toMatch(/"score"/);
  });
  it('fehlende Daten sind benannt, nie 0', () => {
    const m = buildMarket({ zensus: null, zensusMissing: 'service-off', landValues: null, landValuesMissing: 'pending' });
    expect(m.figures[0]).toMatchObject({ value: null, missing: 'pending', source: null });
    for (const f of m.figures.slice(1)) expect(f).toMatchObject({ value: null, km: null, missing: 'service-off' });
    expect(m.sources).toEqual([]);
    // Land ohne Bodenrichtwert-Dienst; Zelle ohne Werte
    const n = buildMarket({ zensus: { cell: {}, km: {}, region: {} }, landValues: { series: [], source: LV.source, unavailable: true } });
    expect(n.figures[0]!.missing).toBe('not-in-state');
    expect(n.figures[1]).toMatchObject({ value: null, km: null, missing: 'no-answer', compare: [{ level: 'germany' }] });
  });
});
