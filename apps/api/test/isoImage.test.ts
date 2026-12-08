/**
 * Isometrie der geplanten Gebäude für die Projektübersicht: Ablage, Ersatz, Rechte und Auslieferung.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { ROLE_IDS } from '../src/db.js';
import { DEMO_EMAIL } from '../src/seed.js';
import { ISO_STYLE } from '../src/lib/domain.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let userId: string;
let auth: { Authorization: string };

async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

async function jpegDataUrl(color: string) {
  const c = createCanvas(120, 90);
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, 120, 90);
  return `data:image/jpeg;base64,${(await c.encode('jpeg', 80)).toString('base64')}`;
}

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-iso-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  auth = await login(DEMO_EMAIL);
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Isometrie am Projekt', () => {
  it('legt das Bild ab, liefert es aus, ersetzt das vorige und lässt updated_at unberührt', async () => {
    const before = (ctx.db.prepare('SELECT updated_at FROM projects WHERE id = ?').get(projectId) as { updated_at: string }).updated_at;
    const a = await request(app).put(`/api/project/${projectId}/iso-image`).set(auth).send({ image: await jpegDataUrl('#ffffff') }).expect(200);
    expect(a.body.isoImage).toMatch(new RegExp(`^/api/files/${projectId}/iso/iso-[\\w-]+\\.jpg$`));
    const file = await request(app).get(a.body.isoImage).expect(200);
    expect(file.headers['content-type']).toMatch(/image\/jpeg/);
    const list = await request(app).get('/api/project').set(auth).expect(200);
    expect(list.body.find((p: { _id: string }) => p._id === projectId).isoImage).toBe(a.body.isoImage);

    const b = await request(app).put(`/api/project/${projectId}/iso-image`).set(auth).send({ image: await jpegDataUrl('#121719') }).expect(200);
    expect(b.body.isoImage).not.toBe(a.body.isoImage);
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(path.join(filesDir, a.body.isoImage.replace('/api/files/', '')))).toBe(false);
    const after = (ctx.db.prepare('SELECT updated_at FROM projects WHERE id = ?').get(projectId) as { updated_at: string }).updated_at;
    expect(after).toBe(before);
  });

  it('zeigt nur Bilder der aktuellen Stil-Fassung (ältere bis zur nächsten Aufnahme nicht)', async () => {
    const a = await request(app).put(`/api/project/${projectId}/iso-image`).set(auth).send({ image: await jpegDataUrl('#ffffff') }).expect(200);
    expect(a.body.isoImage).toContain(`/iso-${ISO_STYLE}-`);
    ctx.db.prepare('UPDATE projects SET iso_image = ? WHERE id = ?').run(`${projectId}/iso/iso-alterstil.jpg`, projectId);
    const list = await request(app).get('/api/project').set(auth).expect(200);
    expect(list.body.find((p: { _id: string }) => p._id === projectId).isoImage).toBeNull();
  });

  it('lehnt Nicht-Bilder ab', async () => {
    await request(app).put(`/api/project/${projectId}/iso-image`).set(auth).send({ image: 'data:image/png;base64,' + Buffer.alloc(64, 7).toString('base64') }).expect(400);
    await request(app).put(`/api/project/${projectId}/iso-image`).set(auth).send({ image: 'data:text/html;base64,PGh0bWw+PC9odG1sPg==AAAAAAAAAAAAAAAA' }).expect(400);
  });

  it('nur mit Schreibrecht am Projekt', async () => {
    // Leser: Kopie des Demo-Nutzers als Betrachter des Projekts
    const cols = (ctx.db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
    const sel = cols.map((c) => (c === 'id' ? '@id' : c === 'email' ? '@email' : c)).join(', ');
    ctx.db.prepare(`INSERT INTO users (${cols.join(', ')}) SELECT ${sel} FROM users WHERE id = @src`).run({ id: 'viewer-iso-1', email: 'viewer-iso@plotra.local', src: userId });
    ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, 'viewer-iso-1', ROLE_IDS.VIEWER, new Date().toISOString());
    const viewer = await login('viewer-iso@plotra.local');
    await request(app).put(`/api/project/${projectId}/iso-image`).set(viewer).send({ image: await jpegDataUrl('#ffffff') }).expect(403);
  });
});
