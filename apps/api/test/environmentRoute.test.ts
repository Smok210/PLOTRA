/**
 * Umweltdaten für die App (POST /api/compute/environment, Dok. 49 Paket U4): Rechte wie Grundrisse, ohne Credits,
 * abgeschaltet ohne Abfrage, eingespielte Werte (nie Live-Dienste), Fehler und Zeitgrenze ohne Abbruch.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import type { SiteEnvironment } from '../src/lib/environment/index.js';
import { setEnvironmentSourceOverride } from '../src/routes/environment.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

const building = {
  id: 'b1',
  type: 'building',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }] },
};

/** eingespielte Antwort im Format des Vertrags (apps/api/src/lib/environment/types.ts) */
const FIXTURE: SiteEnvironment = {
  revision: 1,
  blocks: [
    {
      blockIndex: 0,
      sideNoise: { right: { levelDbA: 71, lpb: 'V', class: 'very_loud', source_de: 'Lärmkarte Straße 2022' }, left: { class: 'quiet', source_de: 'Eigenabschirmung' } },
      sideSun: { left: { hours21Mar: 7.5, hours17Jan: 3, vscPct: 31 }, right: { hours21Mar: 0.5 } },
    },
  ],
  hazards: { floodHQextrem: true, radon: { precautionArea: false, potential: 22 }, sources_de: ['BfG HWRM-RL 2019'] },
  sources: [{ id: 'uba-road', name_de: 'UBA Lärmkartierung 2022, Straße', attribution: '© Umweltbundesamt, dl-de/by-2-0', ok: true }],
  notes_de: ['orientierend, ersetzt kein Gutachten'],
};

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

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-env-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

afterEach(() => setEnvironmentSourceOverride(undefined));

describe('POST /api/compute/environment', () => {
  it('ohne Anmeldung 401, ohne Pro-Tarif 461, fremdes Projekt 404', async () => {
    await request(app).post('/api/compute/environment').send({ projectId, building }).expect(401);
    const h = await token();
    setPlan('FREE');
    const r = await request(app).post('/api/compute/environment').set(h).send({ projectId, building }).expect(461);
    expect(r.body.reason ?? r.body.details?.reason ?? JSON.stringify(r.body)).toContain('PLAN_REQUIRED');
    setPlan('PRO');
    await request(app).post('/api/compute/environment').set(h).send({ projectId: 'a'.repeat(24), building }).expect(404);
  });

  it('Gebäude ohne detaillierte Blöcke: 400', async () => {
    const h = await token();
    setPlan('PRO');
    await request(app).post('/api/compute/environment').set(h).send({ projectId, building: { ...building, detailing: { type: 'volume', height: 10 } } }).expect(400);
  });

  it('abgeschaltet (cfg.environmentData, in Tests aus): enabled false, keine Werte', async () => {
    const h = await token();
    setPlan('PRO');
    const r = await request(app).post('/api/compute/environment').set(h).send({ projectId, building }).expect(200);
    expect(r.body).toEqual({ enabled: false, environment: null, timedOut: false });
  });

  it('eingespielte Werte kommen unverändert an, ohne Credits', async () => {
    const h = await token();
    setPlan('PRO', 50);
    let seen: Record<string, unknown> | null = null;
    setEnvironmentSourceOverride(async (_c, p, b) => {
      seen = b;
      expect(p.id).toBe(projectId);
      return FIXTURE;
    });
    const r = await request(app).post('/api/compute/environment').set(h).send({ projectId, building }).expect(200);
    expect(r.body.enabled).toBe(true);
    expect(r.body.timedOut).toBe(false);
    expect(r.body.environment).toEqual(FIXTURE);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(seen).toEqual(building);
    expect(credits()).toBe(50);
  });

  it('Fehler eines Anbieters: kein 500, environment null (Rückfall auf die bisherigen Annahmen)', async () => {
    const h = await token();
    setPlan('PRO');
    setEnvironmentSourceOverride(async () => {
      throw new Error('Dienst nicht erreichbar');
    });
    const r = await request(app).post('/api/compute/environment').set(h).send({ projectId, building }).expect(200);
    expect(r.body).toEqual({ enabled: true, environment: null, timedOut: false });
  });
});
