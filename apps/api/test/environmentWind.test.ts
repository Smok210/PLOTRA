/**
 * Hauptwindrichtung aus Stationsdaten (apps/api/src/lib/environment/wind.ts, Dok. 49 W2): Stationswahl und Mittelung, Rückfall
 * außerhalb der Abdeckung, Vorrang der Übersteuerung, Hauptrichtung bei zweigipfliger Verteilung, mitgelieferte Tabelle und
 * Antwortformat der Auskunft GET /api/environment/wind/:projectId. Rechnung aus eingespielten Tabellen bzw. der Tabelle im Repo
 * – nie ein Abruf nach außen.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { ASSUMED_WIND_DEG, MAX_STATION_KM, WIND_TABLE, distanceKm, mainWindOf, resolveWind, windForSite, type WindStation, type WindTable } from '../src/lib/environment/wind.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

/** Verteilung mit allem Wind in einem Sektor (Herkunft `deg`) */
const only = (deg: number) => Array.from({ length: 12 }, (_, i) => (i === deg / 30 ? 1000 : 0));
const station = (id: number, name: string, lon: number, lat: number, strong: number[], extra: Partial<WindStation> = {}): WindStation => ({
  id, name, lat, lon, alt: 100, from: 2021, to: 2025, n: 43000, calm: 0, strongShare: 400, meanMs: 3.2, all: strong, strong, ...extra,
});
const table = (stations: WindStation[]): WindTable => ({ ...WIND_TABLE, stations });
/** Punkt `km` östlich von [10, 50] (1° Länge ≈ 71,5 km auf 50° Breite) */
const east = (km: number): [number, number] => [10 + km / 71.5, 50];

describe('Hauptrichtung einer Verteilung (mainWindOf)', () => {
  it('ein Gipfel: Mitte des stärksten 90°-Fensters, nach den Randsektoren verschoben, auf 10° gerundet', () => {
    expect(mainWindOf(only(240))).toEqual({ deg: 240, share: 1 });
    // West 400, Südwest (240°) 300, 300° 100: Fenster um 270°, Mitte Richtung Südwest verschoben (270 − 200/800·30 = 262,5 → 260)
    const r = mainWindOf([20, 20, 20, 20, 20, 20, 20, 20, 300, 400, 100, 40])!;
    expect(r.deg).toBe(260);
    expect(r.share).toBeCloseTo(0.8, 5);
    expect(r.secondary).toBeUndefined();
  });

  it('breite Verteilung: das Fenster zählt, nicht der stärkste Einzelsektor', () => {
    // stärkster Einzelsektor Ost (90°: 260), aber Südwest bis West zusammen 600
    const r = mainWindOf([0, 0, 40, 260, 40, 0, 0, 60, 200, 200, 200, 0])!;
    expect(r.deg).toBe(270);
  });

  it('zweigipflig: Zweitrichtung wird genannt, wenn sie nahe heranreicht – sonst nicht', () => {
    // West knapp vor Südsüdost (wie Dresden-Klotzsche)
    const two = mainWindOf([18, 15, 45, 32, 51, 206, 110, 71, 152, 157, 99, 45])!;
    expect(two.deg).toBe(270);
    expect(two.secondary?.deg).toBe(170);
    expect(two.secondary!.share).toBeLessThan(two.share);
    // Nebengipfel unter zwei Dritteln des Hauptfensters: keine Zweitrichtung
    const one = mainWindOf([10, 10, 100, 150, 20, 10, 10, 60, 280, 250, 80, 20])!;
    expect(one.deg).toBe(260);
    expect(one.secondary).toBeUndefined();
  });

  it('Fenster über Nord hinweg und leere Verteilung', () => {
    expect(mainWindOf([400, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 300])!.deg).toBe(0);
    expect(mainWindOf(new Array(12).fill(0))).toBeNull();
  });
});

describe('Stationswahl (windForSite)', () => {
  it('nahe Station gilt allein', () => {
    const w = windForSite(east(8), table([station(1, 'Nah', 10, 50, only(210)), station(2, 'Fern', 10.5, 50, only(300))]));
    expect(w).toMatchObject({ source: 'station', windFromDeg: 210, basis: 'strong' });
    expect(w.stations).toEqual([{ id: 1, name: 'Nah', distanceKm: 8, from: 2021, to: 2025, weight: 1 }]);
    expect(w.attribution).toContain('Deutscher Wetterdienst');
  });

  it('ohne nahe Station: Mittel der nächsten Stationen, gewichtet mit 1/Entfernung²', () => {
    // 20 km zur Station A (Südwest), 40 km zur Station B (West): Gewichte 0,8 und 0,2
    const t = table([station(1, 'A', 10, 50, only(240)), station(2, 'B', 10 + 60 / 71.5, 50, only(270))]);
    const w = windForSite(east(20), t);
    expect(w.stations!.map((s) => [s.name, s.distanceKm, s.weight])).toEqual([['A', 20, 0.8], ['B', 40, 0.2]]);
    expect(w.rose![8]).toBe(800);
    expect(w.rose![9]).toBe(200);
    // Mitte des Fensters zwischen beiden Richtungen, näher an der näheren Station
    expect(w.windFromDeg).toBe(250);
  });

  it('Bergstation neben Talstation geht nicht ins Mittel ein; höchstens drei Stationen', () => {
    const t = table([
      station(1, 'Tal', 10, 50, only(240)),
      station(2, 'Gipfel', 10 + 45 / 71.5, 50, only(300), { alt: 900 }),
      station(3, 'C', 10 + 50 / 71.5, 50, only(240)),
      station(4, 'D', 10 - 30 / 71.5, 50, only(240)),
      station(5, 'E', 10 - 35 / 71.5, 50, only(240)),
    ]);
    const w = windForSite(east(20), t);
    expect(w.stations!.map((s) => s.name)).toEqual(['Tal', 'C', 'D']);
    expect(w.windFromDeg).toBe(240);
  });

  it('zu wenig kräftiger Wind an der Station: Verteilung aller Winde', () => {
    const w = windForSite(east(3), table([station(1, 'Tallage', 10, 50, only(30), { all: only(210), strongShare: 60 })]));
    expect(w).toMatchObject({ windFromDeg: 210, basis: 'all' });
  });

  it('außerhalb der Abdeckung (keine Station bis 60 km, kein Bezugspunkt): Annahme 240°, als Annahme ausgewiesen', () => {
    const t = table([station(1, 'A', 10, 50, only(90))]);
    expect(windForSite(east(MAX_STATION_KM + 2), t)).toEqual({ revision: 1, windFromDeg: ASSUMED_WIND_DEG, source: 'default' });
    expect(windForSite(east(MAX_STATION_KM - 2), t).source).toBe('station');
    expect(windForSite(null, t).source).toBe('default');
    expect(windForSite([Number.NaN, 50], t).source).toBe('default');
    // Projekt ohne Standort (Bezugspunkt 0/0) und Ausland fern der Grenze mit der mitgelieferten Tabelle
    expect(windForSite([0, 0]).source).toBe('default');
    expect(windForSite([16.3738, 48.2082]).source).toBe('default');
  });
});

describe('Vorrang (resolveWind): Übersteuerung vor Stationswert vor Annahme', () => {
  const site = windForSite(east(8), table([station(7, 'Nah', 10, 50, [18, 15, 45, 32, 51, 206, 110, 71, 152, 157, 99, 45])]));

  it('ohne Übersteuerung: Stationswert mit Station, Entfernung, Zeitraum und Quellenvermerk', () => {
    expect(resolveWind(undefined, site)).toEqual({
      windFromDeg: 270,
      windSource: 'station',
      wind: { station: 'Nah', distanceKm: 8, from: 2021, to: 2025, stations: 1, secondaryFromDeg: 170, attribution: WIND_TABLE.source.attribution },
    });
  });

  it('Übersteuerung gilt – auch „keine Windregel“ (null)', () => {
    expect(resolveWind(90, site)).toEqual({ windFromDeg: 90, windSource: 'manual' });
    expect(resolveWind(360, site)).toEqual({ windFromDeg: 0, windSource: 'manual' });
    expect(resolveWind(null, site)).toEqual({ windFromDeg: null, windSource: 'manual' });
  });

  it('ohne Station: Annahme', () => {
    expect(resolveWind(undefined, windForSite(null))).toEqual({ windFromDeg: 240, windSource: 'default' });
    expect(resolveWind(135, windForSite(null))).toEqual({ windFromDeg: 135, windSource: 'manual' });
  });
});

describe('mitgelieferte Tabelle (windTable.json)', () => {
  it('Aufbau: Quelle mit Lizenz und Quellenvermerk, 12 Sektoren, plausible Stationen', () => {
    expect(WIND_TABLE.source.license).toBe('CC BY 4.0');
    expect(WIND_TABLE.source.attribution).toMatch(/^Datenbasis: Deutscher Wetterdienst/);
    expect(WIND_TABLE.source.url).toMatch(/^https:\/\/opendata\.dwd\.de\//);
    expect(WIND_TABLE.sectors).toBe(12);
    expect(WIND_TABLE.stations.length).toBeGreaterThan(200);
    for (const s of WIND_TABLE.stations) {
      expect(s.lat).toBeGreaterThan(47);
      expect(s.lat).toBeLessThan(55.2);
      expect(s.lon).toBeGreaterThan(5.8);
      expect(s.lon).toBeLessThan(15.1);
      expect(s.to - s.from + 1).toBeGreaterThanOrEqual(3);
      // mindestens 90 % der Stunden des Zeitraums
      expect(s.n).toBeGreaterThanOrEqual(0.9 * (s.to - s.from + 1) * 8760);
      for (const list of [s.all, s.strong]) {
        expect(list).toHaveLength(12);
        expect(Math.abs(list.reduce((a, b) => a + b, 0) - 1000)).toBeLessThanOrEqual(6);
      }
    }
  });

  it('bekannte Orte (öffentliche Stadtzentren): Station in der Nähe, Richtung im erwarteten Bereich', () => {
    const at = (lon: number, lat: number) => windForSite([lon, lat]);
    // Dresden: West, dazu Südsüdost (Elbtal, „Böhmischer Wind“)
    const dd = at(13.7373, 51.0504);
    expect(dd.stations![0]!.name).toBe('Dresden-Klotzsche');
    expect(dd.windFromDeg).toBeGreaterThanOrEqual(250);
    expect(dd.windFromDeg).toBeLessThanOrEqual(280);
    expect(dd.secondaryFromDeg).toBeGreaterThanOrEqual(140);
    expect(dd.secondaryFromDeg).toBeLessThanOrEqual(190);
    // Leipzig, München, Hamburg: Südwest bis West; Freiburg: Südsüdwest (Oberrheingraben)
    for (const [lon, lat, lo, hi] of [[12.3731, 51.3397, 220, 260], [11.5755, 48.1374, 240, 280], [9.9937, 53.5511, 220, 270], [7.8421, 47.999, 190, 230]] as const) {
      const w = at(lon, lat);
      expect(w.source).toBe('station');
      expect(w.windFromDeg).toBeGreaterThanOrEqual(lo);
      expect(w.windFromDeg).toBeLessThanOrEqual(hi);
    }
  });

  it('Entfernung: Dresden–Leipzig rund 100 km', () => {
    expect(distanceKm([13.7373, 51.0504], [12.3731, 51.3397])).toBeGreaterThan(95);
    expect(distanceKm([13.7373, 51.0504], [12.3731, 51.3397])).toBeLessThan(105);
  });
});

describe('GET /api/environment/wind/:projectId', () => {
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let projectId: string;
  let h: Record<string, string>;

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-wind-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
    app = createApp(ctx);
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  });

  afterAll(() => {
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  it('Antwortformat: Richtung, Herkunft, Stationen, Windrose, Quellenvermerk; nicht zwischengespeichert', async () => {
    const r = await request(app).get(`/api/environment/wind/${projectId}`).set(h).expect(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const w = r.body.wind;
    expect(Object.keys(r.body)).toEqual(['wind']);
    expect(w.source).toBe('station');
    expect(w.revision).toBe(1);
    expect(w.windFromDeg % 10).toBe(0);
    expect(w.stations[0]).toEqual({ id: expect.any(Number), name: expect.any(String), distanceKm: expect.any(Number), from: expect.any(Number), to: expect.any(Number), weight: expect.any(Number) });
    expect(w.rose).toHaveLength(12);
    expect(['strong', 'all']).toContain(w.basis);
    expect(w.attribution).toBe(WIND_TABLE.source.attribution);
    expect(w.sourceName_de).toBe(WIND_TABLE.source.name_de);
  });

  it('nur angemeldet und nur für eigene Projekte; ungültige Projektnummer 400', async () => {
    await request(app).get(`/api/environment/wind/${projectId}`).expect(401);
    await request(app).get('/api/environment/wind/000000000000000000000000').set(h).expect(404);
    await request(app).get('/api/environment/wind/nicht-gueltig').set(h).expect(400);
  });
});
