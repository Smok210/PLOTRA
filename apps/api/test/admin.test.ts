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

  it('Notiz, CSV-Export und Mail zum Zurücksetzen', async () => {
    const admin = await login(DEMO_EMAIL);
    let d = (await request(app).put(`/api/admin/users/${userId}/note`).set(admin).send({ note: '  Rückruf am Montag  ' }).expect(200)).body;
    expect(d.note.note).toBe('Rückruf am Montag');
    expect(d.note.updated_by).toBe(DEMO_EMAIL);
    d = (await request(app).put(`/api/admin/users/${userId}/note`).set(admin).send({ note: '' }).expect(200)).body;
    expect(d.note).toBeNull();
    // Firma mit Formel: im Export als Text (vorangestelltes ')
    ctx.db.prepare('UPDATE users SET company = ? WHERE id = ?').run(JSON.stringify({ name: '=HYPERLINK("http://x")' }), userId);
    const csv = await request(app).get('/api/admin/users.csv?q=kunde').set(admin).expect(200);
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    ctx.db.prepare('UPDATE users SET company = NULL WHERE id = ?').run(userId);
    const audit = await request(app).get('/api/admin/audit.csv?action=user.').set(admin).expect(200);
    expect(audit.headers['content-disposition']).toContain('plotra-protokoll-');
    const al = audit.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(al[0]).toBe('Zeit;Verwalter;Aktion;Ziel;Ziel-ID;Details');
    expect(al.slice(1).every((l) => l.includes(';user.'))).toBe(true);
    expect(al.length).toBeGreaterThan(1);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(USER_EMAIL);
    // ohne Mailversand: 503; mit Mailer: Code verschickt, im Protokoll
    const prev = ctx.mailer;
    ctx.mailer = undefined;
    const sent: string[] = [];
    try {
      if (!(ctx.cfg.smtp.host && ctx.cfg.smtp.user)) await request(app).post(`/api/admin/users/${userId}/reset-mail`).set(admin).expect(503);
      ctx.mailer = { send: async (m) => void sent.push(m.to) };
      await request(app).post(`/api/admin/users/${userId}/reset-mail`).set(admin).expect(200);
      await new Promise((r) => setTimeout(r, 20));
      expect(sent).toEqual([USER_EMAIL]);
      const row = ctx.db.prepare('SELECT reset_code FROM users WHERE id = ?').get(userId) as { reset_code: string | null };
      expect(row.reset_code).toBeTruthy();
    } finally {
      ctx.mailer = prev;
    }
    const a = (await request(app).get(`/api/admin/audit?target=${userId}&action=user.`).set(admin).expect(200)).body.rows;
    expect(a.map((x: { action: string }) => x.action)).toEqual(expect.arrayContaining(['user.note', 'user.reset-mail']));
    expect(a.every((x: { target_id: string }) => x.target_id === userId)).toBe(true);
  });

  it('Projekt im Detail, Freigabelink beenden', async () => {
    const admin = await login(DEMO_EMAIL);
    const p = (await request(app).get('/api/admin/projects').set(admin).expect(200)).body.rows[0];
    const shareId = objectId();
    const demoId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare('INSERT INTO share_links (id, project_id, token, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(shareId, p.id, `tok-${shareId}`, demoId, nowIso());
    let d = (await request(app).get(`/api/admin/projects/${p.id}`).set(admin).expect(200)).body;
    expect(d.owner).toBe(DEMO_EMAIL);
    expect(d.variants.length).toBeGreaterThan(0);
    expect(d.shares.find((s: { id: string }) => s.id === shareId).revoked_at).toBeNull();
    expect(JSON.stringify(d)).not.toContain(`tok-${shareId}`); // der Schlüssel des Links erscheint nie
    d = (await request(app).post(`/api/admin/projects/${p.id}/shares/${shareId}/revoke`).set(admin).expect(200)).body;
    expect(d.shares.find((s: { id: string }) => s.id === shareId).revoked_at).toBeTruthy();
    await request(app).post(`/api/admin/projects/${p.id}/shares/${shareId}/revoke`).set(admin).expect(404);
    await request(app).get('/api/admin/projects/000000000000000000000000').set(admin).expect(404);
  });

  it('System: Zustand und Sicherungen', async () => {
    const admin = await login(DEMO_EMAIL);
    const s = (await request(app).get('/api/admin/system').set(admin).expect(200)).body;
    expect(s.tables.users).toBe(2);
    expect(s.storage.db.bytes).toBeGreaterThan(0);
    expect(s.process.node).toMatch(/^v\d+/);
    expect(s.services).toHaveProperty('floorplanQueue');
    // Speicherdatenbank: keine Sicherung möglich
    await request(app).post('/api/admin/backups').set(admin).expect(400);
    expect((await request(app).get('/api/admin/backups').set(admin).expect(200)).body.backups).toEqual([]);
  });

  it('Renderings: Zusammenfassung, Filter, nur für Verwalter', async () => {
    const ev = ctx.db.prepare('SELECT e.id, e.project_id FROM evaluations e LIMIT 1').get() as { id: string; project_id: string } | undefined;
    expect(ev).toBeTruthy();
    const ins = ctx.db.prepare(
      `INSERT INTO renders (id, evaluation_id, project_id, user_id, image_path, thumbnail_path, params, free, output_size, cost_usd, created_at)
       VALUES (?, ?, ?, ?, 'r/a.png', 'r/a.jpg', ?, ?, ?, ?, ?)`,
    );
    const alt = new Date(Date.now() - 40 * 86_400_000).toISOString();
    ins.run(objectId(), ev!.id, ev!.project_id, userId, JSON.stringify({ provider: 'gemini', model: 'm1', elapsedMs: 9000 }), 0, '2K', 0.134, nowIso());
    ins.run(objectId(), ev!.id, ev!.project_id, userId, JSON.stringify({ provider: 'qwen' }), 1, '1K', 0.02, nowIso());
    ins.run(objectId(), ev!.id, ev!.project_id, userId, JSON.stringify({ provider: 'gemini' }), 0, '4K', 0.24, alt);

    await request(app).get('/api/admin/renders').set(await login(USER_EMAIL)).expect(403);
    const admin = await login(DEMO_EMAIL);
    const b = (await request(app).get('/api/admin/renders').set(admin).expect(200)).body;
    expect(b.summary).toMatchObject({ count: 2, costUsd: 0.15, free: 1, users: 1 });
    expect(b.byProvider.map((g: { key: string }) => g.key).sort()).toEqual(['gemini', 'qwen']);
    expect(b.byDay).toHaveLength(1);
    expect(b.rows[0]).toMatchObject({ email: USER_EMAIL, thumbnailUrl: '/api/files/r/a.jpg' });
    expect(b.rows.find((r: { provider: string }) => r.provider === 'gemini')).toMatchObject({ model: 'm1', elapsedMs: 9000, size: '2K', free: false });

    const lang = (await request(app).get('/api/admin/renders?days=90').set(admin).expect(200)).body;
    expect(lang.summary.count).toBe(3);
    const nurQwen = (await request(app).get('/api/admin/renders?days=90&provider=qwen').set(admin).expect(200)).body;
    expect(nurQwen.rows).toHaveLength(1);
    const keiner = (await request(app).get('/api/admin/renders?q=niemand%25').set(admin).expect(200)).body;
    expect(keiner.summary.count).toBe(0);
    const suche = (await request(app).get('/api/admin/renders?q=kunde@').set(admin).expect(200)).body;
    expect(suche.summary.count).toBe(2);
  });

  it('Serverfehler: 500 wird abgelegt, gruppiert, ohne Abfrage und IDs; leeren nur für Verwalter', async () => {
    // eigene App mit einer Route, die wirft (wie ein unerwarteter Fehler in einem Router)
    const express = (await import('express')).default;
    const probe = createApp(ctx);
    const outer = express();
    outer.locals.errorSink = probe.locals.errorSink;
    outer.get('/api/kaputt/:id', () => {
      throw new Error('Testfehler');
    });
    const { errorHandler, HttpError } = await import('../src/lib/errors.js');
    outer.get('/api/beschaedigt', () => {
      throw new HttpError(500, 'stored floor plan is damaged');
    });
    outer.get('/api/fehlt', () => {
      throw new HttpError(404, 'Not found');
    });
    outer.use(errorHandler);
    const gesendet: { to: string; subject: string }[] = [];
    const vorher = ctx.mailer;
    ctx.mailer = { send: async (m: { to: string; subject: string }) => void gesendet.push(m) } as typeof ctx.mailer;
    await request(outer).get('/api/kaputt/6b070cc5804bdff4c56296c7?token=geheim').expect(500);
    await request(outer).get('/api/kaputt/6b070cc5804bdff4c56296c8').expect(500);
    ctx.mailer = vorher;
    // nur der erste der Gruppe wird gemeldet, an jeden Verwalter
    expect(gesendet.map((m) => m.to)).toEqual([DEMO_EMAIL]);
    // bewusst geworfene 500 wird abgelegt, 404 nicht
    await request(outer).get('/api/beschaedigt').expect(500);
    await request(outer).get('/api/fehlt').expect(404);
    expect(gesendet[0].subject).toContain('Testfehler');

    await request(app).get('/api/admin/errors').set(await login(USER_EMAIL)).expect(403);
    const admin = await login(DEMO_EMAIL);
    const b = (await request(app).get('/api/admin/errors').set(admin).expect(200)).body;
    expect(b.total).toBe(3);
    expect(b.count24).toBe(3);
    expect(b.groups).toHaveLength(2);
    expect(b.groups.some((g: { message: string }) => g.message === 'stored floor plan is damaged')).toBe(true);
    expect(b.groups[0]).toMatchObject({ message: 'Testfehler', method: 'GET', path: '/api/kaputt/:id', n: 2 });
    expect(JSON.stringify(b.rows)).not.toContain('geheim');
    expect(b.rows.find((r: { message: string }) => r.message === 'Testfehler').stack).toContain('Testfehler');

    expect((await request(app).delete('/api/admin/errors').set(admin).expect(200)).body.deleted).toBe(3);
    expect((await request(app).get('/api/admin/errors').set(admin).expect(200)).body.total).toBe(0);
    const log = (await request(app).get('/api/admin/audit').set(admin).expect(200)).body.rows;
    expect(log.some((r: { action: string }) => r.action === 'errors.clear')).toBe(true);
  });

  it('Anfragen: Demo und Business speichern, Verwalter erledigt sie, höchstens 5 je Tag', async () => {
    const user = await login(USER_EMAIL);
    await request(app).post('/api/contact/demo').set(user).send({ message: '' }).expect(400);
    await request(app).post('/api/contact/demo').send({ message: 'Hallo' }).expect(401);
    const demo = (await request(app).post('/api/contact/demo').set(user).send({ company: 'Kunde GmbH', phone: '0351 123', message: 'Grundrisse für 3 Projekte', preferred: 'Di nachmittag' }).expect(200)).body;
    expect(demo.id).toBeTruthy();
    await request(app).post('/api/billing/request-enterprise').set(user).expect(200);

    await request(app).get('/api/admin/requests').set(user).expect(403);
    const admin = await login(DEMO_EMAIL);
    let b = (await request(app).get('/api/admin/requests').set(admin).expect(200)).body;
    expect(b.open).toBe(2);
    expect(b.requests.map((r: { kind: string }) => r.kind).sort()).toEqual(['demo', 'enterprise']);
    expect(b.requests.find((r: { kind: string }) => r.kind === 'demo')).toMatchObject({ email: USER_EMAIL, company: 'Kunde GmbH', phone: '0351 123', preferred: 'Di nachmittag', status: 'new', name: 'Kim Kunde' });

    b = (await request(app).patch(`/api/admin/requests/${demo.id}`).set(admin).send({ status: 'done', note: 'Termin Di 15 Uhr' }).expect(200)).body;
    expect(b.open).toBe(1);
    expect(b.requests.find((r: { id: string }) => r.id === demo.id)).toMatchObject({ status: 'done', note: 'Termin Di 15 Uhr', handledBy: DEMO_EMAIL });
    expect((await request(app).get('/api/admin/requests?status=new').set(admin).expect(200)).body.requests).toHaveLength(1);
    await request(app).patch(`/api/admin/requests/${demo.id}`).set(admin).send({ status: 'egal' }).expect(400);
    await request(app).patch('/api/admin/requests/gibtsnicht').set(admin).send({ status: 'done' }).expect(404);

    for (let i = 0; i < 3; i++) await request(app).post('/api/contact/demo').set(user).send({ message: `Noch eine ${i}` }).expect(200);
    await request(app).post('/api/contact/demo').set(user).send({ message: 'Zu viel' }).expect(429);
  });

  it('Leistungsdaten: Endpunkte mit Routenmuster, Dauer und Fehlern der letzten Stunde', async () => {
    const admin = await login(DEMO_EMAIL);
    await request(app).get(`/api/admin/users/${userId}`).set(admin).expect(200);
    await request(app).get(`/api/admin/users/${userId}`).set(admin).expect(200);
    await request(app).get('/api/admin/projects/gibtsnicht').set(admin);
    const m = (await request(app).get('/api/admin/metrics').set(admin).expect(200)).body;
    expect(m.windowMin).toBe(60);
    expect(m.perMinute).toHaveLength(60);
    expect(m.total).toBeGreaterThanOrEqual(3);
    const detail = m.rows.find((r: { key: string }) => r.key === 'GET /api/admin/users/:id');
    expect(m.rows.some((r: { key: string; s4xx: number }) => r.key === 'GET /api/admin/projects/:id' && r.s4xx >= 1)).toBe(true);
    expect(detail?.n).toBeGreaterThanOrEqual(2);
    expect(detail.p95).toBeGreaterThanOrEqual(detail.p50);
    expect(JSON.stringify(m.rows)).not.toContain(userId);
    // unbekannte Pfade gesammelt, nicht je Pfad
    await request(app).get('/api/gibt/es/nicht/1').set(admin);
    await request(app).get('/api/gibt/es/nicht/2').set(admin);
    const m2 = (await request(app).get('/api/admin/metrics').set(admin).expect(200)).body;
    expect(m2.rows.filter((r: { key: string }) => r.key.includes('gibt'))).toHaveLength(0);
    expect(m2.rows.find((r: { key: string }) => r.key === 'GET /api/(unbekannt)')?.n).toBeGreaterThanOrEqual(2);
    expect(m2.perMinute.reduce((a: number, b: number) => a + b, 0)).toBe(m2.total);
  });

  it('Credits: Verbrauch, Gutschriften, Abweisungen bei leerem Konto', async () => {
    const { chargeCredits, getCredits } = await import('../src/lib/credits.js');
    ctx.db.prepare('UPDATE users SET credits_free = 50, credits_license = 50 WHERE id = ?').run(userId);
    chargeCredits(ctx, userId, 3, 'render', 'x1');
    const c = getCredits(ctx, userId);
    // in einer äußeren Transaktion (wie beim Speichern einer Variante): Abweisung bleibt trotz Rollback erhalten
    expect(() => ctx.db.transaction(() => chargeCredits(ctx, userId, c.free + c.license + 1000, 'floor-plans', 'x2'))()).toThrow();
    await new Promise((r) => setImmediate(r));
    const admin = await login(DEMO_EMAIL);
    await request(app).get('/api/admin/credits').set(await login(USER_EMAIL)).expect(403);
    const b = (await request(app).get('/api/admin/credits').set(admin).expect(200)).body;
    expect(b.summary.used).toBeGreaterThanOrEqual(3);
    expect(b.summary.denials).toBe(1);
    expect(b.denials[0]).toMatchObject({ userId, email: USER_EMAIL, n: 1, reasons: ['floor-plans'] });
    expect(b.byReason.some((r: { reason: string; used: number }) => r.reason === 'render' && r.used >= 3)).toBe(true);
    const nurRender = (await request(app).get('/api/admin/credits?reason=render&q=kunde').set(admin).expect(200)).body;
    expect(nurRender.rows.every((r: { reason: string; email: string }) => r.reason === 'render' && r.email === USER_EMAIL)).toBe(true);
    expect(nurRender.rows.length).toBeGreaterThanOrEqual(1);
  });

  it('Testmail: ohne SMTP „nicht eingerichtet“, mit Mailer an den Verwalter, Fehler werden gemeldet', async () => {
    const admin = await login(DEMO_EMAIL);
    await request(app).post('/api/admin/mail-test').set(await login(USER_EMAIL)).expect(403);
    const vorher = ctx.mailer;
    ctx.mailer = undefined;
    const ohne = (await request(app).post('/api/admin/mail-test').set(admin).expect(200)).body;
    expect(ohne).toMatchObject({ ok: false, configured: false, to: DEMO_EMAIL });
    const gesendet: { to: string; subject: string }[] = [];
    ctx.mailer = { send: async (m: { to: string; subject: string }) => void gesendet.push(m) } as typeof ctx.mailer;
    const mit = (await request(app).post('/api/admin/mail-test').set(admin).expect(200)).body;
    expect(mit).toMatchObject({ ok: true, configured: true });
    expect(gesendet[0]).toMatchObject({ to: DEMO_EMAIL, subject: 'PLOTRA: Testmail aus der Verwaltung' });
    ctx.mailer = { send: async () => Promise.reject(new Error('535 Authentication failed')) } as unknown as typeof ctx.mailer;
    const kaputt = (await request(app).post('/api/admin/mail-test').set(admin).expect(200)).body;
    expect(kaputt).toMatchObject({ ok: false, configured: true, error: '535 Authentication failed' });
    ctx.mailer = vorher;
  });

  it('Datenexport (Auskunft): alle Tabellen mit Bezug zum Nutzer, ohne Geheimnisse, im Protokoll', async () => {
    const admin = await login(DEMO_EMAIL);
    await request(app).get(`/api/admin/users/${userId}/export`).set(await login(USER_EMAIL)).expect(403);
    await request(app).get('/api/admin/users/gibtsnicht/export').set(admin).expect(404);
    const r = await request(app).get(`/api/admin/users/${userId}/export`).set(admin).expect(200);
    expect(r.headers['content-disposition']).toContain('plotra-auskunft-');
    const b = r.body;
    expect(b.konto.email).toBe(USER_EMAIL);
    expect(b.konto).not.toHaveProperty('password_hash');
    expect(b.daten.sessions.zeilen.length).toBeGreaterThan(0);
    expect(b.daten.sessions.zeilen[0]).not.toHaveProperty('refresh_hash');
    expect(b.daten.sessions.zeilen[0]).not.toHaveProperty('prev_refresh_hash');
    expect(b.daten.credit_ledger.zeilen.length).toBeGreaterThan(0);
    expect(b.daten.contact_requests.zeilen.length).toBeGreaterThan(0);
    expect(JSON.stringify(b)).not.toMatch(/"[a-z_]*(hash|token|secret|password)[a-z_]*":/i);
    // Einmalcodes (auch gehasht) nie im Export
    expect(b.konto).not.toHaveProperty('reset_code');
    expect(b.konto).not.toHaveProperty('email_code');
    expect(JSON.stringify(b)).not.toMatch(/"[a-z_]*_code(_[a-z_]+)?":/);
    // Serverfehler ohne Stack, Eingriffe ohne Verwalter
    for (const z of b.daten.server_errors?.zeilen ?? []) expect(z).not.toHaveProperty('stack');
    expect(b.daten.admin_audit.zeilen.length).toBeGreaterThan(0);
    expect(b.daten.admin_audit.zeilen[0]).not.toHaveProperty('admin_id');
    expect(b.daten.contact_requests.zeilen[0]).not.toHaveProperty('handled_by');
    const log = (await request(app).get('/api/admin/audit?action=user.export').set(admin).expect(200)).body.rows;
    expect(log[0]).toMatchObject({ action: 'user.export', target_id: userId });
  });

  it('Sitzungen: eine einzelne beenden, ihr Zugriffs-Token gilt danach nicht mehr', async () => {
    const geraet1 = await login(USER_EMAIL);
    const geraet2 = await login(USER_EMAIL);
    const admin = await login(DEMO_EMAIL);
    const d = (await request(app).get(`/api/admin/users/${userId}`).set(admin).expect(200)).body;
    const offen = d.sessions.filter((s: { revoked_at: string | null }) => !s.revoked_at);
    expect(offen.length).toBeGreaterThanOrEqual(2);
    const sid = offen[0].id;
    const nach = (await request(app).post(`/api/admin/users/${userId}/sessions/${sid}/revoke`).set(admin).expect(200)).body;
    expect(nach.sessions.find((s: { id: string }) => s.id === sid).revoked_at).toBeTruthy();
    // genau eines der beiden Geräte ist abgemeldet, das andere arbeitet weiter
    const status = [(await request(app).get('/api/user/credits').set(geraet1)).status, (await request(app).get('/api/user/credits').set(geraet2)).status].sort();
    expect(status).toEqual([200, 401]);
    await request(app).post(`/api/admin/users/${userId}/sessions/${sid}/revoke`).set(admin).expect(404);
  });

  it('Projekt wiederherstellen: gelöschtes Projekt ist wieder da, im Protokoll', async () => {
    const admin = await login(DEMO_EMAIL);
    const p = ctx.db.prepare('SELECT id FROM projects WHERE deleted_at IS NULL LIMIT 1').get() as { id: string };
    await request(app).delete(`/api/project/${p.id}`).set(admin).expect(200);
    expect((await request(app).get(`/api/admin/projects/${p.id}`).set(admin).expect(200)).body.deleted).toBeTruthy();
    await request(app).post(`/api/admin/projects/${p.id}/restore`).set(await login(USER_EMAIL)).expect(403);
    const d = (await request(app).post(`/api/admin/projects/${p.id}/restore`).set(admin).expect(200)).body;
    expect(d.deleted).toBeFalsy();
    await request(app).get(`/api/project/${p.id}`).set(admin).expect(200);
    await request(app).post(`/api/admin/projects/${p.id}/restore`).set(admin).expect(404);
    const log = (await request(app).get('/api/admin/audit?action=project.').set(admin).expect(200)).body.rows;
    expect(log[0]).toMatchObject({ action: 'project.restore', target_id: p.id });
  });

  it('Mitteilungen mit Zielgruppe: nur Nutzer des passenden Tarifs sehen sie', async () => {
    const admin = await login(DEMO_EMAIL);
    ctx.db.prepare("UPDATE users SET plan_type = 'FREE' WHERE id = ?").run(userId);
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE email = ?").run(DEMO_EMAIL);
    const user = await login(USER_EMAIL);
    const liste = (await request(app).post('/api/admin/notifications').set(admin).send({ level: 'INFO', message: 'Nur für Zahlende', audience: 'paid' }).expect(200)).body.notifications;
    const id = liste.find((n: { message: string }) => n.message === 'Nur für Zahlende').id;
    expect(liste.find((n: { id: string }) => n.id === id).audience).toBe('paid');
    const sieht = async (h: Record<string, string>) => (await request(app).get('/api/notification').set(h).expect(200)).body.some((n: { _id: string }) => n._id === id);
    expect(await sieht(user)).toBe(false);
    expect(await sieht(admin)).toBe(true);
    await request(app).patch(`/api/admin/notifications/${id}`).set(admin).send({ audience: 'free' }).expect(200);
    expect(await sieht(user)).toBe(true);
    expect(await sieht(admin)).toBe(false);
    await request(app).patch(`/api/admin/notifications/${id}`).set(admin).send({ audience: 'jeder' }).expect(400);
    await request(app).delete(`/api/admin/notifications/${id}`).set(admin).expect(200);
  });

  it('Schnellsuche: Nutzer und Projekte nach Text und ID, LIKE-Zeichen sicher', async () => {
    const admin = await login(DEMO_EMAIL);
    await request(app).get('/api/admin/search?q=kunde').set(await login(USER_EMAIL)).expect(403);
    const a = (await request(app).get('/api/admin/search?q=KUNDE@').set(admin).expect(200)).body;
    expect(a.users.map((u: { email: string }) => u.email)).toContain(USER_EMAIL);
    const b = (await request(app).get(`/api/admin/search?q=${userId}`).set(admin).expect(200)).body;
    expect(b.users[0].id).toBe(userId);
    const p = ctx.db.prepare('SELECT id, name FROM projects LIMIT 1').get() as { id: string; name: string };
    const c = (await request(app).get(`/api/admin/search?q=${encodeURIComponent(p.name.slice(0, 4))}`).set(admin).expect(200)).body;
    expect(c.projects.some((x: { id: string }) => x.id === p.id)).toBe(true);
    // Umlaute: „Ärzte“ findet „Ärztehaus Mitte“
    ctx.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run('Ärztehaus Mitte', p.id);
    const d = (await request(app).get(`/api/admin/search?q=${encodeURIComponent('Ärzte')}`).set(admin).expect(200)).body;
    expect(d.projects.some((x: { id: string }) => x.id === p.id)).toBe(true);
    ctx.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(p.name, p.id);
    expect((await request(app).get('/api/admin/search?q=%25%25').set(admin).expect(200)).body).toEqual({ users: [], projects: [] });
    expect((await request(app).get('/api/admin/search?q=k').set(admin).expect(200)).body).toEqual({ users: [], projects: [] });
  });

  it('Mitteilungen: anlegen, planen, ändern, löschen; Nutzer sehen nur aktive', async () => {
    const admin = await login(DEMO_EMAIL);
    const user = await login(USER_EMAIL);
    const events = ctx.rt.log.length;
    let list = (await request(app).post('/api/admin/notifications').set(admin).send({ level: 'WARNING', message: 'Wartung heute 22 Uhr' }).expect(200)).body.notifications;
    expect(list[0]).toMatchObject({ level: 'WARNING', message: 'Wartung heute 22 Uhr', state: 'active' });
    expect(ctx.rt.log.slice(events).some((e) => e.event === 'onNotificationsChanged')).toBe(true);
    const future = new Date(Date.now() + 86400_000).toISOString();
    list = (await request(app).post('/api/admin/notifications').set(admin).send({ level: 'INFO', message: 'Neue Funktion', activeFrom: future }).expect(200)).body.notifications;
    expect(list.find((n: { message: string }) => n.message === 'Neue Funktion').state).toBe('scheduled');
    let seen = (await request(app).get('/api/notification').set(user).expect(200)).body.map((n: { message: string }) => n.message);
    expect(seen).toContain('Wartung heute 22 Uhr');
    expect(seen).not.toContain('Neue Funktion');
    const id = list.find((n: { message: string }) => n.message === 'Wartung heute 22 Uhr').id;
    list = (await request(app).patch(`/api/admin/notifications/${id}`).set(admin).send({ activeUntil: new Date(Date.now() - 1000).toISOString() }).expect(200)).body.notifications;
    expect(list.find((n: { id: string }) => n.id === id).state).toBe('ended');
    seen = (await request(app).get('/api/notification').set(user).expect(200)).body.map((n: { message: string }) => n.message);
    expect(seen).not.toContain('Wartung heute 22 Uhr');
    await request(app).post('/api/admin/notifications').set(admin).send({ level: 'INFO', message: '  ' }).expect(400);
    await request(app).post('/api/admin/notifications').set(admin).send({ level: 'INFO', message: 'x', activeFrom: future, activeUntil: new Date().toISOString() }).expect(400);
    await request(app).post('/api/admin/notifications').set(user).send({ level: 'INFO', message: 'x' }).expect(403);
    for (const n of list) await request(app).delete(`/api/admin/notifications/${n.id}`).set(admin).expect(200);
    expect((await request(app).get('/api/admin/notifications').set(admin).expect(200)).body.notifications).toEqual([]);
  });
});
