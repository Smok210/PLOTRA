/**
 * Markt im Eignungsprofil (Dok. 60 §4.6, Entscheidung D): Zensus-Antworten lesen (Fixtures: echte Antworten des Zensusatlas-WMS für
 * Dresden-Neustadt, abgefragt 19.11.2026), Kennzahlen zusammensetzen (fehlend = benannt, nie 0) – nie Live-Dienste in Tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeContext, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { inkarDistrict, INKAR_SOURCE } from '../src/lib/site/inkar.js';
import {
  buildMarket,
  GERMANY_RENT_2022,
  MARKET_REVISION,
  marketInfoUrl,
  marketStale,
  marketZensusAt,
  parseMarketInfo,
  setMarketDepsOverride,
  startMarket,
  storedMarket,
  type MarketZensus,
  type StoredMarket,
} from '../src/lib/site/market.js';
import { parseVg250, regionKeysAt, vg250Url } from '../src/lib/site/regionKeys.js';
import type { LandValues, SiteDeps } from '../src/lib/site/types.js';
import { decodeTablefile, fetchZensusTable, parseFfcsv, resetZensusDbStatus, tablefileBody, zensusDbCompare, zensusDbCreds, zensusDbSelfCheck, zensusDbStatus } from '../src/lib/site/zensusDb.js';
import {
  fakeMarketFetch,
  fakeZensusDb,
  FFCSV_TWO_DIMS,
  ffcsvFor,
  GENESIS_ERROR_15,
  VG250_DRESDEN,
  VG250_NONE,
  VG250_RADEBEUL,
  ZENSUS_MARKET_100M,
  ZENSUS_MARKET_10KM,
  ZENSUS_MARKET_1KM,
  zipOne,
} from './fixtures/market.js';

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
    expect(m.figures.map((f) => f.id)).toEqual(['land_value', 'rent', 'vacancy', 'market_vacancy', 'owner_share', 'flat_size', 'offer_rent', 'completions', 'pop_change', 'pop_forecast', 'income']);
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
    for (const f of m.figures.slice(1, 6)) expect(f).toMatchObject({ value: null, km: null, missing: 'service-off' });
    // ohne Gemeinde (Lauf fehlt) auch keine Kreiswerte – benannt
    for (const f of m.figures.slice(6)) expect(f).toMatchObject({ value: null, scope: 'district', missing: 'service-failed' });
    expect(m.sources).toEqual([]);
    // Land ohne Bodenrichtwert-Dienst; Zelle ohne Werte
    const n = buildMarket({ zensus: { cell: {}, km: {}, region: {} }, landValues: { series: [], source: LV.source, unavailable: true } });
    expect(n.figures[0]!.missing).toBe('not-in-state');
    expect(n.figures[1]).toMatchObject({ value: null, km: null, missing: 'no-answer', compare: [{ level: 'germany' }] });
  });
});

/* ------------------------------------------------------------------ */
/* Gemeinde/Kreis, Zensus-Datenbank, INKAR (20.11.2026)               */
/* ------------------------------------------------------------------ */

describe('Markt: Gemeinde und Kreis am Grundstück (BKG VG250)', () => {
  it('liest ARS, AGS, Kreisschlüssel und Namen aus echten Antworten', async () => {
    expect(parseVg250(VG250_DRESDEN)).toEqual({ ars: '146120000000', ags: '14612000', district: '14612', name: 'Dresden' });
    expect(parseVg250(VG250_RADEBEUL)).toEqual({ ars: '146270210210', ags: '14627210', district: '14627', name: 'Radebeul' });
    expect(parseVg250(VG250_NONE)).toBeNull();
    // Gewässerfläche (gf 2) und Landfläche (gf 4) am selben Punkt → Land zählt
    const two = { features: [{ properties: { gf: 2, ars: '010010000000', gen: 'See' } }, { properties: { gf: 4, ars: '146120000000', ags: '14612000', gen: 'Dresden' } }] };
    expect(parseVg250(JSON.stringify(two))?.ars).toBe('146120000000');
    expect(() => parseVg250('<xml/>')).toThrow(/vg250/);
  });
  it('Abfrage: Punkt als lat/lon in EPSG:4326, ohne Geometrie', async () => {
    const u = new URL(vg250Url([13.7358, 51.0638]));
    expect(u.searchParams.get('TYPENAMES')).toBe('vg250:vg250_gem');
    expect(u.searchParams.get('PROPERTYNAME')).toBe('ars,ags,gen,gf');
    expect(u.searchParams.get('FILTER')).toContain('<gml:pos>51.063800 13.735800</gml:pos>');
    expect(await regionKeysAt({ fetch: fakeMarketFetch, timeoutMs: 1000 }, [13.7358, 51.0638])).toMatchObject({ district: '14612' });
  });
});

describe('Markt: Zensus-Datenbank (GENESIS, ffcsv) – Format aus echten Antworten, Zahlen erfunden', () => {
  it('Anfrage: Tabelle, Ebene, Schlüssel (Kreis mit Platzhalter, Deutschland ohne)', () => {
    const m = new URLSearchParams(tablefileBody('4000W-0004', 'municipality', '146120000000'));
    expect(Object.fromEntries(m)).toMatchObject({ name: '4000W-0004', format: 'ffcsv', language: 'de', regionalvariable: 'GEOGM4', regionalkey: '146120000000', job: 'false' });
    expect(new URLSearchParams(tablefileBody('4000W-0001', 'district', '14627')).get('regionalkey')).toBe('14627*');
    const de = new URLSearchParams(tablefileBody('4000W-0001', 'germany', 'DG'));
    expect([de.get('regionalvariable'), de.has('regionalkey')]).toEqual(['GEODL1', false]);
  });
  it('ZIP-Antwort entpacken; JSON-Fehler der Schnittstelle als Kennzeichen', () => {
    const csv = ffcsvFor('4000W-0004', 'GEOGM4');
    expect(decodeTablefile(zipOne('4000W-0004_1_de_flat.csv', `﻿${csv}`))).toBe(csv);
    expect(decodeTablefile(Buffer.from(csv))).toBe(csv);
    expect(() => decodeTablefile(Buffer.from(GENESIS_ERROR_15))).toThrow(expect.objectContaining({ code: 'genesis-15' }));
    expect(() => decodeTablefile(Buffer.from('{"Status":{"Code":98,"Content":"zu groß"}}'))).toThrow(expect.objectContaining({ code: 'genesis-98' }));
  });
  it('Kennzahlen je Tabelle und Ebene; Prozent → Anteil', () => {
    expect(parseFfcsv(ffcsvFor('4000W-0001', 'GEOGM4'), 'municipality', '146120000000')).toEqual({ vacancy: 0.042, owner_share: 0.148 });
    expect(parseFfcsv(ffcsvFor('4000W-0002', 'GEOLK4'), 'district', '14627')).toEqual({ market_vacancy: 0.04 });
    expect(parseFfcsv(ffcsvFor('4000W-0003', 'GEODL1'), 'germany', 'DG')).toEqual({ flat_size: 94.4 });
    expect(parseFfcsv(ffcsvFor('4000W-0004', 'GEODL1'), 'germany', 'DG')).toEqual({ rent: 7.28 });
    // falsches Gebiet → nichts; Kreis auch als aufgefüllter Schlüssel
    expect(parseFfcsv(ffcsvFor('4000W-0004', 'GEOGM4_RB'), 'municipality', '146120000000')).toEqual({});
    expect(parseFfcsv(ffcsvFor('4000W-0004', 'GEOLK4').replace(';14627;', ';146270000000;'), 'district', '14627')).toEqual({ rent: 6.1 });
  });
  it('zweites Merkmal: nur „Insgesamt“; Geheimhaltung fehlt statt 0; Zusatzzeilen und andere Gemeinden zählen nicht', () => {
    expect(parseFfcsv(FFCSV_TWO_DIMS, 'municipality', '146120000000')).toEqual({ rent: 6.95 });
    expect(() => parseFfcsv('a;b;c\n1;2;3', 'germany', 'DG')).toThrow(expect.objectContaining({ code: 'parse' }));
  });
  it('Abruf: POST mit username/password im Kopf (Token: Passwort leer), Antwort als ZIP', async () => {
    const z = fakeZensusDb();
    expect(await fetchZensusTable(z.deps, { user: 'token-abc', password: '' }, '4000W-0004', 'district', '14627')).toEqual({ rent: 6.1 });
    expect(z.calls[0]!.headers).toMatchObject({ 'Content-Type': 'application/x-www-form-urlencoded', username: 'token-abc', password: '' });
    const bad = fakeZensusDb({ error: GENESIS_ERROR_15, status: 401 });
    await expect(fetchZensusTable(bad.deps, { user: 'x', password: 'y' }, '4000W-0004', 'germany', 'DG')).rejects.toMatchObject({ code: 'genesis-15' });
  });
});

describe('Markt: Zensus-Datenbank mit Speicher, Zustand und fehlendem Zugang', () => {
  let ctx: Ctx;
  beforeEach(() => {
    ctx = createContext({ dbPath: ':memory:', offlineLayers: true, zensusDbUser: null, zensusDbPassword: null, seedOnStart: false });
    resetZensusDbStatus();
  });
  afterEach(() => closeContext(ctx));

  it('ohne Zugang: Zustand not-configured, Vergleich benannt „no-access“', () => {
    expect(zensusDbCreds(ctx)).toBeNull();
    expect(zensusDbStatus(ctx)).toEqual({ state: 'not-configured' });
    const m = buildMarket({ zensus: null, landValues: null, area: parseVg250(VG250_DRESDEN), zensusDbMissing: 'no-access' });
    expect(m.area).toEqual({ municipality: { key: '146120000000', name: 'Dresden' }, district: { key: '14612', name: 'Dresden, Stadt' }, cityDistrict: true, compareMissing: 'no-access' });
    // ohne Datenbank bleibt der veröffentlichte Bundeswert der Miete
    expect(m.figures.find((f) => f.id === 'rent')!.compare).toEqual([{ level: 'germany', value: GERMANY_RENT_2022 }]);
    // nachträglich eingerichteter Zugang → neuer Lauf
    const stored: StoredMarket = { revision: MARKET_REVISION, at: [13.7358, 51.0638], computedAt: new Date().toISOString(), area: parseVg250(VG250_DRESDEN), zensusDbState: 'no-access' };
    expect(marketStale(stored, ctx)).toBe(false);
    ctx.cfg.zensusDbUser = 'token-abc';
    expect(marketStale(stored, ctx)).toBe(true);
    expect(zensusDbCreds(ctx)).toEqual({ user: 'token-abc', password: '' });
    // älter als 30 Tage → auffrischen
    expect(marketStale({ ...stored, zensusDbState: 'ok', computedAt: new Date(Date.now() - 31 * 864e5).toISOString() }, ctx)).toBe(true);
  });

  it('Speicher je Tabelle/Ebene/Schlüssel: zweiter Abruf ohne Anfrage; Fehler werden nicht gespeichert; Log ohne Zugangsdaten', async () => {
    const creds = { user: 'geheimer-nutzer', password: 'geheimes-passwort' };
    const logs: string[] = [];
    const spyLog = vi.spyOn(console, 'log').mockImplementation((...a) => void logs.push(a.join(' ')));
    const spyWarn = vi.spyOn(console, 'warn').mockImplementation((...a) => void logs.push(a.join(' ')));
    try {
      const bad = fakeZensusDb({ error: GENESIS_ERROR_15, status: 401 });
      const failed = await zensusDbCompare(ctx, bad.deps, creds, parseVg250(VG250_RADEBEUL));
      expect(failed).toMatchObject({ municipality: {}, district: {}, germany: {}, failed: 'genesis-15' });
      expect(zensusDbStatus({ cfg: { ...ctx.cfg, zensusDbUser: creds.user } })).toMatchObject({ state: 'error', code: 'genesis-15' });
      const z = fakeZensusDb();
      const cmp = await zensusDbCompare(ctx, z.deps, creds, parseVg250(VG250_RADEBEUL));
      expect(z.calls).toHaveLength(12);
      expect(cmp.municipality).toEqual({ rent: 7.4, vacancy: 0.031, owner_share: 0.385, market_vacancy: 0.018, flat_size: 78 });
      expect(cmp.district.rent).toBe(6.1);
      expect(cmp.germany.owner_share).toBe(0.436);
      expect(cmp.failed).toBeUndefined();
      const again = fakeZensusDb();
      await zensusDbCompare(ctx, again.deps, creds, parseVg250(VG250_RADEBEUL));
      expect(again.calls).toHaveLength(0);
      expect(logs.some((l) => /^\[zensus-db\] ok, Tabelle 4000W-000\d geladen/.test(l))).toBe(true);
      expect(logs.some((l) => /^\[zensus-db\] Fehler genesis-15/.test(l))).toBe(true);
      expect(logs.join('\n')).not.toMatch(/geheim/);
    } finally {
      spyLog.mockRestore();
      spyWarn.mockRestore();
    }
  });

  it('Selbstprüfung für /api/health: lädt 4000W-0004 (Deutschland) einmal, Zustand ok – ohne Zugangsdaten in der Antwort', async () => {
    ctx.cfg.zensusDbUser = 'geheimer-nutzer';
    ctx.cfg.offlineLayers = false;
    const z = fakeZensusDb();
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      zensusDbSelfCheck(ctx, z.deps);
      await vi.waitFor(() => expect(zensusDbStatus(ctx).state).toBe('ok'));
      expect(z.calls.map((c) => [c.body.get('name'), c.body.get('regionalvariable')])).toEqual([['4000W-0004', 'GEODL1']]);
      expect(zensusDbStatus(ctx)).toMatchObject({ state: 'ok', table: '4000W-0004' });
      expect(JSON.stringify(zensusDbStatus(ctx))).not.toMatch(/geheim/);
      zensusDbSelfCheck(ctx, z.deps);
      expect(z.calls).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('Lauf ohne Zugang speichert „no-access“, mit Zugang die Vergleichswerte (Gemeinde, Kreis, Deutschland)', async () => {
    // Projekt aus den Demodaten (site_market verweist auf projects)
    closeContext(ctx);
    ctx = createContext({ dbPath: ':memory:', offlineLayers: true, zensusDbUser: null, zensusDbPassword: null, contextDelayMs: 1e6 }, { seed: true });
    const projectId = (ctx.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string }).id;
    const at: [number, number] = [13.6398, 51.1036];
    const radebeul: SiteDeps['fetch'] = async (url, init) => (/wfs_vg250/.test(url) ? { ok: true, status: 200, text: async () => VG250_RADEBEUL } : fakeMarketFetch(url, init));
    const z = fakeZensusDb({ radebeul: true });
    setMarketDepsOverride({ fetch: radebeul, timeoutMs: 1000 }, z.deps);
    try {
      await startMarket(ctx, projectId, at);
      let s = storedMarket(ctx, projectId, at)!;
      expect(s).toMatchObject({ area: { ars: '146270210210', district: '14627' }, zensusDbState: 'no-access' });
      expect(z.calls).toHaveLength(0);
      ctx.cfg.zensusDbUser = 'token-abc';
      expect(marketStale(s, ctx)).toBe(true);
      await startMarket(ctx, projectId, at);
      s = storedMarket(ctx, projectId, at)!;
      expect(s.zensusDbState).toBe('ok');
      const m = buildMarket({ zensus: s.zensus!, landValues: null, area: s.area, zensusDb: s.zensusDb });
      expect(m.area).toEqual({ municipality: { key: '146270210210', name: 'Radebeul' }, district: { key: '14627', name: 'Meißen' } });
      expect(m.figures.find((f) => f.id === 'rent')!.compare).toEqual([
        { level: 'region', value: 7.2 },
        { level: 'municipality', value: 7.4 },
        { level: 'district', value: 6.1 },
        { level: 'germany', value: 7.28 },
      ]);
      expect(m.figures.find((f) => f.id === 'vacancy')!.compare.map((c) => c.level)).toEqual(['region', 'municipality', 'district', 'germany']);
      expect(m.sources.map((x) => x.id)).toEqual(['zensus2022', 'zensus2022-db', 'inkar', 'bkg-vg250']);
    } finally {
      setMarketDepsOverride(undefined);
    }
  });
});

describe('Markt: INKAR-Kreiswerte (BBSR, INKAR 2025)', () => {
  it('Datei: 400 Kreise, klein, Jahrgänge und Lizenz', () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/lib/site/inkarKreise.json');
    expect(fs.statSync(file).size).toBeLessThan(200_000);
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(Object.keys(j.kreise)).toHaveLength(400);
    expect(Object.keys(j.kreise).every((k: string) => /^\d{5}$/.test(k))).toBe(true);
    expect(j.indicators.map((d: { id: string; year: number }) => `${d.id} ${d.year}`)).toEqual(['offer_rent 2024', 'completions 2023', 'pop_change 2023', 'pop_forecast 2024', 'income 2022']);
    expect(INKAR_SOURCE).toMatchObject({ license: 'Datenlizenz Deutschland – Namensnennung 2.0', attribution: expect.stringMatching(/© BBSR Bonn 2025/) });
  });
  it('Dresden: echte Werte mit Jahrgang und Bundeswert; unbekannter Kreis → null', () => {
    const d = inkarDistrict('14612')!;
    expect(d.name).toBe('Dresden, Stadt');
    expect(d.values).toEqual([
      { id: 'offer_rent', unit: 'eur_sqm', value: 9, germany: 11, year: 2024 },
      { id: 'completions', unit: 'per_1000', value: 3.32, germany: 3.53, year: 2023 },
      { id: 'pop_change', unit: 'change', value: 0.0151, germany: 0.0053, year: 2023, period: '2018–2023' },
      { id: 'pop_forecast', unit: 'change', value: 0.02, germany: 0.0021, year: 2024, period: '2022–2040' },
      { id: 'income', unit: 'eur_month', value: 1941, germany: 2170, year: 2022 },
    ]);
    expect(inkarDistrict('01001')!.name).toBe('Flensburg, Stadt');
    expect(inkarDistrict('99999')).toBeNull();
  });
  it('im Markt: Kreiszeilen ohne Note; ohne Gemeinde benannt', () => {
    const m = buildMarket({ zensus: null, landValues: null, area: parseVg250(VG250_DRESDEN), zensusDbMissing: 'no-access' });
    expect(m.figures.map((f) => f.id)).toEqual(['land_value', 'rent', 'vacancy', 'market_vacancy', 'owner_share', 'flat_size', 'offer_rent', 'completions', 'pop_change', 'pop_forecast', 'income']);
    expect(m.figures.find((f) => f.id === 'pop_forecast')).toMatchObject({ scope: 'district', value: 0.02, compare: [{ level: 'germany', value: 0.0021 }], note: { year: 2024, period: '2022–2040' }, source: { id: 'inkar' } });
    expect(m.sources.map((x) => x.id)).toEqual(['inkar', 'bkg-vg250']);
    expect(JSON.stringify(m)).not.toMatch(/"score"/);
    const none = buildMarket({ zensus: null, landValues: null, area: null, zensusDbMissing: 'no-access' });
    expect(none.figures.find((f) => f.id === 'income')).toMatchObject({ value: null, missing: 'no-answer', scope: 'district' });
    expect(none.area).toEqual({ missing: 'no-answer', compareMissing: 'no-access' });
    const pending = buildMarket({ zensus: null, landValues: null, areaMissing: 'pending', zensusDbMissing: 'pending' });
    expect(pending.figures.find((f) => f.id === 'offer_rent')!.missing).toBe('pending');
  });
});
