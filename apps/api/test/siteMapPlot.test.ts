/**
 * Standort-Tool (Dok. 59): Grundstück des 2D-Analyseplans aus dem Szenario (Grundstücksgrenze aus Schritt „Grundstück“, ohne sie
 * generative Zonen, zuletzt das Flurstück der Projektanlage), Pläne je Grundstück und Änderungen, die beim Wechsel des
 * Bezugspunkts am selben Ort der Stadt bleiben. In-Memory-Datenbank, Plan-Grundlagen aus einer kleinen Fixture.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { toLocal, type LonLat } from '../src/lib/geo.js';
import { localFrame } from '../src/lib/site/geo.js';
import type { RawPlanFeatures, RawWay, SiteMapResponse } from '../src/lib/site/mapTypes.js';
import { plotChanged, plotFromObjects, reframeEdits, setSiteMapDepsOverride, startSiteMap } from '../src/lib/site/siteMap.js';
import { toolByName, type ToolCtx } from '../src/lib/agent/tools.js';
import { DEMO_EMAIL } from '../src/seed.js';

const REF: LonLat = [13.74, 51.05];

const zone = (type: string, pts: [number, number][], tr: { x?: number; y?: number; rotation?: number } = {}, visible = true) => ({
  id: `${type}-${pts.length}-${tr.x ?? 0}`,
  type: 'zone',
  footprint: { type: 'polygon', polygon: pts.map(([x, y]) => ({ x, y })) },
  transformation: { position: { x: tr.x ?? 0, y: tr.y ?? 0 }, rotation: tr.rotation ?? 0 },
  properties: { type, isVisible: visible, isLocked: false },
});
const square = (h: number): [number, number][] => [[-h, -h], [h, -h], [h, h], [-h, h]];

/** lokale Meter (Projekt-Rahmen) eines Grundstückspunkts */
const local = (q: LonLat) => toLocal(q, REF);

describe('Grundstück aus dem Szenario', () => {
  it('Grundstücksgrenze vor generativer Zone, größte Fläche, unsichtbare zählen nicht; Drehung in Grad, Lage', () => {
    const objects = [
      zone('generative-zone', square(100)),
      zone('site-boundary', square(10), { x: 500 }),
      zone('site-boundary', square(30), { x: 200, y: 50, rotation: 90 }),
      zone('site-boundary', square(80), {}, false),
    ];
    const p = plotFromObjects(objects, REF)!;
    expect(p.source).toBe('site-boundary');
    expect(p.plot).toHaveLength(4);
    // Quadrat 60 × 60 um (200, 50); um 90° gedreht: erster Punkt (-30, -30) → (30, -30) + Lage
    const first = local(p.plot[0]!);
    expect(first.x).toBeCloseTo(230, 1);
    expect(first.y).toBeCloseTo(20, 1);
    const o = local(p.origin);
    expect(o.x).toBeCloseTo(200, 1);
    expect(o.y).toBeCloseTo(50, 1);
    // ohne Grenze: generative Zone; ohne Zonen: null
    expect(plotFromObjects([zone('generative-zone', square(100))], REF)!.source).toBe('generative-zone');
    expect(plotFromObjects([{ type: 'building' }], REF)).toBeNull();
    expect(plotFromObjects([zone('statistics-zone', square(50))], REF)).toBeNull();
  });

  it('plotChanged erkennt eine verschobene Grenze, nicht aber andere Änderungen', () => {
    const a = [zone('site-boundary', square(30))];
    expect(plotChanged(a, [...a, { type: 'building', id: 'b1' }], REF)).toBe(false);
    expect(plotChanged(a, [zone('site-boundary', square(30), { x: 3 })], REF)).toBe(true);
    expect(plotChanged(a, [], REF)).toBe(true);
  });

  it('Änderungen im neuen Rahmen bleiben am selben Ort', () => {
    const from = REF;
    const f = localFrame(from);
    const to = f.from({ x: 100, y: -40 });
    const e = { hidden: ['ax-1'], moved: { 'gc-1': [0, 0, 100, -40] }, sketches: [{ id: 's1', kind: 'arrow' as const, pts: [10, 10, 20, 30], tone: 'accent' as const }] };
    const r = reframeEdits(e, from, to);
    expect(r.hidden).toEqual(['ax-1']);
    expect(r.moved['gc-1']).toEqual([-100, 40, 0, 0]);
    expect(r.sketches[0]!.pts).toEqual([-90, 50, -80, 70]);
    expect(reframeEdits(r, to, from).sketches[0]!.pts).toEqual([10, 10, 20, 30]);
    expect(reframeEdits(e, from, from)).toBe(e);
  });
});

describe('API: Plan für das Grundstück des Szenarios', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let token: string;
  let projectId: string;
  let scenarioA: string;
  let scenarioB: string;
  const calls: LonLat[] = [];

  /** Straßengitter (100 m) um einen Punkt */
  const grid = (center: LonLat): RawPlanFeatures => {
    const f = localFrame(center);
    const ll = (x: number, y: number): LonLat => {
      const p = f.from({ x, y });
      return [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7];
    };
    const ways: RawWay[] = [];
    let id = 1;
    const c = Array.from({ length: 13 }, (_, i) => -650 + i * 100);
    for (const y of c) for (let i = 1; i < c.length; i++) ways.push({ id: id++, pts: [ll(c[i - 1]!, y), ll(c[i]!, y)], cls: 'residential', foot: true, bike: true });
    for (const x of c) for (let i = 1; i < c.length; i++) ways.push({ id: id++, pts: [ll(x, c[i - 1]!), ll(x, c[i]!)], cls: 'residential', foot: true, bike: true });
    return { buildings: [], ways, rail: [], water: [], waterLines: [], green: [], trees: [], osmDate: '2026-11-15' };
  };

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-siteplot-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    token = res.body.accessToken;
    const projects = await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200);
    projectId = projects.body[0]._id;
    // kein Flurstück; zwei Szenarien mit verschiedener Grundstücksgrenze (B 100 m weiter östlich)
    ctx.db.prepare('UPDATE projects SET property = NULL WHERE id = ?').run(projectId);
    const evs = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at').all(projectId) as Record<string, unknown>[];
    scenarioA = evs[0]!.id as string;
    scenarioB = `${scenarioA.slice(0, -4)}beef`;
    const row = evs[0]!;
    ctx.db
      .prepare('INSERT INTO evaluations (id, project_id, name, creator_id, plotra_objects, reference_point, config, checksum, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(scenarioB, projectId, 'B', row.creator_id, '[]', JSON.stringify(REF), row.config, 'x', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
    ctx.db.prepare('UPDATE evaluations SET plotra_objects = ?, reference_point = ? WHERE id = ?').run(JSON.stringify([zone('site-boundary', square(20))]), JSON.stringify(REF), scenarioA);
    ctx.db.prepare('UPDATE evaluations SET plotra_objects = ? WHERE id = ?').run(JSON.stringify([zone('site-boundary', square(20), { x: 100 })]), scenarioB);
    setSiteMapDepsOverride({
      planFeatures: (c) => {
        calls.push(c);
        return grid(c);
      },
      osmElements: () => ({ elements: [] }),
    });
  });

  afterAll(() => {
    setSiteMapDepsOverride(undefined);
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const get = async (scenario?: string) => (await request(app).get(`/api/site-map/${projectId}${scenario ? `?scenario=${scenario}` : ''}`).set(auth()).expect(200)).body as SiteMapResponse;

  it('ohne Flurstück: Grundstücksgrenze des Szenarios; jede Variante eigener Plan ohne gegenseitiges Neurechnen', async () => {
    const a0 = await get(scenarioA);
    if (a0.status === 'running') await startSiteMap(ctx, projectId);
    const a = await get(scenarioA);
    expect(a.status).toBe('ready');
    // Plot = 40 × 40 m um den Bezugspunkt des Szenarios
    expect(local(a.map!.base.origin).x).toBeCloseTo(0, 0);
    expect(Math.max(...a.map!.base.plot.filter((_, i) => i % 2 === 0))).toBeCloseTo(20, 0);
    const b0 = await get(scenarioB);
    expect(['running', 'ready']).toContain(b0.status);
    await new Promise((ok) => setTimeout(ok, 50));
    const b = await get(scenarioB);
    expect(b.status).toBe('ready');
    expect(local(b.map!.base.origin).x).toBeCloseTo(100, 0);
    // beide gespeichert: erneuter Abruf von A rechnet nicht neu
    const n = calls.length;
    expect((await get(scenarioA)).status).toBe('ready');
    expect((await get(scenarioB)).status).toBe('ready');
    expect(calls.length).toBe(n);
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM site_map WHERE project_id = ?').get(projectId) as { n: number }).n).toBe(2);
  });

  it('Skizze in Variante A gezeichnet erscheint in Variante B am selben Ort (um 100 m versetzt)', async () => {
    const edits = { hidden: [], moved: {}, sketches: [{ id: 's1', kind: 'line', pts: [0, 0, 50, 0], tone: 'ink' }] };
    await request(app).put(`/api/site-map/${projectId}/edits?scenario=${scenarioA}`).set(auth()).send(edits).expect(200);
    const ev = ctx.rt.log.filter((l) => l.event === 'siteMapEditsUpdated').pop()!;
    expect((ev.payload as { origin: LonLat }).origin).toEqual((await get(scenarioA)).map!.base.origin);
    expect((await get(scenarioA)).edits.sketches[0]!.pts).toEqual([0, 0, 50, 0]);
    const inB = (await get(scenarioB)).edits.sketches[0]!.pts;
    expect(inB[0]).toBeCloseTo(-100, 0);
    expect(inB[2]).toBeCloseTo(-50, 0);
    expect(inB[1]).toBeCloseTo(0, 0);
  });

  it('KI-Assistent: get_site_map fasst Netzminuten, Reichweiten und Befunde für das Grundstück des offenen Szenarios zusammen', async () => {
    const tool = toolByName('get_site_map')!;
    expect(tool.kind).toBe('read');
    const tctx = (evaluationId: string) => ({ ctx, user: {} as ToolCtx['user'], access: { project: { id: projectId } } as unknown as ToolCtx['access'], evaluationId, lang: 'de' });
    const out = (await tool.run({}, tctx(scenarioA))) as Record<string, any>;
    expect(out.status).toBe('ready');
    expect(out.plotSource).toBe('site-boundary');
    expect(out.speedsKmh).toEqual({ walk: 4.8, bike: 14 });
    expect(out.withinIsochrones.walk.map((x: { minutes: number }) => x.minutes)).toEqual([5, 10, 15]);
    expect(out.teamEdits.sketches).toBe(1);
    expect(JSON.stringify(out).length).toBeLessThan(20_000);
  });

  it('ohne Grenze und ohne Zonen: unavailable/no-plot; Neu laden meldet das sofort', async () => {
    ctx.db.prepare("UPDATE evaluations SET plotra_objects = '[]' WHERE id = ?").run(scenarioB);
    // Variante A behält ihren Plan
    expect((await get(scenarioA)).status).toBe('ready');
    ctx.db.prepare('DELETE FROM site_map WHERE project_id = ?').run(projectId);
    expect(await get(scenarioB)).toMatchObject({ status: 'unavailable', reason: 'no-plot', map: null });
    const r = await request(app).post(`/api/site-map/${projectId}/refresh?scenario=${scenarioB}`).set(auth()).expect(200);
    expect(r.body).toEqual({ status: 'unavailable', reason: 'no-plot' });
  });
});
