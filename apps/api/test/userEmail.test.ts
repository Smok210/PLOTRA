import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';

/** E-Mail-Adresse ändern (POST/PATCH /api/user/email): Code an die neue Adresse, Bestätigung per Code */
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-email-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, logCodes: true, codePer15Min: 1e6, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6 },
    { seed: false },
  );
  app = createApp(ctx);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const PASSWORD = 'super-secret-pass';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let n = 0;

/** führt `fn` aus und liefert den dabei geloggten Code für `email` (logCode) */
async function codeFor(email: string, fn: () => Promise<unknown>): Promise<string | undefined> {
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await fn();
    const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(`code for ${email}:`));
    return /(\d{6})$/.exec(line ?? '')?.[1];
  } finally {
    spy.mockRestore();
  }
}

async function signup(newsletter = false) {
  const email = `mail${++n}@example.com`;
  const code = await codeFor(email, () =>
    request(app)
      .post('/api/auth/signup')
      .send({ email, password: PASSWORD, firstName: 'Erika', lastName: 'Muster', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: newsletter, partnerOptIn: false })
      .expect(200),
  );
  const res = await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(200);
  return { email, token: res.body.accessToken as string };
}

describe('E-Mail-Adresse ändern', () => {
  it('Erfolg: Code an die neue Adresse, danach ist sie die Anmeldung (Newsletter zieht mit)', async () => {
    const { email, token } = await signup(true);
    const neu = `NEU${n}@Example.com`;
    const sent: string[] = [];
    const prev = ctx.mailer;
    ctx.mailer = { send: async (m) => void sent.push(m.to) };
    let code: string | undefined;
    try {
      code = await codeFor(neu.toLowerCase(), () => request(app).post('/api/user/email').set(bearer(token)).send({ newEmail: neu, password: PASSWORD }).expect(200));
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      ctx.mailer = prev;
    }
    expect(code).toMatch(/^\d{6}$/);
    expect(sent).toEqual([neu.toLowerCase()]);
    const res = await request(app).patch('/api/user/email').set(bearer(token)).send({ code }).expect(200);
    expect(res.body.email).toBe(neu.toLowerCase());
    const row = ctx.db.prepare('SELECT email, email_confirmed, pending_email, email_code FROM users WHERE email = ?').get(neu.toLowerCase()) as Record<string, unknown>;
    expect(row).toMatchObject({ email_confirmed: 1, pending_email: null, email_code: null });
    const nl = ctx.db.prepare('SELECT email, status FROM newsletter WHERE email IN (?, ?)').all(email, neu.toLowerCase());
    expect(nl).toEqual([{ email: neu.toLowerCase(), status: 'active' }]);
    // alte Adresse meldet nicht mehr an, neue schon
    await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(400);
    await request(app).post('/api/auth/login').send({ email: neu, password: PASSWORD }).expect(200);
    // Code ist verbraucht
    await request(app).patch('/api/user/email').set(bearer(token)).send({ code }).expect(400);
  });

  it('falsches Passwort → 400, kein Code', async () => {
    const { token } = await signup();
    const neu = `pw${n}@example.com`;
    const code = await codeFor(neu, async () => {
      const res = await request(app).post('/api/user/email').set(bearer(token)).send({ newEmail: neu, password: 'falsch-falsch' }).expect(400);
      expect(res.body.reason).toBe('WRONG_PASSWORD');
    });
    expect(code).toBeUndefined();
  });

  it('falscher Code → 400, Adresse bleibt; nach 5 Fehlversuchen ist der Code verbraucht', async () => {
    const { email, token } = await signup();
    const neu = `code${n}@example.com`;
    const code = await codeFor(neu, () => request(app).post('/api/user/email').set(bearer(token)).send({ newEmail: neu, password: PASSWORD }).expect(200));
    const falsch = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await request(app).patch('/api/user/email').set(bearer(token)).send({ code: falsch }).expect(400);
    await request(app).patch('/api/user/email').set(bearer(token)).send({ code }).expect(400);
    const p = await request(app).get('/api/user/profile').set(bearer(token)).expect(200);
    expect(p.body.email).toBe(email);
  });

  it('vergebene Adresse: gleiche Antwort, aber kein Code; später vergeben → 409', async () => {
    const a = await signup();
    const b = await signup();
    const code = await codeFor(a.email, async () => {
      const res = await request(app).post('/api/user/email').set(bearer(b.token)).send({ newEmail: a.email, password: PASSWORD }).expect(200);
      expect(res.body.success).toBe(true);
    });
    expect(code).toBeUndefined();
    expect((ctx.db.prepare('SELECT pending_email FROM users WHERE email = ?').get(b.email) as { pending_email: string | null }).pending_email).toBeNull();
    // Adresse wird zwischen Anfrage und Bestätigung von einem anderen Konto belegt
    const neu = `race${n}@example.com`;
    const c2 = await codeFor(neu, () => request(app).post('/api/user/email').set(bearer(b.token)).send({ newEmail: neu, password: PASSWORD }).expect(200));
    ctx.db.prepare('UPDATE users SET email = ? WHERE email = ?').run(neu, a.email);
    const res = await request(app).patch('/api/user/email').set(bearer(b.token)).send({ code: c2 }).expect(409);
    expect(res.body.reason).toBe('EMAIL_TAKEN');
  });

  it('SSO-Nutzer ohne Passwort → 400 mit klarer Meldung', async () => {
    const { email, token } = await signup();
    ctx.db.prepare('UPDATE users SET password_hash = NULL WHERE email = ?').run(email);
    const res = await request(app).post('/api/user/email').set(bearer(token)).send({ newEmail: `sso${n}@example.com`, password: '' }).expect(400);
    expect(res.body.reason).toBe('NO_PASSWORD');
    expect(res.body.message).toMatch(/no password/i);
  });

  it('gleiche Adresse und ohne Anmeldung', async () => {
    const { email, token } = await signup();
    await request(app).post('/api/user/email').set(bearer(token)).send({ newEmail: email, password: PASSWORD }).expect(400);
    await request(app).post('/api/user/email').send({ newEmail: 'x@example.com', password: PASSWORD }).expect(401);
    await request(app).patch('/api/user/email').send({ code: '123456' }).expect(401);
  });
});
