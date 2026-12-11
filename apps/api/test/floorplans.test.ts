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
import { betterStage, noiseKeyOf, setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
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
    // Block mit Teilung (Rückfallkette): Ergebnis und Erschließungsanteil stehen in der Teilung; `reserve` = spitze schiefe Ecke.
    // Kennung `tag` (Zweig Laubengang): 'nc…' plant nicht regelkonform, 'none…' ohne Variante; `id` (Zweig Tiefe je Schenkel) mit `plan`
    const t = g['teilung'] as StubTeilung | undefined;
    if (t) {
      const noRes = (settings as { skewReserve?: boolean }).skewReserve === false;
      const plans = noRes ? !!t.planNoReserve : t.plan ?? true;
      return { ok: true, split: false, ...(t.reserve && !noRes ? { reserved: true } : {}), parts: [{ input: { t: t.id ?? t.tag, plans, share: t.share, x: g.centerline[0]!.x, noRes, ...(t.unsafe ? { unsafe: true } : {}) }, frame: { dx: g.centerline[0]!.x } }] };
    }
    if (g.centerline.length > 3) return { ok: false, reason_de: 'Knick nicht rechtwinklig' };
    if (g.centerline.length === 3) {
      // Winkel: als Ganzes ohne Variante; Rückfall „alle Ecken teilen“ → zwei Arme
      if ((settings as { splitCorners?: string }).splitCorners === 'all')
        return { ok: true, split: true, parts: [0, 1].map((k) => ({ input: { arm: k, x: g.centerline[0]!.x }, frame: { dx: g.centerline[k]!.x } })) };
      return { ok: true, split: false, parts: [{ input: { L: true, x: g.centerline[0]!.x }, frame: { dx: g.centerline[0]!.x } }] };
    }
    return { ok: true, split: false, parts: [{ input: { len: g.centerline[1]!.x - g.centerline[0]!.x }, frame: { dx: g.centerline[0]!.x } }] };
  },
  combinePlans: (plans, c) => ({ ...plans[0]!, variants: plans.flatMap((p) => p.variants).slice(0, Math.max(...plans.map((p) => p.variants.length))), buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution }),
  createServerGenerator: () => ({
    generate: (input) => {
      generateCalls++;
      const t = String((input as { t?: string }).t ?? '');
      const empty = !!(input as { L?: boolean }).L || (input as { plans?: boolean }).plans === false || t.startsWith('none');
      let cb: ((p: { phase: string; jobsDone: number; jobsTotal: number }) => void) | null = null;
      let cancelled = false;
      const result = new Promise<{ variants: unknown[]; stats: { safetyBrakeHit?: boolean } }>((resolve, reject) =>
        setTimeout(() => {
          if (cancelled) return reject(new Error('Generierung abgebrochen'));
          cb?.({ phase: 'final', jobsDone: 1, jobsTotal: 1 });
          resolve({
            variants: empty ? [] : [{ share: (input as { share?: number }).share ?? 0, conform: !t.startsWith('nc'), ...(t ? { t } : {}) }],
            stats: { safetyBrakeHit: false },
            ...((input as { unsafe?: boolean }).unsafe ? { unsafe: true } : {}),
          });
        }, delayMs),
      );
      return { result, onProgress: (c) => ((cb = c), () => (cb = null)), cancel: () => (cancelled = true) };
    },
    dispose: () => {},
  }),
  resultToDTO: (r, _f, c) => {
    const v0 = r.variants[0] as { share?: number; conform?: boolean; t?: string } | undefined;
    return {
      schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex,
      notice_de: r.variants.length ? null : (r as { unsafe?: boolean }).unsafe ? 'SKEW-UNSAFE: nicht zurückdrehbar' : 'kein Grundriss', attribution: c.attribution,
      variants: v0 ? [{ key: 'v1', aborted: false, outline: [{ x: 1, y: 2 }], share: v0.share ?? 0, conform: v0.conform !== false, ...(v0.t ? { t: v0.t } : {}) }] : [],
    };
  },
  planCirculationShare: (plan) => (plan.variants[0] as { share?: number } | undefined)?.share ?? 0,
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

interface StubTeilung { id?: string; tag?: string; plan?: boolean; share?: number; reserve?: boolean; planNoReserve?: boolean; unsafe?: boolean; alt?: StubTeilung }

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
const setPlan = (plan: 'FREE' | 'PRO' | 'STUDIO', license = 50) => ctx.db.prepare('UPDATE users SET plan_type = ?, credits_license = ? WHERE id = ?').run(plan, license, userId);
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
  it('ohne Studio-Tarif: 461 PLAN_REQUIRED (Free und Pro, Tarife 18.11.2026)', async () => {
    for (const plan of ['FREE', 'PRO'] as const) {
      setPlan(plan, 500);
      const h = await token();
      const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b-free') }).expect(461);
      expect(r.body.reason, plan).toBe('PLAN_REQUIRED');
      expect(r.body.message).toMatch(/Studio/);
    }
  });

  it('Studio: Auftrag läuft, Ergebnis in Blocklage, 2 Credits gebucht, Socket-Meldung', async () => {
    setPlan('STUDIO', 50);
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

  it('Ersatzteilungen: weiter, solange die Erschließung über 15 % liegt; ausgeliefert wird der kompakteste Plan', async () => {
    const h = await token();
    const before = generateCalls;
    const b = building('b-chain', [300, 330]);
    const alt2: StubTeilung = { id: 'c3', plan: true, share: 0.18 };
    const alt1: StubTeilung = { id: 'c2', plan: true, share: 0.14, alt: alt2 };
    (b.detailing.blocks[0] as { teilung?: StubTeilung }).teilung = { id: 'c1', plan: true, share: 0.22, alt: alt1 };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(done.blocks[0].plan.variants[0].share).toBe(0.14);
    // genutzte Stufe der Kette gemeldet; Teilungen ohne Felder (Stub) übernimmt die Engine nicht → kein Gebäude in der Antwort
    expect(done.blocks[0].teilungAlt).toBe(1);
    expect(done.building).toBeUndefined();
    expect(generateCalls - before).toBe(2); // gewählte Teilung (22 %) + erste Ersatzteilung (14 % ≤ 15 %), die zweite nicht
    // zweiter Auftrag: dieselbe Kette komplett aus dem Cache
    const again = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    expect(again.body.status).toBe('done');
    expect(again.body.blocks[0]).toMatchObject({ status: 'cached' });
    expect(again.body.blocks[0].plan.variants[0].share).toBe(0.14);
    expect(generateCalls - before).toBe(2);
  });

  it('Ersatzteilungen alle über 15 %: der Plan mit dem kleinsten Anteil, auch wenn eine Ersatzteilung keinen liefert', async () => {
    const h = await token();
    const before = generateCalls;
    const b = building('b-chain2', [400, 430]);
    (b.detailing.blocks[0] as { teilung?: StubTeilung }).teilung = { id: 'd1', plan: true, share: 0.21, alt: { id: 'd2', plan: false, alt: { id: 'd3', plan: true, share: 0.17, alt: { id: 'd4', plan: true, share: 0.19 } } } };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(done.blocks[0].plan.variants[0].share).toBe(0.17);
    expect(done.blocks[0].teilungAlt).toBe(2);
    expect(generateCalls - before).toBe(4); // gewählte Teilung + die drei Ersatzteilungen der Kette
  });

  it('spitze schiefe Ecke ohne Plan, auch nicht mit den Ersatzteilungen: die gewählte Teilung ohne Reserve, vor dem Teilen der Ecke', async () => {
    const h = await token();
    const before = generateCalls;
    const b = building('b-res', [500, 530]);
    (b.detailing.blocks[0] as { teilung?: StubTeilung }).teilung = { id: 'e1', plan: false, reserve: true, planNoReserve: true, alt: { id: 'e2', plan: false, reserve: true } };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(done.blocks[0].plan.variants.length).toBe(1);
    expect(done.blocks[0].split ?? false).toBe(false);
    expect(generateCalls - before).toBe(3); // gewählte Teilung, Ersatzteilung, gewählte Teilung ohne Reserve
  });

  it('SKEW-UNSAFE: kein Lauf ohne Reserve und kein Teilen, die Meldung wird ausgeliefert', async () => {
    const h = await token();
    const before = generateCalls;
    const b = building('b-unsafe', [600, 630]);
    (b.detailing.blocks[0] as { centerline: unknown[] }).centerline = [{ x: 600, y: 0 }, { x: 622, y: 0 }, { x: 622, y: 22 }];
    (b.detailing.blocks[0] as { teilung?: StubTeilung }).teilung = { id: 'u1', plan: false, reserve: true, planNoReserve: true, unsafe: true };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].plan.variants).toHaveLength(0);
    expect(done.blocks[0].plan.notice_de).toMatch(/^SKEW-UNSAFE/);
    expect(generateCalls - before).toBe(1);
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
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt1', 700, { tag: 'nc-a1', alt: { tag: 'ok-a2' } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(tagOf(done)).toMatchObject({ t: 'ok-a2', conform: true });
    expect(generateCalls - before).toBe(2);
    // zweiter Auftrag: ganze Kette aus dem Cache, gleiches Ergebnis
    const again = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt1b', 700, { tag: 'nc-a1', alt: { tag: 'ok-a2' } }) }).expect(202);
    expect(again.body.status).toBe('done');
    expect(tagOf(again.body)).toMatchObject({ t: 'ok-a2', conform: true });
    expect(generateCalls - before).toBe(2);
  });

  it('Ersatzteilung: keine Stufe regelkonform → der erste Plan mit Varianten (passt zur Teilung in 3D)', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt2', 800, { tag: 'nc-b1', alt: { tag: 'nc-b2', alt: { tag: 'none-b3' } } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(tagOf(done)).toMatchObject({ t: 'nc-b1', conform: false });
    expect(generateCalls - before).toBe(3);
  });

  it('Ersatzteilung: regelkonforme erste Teilung → keine weitere Stufe', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-alt3', 900, { tag: 'ok-c1', alt: { tag: 'ok-c2' } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(tagOf(done)).toMatchObject({ t: 'ok-c1', conform: true });
    expect(done.blocks[0].teilungAlt).toBeUndefined();
    expect(generateCalls - before).toBe(1);
  });

  // Zusammenführung Tiefe je Schenkel und Laubengang (15.11.2026): beide Bedingungen der Kette gelten
  it('Ersatzteilung: ein regelkonformer Plan geht einem kompakteren nicht regelkonformen vor', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-mix1', 1000, { tag: 'ok-m1', share: 0.22, alt: { tag: 'nc-m2', share: 0.1, alt: { tag: 'none-m3' } } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.blocks[0].status).toBe('done');
    expect(tagOf(done)).toMatchObject({ t: 'ok-m1', conform: true, share: 0.22 });
    expect(generateCalls - before).toBe(3); // 22 % > 15 %: weiter; die Ersatzteilungen sind nicht regelkonform bzw. ohne Plan
  });

  it('Ersatzteilung: regelkonform, aber über 15 % → die nächste regelkonforme mit kleinerem Anteil', async () => {
    const h = await token();
    const before = generateCalls;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-mix2', 1100, { tag: 'nc-n1', share: 0.12, alt: { tag: 'ok-n2', share: 0.2, alt: { tag: 'ok-n3', share: 0.13, alt: { tag: 'ok-n4', share: 0.11 } } } }) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(tagOf(done)).toMatchObject({ t: 'ok-n3', conform: true, share: 0.13 });
    expect(generateCalls - before).toBe(3);
  });

  it('Laubengang-Ecke: vier Ersatzteilungen (drei Wohnungsfolgen und die Galerie ohne Felder, MAX_ALT = 4), danach der erste Plan', async () => {
    const h = await token();
    const before = generateCalls;
    const chain = { tag: 'nc-l1', alt: { tag: 'nc-l2', alt: { tag: 'nc-l3', alt: { tag: 'nc-l4', alt: { tag: 'nc-l5', alt: { tag: 'ok-l6' } } } } } };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: withTeilung('b-lgc', 1200, chain) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(tagOf(done)).toMatchObject({ t: 'nc-l1', conform: false });
    expect(generateCalls - before).toBe(5);
  });

  it('Grundrisse behalten: fertigen Auftrag je Variante ablegen, wieder abrufen, gewählte Variante ändern', async () => {
    setPlan('STUDIO', 50);
    const h = await token();
    const scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: building('b-keep', [200, 230]) }).expect(202);
    const done = await waitDone(h, r.body.id);
    expect(done.status).toBe('done');
    await request(app).put('/api/compute/floor-plans/saved').set(h).send({ projectId, scenarioId, buildingId: 'b-keep', choice: {} }).expect(404);
    await request(app).put('/api/compute/floor-plans/saved').set(h).send({ projectId, scenarioId, buildingId: 'anderes', jobId: r.body.id, signature: 's1', choice: {} }).expect(404);
    await request(app).put('/api/compute/floor-plans/saved').set(h).send({ projectId, scenarioId, buildingId: 'b-keep', jobId: r.body.id, signature: 's1', choice: { 0: 1 } }).expect(200);
    await request(app).put('/api/compute/floor-plans/saved').set(h).send({ projectId, scenarioId, buildingId: 'b-keep', choice: { 0: 0 } }).expect(200);
    const g = await request(app).get('/api/compute/floor-plans/saved').query({ projectId, scenarioId }).set(h).expect(200);
    const x = g.body.results.find((y: { buildingId: string }) => y.buildingId === 'b-keep');
    expect(x).toMatchObject({ signature: 's1', choice: { 0: 0 } });
    expect(x.job.status).toBe('done');
    expect(x.job.blocks[0].plan.variants[0].outline[0]).toEqual(done.blocks[0].plan.variants[0].outline[0]);
    await request(app).get('/api/compute/floor-plans/saved').query({ projectId, scenarioId }).expect(401);
    await request(app).get('/api/compute/floor-plans/saved').query({ projectId, scenarioId: '000000000000000000000000' }).set(h).expect(404);
  });

  it('fremde Aufträge sind nicht sichtbar', async () => {
    const h = await token();
    await request(app).get('/api/compute/floor-plans/000000000000000000000000').set(h).expect(404);
    await request(app).get('/api/compute/floor-plans/abc').expect(401);
  });
});

describe('Auswahl unter den Stufen der Rückfallkette (betterStage)', () => {
  const st = (conform: boolean, share: number, noise: [number, number] | null = null) => ({ conform, share, noise });
  it('ohne Lärmregel wie bisher: regelkonform vor nicht regelkonform, dann der kleinere Anteil; unter nicht regelkonformen der erste', () => {
    expect(betterStage(st(true, 0.2), undefined)).toBe(true);
    expect(betterStage(st(true, 0.2), st(false, 0.1))).toBe(true);
    expect(betterStage(st(false, 0.1), st(true, 0.2))).toBe(false);
    expect(betterStage(st(true, 0.14), st(true, 0.18))).toBe(true);
    expect(betterStage(st(true, 0.18), st(true, 0.14))).toBe(false);
    expect(betterStage(st(false, 0.1), st(false, 0.2))).toBe(false);
  });
  it('mit Lärmregel (UMW-L12): weniger laute Wohnungen, dann weniger Schlafräume zur lauten Seite, erst dann Erschließung', () => {
    // Leipziger 1 B5: Teilung mit gehaltenem Mix [2, 2] und 17 % gegen die Teilung ohne Lärm [2, 4] und 13 %
    expect(betterStage(st(true, 0.13, [2, 4]), st(true, 0.17, [2, 2]))).toBe(false);
    expect(betterStage(st(true, 0.17, [1, 5]), st(true, 0.13, [2, 2]))).toBe(true);
    expect(betterStage(st(true, 0.13, [2, 2]), st(true, 0.17, [2, 2]))).toBe(true);
    // regelkonform geht weiter vor
    expect(betterStage(st(false, 0.1, [0, 0]), st(true, 0.2, [2, 4]))).toBe(false);
    // nur eine Stufe mit Lärmregel: Erschließung
    expect(betterStage(st(true, 0.13, null), st(true, 0.17, [2, 2]))).toBe(true);
  });
  it('noiseKeyOf liest Teilung.noise', () => {
    expect(noiseKeyOf({ teilung: { noise: { loudOnlyBedroomUnits: 2, loudBedrooms: 4 } } } as never)).toEqual([2, 4]);
    expect(noiseKeyOf({ teilung: {} } as never)).toBeNull();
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
