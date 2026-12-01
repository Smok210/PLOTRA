// Newsletter (Nutzer 28.11.2026): Double-Opt-in von der Website, Einwilligung am Konto, Abmelden ohne Anmeldung, Verwaltung
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const gesendet: { to: string; subject: string; html: string; text: string }[] = [];

const linkAus = (text: string, art: 'bestaetigen' | 'abmelden') => new RegExp(`(https?://\\S+/api/newsletter/${art}\\?t=[\\w-]+)`).exec(text)?.[1] ?? '';
const pfad = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
const zeile = (email: string) => ctx.db.prepare('SELECT * FROM newsletter WHERE email = ?').get(email) as { status: string; source: string; token: string; consent_at: string | null; confirmed_at: string | null; lang: string } | undefined;

async function admin() {
  const r = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken as string}` };
}

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-newsletter-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, codePer15Min: 1e6, adminEmails: [DEMO_EMAIL], publicBaseUrl: 'https://staging.example' },
    { seed: true },
  );
  ctx.mailer = { send: async (m) => void gesendet.push(m) };
  app = createApp(ctx);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Newsletter', () => {
  it('Website: Double-Opt-in mit Seite und Knopf, keine Auskunft über bestehende Adressen', async () => {
    await request(app).post('/api/newsletter/subscribe').send({ email: 'kein-mail' }).expect(400);
    // Fangfeld: Antwort gleich, aber nichts gespeichert und nichts verschickt
    await request(app).post('/api/newsletter/subscribe').send({ email: 'bot@example.com', firma: 'x' }).expect(200);
    expect(zeile('bot@example.com')).toBeUndefined();

    const vorher = gesendet.length;
    expect((await request(app).post('/api/newsletter/subscribe').send({ email: ' Leser@Example.com ', lang: 'en' }).expect(200)).body).toEqual({ ok: true });
    expect(zeile('leser@example.com')).toMatchObject({ status: 'pending', source: 'website', lang: 'en' });
    expect(gesendet.length).toBe(vorher + 1);
    const mail = gesendet[gesendet.length - 1];
    expect(mail.to).toBe('leser@example.com');
    expect(mail.subject).toMatch(/confirm/i);
    const link = linkAus(mail.text, 'bestaetigen');
    expect(link).toContain('https://staging.example/api/newsletter/bestaetigen?t=');

    // erneut anmelden innerhalb von 10 Minuten: gleiche Antwort, keine zweite Mail
    await request(app).post('/api/newsletter/subscribe').send({ email: 'leser@example.com', lang: 'en' }).expect(200);
    expect(gesendet.length).toBe(vorher + 1);

    // GET zeigt nur die Seite mit Knopf (Mail-Scanner bestätigen nichts)
    const seite = await request(app).get(pfad(link)).expect(200);
    expect(seite.headers['content-type']).toContain('text/html');
    expect(seite.headers['content-security-policy']).toContain("default-src 'none'");
    expect(seite.text).toContain('<form method="post"');
    expect(zeile('leser@example.com')?.status).toBe('pending');
    const ok = await request(app).post(pfad(link)).expect(200);
    expect(ok.text).toContain('subscribed');
    expect(zeile('leser@example.com')).toMatchObject({ status: 'active' });
    expect(zeile('leser@example.com')?.confirmed_at).toBeTruthy();

    // schon aktiv: weitere Anmeldung ändert nichts und verschickt nichts
    await request(app).post('/api/newsletter/subscribe').send({ email: 'leser@example.com' }).expect(200);
    expect(gesendet.length).toBe(vorher + 1);
    await request(app).get('/api/newsletter/bestaetigen?t=falsch-falsch-falsch-falsch').expect(404);
  });

  it('Abmelden: Seite mit Knopf, dann abgemeldet; auch als One-Click-POST', async () => {
    const t = zeile('leser@example.com')!.token;
    await request(app).get(`/api/newsletter/abmelden?t=${t}`).expect(200);
    expect(zeile('leser@example.com')?.status).toBe('active');
    await request(app).post(`/api/newsletter/abmelden?t=${t}`).type('form').send('List-Unsubscribe=One-Click').expect(200);
    expect(zeile('leser@example.com')?.status).toBe('unsubscribed');
    // erneut anmelden nach Abmeldung: neuer Token, alter Abmeldelink zeigt „ungültig“
    await request(app).post('/api/newsletter/subscribe').send({ email: 'leser@example.com' }).expect(200);
    expect(zeile('leser@example.com')?.status).toBe('pending');
    expect(zeile('leser@example.com')?.token).not.toBe(t);
    await request(app).get(`/api/newsletter/abmelden?t=${t}`).expect(404);
  });

  it('Konto: Häkchen bei der Registrierung wird mit der bestätigten Adresse aktiv; Einstellungen schalten um', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const email = 'konto@example.com';
    await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'super-secret-pass', firstName: 'Nora', lastName: 'Neu', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: true, partnerOptIn: false })
      .expect(200);
    const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email) && l.includes('confirmation'));
    spy.mockRestore();
    expect(zeile(email)).toMatchObject({ status: 'pending', source: 'signup' });
    const code = /(\d{6})$/.exec(line ?? '')?.[1];
    const r = await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(200);
    expect(zeile(email)?.status).toBe('active');
    const user = { Authorization: `Bearer ${r.body.accessToken as string}` };
    await request(app).patch('/api/user/marketing-consent').set(user).send({ newsletterOptIn: false }).expect(200);
    expect(zeile(email)?.status).toBe('unsubscribed');
    await request(app).patch('/api/user/marketing-consent').set(user).send({ newsletterOptIn: true }).expect(200);
    expect(zeile(email)).toMatchObject({ status: 'active', source: 'settings' });
    // Abmelden über den Link setzt auch die Einwilligung am Konto zurück
    await request(app).post(`/api/newsletter/abmelden?t=${zeile(email)!.token}`).expect(200);
    expect((await request(app).get('/api/user/marketing-consent').set(user).expect(200)).body.newsletterOptIn).toBe(false);
  });

  it('Verwaltung: Zahlen, Liste, CSV nur der Aktiven mit Abmeldelink, abmelden im Protokoll', async () => {
    const a = await admin();
    // ein weiterer aktiver Abonnent mit Formel-Adresse im Namen soll sicher exportiert werden
    await request(app).post('/api/newsletter/subscribe').send({ email: 'zweiter@example.com' }).expect(200);
    await request(app).post(pfad(linkAus(gesendet[gesendet.length - 1].text, 'bestaetigen'))).expect(200);
    const user = await request(app).post('/api/auth/login').send({ email: 'konto@example.com', password: 'super-secret-pass' }).expect(200);
    await request(app).get('/api/admin/newsletter').set({ Authorization: `Bearer ${user.body.accessToken as string}` }).expect(403);
    const b = (await request(app).get('/api/admin/newsletter').set(a).expect(200)).body;
    expect(b.counts.active).toBeGreaterThanOrEqual(1);
    expect(b.counts.unsubscribed).toBeGreaterThanOrEqual(1);
    expect(b.rows.some((r: { email: string }) => r.email === 'zweiter@example.com')).toBe(true);
    const csv = await request(app).get('/api/admin/newsletter.csv').set(a).expect(200);
    const zeilen = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(zeilen[0]).toBe('E-Mail;Vorname;Nachname;Sprache;Quelle;Einwilligung;Bestätigt;Abmeldelink');
    expect(zeilen.some((z) => z.startsWith('zweiter@example.com;') && z.includes('/api/newsletter/abmelden?t='))).toBe(true);
    expect(zeilen.some((z) => z.startsWith('konto@example.com;'))).toBe(false);
    const id = b.rows.find((r: { email: string }) => r.email === 'zweiter@example.com').id;
    await request(app).post(`/api/admin/newsletter/${id}/unsubscribe`).set(a).expect(200);
    expect(zeile('zweiter@example.com')?.status).toBe('unsubscribed');
    const log = (await request(app).get('/api/admin/audit?action=newsletter.').set(a).expect(200)).body.rows;
    expect(log.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['newsletter.export', 'newsletter.unsubscribe']));
  });
  it('CORS nur für die Website-Adressen, Anmeldungen je IP begrenzt', async () => {
    const pre = await request(app).options('/api/newsletter/subscribe').set('Origin', 'https://plotra.ai').set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBe('https://plotra.ai');
    const fremd = await request(app).options('/api/newsletter/subscribe').set('Origin', 'https://boese.example').set('Access-Control-Request-Method', 'POST');
    expect(fremd.headers['access-control-allow-origin']).toBeUndefined();
    let status = 200;
    for (let i = 0; i < 15 && status === 200; i++) status = (await request(app).post('/api/newsletter/subscribe').send({ email: `viel${i}@example.com` })).status;
    expect(status).toBe(429);
  });

});
