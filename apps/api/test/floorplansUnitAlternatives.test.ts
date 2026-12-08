/**
 * Grundrissbibliothek pro Wohnung (POST /api/compute/floor-plans/:jobId/unit-alternatives) mit einem schnellen Ersatz-Generator:
 * Anmeldung, Eigentümer, Tarif, Zuordnung der Wohnung zum Teilstück, Platzierung wie der Plan, Zwischenspeicher, Grenzen.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

type U = { index: number; unitType: string; rooms: { type: string; areaM2: number }[]; polygon: { x: number; y: number }[] };
const unit = (index: number, x: number, rooms: [string, number][]): U => ({ index, unitType: '2Zi', rooms: rooms.map(([type, areaM2]) => ({ type, areaM2 })), polygon: [{ x, y: 0 }, { x: x + 5, y: 0 }, { x: x + 5, y: 10 }] });
/** Teilstück: zwei Wohnungen; Schlüssel nach Teilstück (Blockanfang x) */
const partVariant = (x: number) => ({ key: `p${x}`, aborted: false, rank: 1, outline: [{ x: 0, y: 0 }], units: [unit(1, 0, [['WOHNEN', 20]]), unit(2, 5, [['WOHNEN', 22]])] });

let runs: { input: unknown; o: { variantKey: string; unitIndex: number; frame?: unknown; swaps?: { unitIndex: number; id: string }[] } }[] = [];
const stub: FloorplanModule = {
  blocksOfBuilding: (b) =>
    ((b as { detailing: { blocks: { centerline: { x: number; y: number }[] }[] } }).detailing.blocks ?? []).map((bl) => ({ centerline: bl.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 })),
  // Block ab 100 m: zwei Teilstücke (schiefe Ecke geteilt), sonst eins
  blockToGenInputs: (g) => {
    const x = g.centerline[0]!.x;
    const xs = x >= 100 ? [x, x + 20] : [x];
    return { ok: true, split: xs.length > 1, parts: xs.map((px) => ({ input: { px }, frame: { dx: px } })) };
  },
  combinePlans: (plans, c) => {
    if (plans.length === 1) return { ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution };
    let idx = 0;
    const variants = plans[0]!.variants.map((_, i) => {
      const vs = plans.map((p) => p.variants[i]! as unknown as { key: string; units: U[]; outline: unknown[] });
      return { key: vs.map((v) => v.key).join('+'), aborted: false, rank: i + 1, outline: vs[0]!.outline, units: vs.flatMap((v) => v.units).map((u) => ({ ...u, index: ++idx })) };
    });
    return { schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, variants, notice_de: null, attribution: c.attribution };
  },
  createServerGenerator: () => ({
    generate: (input) => ({
      result: Promise.resolve({ variants: [{ px: (input as { px: number }).px }], stats: { safetyBrakeHit: false } }),
      onProgress: () => () => {},
      cancel: () => {},
    }),
    dispose: () => {},
  }),
  resultToDTO: (r, _f, c) => ({ schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: null, attribution: c.attribution, variants: [partVariant((r.variants[0] as { px: number }).px)] }),
  // Setzen: Wohnungen um den Blockanfang verschieben
  placeDTO: <T,>(dto: T, frame: unknown): T => {
    const dx = (frame as { dx: number }).dx;
    const d = structuredClone(dto) as unknown as { variants: { units: U[] }[] };
    for (const v of d.variants) for (const u of v.units) u.polygon = u.polygon.map((p) => ({ x: p.x + dx, y: p.y }));
    return d as unknown as T;
  },
  attributionText: () => 'Quelle: Test',
  generatorVersion: () => 'test-alt-1',
  IDENTITY_FRAME: { dx: 0 },
  createUnitAlternativesRunner: () => ({
    run: async (input, o) => {
      runs.push({ input, o });
      const px = (input as { px: number }).px;
      const base = partVariant(px);
      // übernommene Anordnungen: Raum „SWAP“ mit der Kennung als Fläche
      for (const sw of o.swaps ?? []) base.units[sw.unitIndex - 1]!.rooms = [{ type: 'SWAP', areaM2: Number(sw.id.slice(1)) }];
      const alt = (k: number) => {
        const v = structuredClone(base);
        v.key = `alt${k}-${px}${o.swaps?.length ? '-s' : ''}`;
        v.units[o.unitIndex - 1]!.rooms = [['WOHNEN', 14], ['SCHLAFEN', 12 + k]].map(([type, areaM2]) => ({ type: type as string, areaM2: areaM2 as number }));
        return v;
      };
      if (o.variantKey !== base.key) return { schema: 'plotra-unit-alternatives/1', variantKey: o.variantKey, unitIndex: o.unitIndex, found: false, reason_de: 'nicht aktuell', alternatives: [] };
      return {
        schema: 'plotra-unit-alternatives/1', variantKey: o.variantKey, unitIndex: o.unitIndex, found: true, reason_de: null,
        alternatives: [
          { id: 'd0', patternId: 'P0', cost: 1, current: true, unit: base.units[o.unitIndex - 1]!, ...(o.swaps?.length ? { variant: { ...base, key: `cur-${px}` } } : {}) },
          ...[1, 2].map((k) => ({ id: `d${k}`, patternId: `P${k}`, cost: 1 + k, current: false, unit: alt(k).units[o.unitIndex - 1]!, variant: alt(k) })),
        ],
      };
    },
    dispose: () => {},
  }),
};

const building = (id: string, x: number) => ({ id, type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x, y: 0 }, { x: x + 30, y: 0 }] }] } });

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let userId: string;

async function token(email = DEMO_EMAIL) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}
const setPlan = (plan: 'FREE' | 'PRO' | 'STUDIO') => ctx.db.prepare('UPDATE users SET plan_type = ?, credits_license = 50 WHERE id = ?').run(plan, userId);
async function job(h: Record<string, string>, b: ReturnType<typeof building>): Promise<string> {
  const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
  for (let i = 0; i < 200; i++) {
    const g = await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200);
    if (g.body.status === 'done') return r.body.id as string;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('Auftrag wurde nicht fertig');
}

beforeAll(() => {
  setFloorplanOverride(stub);
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-alt-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
});

afterAll(() => {
  closeContext(ctx);
  setFloorplanOverride(undefined);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Grundrissbibliothek pro Wohnung', () => {
  it('nur angemeldet, nur eigene Aufträge', async () => {
    await request(app).post('/api/compute/floor-plans/abc/unit-alternatives').send({ blockIndex: 0, variantIndex: 0, unitIndex: 1 }).expect(401);
    setPlan('STUDIO');
    const h = await token();
    await request(app).post('/api/compute/floor-plans/gibt-es-nicht/unit-alternatives').set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 1 }).expect(404);
  });

  it('Alternativen der Wohnung: erst die gewählte, dann ganze Blockvarianten in Blocklage; zweiter Aufruf aus dem Zwischenspeicher', async () => {
    setPlan('STUDIO');
    const h = await token();
    const id = await job(h, building('alt-1', 10));
    runs = [];
    const r = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 2 }).expect(200);
    expect(r.body).toMatchObject({ schema: 'plotra-unit-alternatives/1', blockIndex: 0, variantIndex: 0, unitIndex: 2, variantKey: 'p10', reason_de: null });
    const alts = r.body.alternatives as { current: boolean; unit: U; variant?: { key: string; units: U[] } }[];
    expect(alts.map((a) => a.current)).toEqual([true, false, false]);
    expect(alts[0]!.variant).toBeUndefined();
    // Blocklage: Wohnung 2 beginnt bei x = 5 im Teilstück, Blockanfang 10
    expect(alts[1]!.unit.polygon[0]).toEqual({ x: 15, y: 0 });
    expect(alts[1]!.variant!.units[0]!.rooms).toEqual([{ type: 'WOHNEN', areaM2: 20 }]);
    expect(alts[1]!.unit.rooms.map((x) => x.type)).toEqual(['WOHNEN', 'SCHLAFEN']);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.o).toMatchObject({ variantKey: 'p10', unitIndex: 2, frame: { dx: 10 } });
    await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 2 }).expect(200);
    expect(runs).toHaveLength(1);
  });

  it('zwei Teilstücke: Wohnung 3 liegt im zweiten, die Blockvariante setzt beide zusammen', async () => {
    const h = await token();
    const id = await job(h, building('alt-2', 100));
    runs = [];
    const r = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 3 }).expect(200);
    expect(runs.map((x) => x.o.unitIndex)).toEqual([1]);
    expect(runs[0]!.input).toEqual({ px: 120 });
    const alt = r.body.alternatives[1] as { unit: U; variant: { key: string; units: U[] } };
    expect(alt.variant.key).toBe('p100+alt1-120');
    expect(alt.variant.units.map((u) => u.index)).toEqual([1, 2, 3, 4]);
    expect(alt.unit.index).toBe(3);
    expect(alt.unit.polygon[0]).toEqual({ x: 120, y: 0 });
  });

  it('übernommene Anordnung im anderen Teilstück bleibt in jeder Alternative', async () => {
    const h = await token();
    const id = await job(h, building('alt-4', 200));
    runs = [];
    const r = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 3, swaps: [{ unitIndex: 1, id: 'd7' }] }).expect(200);
    expect(r.body.swaps).toEqual([{ unitIndex: 1, id: 'd7' }]);
    // erst das erste Teilstück mit der Übernahme, dann das zweite mit der gefragten Wohnung
    expect(runs.map((x) => [x.input, x.o.unitIndex, x.o.swaps ?? []])).toEqual([[{ px: 200 }, 1, [{ unitIndex: 1, id: 'd7' }]], [{ px: 220 }, 1, []]]);
    const alts = r.body.alternatives as { current: boolean; variant?: { key: string; units: U[] } }[];
    expect(alts.map((a) => a.current)).toEqual([true, false, false]);
    for (const a of alts.slice(1)) {
      expect(a.variant!.key.startsWith('cur-200+')).toBe(true);
      expect(a.variant!.units[0]!.rooms).toEqual([{ type: 'SWAP', areaM2: 7 }]);
      expect(a.variant!.units[0]!.polygon[0]).toEqual({ x: 200, y: 0 });
    }
    // Wohnung der Übernahme außerhalb der Variante: Hinweis
    const bad = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 3, swaps: [{ unitIndex: 40, id: 'd7' }] }).expect(200);
    expect(bad.body.alternatives).toEqual([]);
    expect(bad.body.reason_de).toMatch(/neu berechnen/);
  });

  it('Wohnung außerhalb der Variante: Hinweis statt Alternativen; ohne Studio-Tarif 461', async () => {
    const h = await token();
    const id = await job(h, building('alt-3', 10));
    const r = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 9 }).expect(200);
    expect(r.body.alternatives).toEqual([]);
    expect(r.body.reason_de).toMatch(/gibt es in der Variante nicht/);
    await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 0 }).expect(400);
    setPlan('PRO');
    const r2 = await request(app).post(`/api/compute/floor-plans/${id}/unit-alternatives`).set(h).send({ blockIndex: 0, variantIndex: 0, unitIndex: 1 }).expect(461);
    expect(r2.body.reason).toBe('PLAN_REQUIRED');
    setPlan('STUDIO');
  });
});
