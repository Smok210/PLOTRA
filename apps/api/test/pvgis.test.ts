/**
 * PV-Ertrag aus PVGIS (lib/environment/pvgis.ts, Dok. 129 S2): Rundung, Ausrichtung nach PVGIS-Konvention, Zwischenspeicher und
 * Antwort der Auskunft POST /api/environment/solar-yield/:projectId. Antworten eingespielt – nie ein Abruf nach außen.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { pvYields, pvgisAspect, roundOrientation, setPvgisFetchOverride } from '../src/lib/environment/pvgis.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
const answer = (ey: number) => ({ outputs: { totals: { fixed: { E_y: ey } }, monthly: { fixed: Array.from({ length: 12 }, (_, i) => ({ E_m: ey / 12 + i })) } } });

describe('Rundung und Ausrichtung', () => {
  it('Neigung 5°, Azimut 15°, flach immer Süd', () => {
    expect(roundOrientation({ tilt: 32, azimuth: 187 })).toEqual({ tilt: 30, azimuth: 180 });
    expect(roundOrientation({ tilt: 1, azimuth: 77 })).toEqual({ tilt: 0, azimuth: 180 });
    expect(roundOrientation({ tilt: 40, azimuth: 359 })).toEqual({ tilt: 40, azimuth: 0 });
  });
  it('PVGIS: Süd 0, West 90, Ost −90, Nord 180', () => {
    expect(pvgisAspect(180)).toBe(0);
    expect(pvgisAspect(270)).toBe(90);
    expect(pvgisAspect(90)).toBe(-90);
    expect(pvgisAspect(0)).toBe(180);
  });
});

describe('POST /api/environment/solar-yield/:projectId', () => {
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let projectId: string;
  let h: Record<string, string>;
  const urls: string[] = [];

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-pvgis-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
    app = createApp(ctx);
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    setPvgisFetchOverride(async (url) => {
      urls.push(url);
      const aspect = Number(new URL(url).searchParams.get('aspect'));
      return { ok: true, json: async () => answer(aspect === 0 ? 1050 : 900) };
    });
  });

  afterAll(() => {
    setPvgisFetchOverride(undefined);
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  it('ohne Umweltdienste (Tests): nur Gespeichertes, unvollständig', async () => {
    const r = await request(app).post(`/api/environment/solar-yield/${projectId}`).set(h).send({ orientations: [{ tilt: 30, azimuth: 180 }] }).expect(200);
    expect(r.body).toMatchObject({ source: 'pvgis', complete: false, yields: [] });
    expect(urls).toHaveLength(0);
  });

  it('live: gerundet, ohne Doppelte, danach aus dem Zwischenspeicher', async () => {
    const out = await pvYields(ctx, 52.52, 13.4, [{ tilt: 31, azimuth: 182 }, { tilt: 29, azimuth: 178 }, { tilt: 10, azimuth: 90 }], true);
    expect(out.complete).toBe(true);
    expect(out.yields.map((y) => [y.tilt, y.azimuth, y.kwhPerKwp]).sort()).toEqual([[10, 90, 900], [30, 180, 1050]]);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('lat=52.52&lon=13.40');
    const again = await pvYields(ctx, 52.52, 13.4, [{ tilt: 30, azimuth: 180 }], false);
    expect(again.yields[0]!.kwhPerKwp).toBe(1050);
    expect(again.yields[0]!.monthly).toHaveLength(12);
    expect(urls).toHaveLength(2);
  });

  it('kaputte Antwort: Ausrichtung fehlt, nichts gespeichert', async () => {
    setPvgisFetchOverride(async () => ({ ok: true, json: async () => ({ outputs: {} }) }));
    const out = await pvYields(ctx, 50, 10, [{ tilt: 30, azimuth: 180 }], true);
    expect(out).toEqual({ yields: [], complete: false });
  });

  it('ohne Anmeldung 401, falsche Werte 400', async () => {
    await request(app).post(`/api/environment/solar-yield/${projectId}`).send({ orientations: [] }).expect(401);
    await request(app).post(`/api/environment/solar-yield/${projectId}`).set(h).send({ orientations: [{ tilt: 120, azimuth: 0 }] }).expect(400);
  });
});
