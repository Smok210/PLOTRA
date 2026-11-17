/**
 * Rückfallkette der Grundriss-Aufträge (FloorplanService.fallback) mit einem Ersatz-Generator: schiefe Ecke mit
 * Lärmseite (Regelwerk Umweltfaktoren, quietRetry) erst mit, dann ohne Lärmangaben; danach die Ersatzteilung der
 * Engine (teilung.alt) wieder mit und ohne Lärmangaben – im Rechenlauf und vollständig aus dem Cache.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { environmentHasNoise } from '../src/lib/environment/index.js';
import { setFloorplanEnvironmentOverride } from '../src/routes/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

type In = { x: number; t: string; noise: boolean; sun?: boolean };
/** Eingaben, die eine Variante liefern (je Test gesetzt) */
let okKeys = new Set<string>();
/** davon Eingaben, deren Variante nicht regelkonform ist (conform false, Kette des Zweigs Laubengang) */
let ncKeys = new Set<string>();
/** Reihenfolge der gerechneten Eingaben */
let calls: string[] = [];
/** zuletzt an blockToGenInputs übergebene Einstellungen */
let lastSettings: Record<string, unknown> = {};
const keyOf = (i: In) => `${i.t}${i.noise ? '+L' : ''}${i.sun ? '+S' : ''}`;

type Geom = { centerline: { x: number; y: number }[]; skew?: boolean; sideSun?: unknown; teilung?: { id: string; alt?: { id: string } } };
const stub: FloorplanModule = {
  blocksOfBuilding: (b) => ((b as { detailing: { blocks: Geom[] } }).detailing.blocks ?? []).map((bl) => ({
    centerline: bl.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3,
    ...(bl.skew ? { skew: true } : {}), ...(bl.teilung ? { teilung: bl.teilung } : {}), ...(bl.sideSun ? { sideSun: bl.sideSun } : {}),
  })),
  blockToGenInputs: (g, settings) => {
    lastSettings = settings as Record<string, unknown>;
    const geom = g as unknown as Geom;
    const noise = !!geom.skew && (settings as { skewNoise?: boolean }).skewNoise !== false;
    const input: In = { x: geom.centerline[0]!.x, t: geom.teilung?.id ?? '-', noise, ...(geom.sideSun ? { sun: true } : {}) };
    return { ok: true, split: false, skewed: !!geom.skew, ...(noise ? { quietRetry: true } : {}), parts: [{ input, frame: { dx: input.x } }] };
  },
  combinePlans: (plans, c) => ({ ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution }),
  createServerGenerator: () => ({
    generate: (input) => {
      const k = keyOf(input as In);
      calls.push(k);
      const result = new Promise<{ variants: unknown[]; stats: { safetyBrakeHit?: boolean } }>((resolve) =>
        setTimeout(() => resolve({ variants: okKeys.has(k) ? [{ k, conform: !ncKeys.has(k) }] : [], stats: { safetyBrakeHit: false } }), 2));
      return { result, onProgress: () => () => {}, cancel: () => {} };
    },
    dispose: () => {},
  }),
  resultToDTO: (r, _f, c) => ({
    schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: r.variants.length ? null : 'kein Grundriss', attribution: c.attribution,
    variants: (r.variants as { k: string; conform: boolean }[]).map((v) => ({ key: v.k, aborted: false, conform: v.conform })),
  }),
  placeDTO: <T,>(dto: T): T => structuredClone(dto),
  attributionText: () => null,
  generatorVersion: () => 'test-fallback-1',
  IDENTITY_FRAME: { dx: 0 },
};

const building = (id: string, x: number, skew: boolean, alt: boolean) => ({
  id, type: 'building', footprint: { type: 'polyline', width: 12 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x, y: 0 }, { x: x + 30, y: 0 }], ...(skew ? { skew: true } : {}), teilung: { id: 'T0', ...(alt ? { alt: { id: 'T1' } } : {}) } }] },
});

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let h: Record<string, string>;

async function run(b: ReturnType<typeof building>) {
  const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b }).expect(202);
  let job = r.body;
  for (let i = 0; i < 300 && ['queued', 'running'].includes(job.status); i++) {
    await new Promise((res) => setTimeout(res, 10));
    job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
  }
  return { first: r.body, job };
}

beforeAll(async () => {
  setFloorplanOverride(stub);
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-fallback-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000, floorplanJobsPerHour: 1000 }, { seed: true });
  app = createApp(ctx);
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'PRO', credits_license = 500 WHERE id = ?").run(userId);
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  h = { Authorization: `Bearer ${login.body.accessToken as string}` };
});

afterAll(() => {
  closeContext(ctx);
  setFloorplanOverride(undefined);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Rückfallkette Lärmseite → Ersatzteilung', () => {
  it('schiefe Ecke mit Lärmseite ohne Grundriss: dieselbe Teilung ohne Lärmangaben', async () => {
    calls = [];
    okKeys = new Set(['T0']);
    const { job } = await run(building('q1', 0, true, true));
    expect(calls).toEqual(['T0+L', 'T0']);
    expect(job.status).toBe('done');
    expect(job.blocks[0].status).toBe('done');
    expect(job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T0']);
  });

  it('Reihenfolge: Teilung mit/ohne Lärm, dann Ersatzteilung mit/ohne Lärm; mit Lärm gefundene Ersatzteilung bleibt', async () => {
    calls = [];
    okKeys = new Set(['T1+L', 'T1']);
    const a = await run(building('q2', 100, true, true));
    expect(calls).toEqual(['T0+L', 'T0', 'T1+L']);
    expect(a.job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T1+L']);
    calls = [];
    okKeys = new Set(['T1']);
    const b = await run(building('q3', 200, true, true));
    expect(calls).toEqual(['T0+L', 'T0', 'T1+L', 'T1']);
    expect(b.job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T1']);
  });

  it('zweiter Auftrag: ganze Kette aus dem Cache, kein Rechenlauf, keine Credits', async () => {
    calls = [];
    const { first } = await run(building('q3', 200, true, true));
    expect(calls).toEqual([]);
    expect(first.status).toBe('done');
    expect(first.cost).toBe(0);
    expect(first.blocks[0].status).toBe('cached');
    expect(first.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T1']);
  });

  it('Cache nur teilweise: Kette läuft im Rechenlauf weiter', async () => {
    // T0+L und T0 an x = 300 noch nicht gerechnet, T1 erst recht nicht
    calls = [];
    okKeys = new Set();
    await run(building('q4', 300, true, false));
    expect(calls).toEqual(['T0+L', 'T0']);
    // gleicher Block mit Ersatzteilung: T0+L/T0 aus dem Cache, T1+L und T1 gerechnet
    calls = [];
    okKeys = new Set(['T1']);
    const { first, job } = await run(building('q4', 300, true, true));
    expect(['queued', 'running']).toContain(first.status);
    expect(calls).toEqual(['T1+L', 'T1']);
    expect(job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T1']);
  });

  it('ohne Lärmseite (gerade Ecke) kein Rückfall ohne Lärm; ohne jede Variante endet die Kette', async () => {
    calls = [];
    okKeys = new Set();
    const { job } = await run(building('q5', 400, false, true));
    expect(calls).toEqual(['T0', 'T1']);
    expect(job.blocks[0].status).toBe('done');
    expect(job.blocks[0].plan.variants).toEqual([]);
  });

  // Zusammenführung mit dem Zweig Laubengang (15.11.2026): ein Plan ohne regelkonforme Variante führt zur nächsten Ersatzteilung
  // (kein Rückfall ohne Lärmangaben – der gilt nur ohne Plan); ohne regelkonforme Stufe gilt der erste Plan mit Varianten
  it('nicht regelkonformer Plan mit Lärmseite: Ersatzteilung mit Lärm; regelkonform gefunden → ausgeliefert', async () => {
    calls = [];
    okKeys = new Set(['T0+L', 'T1+L']);
    ncKeys = new Set(['T0+L']);
    const { job } = await run(building('q6', 500, true, true));
    expect(calls).toEqual(['T0+L', 'T1+L']);
    expect(job.blocks[0].plan.variants.map((v: { key: string; conform: boolean }) => [v.key, v.conform])).toEqual([['T1+L', true]]);
    ncKeys = new Set();
  });

  it('keine Stufe regelkonform: der erste Plan mit Varianten (Lärmrückfall nur für die Stufen ohne Plan)', async () => {
    calls = [];
    okKeys = new Set(['T0+L']);
    ncKeys = new Set(['T0+L']);
    const { job } = await run(building('q7', 600, true, true));
    expect(calls).toEqual(['T0+L', 'T1+L', 'T1']);
    expect(job.blocks[0].status).toBe('done');
    expect(job.blocks[0].plan.variants.map((v: { key: string; conform: boolean }) => [v.key, v.conform])).toEqual([['T0+L', false]]);
    ncKeys = new Set();
  });
});

describe('Rückfall ohne Werte der Sonnenrechnung (UMW-B5)', () => {
  const sunny = (id: string, x: number) => {
    const b = building(id, x, false, true);
    (b.detailing.blocks[0] as Record<string, unknown>)['sideSun'] = { right: { hours21Mar: 0.5 } };
    return b;
  };

  it('Block mit Sonnenwerten ohne Grundriss: dieselbe Teilung ohne sie, dann die Ersatzteilung ohne sie', async () => {
    calls = [];
    okKeys = new Set(['T0']);
    const a = await run(sunny('s1', 700));
    expect(calls).toEqual(['T0+S', 'T0']);
    expect(a.job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T0']);
    calls = [];
    okKeys = new Set(['T1']);
    const b = await run(sunny('s2', 800));
    expect(calls).toEqual(['T0+S', 'T0', 'T1']);
    expect(b.job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T1']);
  });

  it('mit Sonnenwerten gefundener Plan bleibt (kein Rückfall)', async () => {
    calls = [];
    okKeys = new Set(['T0+S']);
    const { job } = await run(sunny('s3', 900));
    expect(calls).toEqual(['T0+S']);
    expect(job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['T0+S']);
  });
});

describe('Hauptwindrichtung (UMW-W1)', () => {
  it('windFromDeg der Anfrage erreicht die Host-Einstellungen; ungültige Werte werden abgewiesen', async () => {
    okKeys = new Set(['-']);
    const b = { id: 'w1', type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 500, y: 0 }, { x: 530, y: 0 }] }] } };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b, windFromDeg: 240 }).expect(202);
    expect(lastSettings['windFromDeg']).toBe(240);
    for (let i = 0; i < 300 && ['queued', 'running'].includes((await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h)).body.status); i++) await new Promise((res) => setTimeout(res, 10));
    await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b, windFromDeg: 400 }).expect(400);
  });
});

describe('Straßenlärm (UMW-L*)', () => {
  it('streetNoise der Anfrage erreicht die Host-Einstellungen; unbekannte Stufen werden abgewiesen', async () => {
    okKeys = new Set(['-']);
    const b = { id: 's1', type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 600, y: 0 }, { x: 630, y: 0 }] }] } };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b, streetNoise: 'very_loud' }).expect(202);
    expect(lastSettings['streetNoise']).toBe('very_loud');
    for (let i = 0; i < 300 && ['queued', 'running'].includes((await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h)).body.status); i++) await new Promise((res) => setTimeout(res, 10));
    await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: b, streetNoise: 'ohrenbetäubend' }).expect(400);
  });
});

describe('Einstellungen des Auftrags: Antwort nennt, womit gerechnet wird (Nutzer 17.11.2026)', () => {
  const bar = (id: string, x: number) => ({ id, type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x, y: 0 }, { x: x + 30, y: 0 }] }] } });
  const done = async (id: string) => {
    for (let i = 0; i < 300 && ['queued', 'running'].includes((await request(app).get(`/api/compute/floor-plans/${id}`).set(h)).body.status); i++) await new Promise((res) => setTimeout(res, 10));
  };

  it('Landesrecht, Wind und Straßenlärm von Hand stehen in der Antwort und in der Abfrage des Stands', async () => {
    okKeys = new Set(['-']);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: bar('e1', 700), state: 'BY', windFromDeg: 240, streetNoise: 'loud' }).expect(202);
    expect(r.body.settings).toEqual({ state: 'BY', windFromDeg: 240, streetNoise: 'loud', noiseSource: 'manual' });
    expect(lastSettings['state']).toBe('BY');
    await done(r.body.id);
    expect((await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h)).body.settings).toEqual(r.body.settings);
  });

  it('ohne Angaben: SächsBO, keine Windregel, Standardannahme für den Lärm', async () => {
    okKeys = new Set(['-']);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: bar('e2', 740) }).expect(202);
    expect(r.body.settings).toEqual({ state: 'SN', windFromDeg: null, streetNoise: null, noiseSource: 'default' });
    await done(r.body.id);
  });

  it('Lärmkarte hat Werte: der Straßenlärm von Hand entfällt (nur Rückfall ohne Daten), Herkunft „map“', async () => {
    okKeys = new Set(['-']);
    setFloorplanEnvironmentOverride(async () => ({ revision: 1, blocks: [{ blockIndex: 0, sideNoise: { right: { levelDbA: 68, lpb: 'IV', class: 'loud' } } }], sources: [], notes_de: [] }));
    try {
      const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: bar('e3', 780), streetNoise: 'quiet' }).expect(202);
      expect(r.body.settings).toEqual({ state: 'SN', windFromDeg: null, streetNoise: null, noiseSource: 'map' });
      expect(lastSettings['streetNoise']).toBeUndefined();
      await done(r.body.id);
    } finally {
      setFloorplanEnvironmentOverride(undefined);
    }
  });

  it('Umweltdienst antwortet ohne Lärmwerte (nur Besonnung): die Angabe von Hand gilt', async () => {
    okKeys = new Set(['-']);
    setFloorplanEnvironmentOverride(async () => ({ revision: 1, blocks: [{ blockIndex: 0, sideSun: { right: { hours21Mar: 4 } } }], sources: [], notes_de: [] }));
    try {
      const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: bar('e4', 820), streetNoise: 'moderate' }).expect(202);
      expect(r.body.settings.noiseSource).toBe('manual');
      expect(lastSettings['streetNoise']).toBe('moderate');
      await done(r.body.id);
    } finally {
      setFloorplanEnvironmentOverride(undefined);
    }
  });

  it('environmentHasNoise: nur Seiten mit Pegel, Lärmpegelbereich oder Klasse zählen', () => {
    expect(environmentHasNoise(null)).toBe(false);
    expect(environmentHasNoise({ blocks: [] })).toBe(false);
    expect(environmentHasNoise({ blocks: [{ blockIndex: 0, sideSun: { left: { hours21Mar: 2 } } }] })).toBe(false);
    expect(environmentHasNoise({ blocks: [{ blockIndex: 0, sideNoise: { left: { source_de: 'ohne Wert' } } }] })).toBe(false);
    expect(environmentHasNoise({ blocks: [{ blockIndex: 0, sideNoise: { left: { lpb: 'III' } } }] })).toBe(true);
  });
});
