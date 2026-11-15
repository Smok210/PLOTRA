/**
 * Grundriss-Aufträge (POST/GET/DELETE /api/compute/floor-plans) mit einem schnellen Ersatz-Generator:
 * Tarif-Sperre, Credits, Cache, Rate-Limits, Eigentümerprüfung und gekürzte Antwort.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

/* ---------------- Ersatz-Generator ---------------- */

let generateCalls = 0;
let delayMs = 5;
const stub: FloorplanModule = {
  blocksOfBuilding: (b) =>
    ((b as { detailing: { blocks: { centerline: { x: number; y: number }[]; teilung?: unknown }[] } }).detailing.blocks ?? []).map((bl) => ({
      centerline: bl.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, ...(bl.teilung ? { teilung: bl.teilung } : {}),
    })),
  blockToGenInputs: (g, settings) => {
    if (g.centerline.length > 3) return { ok: false, reason_de: 'Knick nicht rechtwinklig' };
    if (g.centerline.length === 3) {
      // Winkel: als Ganzes ohne Variante; Rückfall „alle Ecken teilen“ → zwei Arme
      if ((settings as { splitCorners?: string }).splitCorners === 'all')
        return { ok: true, split: true, parts: [0, 1].map((k) => ({ input: { arm: k, x: g.centerline[0]!.x }, frame: { dx: g.centerline[k]!.x } })) };
      return { ok: true, split: false, parts: [{ input: { L: true, x: g.centerline[0]!.x }, frame: { dx: g.centerline[0]!.x } }] };
    }
    // Teilung mit Kennung (Kette der Ersatzteilungen): 'nc…' plant nicht regelkonform, 'none…' ohne Variante
    const t = (g as { teilung?: { tag?: string } }).teilung?.tag;
    return { ok: true, split: false, parts: [{ input: { len: g.centerline[1]!.x - g.centerline[0]!.x, ...(t ? { t } : {}) }, frame: { dx: g.centerline[0]!.x } }] };
  },
  combinePlans: (plans, c) => ({ ...plans[0]!, variants: plans.flatMap((p) => p.variants).slice(0, Math.max(...plans.map((p) => p.variants.length))), buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution }),
  createServerGenerator: () => ({
    generate: (input) => {
      generateCalls++;
      const t = String((input as { t?: string }).t ?? '');
      const empty = !!(input as { L?: boolean }).L || t.startsWith('none');
      let cb: ((p: { phase: string; jobsDone: number; jobsTotal: number }) => void) | null = null;
      let cancelled = false;
      const result = new Promise<{ variants: unknown[]; stats: { safetyBrakeHit?: boolean } }>((resolve, reject) =>
        setTimeout(() => {
          if (cancelled) return reject(new Error('Generierung abgebrochen'));
          cb?.({ phase: 'final', jobsDone: 1, jobsTotal: 1 });
          resolve({ variants: empty ? [] : [{ conform: !t.startsWith('nc'), ...(t ? { t } : {}) }], stats: { safetyBrakeHit: false } });
        }, delayMs),
      );
      return { result, onProgress: (c) => ((cb = c), () => (cb = null)), cancel: () => (cancelled = true) };
    },
    dispose: () => {},
  }),
  resultToDTO: (r, _f, c) => {
    const v0 = r.variants[0] as { conform?: boolean; t?: string } | undefined;
    return { schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: r.variants.length ? null : 'kein Grundriss', attribution: c.attribution,
      variants: v0 ? [{ key: 'v1', aborted: false, outline: [{ x: 1, y: 2 }], conform: v0.conform !== false, ...(v0.t ? { t: v0.t } : {}) }] : [] };
  },
  placeDTO: <T,>(dto: T, frame: unknown): T => {
    const dx = (frame as { dx: number }).dx;
    const d = structuredClone(dto) as unknown as { variants: { outline: { x: number; y: number }[] }[] };
    for (const v of d.variants) v.outline = v.outline.map((p) => ({ x: p.x + dx, y: p.y }));
    return d as unknown as T;
  },
  attributionText: () => 'Quelle: Test',
  generatorVersion: () => 'test-1',
  patternCatalog: () => ({ schema: 'plotra-pattern-catalog/1', patterns: [{ id: 'T-2Zi-a', label_de: 'Testmuster', unitTypes: ['2Zi'], preview: null }] }),
  IDENTITY_FRAME: { dx: 0 },
};

const building = (id: string, xs: number[] = [0, 30]) => ({
  id,
  type: 'building',
  footprint: { type: 'polyline', width: 12 },
  detailing: { type: 'detailed', blocks: xs.slice(0, -1).map((x, i) => ({ centerline: [{ x, y: 0 }, { x: xs[i + 1]!, y: 0 }] })) },
});

/* ---------------- Umgebung ---------------- */

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let userId: string;

async function token(email = DEMO_EMAIL) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}
const setPlan = (plan: 'FREE' | 'PRO', license = 50) => ctx.db.prepare('UPDATE users SET plan_type = ?, credits_license = ? WHERE id = ?').run(plan, license, userId);
const credits = () => (ctx.db.prepare('SELECT credits_license AS c FROM users WHERE id = ?').get(userId) as { c: number }).c;

async function waitDone(h: Record<string, string>, id: string) {
  for (let i = 0; i < 200; i++) {
    const r = await request(app).get(`/api/compute/floor-plans/${id}`).set(h).expect(200);
    if (!['queued', 'running'].includes(r.body.status)) return r.body;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('Auftrag wurde nicht fertig');
}

beforeAll(() => {
  setFloorplanOverride(stub);
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, floorplanJobsPerUser: 1, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
});

afterAll(() => {
  closeContext(ctx);
  setFloorplanOverride(undefined);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

beforeEach(() => {
  delayMs = 5;
});

describe('Grundrissbibliothek', () => {
  it('nur angemeldet; liefert das Musterverzeichnis des Generators', async () => {
    await request(app).get('/api/floor-plan-library').expect(401);
    const h = await token();
    const r = await request(app).get('/api/floor-plan-library').set(h).expect(200);
    expect(r.body.patterns.map((p: { id: string }) => p.id)).toEqual(['T-2Zi-a']);
  });
});

describe('Grundriss-Aufträge', () => {
  it('ohne Pro-Tarif: 461 PLAN_REQUIRED', async () => {
    setPlan('FREE');
    const h = await token();
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b-free') }).expect(461);
    expect(r.body.reason).toBe('PLAN_REQUIRED');
  });

  it('Pro: Auftrag läuft, Ergebnis in Blocklage, 2 Credits gebucht, Socket-Meldung', async () => {
    setPlan('PRO', 50);
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b1', [10, 40, 75]) }).expect(202);
    expect(r.body.blocks).toHaveLength(2);
    const done = await waitDone(h, r.body.id);
    expect(done.status).toBe('done');
    expect(done.blocks.map((b: { status: string }) => b.status)).toEqual(['done', 'done']);
    // Rückabbildung je Block: Plan-Koordinate x = 1 m, verschoben um den Blockanfang
    expect(done.blocks[0].plan.variants[0].outline[0]).toEqual({ x: 11, y: 2 });
    expect(done.blocks[1].plan.variants[0].outline[0]).toEqual({ x: 41, y: 2 });
    expect(generateCalls - before).toBe(2);
    expect(credits()).toBe(48);
    expect(ctx.rt.log.some((e) => e.event === 'floorPlanReady' && (e.payload as { jobId: string }).jobId === r.body.id)).toBe(true);
    // keine internen Felder
    const json = JSON.stringify(done);
    for (const k of ['"input"', '"frame"', 'userId']) expect(json.includes(k), k).toBe(false);
    expect(/"[0-9a-f]{64}"/.test(json), 'Cache-Schlüssel in der Antwort').toBe(false);
  });

  it('gleiche Blöcke an anderer Stelle: sofort aus dem Cache, keine Credits, kein Rechenlauf', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b2', [100, 130]) }).expect(202);
    expect(r.body.status).toBe('done');
    expect(r.body.cost).toBe(0);
    expect(r.body.blocks[0].status).toBe('cached');
    expect(r.body.blocks[0].plan.variants[0].outline[0]).toEqual({ x: 101, y: 2 });
    expect(generateCalls).toBe(before);
    expect(credits()).toBe(48);
  });

  it('nicht unterstützter Block wird gemeldet, nicht gerechnet', async () => {
    const h = await token();
    const b = building('b3', [0, 25]);
    (b.detailing.blocks[0] as { centerline: unknown[] }).centerline = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 9, y: 9 }];
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    expect(r.body.blocks[0]).toMatchObject({ status: 'unsupported', reason: 'Knick nicht rechtwinklig' });
  });

  it('nur ein offener Auftrag je Nutzer (429), Abbrechen gibt den Platz frei', async () => {
    delayMs = 400;
    const h = await token();
    const a = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b4', [0, 33]) }).expect(202);
    const b = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b5', [0, 34]) }).expect(429);
    expect(b.headers['retry-after']).toBeDefined();
    const c = await request(app).delete(`/api/compute/floor-plans/${a.body.id}`).set(h).expect(200);
    expect(c.body.status).toBe('cancelled');
    await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b6', [0, 35]) }).expect(202);
  });

  it('Winkel ohne Variante: Rückfall teilt die Ecke; zweiter Auftrag komplett aus dem Cache', async () => {
    const h = await token();
    const before = generateCalls;
    const b = building('b-L', [0, 22]);
    (b.detailing.blocks[0] as { centerline: unknown[] }).centerline = [{ x: 200, y: 0 }, { x: 222, y: 0 }, { x: 222, y: 22 }];
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0]).toMatchObject({ status: 'done', split: true });
    expect(done.blocks[0].plan.variants.length).toBeGreaterThan(0);
    expect(generateCalls - before).toBe(3); // Winkel (ohne Variante) + zwei Arme
    const again = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    expect(again.body.status).toBe('done');
    expect(again.body.blocks[0]).toMatchObject({ status: 'cached', split: true });
    expect(generateCalls - before).toBe(3);
  });

  // Kette der Ersatzteilungen (Teilung.alt): der Dienst rechnet weiter, solange keine Variante regelkonform ist (wie der Benchmark
  // scripts/bench-buildings.mjs --fallback), und liefert sonst den ersten Plan mit Varianten
  const withTeilung = (id: string, x0: number, teilung: unknown) => {
    const b = building(id, [x0, x0 + 30]);
    (b.detailing.blocks[0] as { teilung?: unknown }).teilung = teilung;
    return b;
  };
  const tagOf = (done: { blocks: { plan: { variants: { t?: string; conform?: boolean }[] } }[] }) => done.blocks[0]!.plan.variants[0];

  it('Ersatzteilung: erste Teilung nicht regelkonform → die regelkonforme Ersatzteilung wird ausgeliefert', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt1', 300, { tag: 'nc-a1', alt: { tag: 'ok-a2' } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(tagOf(done)).toMatchObject({ t: 'ok-a2', conform: true });
    expect(generateCalls - before).toBe(2);
    // zweiter Auftrag: ganze Kette aus dem Cache, gleiches Ergebnis
    const again = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt1b', 300, { tag: 'nc-a1', alt: { tag: 'ok-a2' } }) }).expect(202);
    expect(again.body.status).toBe('done');
    expect(tagOf(again.body)).toMatchObject({ t: 'ok-a2', conform: true });
    expect(generateCalls - before).toBe(2);
  });

  it('Ersatzteilung: keine Stufe regelkonform → der erste Plan mit Varianten (passt zur Teilung in 3D)', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt2', 400, { tag: 'nc-b1', alt: { tag: 'nc-b2', alt: { tag: 'none-b3' } } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(tagOf(done)).toMatchObject({ t: 'nc-b1', conform: false });
    expect(generateCalls - before).toBe(3);
  });

  it('Ersatzteilung: regelkonforme erste Teilung → keine weitere Stufe', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt3', 500, { tag: 'ok-c1', alt: { tag: 'ok-c2' } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(tagOf(done)).toMatchObject({ t: 'ok-c1', conform: true });
    expect(generateCalls - before).toBe(1);
  });

  it('fremde Aufträge sind nicht sichtbar', async () => {
    const h = await token();
    await request(app).get('/api/compute/floor-plans/000000000000000000000000').set(h).expect(404);
    await request(app).get('/api/compute/floor-plans/abc').expect(401);
  });
});

describe('Rate-Limit Anmeldung', () => {
  it('nach zu vielen Versuchen 429 mit Retry-After', async () => {
    const c2 = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 3 }, { seed: true });
    const a2 = createApp(c2);
    for (let i = 0; i < 3; i++) await request(a2).post('/api/auth/login').send({ email: DEMO_EMAIL, password: 'falsch' });
    const r = await request(a2).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(429);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    closeContext(c2);
  });
});
