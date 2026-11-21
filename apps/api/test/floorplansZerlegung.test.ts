import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { loadFloorplan, withComplex } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';
const PASSWORD = 'demo-password-123';
let ctx: Ctx; let app: ReturnType<typeof createApp>; let filesDir: string;
beforeAll(() => { filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-knick-')); ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true }); app = createApp(ctx); });
afterAll(() => { closeContext(ctx); fs.rmSync(filesDir, { recursive: true, force: true }); });
/** Dok. 69 Schritt 1 und §8: T-Polygon → Verbund aus zwei Teilen, beide mit Wohnungen; am durchlaufenden Riegel keine Fenster an der Fuge (nur mit REAL_FLOORPLAN=1) */
it.skipIf(!process.env.REAL_FLOORPLAN)('Zerlegung: T-Verbund im echten Grundrissgenerator', async () => {
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
  const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  const T = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -25, y: 12 }];
  const basic = { id: 'tz', type: 'building', footprint: { type: 'polygon', polygon: T }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  expect(g.plotraObjects).toHaveLength(2);
  for (const building of g.plotraObjects) {
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') { await new Promise((res) => setTimeout(res, 500)); job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body; }
    for (const b of job.blocks) expect(b.plan?.variants?.[0]?.units?.length ?? 0).toBeGreaterThan(0);
    // Dok. 69 §8: Trennwände am Knoten (partySpans) und Kern dort – regelkonforme Grundrisse
    for (const b of job.blocks) expect(b.plan?.variants?.[0]?.conform).toBe(true);
    for (const c of building.footprint.covered ?? []) {
      // keine Fenster näher als 0,8 m an der verdeckten Strecke (Fuge des anstoßenden Teils)
      const seg = (p: any) => { const ab = { x: c.b.x - c.a.x, y: c.b.y - c.a.y }; const t = Math.max(0, Math.min(1, ((p.x - c.a.x) * ab.x + (p.y - c.a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y))); return Math.hypot(p.x - c.a.x - t * ab.x, p.y - c.a.y - t * ab.y); };
      for (const b of job.blocks) for (const w of b.plan?.variants?.[0]?.windows ?? []) expect(seg({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 })).toBeGreaterThan(0.8);
    }
  }
}, 1_200_000);

/** Dok. 69 §8: Fuge und verdeckte Strecke gehen als Trennwände (partyEnds/partySpans) an den Generator */
it('Zerlegung: Fuge und verdeckte Strecke als Trennwände', async () => {
  const mod = await loadFloorplan();
  if (!mod) return;
  const T = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -25, y: 12 }];
  const basic = { id: 'tz', type: 'building', footprint: { type: 'polygon', polygon: T }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  const parts = g.plotraObjects as any[];
  const bar = parts.find((b) => b.footprint.covered?.length);
  const stem = parts.find((b) => b !== bar);
  expect(bar && stem).toBeTruthy();
  const barGeoms = mod.blocksOfBuilding(bar).map((x, i) => withComplex(bar, i, x));
  const spans = barGeoms.flatMap((x: any) => x.partySpans ?? []);
  // der Riegel ist an der Fuge in zwei Abschnitte geteilt: zusammen 12 m Trennwand an der Hofseite
  expect(spans.length).toBeGreaterThan(0);
  expect(spans.reduce((s: number, sp: any) => s + Math.hypot(sp.b.x - sp.a.x, sp.b.y - sp.a.y), 0)).toBeCloseTo(12, 0);
  const stemGeoms = mod.blocksOfBuilding(stem).map((x, i) => withComplex(stem, i, x));
  expect(stemGeoms.some((x: any) => x.partyEnds?.start || x.partyEnds?.end)).toBe(true);
});
