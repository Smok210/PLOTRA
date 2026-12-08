/**
 * Grundriss-Bearbeitungen im Lebenslauf einer Variante (Autonomlauf 17.11.2026): mitkopieren beim Kopieren, aufräumen entfernter
 * Gebäude beim Speichern und beim Löschen der Variante, nur lesend über den Freigabe-Link.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { buildingIdsOf } from '../src/lib/planEditsLifecycle.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let scenarioId: string;
let auth: { Authorization: string };

const base = { key: 'v1', units: [], model: [] };
const url = (b: string, s = scenarioId) => `/api/projects/${projectId}/plan-edits/${s}/${b}/0`;
const count = (s: string) => (ctx.db.prepare('SELECT COUNT(*) AS n FROM floorplan_edits WHERE scenario_id = ?').get(s) as { n: number }).n;
const buildings = (s: string) => (ctx.db.prepare('SELECT building_id FROM floorplan_edits WHERE scenario_id = ? ORDER BY building_id').all(s) as { building_id: string }[]).map((x) => x.building_id);

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-planedit-life-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6 }, { seed: true });
  app = createApp(ctx);
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT id FROM projects WHERE creator_id = ? LIMIT 1').get(userId) as { id: string }).id;
  scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
  const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  auth = { Authorization: `Bearer ${res.body.accessToken as string}` };
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});
beforeEach(() => ctx.db.prepare('DELETE FROM floorplan_edits').run());

async function scenario() {
  const ev = (await request(app).get(`/api/evaluation/${scenarioId}`).set(auth).expect(200)).body;
  return ev as { _id: string; plotraObjects: unknown[]; config: Record<string, unknown> };
}

describe('buildingIdsOf', () => {
  it('findet Gebäude auch verschachtelt', () => {
    expect([...buildingIdsOf([{ type: 'zone', id: 'z', children: [{ type: 'building', id: 'b2' }] }, { type: 'building', id: 'b1' }])].sort()).toEqual(['b1', 'b2']);
    expect(buildingIdsOf(null).size).toBe(0);
  });
});

describe('Lebenslauf der Bearbeitungen', () => {
  it('Speichern behält Bearbeitungen entfernter Gebäude (Rückgängig); Kopieren nimmt nur vorhandene mit; Löschen räumt auf', async () => {
    const ev = await scenario();
    const ids = [...buildingIdsOf(ev.plotraObjects)];
    // eigenes Gebäude-Objekt, falls die Demo keine Gebäude hat
    const objects = ids.length ? ev.plotraObjects : [...ev.plotraObjects, { type: 'building', id: 'bKeep' }];
    const keep = ids[0] ?? 'bKeep';
    await request(app).put(url(keep)).set(auth).send({ variantKey: 'v1', base, ops: [] }).expect(200);
    await request(app).put(url('bGone')).set(auth).send({ variantKey: 'v1', base, ops: [] }).expect(200);
    expect(count(scenarioId)).toBe(2);

    const globalInputs = { blockPlanConfig: {}, parkingConfig: {}, ...(ev.config ?? {}) };
    await request(app).patch(`/api/evaluation/${scenarioId}`).set(auth).send({ plotraObjects: objects, globalInputs }).expect(200);
    // Autosave nach „Gebäude löschen“ darf nichts endgültig entfernen: das Gebäude kann per Rückgängig zurückkommen (Review 17.11.)
    expect(buildings(scenarioId)).toEqual([keep, 'bGone'].sort());

    const copy = await request(app).post(`/api/evaluation/duplicate/${scenarioId}`).set(auth).expect(200);
    expect(buildings(copy.body._id)).toEqual([keep, 'bGone'].sort());
    const copy2 = await request(app).patch(`/api/evaluation/${scenarioId}`).set(auth).send({ plotraObjects: objects, globalInputs, duplicate: true }).expect(200);
    expect(buildings(copy2.body._id)).toEqual([keep]);

    await request(app).delete(`/api/evaluation/${copy.body._id}`).set(auth).expect(200);
    expect(count(copy.body._id)).toBe(0);
    expect(count(scenarioId)).toBe(2);
  });

  it('Freigabe-Link liefert die Bearbeitungen mit Ausgangsfassung, nur für die freigegebene Variante', async () => {
    await request(app).put(url('b1')).set(auth).send({ variantKey: 'v1', base, ops: [{ op: 'room.rename', id: 'r1', label: 'Arbeiten' }] }).expect(200);
    const link = await request(app).post('/api/share-link').set(auth).send({ projectId, expiresInDays: 7, evaluationId: scenarioId }).expect(201);
    const tok = new URL(link.body.url).searchParams.get('token')!;
    const res = await request(app).get(`/api/shared/project/evaluation/${scenarioId}/plan-edits`).query({ token: tok }).expect(200);
    expect(res.body.edits).toHaveLength(1);
    expect(res.body.edits[0].edit).toMatchObject({ buildingId: 'b1', ops: [{ op: 'room.rename', label: 'Arbeiten' }] });
    expect(res.body.edits[0].base).toEqual(base);
    await request(app).get(`/api/shared/project/evaluation/${scenarioId}/plan-edits`).query({ token: 'falsch' }).expect(404);
    await request(app).get('/api/shared/project/evaluation/000000000000000000000000/plan-edits').query({ token: tok }).expect(404);
  });
});
