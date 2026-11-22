/**
 * Bebauungsplan-Steckbrief (GET/PUT /api/bplan/:projectId, Dok. 75 Stufe 1): Rechte, Speichern und Lesen, Prüfung der Eingaben,
 * Planunterlagen nur aus dem eigenen Projekt.
 */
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
let projectId: string;
let auth: { Authorization: string };

const zone = { id: 'z1', name: 'WA 1', origin: 'manual', confirmed: false, landUse: 'WA', grz: 0.4, gfz: 1.2, storeys: 3, storeysKind: 'max', eavesM: 10.5, buildingMode: 'open' };

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-bplan-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  auth = { Authorization: `Bearer ${res.body.accessToken as string}` };
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Bebauungsplan-Steckbrief', () => {
  it('ohne Anmeldung 401, fremdes Projekt 404, leer = null', async () => {
    await request(app).get(`/api/bplan/${projectId}`).expect(401);
    await request(app).get('/api/bplan/gibt-es-nicht').set(auth).expect(404);
    const res = await request(app).get(`/api/bplan/${projectId}`).set(auth).expect(200);
    expect(res.body.record).toBeNull();
  });

  it('speichert Baugebiete und wählt ohne Angabe das erste', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ planName: 'Seidnitz/Tolkewitz Nr. 3038', stage: 'In Kraft getreten', baunvo: '2017', zones: [zone, { ...zone, id: 'z2', name: 'WA 2', gfz: 1.6, storeys: 5 }], files: [] })
      .expect(200);
    expect(put.body.record.activeZoneId).toBe('z1');
    expect(put.body.record.zones).toHaveLength(2);
    expect(put.body.record.updatedAt).toBeTruthy();
    const get = await request(app).get(`/api/bplan/${projectId}`).set(auth).expect(200);
    expect(get.body.record.zones[1]).toMatchObject({ name: 'WA 2', gfz: 1.6, storeys: 5, landUse: 'WA' });
    expect(get.body.record.planName).toBe('Seidnitz/Tolkewitz Nr. 3038');
  });

  it('behält die Wahl des Baugebiets und den Bestätigungsstand', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ zones: [zone, { ...zone, id: 'z2', name: 'WA 2', confirmed: true }], activeZoneId: 'z2', files: [] })
      .expect(200);
    expect(put.body.record.activeZoneId).toBe('z2');
    expect(put.body.record.zones[1].confirmed).toBe(true);
    expect(put.body.record.zones[0].confirmed).toBe(false);
  });

  it('weist unplausible Werte und unbekannte Felder ab', async () => {
    const send = (z: Record<string, unknown>) => request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [z], files: [] });
    await send({ ...zone, grz: 1.4 }).expect(400);
    await send({ ...zone, storeys: 0 }).expect(400);
    await send({ ...zone, landUse: 'XX' }).expect(400);
    await send({ ...zone, extra: 'x' }).expect(400);
    await send({ ...zone, storeysKind: 'range', storeysMin: 5, storeys: 3 }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone, zone], files: [] }).expect(400);
  });

  it('Mindestgeschosse nur bei Mindest- und Höchstmaß', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ zones: [{ ...zone, storeysKind: 'max', storeysMin: 2 }], files: [] })
      .expect(200);
    expect(put.body.record.zones[0].storeysMin).toBeUndefined();
  });

  it('Planunterlage: nur Dateien des Projekts, Seitenbilder eines PDF werden aufgelöst', async () => {
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'fremd', name: 'x.pdf' }] }).expect(400);
    const dir = `${projectId}/uploads/f1-zufall`;
    fs.mkdirSync(path.join(filesDir, dir), { recursive: true });
    for (const n of ['original.pdf', 'page-1.png', 'page-2.png', 'page-10.png']) fs.writeFileSync(path.join(filesDir, dir, n), 'x');
    ctx.db.prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('f1', projectId, null, 'Rechtsplan.pdf', 'application/pdf', 1, `${dir}/original.pdf`, '2026-11-22T00:00:00Z');
    const put = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'f1', name: 'Rechtsplan.pdf', urls: ['http://fremd.example/x.png'] }] }).expect(200);
    const f = put.body.record.files[0];
    expect(f.type).toBe('pdf');
    expect(f.urls).toEqual([`/api/files/${dir}/page-1.png`, `/api/files/${dir}/page-2.png`, `/api/files/${dir}/page-10.png`]);
    expect(f.url).toBe(`/api/files/${dir}/original.pdf`);
  });
});
