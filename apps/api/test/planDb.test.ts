/**
 * Plan-Datei des Standort-Tools (Dok. 59): Import der osmium-GeoJSON-Folge, Klassifizierung (Gebäude, Wege Fuß/Rad, Bahn,
 * Gewässer, Grün, Bäume), exakte gemeinsame Wegknoten, Zuschnitt auf das Abfragerechteck. Synthetische Daten, keine Dienste.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  classifyBuilding,
  classifyGreen,
  classifyRail,
  classifyWaterLine,
  classifyWay,
  closePlanDb,
  importPlanGeojsonSeq,
  planDbInfo,
  planDbPath,
  planFeaturesAround,
  PLAN_DB_VERSION,
  type PlanImportStats,
} from '../src/lib/site/planDb.js';
import type { RawPlanFeatures } from '../src/lib/site/mapTypes.js';

const at: [number, number] = [13.7357123, 51.0637456];
const dLat = (m: number) => m / 111_195;
const dLon = (m: number) => m / (111_195 * Math.cos((at[1] * Math.PI) / 180));
const RS = '\u001e';
const feat = (geometry: unknown, properties: Record<string, unknown>) => RS + JSON.stringify({ type: 'Feature', geometry, properties });
const sq = (cx: number, cy: number, halfM: number) => [
  [
    [cx - dLon(halfM), cy - dLat(halfM)],
    [cx + dLon(halfM), cy - dLat(halfM)],
    [cx + dLon(halfM), cy + dLat(halfM)],
    [cx - dLon(halfM), cy + dLat(halfM)],
    [cx - dLon(halfM), cy - dLat(halfM)],
  ],
];
/** Punkt in lokalen Metern um `at`, auf 7 Nachkommastellen wie osmium */
const P = (x: number, y: number): [number, number] => [Math.round((at[0] + dLon(x)) * 1e7) / 1e7, Math.round((at[1] + dLat(y)) * 1e7) / 1e7];

// gemeinsamer Kreuzungsknoten zweier Wege
const X = P(100, 0);

const lines = [
  // Wege
  feat({ type: 'LineString', coordinates: [P(-200, 0), P(0, 0), X] }, { '@type': 'way', '@id': 101, highway: 'residential', name: 'Hauptstraße' }),
  feat({ type: 'LineString', coordinates: [X, P(100, 150), P(100, 300)] }, { '@type': 'way', '@id': 102, highway: 'footway', bridge: 'yes' }),
  feat({ type: 'LineString', coordinates: [P(-300, -50), P(300, -50)] }, { '@type': 'way', '@id': 103, highway: 'motorway', ref: 'A 4' }),
  feat({ type: 'LineString', coordinates: [P(0, 50), P(0, 120)] }, { '@type': 'way', '@id': 104, highway: 'steps' }),
  feat({ type: 'LineString', coordinates: [P(50, 50), P(50, 120)] }, { '@type': 'way', '@id': 105, highway: 'cycleway' }),
  feat({ type: 'LineString', coordinates: [P(60, 50), P(60, 120)] }, { '@type': 'way', '@id': 106, highway: 'service', access: 'private' }),
  feat({ type: 'LineString', coordinates: [P(70, 50), P(70, 120)] }, { '@type': 'way', '@id': 107, highway: 'construction' }),
  // langer Weg, der das Rechteck nur kreuzt → ganz geliefert
  feat({ type: 'LineString', coordinates: [P(-5000, 200), P(5000, 200)] }, { '@type': 'way', '@id': 108, highway: 'path' }),
  // Bahn
  feat({ type: 'LineString', coordinates: [P(-400, 400), P(400, 400)] }, { '@type': 'way', railway: 'tram', name: 'Linie 11' }),
  feat({ type: 'LineString', coordinates: [P(-400, 410), P(400, 410)] }, { '@type': 'way', railway: 'rail', service: 'siding' }),
  // Gebäude
  feat({ type: 'Polygon', coordinates: sq(P(20, 20)[0], P(20, 20)[1], 8) }, { '@type': 'way', building: 'apartments', 'building:levels': '5' }),
  feat({ type: 'Polygon', coordinates: sq(P(-40, 20)[0], P(-40, 20)[1], 8) }, { '@type': 'way', building: 'yes', 'addr:housenumber': '3' }),
  feat({ type: 'Polygon', coordinates: sq(P(-80, 20)[0], P(-80, 20)[1], 8) }, { '@type': 'way', building: 'school' }),
  feat({ type: 'Polygon', coordinates: sq(P(-120, 20)[0], P(-120, 20)[1], 4) }, { '@type': 'way', building: 'garage' }),
  feat({ type: 'Polygon', coordinates: sq(P(-160, 20)[0], P(-160, 20)[1], 8) }, { '@type': 'way', building: 'yes' }),
  // Laden als Knoten im Wohnhaus bei (-40, 20) → gemischt; Café im Gebäude ohne Hausnummer (-160, 20) → Gewerbe; Bank im Freien
  feat({ type: 'Point', coordinates: P(-40, 21) }, { '@type': 'node', shop: 'bakery' }),
  feat({ type: 'Point', coordinates: P(-160, 19) }, { '@type': 'node', amenity: 'cafe' }),
  feat({ type: 'Point', coordinates: P(-300, 300) }, { '@type': 'node', amenity: 'bench' }),
  // Gebäude außerhalb
  feat({ type: 'Polygon', coordinates: sq(P(3000, 0)[0], P(3000, 0)[1], 8) }, { '@type': 'way', building: 'house' }),
  // Gewässer und Grün
  feat({ type: 'Polygon', coordinates: sq(P(0, -800)[0], P(0, -800)[1], 5000) }, { '@type': 'relation', natural: 'water', water: 'river', name: 'Elbe' }),
  feat({ type: 'LineString', coordinates: [P(-500, -300), P(500, -300)] }, { '@type': 'way', waterway: 'stream', width: '2,5' }),
  feat({ type: 'LineString', coordinates: [P(-500, -310), P(500, -310)] }, { '@type': 'way', waterway: 'river' }),
  feat({ type: 'MultiPolygon', coordinates: [sq(P(200, 200)[0], P(200, 200)[1], 40), sq(P(300, 200)[0], P(300, 200)[1], 20)] }, { '@type': 'relation', leisure: 'park', name: 'Palaisgarten' }),
  feat({ type: 'Polygon', coordinates: sq(P(-200, 200)[0], P(-200, 200)[1], 2) }, { '@type': 'way', landuse: 'grass' }),
  feat({ type: 'Polygon', coordinates: sq(P(-250, -200)[0], P(-250, -200)[1], 30) }, { '@type': 'way', landuse: 'allotments' }),
  feat({ type: 'Point', coordinates: P(10, -10) }, { '@type': 'node', natural: 'tree' }),
  feat({ type: 'Point', coordinates: P(9000, -10) }, { '@type': 'node', natural: 'tree' }),
  // Querungsknoten (kommt bei osmium mit): seit Stufe 3 des Eignungsprofils eine Querung ohne Hilfe
  feat({ type: 'Point', coordinates: X }, { '@type': 'node', highway: 'crossing' }),
  'kaputt{',
];

let dir: string;
let file: string;
let stats: PlanImportStats;
let got: RawPlanFeatures;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-plan-'));
  file = path.join(dir, 'plan.sqlite');
  stats = await importPlanGeojsonSeq(Readable.from(lines.map((l) => l + '\n')), file, { osmDate: '2026-11-18' });
  got = planFeaturesAround(file, at, 1000)!;
});
afterAll(() => {
  closePlanDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Plan-Datei: Klassifizierung', () => {
  it('Wege: Fuß/Rad nach dem Vertrag', () => {
    expect(classifyWay({ highway: 'motorway' })).toMatchObject({ cls: 'motorway', foot: false, bike: false });
    expect(classifyWay({ highway: 'trunk' })).toMatchObject({ cls: 'primary', foot: false, bike: false });
    expect(classifyWay({ highway: 'trunk', foot: 'yes' })).toMatchObject({ foot: true });
    expect(classifyWay({ highway: 'primary' })).toMatchObject({ cls: 'primary', foot: true, bike: true });
    expect(classifyWay({ highway: 'primary', bicycle: 'use_sidepath' })).toMatchObject({ foot: true, bike: false });
    expect(classifyWay({ highway: 'footway' })).toMatchObject({ cls: 'path', foot: true, bike: false });
    expect(classifyWay({ highway: 'footway', bicycle: 'yes' })).toMatchObject({ bike: true });
    expect(classifyWay({ highway: 'path' })).toMatchObject({ foot: true, bike: true });
    expect(classifyWay({ highway: 'path', bicycle: 'no' })).toMatchObject({ bike: false });
    expect(classifyWay({ highway: 'steps', bicycle: 'yes' })).toMatchObject({ cls: 'steps', foot: true, bike: false });
    expect(classifyWay({ highway: 'cycleway' })).toMatchObject({ cls: 'cycleway', foot: true, bike: true });
    expect(classifyWay({ highway: 'cycleway', foot: 'no' })).toMatchObject({ foot: false });
    expect(classifyWay({ highway: 'pedestrian' })).toMatchObject({ cls: 'pedestrian', foot: true, bike: false });
    expect(classifyWay({ highway: 'residential', foot: 'no' })).toMatchObject({ foot: false, bike: true });
    expect(classifyWay({ highway: 'service', access: 'private' })).toMatchObject({ foot: false, bike: false });
    expect(classifyWay({ highway: 'service', access: 'private', foot: 'yes' })).toMatchObject({ foot: true, bike: false });
    expect(classifyWay({ highway: 'track' })).toMatchObject({ cls: 'path', foot: true, bike: true });
    expect(classifyWay({ highway: 'living_street' })).toMatchObject({ cls: 'residential' });
    expect(classifyWay({ highway: 'residential', tunnel: 'building_passage' })).toMatchObject({ tunnel: false });
    expect(classifyWay({ highway: 'residential', tunnel: 'yes', bridge: 'viaduct' })).toMatchObject({ tunnel: true, bridge: true });
    expect(classifyWay({ highway: 'proposed' })).toBeNull();
    expect(classifyWay({ highway: 'platform' })).toBeNull();
  });
  it('Gebäude, Grün, Wasser, Bahn', () => {
    expect(classifyBuilding({ building: 'house' })).toBe('residential');
    expect(classifyBuilding({ building: 'apartments', shop: 'bakery' })).toBe('mixed');
    expect(classifyBuilding({ building: 'yes', 'addr:housenumber': '1' })).toBe('residential');
    expect(classifyBuilding({ building: 'yes', amenity: 'school' })).toBe('public');
    expect(classifyBuilding({ building: 'yes', shop: 'supermarket' })).toBe('commercial');
    expect(classifyBuilding({ building: 'industrial' })).toBe('commercial');
    expect(classifyBuilding({ building: 'church' })).toBe('public');
    expect(classifyBuilding({ building: 'shed' })).toBe('other');
    expect(classifyBuilding({ building: 'yes' })).toBe('other');
    expect(classifyBuilding({ building: 'no' })).toBeNull();
    expect(classifyGreen({ natural: 'wood' })).toBe('forest');
    expect(classifyGreen({ landuse: 'meadow' })).toBe('grass');
    expect(classifyGreen({ amenity: 'grave_yard' })).toBe('cemetery');
    expect(classifyGreen({ leisure: 'garden' })).toBeNull();
    expect(classifyGreen({ leisure: 'garden', name: 'Großer Garten' })).toBe('park');
    expect(classifyWaterLine({ waterway: 'canal' })).toEqual({ kind: 'canal', width: 15 });
    expect(classifyWaterLine({ waterway: 'river', width: '120 m' })).toEqual({ kind: 'river', width: 120 });
    expect(classifyWaterLine({ waterway: 'stream', tunnel: 'culvert' })).toBeNull();
    expect(classifyWaterLine({ waterway: 'ditch' })).toBeNull();
    expect(classifyRail({ railway: 'light_rail' })).toBe('light_rail');
    expect(classifyRail({ railway: 'abandoned' })).toBeNull();
    expect(classifyRail({ railway: 'rail', service: 'yard' })).toBeNull();
  });
});

describe('Plan-Datei: Import und Abfrage', () => {
  it('Import zählt richtig', () => {
    expect(stats).toMatchObject({ ways: 7, rail: 1, buildings: 6, waterLines: 2, water: 1, green: 3, trees: 2, usePoints: 2, crossings: 1 });
    expect(stats.read).toBe(lines.length);
    expect(stats.skipped).toBe(5); // kaputte Zeile, Baustelle, Bank, Abstellgleis, Rasen < 50 m²
  });

  it('Info und Pfad', () => {
    const info = planDbInfo(file)!;
    expect(info.version).toBe(PLAN_DB_VERSION);
    expect(info.stand).toBe('2026-11-18');
    expect(info.counts.buildings).toBe(6);
    expect(info.bytes).toBeGreaterThan(0);
    expect(got.osmDate).toBe('2026-11-18');
    const old = process.env.OSM_PLAN_DB;
    delete process.env.OSM_PLAN_DB;
    expect(planDbPath({ filesDir: '/data/files' })).toBe(process.env.OSM_DB ? path.join(path.dirname(process.env.OSM_DB), 'plan.sqlite') : '/data/osm/plan.sqlite');
    process.env.OSM_PLAN_DB = '/x/p.sqlite';
    expect(planDbPath({ filesDir: '/data/files' })).toBe('/x/p.sqlite');
    if (old === undefined) delete process.env.OSM_PLAN_DB;
    else process.env.OSM_PLAN_DB = old;
  });

  it('Wege exakt, gemeinsame Knoten identisch, Attribute', () => {
    const w = (id: number) => got.ways.find((x) => x.id === id)!;
    expect(w(101).pts[2]).toEqual(X);
    expect(w(102).pts[0]).toEqual(X);
    expect(w(101).pts[2]![0]).toBe(w(102).pts[0]![0]);
    expect(w(101)).toMatchObject({ cls: 'residential', name: 'Hauptstraße', foot: true, bike: true });
    expect(w(102)).toMatchObject({ cls: 'path', bridge: true, foot: true, bike: false });
    expect(w(103)).toMatchObject({ cls: 'motorway', foot: false, bike: false });
    expect(w(104)).toMatchObject({ cls: 'steps', bike: false });
    expect(w(106)).toMatchObject({ foot: false, bike: false });
    expect(got.ways.some((x) => x.id === 107)).toBe(false);
    // unvereinfacht: alle Punkte, auch der kollineare Mittelpunkt
    expect(w(101).pts).toHaveLength(3);
    expect(w(101).pts[1]).toEqual(P(0, 0));
    // kreuzt das Rechteck nur: ganz geliefert
    expect(w(108).pts[0]).toEqual(P(-5000, 200));
  });

  it('Gebäude mit Nutzung, Geschossen, Nutzungspunkten; außerhalb fehlt', () => {
    expect(got.buildings).toHaveLength(5);
    const near = (x: number) => got.buildings.find((b) => Math.abs(b.ring[0]![0] - P(x, 20)[0]) < dLon(15))!;
    expect(near(20)).toMatchObject({ use: 'residential', levels: 5 });
    expect(near(-40).use).toBe('mixed');
    expect(near(-80).use).toBe('public');
    expect(near(-120).use).toBe('other');
    expect(near(-160).use).toBe('commercial');
    expect(near(20).ring).toHaveLength(4); // ohne Wiederholung des ersten Punkts
  });

  it('Bahn, Gewässer, Grün, Bäume', () => {
    expect(got.rail).toEqual([expect.objectContaining({ kind: 'tram', name: 'Linie 11' })]);
    expect(got.waterLines.map((l) => [l.kind, l.width]).sort()).toEqual([['river', 25], ['stream', 2.5]]);
    // große Fläche auf das Rechteck (+10 %) zugeschnitten
    expect(got.water).toHaveLength(1);
    for (const [x, y] of got.water[0]!) {
      expect(Math.abs(x - at[0])).toBeLessThanOrEqual(dLon(1100) + 1e-9);
      expect(Math.abs(y - at[1])).toBeLessThanOrEqual(dLat(1100) + 1e-9);
    }
    expect(got.green.filter((g) => g.kind === 'park')).toHaveLength(2); // je Außenring ein Eintrag
    expect(got.green.find((g) => g.kind === 'park')!.name).toBe('Palaisgarten');
    expect(got.green.some((g) => g.kind === 'allotments')).toBe(true);
    expect(got.green.some((g) => g.kind === 'grass')).toBe(false); // < 50 m²
    expect(got.trees).toEqual([P(10, -10)]);
  });

  it('ohne Datei oder mit alter Version: null', async () => {
    expect(planFeaturesAround(path.join(dir, 'fehlt.sqlite'), at, 500)).toBeNull();
    const { default: Database } = await import('better-sqlite3');
    const other = path.join(dir, 'alt.sqlite');
    fs.copyFileSync(file, other);
    const db = new Database(other);
    db.prepare("UPDATE meta SET value = '0' WHERE key = 'version'").run();
    db.close();
    expect(planFeaturesAround(other, at, 500)).toBeNull();
  });
});

describe('Aufbau (osmBuild): welche Datei wird neu gebaut', () => {
  it('nichts zu tun bei gleichem Stand; fehlende/ältere Plan-Datei löst den Download aus; --pois-only lässt sie aus', async () => {
    const { vi } = await import('vitest');
    const { importGeojsonSeq, closeOsmDb } = await import('../src/lib/site/osmDb.js');
    const { buildOsmDb } = await import('../src/lib/site/osmBuild.js');
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-build-'));
    const env = { OSM_DB: process.env.OSM_DB, OSM_PLAN_DB: process.env.OSM_PLAN_DB };
    process.env.OSM_DB = path.join(d, 'pois.sqlite');
    delete process.env.OSM_PLAN_DB;
    const LM = 'Wed, 18 Nov 2026 21:00:00 GMT';
    const fetchMock = vi.fn(async (_u: string, init?: { method?: string }) =>
      init?.method === 'HEAD' ? new Response(null, { status: 200, headers: { 'last-modified': LM } }) : new Response('nein', { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const quiet = () => {};
    try {
      await importGeojsonSeq(Readable.from([]), path.join(d, 'pois.sqlite'), { lastModified: LM });
      // Plan-Datei fehlt → Download wird versucht (hier 503)
      await expect(buildOsmDb({ filesDir: path.join(d, 'files') }, { log: quiet })).rejects.toThrow('HTTP 503');
      expect(await buildOsmDb({ filesDir: path.join(d, 'files') }, { log: quiet, only: 'pois' })).toEqual({ skipped: 'current' });
      closePlanDb();
      await importPlanGeojsonSeq(Readable.from([]), path.join(d, 'plan.sqlite'), { lastModified: LM });
      // gleicher Stand, aber ohne ÖPNV-Linien (Aufbau vor dem Linien-Import) → Download
      await expect(buildOsmDb({ filesDir: path.join(d, 'files') }, { log: quiet, only: 'plan' })).rejects.toThrow('HTTP 503');
      closePlanDb();
      await importPlanGeojsonSeq(Readable.from([]), path.join(d, 'plan.sqlite'), { lastModified: LM });
      const { importPlanRoutesOpl } = await import('../src/lib/site/planDb.js');
      await importPlanRoutesOpl(Readable.from([]), path.join(d, 'plan.sqlite'));
      expect(await buildOsmDb({ filesDir: path.join(d, 'files') }, { log: quiet })).toEqual({ skipped: 'current' });
      // älterer Stand der Plan-Datei → wieder Download
      closePlanDb();
      await importPlanGeojsonSeq(Readable.from([]), path.join(d, 'plan.sqlite'), { lastModified: 'Wed, 11 Nov 2026 21:00:00 GMT' });
      await expect(buildOsmDb({ filesDir: path.join(d, 'files') }, { log: quiet, only: 'plan' })).rejects.toThrow('HTTP 503');
      // Arbeitsdateien und Sperre aufgeräumt
      expect(fs.readdirSync(d).sort()).toEqual(['pois.sqlite', 'plan.sqlite'].sort());
    } finally {
      vi.unstubAllGlobals();
      closeOsmDb();
      closePlanDb();
      for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
});
