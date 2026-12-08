import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';
const PASSWORD = 'demo-password-123';
let ctx: Ctx; let app: ReturnType<typeof createApp>; let filesDir: string;
beforeAll(() => { filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-knick-')); ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true }); app = createApp(ctx); });
afterAll(() => { closeContext(ctx); fs.rmSync(filesDir, { recursive: true, force: true }); });
/** Dok. 68 Stufe 5: plastische Fassade – Grundriss bekommt die Sprünge (Stufe im Umriss), jeder Abschnitt hat Wohnungen (nur mit REAL_FLOORPLAN=1) */
it.skipIf(!process.env.REAL_FLOORPLAN)('plastische Fassade im echten Grundrissgenerator', async () => {
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
  const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  const basic = { id: 'rel', type: 'building', footprint: { type: 'polyline', points: [{ x: -31.5, y: 0 }, { x: 31.5, y: 0 }], width: 13, alignment: 'center' }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true, plasticity: 'light' } };
  const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  const building = g.plotraObjects[0];
  expect(building.detailing.blocks.some((bl: any) => bl.relief?.length)).toBe(true);
  const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
  let job = r.body;
  while (job.status === 'queued' || job.status === 'running') { await new Promise((res) => setTimeout(res, 500)); job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body; }
  for (const b of job.blocks) expect(b.plan?.variants?.[0]?.units?.length ?? 0).toBeGreaterThan(0);
  building.detailing.blocks.forEach((bl: any, i: number) => {
    for (const j of bl.relief ?? []) {
      const [c0, c1] = bl.centerline;
      const L = Math.hypot(c1.x - c0.x, c1.y - c0.y);
      const d = { x: (c1.x - c0.x) / L, y: (c1.y - c0.y) / L };
      const n = { x: -d.y, y: d.x };
      const hw = (bl.widths?.[0] ?? building.footprint.width) / 2;
      const outline = job.blocks[i].plan.variants[0].outline;
      const vs = outline.map((p: any) => ((p.x - c0.x) * n.x + (p.y - c0.y) * n.y) * j.side);
      // der Umriss reicht an der Sprungseite bis h + d (Vorsprung) bzw. hat Punkte bei h − |d| (Rücksprung)
      const target = hw + j.d;
      expect(vs.some((v: number) => Math.abs(v - target) < 0.6)).toBe(true);
    }
  });
}, 1_200_000);
