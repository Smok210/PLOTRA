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
/** Dok. 68 Stufe 3: flache Knicke als Gelenk – jeder Abschnitt bekommt Grundrisse, die Fuge liegt auf der Winkelhalbierenden (nur mit REAL_FLOORPLAN=1) */
it.skipIf(!process.env.REAL_FLOORPLAN)('Knicke im echten Grundrissgenerator: Gelenk statt Eckabschnitt', async () => {
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
  const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  for (const k of [0, 10, 20]) {
    const a = (k * Math.PI) / 180;
    const pts = [{ x: -35, y: 0 }, { x: 0, y: 0 }, { x: 35 * Math.cos(a), y: 35 * Math.sin(a) }];
    const basic = { id: 'k' + k, type: 'building', footprint: { type: 'polyline', points: pts, width: 13, alignment: 'center' }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
    const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
    const building = g.plotraObjects[0];
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') { await new Promise((res) => setTimeout(res, 500)); job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body; }
    // Gelenk: Stirnseite des Plans auf der Winkelhalbierenden?
    building.detailing.blocks.forEach((bl: any, i: number) => {
      if (!bl.mitre?.end) return;
      const [c0, c1] = bl.centerline;
      const L = Math.hypot(c1.x - c0.x, c1.y - c0.y);
      const d = { x: (c1.x - c0.x) / L, y: (c1.y - c0.y) / L };
      const a2 = (bl.mitre.end * Math.PI) / 180;
      const nJ = { x: d.x * Math.cos(a2) - d.y * Math.sin(a2), y: d.x * Math.sin(a2) + d.y * Math.cos(a2) };
      const outline = job.blocks[i].plan?.variants?.[0]?.outline ?? [];
      const near = outline.filter((p: any) => (p.x - c0.x) * d.x + (p.y - c0.y) * d.y > L - 3);
      const off = near.map((p: any) => Math.abs((p.x - c1.x) * nJ.x + (p.y - c1.y) * nJ.y));
      expect(near.length).toBeGreaterThanOrEqual(2);
      expect(Math.max(0, ...off)).toBeLessThan(0.02);
      // Bauteilmodell (das die App zeichnet) mitgeschert: eine Außenwand am Ende liegt parallel zur Fuge (Nutzer 13.12.2026)
      const models: any[] = job.blocks[i].plan?.variants?.[0]?.model ?? [];
      const toB = (fr: any, q: number[]) => ({ x: fr.o.x + (fr.ox.x - fr.o.x) * 0.01 * q[0]! + (fr.oy.x - fr.o.x) * 0.01 * q[1]!, y: fr.o.y + (fr.ox.y - fr.o.y) * 0.01 * q[0]! + (fr.oy.y - fr.o.y) * 0.01 * q[1]! });
      const endWalls = models.flatMap((md) => md.walls.filter((w: any) => w.kind === 'aussen').map((w: any) => [toB(md.frame, w.a), toB(md.frame, w.b)]))
        .filter(([a, b]: any) => (a.x - c0.x) * d.x + (a.y - c0.y) * d.y > L - 3 && (b.x - c0.x) * d.x + (b.y - c0.y) * d.y > L - 3 && Math.hypot(b.x - a.x, b.y - a.y) > 3);
      expect(endWalls.length).toBeGreaterThanOrEqual(1);
      for (const [a, b] of endWalls) {
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        expect(Math.abs(((b.x - a.x) * nJ.x + (b.y - a.y) * nJ.y) / l)).toBeLessThan(0.01);
      }
    });
    expect(building.detailing.blocks.some((bl: any) => bl.typologyId.endsWith('_corner'))).toBe(false);
    for (const b of job.blocks) expect(b.plan?.variants?.[0]?.units?.length ?? 0).toBeGreaterThan(0);
  }
}, 1_200_000);
