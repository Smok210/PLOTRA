// Arbeitsmodi Stufe 3 (Dok. 61 §5.3/5.5): Generator-Ziele je Variante (Speichern, Migration, Übernahme in neue Varianten,
// Zusammenfassung für die Projektübersicht) und Arbeitsmodus im Kontext des Assistenten
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { contextNote, workModeLine } from '../src/lib/agent/agent.js';
import { getEvaluation, insertEvaluation, insertProject } from '../src/lib/domain.js';
import { parseGeneratorTargets, scenarioTargetSummary, upsertZoneTargets } from '../src/lib/generatorTargets.js';
import { getProject } from '../src/lib/permissions.js';
import { scenarioFigures } from '../src/lib/projectFigures.js';

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-modes3-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 },
    { seed: false },
  );
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let n = 0;
async function signup(extra: Record<string, unknown> = {}) {
  const email = `mode3-${++n}-${Date.now()}@example.com`;
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'super-secret-pass', firstName: 'Erika', lastName: 'Muster', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false, ...extra })
    .expect(200);
  const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email) && l.includes('confirmation'));
  spy.mockRestore();
  const code = /(\d{6})$/.exec(line ?? '')?.[1];
  const res = await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(200);
  const id = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  return { email, id, token: res.body.accessToken as string };
}

/** generative Zone 100 × 50 m (5.000 m²) */
const zone = (id: string, w = 100, h = 50) => ({
  id,
  type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  properties: { type: 'generative-zone', isVisible: true, isLocked: false },
});

async function projectWithScenario(userId: string, objects: unknown[]) {
  const p = insertProject(ctx, { creatorId: userId, contextBounds: [13.73, 51.06, 13.74, 51.07], contextStatus: 'READY' });
  const ev = insertEvaluation(ctx, { projectId: p.id, creatorId: userId, name: 'Scenario 1', plotraObjects: objects, referencePoint: [13.735, 51.065], config: {} });
  return { projectId: p.id, evaluationId: ev.id };
}

describe('generator targets: summary for the project overview', () => {
  it('area-weighted FAR, GRZ range and mix like siteTargets of the app', () => {
    const t = upsertZoneTargets(null, 'a', { inputs: { targetFloorAreaRatio: 2, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 5, targetParkingRatio: 1, targetUnitDistribution: { targetDistribution: [{ name: '2-bed', percentage: 60 }, { name: '3-bed', percentage: 40 }] } } }, 'now');
    const s = scenarioTargetSummary([zone('a'), zone('b', 50, 100)], t)!;
    // a: 5.000 m² GFZ 2 · b: 5.000 m² Grundwerte (GFZ 3, 5–12 Geschosse)
    expect(s.area).toBe(10000);
    expect(s.far).toBeCloseTo(2.5);
    expect(s.scrMin).toBeCloseTo((2 / 5 + 3 / 12) / 2);
    expect(s.scrMax).toBeCloseTo((2 / 4 + 3 / 5) / 2);
    expect(s.storedShare).toBeCloseTo(0.5);
    expect(s.mix).toEqual({ '2-bed': 60, '3-bed': 40 });
  });
  it('no generative zone → null; hidden zones do not count', () => {
    expect(scenarioTargetSummary([], null)).toBeNull();
    expect(scenarioTargetSummary([{ ...zone('a'), properties: { type: 'generative-zone', isVisible: false } }], null)).toBeNull();
  });
});

describe('project overview: SCR/FAR against the target', () => {
  const RAW = { areas: { siteArea: 5000, grossFloorArea: 5300, footprintArea: 1500, roadArea: 300, parkingArea: 200 }, ratios: { floorAreaRatio: 1.06, siteCoverageRatio: 0.3 }, quantities: { numberOfUnits: 0 } };
  const ev = (targets: unknown) => ({ id: 'e', name: 'V', updated_at: 'x', statistics: '[]', statistics_raw: JSON.stringify(RAW), plotra_objects: JSON.stringify([zone('a')]), generator_targets: targets === null ? null : JSON.stringify(targets) });
  it('stored targets → target FAR and SCR range; open space without traffic and parking', () => {
    const f = scenarioFigures(ev({ zones: { a: { inputs: { targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6 } } } }));
    expect(f.target).toEqual({ far: 3, scrMin: 0.5, scrMax: 0.75 });
    expect(f.openArea).toBe(3000);
  });
  it('no stored targets → null (defaults are no target)', () => {
    expect(scenarioFigures(ev(null)).target).toBeNull();
  });
});

describe('PUT /api/evaluation/:id/generator-targets', () => {
  it('stores a zone, exposes generatorTargets, keeps the checksum, migrates without overwriting', async () => {
    const u = await signup();
    const { projectId, evaluationId } = await projectWithScenario(u.id, [zone('z1'), zone('z2')]);
    const before = getEvaluation(ctx, evaluationId)!;

    await request(app)
      .put(`/api/evaluation/${evaluationId}/generator-targets`)
      .set(bearer(u.token))
      .send({ zoneId: 'z1', inputs: { targetFloorAreaRatio: 1.4, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 5 }, preset: 'density:medium' })
      .expect(200);
    const after = getEvaluation(ctx, evaluationId)!;
    expect(after.checksum).toBe(before.checksum);
    expect(after.version).toBe(before.version);

    const got = await request(app).get(`/api/evaluation/${evaluationId}`).set(bearer(u.token)).expect(200);
    expect(got.body.generatorTargets.zones.z1.inputs.targetFloorAreaRatio).toBe(1.4);
    expect(got.body.generatorTargets.zones.z1.preset).toBe('density:medium');

    // Migration aus dem Browser: vorhandene Server-Ziele gewinnen, fehlende Zonen kommen dazu
    const mig = await request(app)
      .put(`/api/evaluation/${evaluationId}/generator-targets`)
      .set(bearer(u.token))
      .send({ zones: { z1: { inputs: { targetFloorAreaRatio: 9 } }, z2: { inputs: { targetFloorAreaRatio: 2.2 } } } })
      .expect(200);
    expect(mig.body.generatorTargets.zones.z1.inputs.targetFloorAreaRatio).toBe(1.4);
    expect(mig.body.generatorTargets.zones.z2.inputs.targetFloorAreaRatio).toBe(2.2);

    // Zusammenfassung aus der Zeile (für projectFigures.ts)
    const row = getEvaluation(ctx, evaluationId)!;
    const s = scenarioTargetSummary(JSON.parse(row.plotra_objects), parseGeneratorTargets(row.generator_targets))!;
    expect(s.far).toBeCloseTo((1.4 + 2.2) / 2);

    // weitere Variante auf demselben Grundstück und Kopie übernehmen die Ziele
    const next = await request(app).post('/api/evaluation/new').set(bearer(u.token)).send({ projectId, fromEvaluationId: evaluationId }).expect(200);
    expect(next.body.generatorTargets.zones.z2.inputs.targetFloorAreaRatio).toBe(2.2);
    const copy = await request(app).post(`/api/evaluation/duplicate/${evaluationId}`).set(bearer(u.token)).expect(200);
    expect(copy.body.generatorTargets.zones.z1.inputs.targetFloorAreaRatio).toBe(1.4);

    // entfernen
    const del = await request(app).put(`/api/evaluation/${evaluationId}/generator-targets`).set(bearer(u.token)).send({ zoneId: 'z1', inputs: null }).expect(200);
    expect(del.body.generatorTargets.zones.z1).toBeUndefined();
  });

  it('new scenarios start without targets; strangers may not write', async () => {
    const u = await signup();
    const other = await signup();
    const { evaluationId } = await projectWithScenario(u.id, [zone('z1')]);
    const got = await request(app).get(`/api/evaluation/${evaluationId}`).set(bearer(u.token)).expect(200);
    expect(got.body.generatorTargets).toBeNull();
    const res = await request(app).put(`/api/evaluation/${evaluationId}/generator-targets`).set(bearer(other.token)).send({ zoneId: 'z1', inputs: {} });
    expect(res.status).toBeGreaterThanOrEqual(400);
    await request(app).put(`/api/evaluation/${evaluationId}/generator-targets`).set(bearer(u.token)).send({ zoneId: 'z1' }).expect(400);
  });
});

describe('assistant: work mode in the context', () => {
  it('vocabulary per mode', () => {
    expect(workModeLine('development')).toMatch(/WoFlV/);
    expect(workModeLine('design')).toMatch(/DIN 277/);
    expect(workModeLine('urban')).toMatch(/WE\/ha/);
    expect(workModeLine('review')).toMatch(/§ 36a BauGB/);
    expect(workModeLine('review')).toMatch(/never state whether a deviation is permissible/);
  });
  it('each user turn names the effective mode of the project (project mode, else the creator’s)', async () => {
    const u = await signup();
    ctx.db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify({ mode: 'urban' }), u.id);
    const { projectId } = await projectWithScenario(u.id, []);
    const project = getProject(ctx, projectId)!;
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as never;
    const base = { ctx, llm: null as never, user, evaluationId: null, selection: [], mode: 'read-only' as const, lang: 'de', messageId: 'm', send: () => {} };
    const access = { project, role: null, permissions: [], isCreator: true };
    expect(contextNote({ ...base, access })).toMatch(/Work mode: urban design/);
    // Modus am Projekt überschreibt den des Erstellers
    ctx.db.prepare("UPDATE projects SET mode = 'development' WHERE id = ?").run(projectId);
    expect(contextNote({ ...base, access: { ...access, project: getProject(ctx, projectId)! } })).toMatch(/Work mode: development/);
  });
});
