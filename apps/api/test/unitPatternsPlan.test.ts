/**
 * Musterbibliothek aus Plänen (Dok. 131 Stufe 2): Muster aus einem bearbeiteten Plan speichern (Büro), Vorschlag an den Admin,
 * Freigabe für alle (Kopie PLOTRA-…), Ablehnung, Abwahl je Büro, allgemeine Muster in jedem Auftrag – mit dem Grundriss-Paket
 * dieses Arbeitsstands (dist) und dem Beispiel des Nutzers vom 17.12.2026.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { hashPassword, type UserRow } from '../src/lib/auth.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { nowIso, objectId } from '../src/lib/ids.js';
import { activeUnitPatterns } from '../src/lib/unitPatterns.js';
import { DEMO_EMAIL } from '../src/seed.js';

type Obj = Record<string, any>;
const PASSWORD = 'demo-password-123';
/** Grundriss-Paket dieses Arbeitsstands; ohne Build (packages/floorplan: npm run build) wird der Test übersprungen */
const DIST = path.join(__dirname, '../../../packages/floorplan/dist/index.js');
const BEISPIEL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'planPatternBeispiel.json'), 'utf8')) as Obj;
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const H: Record<string, Record<string, string>> = {};

function addUser(email: string, company: string) {
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, plan_type, email_confirmed, credits_free, credits_license, credits_license_max, company, created_at, updated_at)
       VALUES (?, ?, ?, 'Test', 'Nutzer', 'STUDIO', 1, 50, 0, 0, ?, ?, ?)`,
    )
    .run(objectId(), email, hashPassword(PASSWORD), JSON.stringify({ name: company }), now, now);
}
const userOf = (email: string) => ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow;
async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-planpat-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [DEMO_EMAIL] }, { seed: true });
  app = createApp(ctx);
  // Grundriss-Paket dieses Arbeitsstands (packages/floorplan: npm run build)
  if (fs.existsSync(DIST)) setFloorplanOverride((await import(DIST)) as unknown as FloorplanModule);
  addUser('anna@buero-eins.de', 'Büro Eins');
  addUser('ben@buero-zwei.de', 'Büro Zwei');
  H.a = await login('anna@buero-eins.de');
  H.b = await login('ben@buero-zwei.de');
  H.admin = await login(DEMO_EMAIL);
}, 60_000);
afterAll(() => {
  setFloorplanOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe.skipIf(!fs.existsSync(DIST))('Muster aus Plänen: Büro', () => {
  let id = '';

  it('speichern: Entwurf beim Büro, Prüfung ausstehend, Prüfansicht mit Rücktest, Probefeldern und Änderungen', async () => {
    const res = await request(app).post('/api/unit-patterns/from-plan').set(H.a!).send({ request: BEISPIEL }).expect(201);
    const p = res.body.pattern as Obj;
    id = p.id;
    expect(id).toMatch(/^MU-3Zi-/);
    expect(p).toMatchObject({ status: 'draft', scope: 'office', review: 'pending', label: '3 Zi Abstellraum am Flurende' });
    expect(p.check.reproduced).toBe(true);
    expect(p.check.probes).toHaveLength(4);
    expect(p.check.changes.some((c: Obj) => c.text_de === 'Abstellraum vom Eingang ans Flurende' && c.strength === 'kern')).toBe(true);
    expect(p.officeKey).toBeUndefined();
    // nur das eigene Büro sieht es
    expect((await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body.patterns.map((x: Obj) => x.id)).toEqual([id]);
    expect((await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body.patterns).toEqual([]);
  });

  it('fehlerhafte Anfrage: 422 mit Gründen, nichts gespeichert; „für alle“ nur für den Admin', async () => {
    const bad = await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ request: { ...BEISPIEL, after: { ...BEISPIEL.after, rooms: [] } } }).expect(422);
    expect(bad.body.errors.join(' ')).toMatch(/after\.rooms/);
    await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ request: BEISPIEL, general: true }).expect(403);
    expect((await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body.patterns).toEqual([]);
  });

  it('„nur für mein Büro“: keine Prüfung; später für alle vorschlagen', async () => {
    const res = await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ request: { ...BEISPIEL, label_de: '3 Zi nur Büro Zwei' }, onlyOffice: true }).expect(201);
    expect(res.body.pattern.review).toBeNull();
    const pid = res.body.pattern.id as string;
    expect((await request(app).patch(`/api/unit-patterns/${pid}`).set(H.b!).send({ propose: true }).expect(200)).body.review).toBe('pending');
    expect((await request(app).patch(`/api/unit-patterns/${pid}`).set(H.b!).send({ propose: false }).expect(200)).body.review).toBeNull();
    expect((await request(app).patch(`/api/unit-patterns/${pid}`).set(H.b!).send({ status: 'active' }).expect(200)).body.status).toBe('active');
    expect((await activeUnitPatterns(ctx, userOf('ben@buero-zwei.de')))?.patterns.map((p) => (p as Obj).id)).toEqual([pid]);
  });

  it('Admin: Warteschlange nur für Verwalter; mit Büro und Anfrage', async () => {
    await request(app).get('/api/admin/unit-patterns/queue').set(H.a!).expect(403);
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    expect(q.map((x) => x.id)).toEqual([id]);
    expect(q[0]!.officeKey).toMatch(/^office:.+@buero-eins\.de$/);
    expect(q[0]!.request.after.rooms.length).toBeGreaterThan(3);
  });

  it('Admin gibt frei: Kopie PLOTRA-… für alle, Büro behält sein Muster, Protokoll; anderes Büro rechnet damit und kann es abwählen', async () => {
    const office = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns[0].officeKey as string;
    const rel = await request(app).post(`/api/admin/unit-patterns/queue/${encodeURIComponent(office)}/${id}/release`).set(H.admin!).send({}).expect(200);
    const gid = rel.body.pattern.id as string;
    expect(gid).toMatch(/^PLOTRA-3Zi-/);
    expect(rel.body.pattern).toMatchObject({ scope: 'general', status: 'active', originOffice: office });
    expect((await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns).toEqual([]);
    const own = (await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body as Obj;
    expect(own.patterns.find((x: Obj) => x.id === id)).toMatchObject({ review: 'released', releasedId: gid });
    // Büro Zwei sieht es in der allgemeinen Liste (ohne Herkunft) und rechnet damit
    const b = (await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body as Obj;
    expect(b.general.map((x: Obj) => x.id)).toEqual([gid]);
    expect(b.general[0].originOffice).toBeUndefined();
    expect(b.general[0].optedOut).toBe(false);
    const ids = async () => ((await activeUnitPatterns(ctx, userOf('ben@buero-zwei.de')))?.patterns ?? []).map((p) => (p as Obj).id as string);
    expect(await ids()).toContain(gid);
    await request(app).post(`/api/unit-patterns/general/${gid}/opt-out`).set(H.b!).send({ off: true }).expect(200);
    expect(await ids()).not.toContain(gid);
    await request(app).post(`/api/unit-patterns/general/${gid}/opt-out`).set(H.b!).send({ off: false }).expect(200);
    expect(await ids()).toContain(gid);
    const log = ctx.db.prepare("SELECT action, target_id FROM admin_audit WHERE action LIKE 'unit-pattern.%'").all() as Obj[];
    expect(log).toEqual([{ action: 'unit-pattern.release', target_id: gid }]);
  });

  it('Admin lehnt ab (mit Grund); Admin schaltet allgemeine Muster aus und löscht sie', async () => {
    const pid = (await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ request: { ...BEISPIEL, tolerance: 'weit' } }).expect(201)).body.pattern.id as string;
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    const item = q.find((x) => x.id === pid)!;
    await request(app).post(`/api/admin/unit-patterns/queue/${encodeURIComponent(item.officeKey)}/${pid}/reject`).set(H.admin!).send({ note: 'Toleranz zu weit' }).expect(200);
    const mine = (await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body.patterns.find((x: Obj) => x.id === pid);
    expect(mine).toMatchObject({ review: 'rejected', reviewNote: 'Toleranz zu weit' });
    const gid = (await request(app).get('/api/admin/unit-patterns/general').set(H.admin!).expect(200)).body.patterns[0].id as string;
    await request(app).patch(`/api/admin/unit-patterns/general/${gid}`).set(H.admin!).send({ status: 'off' }).expect(200);
    expect(((await activeUnitPatterns(ctx, userOf('ben@buero-zwei.de')))?.patterns ?? []).map((p) => (p as Obj).id)).not.toContain(gid);
    await request(app).delete(`/api/admin/unit-patterns/general/${gid}`).set(H.admin!).expect(200);
    expect((await request(app).get('/api/admin/unit-patterns/general').set(H.admin!).expect(200)).body.patterns).toEqual([]);
    // das Büromuster ist wieder vorschlagbar (Freigabe zurückgenommen)
    const own = (await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body.patterns.find((x: Obj) => x.id === id);
    expect(own).toMatchObject({ review: null, releasedId: null });
    const actions = (ctx.db.prepare("SELECT action FROM admin_audit WHERE action LIKE 'unit-pattern.%' ORDER BY created_at").all() as Obj[]).map((r) => r.action);
    expect(actions).toEqual(['unit-pattern.release', 'unit-pattern.reject', 'unit-pattern.off', 'unit-pattern.delete']);
  });

  it('Admin speichert direkt für alle', async () => {
    const res = await request(app).post('/api/unit-patterns/from-plan').set(H.admin!).send({ request: BEISPIEL, general: true }).expect(201);
    expect(res.body.pattern).toMatchObject({ scope: 'general', status: 'active' });
    expect(res.body.pattern.id).toMatch(/^PLOTRA-3Zi-/);
    expect(((await activeUnitPatterns(ctx, userOf('anna@buero-eins.de')))?.patterns ?? []).map((p) => (p as Obj).id)).toContain(res.body.pattern.id);
  });
});

/** Stufe 3: Wohnung 6 eines erzeugten Winkels (Fassung wie im Editor, auf die gelesenen Felder gekürzt) */
const WINKEL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'planVariantWinkel.json'), 'utf8')) as Obj;

describe.skipIf(!fs.existsSync(DIST))('Muster aus Plänen: aus dem Editor (Stufe 3)', () => {
  it('nur prüfen: Prüfansicht mit Skizze, Feld und Rücktest, nichts gespeichert', async () => {
    const res = await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ plan: { after: WINKEL, before: WINKEL, unitIndex: 6 }, dryRun: true }).expect(200);
    expect(res.body.saved).toBe(false);
    expect(res.body.pattern.id).toMatch(/^MU-2Zi-/);
    expect(res.body.check).toMatchObject({ reproduced: true, changes: [] });
    expect(res.body.check.sketchAfter.unitType).toBe('2Zi');
    expect(res.body.check.field.variant).toBe('L-dual');
    expect((await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body.patterns.filter((x: Obj) => x.id === res.body.pattern.id)).toEqual([]);
  });

  it('speichern: Skizze und Feld als Quelle, nicht die ganze Fassung; Fehler der Umwandlung als 422', async () => {
    const res = await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ plan: { after: WINKEL, before: WINKEL, unitIndex: 6, label_de: '2 Zi aus dem Winkel' } }).expect(201);
    expect(res.body.pattern).toMatchObject({ status: 'draft', scope: 'office', review: 'pending', label: '2 Zi aus dem Winkel' });
    const row = ctx.db.prepare('SELECT source FROM unit_patterns WHERE id = ?').get(res.body.pattern.id) as { source: string };
    const src = JSON.parse(row.source) as Obj;
    expect(Object.keys(src.request).sort()).toEqual(['after', 'before', 'field', 'label_de']);
    const bad = await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ plan: { after: WINKEL, unitIndex: 42 } }).expect(422);
    expect(bad.body.errors[0]).toMatch(/nicht im Plan/);
    await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({}).expect(400);
  });
});
