// Eigener Bodenrichtwert im Projekt (Dok. 128 §C1): ersetzt den aktuellen Wert beim Lesen, die gespeicherte Analyse bleibt amtlich.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { SITE_REVISION, sitePoint } from '../src/lib/site/index.js';
import { applyManualLandValue, borisDViewUrl, landValueFromBorisD, parseManualLandValue } from '../src/lib/site/landValue.js';
import { parseEsriXml } from '../src/lib/site/featureInfo.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'test-password-123';

describe('eigener Bodenrichtwert – Bausteine', () => {
  it('Eingabe prüfen: Komma, Grenzen, Felder kürzen', () => {
    expect(parseManualLandValue({ value: '1.250,5', stand: ' 01.01.2026 ', source: 'BORIS-Bayern' }, 'Demo')).toMatchObject({ value: 1250.5, stand: '01.01.2026', source: 'BORIS-Bayern', enteredBy: 'Demo' });
    expect(parseManualLandValue({ value: 0 })).toBeNull();
    expect(parseManualLandValue({ value: 'abc' })).toBeNull();
    expect(parseManualLandValue({ value: 300_000 })).toBeNull();
  });

  it('ersetzt den aktuellen Wert, der amtliche bleibt als official; Portal-Link bleibt', () => {
    const m = parseManualLandValue({ value: 900, stand: '01.01.2026' })!;
    const none = applyManualLandValue({ series: [], source: { id: 'boris-by', name: 'BORIS-Bayern', attribution: '', license: '' }, unavailable: true, portal: { name: 'BORIS-Bayern', url: 'https://www.boris-bayern.de/' } }, m)!;
    expect(none).toMatchObject({ current: { value: 900, year: 2026 }, unavailable: false, portal: { name: 'BORIS-Bayern' }, source: { id: 'manual' }, series: [{ year: 2026, value: 900 }] });
    expect(none.official).toBeUndefined();
    const off = applyManualLandValue({ current: { value: 700, year: 2026, stand: '01.01.2026' }, series: [{ year: 2024, value: 650 }, { year: 2026, value: 700 }], source: { id: 'boris-ni', name: 'BORIS NI', attribution: '', license: '' } }, m)!;
    expect(off).toMatchObject({ current: { value: 900 }, official: { value: 700 }, series: [{ year: 2024 }, { year: 2026, value: 700 }] });
  });

  it('BORIS-D (Rheinland-Pfalz): BRM-3.0.1-Felder', () => {
    const f = parseEsriXml('<FeatureInfoResponse><FIELDS Nutzungsart="1240" beitragsrechtlicherZustand="1000" BodenrichtwertNummer="1012" Bodenrichtwert="8045" Entwicklungszustand="1000" Gemeindesname="Mainz" Stichtag="2026-01-01" wertrelevanteGeschossflaechenzahl=""/><FIELDS OBJECTID="15" GEN="Rheinland-Pfalz"/></FeatureInfoResponse>')!;
    expect(landValueFromBorisD(f[0]!)).toMatchObject({ value: 8045, stand: '01.01.2026', development: 'Baureifes Land', contribution: 'beitragsfrei', zone: '1012' });
    expect(landValueFromBorisD(f[1]!)).toBeNull();
    expect(borisDViewUrl([8.27, 49.999])).toBe('https://www.bodenrichtwerte-boris.de/boris-d/?lang=de&center=8.270000,49.999000,4326&lod=16');
  });
});

describe('eigener Bodenrichtwert – Schnittstelle', () => {
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let token: string;
  let projectId: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-lv-manual-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    token = (await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200)).body.accessToken;
    projectId = (await request(app).get('/api/project').set(auth()).expect(200)).body[0]._id;
    const row = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ?').get(projectId) as Parameters<typeof sitePoint>[0];
    const at = sitePoint(row)!;
    const analysis = { revision: SITE_REVISION, at, computedAt: new Date().toISOString(), landValues: { current: { value: 500, year: 2026, stand: '01.01.2026' }, series: [{ year: 2026, value: 500 }], source: { id: 'boris-sn', name: 'BORIS Sachsen', attribution: '', license: '' } }, failed: [], sources: [] };
    ctx.db.prepare('INSERT INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?)').run(projectId, SITE_REVISION, JSON.stringify(at), JSON.stringify(analysis), new Date().toISOString());
  });

  afterAll(() => {
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  it('PUT setzt, GET liefert den eigenen Wert, gespeichert bleibt der amtliche; DELETE stellt ihn wieder her', async () => {
    await request(app).put(`/api/site-analysis/${projectId}/land-value`).set(auth()).send({ value: 'x' }).expect(400);
    const put = (await request(app).put(`/api/site-analysis/${projectId}/land-value`).set(auth()).send({ value: 640, stand: '01.01.2026', source: 'Gutachten' }).expect(200)).body;
    expect(put.analysis.landValues).toMatchObject({ current: { value: 640 }, official: { value: 500 }, manual: { source: 'Gutachten' } });
    const got = (await request(app).get(`/api/site-analysis/${projectId}`).set(auth()).expect(200)).body;
    expect(got.analysis.landValues.current.value).toBe(640);
    const stored = JSON.parse((ctx.db.prepare('SELECT data FROM site_analysis WHERE project_id = ?').get(projectId) as { data: string }).data);
    expect(stored.landValues.current.value).toBe(500);
    const del = (await request(app).delete(`/api/site-analysis/${projectId}/land-value`).set(auth()).expect(200)).body;
    expect(del.analysis.landValues.current.value).toBe(500);
    expect(del.analysis.landValues.manual).toBeUndefined();
  });
});
