import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { loadFloorplan } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';
const PASSWORD = 'demo-password-123';
let ctx: Ctx; let app: ReturnType<typeof createApp>; let filesDir: string;
beforeAll(() => { filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-wm-')); ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true }); app = createApp(ctx); });
afterAll(() => { closeContext(ctx); fs.rmSync(filesDir, { recursive: true, force: true }); });

const dodec = Array.from({ length: 12 }, (_, i) => ({ x: 11.4 * Math.cos((Math.PI / 6) * i), y: 11.4 * Math.sin((Math.PI / 6) * i) }));
function tower() {
  const basic = { id: 'wm', type: 'building', footprint: { type: 'polygon', polygon: dodec }, detailing: { type: 'basic', floors: Array.from({ length: 6 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return (regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [], options: { changedParameter: 'unit_mix' } } as any) as any).plotraObjects[0];
}

/** Dok. 69 §13: Windmühle – ein Block je Wohnung, Ersatzkette fanArm.alt */
it('Windmühle: vier Blöcke, jeder mit Ersatzkette (Platte 0,95 → 0,85 → ein Typ kleiner)', async () => {
  const mod = await loadFloorplan();
  if (!mod) return;
  const b = tower();
  expect(['pinwheel', 'cross']).toContain(b.detailing.fan.layout);
  const geoms = mod.blocksOfBuilding(b) as any[];
  expect(geoms).toHaveLength(4);
  for (const g of geoms) {
    let n = 0;
    for (let s = g.fanArm; s; s = s.alt) n++;
    expect(n).toBeGreaterThanOrEqual(2);
  }
  expect(geoms.filter((g) => g.fanArm.core)).toHaveLength(1);
});

/** echter Grundrissgenerator über die Auftrags-Schnittstelle (nur mit REAL_FLOORPLAN=1): jede Wohnung regelkonform */
it.skipIf(!process.env.REAL_FLOORPLAN)('Windmühle im echten Grundrissgenerator: Zwölfeck Ø 22 m, alle vier Wohnungen regelkonform', async () => {
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
  const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  const building = tower();
  const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'normal' }).expect(202);
  let job = r.body;
  while (job.status === 'queued' || job.status === 'running') { await new Promise((res) => setTimeout(res, 500)); job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body; }
  expect(job.blocks).toHaveLength(4);
  for (const blk of job.blocks) {
    expect(blk.plan?.variants?.length ?? 0, blk.plan?.notice_de ?? blk.reason ?? '').toBeGreaterThan(0);
    expect(blk.plan.variants[0].conform).toBe(true);
    expect(blk.plan.variants[0].units).toHaveLength(1);
  }
}, 1_200_000);
