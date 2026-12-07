// Warteliste der Closed Beta (Nutzer 7.12.2026): Double-Opt-in von der Website, Austragen ohne Anmeldung, Verwaltung
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const gesendet: { to: string; subject: string; html: string; text: string }[] = [];

const linkAus = (text: string, art: 'bestaetigen' | 'abmelden') => new RegExp(`(https?://\\S+/api/warteliste/${art}\\?t=[\\w-]+)`).exec(text)?.[1] ?? '';
const pfad = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
interface Zeile {
  id: string;
  status: string;
  lang: string;
  role: string | null;
  plot: string | null;
  source: string | null;
  token: string;
  consent_at: string | null;
  confirmed_at: string | null;
  removed_at: string | null;
}
// jede Prüfung aus einem eigenen Netz, damit die Begrenzung je IP (10 je Stunde) nur im letzten Test greift
let netz = 0;
const anmelden = () => request(app).post('/api/warteliste/anmelden').set('X-Forwarded-For', `10.${netz}.0.1`);
const zeile = (email: string) => ctx.db.prepare('SELECT * FROM waitlist WHERE email = ?').get(email) as Zeile | undefined;

async function admin() {
  const r = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken as string}` };
}

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-warteliste-test-'));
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

describe('Warteliste', () => {
  beforeEach(() => void netz++);

  it('Anmeldung: Double-Opt-in mit Seite und Knopf, keine Auskunft über bestehende Adressen', async () => {
    await anmelden().send({ email: 'kein-mail' }).expect(400);
    await anmelden().send({ email: 'a@example.com', rolle: 'x'.repeat(81) }).expect(400);
    await anmelden().send({ email: 'a@example.com', grundstueck: 'x'.repeat(301) }).expect(400);
    await anmelden().send({ email: 'a@example.com', quelle: 'x'.repeat(61) }).expect(400);
    // Fangfeld: Antwort gleich, aber nichts gespeichert und nichts verschickt
    const vorher = gesendet.length;
    expect((await anmelden().send({ email: 'bot@example.com', firma: 'x' }).expect(200)).body).toEqual({ ok: true });
    expect(zeile('bot@example.com')).toBeUndefined();
    expect(gesendet.length).toBe(vorher);

    const r = await request(app)
      .post('/api/warteliste/anmelden')
      .send({ email: ' Planer@Example.com ', lang: 'en', rolle: 'Projektentwickler', grundstueck: 'Musterstraße 1, Berlin', quelle: 'hero' })
      .expect(200);
    expect(r.body).toEqual({ ok: true });
    expect(zeile('planer@example.com')).toMatchObject({ status: 'pending', lang: 'en', role: 'Projektentwickler', plot: 'Musterstraße 1, Berlin', source: 'hero' });
    expect(zeile('planer@example.com')?.consent_at).toBeTruthy();
    expect(gesendet.length).toBe(vorher + 1);
    const mail = gesendet[gesendet.length - 1];
    expect(mail.to).toBe('planer@example.com');
    expect(mail.subject).toMatch(/waitlist/i);
    expect(mail.text).toContain('30 days');
    const link = linkAus(mail.text, 'bestaetigen');
    expect(link).toContain('https://staging.example/api/warteliste/bestaetigen?t=');

    // erneut innerhalb von 10 Minuten: keine zweite Mail, aber Angaben aktualisiert (nicht mitgeschickte bleiben)
    await anmelden().send({ email: 'planer@example.com', quelle: 'cta' }).expect(200);
    expect(gesendet.length).toBe(vorher + 1);
    expect(zeile('planer@example.com')).toMatchObject({ role: 'Projektentwickler', plot: 'Musterstraße 1, Berlin', source: 'cta' });

    // GET zeigt nur die Seite mit Knopf (Mail-Scanner bestätigen nichts)
    const seite = await request(app).get(pfad(link)).expect(200);
    expect(seite.headers['content-type']).toContain('text/html');
    expect(seite.headers['content-security-policy']).toContain("default-src 'none'");
    expect(seite.text).toContain('<form method="post"');
    expect(seite.text).toContain('waitlist');
    expect(zeile('planer@example.com')?.status).toBe('pending');
    const ok = await request(app).post(pfad(link)).expect(200);
    expect(ok.text).toContain('on the waitlist');
    expect(zeile('planer@example.com')?.status).toBe('active');
    expect(zeile('planer@example.com')?.confirmed_at).toBeTruthy();

    // schon bestätigt: weitere Anmeldung verschickt nichts, aktualisiert aber Rolle/Grundstück/Quelle
    await anmelden().send({ email: 'planer@example.com', rolle: 'Architekt', grundstueck: 'Hauptstraße 2', quelle: 'nav' }).expect(200);
    expect(gesendet.length).toBe(vorher + 1);
    expect(zeile('planer@example.com')).toMatchObject({ status: 'active', role: 'Architekt', plot: 'Hauptstraße 2', source: 'nav' });
    await request(app).get('/api/warteliste/bestaetigen?t=falsch-falsch-falsch-falsch').expect(404);
    await request(app).post('/api/warteliste/bestaetigen?t=falsch-falsch-falsch-falsch').expect(404);
  });

  it('Deutsch: Mail und Seiten auf Deutsch', async () => {
    await anmelden().send({ email: 'deutsch@example.com' }).expect(200);
    const mail = gesendet[gesendet.length - 1];
    expect(mail.subject).toContain('Warteliste');
    expect(mail.text).toContain('30 Tagen');
    const s = await request(app).get(pfad(linkAus(mail.text, 'bestaetigen'))).expect(200);
    expect(s.text).toContain('lang="de"');
    expect(s.text).toContain('Eintrag bestätigen');
  });

  it('Austragen: Seite mit Knopf, dann entfernt ohne Rolle/Grundstück; neu eintragen gibt neuen Token', async () => {
    const t = zeile('planer@example.com')!.token;
    await request(app).get(`/api/warteliste/abmelden?t=${t}`).expect(200);
    expect(zeile('planer@example.com')?.status).toBe('active');
    await request(app).post(`/api/warteliste/abmelden?t=${t}`).expect(200);
    expect(zeile('planer@example.com')).toMatchObject({ status: 'removed', role: null, plot: null });
    expect(zeile('planer@example.com')?.removed_at).toBeTruthy();
    // Link danach: Seite „ausgetragen“, Bestätigen nicht mehr möglich
    await request(app).get(`/api/warteliste/abmelden?t=${t}`).expect(200);
    await request(app).get(`/api/warteliste/bestaetigen?t=${t}`).expect(404);

    const vorher = gesendet.length;
    await anmelden().send({ email: 'planer@example.com', rolle: 'Bauträger' }).expect(200);
    expect(gesendet.length).toBe(vorher + 1);
    expect(zeile('planer@example.com')).toMatchObject({ status: 'pending', role: 'Bauträger', plot: null, source: null, removed_at: null });
    expect(zeile('planer@example.com')?.token).not.toBe(t);
    await request(app).get(`/api/warteliste/abmelden?t=${t}`).expect(404);
  });

  it('Unbestätigte Einträge verfallen nach 30 Tagen', async () => {
    await anmelden().send({ email: 'alt@example.com' }).expect(200);
    const alt = new Date(Date.now() - 31 * 86400_000).toISOString();
    ctx.db.prepare('UPDATE waitlist SET created_at = ? WHERE email = ?').run(alt, 'alt@example.com');
    await anmelden().send({ email: 'neu@example.com' }).expect(200);
    expect(zeile('alt@example.com')).toBeUndefined();
    expect(zeile('neu@example.com')?.status).toBe('pending');
  });

  it('Verwaltung: Zahlen, Liste, CSV nur der Bestätigten, entfernen im Protokoll', async () => {
    const a = await admin();
    await anmelden().send({ email: 'zweiter@example.com', rolle: '=Formel', grundstueck: 'Weg 3; Köln', quelle: 'cta' }).expect(200);
    await request(app).post(pfad(linkAus(gesendet[gesendet.length - 1].text, 'bestaetigen'))).expect(200);

    // Nicht-Admin: verboten
    await request(app)
      .post('/api/auth/signup')
      .send({ email: 'nutzer@example.com', password: 'super-secret-pass', firstName: 'N', lastName: 'U', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false })
      .expect(200);
    const user = await request(app).post('/api/auth/login').send({ email: 'nutzer@example.com', password: 'super-secret-pass' });
    if (user.status === 200) await request(app).get('/api/admin/waitlist').set({ Authorization: `Bearer ${user.body.accessToken as string}` }).expect(403);
    await request(app).get('/api/admin/waitlist').expect(401);

    const b = (await request(app).get('/api/admin/waitlist').set(a).expect(200)).body;
    expect(b.counts.active).toBeGreaterThanOrEqual(1);
    expect(b.counts.pending).toBeGreaterThanOrEqual(1);
    expect(b.rows.some((r: { email: string; role: string }) => r.email === 'zweiter@example.com' && r.role === '=Formel')).toBe(true);
    expect(b.bySource.some((s: { source: string }) => s.source === 'cta')).toBe(true);
    const gefiltert = (await request(app).get('/api/admin/waitlist?status=pending&q=planer').set(a).expect(200)).body;
    expect(gefiltert.rows.map((r: { email: string }) => r.email)).toEqual(['planer@example.com']);

    const csv = await request(app).get('/api/admin/waitlist.csv').set(a).expect(200);
    expect(csv.headers['content-disposition']).toContain('plotra-warteliste-');
    const zeilen = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(zeilen[0]).toBe('E-Mail;Sprache;Rolle;Grundstück;Quelle;Einwilligung;Bestätigt;Abmeldelink');
    const z2 = zeilen.find((z) => z.startsWith('zweiter@example.com;'));
    expect(z2).toBeTruthy();
    expect(z2).toContain('/api/warteliste/abmelden?t=');
    expect(z2).not.toContain(';=Formel;');
    expect(zeilen.some((z) => z.startsWith('planer@example.com;'))).toBe(false);

    const id = b.rows.find((r: { email: string }) => r.email === 'zweiter@example.com').id;
    await request(app).post(`/api/admin/waitlist/${id}/remove`).set(a).expect(200);
    expect(zeile('zweiter@example.com')).toMatchObject({ status: 'removed', role: null, plot: null });
    await request(app).post('/api/admin/waitlist/gibt-es-nicht/remove').set(a).expect(404);
    const log = (await request(app).get('/api/admin/audit?action=waitlist.').set(a).expect(200)).body.rows;
    expect(log.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['waitlist.export', 'waitlist.remove']));
  });

  it('CORS nur für die Website-Adressen, nur POST, ohne Cookies; Anmeldungen je IP begrenzt', async () => {
    const pre = await request(app).options('/api/warteliste/anmelden').set('Origin', 'https://plotra.ai').set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBe('https://plotra.ai');
    expect(pre.headers['access-control-allow-credentials']).toBeUndefined();
    expect(pre.headers['access-control-allow-methods']).toBe('POST');
    const fremd = await request(app).options('/api/warteliste/anmelden').set('Origin', 'https://boese.example').set('Access-Control-Request-Method', 'POST');
    expect(fremd.headers['access-control-allow-origin']).toBeUndefined();
    let status = 200;
    for (let i = 0; i < 15 && status === 200; i++) status = (await anmelden().send({ email: `viel${i}@example.com` })).status;
    expect(status).toBe(429);
  });
});
