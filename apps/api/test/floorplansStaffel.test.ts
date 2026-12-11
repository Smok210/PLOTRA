import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { STAFFEL_BLOCK, STAFFEL_MIX, STAFFEL_MIX_SMALL } from '@plotra/engine/staffel';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { loadFloorplan, staffelJobs } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-staffel-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

/** Riegel 40 × 13 m, 5 Geschosse, aus der Engine geteilt; Staffelgeschoss 2 m an `sides` */
function riegel(sides?: string[]): any {
  const basic = {
    id: 'stf',
    type: 'building',
    footprint: { type: 'polyline', points: [{ x: -20, y: 0 }, { x: 20, y: 0 }], width: 13, alignment: 'center' },
    detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
    properties: { isLocked: false, isVisible: true },
  };
  const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  const b = g.plotraObjects[0];
  b.properties = { ...b.properties, stack: [{ type: 'staffel', floors: 1, depth: 2, ...(sides ? { sides } : {}) }] };
  return b;
}

describe('Staffelgeschoss im Grundriss-Auftrag (Dok. 118)', () => {
  it('staffelJobs: je geradem Abschnitt ein Block 3000 + Abschnitt mit Staffelmaßen, Mix und Trennwand-Enden des Regelgeschosses', async () => {
    const mod = (await loadFloorplan())!;
    expect(mod).toBeTruthy();
    const b = riegel(['S']);
    const geoms = mod.blocksOfBuilding(b);
    const r = staffelJobs(mod, { building: b }, geoms, null, { state: 'SN' });
    expect(r.jobs.length).toBeGreaterThan(0);
    for (const j of r.jobs) {
      expect(j.blockIndex).toBeGreaterThanOrEqual(STAFFEL_BLOCK);
      const g0 = geoms[j.blockIndex - STAFFEL_BLOCK]!;
      expect(j.geom.width).toBeCloseTo(g0.width - 2, 3);
      expect(j.geom['partyEnds']).toEqual(g0['partyEnds']);
      expect([STAFFEL_MIX, STAFFEL_MIX_SMALL]).toContainEqual(j.settings['mix']);
      expect(j.settings['state']).toBe('SN');
    }
    // ohne Staffel: nichts
    const plain = { ...b, properties: { ...b.properties, stack: [] } };
    expect(staffelJobs(mod, { building: plain }, geoms, null, {}).jobs).toEqual([]);
  });

  it('zu tiefer Rücksprung: Block mit Grund statt Grundriss', async () => {
    const mod = (await loadFloorplan())!;
    const b = riegel();
    b.properties.stack = [{ type: 'staffel', floors: 1, depth: 3 }];
    const r = staffelJobs(mod, { building: b }, mod.blocksOfBuilding(b), null, {});
    expect(r.jobs).toEqual([]);
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.skipped[0]!.reason_de).toMatch(/schmal|kurz/);
  });

  it.skipIf(!process.env.REAL_FLOORPLAN)('echter Generator: Staffelgeschoss bekommt Wohnungen im zurückgesprungenen Umriss', async () => {
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const building = riegel(['S']);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') {
      await new Promise((res) => setTimeout(res, 500));
      job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
    }
    const st = job.blocks.filter((b: any) => b.blockIndex >= STAFFEL_BLOCK);
    expect(st.length).toBeGreaterThan(0);
    for (const b of st) {
      const v = b.plan?.variants?.[0];
      expect(v?.units?.length ?? 0).toBeGreaterThan(0);
      // Südseite 2 m zurück: kein Punkt des Plans südlicher als −6,5 + 2 m (Toleranz Raster)
      const ys = v.outline.map((p: any) => p.y);
      expect(Math.min(...ys)).toBeGreaterThan(-4.5 - 0.2);
      expect(b.plan.blockIndex).toBe(b.blockIndex);
    }
  }, 1_200_000);
});
