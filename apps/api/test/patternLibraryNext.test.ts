/**
 * Musterbibliothek Dok. 131 §18: Wirkung an Prüfgebäuden vor der Freigabe (Hintergrund, im Test mit eigenem Rechner),
 * wiederkehrende Nacharbeit je Muster, fast gleiche Muster zusammenführen – mit dem Grundriss-Paket dieses Arbeitsstands (dist).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { hashPassword } from '../src/lib/auth.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { nowIso, objectId } from '../src/lib/ids.js';
import { impactRunning, setImpactRunner } from '../src/lib/patternImpact.js';
import { patternVerdicts, reworkSuggestions, reworkText } from '../src/lib/patternLearning.js';
import { DEMO_EMAIL } from '../src/seed.js';
import type { PlanState } from '@plotra/planedit';

type Obj = Record<string, any>;
const PASSWORD = 'demo-password-123';
const DIST = path.join(__dirname, '../../../packages/floorplan/dist/index.js');
const BEISPIEL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'planPatternBeispiel.json'), 'utf8')) as Obj;
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const H: Record<string, Record<string, string>> = {};
const impactCalls: string[] = [];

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
const settle = async () => {
  for (let i = 0; i < 50 && impactRunning(); i++) await new Promise((r) => setTimeout(r, 10));
};

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-patnext-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [DEMO_EMAIL] }, { seed: true });
  app = createApp(ctx);
  if (fs.existsSync(DIST)) setFloorplanOverride((await import(DIST)) as unknown as FloorplanModule);
  // Wirkung: eigener Rechner statt drei Prüfgebäude (Minuten); zählt die Aufrufe
  setImpactRunner(async (p) => {
    impactCalls.push((p as Obj).id);
    return { patternId: (p as Obj).id, buildings: [{ label_de: 'Riegel 25 × 13 m', units: 2, sBefore: 0.666, sAfter: 0.663, worse: false }], buildingsUsed: 1, buildingsWorse: 0, summary_de: 'steht in 1 von 1 Prüfgebäuden im besten Grundriss (2 Wohnungen); kein Prüfgebäude schlechter.' };
  });
  addUser('anna@buero-eins.de', 'Büro Eins');
  addUser('ben@buero-zwei.de', 'Büro Zwei');
  H.a = await login('anna@buero-eins.de');
  H.b = await login('ben@buero-zwei.de');
  H.admin = await login(DEMO_EMAIL);
}, 60_000);
afterAll(() => {
  setImpactRunner(undefined);
  setFloorplanOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

/* ---------------- Nacharbeit ---------------- */

const room = (id: string, type: string, unitId: string, areaM2: number) => ({ id, type, unitId, areaM2, at: [0, 0], wallIds: [] });
const state = (rooms: ReturnType<typeof room>[]): PlanState =>
  ({
    variant: { units: [{ index: 1, unitType: '3Zi', pattern: 'MU-3Zi-aaaa', woflvM2: 0, persons: 0, polygon: [], rooms: [], freisitze: [] }] },
    parts: [{ frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } }, rooms, walls: [], furniture: [] }],
  }) as unknown as PlanState;
const UNITS = [{ index: 1, unitType: '3Zi', pattern: 'MU-3Zi-aaaa' }];
const BASE = state([room('r1', 'WOHNEN', 'u1', 30), room('r2', 'SCHLAFEN', 'u1', 14), room('r3', 'BAD', 'u1', 5), room('r4', 'ABSTELL', 'u1', 3)]);

describe('wiederkehrende Nacharbeit (Dok. 131 §18 Vorschlag 5)', () => {
  it('Urteil mit Nacharbeiten: vergrößert/verkleinert ab 0,5 m², Umwidmung; unverändert ohne', () => {
    const next = state([room('r1', 'WOHNEN', 'u1', 27.6), room('r2', 'SCHLAFEN', 'u1', 14.1), room('r3', 'BAD', 'u1', 6.2), room('r4', 'HWR', 'u1', 3)]);
    const v = patternVerdicts(UNITS, BASE, next).get(1)!;
    expect(v.changes).toEqual(expect.arrayContaining([{ k: 'bigger:BAD', dA: 1.2 }, { k: 'smaller:WOHNEN', dA: -2.4 }, { k: 'retype:ABSTELL>HWR' }]));
    // Schlafen +0,1 m² und Wohnen −4 % zählen nicht
    expect(v.changes.some((c) => c.k.includes('SCHLAFEN'))).toBe(false);
    const small = state([room('r1', 'WOHNEN', 'u1', 28.8), room('r2', 'SCHLAFEN', 'u1', 14), room('r3', 'BAD', 'u1', 5), room('r4', 'ABSTELL', 'u1', 3)]);
    expect(patternVerdicts(UNITS, BASE, small).get(1)!.changes).toEqual([]);
    expect(patternVerdicts(UNITS, BASE, BASE).get(1)!.changes).toEqual([]);
    expect(reworkText('retype:ABSTELL>HWR', (t) => ({ ABSTELL: 'Abstellraum' })[t] ?? t)).toBe('Abstellraum zu HWR umgewidmet');
  });

  it('Vorschlag erst ab zwei Projekten; letzte Stimme je Wohnung; im Büro mit Projektbezug, beim Admin ohne', () => {
    const ins = ctx.db.prepare(
      `INSERT INTO plan_feedback (created_at, office_key, project_id, scenario_id, building_id, block_index, user_id, global, office_hash, project_hash, op, signal, element_id, room_type, other_type, value, value_m, dir, label_de, detail, context)
       VALUES (?, 'o1', ?, 's', 'b', 0, 'u', 0, 'ho1', ?, 'pattern', ?, 'u1', '3Zi', 'MU-3Zi-aaaa', -1, NULL, -1, 'x', ?, '{}')`,
    );
    const put = (project: string, signal: string, changes: unknown[]) => ins.run(nowIso(), project, `h-${project}`, signal, JSON.stringify({ share: 0.1, changes }));
    put('p1', 'pattern.edited', [{ k: 'bigger:BAD', dA: 1 }]);
    expect(reworkSuggestions(ctx, ['MU-3Zi-aaaa'], 'o1').get('MU-3Zi-aaaa')).toBeUndefined();
    put('p2', 'pattern.edited', [{ k: 'bigger:BAD', dA: 1.4 }, { k: 'split:ZIMMER' }]);
    put('p3', 'pattern.edited', [{ k: 'split:ZIMMER' }]);
    // Projekt 3 später zurückgebaut: letzte Stimme ohne Nacharbeit
    put('p3', 'pattern.kept', []);
    const s = reworkSuggestions(ctx, ['MU-3Zi-aaaa'], 'o1', (t) => ({ BAD: 'Bad' })[t] ?? t).get('MU-3Zi-aaaa')!;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ kind: 'bigger:BAD', projects: 2, of: 3, meanDA: 1.2, text_de: 'In 2 von 3 Projekten Bad vergrößert (im Mittel +1,2 m²)', last: { projectId: 'p2', unitIndex: 1 } });
    expect(reworkSuggestions(ctx, ['MU-3Zi-aaaa'], null).get('MU-3Zi-aaaa')![0]!.last).toBeUndefined();
  });
});

/* ---------------- Wirkung und Zusammenführen ---------------- */

describe.skipIf(!fs.existsSync(DIST))('Wirkung vor der Freigabe und Zusammenführen (Dok. 131 §18)', () => {
  let a = '';
  let b = '';
  it('Vorschlag an den Admin startet die Wirkung; Ergebnis in der Prüfansicht; „nur für mein Büro“ nicht', async () => {
    a = (await request(app).post('/api/unit-patterns/from-plan').set(H.a!).send({ request: BEISPIEL }).expect(201)).body.pattern.id;
    await request(app).post('/api/unit-patterns/from-plan').set(H.a!).send({ request: { ...BEISPIEL, tolerance: 'weit', label_de: '3 Zi nur Büro Eins' }, onlyOffice: true }).expect(201);
    await settle();
    expect(impactCalls).toEqual([a]);
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    expect(q[0]!.impact).toMatchObject({ status: 'done', result: { buildingsWorse: 0, buildingsUsed: 1 } });
  });

  it('Admin berechnet neu (202), nur Verwalter; unbekanntes Muster 404', async () => {
    const office = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns[0].officeKey as string;
    await request(app).post(`/api/admin/unit-patterns/impact/${encodeURIComponent(office)}/${a}`).set(H.a!).expect(403);
    await request(app).post(`/api/admin/unit-patterns/impact/${encodeURIComponent(office)}/MU-3Zi-gibtsnicht`).set(H.admin!).expect(404);
    expect((await request(app).post(`/api/admin/unit-patterns/impact/${encodeURIComponent(office)}/${a}`).set(H.admin!).expect(202)).body.started).toBe(true);
    await settle();
    expect(impactCalls).toEqual([a, a]);
  });

  it('ähnliche Vorschläge zweier Büros: Zusammenführen ergibt ein allgemeines Muster, beide Vorschläge freigegeben, Protokoll', async () => {
    b = (await request(app).post('/api/unit-patterns/from-plan').set(H.b!).send({ request: { ...BEISPIEL, tolerance: 'weit' } }).expect(201)).body.pattern.id;
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    const pa = q.find((x) => x.id === a)!;
    expect(pa.similar).toMatchObject({ count: 1, offices: 2 });
    expect(pa.similar.items.map((x: Obj) => x.id)).toEqual([b]);
    await request(app).post('/api/admin/unit-patterns/merge').set(H.a!).send({ items: [{ office: pa.officeKey, id: a }, ...pa.similar.items] }).expect(403);
    const m = await request(app).post('/api/admin/unit-patterns/merge').set(H.admin!).send({ items: [{ office: pa.officeKey, id: a }, ...pa.similar.items], label: '3 Zi Abstellraum am Flurende (zusammengeführt)' }).expect(200);
    const gid = m.body.pattern.id as string;
    expect(gid).toMatch(/^PLOTRA-3Zi-/);
    expect(m.body.pattern).toMatchObject({ scope: 'general', status: 'active', label: '3 Zi Abstellraum am Flurende (zusammengeführt)' });
    expect(m.body.checks.every((c: Obj) => c.derived === true)).toBe(true);
    expect((await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns).toEqual([]);
    const mineA = (await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body.patterns.find((x: Obj) => x.id === a);
    const mineB = (await request(app).get('/api/unit-patterns').set(H.b!).expect(200)).body.patterns.find((x: Obj) => x.id === b);
    expect(mineA).toMatchObject({ review: 'released', releasedId: gid });
    expect(mineB).toMatchObject({ review: 'released', releasedId: gid });
    const log = ctx.db.prepare("SELECT action, target_id FROM admin_audit WHERE action = 'unit-pattern.merge'").all() as Obj[];
    expect(log).toEqual([{ action: 'unit-pattern.merge', target_id: gid }]);
  });

  it('nicht wartende oder anders aufgebaute Muster: 409 bzw. 422 mit Grund', async () => {
    const office = officeKeyOf('anna@buero-eins.de');
    await request(app).post('/api/admin/unit-patterns/merge').set(H.admin!).send({ items: [{ office, id: a }, { office, id: a }] }).expect(409);
    const winkel = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'planVariantWinkel.json'), 'utf8')) as Obj;
    const c = (await request(app).post('/api/unit-patterns/from-plan').set(H.a!).send({ plan: { after: winkel, unitIndex: 6, label_de: 'Winkel Wohnung sechs' } }).expect(201)).body.pattern.id as string;
    // Büro Zwei: sein Beispiel ist mit dem Zusammenführen freigegeben – erneut vorschlagen geht nicht; ein anderes Büro schlägt es neu vor
    addUser('cleo@buero-drei.de', 'Büro Drei');
    H.c = await login('cleo@buero-drei.de');
    const d = (await request(app).post('/api/unit-patterns/from-plan').set(H.c!).send({ request: BEISPIEL }).expect(201)).body.pattern.id as string;
    const r = await request(app).post('/api/admin/unit-patterns/merge').set(H.admin!).send({ items: [{ office, id: c }, { office: officeKeyOf('cleo@buero-drei.de'), id: d }] }).expect(422);
    expect(r.body.errors.join(' ')).toMatch(/anders aufgebaut/);
  });
});

function officeKeyOf(email: string): string {
  return (ctx.db.prepare("SELECT office_key FROM unit_patterns WHERE created_by = (SELECT id FROM users WHERE email = ?) LIMIT 1").get(email) as { office_key: string }).office_key;
}
