/**
 * Standort-Tool (Dok. 59), Review-Runde 2: Pläne nach dem Neuaufbau der Grundlagen neu rechnen (data_stamp), ETag/304,
 * gleichzeitige Änderungen zusammenführen (Fassungen, ?base=), Linien-Import als Aussage (routeData), Löcher (Innenhöfe, Inseln)
 * aus der Plan-Datei bis in den Plan, gleicher Bezug der Luftlinien in Steckbrief und Plan. Keine Dienste, nur Fixtures.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { localFrame } from '../src/lib/site/geo.js';
import { EMPTY_EDITS, type RawPlanFeatures, type SiteMapEdits, type SiteMapResponse } from '../src/lib/site/mapTypes.js';
import { closePlanDb, importPlanGeojsonSeq, importPlanRoutesOpl, planFeaturesAround } from '../src/lib/site/planDb.js';
import { analyseAccessibility, type OsmElement } from '../src/lib/site/poi.js';
import { computeSiteMap, EDITS_LOG_KEEP, fileStamp, mergeEdits, resolvePlot, setSiteMapDepsOverride, startSiteMap, storedSiteMap } from '../src/lib/site/siteMap.js';
import { etagMatches } from '../src/routes/siteMap.js';
import { cachedSiteAnalysis, SITE_REVISION, sitePoint } from '../src/lib/site/index.js';
import { closeOsmDb, importGeojsonSeq } from '../src/lib/site/osmDb.js';
import { DEMO_EMAIL } from '../src/seed.js';
import { toolByName, type ToolCtx } from '../src/lib/agent/tools.js';

const ORIGIN: [number, number] = [13.74, 51.05];
const frame = localFrame(ORIGIN);
const ll = (x: number, y: number): [number, number] => {
  const p = frame.from({ x, y });
  return [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7];
};
const PLOT: [number, number][] = [ll(-20, -20), ll(20, -20), ll(20, 20), ll(-20, 20)];

/** kleine Stadt: Raster aus Wohnwegen, ein Block mit Innenhof, ein See mit Insel, ein Park mit Lichtung */
function town(osmDate = '2026-11-15'): { raw: RawPlanFeatures; elements: OsmElement[] } {
  const raw: RawPlanFeatures = { buildings: [], ways: [], rail: [], water: [], waterLines: [], green: [], trees: [], osmDate };
  let id = 1;
  const c = Array.from({ length: 9 }, (_, i) => -400 + i * 100);
  for (const y of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(c[i - 1]!, y), ll(c[i]!, y)], cls: 'residential', foot: true, bike: true });
  for (const x of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(x, c[i - 1]!), ll(x, c[i]!)], cls: 'residential', foot: true, bike: true });
  const sq = (cx: number, cy: number, h: number) => [ll(cx - h, cy - h), ll(cx + h, cy - h), ll(cx + h, cy + h), ll(cx - h, cy + h)];
  raw.buildings.push({ ring: sq(150, 150, 40), use: 'residential', holes: [sq(150, 150, 20)] });
  raw.water.push(sq(-250, 250, 45));
  raw.waterHoles = { 0: [sq(-250, 250, 15)] };
  raw.green.push({ ring: sq(-150, -150, 45), kind: 'park', name: 'Stadtpark', holes: [sq(-150, -150, 10)] });
  const node = (oid: number, x: number, y: number, tags: Record<string, string>): OsmElement => {
    const [lon, lat] = ll(x, y);
    return { type: 'node', id: oid, lon, lat, tags };
  };
  const elements: OsmElement[] = [
    node(1, 260, 30, { highway: 'bus_stop', name: 'Rathaus' }),
    node(2, -330, 120, { amenity: 'pharmacy', name: 'Apotheke am Markt' }),
    node(3, 5, 380, { shop: 'supermarket', name: 'Markt' }),
  ];
  return { raw, elements };
}

describe('Löcher, Linien-Import und Stand der Plan-Datei', () => {
  let dir: string;
  let file: string;
  const at: [number, number] = [13.7357123, 51.0637456];
  const dLat = (m: number) => m / 111_195;
  const dLon = (m: number) => m / (111_195 * Math.cos((at[1] * Math.PI) / 180));
  const P = (x: number, y: number): [number, number] => [Math.round((at[0] + dLon(x)) * 1e7) / 1e7, Math.round((at[1] + dLat(y)) * 1e7) / 1e7];
  const ring = (cx: number, cy: number, h: number) => [P(cx - h, cy - h), P(cx + h, cy - h), P(cx + h, cy + h), P(cx - h, cy + h), P(cx - h, cy - h)];
  const RS = '\u001e';
  const feat = (geometry: unknown, properties: Record<string, unknown>) => RS + JSON.stringify({ type: 'Feature', geometry, properties });
  const GEOJSON = [
    // Blockrand mit Innenhof (20 × 20 m) und Lichtschacht (1 × 1 m, entfällt)
    feat({ type: 'Polygon', coordinates: [ring(0, 0, 30), ring(0, 0, 10), ring(25, 25, 0.5)] }, { '@type': 'way', '@id': 11, building: 'apartments' }),
    feat({ type: 'Polygon', coordinates: [ring(200, 0, 10)] }, { '@type': 'way', '@id': 12, building: 'house' }),
    // See mit Insel, Wald mit Lichtung
    feat({ type: 'MultiPolygon', coordinates: [[ring(-200, 0, 60), ring(-200, 0, 15)]] }, { '@type': 'relation', '@id': 21, natural: 'water' }),
    feat({ type: 'Polygon', coordinates: [ring(0, 250, 80), ring(0, 250, 20)] }, { '@type': 'way', '@id': 31, landuse: 'forest', name: 'Heide' }),
    feat({ type: 'LineString', coordinates: [P(-100, -100), P(100, -100)] }, { '@type': 'way', '@id': 41, highway: 'residential' }),
  ].join('\n');

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-holes-'));
    file = path.join(dir, 'plan.sqlite');
  });
  afterAll(() => {
    closePlanDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('Innenhöfe, Inseln und Lichtungen bleiben erhalten; winzige Löcher entfallen', async () => {
    await importPlanGeojsonSeq(Readable.from([GEOJSON]), file, { osmDate: '2026-11-15' });
    const raw = planFeaturesAround(file, at, 600)!;
    const block = raw.buildings.find((b) => b.holes)!;
    expect(block.holes).toHaveLength(1);
    expect(raw.buildings.filter((b) => !b.holes)).toHaveLength(1);
    expect(raw.waterHoles?.[0]).toHaveLength(1);
    expect(raw.green[0]!.holes).toHaveLength(1);
    // Innenhof exakt (1e-7 Grad) zurückgelesen
    const hole = block.holes![0]!;
    expect(hole.some((q) => Math.abs(q[0] - P(-10, -10)[0]) < 2e-7 && Math.abs(q[1] - P(-10, -10)[1]) < 2e-7)).toBe(true);
  });

  it('Linien-Import: routes = [] heißt „keine Linie im Ausschnitt“, fehlt = Datei ohne Linien; Stand ändert sich mit dem Aufbau', async () => {
    const before = fileStamp(file, path.join(dir, 'pois.sqlite'));
    expect(before).toMatch(/^\d{4}-.+\|\|$/);
    expect(planFeaturesAround(file, at, 600)!.routes).toBeUndefined();
    closePlanDb();
    await importPlanRoutesOpl(Readable.from(['r900 v1 Ttype=route,route=bus,ref=99 Mw999999@\n']), file);
    expect(planFeaturesAround(file, at, 600)!.routes).toEqual([]);
    const after = fileStamp(file, path.join(dir, 'pois.sqlite'));
    expect(after).not.toBe(before);
    expect(after!.endsWith('|1|')).toBe(true);
    expect(fileStamp(path.join(dir, 'fehlt.sqlite'), path.join(dir, 'pois.sqlite'))).toBeNull();
  });
});

describe('Plan mit Löchern und Linien-Hinweis', () => {
  it('Löcher bis in die Antwort (Indizes passend), Grundfläche ohne Innenhof, Insel nicht als Wasser; routeData', async () => {
    const { raw, elements } = town();
    const map = await computeSiteMap({ origin: ORIGIN, plot: PLOT, raw, elements }, async () => {});
    const block = map.base.buildings.find((b) => b.holes)!;
    expect(block.holes![0]!.length).toBeGreaterThanOrEqual(8);
    expect(map.base.waterHoles?.[0]).toHaveLength(1);
    expect(map.base.green[0]!.holes).toHaveLength(1);
    expect(map.structure.transit.routeData).toBe(false);
    const withRoutes = await computeSiteMap({ origin: ORIGIN, plot: PLOT, raw: { ...raw, routes: [] }, elements }, async () => {});
    expect(withRoutes.structure.transit.routeData).toBe(true);
  });
});

describe('Luftlinien: Steckbrief und Plan mit demselben Bezug', () => {
  it('mit Grundstück: Abstand vom Rand wie im Plan, nicht vom Mittelpunkt', async () => {
    const { raw, elements } = town();
    const map = await computeSiteMap({ origin: ORIGIN, plot: PLOT, raw, elements }, async () => {});
    // Steckbrief fragt am Flurstücksmittelpunkt ab (hier 30 m daneben), bezieht die Luftlinien aber aufs Grundstück
    const at = ll(30, 0);
    const acc = analyseAccessibility(at, elements, { ring: PLOT, origin: ORIGIN });
    expect(acc.reference).toBe('plot-edge');
    for (const cat of ['bus', 'pharmacy', 'supermarket'] as const) {
      const steck = acc.topics.find((t) => t.category === cat)!.nearest!.distance;
      const plan = map.pois.find((p) => p.category === cat)!.air;
      expect(Math.abs(steck - plan)).toBeLessThanOrEqual(1);
      // Netz ist nie kürzer als die Luftlinie
      const net = map.reach.walk.poiNet[map.pois.find((p) => p.category === cat)!.id];
      if (net !== undefined) expect(net + 1).toBeGreaterThanOrEqual(plan);
    }
    // ohne Grundstück wie bisher vom Punkt
    const old = analyseAccessibility(at, elements);
    expect(old.reference).toBeUndefined();
    expect(old.topics.find((t) => t.category === 'pharmacy')!.nearest!.distance).toBeGreaterThan(acc.topics.find((t) => t.category === 'pharmacy')!.nearest!.distance);
  });
});

describe('Drei-Wege-Zusammenführung', () => {
  const s = (id: string, x = 0): SiteMapEdits['sketches'][number] => ({ id, kind: 'line', pts: [x, 0, x + 10, 0], tone: 'ink' });
  it('beide Skizzen bleiben, Löschen und Ändern des einen gewinnen, Unverändertes kommt vom anderen', () => {
    const base: SiteMapEdits = { hidden: ['a1'], moved: { m1: [0, 0, 1, 1] }, sketches: [s('k1'), s('k2')] };
    const theirs: SiteMapEdits = { hidden: ['a1', 'a2'], moved: { m1: [5, 5, 6, 6] }, sketches: [s('k1'), s('k2', 50), s('t1')] };
    const mine: SiteMapEdits = { hidden: [], moved: { m1: [0, 0, 1, 1], m2: [1, 2, 3, 4] }, sketches: [s('k2'), s('m1')], report: [] };
    const out = mergeEdits(base, theirs, mine);
    expect(out.hidden).toEqual(['a2']);
    expect(out.moved).toEqual({ m1: [5, 5, 6, 6], m2: [1, 2, 3, 4] });
    // k1 von mir gelöscht, k2 nur vom anderen geändert, t1 und m1 neu
    expect(out.sketches.map((x) => x.id)).toEqual(['k2', 't1', 'm1']);
    expect(out.sketches[0]!.pts[0]).toBe(50);
    expect(out.report).toEqual([]);
    expect(mergeEdits(EMPTY_EDITS, theirs, EMPTY_EDITS)).toEqual({ ...theirs });
  });
});

describe('API: Stand der Grundlagen, ETag, gleichzeitige Änderungen', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let token: string;
  let filesDir: string;
  let projectId: string;
  let stamp = 'A';
  let computed = 0;

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-sitemap-sync-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    token = res.body.accessToken;
    projectId = (await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200)).body[0]._id;
    ctx.db.prepare("UPDATE evaluations SET plotra_objects = '[]' WHERE project_id = ?").run(projectId);
    ctx.db.prepare('UPDATE projects SET property = ? WHERE id = ?').run(JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...PLOT, PLOT[0]]] }, properties: {} }), projectId);
    setSiteMapDepsOverride({
      planFeatures: () => {
        computed++;
        return town(stamp === 'A' ? '2026-11-15' : '2026-11-22').raw;
      },
      osmElements: () => ({ elements: town().elements }),
      stamp: () => stamp,
    });
  });

  afterAll(() => {
    setSiteMapDepsOverride(undefined);
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('nach dem Neuaufbau der Plan-Datei wird ein gespeicherter Plan neu gerechnet (alter bleibt bis dahin sichtbar)', async () => {
    await startSiteMap(ctx, projectId);
    const a = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    expect(a.status).toBe('ready');
    expect(a.map!.sources[0]!.stand).toBe('15.11.2026');
    const n = computed;
    await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200);
    expect(computed).toBe(n);
    // wöchentlicher Aufbau: neuer Stand der Dateien
    stamp = 'B';
    await startSiteMap(ctx, projectId);
    expect(computed).toBe(n + 1);
    const b = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    expect(b.status).toBe('ready');
    expect(b.map!.sources[0]!.stand).toBe('22.11.2026');
    expect(ctx.db.prepare('SELECT data_stamp FROM site_map WHERE project_id = ?').get(projectId)).toEqual({ data_stamp: 'B' });
  });

  it('ETag: unveränderter Plan → 304 ohne Inhalt; neue Änderungen → neues ETag', async () => {
    const first = await request(app).get(`/api/site-map/${projectId}`).set(auth()).set('Accept-Encoding', 'gzip').expect(200);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^"sm-.+-gz"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const again = await request(app).get(`/api/site-map/${projectId}`).set(auth()).set('Accept-Encoding', 'gzip').set('If-None-Match', etag).expect(304);
    expect(again.text ?? '').toBe('');
    // ohne gzip anderes Kennzeichen
    const plain = await request(app).get(`/api/site-map/${projectId}`).set(auth()).set('Accept-Encoding', 'identity').expect(200);
    expect(plain.headers.etag).not.toBe(etag);
    await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send({ hidden: ['x1'], moved: {}, sketches: [] }).expect(200);
    const changed = await request(app).get(`/api/site-map/${projectId}`).set(auth()).set('Accept-Encoding', 'gzip').set('If-None-Match', etag).expect(200);
    expect(changed.headers.etag).not.toBe(etag);
    expect(etagMatches('W/"a", "b"', '"b"')).toBe(true);
    expect(etagMatches('"a"', '"b"')).toBe(false);
  });

  it('Steckbrief: Luftlinien beziehen sich nach einer Grundstücksänderung neu aufs Grundstück (eigene OSM-Datei, ohne Dienste)', async () => {
    const osmFile = path.join(filesDir, 'pois.sqlite');
    const [lon, lat] = ll(260, 30);
    await importGeojsonSeq(Readable.from([`\u001e${JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { '@type': 'node', '@id': 7, highway: 'bus_stop', name: 'Rathaus' } })}`]), osmFile, { osmDate: '2026-11-15' });
    const prevEnv = process.env.OSM_DB;
    process.env.OSM_DB = osmFile;
    try {
      const p = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string };
      const at = sitePoint(p)!;
      // gespeicherter Steckbrief von früher: Luftlinie vom Mittelpunkt, ohne Bezug
      const old = { revision: SITE_REVISION, at, computedAt: new Date().toISOString(), failed: [], sources: [], accessibility: { radius: 1500, method: 'airline', topics: [{ category: 'bus', group: 'mobility', nearest: { at: [lon, lat], distance: 300 }, within500: 1, within1000: 1, items: [] }], source: { id: 'osm', name: 'OSM', attribution: '', license: '' } } };
      ctx.db.prepare('INSERT OR REPLACE INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?)').run(projectId, SITE_REVISION, JSON.stringify(at), JSON.stringify(old), new Date().toISOString());
      const a = cachedSiteAnalysis(ctx, projectId)!;
      expect(a.accessibility!.reference).toBe('plot-edge');
      expect(a.plotHash).toBeTruthy();
      const bus = a.accessibility!.topics.find((t) => t.category === 'bus')!.nearest!;
      expect(bus.distance).toBeGreaterThanOrEqual(239);
      expect(bus.distance).toBeLessThanOrEqual(241);
      // gespeichert: der nächste Abruf rechnet nicht erneut
      expect((JSON.parse((ctx.db.prepare('SELECT data FROM site_analysis WHERE project_id = ?').get(projectId) as { data: string }).data) as { plotHash: string }).plotHash).toBe(a.plotHash);
      // gleicher Wert wie im Plan
      const map = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
      expect(Math.abs(map.map!.pois.find((q) => q.category === 'bus' && q.name === 'Rathaus')!.air - bus.distance)).toBeLessThanOrEqual(1);
    } finally {
      if (prevEnv === undefined) delete process.env.OSM_DB;
      else process.env.OSM_DB = prevEnv;
      closeOsmDb();
    }
  });

  it('Steckbrief je Variante: ?scenario= misst vom Grundstück dieser Variante (wie der Plan), ohne Angabe vom zuletzt bearbeiteten', async () => {
    const osmFile = path.join(filesDir, 'pois-scenario.sqlite');
    const [lon, lat] = ll(260, 30);
    await importGeojsonSeq(Readable.from([`\u001e${JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { '@type': 'node', '@id': 7, highway: 'bus_stop', name: 'Rathaus' } })}`]), osmFile, { osmDate: '2026-11-15' });
    const prevEnv = process.env.OSM_DB;
    process.env.OSM_DB = osmFile;
    // zweite Variante, Grundstücksgrenze 40 × 40 m um (100, 0), älter als die erste (also nicht „zuletzt bearbeitet“)
    const row = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at LIMIT 1').get(projectId) as Record<string, unknown>;
    const scenarioB = `${(row.id as string).slice(0, -4)}cafe`;
    const boundary = { id: 'sb-b', type: 'zone', footprint: { type: 'polygon', polygon: [[-20, -20], [20, -20], [20, 20], [-20, 20]].map(([x, y]) => ({ x, y })) }, transformation: { position: { x: 100, y: 0 }, rotation: 0 }, properties: { type: 'site-boundary', isVisible: true, isLocked: false } };
    ctx.db
      .prepare('INSERT INTO evaluations (id, project_id, name, creator_id, plotra_objects, reference_point, config, checksum, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(scenarioB, projectId, 'B', row.creator_id, JSON.stringify([boundary]), JSON.stringify(ORIGIN), row.config, 'x', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
    try {
      const p = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string };
      const at = sitePoint(p)!;
      const old = { revision: SITE_REVISION, at, computedAt: new Date().toISOString(), failed: [], sources: [], accessibility: { radius: 1500, method: 'airline', topics: [{ category: 'bus', group: 'mobility', nearest: { at: [lon, lat], distance: 300 }, within500: 1, within1000: 1, items: [] }], source: { id: 'osm', name: 'OSM', attribution: '', license: '' } } };
      ctx.db.prepare('INSERT OR REPLACE INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?)').run(projectId, SITE_REVISION, JSON.stringify(at), JSON.stringify(old), new Date().toISOString());
      const bus = async (q: string) => {
        const r = (await request(app).get(`/api/site-analysis/${projectId}${q}`).set(auth()).expect(200)).body as { analysis: { accessibility: { topics: { category: string; nearest: { distance: number } }[] } } };
        return r.analysis.accessibility.topics.find((t) => t.category === 'bus')!.nearest.distance;
      };
      // Variante B: Rand bei x = 120 → (260, 30) liegt rund 140 m entfernt
      const inB = await bus(`?scenario=${scenarioB}`);
      expect(inB).toBeGreaterThanOrEqual(139);
      expect(inB).toBeLessThanOrEqual(142);
      // gleicher Wert wie im Plan dieser Variante
      const map = (await request(app).get(`/api/site-map/${projectId}?scenario=${scenarioB}`).set(auth()).expect(200)).body as SiteMapResponse;
      if (map.status === 'ready') expect(Math.abs(map.map!.pois.find((q) => q.category === 'bus' && q.name === 'Rathaus')!.air - inB)).toBeLessThanOrEqual(1);
      // ohne Angabe (und mit ungültiger): Flurstück (Rand bei x = 20) → rund 240 m
      const plain = await bus('');
      expect(plain).toBeGreaterThanOrEqual(239);
      expect(plain).toBeLessThanOrEqual(241);
      expect(await bus('?scenario=..%2Fx')).toBeCloseTo(plain, 0);
      // zurück zu B: wieder vom Grundstück der Variante
      expect(await bus(`?scenario=${scenarioB}`)).toBeCloseTo(inB, 0);
      // KI-Assistent in Variante B: dieselben Luftlinien wie Steckbrief und Plan (nicht die des zuletzt bearbeiteten Grundstücks)
      const tool = toolByName('get_site_analysis')!;
      const tctx = (evaluationId: string | null) => ({ ctx, user: {} as ToolCtx['user'], access: { project: { id: projectId } } as unknown as ToolCtx['access'], evaluationId, lang: 'de' }) as unknown as ToolCtx;
      const agentBus = async (ev: string | null) => ((await tool.run({}, tctx(ev))) as { nearest: Record<string, { distanceM: number } | null> }).nearest.bus!.distanceM;
      expect(await agentBus(scenarioB)).toBeCloseTo(inB, 0);
      // und überschreibt dabei nicht die gespeicherte Zeile mit den Werten eines anderen Grundstücks
      expect(await bus(`?scenario=${scenarioB}`)).toBeCloseTo(inB, 0);
      expect(await agentBus(null)).toBeCloseTo(plain, 0);
    } finally {
      ctx.db.prepare('DELETE FROM evaluations WHERE id = ?').run(scenarioB);
      if (prevEnv === undefined) delete process.env.OSM_DB;
      else process.env.OSM_DB = prevEnv;
      closeOsmDb();
    }
  });

  it('zwei Bearbeiter auf derselben Fassung: beide Skizzen bleiben; zu alte Basis → 409', async () => {
    const sk = (id: string) => ({ id, kind: 'line', pts: [0, 0, 10, 10], tone: 'ink' });
    const start = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    const v = start.editsVersion!;
    expect(v).toBeGreaterThan(0);
    // A und B laden denselben Stand; A speichert zuerst
    const a = await request(app).put(`/api/site-map/${projectId}/edits?base=${v}`).set(auth()).send({ ...start.edits, sketches: [sk('von-a')] }).expect(200);
    expect(a.body).toMatchObject({ version: v + 1, merged: false });
    const b = await request(app).put(`/api/site-map/${projectId}/edits?base=${v}`).set(auth()).send({ ...start.edits, sketches: [sk('von-b')] }).expect(200);
    expect(b.body.merged).toBe(true);
    expect(b.body.version).toBe(v + 2);
    expect(b.body.edits.sketches.map((x: { id: string }) => x.id)).toEqual(['von-a', 'von-b']);
    const ev = ctx.rt.log.filter((l) => l.event === 'siteMapEditsUpdated').at(-1)!.payload as { version: number; edits: SiteMapEdits };
    expect(ev.version).toBe(v + 2);
    expect(ev.edits.sketches).toHaveLength(2);
    const got = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    expect(got.edits.sketches).toHaveLength(2);
    expect(got.editsVersion).toBe(v + 2);
    // Basis aus der Zukunft bzw. aus dem Protokoll gefallen
    const c = await request(app).put(`/api/site-map/${projectId}/edits?base=${v + 99}`).set(auth()).send(start.edits).expect(409);
    expect(c.body).toMatchObject({ version: v + 2 });
    expect(c.body.edits.sketches).toHaveLength(2);
    for (let i = 0; i < EDITS_LOG_KEEP + 1; i++) await request(app).put(`/api/site-map/${projectId}/edits`).set(auth()).send(got.edits).expect(200);
    await request(app).put(`/api/site-map/${projectId}/edits?base=${v}`).set(auth()).send(got.edits).expect(409);
    const logRows = (ctx.db.prepare('SELECT COUNT(*) AS n FROM site_map_edits_log WHERE project_id = ?').get(projectId) as { n: number }).n;
    expect(logRows).toBeLessThanOrEqual(EDITS_LOG_KEEP);
  });

  it('Freigabe-Link: gespeicherter Plan nur lesend, ohne Anmeldung; ungültiger Schlüssel → 404', async () => {
    const ev = ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? ORDER BY created_at LIMIT 1').get(projectId) as { id: string };
    const link = (await request(app).post('/api/share-link').set(auth()).send({ projectId, evaluationId: ev.id }).expect(201)).body as { url: string };
    const tok = new URL(link.url).searchParams.get('token')!;
    const n = computed;
    const r = (await request(app).get(`/api/shared/project/evaluation/${ev.id}/site-map`).query({ token: tok }).expect(200)).body as SiteMapResponse;
    expect(r.status).toBe('ready');
    expect(r.map!.base.buildings.length).toBeGreaterThan(0);
    expect(typeof r.editsVersion).toBe('number');
    expect(computed).toBe(n);
    await request(app).get(`/api/shared/project/evaluation/${ev.id}/site-map`).query({ token: 'nope' }).expect(404);
  });

  it('Freigabe-Link: fehlt der Plan der Variante, rechnet der Server ihn; nie der Plan eines anderen Grundstücks als aktuell', async () => {
    const row = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at LIMIT 1').get(projectId) as Record<string, unknown>;
    const scenarioC = `${(row.id as string).slice(0, -4)}c0de`;
    const boundary = { id: 'sb-c', type: 'zone', footprint: { type: 'polygon', polygon: [[-20, -20], [20, -20], [20, 20], [-20, 20]].map(([x, y]) => ({ x, y })) }, transformation: { position: { x: -200, y: 0 }, rotation: 0 }, properties: { type: 'site-boundary', isVisible: true, isLocked: false } };
    ctx.db
      .prepare('INSERT INTO evaluations (id, project_id, name, creator_id, plotra_objects, reference_point, config, checksum, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(scenarioC, projectId, 'C', row.creator_id, JSON.stringify([boundary]), JSON.stringify(ORIGIN), row.config, 'x', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
    try {
      const link = (await request(app).post('/api/share-link').set(auth()).send({ projectId, evaluationId: scenarioC }).expect(201)).body as { url: string };
      const tok = new URL(link.url).searchParams.get('token')!;
      const plotC = resolvePlot(ctx, projectId, scenarioC)!;
      expect(ctx.db.prepare('SELECT 1 FROM site_map WHERE project_id = ? AND plot_hash = ?').get(projectId, plotC.hash)).toBeUndefined();
      // ein Plan eines anderen Grundstücks liegt vor – storedSiteMap fiele darauf zurück
      expect(storedSiteMap(ctx, projectId, plotC)?.plotHash).not.toBe(plotC.hash);
      const n = computed;
      const r = (await request(app).get(`/api/shared/project/evaluation/${scenarioC}/site-map`).query({ token: tok }).expect(200)).body as SiteMapResponse;
      expect(computed).toBe(n + 1);
      expect(r.status).toBe('ready');
      expect(r.map!.base.origin).toEqual(plotC.origin);

      // keine Grundlagen für dieses Grundstück: 'unavailable' ohne fremden Plan (statt 'ready' mit dem Plan einer anderen Variante)
      ctx.db.prepare('DELETE FROM site_map WHERE project_id = ? AND plot_hash = ?').run(projectId, plotC.hash);
      setSiteMapDepsOverride({ planFeatures: () => null, osmElements: () => ({ elements: [] }), stamp: () => stamp });
      const u = (await request(app).get(`/api/shared/project/evaluation/${scenarioC}/site-map`).query({ token: tok }).expect(200)).body as SiteMapResponse;
      expect(u.status).toBe('unavailable');
      expect(u.reason).toBe('no-plan-data');
      expect(u.map).toBeNull();
    } finally {
      setSiteMapDepsOverride({
        planFeatures: () => {
          computed++;
          return town(stamp === 'A' ? '2026-11-15' : '2026-11-22').raw;
        },
        osmElements: () => ({ elements: town().elements }),
        stamp: () => stamp,
      });
      ctx.db.prepare('DELETE FROM share_links WHERE evaluation_id = ?').run(scenarioC);
      ctx.db.prepare('DELETE FROM evaluations WHERE id = ?').run(scenarioC);
    }
  });

  it('PUT mit ?origin=: Skizzen werden im Rahmen gespeichert, in dem sie gezeichnet wurden', async () => {
    const start = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    const o = start.map!.base.origin;
    // 100 m weiter östlich gezeichnet: im Rahmen des gezeigten Plans liegt der Punkt 100 m weiter östlich
    const shifted: [number, number] = [o[0] - 100 / (111_195 * Math.cos((o[1] * Math.PI) / 180)), o[1]];
    const sketch = { id: 'rahmen', kind: 'line', pts: [0, 0, 10, 0], tone: 'ink' };
    await request(app).put(`/api/site-map/${projectId}/edits?origin=${shifted[0]},${shifted[1]}`).set(auth()).send({ ...start.edits, sketches: [sketch] }).expect(200);
    const got = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    const pts = got.edits.sketches.find((x) => x.id === 'rahmen')!.pts;
    expect(pts[0]).toBeCloseTo(-100, 0);
    // ungültiger Rahmen: wie ohne Angabe
    await request(app).put(`/api/site-map/${projectId}/edits?origin=abc`).set(auth()).send({ ...start.edits, sketches: [sketch] }).expect(200);
    const got2 = (await request(app).get(`/api/site-map/${projectId}`).set(auth()).expect(200)).body as SiteMapResponse;
    expect(got2.edits.sketches.find((x) => x.id === 'rahmen')!.pts[0]).toBeCloseTo(0, 1);
  });
});
