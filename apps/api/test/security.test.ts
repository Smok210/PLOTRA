/**
 * Schutzmaßnahmen aus dem Sicherheits-Review (Tag 9): Uploads ohne Skripte, nicht erratbare Dateipfade,
 * Fehlversuch-Grenze für Codes, Rate-Limits je IPv6-/64, Body-Limit ohne Anmeldung, Größe des Projektgebiets.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { MAX_CODE_ATTEMPTS } from '../src/routes/auth.js';
import { encodePng } from '../src/lib/png.js';
import { clientNet } from '../src/lib/rateLimit.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-sec-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: null, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6, codePer15Min: 1e6 },
    { seed: true },
  );
  app = createApp(ctx);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

async function demo() {
  const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const token = res.body.accessToken as string;
  const projects = await request(app).get('/api/project').set(bearer(token)).expect(200);
  return { token, projectId: projects.body[0]._id as string };
}

describe('Uploads', () => {
  it('erkennt den Typ an den Bytes, vergibt Dateinamen selbst und lehnt HTML mit falschem Typ ab', async () => {
    const { token, projectId } = await demo();
    const html = Buffer.from('<script>alert(1)</script>');
    await request(app).post('/api/file-upload/upload').set(bearer(token)).field('projectId', projectId).attach('file', html, { filename: 'a.html', contentType: 'image/png' }).expect(400);

    const png = encodePng(2, 2, Buffer.alloc(16, 200));
    const up = await request(app).post('/api/file-upload/upload').set(bearer(token)).field('projectId', projectId).attach('file', png, { filename: 'x.svg', contentType: 'image/svg+xml' }).expect(200);
    expect(up.body.mimeType).toBe('image/png');
    // Pfad: <projekt>/uploads/<id>-<zufall>/original.png – nicht aus der Datei-ID ableitbar
    expect(up.body.url).toMatch(new RegExp(`^/api/files/${projectId}/uploads/${up.body.fileId}-[A-Za-z0-9_-]{24}/original\\.png$`));

    const got = await request(app).get(up.body.url).expect(200);
    expect(got.headers['content-security-policy']).toContain('sandbox');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
  });

  it('liefert unter /api/files nur Bilder und PDF aus', async () => {
    const dir = path.join(filesDir, 'evil');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'x.html'), '<script>alert(1)</script>');
    await request(app).get('/api/files/evil/x.html').expect(404);
    await request(app).get('/api/files/evil/x.svg').expect(404);
  });
});

describe('Codes (Bestätigung, Passwort-Reset)', () => {
  it(`verwirft den Reset-Code nach ${MAX_CODE_ATTEMPTS} Fehlversuchen`, async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await request(app).post('/api/auth/send-reset-password-code').send({ email: DEMO_EMAIL }).expect(200);
    const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes('password reset'));
    spy.mockRestore();
    const code = /(\d{6})$/.exec(line ?? '')![1]!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
      await request(app).patch('/api/auth/reset-password').send({ email: DEMO_EMAIL, code: wrong, password: 'new-secret-pass-1' }).expect(400);
    }
    // auch der richtige Code gilt jetzt nicht mehr
    await request(app).patch('/api/auth/reset-password').send({ email: DEMO_EMAIL, code, password: 'new-secret-pass-1' }).expect(400);
    await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  });
});

describe('Limits', () => {
  it('fasst IPv6-Adressen je /64 zusammen', () => {
    expect(clientNet('2a03:4000:13:1aa7:8d4:11ff:fec8:de4e')).toBe('2a03:4000:13:1aa7::/64');
    expect(clientNet('2a03:4000:13:1aa7::1')).toBe('2a03:4000:13:1aa7::/64');
    expect(clientNet('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientNet('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(clientNet('192.0.2.7')).toBe('192.0.2.7');
  });

  it('nimmt ohne Anmeldung höchstens 1 MB JSON an', async () => {
    const big = { email: 'a@b.de', password: 'x'.repeat(2 * 1024 * 1024) };
    await request(app).post('/api/auth/login').send(big).expect(413);
  });

  it('lehnt zu große Projektgebiete ab', async () => {
    const { token } = await demo();
    await request(app).post('/api/project').set(bearer(token)).send({ createProject: { contextBounds: [-180, -85, 180, 85] } }).expect(400);
  });
});
