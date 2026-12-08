/**
 * Standort-Tool (Dok. 59), Netz & Struktur: ÖPNV-Linien aus OSM-Route-Relationen – OPL-Import in die Plan-Datei, Abfrage je
 * Ausschnitt, Buslinien und Liniennummern im Struktur-Vorschlag. Synthetische Daten, keine Dienste, kein osmium.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localFrame } from '../src/lib/site/geo.js';
import type { RawPlanFeatures } from '../src/lib/site/mapTypes.js';
import { classifyRoute, closePlanDb, importPlanGeojsonSeq, importPlanRoutesOpl, openPlanDb, parseOplRelation, planFeaturesAround, planHasHoles, planHasRoutes, planIncomplete, routeRef } from '../src/lib/site/planDb.js';
import { analyseStructure, refsLabel } from '../src/lib/site/structure.js';

const at: [number, number] = [13.7357123, 51.0637456];
const f = localFrame(at);
const P = (x: number, y: number): [number, number] => {
  const q = f.from({ x, y });
  return [Math.round(q[0] * 1e7) / 1e7, Math.round(q[1] * 1e7) / 1e7];
};
const RS = '\u001e';
const feat = (geometry: unknown, properties: Record<string, unknown>) => RS + JSON.stringify({ type: 'Feature', geometry, properties });

const GEOJSON = [
  // Straße in drei Stücken; 201 und 202 fahren die Busse 61 und 64, 203 nur 61; 204 keine Linie
  feat({ type: 'LineString', coordinates: [P(-600, 0), P(-200, 0)] }, { '@type': 'way', '@id': 201, highway: 'secondary', name: 'Königsbrücker Straße' }),
  feat({ type: 'LineString', coordinates: [P(-200, 0), P(200, 0)] }, { '@type': 'way', '@id': 202, highway: 'secondary', name: 'Königsbrücker Straße' }),
  feat({ type: 'LineString', coordinates: [P(200, 0), P(600, 0)] }, { '@type': 'way', '@id': 203, highway: 'secondary', name: 'Königsbrücker Straße' }),
  feat({ type: 'LineString', coordinates: [P(0, -600), P(0, 600)] }, { '@type': 'way', '@id': 204, highway: 'residential' }),
  // Straßenbahngleis mit Streckennummer am Gleis (keine Linie), Linie 7 und 8 über die Relationen
  feat({ type: 'LineString', coordinates: [P(-600, 300), P(600, 300)] }, { '@type': 'way', '@id': 301, railway: 'tram', ref: '6363' }),
].join('\n');

const OPL = [
  'r9001 Ttype=route,route=bus,ref=61,name=Bus%20%61:%20%L%f6%btau Mw201@,w202@forward,w203@,n55@stop,w77@platform',
  'r9002 Ttype=route,route=bus,ref=64,name=Bus%20%64 Mw201@,w202@',
  'r9003 Ttype=route,route=tram,ref=7,name=Tram%20%7 Mw301@',
  'r9004 Ttype=route,route=tram,ref=8 Mw301@',
  'r9005 Ttype=route,route=hiking,ref=X Mw204@',
  'w201 Thighway=secondary Nn1,n2',
  'r9006 Ttype=route,route=bus,ref=Stadtrundfahrt%20%Linie Mw204@',
].join('\n');

describe('Route-Relationen: Bausteine', () => {
  it('OPL-Zeile mit Escapes, Wegmitglieder mit Rolle; Art und Liniennummer', () => {
    const r = parseOplRelation('r9001 Ttype=route,route=bus,ref=61,name=Bus%20%61:%20%L%f6%btau Mw201@,w202@forward,n55@stop')!;
    expect(r.id).toBe(9001);
    expect(r.tags).toMatchObject({ route: 'bus', ref: '61', name: 'Bus 61: Löbtau' });
    expect(r.ways).toEqual([{ ref: 201, role: '' }, { ref: 202, role: 'forward' }]);
    expect(parseOplRelation('w201 Thighway=x')).toBeNull();
    expect(classifyRoute({ type: 'route', route: 'trolleybus' })).toBe('bus');
    expect(classifyRoute({ type: 'route', route: 'train' })).toBe('rail');
    expect(classifyRoute({ type: 'route', route: 'hiking' })).toBeNull();
    expect(routeRef('S1')).toBe('S1');
    expect(routeRef(' RE  50 ')).toBe('RE 50');
    expect(routeRef('Stadtrundfahrt Linie')).toBeUndefined();
    expect(refsLabel(['64', '61', '61'])).toBe('61, 64');
    expect(refsLabel(['10', '9', '61', '2'])).toBe('2, 9, 10 …');
  });
});

describe('Plan-Datei mit Linien', () => {
  let dir: string;
  let file: string;
  let raw: RawPlanFeatures;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-routes-'));
    file = path.join(dir, 'plan.sqlite');
    await importPlanGeojsonSeq(Readable.from([GEOJSON]), file, { osmDate: '2026-11-15' });
    // Datei vor dem Linien-Import: lesbar, aber ohne Linien
    expect(planHasRoutes(openPlanDb(file)!.meta)).toBe(false);
    expect(planHasHoles(openPlanDb(file)!.meta)).toBe(true);
    expect(planIncomplete(openPlanDb(file)!.meta)).toBe(true);
    expect(planFeaturesAround(file, at, 800)!.routes).toBeUndefined();
    closePlanDb();
    const stats = await importPlanRoutesOpl(Readable.from([OPL]), file);
    expect(stats).toEqual({ routes: 5, ways: 8 });
    raw = planFeaturesAround(file, at, 800)!;
  });

  afterAll(() => {
    closePlanDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('Linien mit Wegen im Ausschnitt; Bahnsteige und Haltepunkte zählen nicht; Gleise tragen ihre OSM-Id', () => {
    expect(planHasRoutes(openPlanDb(file)!.meta)).toBe(true);
    expect(planIncomplete(openPlanDb(file)!.meta)).toBe(false);
    const routes = raw.routes!;
    const bus61 = routes.find((r) => r.ref === '61')!;
    expect(bus61.kind).toBe('bus');
    expect(bus61.ways.sort()).toEqual([201, 202, 203]);
    expect(routes.find((r) => r.ref === '64')!.ways.sort()).toEqual([201, 202]);
    expect(routes.filter((r) => r.kind === 'tram').map((r) => r.ref).sort()).toEqual(['7', '8']);
    // Wanderweg-Relation entfällt; Bus ohne gültige Nummer bleibt, ohne ref
    expect(routes.some((r) => r.ways.includes(204) && r.kind === 'bus' && !r.ref)).toBe(true);
    expect(raw.rail[0]!.id).toBe(301);
  });

  it('Struktur: Buslinien als Linien mit Nummern, Straßenbahn mit Liniennummern statt Streckennummer', () => {
    const to = (p: [number, number]) => f.to(p);
    const s = analyseStructure({
      radius: 1600,
      plot: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }],
      ways: raw.ways.map((w) => ({ id: w.id, pts: w.pts.map(to), cls: w.cls, ...(w.name ? { name: w.name } : {}) })),
      rail: raw.rail.map((r) => ({ ...r, pts: r.pts.map(to) })),
      routes: raw.routes!,
      water: [],
      waterLines: [],
      green: [],
      pois: [],
    });
    const bus = s.transit.lines.filter((l) => l.kind === 'bus');
    expect(bus.map((l) => l.ref ?? '').sort()).toEqual(['', '61', '61, 64']);
    const shared = bus.find((l) => l.ref === '61, 64')!;
    // 201 + 202 verkettet: von x = -600 bis 200
    const xs = shared.pts.filter((_, i) => i % 2 === 0);
    expect(Math.min(...xs)).toBeCloseTo(-600, -1);
    expect(Math.max(...xs)).toBeCloseTo(200, -1);
    const tram = s.transit.lines.filter((l) => l.kind === 'tram');
    expect(tram.map((l) => l.ref)).toEqual(['7, 8']);
  });
});

describe('Plan-Datei unvollständig → Neuaufbau', () => {
  it('fehlende Löcher (Datei vor dem 19.11.2026), Querungshilfen (vor Stufe 3) oder fehlender Linien-Import lösen den Neuaufbau aus; gescheiterter Import nicht', () => {
    expect(planIncomplete({ version: '1', builtAt: 'x', routes: '12', crossings: '1' })).toBe(true);
    expect(planIncomplete({ version: '1', builtAt: 'x', holes: '1', crossings: '1' })).toBe(true);
    expect(planIncomplete({ version: '1', builtAt: 'x', holes: '1', routes: '12' })).toBe(true);
    expect(planIncomplete({ version: '1', builtAt: 'x', holes: '1', routes: '-1', crossings: '1' })).toBe(false);
    expect(planIncomplete({ version: '1', builtAt: 'x', holes: '1', routes: '0', crossings: '1' })).toBe(false);
    expect(planIncomplete(undefined)).toBe(false);
  });
});
