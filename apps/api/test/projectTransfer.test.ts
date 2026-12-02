// Projekt-Übertragung (Nutzer 02.12.2026): Export mit Anmeldung oder lesendem API-Schlüssel, Import als neues Projekt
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
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-transfer-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, loginPer15Min: 1e6 }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Projekt-Export und -Import', () => {
  it('holt ein Projekt per lesendem Schlüssel und spielt es als neues Projekt ein', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const token = login.body.accessToken as string;
    const projectId = (ctx.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string }).id;
    const scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ?').get(projectId) as { id: string }).id;
    ctx.db
      .prepare(`INSERT INTO floorplan_edits (project_id, scenario_id, building_id, block_index, variant_key, base, base_hash, ops, created_at, updated_at, updated_by)
                VALUES (?, ?, 'b1', 0, 'v', '{"a":1}', 'x', '[]', '2026-12-02', '2026-12-02', 'someone')`)
      .run(projectId, scenarioId);

    const key = (await request(app).post('/api/api-key').set(auth(token)).send({ name: 'lokal', canWrite: false }).expect(201)).body.key as string;
    // ohne Zugang kein Export; mit Schlüssel: Liste und Export, ohne Nutzer-Ids
    await request(app).get(`/api/project-export/${projectId}`).expect(401);
    await request(app).get(`/api/project-export/${projectId}`).set(auth('hk_falsch')).expect(401);
    const list = (await request(app).get('/api/project-export').set(auth(key)).expect(200)).body as { id: string }[];
    expect(list.map((p) => p.id)).toContain(projectId);
    const bundle = (await request(app).get(`/api/project-export/${projectId}`).set(auth(key)).expect(200)).body;
    expect(bundle.format).toBe('plotra-project');
    expect(bundle.evaluations).toHaveLength(1);
    expect(bundle.floorplanEdits).toHaveLength(1);
    expect(JSON.stringify(bundle)).not.toContain('creator_id');
    expect(JSON.stringify(bundle)).not.toContain('someone');
    // der Schlüssel taugt nicht für andere Routen und nicht zum Import
    await request(app).get(`/api/project/${projectId}`).set(auth(key)).expect(401);
    await request(app).post('/api/project-import').set(auth(key)).send(bundle).expect(401);

    const imp = (await request(app).post('/api/project-import').set(auth(token)).send(bundle).expect(201)).body;
    expect(imp.projectId).not.toBe(projectId);
    expect(imp.evaluations).toBe(1);
    expect(imp.floorplanEdits).toBe(1);
    const p = (await request(app).get(`/api/project/${imp.projectId}`).set(auth(token)).expect(200)).body;
    expect(p.name).toBe('Demo Dresden');
    const edit = ctx.db.prepare('SELECT * FROM floorplan_edits WHERE project_id = ?').get(imp.projectId) as { scenario_id: string; base_hash: string };
    expect(edit.scenario_id).not.toBe(scenarioId);
    expect(edit.base_hash).toMatch(/^[0-9a-f]{64}$/);

    // gesperrter Schlüssel und fremde Exporte
    const keyId = (await request(app).get('/api/api-key').set(auth(token)).expect(200)).body[0].apiKeyId;
    await request(app).delete(`/api/api-key/${keyId}`).set(auth(token)).expect(200);
    await request(app).get('/api/project-export').set(auth(key)).expect(401);
  });

  it('lehnt fremde Dateien und Spalten ab', async () => {
    const token = (await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200)).body.accessToken as string;
    await request(app).post('/api/project-import').set(auth(token)).send({ format: 'x' }).expect(400);
    const bad = { format: 'plotra-project', version: 1, project: { name: 'X', context_bounds: '[0,0,1,1]', 'name) VALUES (1); --': 1 }, evaluations: [] };
    const r = (await request(app).post('/api/project-import').set(auth(token)).send(bad).expect(201)).body;
    expect((ctx.db.prepare('SELECT name FROM projects WHERE id = ?').get(r.projectId) as { name: string }).name).toBe('X');
    await request(app).post('/api/project-import').set(auth(token)).send({ ...bad, project: { name: { x: 1 }, context_bounds: '[0,0,1,1]' } }).expect(400);
  });
});
