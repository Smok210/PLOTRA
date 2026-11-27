// Verwaltung (Nutzer 27.11.2026): Zugang nur für ADMIN_EMAILS, Änderungen über die Regeln der App, alles im Protokoll
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { hashPassword } from '../src/lib/auth.js';
import { nowIso, objectId } from '../src/lib/ids.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let userId: string;
const USER_EMAIL = 'kunde@example.com';

async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-admin-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [DEMO_EMAIL] },
    { seed: true },
  );
  app = createApp(ctx);
  userId = objectId();
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, plan_type, email_confirmed, credits_free, credits_license, credits_license_max, created_at, updated_at)
       VALUES (?, ?, ?, 'Kim', 'Kunde', 'FREE', 1, 50, 0, 0, ?, ?)`,
    )
    .run(userId, USER_EMAIL, hashPassword(PASSWORD), now, now);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Verwaltung', () => {
  it('nur Verwalter: Status für alle, sonst 403', async () => {
    const user = await login(USER_EMAIL);
    expect((await request(app).get('/api/admin/status').set(user).expect(200)).body.admin).toBe(false);
    await request(app).get('/api/admin/users').set(user).expect(403);
    await request(app).get('/api/admin/learning/notices').set(user).expect(403);
    await request(app).get('/api/admin/users').expect(401);
    const admin = await login(DEMO_EMAIL);
    expect((await request(app).get('/api/admin/status').set(admin).expect(200)).body.admin).toBe(true);
  });

  it('Übersicht und Nutzerliste mit Suche, Filter, Sortierung', async () => {
    const admin = await login(DEMO_EMAIL);
    const o = (await request(app).get('/api/admin/overview').set(admin).expect(200)).body;
    expect(o.users.total).toBe(2);
    expect(o.projects.total).toBeGreaterThan(0);
    const list = (await request(app).get('/api/admin/users?q=kunde').set(admin).expect(200)).body;
    expect(list.total).toBe(1);
    expect(list.rows[0]).toMatchObject({ email: USER_EMAIL, plan: 'FREE', status: 'ACTIVE', name: 'Kim Kunde' });
    const studio = (await request(app).get('/api/admin/users?plan=STUDIO').set(admin).expect(200)).body;
    expect(studio.rows.every((r: { plan: string }) => r.plan === 'STUDIO')).toBe(true);
    const sorted = (await request(app).get('/api/admin/users?sort=email&dir=asc').set(admin).expect(200)).body.rows.map((r: { email: string }) => r.email);
    expect(sorted).toEqual([...sorted].sort());
    // unbekannte Sortierung fällt auf das Anlagedatum zurück (keine SQL-Einschleusung)
    await request(app).get('/api/admin/users?sort=email;DROP TABLE users').set(admin).expect(200);
  });

  it('Tarif ändern mit Credits des Tarifs, Kassenbuch und Protokoll', async () => {
    const admin = await login(DEMO_EMAIL);
    const d = (await request(app).patch(`/api/admin/users/${userId}`).set(admin).send({ plan: 'STUDIO', resetCredits: true }).expect(200)).body;
    expect(d.plan).toBe('STUDIO');
    expect(d.credits.license).toBe(2500);
    expect(d.ledger[0]).toMatchObject({ amount: 2500, pool: 'license', reason: 'admin:plan-reset' });
    expect(d.audit[0].action).toBe('user.update');
    await request(app).patch(`/api/admin/users/${userId}`).set(admin).send({ plan: 'GOLD' }).expect(400);
  });

  it('Credits gutschreiben und abziehen, nie unter null', async () => {
    const admin = await login(DEMO_EMAIL);
    let d = (await request(app).post(`/api/admin/users/${userId}/credits`).set(admin).send({ pool: 'license', amount: 100, reason: 'Kulanz' }).expect(200)).body;
    expect(d.credits.license).toBe(2600);
    expect(d.credits.licenseMax).toBe(2600);
    d = (await request(app).post(`/api/admin/users/${userId}/credits`).set(admin).send({ pool: 'license', amount: -5000, reason: 'Test' }).expect(200)).body;
    expect(d.credits.license).toBe(0);
    expect(d.ledger[0]).toMatchObject({ amount: -2600, reason: 'admin:Test' });
    await request(app).post(`/api/admin/users/${userId}/credits`).set(admin).send({ pool: 'license', amount: 1.5 }).expect(400);
  });

  it('Sperren meldet überall ab; eigenes Konto nicht sperrbar', async () => {
    const user = await login(USER_EMAIL);
    await request(app).get('/api/user/profile').set(user).expect(200);
    const admin = await login(DEMO_EMAIL);
    await request(app).patch(`/api/admin/users/${userId}`).set(admin).send({ status: 'BANNED' }).expect(200);
    await request(app).get('/api/user/profile').set(user).expect(401);
    await request(app).post('/api/auth/login').send({ email: USER_EMAIL, password: PASSWORD }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    await request(app).patch(`/api/admin/users/${userId}`).set(admin).send({ status: 'ACTIVE' }).expect(200);
    await login(USER_EMAIL);
    const demoId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    await request(app).patch(`/api/admin/users/${demoId}`).set(admin).send({ status: 'BANNED' }).expect(400);
  });

  it('Abmelden widerruft die Sitzungen', async () => {
    const user = await login(USER_EMAIL);
    const admin = await login(DEMO_EMAIL);
    await request(app).post(`/api/admin/users/${userId}/signout`).set(admin).expect(200);
    await request(app).get('/api/user/profile').set(user).expect(401);
  });

  it('Projekte, Schalter und Protokoll', async () => {
    const admin = await login(DEMO_EMAIL);
    const p = (await request(app).get('/api/admin/projects?q=Demo').set(admin).expect(200)).body;
    expect(p.total).toBeGreaterThan(0);
    expect(p.rows[0]).toHaveProperty('owner', DEMO_EMAIL);
    const f = (await request(app).get('/api/admin/flags').set(admin).expect(200)).body.flags;
    expect(f.find((x: { key: string }) => x.key === 'charge-on-save')).toBeTruthy();
    const off = (await request(app).put('/api/admin/flags/charge-on-save').set(admin).send({ enabled: false }).expect(200)).body.flags;
    expect(off.find((x: { key: string }) => x.key === 'charge-on-save').enabled).toBe(false);
    await request(app).put('/api/admin/flags/Bad Key').set(admin).send({ enabled: true }).expect(400);
    const a = (await request(app).get('/api/admin/audit').set(admin).expect(200)).body.rows;
    expect(a.map((x: { action: string }) => x.action)).toEqual(expect.arrayContaining(['flag.set', 'user.update', 'user.credits', 'user.signout']));
    expect(a.find((x: { action: string }) => x.action === 'user.credits').target_label).toBe(USER_EMAIL);
  });
});
