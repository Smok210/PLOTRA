import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { setEngineOverride } from '../src/engine.js';
import { signJwt } from '../src/lib/auth.js';
import { freeCreditPeriod, getCredits } from '../src/lib/credits.js';
import { encodePng } from '../src/lib/png.js';
import { resetRenderGuard } from '../src/lib/renderGuard.js';
import { DEMO_EMAIL } from '../src/seed.js';
import { attachSocket } from '../src/socket.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-api-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
  app = createApp(ctx);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

afterEach(() => {
  setEngineOverride(undefined);
  ctx.llm = undefined;
});

/* ---------------- helpers ---------------- */

async function loginAs(email: string, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password }).expect(200);
  return { agent, token: res.body.accessToken as string, res };
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

function decodeJwt(t: string) {
  return JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString('utf8'));
}

let signupCounter = 0;
async function signupAndLogin() {
  const email = `user${++signupCounter}-${Date.now()}@example.com`;
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  await request(app)
    .post('/api/auth/signup')
    .send({
      email,
      password: 'super-secret-pass',
      firstName: 'Erika',
      lastName: 'Muster',
      country: 'Germany',
      agreedToTermsAndPrivacyPolicy: true,
      addToNewsletter: false,
      partnerOptIn: false,
    })
    .expect(200);
  const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email) && l.includes('confirmation'));
  spy.mockRestore();
  const code = /(\d{6})$/.exec(line ?? '')?.[1];
  expect(code).toMatch(/^\d{6}$/);
  const agent = request.agent(app);
  const res = await agent.patch('/api/auth/confirm-email').send({ email, code }).expect(200);
  return { email, agent, token: res.body.accessToken as string };
}

async function demoScenario(token: string) {
  const projects = await request(app).get('/api/project').set(bearer(token)).expect(200);
  const projectId = projects.body[0]._id as string;
  const list = await request(app).get(`/api/evaluation/list/${projectId}`).set(bearer(token)).expect(200);
  const ev = await request(app).get(`/api/evaluation/${list.body[0]._id}`).set(bearer(token)).expect(200);
  return { projectId, evaluation: ev.body };
}

async function ownScenario(token: string) {
  const created = await request(app).post('/api/project').set(bearer(token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
  let project = created.body;
  for (let i = 0; i < 100 && project.numberOfEvaluations < 1; i++) {
    await new Promise((r) => setTimeout(r, 20));
    project = (await request(app).get(`/api/project/${created.body._id}`).set(bearer(token)).expect(200)).body;
  }
  return demoScenario(token);
}

const tinyPng = () => encodePng(2, 2, Buffer.alloc(16, 200)).toString('base64');

/* ---------------- auth ---------------- */

describe('auth', () => {
  it('signup → confirm → login → validate-session, JWT claims and refresh cookie', async () => {
    const v = await request(app).post('/api/auth/validate-email').send({ email: 'nobody@example.com' }).expect(200);
    expect(v.body.exists).toBe(false);

    const email = `flow-${Date.now()}@example.com`;
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'short', firstName: 'A', lastName: 'B', country: 'DE', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false })
      .expect(400)
      .expect((r) => expect(r.body.message).toContain('Password must contain at least 10 characters'));
    await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'long-enough-pw', firstName: 'A', lastName: 'B', country: 'DE', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false })
      .expect(200);
    const code = /(\d{6})$/.exec(spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email)) ?? '')?.[1];
    spy.mockRestore();

    // login before confirmation → 462
    const notConfirmed = await request(app).post('/api/auth/login').send({ email, password: 'long-enough-pw' }).expect(462);
    expect(notConfirmed.body).toMatchObject({ name: 'EmailNotConfirmed', status: 462 });

    await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(200);
    await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(409);

    const login = await request(app).post('/api/auth/login').send({ email, password: 'long-enough-pw' }).expect(200);
    const token = login.body.accessToken as string;
    const claims = decodeJwt(token);
    expect(Object.keys(claims).sort()).toEqual(['email', 'exp', 'iat', 'jti', 'sub', 'uver', 'ver']);
    expect(claims.exp - claims.iat).toBe(900);
    expect(claims.email).toBe(email);

    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/);

    const me = await request(app).get('/api/auth/validate-session').set(bearer(token)).expect(200);
    expect(me.body).toMatchObject({ email, planType: 'FREE', _id: claims.sub });

    const sessions = await request(app).get('/api/auth/sessions').set(bearer(token)).expect(200);
    expect(sessions.body.some((s: { isCurrent: boolean }) => s.isCurrent)).toBe(true);

    await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' }).expect(400);
  });

  it('refresh with cookie rotates, without cookie → 401, logout invalidates', async () => {
    const { agent } = await loginAs(DEMO_EMAIL);
    const r1 = await agent.post('/api/auth/refresh').expect(200);
    expect(r1.body.accessToken).toMatch(/^ey/);
    const r2 = await agent.post('/api/auth/refresh').expect(200);
    expect(r2.body.accessToken).not.toBe(r1.body.accessToken);

    const none = await request(app).post('/api/auth/refresh').expect(401);
    expect(none.body).toEqual({ name: 'Unauthorized', status: 401, message: 'No refresh token provided' });

    await agent.delete('/api/auth/logout').expect(200);
    await agent.post('/api/auth/refresh').expect(401);
    // access token of the logged-out session is rejected too
    await request(app).get('/api/user/credits').set(bearer(r2.body.accessToken)).expect(401);
  });

  it('refresh: just-replaced token works for 30 s (second tab), older ones and revoked sessions do not', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const cookieOf = (r: request.Response) => String((r.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('plotra_refresh=')) ?? '').split(';')[0];
    const c0 = cookieOf(login);
    const r1 = await request(app).post('/api/auth/refresh').set('Cookie', c0).expect(200);
    const c1 = cookieOf(r1);
    expect(c1).not.toBe(c0);
    // Antwort samt Cookie verloren (Neuladen) oder zweiter Tab: der eben ersetzte Token gilt noch und bekommt ein neues Cookie
    const tab2 = await request(app).post('/api/auth/refresh').set('Cookie', c0).expect(200);
    expect(tab2.body.accessToken).toMatch(/^ey/);
    const c1b = cookieOf(tab2);
    expect(c1b).not.toBe(c0);
    // mit dem neuen Cookie geht es auch nach dem Fenster weiter
    const sid = c1.split('=')[1].split('.')[0];
    ctx.db.prepare('UPDATE sessions SET rotated_at = ? WHERE id = ?').run(Date.now() - 31_000, sid);
    const r2 = await request(app).post('/api/auth/refresh').set('Cookie', c1b).expect(200);
    // das Fenster hat sich durch die Kulanz nicht verlängert: c0 ist jetzt zwei Austausche alt, c1 ersetzt
    await request(app).post('/api/auth/refresh').set('Cookie', c0).expect(401);
    // abgemeldete Sitzung: auch der aktuelle Token nicht
    const c2 = cookieOf(r2);
    await request(app).delete('/api/auth/logout').set('Cookie', c2).expect(200);
    await request(app).post('/api/auth/refresh').set('Cookie', c2).expect(401);
  });

  it('401 for missing, invalid and expired tokens in {name,status,message} format', async () => {
    const missing = await request(app).get('/api/project').expect(401);
    expect(missing.body).toMatchObject({ name: 'Unauthorized', status: 401 });
    await request(app).get('/api/project').set(bearer('garbage.token.here')).expect(401);

    const { token } = await loginAs(DEMO_EMAIL);
    const c = decodeJwt(token);
    const expired = signJwt({ ...c, iat: c.iat - 2000, exp: c.iat - 1000 }, ctx.cfg.jwtSecret);
    const res = await request(app).get('/api/project').set(bearer(expired)).expect(401);
    expect(res.body).toEqual({ name: 'Unauthorized', status: 401, message: 'Access token expired' });
  });

  it('change-password enforces 10 characters', async () => {
    const { token } = await signupAndLogin();
    const res = await request(app).patch('/api/auth/change-password').set(bearer(token)).send({ currentPassword: 'super-secret-pass', newPassword: 'short' }).expect(400);
    expect(res.body.message).toContain('at least 10 characters');
    await request(app).patch('/api/auth/change-password').set(bearer(token)).send({ currentPassword: 'super-secret-pass', newPassword: 'another-long-pass' }).expect(200);
  });

  it('SSO endpoints answer 501', async () => {
    const r = await request(app).get('/api/sso/google/authorize').expect(501);
    expect(r.body.message).toMatch(/not available/);
  });
});

/* ---------------- headers ---------------- */

describe('http conventions', () => {
  it('sends helmet headers and credentialed CORS for the web origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173').expect(200);
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['strict-transport-security']).toBe('max-age=15552000; includeSubDomains');
    expect(res.headers['x-xss-protection']).toBe('0');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });
});

/* ---------------- projects ---------------- */

describe('projects', () => {
  it('free plan project limit → 461 RequiresPlanUpgrade (exact message)', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const res = await request(app)
      .post('/api/project')
      .set(bearer(token))
      .send({ createProject: { contextBounds: [13.7557088648135, 51.0689081666502, 13.76275513518425, 51.0729] } })
      .expect(461);
    expect(res.body).toEqual({
      name: 'RequiresPlanUpgrade',
      status: 461,
      message: 'Free plan is limited to 1 project. Upgrade your plan to create more projects.',
    });
  });

  it('creates a project, finishes the context asynchronously and creates the first scenario', async () => {
    const { token } = await signupAndLogin();
    const created = await request(app)
      .post('/api/project')
      .set(bearer(token))
      .send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } })
      .expect(200);
    expect(created.body.contextStatus).toBe('PENDING');
    const projectId = created.body._id;
    expect(projectId).toMatch(/^[0-9a-f]{24}$/);

    let project = created.body;
    for (let i = 0; i < 50 && project.contextStatus !== 'READY'; i++) {
      await new Promise((r) => setTimeout(r, 20));
      project = (await request(app).get(`/api/project/${projectId}`).set(bearer(token)).expect(200)).body;
    }
    expect(project.contextStatus).toBe('READY');
    expect(project.numberOfEvaluations).toBe(1);
    expect(ctx.rt.log.some((e) => e.event === 'contextReady' && (e.payload as { projectId: string }).projectId === projectId)).toBe(true);

    const context = await request(app).get(`/api/project/${projectId}/context`).set(bearer(token)).expect(200);
    expect(context.body).toMatchObject({ buildings: [], trees: [], contextStatus: 'READY' });

    const second = await request(app).post('/api/project').set(bearer(token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } });
    expect(second.status).toBe(461);

    const perms = await request(app).get(`/api/project/permissions/${projectId}`).set(bearer(token)).expect(200);
    expect(perms.body).toContain('IS_CREATOR');

    const fn = await request(app).post(`/api/project/building-functions/${projectId}`).set(bearer(token)).send({ name: 'New function', color: '#e5c7f5' }).expect(201);
    expect(fn.body).toHaveLength(3);
  });

  it('creates the first scenario with a zone on the picked parcels (property), oriented along the longest edge', async () => {
    const { token } = await signupAndLogin();
    // 60 m × 20 m site rotated by 30° around the bounds centre
    const ref = [13.735, 51.065];
    const mLat = (6378137 * Math.PI) / 180;
    const mLon = mLat * Math.cos((ref[1] * Math.PI) / 180);
    const r = (30 * Math.PI) / 180;
    const corners = [
      [-30, -10],
      [30, -10],
      [30, 10],
      [-30, 10],
    ].map(([x, y]) => [ref[0] + (x * Math.cos(r) - y * Math.sin(r)) / mLon, ref[1] + (x * Math.sin(r) + y * Math.cos(r)) / mLat]);
    const created = await request(app)
      .post('/api/project')
      .set(bearer(token))
      .send({
        createProject: {
          contextBounds: [13.73, 51.06, 13.74, 51.07],
          property: { id: 'de-sn:TEST', designation: 'Altstadt I, Flurstück 1', geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]]] } },
        },
      })
      .expect(200);
    const projectId = created.body._id;
    let project = created.body;
    for (let i = 0; i < 50 && project.contextStatus !== 'READY'; i++) {
      await new Promise((res) => setTimeout(res, 20));
      project = (await request(app).get(`/api/project/${projectId}`).set(bearer(token)).expect(200)).body;
    }
    const evId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ?').get(projectId) as { id: string }).id;
    const ev = (await request(app).get(`/api/evaluation/${evId}`).set(bearer(token)).expect(200)).body;
    const zone = ev.plotraObjects[0];
    expect(zone.properties).toMatchObject({ type: 'generative-zone', name: 'Altstadt I, Flurstück 1' });
    expect(zone.transformation.rotation).toBeCloseTo(30, 0);
    const xs = zone.footprint.polygon.map((p: { x: number }) => p.x);
    const ys = zone.footprint.polygon.map((p: { y: number }) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20, 0);
  });

  it('the first scenario gets the site zone even when the client creates it before the context is finalised', async () => {
    const { token } = await signupAndLogin();
    const ring = [
      [13.7345, 51.0645],
      [13.7355, 51.0645],
      [13.7355, 51.0652],
      [13.7345, 51.0652],
      [13.7345, 51.0645],
    ];
    const created = await request(app)
      .post('/api/project')
      .set(bearer(token))
      .send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07], property: { id: 'de-sn:X', designation: 'Altstadt I, Flurstück 2', geometry: { type: 'Polygon', coordinates: [ring] } } } })
      .expect(200);
    // redirect race: the client asks for a new scenario right away
    const ev = (await request(app).post('/api/evaluation/new').set(bearer(token)).send({ projectId: created.body._id }).expect(200)).body;
    const objs = ev.plotraObjects ?? ev.evaluation?.plotraObjects;
    expect(objs).toHaveLength(1);
    expect(objs[0].properties.name).toBe('Altstadt I, Flurstück 2');
    // a second scenario starts empty again
    const ev2 = (await request(app).post('/api/evaluation/new').set(bearer(token)).send({ projectId: created.body._id }).expect(200)).body;
    expect(ev2.plotraObjects ?? ev2.evaluation?.plotraObjects).toHaveLength(0);
  });

  it('enforces Viewer permissions for invited members', async () => {
    const owner = await signupAndLogin();
    const viewer = await signupAndLogin();
    const p = await request(app).post('/api/project').set(bearer(owner.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    const projectId = p.body._id;
    const roles = await request(app).get('/api/project/available-roles').set(bearer(owner.token)).expect(200);
    expect(roles.body.map((r: { name: string }) => r.name)).toEqual(['Viewer', 'Contributor', 'Admin']);
    const viewerRole = roles.body[0]._id;
    await request(app).post('/api/project/invite/send').set(bearer(owner.token)).send({ projectId, inviteeEmail: viewer.email, roleId: viewerRole }).expect(200);
    const dup = await request(app).post('/api/project/invite/send').set(bearer(owner.token)).send({ projectId, inviteeEmail: viewer.email, roleId: viewerRole }).expect(409);
    expect(dup.body.code).toBe('USER_ALREADY_INVITED');

    // not yet accepted → no access
    await request(app).get(`/api/project/${projectId}`).set(bearer(viewer.token)).expect(404);
    const invites = await request(app).get('/api/project/invite').set(bearer(viewer.token)).expect(200);
    expect(invites.body[0].projectId).toBe(projectId);
    await request(app).patch('/api/project/invite/accept').set(bearer(viewer.token)).send({ projectId }).expect(200);

    await request(app).get(`/api/project/${projectId}`).set(bearer(viewer.token)).expect(200);
    await request(app).patch('/api/project').set(bearer(viewer.token)).send({ projectId, updates: { description: 'nope' } }).expect(403);
    await request(app).post('/api/evaluation/new').set(bearer(viewer.token)).send({ projectId }).expect(403);
    await request(app).post('/api/share-link').set(bearer(viewer.token)).send({ projectId }).expect(403);

    const members = await request(app).get(`/api/project/members/${projectId}`).set(bearer(owner.token)).expect(200);
    expect(members.body.map((m: { role: { name: string } }) => m.role.name).sort()).toEqual(['Owner', 'Viewer']);

    const upd = await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { description: 'Neu' } }).expect(200);
    expect(upd.body).toHaveLength(2);
    expect(upd.body[0].description).toBe('Neu');
  });
});

/* ---------------- evaluations ---------------- */

describe('evaluations', () => {
  it('save with expectedChecksum, 409 on stale checksum, 1 credit per save', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const before = (await request(app).get('/api/user/credits').set(bearer(token)).expect(200)).body.free as number;
    const { evaluation } = await demoScenario(token);
    expect(evaluation.checksum).toMatch(/^[0-9a-f]{16}$/);

    const objects = [...evaluation.plotraObjects, { id: 'tree-1', type: 'tree', transformation: { position: { x: 5, y: 5 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } }];
    const statistics = [{ name: 'GFA', displayName: 'GFA', value: 21282.4, unit: 'M2', decimalPlaces: -1, tooltip: { description: 'x', imageUrl: 'y' } }];
    const saved = await request(app)
      .patch(`/api/evaluation/${evaluation._id}`)
      .set(bearer(token))
      .send({ plotraObjects: objects, globalInputs: evaluation.config, duplicate: false, expectedChecksum: evaluation.checksum, statistics })
      .expect(200);
    expect(saved.body.checksum).not.toBe(evaluation.checksum);
    expect(saved.body.statistics[0].name).toBe('GFA');
    expect(Object.keys(saved.body)).toEqual(expect.arrayContaining(['_id', 'projectId', 'name', 'statistics', 'imgUrl', 'creator', 'createdAt', 'updatedAt', 'checksum', 'invalid']));

    const after = (await request(app).get('/api/user/credits').set(bearer(token)).expect(200)).body.free;
    expect(after).toBe(before - 1);
    expect(ctx.rt.log.some((e) => e.event === 'onCreditsChanged')).toBe(true);
    expect(ctx.rt.log.some((e) => e.event === 'evaluationUpdated')).toBe(true);

    const conflict = await request(app)
      .patch(`/api/evaluation/${evaluation._id}`)
      .set(bearer(token))
      .send({ plotraObjects: objects, globalInputs: evaluation.config, expectedChecksum: evaluation.checksum })
      .expect(409);
    expect(conflict.body).toMatchObject({ name: 'Conflict', status: 409 });
    const unchanged = (await request(app).get('/api/user/credits').set(bearer(token)).expect(200)).body.free;
    expect(unchanged).toBe(after);

    // gleiche Objekte, andere Kennzahlen (bearbeitete Stellplätze im UG-Grundriss): nur die Kennzahlen nachtragen, ohne Credits
    const raw = { areas: { grossFloorArea: 1 }, quantities: { numberOfUnits: 2, numberOfParkingSpots: 7 } };
    await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: objects, globalInputs: evaluation.config, expectedChecksum: saved.body.checksum, statistics: raw }).expect(200);
    expect((await request(app).get('/api/user/credits').set(bearer(token)).expect(200)).body.free).toBe(after);
    expect((await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token)).expect(200)).body.statisticsRaw).toEqual(raw);

    const reloaded = await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token)).expect(200);
    expect(reloaded.body.plotraObjects).toHaveLength(objects.length);
    expect(reloaded.body.checksum).toBe(saved.body.checksum);
  });

  it('Speichern ohne Änderung kostet nichts und legt keinen neuen Stand an (Nutzer 30.11.2026)', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const credits = async () => (await request(app).get('/api/user/credits').set(bearer(token)).expect(200)).body.free as number;
    const version = () => (ctx.db.prepare('SELECT version FROM evaluations WHERE id = ?').get(evaluation._id) as { version: number }).version;
    const c0 = await credits();
    const v0 = version();
    const r = await request(app)
      .patch(`/api/evaluation/${evaluation._id}`)
      .set(bearer(token))
      .send({ plotraObjects: evaluation.plotraObjects, globalInputs: evaluation.config, expectedChecksum: evaluation.checksum })
      .expect(200);
    expect(r.body.checksum).toBe(evaluation.checksum);
    expect(await credits()).toBe(c0);
    expect(version()).toBe(v0);
  });

  it('461 when out of credits', async () => {
    const { token, res } = await loginAs(DEMO_EMAIL);
    const userId = decodeJwt(res.body.accessToken).sub;
    const { evaluation } = await demoScenario(token);
    ctx.db.prepare('UPDATE users SET credits_free = 0 WHERE id = ?').run(userId);
    const changed = [...evaluation.plotraObjects, { id: 'tree-461', type: 'tree', transformation: { position: { x: 3, y: 3 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } }];
    const r = await request(app)
      .patch(`/api/evaluation/${evaluation._id}`)
      .set(bearer(token))
      .send({ plotraObjects: changed, globalInputs: evaluation.config, expectedChecksum: evaluation.checksum })
      .expect(461);
    expect(r.body.name).toBe('RequiresPlanUpgrade');
    expect(r.body.message).toMatch(/^You've used this month's free credits/);
    ctx.db.prepare('UPDATE users SET credits_free = 50 WHERE id = ?').run(userId);
  });

  it('Free-Tarif: 50 Credits je Kalendermonat, aufgefüllt erst im neuen Monat (Nutzerentscheidung 18.11.2026)', async () => {
    const { res } = await loginAs(DEMO_EMAIL);
    const userId = decodeJwt(res.body.accessToken).sub;
    const set = (free: number, period: string | null) => ctx.db.prepare('UPDATE users SET credits_free = ?, credits_free_day = ? WHERE id = ?').run(free, period, userId);
    // gleicher Monat: kein Auffüllen, auch nicht am nächsten Tag
    set(7, freeCreditPeriod());
    expect(getCredits(ctx, userId).free).toBe(7);
    // Vormonat oder alter Tageswert (JJJJ-MM-TT aus der Zeit der Tagescredits): auf 50 aufgefüllt, Monat vermerkt
    for (const old of ['2000-01', new Date().toISOString().slice(0, 10)]) {
      set(3, old);
      expect(getCredits(ctx, userId).free).toBe(ctx.cfg.freeMonthlyCredits); // Standard 50; lokal per .env.local änderbar
      expect(ctx.db.prepare('SELECT credits_free_day AS p FROM users WHERE id = ?').get(userId)).toEqual({ p: freeCreditPeriod() });
    }
    expect(freeCreditPeriod(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });

  it('duplicate:true creates a copy', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    const before = (await request(app).get(`/api/evaluation/list/${projectId}`).set(bearer(token))).body.length;
    const copy = await request(app)
      .patch(`/api/evaluation/${evaluation._id}`)
      .set(bearer(token))
      .send({ plotraObjects: evaluation.plotraObjects, globalInputs: evaluation.config, duplicate: true })
      .expect(200);
    expect(copy.body._id).not.toBe(evaluation._id);
    expect(copy.body.name).toBe(`${evaluation.name} (copy)`);
    const list = await request(app).get(`/api/evaluation/list/${projectId}`).set(bearer(token)).expect(200);
    expect(list.body).toHaveLength(before + 1);
  });

  it('weitere Variante übernimmt Grundstück und generative Zonen, Übersicht liefert alle Varianten mit Objekten', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    const zone = evaluation.plotraObjects.find((o: any) => o.type === 'zone' && o.properties.type === 'generative-zone');
    expect(zone).toBeTruthy();
    const building = { id: 'b-variant-test', type: 'building', footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, detailing: { type: 'volume', height: 9, functionId: 'f' }, properties: { isLocked: false, isVisible: true } };
    const site = { ...zone, id: 'site-variant-test', properties: { ...zone.properties, type: 'site-boundary', name: 'Grundstück' } };
    const objects = [...evaluation.plotraObjects, building, site];
    const saved = await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: objects, globalInputs: evaluation.config }).expect(200);
    expect(saved.body._id).toBe(evaluation._id);

    const created = await request(app).post('/api/evaluation/new').set(bearer(token)).send({ projectId, fromEvaluationId: evaluation._id }).expect(200);
    const types = created.body.plotraObjects.map((o: any) => `${o.type}:${o.properties.type ?? ''}`).sort();
    expect(types).toEqual(['zone:generative-zone', 'zone:site-boundary']);
    expect(created.body.plotraObjects.find((o: any) => o.properties.type === 'generative-zone').id).toBe(zone.id);
    expect(created.body.config).toEqual(evaluation.config);
    expect(created.body.name).toMatch(/^Scenario \d+$/);

    // Ausgangsvariante aus einem fremden Projekt → 404
    const other = await signupAndLogin();
    const p2 = await request(app).post('/api/project').set(bearer(other.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    await request(app).post('/api/evaluation/new').set(bearer(other.token)).send({ projectId: p2.body._id, fromEvaluationId: evaluation._id }).expect(404);

    const overview = await request(app).get(`/api/evaluation/overview/${projectId}`).set(bearer(token)).expect(200);
    const list = await request(app).get(`/api/evaluation/list/${projectId}`).set(bearer(token)).expect(200);
    expect(overview.body.map((e: any) => e._id)).toEqual(list.body.map((e: any) => e._id));
    expect(overview.body.every((e: any) => Array.isArray(e.plotraObjects))).toBe(true);
    expect(overview.body.find((e: any) => e._id === evaluation._id).plotraObjects).toHaveLength(objects.length);
    await request(app).get(`/api/evaluation/overview/${p2.body._id}`).set(bearer(token)).expect(404);
    // Demo-Variante für die folgenden Tests zurücksetzen, neue Variante wieder löschen
    await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: evaluation.plotraObjects, globalInputs: evaluation.config }).expect(200);
    await request(app).delete(`/api/evaluation/${created.body._id}`).set(bearer(token)).expect(200);
  });

  it('rename via PATCH /evaluation, 400 on empty name', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const empty = await request(app).patch('/api/evaluation').set(bearer(token)).send({ evaluationId: evaluation._id, updates: { name: '' } }).expect(400);
    expect(empty.body).toMatchObject({ name: 'BadRequest', status: 400 });
    await request(app).patch('/api/evaluation').set(bearer(token)).send({ evaluationId: evaluation._id, updates: { name: '   ' } }).expect(400);
    await request(app).patch('/api/evaluation').set(bearer(token)).send({ evaluationId: evaluation._id, updates: { name: '<script>' } }).expect(400);
    const ok = await request(app).patch('/api/evaluation').set(bearer(token)).send({ evaluationId: evaluation._id, updates: { name: 'Variante A' } }).expect(200);
    expect(ok.body.name).toBe('Variante A');
  });
});

/* ---------------- compute ---------------- */

const generatePayload = (evaluation: { plotraObjects: unknown[]; config: unknown }) => ({
  generativeZone: evaluation.plotraObjects[0],
  inputs: {
    volumePriority: 'targets',
    targetFloorAreaRatio: 3,
    averageNumberOfFloorsMin: 5,
    averageNumberOfFloorsMax: 12,
    maxHeight: 100,
    siteDivisionActive: false,
    streetWidth: 15,
    typicalBlockSideLengthTop: 120,
    typicalBlockSideLengthBot: 60,
    targetParkingRatio: 0.3,
    parkingSolution: ['underCourtyardParking', 'undergroundParking'],
    firstFloorHeight: 4,
    floorHeight: 3.2,
    pointHouseBuildings: false,
    slabBuildings: false,
    lShapedBuildings: false,
    uShapedBuildings: false,
    oShapedBuildings: false,
    slabDepth: 13,
    lDepth: 13,
    uDepth: 13,
    oDepth: 13,
    pointHouseVariant: 'pointHouse18m',
    targetUnitDistribution: {
      targetDistribution: [
        { name: 'Studio', percentage: 0 },
        { name: '1-bed', percentage: 40 },
        { name: '2-bed', percentage: 40 },
        { name: '3-bed', percentage: 20 },
        { name: '4-bed', percentage: 0 },
      ],
    },
  },
  plotraObjects: evaluation.plotraObjects,
  globalInputs: evaluation.config,
});

describe('compute', () => {
  it('generate-on-parcel happy path (stub engine) is free of charge', async () => {
    const calls: unknown[] = [];
    setEngineOverride({
      generateOnParcel: (req: unknown) => {
        calls.push(req);
        return { plotraObjects: [{ id: 'b1', type: 'building' }], messages: [], success: true };
      },
    });
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const before = (await request(app).get('/api/user/credits').set(bearer(token))).body.free;
    const res = await request(app).post(`/api/compute/generate-on-parcel/${evaluation._id}`).set(bearer(token)).send(generatePayload(evaluation)).expect(200);
    expect(res.body).toEqual({ plotraObjects: [{ id: 'b1', type: 'building' }], messages: [], success: true });
    expect((calls[0] as { referencePoint: number[] }).referencePoint).toEqual(evaluation.referencePoint);
    const after = (await request(app).get('/api/user/credits').set(bearer(token))).body.free;
    expect(after).toBe(before);
  });

  it('plan-garage hands the garage jobs and the zone objects to the engine (22.11.2026)', async () => {
    const calls: unknown[] = [];
    setEngineOverride({
      planDeferredGarage: (req: unknown) => {
        calls.push(req);
        return { plotraObjects: [{ id: 'g1', type: 'parking' }], messages: [{ message: 'Parking: 40 of 40 required spots provided.' }] };
      },
    });
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const body = { garageJobs: [{ buildingIds: ['b1'], seed: 1 }], plotraObjects: [{ id: 'b1', type: 'building' }] };
    const res = await request(app).post(`/api/compute/plan-garage/${evaluation._id}`).set(bearer(token)).send(body).expect(200);
    expect(res.body).toEqual({ plotraObjects: [{ id: 'g1', type: 'parking' }], messages: [{ message: 'Parking: 40 of 40 required spots provided.' }], success: true });
    expect(calls[0]).toEqual(body);
    await request(app).post(`/api/compute/plan-garage/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: [] }).expect(400);
  });

  it('answers 503 when @plotra/engine is missing', async () => {
    setEngineOverride(null);
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const res = await request(app).post(`/api/compute/generate-on-parcel/${evaluation._id}`).set(bearer(token)).send(generatePayload(evaluation)).expect(503);
    expect(res.body.name).toBe('ServiceUnavailable');
  });

  it('generate-on-parcel with the real @plotra/engine (skipped if not built)', async (t) => {
    const spec = '@plotra/engine';
    const real = await import(/* @vite-ignore */ spec).catch(() => null);
    if (!real) {
      t.skip();
      return;
    }
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const res = await request(app).post(`/api/compute/generate-on-parcel/${evaluation._id}`).set(bearer(token)).send(generatePayload(evaluation)).expect(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.plotraObjects)).toBe(true);
    expect(res.body.plotraObjects.some((o: { type: string }) => o.type === 'building')).toBe(true);
  });
});

/* ---------------- share links ---------------- */

describe('share links', () => {
  it('create → anonymous shared access → revoke', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    const created = await request(app).post('/api/share-link').set(bearer(token)).send({ projectId, expiresInDays: 7, evaluationId: evaluation._id }).expect(201);
    expect(created.body).toMatchObject({ projectId, projectName: 'Demo Dresden' });
    expect(created.body.shareLinkId).toMatch(/^[0-9a-f]{24}$/);
    expect(created.body.expiresAt).toBeGreaterThan(Date.now() + 6 * 86400_000);
    const token2 = new URL(created.body.url).searchParams.get('token')!;

    const listed = await request(app).get('/api/share-link').set(bearer(token)).expect(200);
    expect(listed.body.some((l: { shareLinkId: string }) => l.shareLinkId === created.body.shareLinkId)).toBe(true);

    const shared = await request(app).get('/api/shared/project').query({ token: token2 }).expect(200);
    expect(shared.body.project._id).toBe(projectId);
    expect(shared.body.evaluations).toHaveLength(1);
    const sharedEval = await request(app).get(`/api/shared/project/evaluation/${evaluation._id}`).query({ token: token2 }).expect(200);
    expect(sharedEval.body.plotraObjects.length).toBeGreaterThan(0);
    await request(app).get('/api/shared/project').query({ token: 'wrong' }).expect(404);

    await request(app).delete(`/api/share-link/${created.body.shareLinkId}`).set(bearer(token)).expect(200);
    await request(app).get('/api/shared/project').query({ token: token2 }).expect(404);
  });
});

/* ---------------- render / chat / misc ---------------- */

describe('render, chat, misc', () => {
  it('saved render views: list, save with camera and format, delete; foreign projects and bad poses refused', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId } = await demoScenario(token);
    const pose = { pos: [120, 45, -80], target: [10, 0, -5], fov: 35, format: '16:9' };
    expect((await request(app).get(`/api/render/views/${projectId}`).set(bearer(token)).expect(200)).body.views).toEqual([]);
    const saved = await request(app).post(`/api/render/views/${projectId}`).set(bearer(token)).send({ name: ' Ecke Bahnseite ', pose }).expect(200);
    expect(saved.body.name).toBe('Ecke Bahnseite');
    expect(saved.body.pose).toEqual(pose);
    await request(app).post(`/api/render/views/${projectId}`).set(bearer(token)).send({ name: 'x', pose: { ...pose, fov: 500 } }).expect(400);
    await request(app).post(`/api/render/views/${projectId}`).set(bearer(token)).send({ name: 'x', pose: { ...pose, format: '16:9; drop' } }).expect(400);
    const list = await request(app).get(`/api/render/views/${projectId}`).set(bearer(token)).expect(200);
    expect(list.body.views.map((v: { name: string }) => v.name)).toEqual(['Ecke Bahnseite']);
    const other = await signupAndLogin();
    await request(app).get(`/api/render/views/${projectId}`).set(bearer(other.token)).expect((r) => expect(r.status).toBeGreaterThanOrEqual(403));
    await request(app).delete(`/api/render/views/${projectId}/${saved.body._id}`).set(bearer(token)).expect(200);
    await request(app).delete(`/api/render/views/${projectId}/${saved.body._id}`).set(bearer(token)).expect(404);
  });

  it('render calls Gemini, stores the image and costs 3 credits only on success', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { evaluation } = await demoScenario(token);
    const credits = async () => (await request(app).get('/api/user/credits').set(bearer(token))).body.free as number;
    const prevKey = ctx.cfg.geminiApiKey;
    const realFetch = globalThis.fetch;
    try {
      // ohne Schlüssel: 503, keine Credits
      ctx.cfg.geminiApiKey = null;
      const c0 = await credits();
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng() }).expect(503);
      expect(await credits()).toBe(c0);

      ctx.cfg.geminiApiKey = 'test-key';
      let sent: { url: string; headers: Record<string, string>; body: any } | null = null;
      const answer = { ok: true, body: { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: tinyPng() } }] } }] } as unknown };
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        sent = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
        return new Response(JSON.stringify(answer.body), { status: answer.ok ? 200 : 500 });
      });
      const before = await credits();
      const res = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, style: 'photorealistic', weather: 'partlyCloudy', facadeMaterial: 'redBrick', notes: 'Markt auf dem Platz', colorCoded: tinyPng(), floorCounts: [4, 6], cameraHeadingDeg: 315 })
        .expect(200);
      expect(sent!.url).toContain(':generateContent');
      expect(sent!.headers['x-goog-api-key']).toBe('test-key');
      const prompt = sent!.body.contents[0].parts[0].text as string;
      expect(prompt).toContain('red clinker brick');
      expect(prompt).toContain('4 to 6 storeys');
      expect(prompt).toContain('Markt auf dem Platz');
      expect(sent!.body.contents[0].parts[1].inlineData.mimeType).toBe('image/png');
      expect(res.body.imageUrl).toMatch(/^\/api\/files\/.+\/render\.png$/);
      expect(res.body.isPlaceholder).toBe(false);
      await request(app).get(res.body.imageUrl).expect(200).expect('Content-Type', /png/);
      await request(app).get(res.body.thumbnailUrl).expect(200);
      expect(await credits()).toBe(before - 3);
      const list = await request(app).get(`/api/render/evaluation/${evaluation._id}`).set(bearer(token)).expect(200);
      expect(list.body[0]._id).toBe(res.body._id);

      // mit echter Ansicht (Google 3D): beide Bilder, Foto zuerst
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng(), contextPhoto: tinyPng() }).expect(200);
      expect(sent!.body.contents[0].parts).toHaveLength(2);
      expect(sent!.body.contents[0].parts[0].text).toContain('photogrammetric 3D scan');
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng(), contextPhoto: 'bm90IGEgcG5n' }).expect(400);

      // Fehler beim Bilddienst: 502, keine Credits, kein Eintrag
      answer.ok = false;
      const c1 = await credits();
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng() }).expect(502);
      expect(await credits()).toBe(c1);
      expect((await request(app).get(`/api/render/evaluation/${evaluation._id}`).set(bearer(token))).body.length).toBe(list.body.length + 1);

      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: 'bm90IGEgcG5n' }).expect(400);
    } finally {
      vi.stubGlobal('fetch', realFetch);
      ctx.cfg.geminiApiKey = prevKey;
    }
  });

  it('render capture: prompt blocks, aspect ratio, retry without image, fidelity and admin-only prompt (Dok. 64 Stufe 1)', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      // Ergebnis = Linienbild selbst → Treue 1; erster Aufruf ohne Bild (RECITATION) → zweiter Versuch
      const W = 96, H = 72;
      const linePx = Buffer.alloc(W * H * 4, 255);
      for (let x = 10; x < 86; x++) for (const y of [20, 50]) linePx.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
      for (let y = 20; y < 51; y++) for (const x of [10, 85]) linePx.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
      const lines = encodePng(W, H, linePx).toString('base64');
      const bodies: any[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        const answer = bodies.length === 1 ? { candidates: [{ finishReason: 'RECITATION', content: { parts: [{ text: 'no' }] } }] } : { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: lines } }] } }] };
        return new Response(JSON.stringify(answer), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 50, credits_license_max = 50 WHERE email = ?").run(email);
      const res = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, capture: tinyPng(), lineDrawing: lines, aspectRatio: '16:9', hasFacades: true, roof: 'green', windowFrames: 'timber', background: 'urban', light: 'evening', cameraPitchDeg: 50, floorCounts: [5] })
        .expect(200);
      expect(bodies).toHaveLength(2);
      expect(bodies[1].generationConfig).toMatchObject({ temperature: 1, topP: 0.95, imageConfig: { aspectRatio: '16:9', imageSize: '2K' } });
      expect(bodies[1].generationConfig.seed).toBe(bodies[0].generationConfig.seed + 1);
      const prompt = bodies[1].contents[0].parts[0].text as string;
      expect(prompt.split('\n')[0]).toMatch(/^Keep the camera/);
      expect(prompt.trim().split('\n').at(-1)).toMatch(/do not add new buildings/);
      expect(prompt).toContain('Aerial architectural photograph');
      expect(prompt).toContain('extensive green roof');
      expect(prompt).toContain("Match the input – windows, doors and balconies");
      expect(prompt).toContain('natural oak');
      expect(prompt).toContain('European city quarter');
      expect(prompt).toContain('warm evening sun');
      expect(prompt).toContain('5 storeys');
      expect(bodies[1].contents[0].parts).toHaveLength(2); // Linienzeichnung geht nicht ans Modell
      // Nutzer sieht Einstellungen und Seitenverhältnis, aber weder Prompt noch Treuewert
      expect(res.body).toMatchObject({ aspectRatio: '16:9', roof: 'green', outputSize: '2K' });
      expect(res.body.prompt).toBeUndefined();
      expect(res.body.fidelity).toBeUndefined();
      const row = ctx.db.prepare('SELECT params, cost_usd FROM renders WHERE id = ?').get(res.body._id) as { params: string; cost_usd: number };
      const params = JSON.parse(row.params);
      expect(params).toMatchObject({ prompt, attempts: 2, model: ctx.cfg.geminiImageModel });
      expect(params.fidelity).toBeGreaterThan(0.9);
      expect(row.cost_usd).toBeCloseTo(0.268);
      // Admin sieht Prompt und Treuewert
      ctx.cfg.adminEmails = [email];
      const list = await request(app).get(`/api/render/evaluation/${evaluation._id}`).set(bearer(token)).expect(200);
      expect(list.body[0]).toMatchObject({ prompt, attempts: 2 });
      expect((await request(app).get('/api/render/quota').set(bearer(token))).body.admin).toBe(true);
      // Material je Gebäude kommt mit Bildposition im Prompt an
      const pm = await request(app)
        .post('/api/render/preview')
        .set(bearer(token))
        .send({ buildingMaterials: [{ material: 'woodCladding', x: -0.7, y: 0 }, { material: 'concrete', x: 0.6, y: 0.6 }] })
        .expect(200);
      expect(pm.body.prompt).toContain('building 1 – vertical timber cladding');
      expect(pm.body.prompt).toContain('building 2 – smooth fair-faced concrete');
      expect(pm.body.prompt).toContain('building 2 front right');
      await request(app).post('/api/render/preview').set(bearer(token)).send({ buildingMaterials: [{ material: 'gold', x: 0, y: 0 }] }).expect(400);
      // ohne Capture: 400
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id }).expect(400);

      // Referenzbild des Nutzers: nur Gemini (auch wenn Standard gewählt), als letztes Bild, Baustein im Prompt, Zweck im Protokoll
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]).toString('base64');
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng(), referenceImage: 'bm90IGEgcG5n' }).expect(400);
      const withRef = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, colorCoded: tinyPng(), referenceImage: jpeg, referencePurpose: 'mood', provider: 'qwen' })
        .expect(200);
      expect(bodies.at(-1).contents[0].parts).toHaveLength(3);
      expect(bodies.at(-1).contents[0].parts[0].text).toContain('mood reference');
      expect(bodies.at(-1).contents[0].parts[2].inlineData.mimeType).toBe('image/jpeg');
      expect(withRef.body.referencePurpose).toBe('mood');
      expect(withRef.body.provider).toBe('gemini');
      expect(withRef.body.referenceImage).toBeUndefined();
      // mehrere Referenzbilder (Nutzer 03.12.2026): alle als letzte Bilder in ihrer Reihenfolge, nummeriert im Prompt, Zwecke im Protokoll
      const multi = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, colorCoded: tinyPng(), references: [{ image: jpeg, purpose: 'surroundings' }, { image: tinyPng(), purpose: 'mood' }] })
        .expect(200);
      expect(bodies.at(-1).contents[0].parts).toHaveLength(4);
      expect(bodies.at(-1).contents[0].parts[0].text).toContain('The last 2 images are references');
      expect(bodies.at(-1).contents[0].parts[2].inlineData.mimeType).toBe('image/jpeg');
      expect(bodies.at(-1).contents[0].parts[3].inlineData.mimeType).toBe('image/png');
      expect(multi.body.referencePurposes).toEqual(['surroundings', 'mood']);
      expect(multi.body.references).toBeUndefined();
      await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, colorCoded: tinyPng(), references: Array.from({ length: 5 }, () => ({ image: jpeg, purpose: 'mood' })) })
        .expect(400);
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('Stufe 2: Qwen-Image-Edit via fal.ai with line drawing, credits per model, admin compare (Dok. 64 §5)', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      ctx.cfg.falKey = null;
      const out = encodePng(16, 12, Buffer.alloc(16 * 12 * 4, 100)).toString('base64');
      const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
        if (url.startsWith('https://fal.run/')) return new Response(JSON.stringify({ images: [{ url: `data:image/png;base64,${out}`, content_type: 'image/png' }], has_nsfw_concepts: [false] }), { status: 200 });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: out } }] } }] }), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 50, credits_license_max = 50 WHERE email = ?").run(email);
      const send = (extra: Record<string, unknown>) => request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, capture: tinyPng(), lineDrawing: tinyPng(), aspectRatio: '16:9', ...extra });

      // ohne FAL_KEY: nicht wählbar
      expect((await request(app).get('/api/render/quota').set(bearer(token))).body.providers.find((p: any) => p.id === 'qwen').available).toBe(false);
      await send({ provider: 'qwen' }).expect(503);
      ctx.cfg.falKey = 'fal-test';
      expect((await request(app).get('/api/render/quota').set(bearer(token))).body.providers.find((p: any) => p.id === 'qwen')).toMatchObject({ available: true, sizes: [{ size: '1K', credits: 1 }, { size: '2K', credits: 2 }] });
      await send({ provider: 'qwen', outputSize: '4K' }).expect(400);

      const before = (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;
      const q = await send({ provider: 'qwen', roof: 'green' }).expect(200);
      const fal = calls.at(-1)!;
      expect(fal.url).toBe('https://fal.run/fal-ai/qwen-image-edit-2511');
      expect(fal.headers.authorization).toBe('Key fal-test');
      expect(fal.body.image_urls).toHaveLength(2);
      expect(fal.body.image_urls[0]).toMatch(/^data:image\/png;base64,/);
      expect(fal.body.image_size).toEqual({ width: 2048, height: 1152 });
      expect(fal.body).toMatchObject({ num_inference_steps: 28, guidance_scale: 4.5, sync_mode: true, num_images: 1 });
      expect(fal.body.prompt).toContain('extensive green roof');
      expect(fal.body.prompt).toContain('Image 2 is a line drawing');
      expect(fal.body.prompt.split('\n')[0]).toMatch(/^A real photograph, not an illustration/);
      expect(fal.body.negative_prompt).toContain('illustration');
      expect(q.body).toMatchObject({ provider: 'qwen', outputSize: '2K' });
      expect((await request(app).get('/api/user/credits').set(bearer(token))).body.license).toBe(before - 2);
      const row = ctx.db.prepare('SELECT params, cost_usd FROM renders WHERE id = ?').get(q.body._id) as { params: string; cost_usd: number };
      expect(JSON.parse(row.params).model).toBe('fal-ai/qwen-image-edit-2511');
      expect(row.cost_usd).toBeCloseTo((2048 * 1152 / 1e6) * 0.03, 3);

      // Admin-Vergleich: gleiches Eingabebild, anderes Modell, keine Credits; Nicht-Admin 403
      await request(app).post(`/api/render/${q.body._id}/compare`).set(bearer(token)).send({}).expect(403);
      ctx.cfg.adminEmails = [email];
      const credits = (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;
      const cmp = await request(app).post(`/api/render/${q.body._id}/compare`).set(bearer(token)).send({}).expect(200);
      expect(cmp.body).toMatchObject({ provider: 'gemini', comparedTo: q.body._id, outputSize: '2K' });
      expect(calls.at(-1)!.url).toContain(':generateContent');
      expect(calls.at(-1)!.body.contents[0].parts[0].text).toBe(JSON.parse(row.params).prompt);
      expect((await request(app).get('/api/user/credits').set(bearer(token))).body.license).toBe(credits);

      // mit Google-3D-Umgebung rendert Standard als Premium (Gemini-Credits), vermerkt als requestedProvider
      const creditsG = (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;
      const g = await send({ provider: 'qwen', googleBackdrop: true }).expect(200);
      expect(g.body).toMatchObject({ provider: 'gemini', requestedProvider: 'qwen' });
      expect(calls.at(-1)!.url).toContain(':generateContent');
      expect((await request(app).get('/api/user/credits').set(bearer(token))).body.license).toBe(creditsG - 3);

      // Gratis-Tarif: immer Gemini, auch wenn Qwen verlangt wird
      ctx.db.prepare("UPDATE users SET plan_type = 'FREE' WHERE email = ?").run(email);
      ctx.cfg.freeRendersPerNetPerDay = 1e6;
      ctx.cfg.freeRenderDailyBudgetUsd = 1e6;
      const f = await send({ provider: 'qwen', outputSize: '1K' }).expect(200);
      expect(f.body.provider).toBe('gemini');
      expect(calls.at(-1)!.url).toContain(':generateContent');
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('free plan: 1K only, watermark, monthly cap, limit per network and daily budget with admin mail (Dok. 64)', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    const mails: { to: string; subject: string }[] = [];
    const prevMailer = ctx.mailer;
    resetRenderGuard();
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      ctx.cfg.adminEmails = ['admin@plotra.test'];
      ctx.mailer = { send: async (m) => void mails.push({ to: m.to, subject: m.subject }) };
      ctx.cfg.freeRendersPerNetPerDay = 1e6;
      const geminiPng = encodePng(64, 48, Buffer.alloc(64 * 48 * 4, 120)).toString('base64');
      let calls = 0;
      let sent: any = null;
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        calls++;
        sent = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: geminiPng } }] } }] }), { status: 200 });
      });
      const { token } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      const render = (extra: Record<string, unknown> = {}) => request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng(), ...extra });

      const q0 = await request(app).get('/api/render/quota').set(bearer(token)).expect(200);
      expect(q0.body).toMatchObject({ plan: 'FREE', defaultSize: '1K', watermark: true, free: { used: 0, limit: 3, paused: false } });
      expect(q0.body.sizes.find((s: any) => s.size === '4K')).toMatchObject({ credits: 6, allowed: false });

      // 2K im Gratis-Tarif: abgelehnt, bevor der Bilddienst gerufen wird
      const big = await render({ outputSize: '2K' }).expect(461);
      expect(big.body.reason).toBe('RENDER_SIZE_PLAN');
      expect(calls).toBe(0);

      // 1K mit Wasserzeichen (Bild verändert, Parameter vermerkt)
      const ok = await render().expect(200);
      expect(sent.generationConfig.imageConfig.imageSize).toBe('1K');
      expect(ok.body).toMatchObject({ outputSize: '1K', watermark: true });
      const file = await request(app).get(ok.body.imageUrl).buffer(true).expect(200);
      expect(Buffer.from(file.body).equals(Buffer.from(geminiPng, 'base64'))).toBe(false);
      const row = ctx.db.prepare('SELECT free, output_size, cost_usd, net FROM renders WHERE id = ?').get(ok.body._id) as any;
      expect(row).toMatchObject({ free: 1, output_size: '1K' });
      expect(row.cost_usd).toBeCloseTo(0.134, 2);
      expect(row.net).toMatch(/^[0-9a-f]{24}$/);

      // Monatsdeckel
      ctx.cfg.freeMonthlyRenders = 1;
      const cap = await render().expect(461);
      expect(cap.body.reason).toBe('FREE_RENDERS_USED');
      ctx.cfg.freeMonthlyRenders = 3;

      // Limit je Netz über alle Gratiskonten
      ctx.cfg.freeRendersPerNetPerDay = 1;
      await render().expect(429);
      ctx.cfg.freeRendersPerNetPerDay = 1e6;

      // Tagesbudget: 80 %-Meldung, dann Pause mit Meldung (je Tag nur einmal)
      const spent = (ctx.db.prepare("SELECT SUM(cost_usd) AS s FROM renders WHERE free = 1 AND created_at >= ?").get(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z') as any).s as number;
      ctx.cfg.freeRenderDailyBudgetUsd = spent + 0.15;
      await render().expect(200);
      expect(mails.some((m) => m.subject.includes('80 %'))).toBe(true);
      const callsBefore = calls;
      const paused = await render().expect(503);
      expect(paused.body.reason).toBe('FREE_RENDER_BUDGET');
      await render().expect(503);
      expect(calls).toBe(callsBefore);
      expect(mails.filter((m) => m.subject.includes('pausiert'))).toHaveLength(1);
      expect(mails.filter((m) => m.subject.includes('Gratis-Renderings')).every((m) => m.to === 'admin@plotra.test')).toBe(true);
      expect((await request(app).get('/api/render/quota').set(bearer(token))).body.free.paused).toBe(true);
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
      ctx.mailer = prevMailer;
      resetRenderGuard();
    }
  });

  it('paid plans: 2K by default, 4K costs 6 credits, no watermark, outside the free budget', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      ctx.cfg.freeRenderDailyBudgetUsd = 0; // Gratis-Renders aus – zahlende Konten rendern trotzdem
      const answer = encodePng(8, 8, Buffer.alloc(8 * 8 * 4, 90)).toString('base64');
      let sent: any = null;
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: answer } }] } }] }), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 100, credits_license_max = 100 WHERE email = ?").run(email);
      const r2 = await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng() }).expect(200);
      expect(sent.generationConfig.imageConfig.imageSize).toBe('2K');
      expect(r2.body).toMatchObject({ outputSize: '2K', watermark: false });
      const file = await request(app).get(r2.body.imageUrl).buffer(true).expect(200);
      expect(Buffer.from(file.body).equals(Buffer.from(answer, 'base64'))).toBe(true);
      await request(app).post('/api/render/image').set(bearer(token)).send({ evaluationId: evaluation._id, colorCoded: tinyPng(), outputSize: '4K' }).expect(200);
      expect(sent.generationConfig.imageConfig.imageSize).toBe('4K');
      expect((await request(app).get('/api/user/credits').set(bearer(token))).body.license).toBe(100 - 3 - 6);
      const q = await request(app).get('/api/render/quota').set(bearer(token)).expect(200);
      expect(q.body).toMatchObject({ defaultSize: '2K', free: null, watermark: false });
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('render in layers (Dok. 115 Stufe B): plate cached, building via mask, pick and fix a surface', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    const W = 40;
    const H = 30;
    const img = (fill: (x: number, y: number) => [number, number, number]) => {
      const px = Buffer.alloc(W * H * 4);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const [r, g, b] = fill(x, y);
          px.set([r, g, b, 255], (y * W + x) * 4);
        }
      return encodePng(W, H, px).toString('base64');
    };
    const inHouse = (x: number, y: number) => x >= 10 && x < 20 && y >= 5 && y < 25;
    const environment = img(() => [160, 160, 160]);
    const capture = img((x, y) => (inHouse(x, y) ? [176, 64, 48] : [160, 160, 160]));
    const partMap = img((x, y) => (inHouse(x, y) ? [10, 10, 60] : [0, 0, 0]));
    const answer = img((x, y) => (inHouse(x, y) ? [150, 60, 45] : [120, 150, 110]));
    const calls: any[] = [];
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: answer } }] } }] }), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 100, credits_license_max = 100 WHERE email = ?").run(email);
      const license = async () => (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;
      const body = {
        evaluationId: evaluation._id,
        style: 'photorealistic',
        capture,
        layered: true,
        environment,
        partMap,
        partLegend: [{ colour: '#0a0a3c', building: 'b1', part: 'walls', material: 'panel:redBrick' }],
        partPositions: { b1: { x: -0.2, y: 0 } },
        outputSize: '1K',
      };
      const r1 = await request(app).post('/api/render/image').set(bearer(token)).send(body).expect(200);
      // Platte (ohne Rollen) + Einsetzen (Grundbild + Maske), beide mit Nano Banana 3, ohne Temperatur
      expect(calls[0].url).toContain('gemini-nano-banana-3:generateContent');
      expect(calls[0].body.contents[0].parts[0].text).toContain('do not add any building there');
      expect(calls[0].body.generationConfig.temperature).toBeUndefined();
      const insert = calls[1].body.contents[0].parts;
      expect(insert[0].text).toMatch(/^Edit only the white area of the mask/);
      expect(insert[1].imageMetadata).toEqual({ referenceType: 'BASE_IMAGE' });
      expect(insert[2].imageMetadata).toEqual({ referenceType: 'MASK' });
      expect(calls[1].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
      expect(r1.body).toMatchObject({ layered: true, plateCached: false, editableParts: true });
      await request(app).get(r1.body.layers.environmentUrl).expect(200);
      await request(app).get(r1.body.layers.buildingUrl).expect(200).expect('Content-Type', /png/);
      expect(await license()).toBe(100 - 6);

      // gleiche Ansicht: Platte aus dem Zwischenspeicher, nur ein Bild abgerechnet
      calls.length = 0;
      const r2 = await request(app).post('/api/render/image').set(bearer(token)).send(body).expect(200);
      expect(r2.body.plateCached).toBe(true);
      expect(calls[0].body.contents[0].parts[1].imageMetadata).toEqual({ referenceType: 'BASE_IMAGE' });
      expect(await license()).toBe(100 - 9);

      // Umgebung festhalten (Nutzer 16.12.): andere Umgebungsansicht, aber Platte aus r1 – kein Plattenaufruf, Kamera gespeichert
      calls.length = 0;
      const cameraPose = { pos: [100, 80, 60], target: [0, 0, 0], fov: 35, format: '4:3' };
      const otherEnv = img(() => [90, 90, 90]);
      const locked = await request(app).post('/api/render/image').set(bearer(token)).send({ ...body, environment: otherEnv, plateFrom: r1.body._id, cameraPose }).expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].body.contents[0].parts[1].imageMetadata).toEqual({ referenceType: 'BASE_IMAGE' });
      expect(locked.body).toMatchObject({ plateCached: true, plateFrom: r1.body._id, cameraPose });
      expect(await license()).toBe(100 - 12);
      // anderes Bildformat passt nicht zur festgehaltenen Platte; unbekanntes Rendering → 404 (nichts abgerechnet)
      await request(app).post('/api/render/image').set(bearer(token)).send({ ...body, aspectRatio: '9:16', plateFrom: r1.body._id }).expect(400);
      await request(app).post('/api/render/image').set(bearer(token)).send({ ...body, plateFrom: '6b22f9990000000000000009' }).expect(404);
      expect(await license()).toBe(100 - 12);

      // Fläche anklicken und nachbessern
      const hit = await request(app).post(`/api/render/${r2.body._id}/part`).set(bearer(token)).send({ x: 15 / W, y: 15 / H }).expect(200);
      expect(hit.body.part).toEqual({ building: 1, part: 'walls', material: 'panel:redBrick' });
      expect((await request(app).post(`/api/render/${r2.body._id}/part`).set(bearer(token)).send({ x: 0.9, y: 0.9 }).expect(200)).body.part).toBeNull();
      calls.length = 0;
      const fixed = await request(app).post(`/api/render/${r2.body._id}/fix`).set(bearer(token)).send({ x: 15 / W, y: 15 / H, material: 'panel:whiteRender' }).expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].body.contents[0].parts[0].text).toContain('white mineral render');
      expect(fixed.body).toMatchObject({ fixedFrom: r2.body._id, fix: { part: 'walls', from: 'panel:redBrick', to: 'panel:whiteRender' }, editableParts: true });
      expect(fixed.body.layers).toBeTruthy();
      expect(await license()).toBe(100 - 12 - 2);
      const again = await request(app).post(`/api/render/${fixed.body._id}/part`).set(bearer(token)).send({ x: 15 / W, y: 15 / H }).expect(200);
      expect(again.body.part.material).toBe('panel:whiteRender');
      await request(app).post(`/api/render/${r2.body._id}/fix`).set(bearer(token)).send({ x: 0.9, y: 0.9, material: 'panel:whiteRender' }).expect(404);
      await request(app).post(`/api/render/${r2.body._id}/fix`).set(bearer(token)).send({ x: 0.5, y: 0.5, material: 'panel:gold' }).expect(400);

      // Grundlage der Platte mit Google 3D (Nutzer 17.12.): Vorgabe = Modell, Scan nur Vorlage; „nah am Scan“ = Scan als Grundlage
      const scan = img(() => [90, 120, 80]);
      const modelView = img(() => [200, 200, 200]);
      const googleBody = { ...body, environment: scan, environmentModel: modelView, googleBackdrop: true };
      const firstImage = () => calls[0].body.contents[0].parts[1].inlineData.data;
      calls.length = 0;
      await request(app).post('/api/render/image').set(bearer(token)).send(googleBody).expect(200);
      expect(calls[0].body.contents[0].parts[0].text).toMatch(/plain 3D model of a real place[\s\S]*second image is a photogrammetric scan/);
      expect(firstImage()).toBe(modelView);
      calls.length = 0;
      await request(app).post('/api/render/image').set(bearer(token)).send({ ...googleBody, environmentSource: 'scan' }).expect(200);
      expect(calls[0].body.contents[0].parts[0].text).toMatch(/Redraw it as a new, sharp/);
      expect(firstImage()).toBe(scan);
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('movable trees (Dok. 115 Stufe C, Dok. 117 E2–E4): sprites, plant, rearrange for free, shadow step for credits', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    const W = 40;
    const H = 30;
    const img = (fill: (x: number, y: number) => [number, number, number] | [number, number, number, number]) => {
      const px = Buffer.alloc(W * H * 4);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const c = fill(x, y);
          px.set(c.length === 4 ? c : [...c, 255], (y * W + x) * 4);
        }
      return encodePng(W, H, px).toString('base64');
    };
    const crown = (x: number, y: number) => (x - 30) ** 2 + (y - 10) ** 2 <= 16;
    const shade = (x: number, y: number) => x >= 32 && x < 37 && y >= 14 && y < 17;
    const grey = img(() => [170, 170, 170]);
    const withTree = img((x, y) => (crown(x, y) ? [60, 120, 50] : shade(x, y) ? [110, 110, 110] : [170, 170, 170]));
    const treeMap = img((x, y) => (crown(x, y) ? [0, 1, 200] : [0, 0, 0]));
    // vollständiger Baum als Sprite: Krone + Stamm, Rest durchsichtig
    const sprite = img((x, y) => (crown(x, y) || (x === 30 && y > 13 && y <= 15) ? [60, 120, 50, 255] : [0, 0, 0, 0]));
    const planted = img((x, y) => ((x - 12) ** 2 + (y - 12) ** 2 <= 16 || (x === 12 && y > 14 && y <= 18) ? [50, 110, 40, 255] : [0, 0, 0, 0]));
    let answer = withTree;
    const calls: any[] = [];
    const kindOf = (c: any) => (c.generationConfig.imageConfig.background ? 'sprite' : c.contents[0].parts.some((p: any) => p.imageMetadata?.referenceType === 'MASK') ? 'mask' : 'render');
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const c = JSON.parse(String(init.body));
        calls.push(c);
        const text = c.contents[0].parts[0].text as string;
        const data = kindOf(c) === 'sprite' ? (text.includes('Create ') ? planted : sprite) : answer;
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data } }] } }] }), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 100, credits_license_max = 100 WHERE email = ?").run(email);
      const license = async () => (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;
      const tree = { key: 1, id: 't1', kind: 'scenario', foot: { x: 30 / W, y: 14 / H }, top: { x: 30 / W, y: 6 / H }, world: { x: 5, y: 0, z: -3 }, height: 8 };
      const viewProj = Array.from({ length: 16 }, (_, i) => (i % 5 ? 0 : 1));
      const r = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, capture: withTree, treeMap, withoutTrees: grey, trees: [tree], viewProj, outputSize: '1K' })
        .expect(200);
      expect(r.body.movableTrees).toBe(true);
      expect(r.body.trees).toBeUndefined();
      const c0 = await license();

      // verschiebbar machen: ein Maskenschritt „Bäume entfernen“ und parallel je Baum ein vollständiges Objekt mit Transparenz
      answer = grey;
      calls.length = 0;
      const t = await request(app).post(`/api/render/${r.body._id}/trees`).set(bearer(token)).send({}).expect(200);
      expect(calls.map(kindOf).sort()).toEqual(['mask', 'sprite']);
      const cut = calls.find((c) => kindOf(c) === 'sprite');
      expect(cut.generationConfig.imageConfig.background).toBe('TRANSPARENT');
      expect(cut.contents[0].parts[0].text).toContain('Complete the parts of the object that are hidden');
      expect(cut.contents[0].parts.filter((p: any) => p.inlineData)).toHaveLength(2);
      expect(calls.find((c) => kindOf(c) === 'mask').contents[0].parts[0].text).toContain('remove every tree');
      expect(t.body.movableTrees).toBeUndefined();
      expect(t.body.trees.layers).toHaveLength(1);
      const layer = t.body.trees.layers[0];
      expect(layer).toMatchObject({ key: 1, id: 't1', kind: 'scenario', placed: true });
      expect(layer.area).toBeUndefined();
      // Rahmen = Deckung des Sprites (Krone 26…34, Stamm bis Zeile 15)
      expect(layer.bbox.x).toBeCloseTo(26 / W, 2);
      expect(layer.bbox.y + layer.bbox.h).toBeCloseTo(16 / H, 2);
      expect(t.body.trees.viewProj).toEqual(viewProj);
      await request(app).get(layer.url).expect(200).expect('Content-Type', /png/);
      await request(app).get(t.body.trees.clearedUrl).expect(200);
      expect(await license()).toBe(c0 - 2);
      // zweimal kostet nichts mehr
      await request(app).post(`/api/render/${r.body._id}/trees`).set(bearer(token)).send({}).expect(200);
      expect(await license()).toBe(c0 - 2);

      // neu pflanzen: ein Bild mit Transparenz, auf Fuß und Höhe gesetzt, noch nicht im Bild
      calls.length = 0;
      const pl = await request(app)
        .post(`/api/render/${r.body._id}/plant`)
        .set(bearer(token))
        .send({ items: [{ x: 10 / W, y: 25 / H, heightFrac: 0.4, world: { x: 1, y: 0, z: 2 }, height: 10, object: 'lime' }] })
        .expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].contents[0].parts[0].text).toContain('Create a mature lime tree');
      const added = pl.body.trees.layers.find((l: any) => l.key === 2);
      expect(added).toMatchObject({ placed: false, type: 'lime', foot: { x: 10 / W, y: 25 / H } });
      // unterster Punkt auf dem Fuß, Höhe = 40 % der Bildhöhe
      expect(added.bbox.y + added.bbox.h).toBeCloseTo(25 / H, 2);
      expect(added.bbox.h).toBeCloseTo(0.4, 2);
      expect(await license()).toBe(c0 - 5);
      await request(app).post(`/api/render/${r.body._id}/plant`).set(bearer(token)).send({ items: [{ x: 2, y: 0.5, heightFrac: 0.4, object: 'lime' }] }).expect(400);

      // verschieben ohne Schattenschritt: frei, kein Modellaufruf; der gepflanzte Baum kommt mit ins Bild
      calls.length = 0;
      const a = await request(app)
        .post(`/api/render/${r.body._id}/arrange`)
        .set(bearer(token))
        .send({ moves: [{ key: 1, x: 10 / W, y: 14 / H, scale: 1 }] })
        .expect(200);
      expect(calls).toHaveLength(0);
      expect(await license()).toBe(c0 - 5);
      expect(a.body.arrangedFrom).toBe(r.body._id);
      const moved = a.body.trees.layers.find((l: any) => l.key === 1);
      expect(moved.foot.x).toBeCloseTo(10 / W);
      expect(moved.bbox.x).toBeCloseTo(layer.bbox.x - 20 / W);
      expect(a.body.trees.layers.every((l: any) => l.placed)).toBe(true);
      await request(app).get(moved.url).expect(200);
      const out = await request(app).get(a.body.imageUrl).buffer(true).expect(200);
      expect(out.body.length).toBeGreaterThan(50);

      // mit Schattenschritt und Löschen: ein Maskenschritt, kostet wie eine Nachbesserung; gelöschte Ebene fällt weg
      answer = grey;
      calls.length = 0;
      const b2 = await request(app)
        .post(`/api/render/${a.body._id}/arrange`)
        .set(bearer(token))
        .send({ moves: [{ key: 1, x: 20 / W, y: 20 / H, scale: 1.1 }, { key: 2, x: 0, y: 0, scale: 1, remove: true }], blend: true })
        .expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].contents[0].parts[0].text).toContain('cast shadows');
      expect(await license()).toBe(c0 - 7);
      expect(b2.body.trees.layers.map((l: any) => l.key)).toEqual([1]);
      await request(app).post(`/api/render/${b2.body._id}/arrange`).set(bearer(token)).send({ moves: [] }).expect(400);

      // stark vergrößert: das Objekt wird scharf neu gezeichnet (ein Bild, Credits nach Kosten), kein Hochziehen der Pixel
      calls.length = 0;
      const before = await license();
      const big = await request(app)
        .post(`/api/render/${b2.body._id}/arrange`)
        .set(bearer(token))
        .send({ moves: [{ key: 1, x: 20 / W, y: 30 / H, scale: 2.5 }] })
        .expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].contents[0].parts[0].text).toContain('sharp');
      expect(calls[0].generationConfig.imageConfig.background).toBe('TRANSPARENT');
      expect(before - (await license())).toBe(3);
      expect(big.body.trees.layers.find((l: any) => l.key === 1).bbox.h).toBeGreaterThan(0);

      // Innenansicht (Stufe D): Raumangaben im Prompt, Möbel als vollständige Objekte mit eigenem Entfernen-Prompt
      answer = withTree;
      calls.length = 0;
      const chair = { ...tree, kind: 'furniture', type: 'sofa', id: 'f1' };
      const ri = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, capture: withTree, treeMap, withoutTrees: grey, trees: [chair], viewProj, outputSize: '1K', interior: { roomType: 'WOHNEN', furniture: ['sofa'], hasView: true, windowFacings: ['south'] } })
        .expect(200);
      expect(calls[0].contents[0].parts.find((x: any) => x.text).text).toContain('3D clay model of exactly this room');
      expect(ri.body.interior.roomType).toBe('WOHNEN');
      answer = grey;
      calls.length = 0;
      const ti = await request(app).post(`/api/render/${ri.body._id}/trees`).set(bearer(token)).send({}).expect(200);
      expect(calls.find((c) => kindOf(c) === 'mask').contents[0].parts[0].text).toContain('remove every piece of furniture');
      expect(calls.find((c) => kindOf(c) === 'sprite').contents[0].parts[0].text).toContain('the sofa');
      expect(ti.body.trees.layers[0]).toMatchObject({ kind: 'furniture', type: 'sofa' });
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('Dok. 117 E5–E8: populate, decompose, upload, restyle, relight, export, construction sequence, cutaway', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    const W = 40;
    const H = 30;
    const img = (fill: (x: number, y: number) => number[]) => {
      const px = Buffer.alloc(W * H * 4);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const c = fill(x, y);
          px.set(c.length === 4 ? c : [...c, 255], (y * W + x) * 4);
        }
      return encodePng(W, H, px);
    };
    const grey = img(() => [170, 170, 170]);
    const blob = img((x, y) => ((x - 8) ** 2 + (y - 20) ** 2 <= 9 ? [40, 40, 200, 255] : [0, 0, 0, 0]));
    const person = img((x, y) => (x >= 19 && x <= 21 && y >= 10 && y <= 20 ? [80, 60, 50, 255] : [0, 0, 0, 0]));
    const solid = img(() => [80, 60, 50, 255]);
    const calls: any[] = [];
    try {
      ctx.cfg.geminiApiKey = 'test-key';
      const batches: Record<string, any[]> = {};
      const answerOf = (c: any) => {
        const text = c.contents[0].parts[0].text as string;
        return [{ inlineData: { mimeType: 'image/png', data: (c.generationConfig.imageConfig.background ? (text.includes('Create ') ? solid : person) : grey).toString('base64') } }];
      };
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        // Stapelbetrieb: anlegen, abfragen (fertig), Hochskalieren über die Interactions-API
        if (url.includes(':batchGenerateContent')) {
          const b = JSON.parse(String(init!.body));
          const name = `batches/b${Object.keys(batches).length + 1}`;
          batches[name] = b.batch.input_config.requests.requests;
          return new Response(JSON.stringify({ name, metadata: { state: 'BATCH_STATE_PENDING' } }), { status: 200 });
        }
        const bm = url.match(/\/(batches\/b\d+)$/);
        if (bm) {
          const reqs = batches[bm[1]!]!;
          const inlined = reqs.map((r: any) => ({ response: { candidates: [{ content: { parts: answerOf(r.request) } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1680, thoughtsTokenCount: 4000, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1680 }] } }, metadata: r.metadata }));
          return new Response(JSON.stringify({ name: bm[1], metadata: { state: 'BATCH_STATE_SUCCEEDED', output: { inlinedResponses: { inlinedResponses: inlined } } }, done: true }), { status: 200 });
        }
        if (url.endsWith('/interactions')) {
          const b = JSON.parse(String(init!.body));
          calls.push(b);
          return new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: grey.toString('base64') }] }] }), { status: 200 });
        }
        const c = JSON.parse(String(init!.body));
        calls.push(c);
        const text = c.contents[0].parts[0].text as string;
        const parts = text.startsWith('Decompose')
          ? [grey, blob].map((d, i) => ({ inlineData: { mimeType: i ? 'image/png' : 'image/png', data: d.toString('base64') } }))
          : [{ inlineData: { mimeType: 'image/png', data: (c.generationConfig.imageConfig.background ? (text.includes('Create ') ? solid : person) : grey).toString('base64') } }];
        return new Response(JSON.stringify({ candidates: [{ content: { parts } }] }), { status: 200 });
      });
      const { token, email } = await signupAndLogin();
      const { evaluation } = await ownScenario(token);
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 200, credits_license_max = 200 WHERE email = ?").run(email);
      const license = async () => (await request(app).get('/api/user/credits').set(bearer(token))).body.license as number;

      // E6: eigenes Foto hochladen (kostenlos) und zerlegen: Ebene 0 = Platte, übrige = Objekte
      const photo = encodePng(100, 80, Buffer.alloc(100 * 80 * 4, 170));
      const up = await request(app).post('/api/render/upload').set(bearer(token)).send({ evaluationId: evaluation._id, image: photo.toString('base64') });
      if (up.status !== 200) console.log('UPLOAD', up.status, up.body);
      expect(up.status).toBe(200);
      expect(up.body).toMatchObject({ uploaded: true, decomposable: true });
      const c0 = await license();
      calls.length = 0;
      const dec = await request(app).post(`/api/render/${up.body._id}/decompose`).set(bearer(token)).send({}).expect(200);
      expect(calls).toHaveLength(1);
      expect(dec.body.trees.layers).toHaveLength(1);
      expect(dec.body.trees.layers[0]).toMatchObject({ kind: 'object', placed: true });
      expect(dec.body.trees.layers[0].foot.y).toBeCloseTo(24 / H, 1);
      expect(dec.body.decomposable).toBeUndefined();
      expect(await license()).toBe(c0 - 2);
      // zerlegte Objekte lassen sich ohne Kamera verschieben (ohne Skalieren)
      const mv = await request(app).post(`/api/render/${up.body._id}/arrange`).set(bearer(token)).send({ moves: [{ key: 1, x: 30 / W, y: 24 / H, scale: 1 }] }).expect(200);
      expect(mv.body.trees.layers[0].foot.x).toBeCloseTo(30 / W);
      // Personen setzen (Katalog) – ohne Kamera kein Beleben
      await request(app).post(`/api/render/${up.body._id}/populate`).set(bearer(token)).send({ count: 2 }).expect(409);
      const pl = await request(app)
        .post(`/api/render/${up.body._id}/plant`)
        .set(bearer(token))
        .send({ items: [{ x: 0.5, y: 0.8, heightFrac: 0.3, object: 'person' }, { x: 0.2, y: 0.9, heightFrac: 0.2, object: 'car' }] })
        .expect(200);
      expect(pl.body.trees.layers.filter((l: any) => !l.placed).map((l: any) => l.kind).sort()).toEqual(['car', 'person']);
      expect(calls.at(-1).contents[0].parts[0].text).toMatch(/parked mid-size car|one person walking/);

      // E7: Ebenen-Export als ZIP
      const zip = await request(app).get(`/api/render/${dec.body._id}/layers.zip`).set(bearer(token)).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200).expect('Content-Type', /zip/);
      const names = (zip.body as Buffer).toString('latin1');
      expect(names).toContain('00-bild');
      expect(names).toContain('04-ohne-objekte');
      expect(names).toContain('objekte/01-object.png');

      // E5: Rendering mit Kamera und Gehwegpunkten → Beleben setzt Personen auf den Gehweg
      const cam = (() => {
        // Blick nach −z aus 1,6 m Höhe, 60° Öffnung, 4:3
        const f = 1 / Math.tan(Math.PI / 6);
        const a = 4 / 3;
        const n = 0.5;
        const fa = 500;
        const P = [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, -(fa + n) / (fa - n), -1, 0, 0, (-2 * fa * n) / (fa - n), 0];
        const V = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.6, 0, 1];
        const out = new Array(16).fill(0);
        for (let c = 0; c < 4; c++) for (let r2 = 0; r2 < 4; r2++) for (let k = 0; k < 4; k++) out[c * 4 + r2] += P[k * 4 + r2]! * V[c * 4 + k]!;
        return out;
      })();
      const tree = { key: 1, id: 't1', kind: 'scenario', foot: { x: 0.5, y: 0.7 }, top: { x: 0.5, y: 0.3 }, world: { x: 0, y: 0, z: -20 }, height: 8 };
      const treeMap = img((x, y) => (x >= 18 && x <= 22 && y >= 9 && y <= 21 ? [0, 1, 200] : [0, 0, 0]));
      const r = await request(app)
        .post('/api/render/image')
        .set(bearer(token))
        .send({ evaluationId: evaluation._id, capture: grey.toString('base64'), treeMap: treeMap.toString('base64'), withoutTrees: grey.toString('base64'), trees: [tree], viewProj: cam, walkPoints: [[-3, 0, -12], [3, 0, -10], [-2, 0, -25]], outputSize: '1K' })
        .expect(200);
      await request(app).post(`/api/render/${r.body._id}/trees`).set(bearer(token)).send({}).expect(200);
      calls.length = 0;
      const pop = await request(app).post(`/api/render/${r.body._id}/populate`).set(bearer(token)).send({ count: 3 }).expect(200);
      const people = pop.body.trees.layers.filter((l: any) => l.kind === 'person');
      expect(people).toHaveLength(3);
      expect(calls).toHaveLength(3);
      // Füße unter dem Horizont, Bildhöhe nimmt nach hinten ab
      for (const p of people) expect(p.foot.y).toBeGreaterThan(0.5);
      expect(people.every((p: any) => p.world.y === 0)).toBe(true);

      // E7: anderer Stil (neues Bild, Verweis), Tag bis Nacht (Serie)
      const c1 = await license();
      const rs = await request(app).post(`/api/render/${r.body._id}/restyle`).set(bearer(token)).send({ style: 'lineAndWash' }).expect(200);
      expect(rs.body).toMatchObject({ style: 'lineAndWash', restyledFrom: r.body._id, movableTrees: true });
      expect(rs.body.trees).toBeUndefined();
      expect(await license()).toBe(c1 - 3);
      calls.length = 0;
      const rl = await request(app).post(`/api/render/${r.body._id}/relight`).set(bearer(token)).send({ lights: ['morning', 'night'] }).expect(200);
      expect(rl.body.renders).toHaveLength(2);
      expect(rl.body.renders.map((x: any) => x.light).sort()).toEqual(['morning', 'night']);
      expect(rl.body.renders[0].series).toBe(rl.body.renders[1].series);
      expect(calls.map((c) => c.contents[0].parts[0].text).join(' ')).toContain('Windows glow');
      expect(await license()).toBe(c1 - 3 - 4);

      // E8: Bauablauf und Schnitt brauchen Geschosskarte + Umgebungsplatte (hier direkt hinterlegt): 3 Geschosse + Dach
      await request(app).post(`/api/render/${r.body._id}/sequence`).set(bearer(token)).send({}).expect(409);
      const row = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(r.body._id) as { image_path: string; params: string };
      const dir = path.join(ctx.cfg.filesDir, path.posix.dirname(row.image_path));
      const floors = img((x, y) => (x >= 25 && x < 35 && y >= 6 && y < 24 ? [1, y < 8 ? 255 : y < 13 ? 3 : y < 18 ? 2 : 1, 77] : [0, 0, 0]));
      fs.writeFileSync(path.join(dir, 'floors.png'), floors);
      fs.writeFileSync(path.join(dir, 'layer-environment.png'), img(() => [90, 140, 200]));
      ctx.db.prepare('UPDATE renders SET params = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(row.params), layerFiles: { environment: 'layer-environment.png', building: 'layer-environment.png' } }), r.body._id);
      const seq = await request(app).post(`/api/render/${r.body._id}/sequence`).set(bearer(token)).send({}).expect(200);
      expect(seq.body.sequence.map((s: any) => s.floors)).toEqual([0, 1, 2, 3]);
      const frame1 = await request(app).get(seq.body.sequence[1].url).buffer(true).expect(200);
      const { loadImage } = await import('@napi-rs/canvas');
      const f1 = await loadImage(frame1.body);
      const cv = (await import('@napi-rs/canvas')).createCanvas(f1.width, f1.height);
      cv.getContext('2d').drawImage(f1, 0, 0);
      const at = (x: number, y: number) => Array.from(cv.getContext('2d').getImageData(Math.round((x / W) * f1.width), Math.round((y / H) * f1.height), 1, 1).data.slice(0, 3));
      // Geschoss 3 noch nicht gebaut → Platte (blau); Geschoss 1 → Ergebnis (grau)
      expect(at(30, 11)[2]).toBeGreaterThan(180);
      expect(at(30, 21)[0]).toBeGreaterThan(150);
      calls.length = 0;
      const cut = await request(app).post(`/api/render/${r.body._id}/cutaway`).set(bearer(token)).send({}).expect(200);
      expect(cut.body.cutawayFrom).toBe(r.body._id);
      expect(calls[0].contents[0].parts[0].text).toContain('dollhouse');
      expect(calls[0].contents[0].parts.filter((p: any) => p.inlineData)).toHaveLength(3);
      const z2 = await request(app).get(`/api/render/${r.body._id}/layers.zip`).set(bearer(token)).buffer(true).parse((res2, cb) => {
        const chunks: Buffer[] = [];
        res2.on('data', (c: Buffer) => chunks.push(c));
        res2.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect((z2.body as Buffer).toString('latin1')).toContain('bauablauf/01-geschoss-1');

      // Ebenen als PSD (Photoshop-Kopf, Ebenen benannt)
      const psd = await request(app).get(`/api/render/${r.body._id}/layers.psd`).set(bearer(token)).buffer(true).parse((res2, cb) => {
        const chunks: Buffer[] = [];
        res2.on('data', (c: Buffer) => chunks.push(c));
        res2.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect((psd.body as Buffer).subarray(0, 4).toString('latin1')).toBe('8BPS');
      expect((psd.body as Buffer).toString('latin1')).toContain('Fertiges Bild');

      // Hochskalieren: Aufgabe „upscale“ ohne Text, einmal je Stufe, danach aus der Ablage
      calls.length = 0;
      const u4 = await request(app).post(`/api/render/${r.body._id}/upscale`).set(bearer(token)).send({ size: '4K' }).expect(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ generation_config: { image_config: { task: 'upscale' } }, response_format: { image_size: '4K' } });
      expect(calls[0].input.every((x: any) => x.type === 'image')).toBe(true);
      await request(app).get(u4.body.upscaled['4K']).expect(200);
      await request(app).post(`/api/render/${r.body._id}/upscale`).set(bearer(token)).send({ size: '4K' }).expect(200);
      expect(calls).toHaveLength(1);

      // Stapelbetrieb: Tag bis Nacht und Bauablauf mit KI zum halben Preis, abgeholt vom Zeitgeber
      const c2 = await license();
      const rb = await request(app).post(`/api/render/${r.body._id}/relight`).set(bearer(token)).send({ lights: ['dusk', 'night'], batch: true }).expect(202);
      expect(rb.body.renders).toHaveLength(0);
      expect(rb.body.source.batchJobs).toMatchObject([{ kind: 'relight', state: 'running' }]);
      const sb = await request(app).post(`/api/render/${r.body._id}/sequence`).set(bearer(token)).send({ ai: true, batch: true }).expect(202);
      expect(sb.body.batchJobs).toHaveLength(2);
      expect(await license()).toBe(c2);
      await (ctx as any).pollRenderBatches();
      const list = (await request(app).get(`/api/render/evaluation/${evaluation._id}`).set(bearer(token))).body as any[];
      const relit = (Array.isArray(list) ? list : (list as any).renders ?? []).filter((x: any) => x.batch && x.relitFrom === r.body._id);
      expect(relit.map((x: any) => x.light).sort()).toEqual(['dusk', 'night']);
      const after = ctx.db.prepare('SELECT params FROM renders WHERE id = ?').get(r.body._id) as { params: string };
      const pa = JSON.parse(after.params);
      expect(pa.batchJobs).toBeUndefined();
      expect(pa.sequenceAi).toBe(true);
      // halber Preis je Bild: 0,05 $ Bild + Denken → je Bild 1 Credit Untergrenze, insgesamt weniger als sofort
      const spent = c2 - (await license());
      expect(spent).toBeGreaterThan(0);
      expect(spent).toBeLessThan(2 * 2 + 2 * 3);
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
    }
  });

  it('signup protection: disposable domains, accounts per network, Turnstile', async () => {
    const realFetch = globalThis.fetch;
    const prev = { ...ctx.cfg };
    const base = { password: 'super-secret-pass', firstName: 'Erika', lastName: 'Muster', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Wegwerf-Adressen (auch Subdomains und zusätzliche Domains aus der Konfiguration)
      const v = await request(app).post('/api/auth/validate-email').send({ email: 'x@mailinator.com' }).expect(200);
      expect(v.body.disposable).toBe(true);
      expect((await request(app).post('/api/auth/validate-email').send({ email: 'x@gmail.com' })).body.disposable).toBe(false);
      const d = await request(app).post('/api/auth/signup').send({ ...base, email: `a${Date.now()}@inbox.yopmail.com` }).expect(400);
      expect(d.body.reason).toBe('DISPOSABLE_EMAIL');
      ctx.cfg.extraDisposableDomains = ['wegwerf.example'];
      await request(app).post('/api/auth/signup').send({ ...base, email: `b${Date.now()}@wegwerf.example` }).expect(400);

      // Konten je Netz und 24 h
      const net = (ctx.db.prepare('SELECT signup_net FROM users WHERE signup_net IS NOT NULL LIMIT 1').get() as { signup_net: string }).signup_net;
      const fromNet = (ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE signup_net = ?').get(net) as { n: number }).n;
      ctx.cfg.signupsPerNetPerDay = fromNet;
      await request(app).post('/api/auth/signup').send({ ...base, email: `c${Date.now()}@example.com` }).expect(429);
      ctx.cfg.signupsPerNetPerDay = 1e6;

      // Turnstile: Site-Key nur mit Secret, Token Pflicht, Antwort von Cloudflare entscheidet
      expect((await request(app).get('/api/auth/signup-config').expect(200)).body.turnstileSiteKey).toBeNull();
      ctx.cfg.turnstileSiteKey = '0x-site';
      ctx.cfg.turnstileSecret = '0x-secret';
      expect((await request(app).get('/api/auth/signup-config')).body.turnstileSiteKey).toBe('0x-site');
      await request(app).post('/api/auth/signup').send({ ...base, email: `d${Date.now()}@example.com` }).expect(400);
      let reply: { status: number; body: Record<string, unknown> } = { status: 200, body: { success: false, 'error-codes': ['invalid-input-response'] } };
      let form = '';
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        expect(url).toContain('challenges.cloudflare.com/turnstile/v0/siteverify');
        form = String(init.body);
        return new Response(JSON.stringify(reply.body), { status: reply.status });
      });
      const signup = (n: string, token: unknown = 'tok') => request(app).post('/api/auth/signup').send({ ...base, email: `${n}${Date.now()}@example.com`, turnstileToken: token });
      await signup('e').expect(400);
      await signup('e2', 'x'.repeat(2049)).expect(400);
      // falsche Aktion oder fremder Hostname: abgelehnt
      reply = { status: 200, body: { success: true, action: 'login', hostname: 'localhost' } };
      await signup('e3').expect(400);
      reply = { status: 200, body: { success: true, action: 'signup', hostname: 'evil.example' } };
      await signup('e4').expect(400);
      // Cloudflare nicht erreichbar / Fehlerstatus: 503, kein Konto
      reply = { status: 500, body: {} };
      await signup('e5').expect(503);
      reply = { status: 200, body: { success: true, action: 'signup', hostname: 'localhost' } };
      expect(ctx.cfg.turnstileHostnames).toEqual(['localhost']);
      await signup('f').expect(200);
      expect(form).toContain('secret=0x-secret');
      expect(form).toContain('response=tok');
    } finally {
      vi.stubGlobal('fetch', realFetch);
      Object.assign(ctx.cfg, prev);
      log.mockRestore();
      warn.mockRestore();
    }
  });

  it('chat answers statistics questions via SSE and renames with approval', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    const res = await request(app)
      .post(`/api/chat/project/${projectId}/messages`)
      .set(bearer(token))
      .set('Accept', 'text/event-stream')
      .send({ content: 'What is the GFA?', context: { evaluationId: evaluation._id, selection: [] }, mode: 'ask-for-approval' })
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = String(res.body)
      .split('\n\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l.replace(/^data: /, '')));
    expect(events.some((e) => e.type === 'tool' && e.tool.name === 'read_statistics')).toBe(true);
    expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toContain('GFA');
    expect(events.at(-1).type).toBe('done');

    const rename = await request(app)
      .post(`/api/chat/project/${projectId}/messages`)
      .set(bearer(token))
      .send({ content: 'Rename the scenario to "Agent Variante"', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' })
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    const ev2 = String(rename.body)
      .split('\n\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l.replace(/^data: /, '')));
    const approval = ev2.find((e) => e.type === 'tool' && e.tool.type === 'approval');
    expect(approval.tool.status).toBe('pending');
    await request(app)
      .post(`/api/chat/project/${projectId}/approve`)
      .set(bearer(token))
      .send({ approvalId: approval.tool.approvalId, mode: 'ask-for-approval' })
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    const renamed = await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token)).expect(200);
    expect(renamed.body.name).toBe('Agent Variante');

    const history = await request(app).get(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    expect(history.body.messages.length).toBe(4);
  });

  it('mapbox layers, billing plans and user settings', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const layers = await request(app).get('/api/mapbox/layer').query({ longitude: 13.759, latitude: 51.071 }).set(bearer(token)).expect(200);
    expect(layers.body.length).toBeGreaterThanOrEqual(12);
    expect(layers.body.find((l: { layerId: string }) => l.layerId === 'saxony-flood-zones')).toMatchObject({ isLive: false, metadata: { group: 'environment', region: 'SN' } });
    // nicht mehr in der Kartenliste (22.11.2026): Luftbild/Grundkarte, Flurstücke, Zensus, Bodenrichtwerte
    for (const id of ['mapbox-satellite', 'sn-dop', 'de-topplus', 'saxony-cadastral-parcels', 'de-zensus-einwohner', 'sn-brw'])
      expect(layers.body.some((l: { layerId: string }) => l.layerId === id)).toBe(false);
    // outside Saxony the Saxon layers disappear (maxBounds filter)
    const berlin = await request(app).get('/api/mapbox/layer').query({ longitude: 15.5, latitude: 52.5 }).set(bearer(token)).expect(200);
    expect(berlin.body.some((l: { layerId: string }) => l.layerId.startsWith('saxony-'))).toBe(false);
    const plans = await request(app).get('/api/billing/plans').set(bearer(token)).expect(200);
    // Tarife wie plotra.ai/preise (18.11.2026): Pro 79 € ohne Grundrisse, Studio 249 € mit Grundrissen
    expect(plans.body.map((p: { planType: string }) => p.planType)).toEqual(['FREE', 'PRO', 'STUDIO', 'ENTERPRISE']);
    expect(plans.body.find((p: { planType: string }) => p.planType === 'PRO')).toMatchObject({ monthlyPriceCents: 7900, credits: 1000, floorPlans: false });
    expect(plans.body.find((p: { planType: string }) => p.planType === 'STUDIO')).toMatchObject({ monthlyPriceCents: 24900, credits: 2500, floorPlans: true, trial: { days: 7, requiresCommitment: 'year' } });
    await request(app).post('/api/billing/checkout').set(bearer(token)).send({ priceId: 'price_x' }).expect(501);
    await request(app).get('/api/property-search').query({ q: 'Alaunplatz' }).set(bearer(token)).expect(200, []);
    const s = await request(app).patch('/api/user/settings').set(bearer(token)).send({ aiChatMode: 'read-only' }).expect(200);
    expect(s.body.aiChatMode).toBe('read-only');
    await request(app).patch('/api/user/settings').set(bearer(token)).send({ aiChatMode: 'ask-for-approval' }).expect(200);
  });
});

/* ---------------- context buildings ---------------- */

describe('context buildings', () => {
  it('clips footprints to the context bounds', async () => {
    const { clipRing } = await import('../src/lib/contextBuilder.js');
    const ring: [number, number][] = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
    const out = clipRing(ring, [1, -1, 3, 3]);
    expect(out[0]).toEqual(out[out.length - 1]);
    expect(Math.min(...out.map((p) => p[0]))).toBe(1);
    expect(clipRing(ring, [5, 5, 6, 6])).toEqual([]);
  });

  it('stores edited context buildings (height delta, hidden, removed) via PATCH', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId } = await demoScenario(token);
    const buildings = [
      { mapboxBuildingId: 1, parts: [{ footprints: [[[[13.7, 51.06], [13.7001, 51.06], [13.7001, 51.0601], [13.7, 51.06]]]], height: 9 }], heightDelta: 6, elevation: 0, hidden: false },
      { mapboxBuildingId: 2, parts: [{ footprints: [], height: 3 }], heightDelta: 0, elevation: 0, hidden: true },
    ];
    await request(app).patch(`/api/project/context-buildings/${projectId}`).set(bearer(token)).send({ buildings }).expect(200);
    const ctxRes = await request(app).get(`/api/project/${projectId}/context`).set(bearer(token)).expect(200);
    expect(ctxRes.body.context.buildings).toEqual(buildings);
    expect(ctxRes.body.context.terrain).toBeNull();
  });
});

describe('context trees', () => {
  it('stores edited context trees (hidden, removed, extra fields kept) via PATCH', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId } = await demoScenario(token);
    const trees = [
      { id: 't1', position: [13.7, 51.06], elevation: 0, height: 19, crownDiameter: 15, species: 'Gemeine Robinie', source: 'register', hidden: false },
      { id: 't2', position: [13.701, 51.06], elevation: 0, height: 8, source: 'osm', hidden: true },
    ];
    await request(app).patch(`/api/project/context-trees/${projectId}`).set(bearer(token)).send({ trees }).expect(200);
    const res = await request(app).get(`/api/project/${projectId}/context`).set(bearer(token)).expect(200);
    expect(res.body.context.trees).toEqual(trees);
  });
});

/* ---------------- map layers ---------------- */

describe('map layers', () => {
  it('imports static and live layers, persists state, reorders and removes', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId } = await demoScenario(token);
    const bbox = [1528718.36, 6632187.16, 1529502.79, 6632971.54];
    const st = await request(app).post('/api/project-layer').set(bearer(token)).send({ projectId, layerId: 'germany-road-noise-lden', bbox, width: 4096, height: 4096 }).expect(200);
    expect(st.body.layer).toMatchObject({ type: 'static', layerName: 'Straßenlärm Lden', category: 'environment', available: true, isVisible: true, opacity: 1, stackIndex: 0, width: 4096 });
    expect(st.body.warning).toMatch(/did not return an image/); // offline in tests
    await request(app).post('/api/project-layer').set(bearer(token)).send({ projectId, layerId: 'germany-road-noise-lden', bbox, width: 4096, height: 4096 }).expect(409);
    await request(app).post('/api/project-layer').set(bearer(token)).send({ projectId, layerId: 'germany-rail-noise-lden' }).expect(400);
    const live = await request(app).post('/api/project-layer').set(bearer(token)).send({ projectId, layerId: 'mapbox-satellite' }).expect(200);
    expect(live.body.layer).toMatchObject({ type: 'live', stackIndex: 1 });
    expect(live.body.layer.serviceUrl).toContain('/tiles/512/{z}/{x}/{y}');
    // größerer Ausschnitt für den Standort-Plan: nur rund um das Projekt, begrenzte Größe; ohne Netz kein Bild
    const area = (b: number[]) => request(app).get(`/api/project-layer/${st.body.layer._id}/area`).query({ bbox: b.join(',') }).set(bearer(token));
    await area([bbox[0]! - 1500, bbox[1]! - 1500, bbox[2]! + 1500, bbox[3]! + 1500]).expect(404);
    await area([bbox[0]! - 9000, bbox[1]!, bbox[2]! + 9000, bbox[3]!]).expect(400);
    await area([bbox[0]! + 50_000, bbox[1]!, bbox[2]! + 50_000, bbox[3]!]).expect(400);
    await request(app).get(`/api/project-layer/${st.body.layer._id}/area`).set(bearer(token)).expect(400);
    await request(app).get(`/api/project-layer/${live.body.layer._id}/area`).query({ bbox: bbox.join(',') }).set(bearer(token)).expect(404);
    await request(app).post(`/api/project-layer/${st.body.layer._id}/state`).set(bearer(token)).send({ isVisible: false, opacity: 0.4 }).expect(200, 'OK');
    await request(app).post('/api/project-layer/reorder').set(bearer(token)).send({ projectId, orderedIds: [live.body.layer._id, st.body.layer._id] }).expect(200);
    const list = await request(app).get(`/api/project-layer/${projectId}`).set(bearer(token)).expect(200);
    // das Luftbild ist nicht mehr in der Kartenliste (Kartenumschalter unten rechts) und wird ausgefiltert
    expect(list.body.map((l: { layerId: string; stackIndex: number }) => [l.layerId, l.stackIndex])).toEqual([['germany-road-noise-lden', 1]]);
    expect(list.body[0]).toMatchObject({ isVisible: false, opacity: 0.4 });
    const previews = await request(app).get(`/api/project-layer/previews/${projectId}`).set(bearer(token)).expect(200);
    expect(previews.body.length).toBeGreaterThan(10);
    expect(previews.body.every((p: { status: string; imageUrl: null }) => p.status === 'unknown' && p.imageUrl === null)).toBe(true);
    await request(app).delete(`/api/project-layer/${st.body.layer._id}`).set(bearer(token)).expect(200);
    await request(app).delete(`/api/project-layer/${live.body.layer._id}`).set(bearer(token)).expect(200);
    expect((await request(app).get(`/api/project-layer/${projectId}`).set(bearer(token))).body).toEqual([]);
  });

  it('uploads images and PDFs (one image per page) and creates references on the shared stack', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId } = await demoScenario(token);
    const png = encodePng(4, 2, Buffer.alloc(32, 120));
    const img = await request(app).post('/api/file-upload/upload').set(bearer(token)).field('projectId', projectId).attach('file', png, { filename: 'TEST_plan.png', contentType: 'image/png' }).expect(200);
    expect(img.body).toMatchObject({ type: 'image', originalFileName: 'TEST_plan.png' });
    expect(img.body.urls).toHaveLength(1);
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 297]>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 297 420]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
    );
    const up = await request(app).post('/api/file-upload/upload').set(bearer(token)).field('projectId', projectId).attach('file', pdf, { filename: 'TEST_plan.pdf', contentType: 'application/pdf' }).expect(200);
    expect(up.body.type).toBe('pdf');
    expect(up.body.urls).toEqual([expect.stringMatching(/page-1\.png$/), expect.stringMatching(/page-2\.png$/)]);
    const page = await request(app).get(up.body.urls[1]).set(bearer(token)).expect(200);
    expect(page.headers['content-type']).toMatch(/png/);
    const ref = await request(app)
      .post('/api/reference')
      .set(bearer(token))
      .send({ projectId, fileId: up.body.fileId, originalFileName: 'TEST_plan.pdf', name: 'TEST_plan', type: 'pdf', pageNumber: 2 })
      .expect(200);
    expect(ref.body).toMatchObject({ name: 'TEST_plan', pageNumber: 2, stackIndex: 0, isVisible: true, isLocked: false, opacity: 1 });
    expect(ref.body.imageUrl).toMatch(/page-2\.png$/);
    const ring = [[13.7, 51.07], [13.71, 51.07], [13.71, 51.06], [13.7, 51.06], [13.7, 51.07]];
    const patched = await request(app).patch(`/api/reference/${ref.body._id}`).set(bearer(token)).send({ coordinates: ring, opacity: 0.5 }).expect(200);
    expect(patched.body).toMatchObject({ coordinates: ring, opacity: 0.5 });
    await request(app).post('/api/file-upload/upload').set(bearer(token)).field('projectId', projectId).attach('file', Buffer.from('x'), { filename: 'a.txt', contentType: 'text/plain' }).expect(400);
    await request(app).delete(`/api/reference/${ref.body._id}`).set(bearer(token)).expect(200);
    await request(app).get(up.body.urls[0]).set(bearer(token)).expect(404); // file removed with its last reference
  });

  it('detects fully transparent PNGs (noData) and fills service URLs', async () => {
    const { isFullyTransparent } = await import('../src/lib/layerImages.js');
    const { fillServiceUrl, layerCatalog } = await import('../src/lib/layerCatalog.js');
    const clear = encodePng(4, 4, Buffer.alloc(64, 0));
    const one = Buffer.alloc(64, 0);
    one[4 * 5 + 3] = 255;
    expect(isFullyTransparent(clear)).toBe(true);
    expect(isFullyTransparent(encodePng(4, 4, one))).toBe(false);
    const cat = layerCatalog(ctx.cfg);
    const arc = cat.find((l) => l.layerId === 'saxony-flood-zones')!;
    expect(fillServiceUrl(arc.serviceUrl, [1, 2, 3, 4], 4096, 2048)).toContain('bbox=1,2,3,4&bboxSR=3857&imageSR=3857&size=4096,2048');
    const w = cat.find((l) => l.layerId === 'germany-road-noise-lden')!;
    expect(fillServiceUrl(w.serviceUrl, [1, 2, 3, 4], 4096, 2048)).toContain('layers=27,30&styles=&crs=EPSG:3857&bbox=1,2,3,4&width=4096&height=2048');
  });
});

/* ---------------- socket.io ---------------- */

describe('socket.io', () => {
  it('authenticates with auth.token, joins project rooms and receives evaluationUpdated + onCreditsChanged', async () => {
    const server = http.createServer(app);
    const io = attachSocket(server, ctx);
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as AddressInfo).port;
    try {
      const { token } = await loginAs(DEMO_EMAIL);
      const { projectId, evaluation } = await demoScenario(token);

      const rejected = ioClient(`http://localhost:${port}`, { path: '/api-event', auth: { token: 'bad' }, transports: ['websocket'] });
      const err = await new Promise<Error>((r) => rejected.on('connect_error', r));
      expect(err.message).toMatch(/Invalid access token/);
      rejected.close();

      const socket = ioClient(`http://localhost:${port}`, { path: '/api-event', auth: { token }, transports: ['websocket'], upgrade: false });
      const firstCredits = new Promise((r) => socket.once('onCreditsChanged', r));
      await new Promise<void>((r) => socket.on('connect', () => r()));
      await firstCredits;
      const ack = await new Promise<{ ok: boolean }>((r) => socket.emit('joinRoom', { type: 'project', id: projectId }, r));
      expect(ack.ok).toBe(true);

      const updated = new Promise<{ evaluationId: string }>((r) => socket.once('evaluationUpdated', r));
      const credits = new Promise<{ free: number }>((r) => socket.once('onCreditsChanged', r));
      await request(server)
        .patch(`/api/evaluation/${evaluation._id}`)
        .set(bearer(token))
        .send({ plotraObjects: [...evaluation.plotraObjects, { id: 'tree-socket', type: 'tree', transformation: { position: { x: 4, y: 4 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } }], globalInputs: evaluation.config, expectedChecksum: evaluation.checksum })
        .expect(200);
      expect((await updated).evaluationId).toBe(evaluation._id);
      expect(typeof (await credits).free).toBe('number');
      socket.close();
    } finally {
      io.close();
      ctx.rt.io = null;
      await new Promise((r) => server.close(r));
    }
  });
});


/* ---------------- PLOTRA Agent with Claude (scripted model, no network) ---------------- */

type Block = Record<string, unknown>;
interface Recorded { messages: { role: string; content: unknown }[] }

function scriptedLLM(turns: ((req: Recorded) => { content: Block[]; stop_reason: string })[]) {
  const requests: Recorded[] = [];
  let k = 0;
  return {
    requests,
    llm: {
      async turn(req: Recorded, onText: (t: string) => void) {
        requests.push(JSON.parse(JSON.stringify(req)));
        const next = turns[k++];
        if (!next) throw new Error('no scripted turn left');
        const out = next(req);
        for (const b of out.content) if (b.type === 'text') onText(String(b.text));
        return { id: `msg_${k}`, type: 'message', role: 'assistant', model: 'scripted', content: out.content, stop_reason: out.stop_reason, usage: {} } as never;
      },
    },
  };
}

async function sse(path: string, token: string, body: unknown) {
  const res = await request(app)
    .post(path)
    .set(bearer(token))
    .send(body)
    .buffer(true)
    .parse((r, cb) => {
      let data = '';
      r.on('data', (c: Buffer) => (data += c.toString()));
      r.on('end', () => cb(null, data));
    })
    .expect(200);
  return String(res.body)
    .split('\n\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l.replace(/^data: /, '')));
}

const toolResults = (req: Recorded) => (req.messages.at(-1)!.content as Block[]).filter((b) => b.type === 'tool_result');

describe('PLOTRA Agent (Claude)', () => {
  it('reads the scenario with a tool, streams the answer and keeps thinking blocks unchanged', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const thinking = { type: 'thinking', thinking: '', signature: 'sig-abc' };
    const s = scriptedLLM([
      () => ({ content: [thinking, { type: 'tool_use', id: 'tu_1', name: 'get_scenario', input: {} }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.tool_use_id).toBe('tu_1');
        expect(String(r.content)).toContain(evaluation.name);
        return { content: [{ type: 'text', text: 'The scenario has one zone.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'What is on the site?', context: { evaluationId: evaluation._id, selection: [{ id: 'x1', type: 'zone' }] }, mode: 'ask-for-approval' });
    expect(events.some((e) => e.type === 'tool' && e.tool.name === 'get_scenario' && e.tool.status === 'finished')).toBe(true);
    expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('The scenario has one zone.');
    expect(events.at(-1).type).toBe('done');
    // context block with mode and selection, then the user's text
    const first = s.requests[0].messages[0].content as Block[];
    expect(String(first[0].text)).toContain('Chat mode: ask-for-approval');
    expect(String(first[0].text)).toContain('zone x1');
    expect(first[1].text).toBe('What is on the site?');
    // the assistant turn is passed back unchanged (thinking block with signature)
    expect((s.requests[1].messages[1].content as Block[])[0]).toEqual(thinking);
  });

  it('asks for approval before a change and continues the loop after approval', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_r', name: 'rename_scenario', input: { name: 'Claude Variante' } }], stop_reason: 'tool_use' }),
      (req) => {
        expect(toolResults(req)[0]).toMatchObject({ tool_use_id: 'tu_r' });
        expect(toolResults(req)[0].is_error).toBeUndefined();
        return { content: [{ type: 'text', text: 'Renamed.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Rename it', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' });
    const approval = events.find((e) => e.type === 'tool' && e.tool.type === 'approval');
    expect(approval.tool).toMatchObject({ status: 'pending', name: 'rename_scenario' });
    expect(s.requests).toHaveLength(1);
    // not renamed yet
    expect((await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.name).toBe(evaluation.name);
    const after = await sse(`/api/chat/project/${projectId}/approve`, token, { approvalId: approval.tool.approvalId, mode: 'ask-for-approval', context: { evaluationId: evaluation._id } });
    expect(after.some((e) => e.type === 'tool' && e.tool.name === 'rename_scenario' && e.tool.status === 'finished')).toBe(true);
    expect(after.at(-1).type).toBe('done');
    expect((await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.name).toBe('Claude Variante');
    expect(ctx.rt.log.some((l) => l.event === 'evaluationUpdated' && (l.payload as Block).source === 'agent')).toBe(true);
    // restore the name for the other tests
    await request(app).patch('/api/evaluation').set(bearer(token)).send({ evaluationId: evaluation._id, updates: { name: evaluation.name } }).expect(200);
  });

  it('refuses write tools in read-only mode and reports a denial with the next message', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_ro', name: 'rename_scenario', input: { name: 'Nope' } }], stop_reason: 'tool_use' }),
      (req) => {
        expect(toolResults(req)[0]).toMatchObject({ tool_use_id: 'tu_ro', is_error: true });
        return { content: [{ type: 'text', text: 'Read-only.' }], stop_reason: 'end_turn' };
      },
      () => ({ content: [{ type: 'tool_use', id: 'tu_d', name: 'delete_objects', input: { ids: ['nothing'] } }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r).toMatchObject({ tool_use_id: 'tu_d', is_error: true });
        expect(String(r.content)).toContain('denied');
        return { content: [{ type: 'text', text: 'OK, not deleted.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Rename it', context: { evaluationId: evaluation._id }, mode: 'read-only' });
    const ev = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Delete it', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' });
    const approval = ev.find((e) => e.type === 'tool' && e.tool.type === 'approval');
    await request(app).post(`/api/chat/project/${projectId}/deny`).set(bearer(token)).send({ approvalId: approval.tool.approvalId }).expect(200);
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Fine', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' });
    expect(s.requests).toHaveLength(4);
  });

  it('validates tool input and reports invalid input to the model', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_bad', name: 'update_building', input: { floors: 'many' } }], stop_reason: 'tool_use' }),
      (req) => {
        expect(toolResults(req)[0]).toMatchObject({ is_error: true });
        expect(String(toolResults(req)[0].content)).toContain('Invalid input');
        return { content: [{ type: 'text', text: 'Sorry.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(s.requests).toHaveLength(2);
  });
});

describe('PLOTRA Agent tools on the real engine', () => {
  it('creates a twisted tower (create_custom_building) and sets a set-back top floor on it (update_building stack)', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    let created: Block = {};
    let updated: Block = {};
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_c', name: 'create_custom_building', input: { zoneId: zone.id, shape: { type: 'rectangle', length: 24, depth: 24 }, floors: 15, stack: [{ type: 'drehung', degPerFloor: 3 }], replaceExisting: true } }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        created = JSON.parse(String(r.content));
        return { content: [{ type: 'tool_use', id: 'tu_u', name: 'update_building', input: { buildingId: created.building.id, stack: [{ type: 'staffel', floors: 1, depth: 2 }, { type: 'drehung', degPerFloor: 3 }] } }], stop_reason: 'tool_use' };
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        updated = JSON.parse(String(r.content));
        return { content: [{ type: 'text', text: 'Fertig.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Hochhaus, 15 Geschosse, verdreht', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(created.building).toMatchObject({ detailing: 'basic', floors: 15, footprint: 'line', stack: [{ type: 'drehung', degPerFloor: 3 }] });
    expect(created.gfa).toBeGreaterThan(15 * 24 * 24 * 0.95);
    expect(created.setbacks).toBeDefined();
    expect(updated.building.stack).toHaveLength(2);
    const saved = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.plotraObjects as Block[];
    const b = saved.find((o) => o.id === created.building.id)!;
    expect(b.properties.stack[0]).toMatchObject({ type: 'staffel', floors: 1, depth: 2 });
    // Szenario für die anderen Tests zurücksetzen
    await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: evaluation.plotraObjects, globalInputs: evaluation.config, expectedChecksum: (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.checksum }).expect(200);
  });
  it('rejects generate_zone without density and parking (the model has to ask)', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    let err = '';
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_g', name: 'generate_zone', input: { zoneId: zone.id, floorsMin: 4, floorsMax: 5 } }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error).toBe(true);
        err = String(r.content);
        return { content: [{ type: 'text', text: 'Welche GFZ?' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Generate', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(err).toMatch(/targetFloorAreaRatio|parking/);
  });
  it('turns a section into a point house (section_to_tower) and keeps the rest', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    let gen: Block = {};
    let tower: Block = {};
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_g', name: 'generate_zone', input: { zoneId: zone.id, targetFloorAreaRatio: 1.2, floorsMin: 3, floorsMax: 4, setbacks: false, typologies: ['slab', 'lShaped', 'uShaped'], parking: { type: 'none' } } }], stop_reason: 'tool_use' }),
      (req) => {
        gen = JSON.parse(String(toolResults(req)[0].content));
        const b = (gen.buildings as Block[]).find((x) => (x.sections ?? []).length >= 2) ?? gen.buildings[0];
        return { content: [{ type: 'tool_use', id: 'tu_t', name: 'section_to_tower', input: { buildingId: b.id, sectionIndex: (b.sections ?? []).length >= 2 ? 1 : 0 } }], stop_reason: 'tool_use' };
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        tower = JSON.parse(String(r.content));
        return { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Tower', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(tower.ok).toBe(true);
    expect(tower.tower.sections).toHaveLength(1);
    const after = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    const nBuildings = (after.plotraObjects as Block[]).filter((o) => o.type === 'building').length;
    expect(nBuildings).toBe(gen.buildings.length + tower.rest.length);
  });
  it('places a high point with exact floors in the requested direction', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    let generated: Block = {};
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_g', name: 'generate_zone', input: { zoneId: zone.id, targetFloorAreaRatio: 1.0, floorsMin: 3, floorsMax: 4, setbacks: false, highPoint: { floors: 8, direction: 'SE' }, parking: { type: 'none' } } }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        generated = JSON.parse(String(r.content));
        return { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Generate', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    const sections = (generated.buildings as Block[]).flatMap((b) => b.sections ?? []);
    if (!sections.length) return; // zone too small for sections (point houses only)
    const top = sections.reduce((a: Block, b: Block) => (b.floors > a.floors ? b : a));
    expect(top.floors).toBe(8);
    expect(['SE', 'E', 'S']).toContain(top.position.direction);
    // the others keep the requested range
    for (const x of sections) if (x !== top) expect(x.floors).toBeLessThanOrEqual(4);
  });
  it('generates buildings on the zone in accept-edits mode and checks the setbacks', async () => {
    const { token } = await loginAs(DEMO_EMAIL);
    const { projectId, evaluation } = await demoScenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    let generated: Block = {};
    const s = scriptedLLM([
      () => ({ content: [{ type: 'tool_use', id: 'tu_g', name: 'generate_zone', input: { zoneId: zone.id, targetFloorAreaRatio: 1.2, floorsMin: 3, floorsMax: 5, roof: { type: 'gable', angle: 35 }, parking: { type: 'undergroundGarage', spotsPerUnit: 0.5 } } }], stop_reason: 'tool_use' }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        generated = JSON.parse(String(r.content));
        return { content: [{ type: 'tool_use', id: 'tu_c', name: 'check_setbacks', input: {} }], stop_reason: 'tool_use' };
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        expect(JSON.parse(String(r.content))).toHaveProperty('violations');
        return { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
      },
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Generate', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(events.at(-1).type).toBe('done');
    expect(generated.ok).toBe(true);
    expect(generated.buildings.length).toBeGreaterThan(0);
    // every section comes with floors and a compass position
    expect(generated.buildings[0].sections[0].position.direction).toMatch(/^(N|NE|E|SE|S|SW|W|NW|centre)$/);
    const after = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    const buildings = (after.plotraObjects as Block[]).filter((o) => o.type === 'building');
    expect(buildings.length).toBe(generated.buildings.length);
    // the planned underground garage (parking from the call, not from earlier settings)
    expect((after.plotraObjects as Block[]).some((o) => o.type === 'parking' && o.properties?.garage)).toBe(true);
    expect(JSON.stringify(buildings[0])).toContain('"gable"');
    // Suche sichtbar (Nutzer 28.11.2026): die Spur geht an die App, das Modell bekommt nur Zahl und engere Wahl
    const trace = events.find((e) => e.type === 'genTrace');
    expect(trace?.evaluationId).toBe(evaluation._id);
    expect(trace?.trace.entries.filter((e: Block) => e.chosen)).toHaveLength(1);
    expect(trace?.seed).toBeTypeOf('number');
    // genau die Eingaben der Suche: die App erzeugt damit die Alternativen nach (sonst gäbe es sie im Browser nicht)
    expect(trace?.variation).toBe(0);
    expect(Array.isArray(trace?.contextBuildings)).toBe(true);
    expect(Array.isArray(trace?.contextTrees)).toBe(true);
    expect(generated.search.tested).toBe(trace?.trace.tested);
    expect(generated.search.shortlist[0].chosen).toBe(true);
    expect(JSON.stringify(generated)).not.toContain('quads');
    // die Generierung mit Tiefgarage rechnet 15–17 s (Messung 13.12.2026, davon 14 s Garagenlöser) – im ganzen Testlauf über der Vorgabe von 20 s
  }, 120_000);
});
