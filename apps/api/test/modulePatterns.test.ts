/**
 * Musterbibliothek für andere Nutzungen, Fundament (Dok. 121 §18, Dok. 131 §18.3): Zimmer- und Büromodule speichern, prüfen,
 * freigeben, abwählen; der Wohnungsgenerator bekommt sie nicht.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { hashPassword, type UserRow } from '../src/lib/auth.js';
import { nowIso, objectId } from '../src/lib/ids.js';
import { activeModulePatterns, validateModulePattern } from '../src/lib/modulePatterns.js';
import { activeUnitPatterns } from '../src/lib/unitPatterns.js';
import { DEMO_EMAIL } from '../src/seed.js';

type Obj = Record<string, any>;
const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const H: Record<string, Record<string, string>> = {};

/** Hotelzimmer 3,60 × 6,00 m: Bad am Flur links (1,60 × 2,40), Vorraum daneben, Zimmer zur Fassade */
const HOTEL = {
  use: 'hotel',
  kind: 'hotel',
  label_de: 'Hotelzimmer mit Bad am Flur',
  frame: { W: 3.6, D: 6.0 },
  rooms: [
    { code: 'BAD', rects: [[0, 0, 1.6, 2.4]] },
    { code: 'VORRAUM', rects: [[1.6, 0, 3.6, 2.4]] },
    { code: 'GASTZIMMER', rects: [[0, 2.4, 3.6, 6.0]] },
  ],
  doors: [
    { a: [2.2, 0], b: [3.1, 0], kind: 'eingang' },
    { a: [1.6, 0.8], b: [1.6, 1.6], kind: 'bad' },
  ],
  furniture: [{ type: 'bett', u: 0.4, v: 3.6, dir: 'N', w: 1.6, d: 2.0, anchor: 'wand-links' }],
};

function addUser(email: string, company: string) {
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, plan_type, email_confirmed, credits_free, credits_license, credits_license_max, company, created_at, updated_at)
       VALUES (?, ?, ?, 'Test', 'Nutzer', 'STUDIO', 1, 50, 0, 0, ?, ?, ?)`,
    )
    .run(objectId(), email, hashPassword(PASSWORD), JSON.stringify({ name: company }), now, now);
}
async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}
const userOf = (email: string) => ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow;

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-modpat-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [DEMO_EMAIL] }, { seed: true });
  app = createApp(ctx);
  addUser('anna@buero-eins.de', 'Büro Eins');
  addUser('ben@buero-zwei.de', 'Büro Zwei');
  H.a = await login('anna@buero-eins.de');
  H.b = await login('ben@buero-zwei.de');
  H.admin = await login(DEMO_EMAIL);
}, 60_000);
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Modulmuster prüfen', () => {
  it('gültiges Hotelzimmer: Kennung aus dem Inhalt, Spanne „normal“, Vorgaben ergänzt', () => {
    const v = validateModulePattern(HOTEL);
    expect(v.errors).toEqual([]);
    expect(v.pattern!.id).toMatch(/^MZ-hotel-[0-9a-f]{8}$/);
    expect(v.pattern!.span).toEqual({ W: [3.45, 3.75], D: [5.4, 6.6] });
    expect(v.pattern!.stretch).toEqual({ u: 'zimmer', v: 'zimmer' });
    // anderer Name, gleiche Kennung
    expect(validateModulePattern({ ...HOTEL, label_de: 'Anderer Name für dasselbe' }).pattern!.id).toBe(v.pattern!.id);
  });
  it('Fehler mit Gründen: Art, Überlappung, Belegung, Flurtür, Bad, barrierefrei', () => {
    const e = (p: Obj) => validateModulePattern({ ...HOTEL, ...p }).errors.join(' | ');
    expect(e({ kind: 'office-cell' })).toMatch(/gibt es für Hotel nicht/);
    expect(e({ rooms: [...HOTEL.rooms, { code: 'SCHRANK', rects: [[1, 3, 2, 4]] }] })).toMatch(/überlappen/);
    expect(e({ rooms: HOTEL.rooms.slice(0, 2) })).toMatch(/belegen nur/);
    expect(e({ doors: [{ a: [1.6, 0.8], b: [1.6, 1.6] }] })).toMatch(/Tür zum Flur fehlt/);
    expect(e({ rooms: [{ code: 'VORRAUM', rects: [[0, 0, 3.6, 2.4]] }, HOTEL.rooms[2]] })).toMatch(/braucht ein Bad/);
    expect(e({ kind: 'hotel-bf' })).toMatch(/Barrierefreie/);
    expect(e({ rooms: [{ code: 'BAD', rects: [[0, 0, 1.6, 2.4]] }, { code: 'VORRAUM', rects: [[1.6, 0, 3.6, 2.4]] }, { code: 'GASTZIMMER', rects: [[0, 2.4, 3.6, 7]] }] })).toMatch(/außerhalb des Rahmens/);
  });
});

describe('Modulmuster speichern, prüfen, freigeben', () => {
  let id = '';
  it('Büro speichert: 201, Art Modul, Nutzung Hotel, in der Prüfliste; ungültig: 422 mit Gründen; dryRun speichert nichts', async () => {
    await request(app).post('/api/unit-patterns/module').set(H.a!).send({ pattern: { ...HOTEL, rooms: HOTEL.rooms.slice(0, 2) } }).expect(422);
    const dry = await request(app).post('/api/unit-patterns/module').set(H.a!).send({ pattern: HOTEL, dryRun: true }).expect(200);
    expect(dry.body.saved).toBe(false);
    expect((await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body.patterns).toEqual([]);
    const res = await request(app).post('/api/unit-patterns/module').set(H.a!).send({ pattern: HOTEL }).expect(201);
    id = res.body.pattern.id;
    expect(res.body.pattern).toMatchObject({ use: 'hotel', kind: 'module', unitType: 'hotel', review: 'pending', status: 'draft' });
    expect(res.body.pattern.preview.field).toMatchObject({ w: 3.6, d: 6 });
    expect(res.body.pattern.preview.rooms.map((r: Obj) => r.type)).toEqual(['BAD', 'VORRAUM', 'GASTZIMMER']);
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    expect(q.map((x) => [x.id, x.use, x.kind])).toEqual([[id, 'hotel', 'module']]);
  });
  it('aktiv im Büro: Hotel-Abnehmer bekommt es, der Wohnungsgenerator nicht', async () => {
    await request(app).patch(`/api/unit-patterns/${id}`).set(H.a!).send({ status: 'active' }).expect(200);
    expect(activeModulePatterns(ctx, userOf('anna@buero-eins.de'), 'hotel').map((p) => p.id)).toEqual([id]);
    expect(activeModulePatterns(ctx, userOf('anna@buero-eins.de'), 'office')).toEqual([]);
    expect(await activeUnitPatterns(ctx, userOf('anna@buero-eins.de'))).toBeNull();
  });
  it('Admin gibt frei: PLOTRA-Z-…, allgemein, Nutzung bleibt; anderes Büro bekommt es und kann es abwählen; Wirkung und Zusammenführen nur für Wohnungen', async () => {
    const office = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns[0].officeKey as string;
    await request(app).post(`/api/admin/unit-patterns/impact/${encodeURIComponent(office)}/${id}`).set(H.admin!).expect(422);
    const rel = await request(app).post(`/api/admin/unit-patterns/queue/${encodeURIComponent(office)}/${id}/release`).set(H.admin!).send({}).expect(200);
    const gid = rel.body.pattern.id as string;
    expect(gid).toBe(id.replace(/^MZ-/, 'PLOTRA-Z-'));
    expect(rel.body.pattern).toMatchObject({ scope: 'general', status: 'active', use: 'hotel', kind: 'module' });
    const ben = userOf('ben@buero-zwei.de');
    expect(activeModulePatterns(ctx, ben, 'hotel').map((p) => p.id)).toEqual([gid]);
    expect(await activeUnitPatterns(ctx, ben)).toBeNull();
    await request(app).post(`/api/unit-patterns/general/${gid}/opt-out`).set(H.b!).send({ off: true }).expect(200);
    expect(activeModulePatterns(ctx, ben, 'hotel')).toEqual([]);
    // zweites Büro schlägt dasselbe Modul vor: ähnlich zum allgemeinen, Zusammenführen abgelehnt
    const b = (await request(app).post('/api/unit-patterns/module').set(H.b!).send({ pattern: { ...HOTEL, frame: { W: 3.7, D: 6.0 }, rooms: [{ code: 'BAD', rects: [[0, 0, 1.6, 2.4]] }, { code: 'VORRAUM', rects: [[1.6, 0, 3.7, 2.4]] }, { code: 'GASTZIMMER', rects: [[0, 2.4, 3.7, 6.0]] }] } }).expect(201)).body.pattern;
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    const item = q.find((x) => x.id === b.id)!;
    expect(item.similar.items).toEqual([{ office: '*', id: gid }]);
    await request(app).post('/api/admin/unit-patterns/merge').set(H.admin!).send({ items: [{ office: item.officeKey, id: b.id }, { office: '*', id: gid }] }).expect(422);
  });
});
