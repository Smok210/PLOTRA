/** Mailversand: Bestätigungscode und Passwort-Reset gehen über den Mailer, mit persönlichem Abschluss und Antwortadresse. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { renderMail } from '../src/lib/mail.js';

type Sent = { from: string; replyTo: string; to: string; subject: string; text: string; html: string };
const outbox: Sent[] = [];
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-mail-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, logCodes: false, signupsPerNetPerDay: 1e6 }, { seed: false });
  ctx.mailer = { send: async (m) => void outbox.push(m) };
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});
const flush = () => new Promise((r) => setTimeout(r, 10));

describe('Mailversand', () => {
  it('Registrierung schickt den Bestätigungscode mit persönlichem Abschluss', async () => {
    await request(app)
      .post('/api/auth/signup')
      .send({ email: 'erika@example.com', password: 'sehr-geheimes-pass-1', firstName: 'Erika', lastName: 'Muster', country: 'DE', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false })
      .expect(200);
    await flush();
    const m = outbox.at(-1)!;
    expect(m.to).toBe('erika@example.com');
    expect(m.from).toContain('hello@plotra.ai');
    expect(m.replyTo).toBe('hello@plotra.ai');
    expect(m.subject).toContain('Bestätigungscode');
    expect(m.text).toMatch(/Ihr Code: \d{6}/);
    expect(m.text).toContain('Hallo Erika,');
    expect(m.text).toContain('melden Sie sich jederzeit gern bei mir');
    expect(m.text).toContain('Vorschläge für weitere Funktionen');
    expect(m.text).toContain('Nicolai Scheinhardt');
    expect(m.html).toContain('Herzliche Grüße');
  });

  it('Passwort-Reset nur für bekannte Adressen (gleiche Antwort für unbekannte)', async () => {
    const n = outbox.length;
    await request(app).post('/api/auth/send-reset-password-code').send({ email: 'erika@example.com' }).expect(200);
    await request(app).post('/api/auth/send-reset-password-code').send({ email: 'niemand@example.com' }).expect(200);
    await flush();
    expect(outbox.length).toBe(n + 1);
    expect(outbox.at(-1)!.subject).toContain('Passwort zurücksetzen');
  });

  it('HTML maskiert Eingaben', () => {
    const { html } = renderMail({ to: 'a@b.c', subject: 's', paragraphs: ['<script>x</script>'] });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
