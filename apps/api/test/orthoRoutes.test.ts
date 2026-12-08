import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';

// Routen des amtlichen Luftbilds (offline: kein Dienst, nichts wird geholt)
const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let token: string;
let projectId: string;

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-ortho-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
  app = createApp(ctx);
  token = (await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200)).body.accessToken;
  // Demoprojekt (mit Projektgrenzen) des Demonutzers
  const projects = await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200);
  projectId = (Array.isArray(projects.body) ? projects.body : projects.body.projects)[0]._id;
}, 60_000);

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Luftbild-Routen', () => {
  it('ohne Anmeldung: 401', async () => {
    await request(app).get(`/api/project/${projectId}/ortho`).expect(401);
  });

  it('Verzeichnis, Bild und Baumerkennung (offline)', async () => {
    expect(projectId).toBeTruthy();
    const auth = { Authorization: `Bearer ${token}` };
    const list = await request(app).get(`/api/project/${projectId}/ortho`).set(auth).expect(200);
    expect(list.body.services).toEqual([]);
    await request(app).get(`/api/project/${projectId}/ortho/image?scope=surround`).set(auth).expect(404);
    await request(app).get(`/api/project/${projectId}/ortho/image?scope=elsewhere`).set(auth).expect(400);
    const det = await request(app).post(`/api/project/${projectId}/context-trees/ortho`).set(auth).send({ sensitivity: 0.7 }).expect(200);
    expect(det.body).toMatchObject({ added: 0, service: null });
    await request(app).post(`/api/project/${projectId}/context-trees/ortho`).set(auth).send({ sensitivity: 2 }).expect(400);
  });

  it('fremdes Projekt: 404', async () => {
    await request(app).get('/api/project/000000000000000000000000/ortho').set({ Authorization: `Bearer ${token}` }).expect(404);
  });
});
