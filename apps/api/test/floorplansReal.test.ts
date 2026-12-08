/**
 * Echter Lauf über die API mit @plotra/floorplan (Rechen-Pool). Dauert je nach Rechner 1–3 Minuten, deshalb nur mit
 * REAL_FLOORPLAN=1. Voraussetzung: npm run build -w packages/floorplan.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-real-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe.skipIf(!process.env.REAL_FLOORPLAN)('Grundrisse mit dem echten Generator', () => {
  it('zwei gleiche Riegel-Blöcke: einer gerechnet, einer aus dem Cache, Ergebnis in Gebäudekoordinaten', async () => {
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 50 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const block = (x0: number) => ({ centerline: [{ x: x0, y: 0 }, { x: x0 + 25, y: 0 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, typologyId: 'AF2' });
    const building = { id: 'real-1', type: 'building', footprint: { type: 'polyline', width: 13 }, detailing: { type: 'detailed', blocks: [block(-25), block(10)] }, transformation: { rotation: 0 } };
    const t0 = Date.now();
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') {
      await new Promise((res) => setTimeout(res, 500));
      job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
    }
    console.log('abgebrochen:', job.blocks.map((b: { plan?: { variants: { aborted: boolean }[] } }) => b.plan?.variants.map((v) => v.aborted).join('/')).join(' | '));
    console.log(`Grundriss-Auftrag: ${((Date.now() - t0) / 1000).toFixed(1)} s, Blöcke ${job.blocks.map((b: { status: string }) => b.status).join(', ')}`);
    expect(job.status).toBe('done');
    expect(job.blocks.map((b: { status: string }) => b.status)).toEqual(['done', 'cached']);
    const v0 = job.blocks[0].plan.variants[0];
    expect(v0.units.length).toBeGreaterThan(0);
    // Block 0 liegt bei x ∈ [−25, 0], Block 1 bei x ∈ [10, 35]
    const xs0 = v0.outline.map((p: { x: number }) => p.x);
    expect(Math.min(...xs0)).toBeCloseTo(-25, 1);
    // zweiter Block: gleiche Eingabe → Cache-Treffer nach dem ersten Lauf (innerhalb desselben Auftrags noch gerechnet)
    const again = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    expect(again.body.status).toBe('done');
    expect(again.body.blocks.map((b: { status: string }) => b.status)).toEqual(['cached', 'cached']);
    const xs1 = again.body.blocks[1].plan.variants[0].outline.map((p: { x: number }) => p.x);
    expect(Math.min(...xs1)).toBeCloseTo(10, 1);
  }, 900_000);
});
