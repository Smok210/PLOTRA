/**
 * Standort-Tool (Dok. 59): Struktur-Vorschlag (Achsen, Knoten, Grünzüge, Brücken), Gesamtberechnung des 2D-Analyseplans aus
 * einer synthetischen Stadt (Länge/Breite) und die API /api/site-map mit In-Memory-Datenbank. Keine Dateien, keine Dienste:
 * Plan-Grundlagen und Ziele kommen über setSiteMapDepsOverride aus Fixtures.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { localFrame } from '../src/lib/site/geo.js';
import { SITE_MAP_REVISION, type RawPlanFeatures, type SiteMap, type SiteMapResponse } from '../src/lib/site/mapTypes.js';
import type { OsmElement } from '../src/lib/site/poi.js';
import { computeSiteMap, setSiteMapDepsOverride, startSiteMap } from '../src/lib/site/siteMap.js';
import { analyseAxes, analyseCorridors, analyseNodes, analyseStructure, clipToCircle, lineRef, type LocalWay } from '../src/lib/site/structure.js';
import type { XY } from '../src/lib/site/routing.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PLOT: XY[] = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }];
const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const line = (...p: [number, number][]): XY[] => p.map(([x, y]) => ({ x, y }));

describe('Achsen und Knoten', () => {
  it('Teilstücke gleichen Namens werden eine Achse, Richtungsfahrbahn entfällt, Ränder als Pfeil, Kreuzung als Knoten', () => {
    const ways: LocalWay[] = [
      { id: 11, pts: line([-1800, 0], [-600, 0]), cls: 'primary', name: 'Hauptstraße' },
      { id: 12, pts: line([-600, 0], [0, 0], [600, 0]), cls: 'primary', name: 'Hauptstraße' },
      { id: 13, pts: line([600, 0], [1800, 0]), cls: 'primary', name: 'Hauptstraße' },
      // Gegenfahrbahn 15 m daneben
      { id: 14, pts: line([1700, 15], [-1700, 15]), cls: 'primary', name: 'Hauptstraße' },
      { id: 21, pts: line([0, -900], [0, 0]), cls: 'secondary', name: 'Querstraße' },
      { id: 22, pts: line([0, 0], [0, 700]), cls: 'secondary', name: 'Querstraße' },
      { id: 31, pts: line([300, 300], [400, 300]), cls: 'residential', name: 'Wohnweg' },
      // kurzes Tertiärstück unter der Mindestlänge
      { id: 41, pts: line([800, 800], [850, 800]), cls: 'tertiary' },
    ];
    const { axes, nameKey } = analyseAxes(ways, 1600);
    expect(axes.map((a) => a.name)).toEqual(['Hauptstraße', 'Querstraße']);
    const main = axes[0]!;
    expect(main.id).toBe('ax-p11');
    expect(main.cutStart && main.cutEnd).toBe(true);
    // auf den Kreis zugeschnitten: Endpunkte auf ±1600
    expect(Math.abs(main.pts[0]!)).toBeCloseTo(1600, 0);
    const cross = axes[1]!;
    expect(cross.cutStart || cross.cutEnd).toBe(false);
    const nodes = analyseNodes(axes, nameKey);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.degree).toBe(4);
    expect(Math.hypot(nodes[0]!.at[0], nodes[0]!.at[1])).toBeLessThan(1);
  });

  it('Zuschnitt auf den Kreis mit Teilstücken', () => {
    const pieces = clipToCircle(line([-2000, 0], [2000, 0]), 1000);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.cutStart && pieces[0]!.cutEnd).toBe(true);
    const two = clipToCircle(line([-2000, 500], [0, 2000], [2000, 500]), 1600);
    expect(two.length).toBe(2);
    expect(clipToCircle(line([-100, 0], [100, 0]), 1000)[0]).toMatchObject({ cutStart: false, cutEnd: false });
  });
});

describe('Grünzüge', () => {
  it('Band aus Grünflächen über schmale Lücken, Uferwiesen je Ufer, nichts auf dem Wasser, keine Stummel zwischen Nachbarflächen', () => {
    const green = [
      // drei Parks in Reihe, je 30 m Straße dazwischen → ein Band ~660 m
      { ring: rect(-600, -400, -400, -300), kind: 'park' as const, name: 'Alaunpark' },
      { ring: rect(-370, -400, -170, -300), kind: 'grass' as const },
      { ring: rect(-140, -400, 60, -300), kind: 'park' as const, name: 'Rosengarten' },
      // Uferwiesen beidseits der Elbe (Fluss y = 600, 60 m breit)
      { ring: rect(-1200, 630, 1200, 700), kind: 'grass' as const, name: 'Elbwiese Nord' },
      { ring: rect(-1200, 500, 1200, 570), kind: 'grass' as const, name: 'Elbwiese Süd' },
      // zwei große Blöcke 30 m auseinander: breit wie Parks, kein Zug (früher ein Stummel dazwischen)
      { ring: rect(600, -900, 900, -600), kind: 'park' as const, name: 'Sportpark' },
      { ring: rect(930, -900, 1230, -600), kind: 'park' as const, name: 'Ostragehege' },
      // zu klein
      { ring: rect(-300, 200, -280, 220), kind: 'park' as const, name: 'Beet' },
    ];
    const input = { green, water: [], waterLines: [{ pts: line([-1700, 600], [1700, 600]), kind: 'river' as const, width: 60, name: 'Elbe' }], radius: 1600, plot: PLOT };
    const corridors = analyseCorridors(input);
    const labels = corridors.map((c) => c.label).sort();
    expect(labels).toEqual(['Alaunpark – Rosengarten', 'Elbwiese Nord', 'Elbwiese Süd']);
    const band = corridors.find((c) => c.label === 'Alaunpark – Rosengarten')!;
    const xs = band.pts.filter((_, i) => i % 2 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(500);
    // kein Punkt auf dem Wasser
    for (const c of corridors) for (let i = 1; i < c.pts.length; i += 2) expect(c.pts[i]! > 575 && c.pts[i]! < 625).toBe(false);
    // stabile Ids
    expect(analyseCorridors(input).map((c) => c.id)).toEqual(corridors.map((c) => c.id));
  });
});

describe('Struktur gesamt', () => {
  it('Brücke über den Fluss, Barrieren, Haltestellen, Kennzahlen', () => {
    const s = analyseStructure({
      radius: 1600,
      plot: PLOT,
      ways: [
        { id: 1, pts: line([-1800, 50], [1800, 50]), cls: 'primary', name: 'Hauptstraße' },
        { id: 2, pts: line([650, 250], [650, 450]), cls: 'residential', bridge: true },
        { id: 3, pts: line([-100, 200], [-100, 220]), cls: 'residential', bridge: true }, // Brücke über nichts
      ],
      rail: [{ pts: line([-350, -1700], [-350, 250]), kind: 'tram', ref: '4' }, { pts: line([-1700, -900], [1700, -900]), kind: 'rail' }],
      water: [rect(-1700, 320, 1700, 380)],
      waterLines: [{ pts: line([-1700, 350], [1700, 350]), kind: 'river', width: 60 }],
      green: [],
      pois: [{ id: 'st1', category: 'tram', group: 'mobility', at: [-350, -50], air: 330, name: 'Hauptstraße' }],
      walkCost: (x, y) => Math.abs(x) + Math.abs(y),
    });
    expect(s.bridges).toHaveLength(1);
    expect(s.bridges[0]!.at).toEqual([650, 350]);
    expect(s.barriers.map((b) => b.kind).sort()).toEqual(['rail', 'water']);
    expect(s.transit.lines.map((l) => l.kind).sort()).toEqual(['rail', 'tram']);
    expect(s.transit.stops).toEqual([{ id: 'st1', at: [-350, -50], kind: 'tram', name: 'Hauptstraße' }]);
    expect(s.facts.axesAtPlot).toBe(1);
    expect(s.facts.nearestStop).toEqual({ kind: 'tram', name: 'Hauptstraße', net: 400 });
    expect(s.facts.nearestBridge).toEqual({ net: 1000 });
  });
});

/* ------------------------------------------------------------------ */
/* Synthetische Stadt in Länge/Breite                                 */
/* ------------------------------------------------------------------ */

const ORIGIN: [number, number] = [13.74, 51.05];
const frame = localFrame(ORIGIN);
const ll = (x: number, y: number): [number, number] => {
  const p = frame.from({ x, y });
  return [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7];
};
const llRing = (r: XY[]) => r.map((p) => ll(p.x, p.y));

function city(): { raw: RawPlanFeatures; elements: OsmElement[] } {
  const raw: RawPlanFeatures = { buildings: [], ways: [], rail: [], water: [], waterLines: [], green: [], trees: [], osmDate: '2026-11-15' };
  let wid = 1;
  const coords = Array.from({ length: 17 }, (_, i) => -850 + i * 100);
  // Wohnstraßen im 100-m-Raster; y = -50 ist die Hauptstraße, x = 50 südlich des Flusses die Querstraße
  for (const y of coords) {
    if (y === 350 || y === -50) continue;
    for (let i = 1; i < coords.length; i++) raw.ways.push({ id: wid++, pts: [ll(coords[i - 1]!, y), ll(coords[i]!, y)], cls: 'residential', foot: true, bike: true });
  }
  for (const x of coords) {
    for (let i = 1; i < coords.length; i++) {
      const y0 = coords[i - 1]!, y1 = coords[i]!;
      if (y0 === 250 && y1 === 350) {
        if (x === 650) raw.ways.push({ id: wid++, pts: [ll(x, 250), ll(x, 450)], cls: 'residential', foot: true, bike: true, bridge: true });
        continue;
      }
      if (y0 === 350 || (x === 50 && y1 <= 250)) continue;
      raw.ways.push({ id: wid++, pts: [ll(x, y0), ll(x, y1)], cls: 'residential', foot: true, bike: true });
    }
  }
  const main: [number, number][] = [ll(-1800, -50), ...coords.map((x) => ll(x, -50)), ll(1800, -50)];
  raw.ways.push({ id: 5001, pts: main.slice(0, 7), cls: 'primary', name: 'Hauptstraße', foot: true, bike: true });
  raw.ways.push({ id: 5002, pts: main.slice(6, 13), cls: 'primary', name: 'Hauptstraße', foot: true, bike: true });
  raw.ways.push({ id: 5003, pts: main.slice(12), cls: 'primary', name: 'Hauptstraße', foot: true, bike: true });
  raw.ways.push({ id: 5101, pts: [ll(50, -1800), ...coords.filter((y) => y <= 250).map((y) => ll(50, y))], cls: 'secondary', name: 'Querstraße', foot: true, bike: true });
  raw.rail.push({ pts: [ll(-350, -1700), ll(-350, 250)], kind: 'tram', ref: '4' });
  raw.rail.push({ pts: [ll(-1700, 1300), ll(1700, 1300)], kind: 'rail', ref: '6363' });
  raw.water.push(llRing(rect(-1700, 320, 1700, 380)));
  raw.waterLines.push({ pts: [ll(-1700, 350), ll(1700, 350)], kind: 'river', width: 60 });
  raw.green.push({ ring: llRing(rect(-600, -400, -450, -300)), kind: 'park', name: 'Alaunpark' });
  raw.green.push({ ring: llRing(rect(-250, -450, -110, -350)), kind: 'park', name: 'Rosengarten' });
  // Gebäude in jedem Block, abwechselnd Wohnen und Gewerbe
  let k = 0;
  for (let x = -800; x < 800; x += 100)
    for (let y = -800; y < 800; y += 100) {
      if (y === 300 || (Math.abs(x) < 100 && Math.abs(y) < 100)) continue;
      raw.buildings.push({ ring: llRing(rect(x - 30, y - 30, x + 30, y + 30)), use: k++ % 4 === 0 ? 'commercial' : 'residential', levels: 4 });
    }
  raw.trees.push(ll(10, 60), ll(-500, -350));
  const node = (id: number, x: number, y: number, tags: Record<string, string>): OsmElement => {
    const [lon, lat] = ll(x, y);
    return { type: 'node', id, lon, lat, tags };
  };
  const elements: OsmElement[] = [
    node(1, 250, 150, { shop: 'supermarket', name: 'Konsum' }),
    node(2, 50, 450, { shop: 'bakery', name: 'Bäcker Nord' }),
    node(3, -250, -150, { amenity: 'kindergarten', name: 'Kita Sonnenschein' }),
    node(4, -350, -50, { railway: 'tram_stop', name: 'Hauptstraße' }),
    node(5, -352, -40, { railway: 'tram_stop', name: 'Hauptstraße' }), // zweite Richtung
    { type: 'way', id: 6, tags: { leisure: 'park', name: 'Alaunpark' }, geometry: [...llRing(rect(-600, -400, -450, -300)), ll(-600, -400)].map(([lon, lat]) => ({ lon, lat })) },
    { type: 'way', id: 7, tags: { waterway: 'river', name: 'Elbe' }, geometry: [ll(-1700, 350), ll(1700, 350)].map(([lon, lat]) => ({ lon, lat })) },
  ];
  return { raw, elements };
}

const plotLonLat = () => llRing(PLOT);

describe('2D-Analyseplan gesamt', () => {
  let map: SiteMap;
  const timings: Record<string, number> = {};
  beforeAll(async () => {
    const { raw, elements } = city();
    map = await computeSiteMap({ origin: ORIGIN, plot: plotLonLat(), raw, elements }, async () => {}, timings);
  });

  it('Grundlagen in lokalen Metern, Ziele mit stabilen Ids, Quellenangabe', () => {
    expect(map.base.plot).toHaveLength(8);
    expect(Math.abs(map.base.plot[0]! + 20)).toBeLessThan(0.2);
    expect(map.base.buildings.length).toBeGreaterThan(200);
    expect(map.base.buildings[0]!.ring.every((v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-9)).toBe(true);
    expect(map.base.streets.length).toBeGreaterThan(400);
    expect(map.base.trees).toHaveLength(4);
    const stops = map.pois.filter((p) => p.category === 'tram');
    expect(stops).toHaveLength(1); // beide Richtungen als eine Haltestelle
    const park = map.pois.find((p) => p.category === 'park')!;
    expect(park.areaHa).toBe(1.5);
    expect(park.at[0]).toBeCloseTo(-450, 0);
    expect(map.pois.find((p) => p.category === 'water')?.name).toBe('Elbe');
    expect(new Set(map.pois.map((p) => p.id)).size).toBe(map.pois.length);
    expect(map.sources[0]).toMatchObject({ id: 'osm', license: 'ODbL 1.0', stand: '15.11.2026' });
  });

  it('Erreichbarkeit: Isochronen, Wege mit Minuten und Umwegfaktor, Fluss als Hindernis', async () => {
    const walk = map.reach.walk;
    expect(walk.isochrones.map((i) => i.minutes)).toEqual([5, 10, 15]);
    expect(walk.isochrones[0]!.rings.length).toBeGreaterThan(0);
    const bakery = walk.routes.find((r) => r.category === 'bakery')!;
    expect(bakery.detour).toBeGreaterThan(2.5);
    expect(bakery.pts.length).toBeGreaterThan(4);
    const superm = walk.routes.find((r) => r.category === 'supermarket')!;
    expect(superm.minutes).toBeCloseTo(superm.length / 80, 0);
    expect(map.reach.bike.routes.find((r) => r.category === 'supermarket')!.minutes).toBeLessThan(superm.minutes);
    expect(Object.keys(walk.poiNet).length).toBe(map.pois.length);
    // gleiche Eingabe → gleiche Ids (Bearbeitungen bleiben gültig)
    const { raw, elements } = city();
    const again = await computeSiteMap({ origin: ORIGIN, plot: plotLonLat(), raw, elements }, async () => {});
    expect(again.pois.map((p) => p.id)).toEqual(map.pois.map((p) => p.id));
    expect(again.structure.axes.map((a) => a.id)).toEqual(map.structure.axes.map((a) => a.id));
  });

  it('Linienbezeichnung: Strecken- und Gleisnummern werden verworfen', () => {
    expect(['4', 'S1', 'U2', 'RE 50', '11E'].map(lineRef)).toEqual(['4', 'S1', 'U2', 'RE 50', '11E']);
    expect(['6363', '6246', '', undefined, 'Gleis 3a', '1;2'].map(lineRef)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it('Struktur und Schichten', () => {
    const s = map.structure;
    expect(s.axes.map((a) => a.name)).toEqual(['Hauptstraße', 'Querstraße']);
    expect(s.axes[0]!.cutStart && s.axes[0]!.cutEnd).toBe(true);
    expect(s.nodes.some((n) => n.degree >= 3)).toBe(true);
    expect(s.bridges).toHaveLength(1);
    expect(s.transit.lines[0]).toMatchObject({ kind: 'tram', ref: '4' });
    // Streckennummer der DB ist keine Linienbezeichnung
    expect(s.transit.lines.find((l) => l.kind === 'rail')?.ref).toBeUndefined();
    // zwei kleine Parks 140 m auseinander, Fluss ohne Uferwiesen: kein Grünzug (früher Stummel und Flussmitte)
    expect(s.corridors).toEqual([]);
    expect(s.facts.axesAtPlot).toBe(2);
    expect(s.facts.nearestStop?.kind).toBe('tram');
    expect(s.facts.nearestBridge!.net).toBeGreaterThan(900);
    expect(s.facts.nodesIn10min).toBeGreaterThanOrEqual(1);
    expect(map.layers.useShare500.residential).toBeGreaterThan(0.6);
    expect(map.layers.useShare500.commercial).toBeGreaterThan(0.15);
    expect(map.layers.greenShare500).toBeGreaterThan(0);
    expect(map.layers.terrainRange).toBeUndefined();
    console.log('[siteMap] Zeiten (ms)', JSON.stringify(timings), 'JSON', Math.round(JSON.stringify(map).length / 1024), 'KB');
  });
});

/* ------------------------------------------------------------------ */
/* API                                                                */
/* ------------------------------------------------------------------ */

describe('API /api/site-map', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let token: string;
  let projectId: string;

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-sitemap-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    token = res.body.accessToken;
    const projects = await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200);
    projectId = projects.body[0]._id;
  });

  afterAll(() => {
    setSiteMapDepsOverride(undefined);
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  // Flurstück der Projektanlage; die Szenarien bekommen keine Zonen (sonst gälte deren Grenze, siehe siteMapPlot.test.ts)
  const setPlot = (ring: [number, number][] | null) =>
    ctx.db.prepare("UPDATE evaluations SET plotra_objects = '[]' WHERE project_id = ?").run(projectId) &&
    ctx.db.prepare('UPDATE projects SET property = ? WHERE id = ?').run(ring ? JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] }, properties: {} }) : null, projectId);

  it('ohne Flurstück: unavailable/no-plot; ohne Plan-Datei: unavailable/no-plan-data', async () => {
    setPlot(null);
    const a = await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(a.body).toMatchObject({ status: 'unavailable', reason: 'no-plot', map: null, edits: { hidden: [], moved: {}, sketches: [] } });
    setPlot(plotLonLat());
    setSiteMapDepsOverride({ planFeatures: () => null, osmElements: () => null });
    const b = await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(b.body).toMatchObject({ status: 'unavailable', reason: 'no-plan-data', map: null });
    expect(ctx.rt.log.some((l) => l.event === 'siteMapUpdated' && l.payload === projectId)).toBe(true);
  });

  it('Plan rechnen, gzip-Antwort, Neuberechnung bei geändertem Grundstück', async () => {
    const { raw, elements } = city();
    setSiteMapDepsOverride({ planFeatures: () => raw, osmElements: () => ({ elements }) });
    // Neu laden hebt das gemerkte „nicht verfügbar“ auf
    await request(app).post(`/api/site-map/${projectId}/refresh`).set(auth()).expect(200, { status: 'running' });
    await startSiteMap(ctx, projectId);
    const res = await request(app).get(`/api/site-map/${projectId}`).set(auth()).set('Accept-Encoding', 'gzip').expect(200);
    expect(res.headers['content-encoding']).toBe('gzip');
    const body = res.body as SiteMapResponse;
    expect(body.status).toBe('ready');
    expect(body.map!.revision).toBe(SITE_MAP_REVISION);
    expect(body.map!.reach.walk.routes.length).toBeGreaterThan(2);
    expect(body.map!.structure.axes.length).toBe(2);
    // Grundstück verschoben → neuer Lauf, bis dahin bleibt der alte Plan sichtbar
    setPlot(llRing(PLOT.map((p) => ({ x: p.x + 5, y: p.y }))));
    const r2 = await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(['running', 'ready']).toContain(r2.body.status);
    expect(r2.body.map).not.toBeNull();
    await startSiteMap(ctx, projectId);
    const r3 = await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(r3.body.status).toBe('ready');
    expect(r3.body.map.base.origin[0]).not.toBe(body.map!.base.origin[0]);
  });

  it('Änderungen speichern und prüfen', async () => {
    const edits = { hidden: ['ax-p5001'], moved: { 'gc-abc': [0, 0, 10, 10] }, sketches: [{ id: 's1', kind: 'arrow', pts: [0, 0, 100, 50], tone: 'accent' }, { id: 's2', kind: 'text', pts: [10, 10], text: 'Platz', tone: 'ink' }] };
    const put = await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send(edits).expect(200);
    expect(put.body.edits).toEqual(edits);
    expect(ctx.rt.log.some((l) => l.event === 'siteMapEditsUpdated')).toBe(true);
    const got = await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(got.body.edits).toEqual(edits);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, sketches: [{ id: 's3', kind: 'arrow', pts: [0, 0, 1], tone: 'accent' }] }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, sketches: [{ id: 's3', kind: 'circle', pts: [0, 0], tone: 'accent' }] }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, extra: 1 }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, hidden: Array.from({ length: 501 }, (_, i) => `a${i}`) }).expect(400);
    // Planblätter im Bericht: je Projekt auf dem Server, mit festgehaltener Fortbewegung, Themen und Ebenen
    const report = [
      { view: 'reach', mode: 'walk', groups: ['supply', 'green'], sheets: [] },
      { view: 'reach', mode: 'bike', groups: ['education', 'supply', 'mobility', 'leisure', 'green'], sheets: [] },
      { view: 'layers', mode: 'walk', groups: [], sheets: ['planning', 'green'] },
    ];
    const withReport = await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, report }).expect(200);
    expect(withReport.body.edits.report).toEqual(report);
    expect((await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body.edits.report).toEqual(report);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, report: [{ ...report[0], view: 'plan' }] }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, report: [{ ...report[0], groups: ['shops'] }] }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, report: [{ ...report[0], extra: 1 }] }).expect(400);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ ...edits, report: Array.from({ length: 11 }, () => report[0]) }).expect(400);
    // ohne Anmeldung / fremdes Projekt
    await request(app).get(`/api/site-map/${projectId}`).expect(401);
    await request(app).get('/api/site-map/does-not-exist').set(auth()).expect(404);
  });
});
