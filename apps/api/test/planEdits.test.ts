/**
 * Bearbeitungen eines Grundrisses am Projekt (Dok. 52, Etappe E0): anlegen, lesen, Folgespeichern, Konflikte (409), Löschen,
 * Grenzen, Rechte, Mitlöschen mit Variante und Projekt, ohne Credits.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { ROLE_IDS } from '../src/db.js';
import { hashPassword } from '../src/lib/auth.js';
import { objectId, sha256 } from '../src/lib/ids.js';
import { canonicalJson, freezeBase, parsePlanEditKey, PLAN_EDIT_LIMITS, PLAN_OP_NAMES, validateOps } from '../src/lib/planEdits.js';
import { recordAgreement } from '../src/routes/auth.js';
import { configureReplayWorkers, replayPoolLoad, resetReplayState } from '../src/lib/planReplay.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let userId: string;
let projectId: string;
let scenarioId: string;

async function token(email = DEMO_EMAIL) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

/** weiterer Nutzer, optional als Mitglied des Demo-Projekts */
function addUser(email: string, roleId?: string): string {
  const id = objectId();
  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, email_confirmed, created_at, updated_at) VALUES (?, ?, ?, 'T', 'Est', 1, ?, ?)`,
    )
    .run(id, email, hashPassword(PASSWORD), now, now);
  recordAgreement(ctx, id);
  if (roleId) ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, id, roleId, now);
  return id;
}

const base = { key: 'v1', label: 'Variante 1', flats: [{ id: 'f1', rooms: [{ id: 'r1', type: 'living', area: 21.5 }] }], walls: [{ id: 'w1', a: { x: 0, y: 0 }, b: { x: 4, y: 0 } }] };
const ops = [
  { op: 'furniture.move', id: 'fu:1', t: 0.4, offset: 0.1, rotation: 90, refWallId: 'w1' },
  { op: 'door.flip', id: 'd.2', hinge: 'b', swingInto: null },
  { op: 'room.rename', id: 'r1', label: 'Arbeiten', type: 'study' },
  { op: 'wall.move', id: 'w1', delta: -0.375 },
  { op: 'wall.add', id: 'nw1', roomId: 'r1', p: [1.5, 2], angle: 90, door: true },
  { op: 'furniture.add', id: 'f9', type: 'sessel', w: 0.8, d: 0.8, t: 1, offset: 0.05, rotation: 0, refWallId: 'w1' },
];
const url = (b = 'b1', i: number | string = 0, s = scenarioId, p = projectId) => `/api/projects/${p}/plan-edits/${s}/${b}/${i}`;
const count = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM floorplan_edits').get() as { n: number }).n;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-planedit-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT id FROM projects WHERE creator_id = ? LIMIT 1').get(userId) as { id: string }).id;
  scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

beforeEach(() => ctx.db.prepare('DELETE FROM floorplan_edits').run());

describe('reine Funktionen', () => {
  it('kanonische Serialisierung hängt nicht von der Schlüsselreihenfolge ab', () => {
    const a = canonicalJson({ b: [1, { y: 'ä', x: null }], a: 1.5 });
    expect(a).toBe('{"a":1.5,"b":[1,{"x":null,"y":"ä"}]}');
    expect(canonicalJson({ a: 1.5, b: [1, { x: null, y: 'ä' }] })).toBe(a);
    expect(freezeBase({ b: 1, a: 2 }).hash).toBe(sha256('{"a":2,"b":1}'));
    expect(freezeBase({ b: 1, a: 2 }).hash).not.toBe(freezeBase({ b: 2, a: 1 }).hash);
    // gleiches Ergebnis wie nach einem Weg über JSON (so kommt die Ausgangsfassung beim Server an)
    const odd = { u: undefined, n: Number.NaN, l: [undefined, 1] };
    expect(canonicalJson(odd)).toBe(canonicalJson(JSON.parse(JSON.stringify(odd))));
  });

  it('Ausgangsfassung: nur Objekte, begrenzte Tiefe und Größe', () => {
    expect(() => freezeBase([1])).toThrow(/JSON object/);
    expect(() => freezeBase('x')).toThrow(/JSON object/);
    let deep: unknown = 1;
    for (let i = 0; i < 100; i++) deep = { d: deep };
    expect(() => freezeBase(deep)).toThrow(/nested too deeply/);
    expect(() => freezeBase({ s: 'x'.repeat(PLAN_EDIT_LIMITS.baseBytes) })).toThrow(/too large/);
    // Größe in Bytes, nicht in Zeichen
    expect(() => freezeBase({ s: 'ä'.repeat(PLAN_EDIT_LIMITS.baseBytes / 2) })).toThrow(/too large/);
  });

  it('Operationen: unbekannte Felder entfallen, Fehler nennen die Stelle', () => {
    // Wandgraph (Dok. 57 E2)
    expect(validateOps([{ op: 'node.move', id: 'w28', p: [1, 2], to: [1, 2.5] }, { op: 'wall.draw', id: 'nw1', a: [0, 0], b: [3, 0.2], thickness: 0.1, door: true }, { op: 'wall.split', id: 'w30', t: 1.8 }, { op: 'room.set', id: 'nw1.r', type: 'SCHLAFEN', label: 'Schlafen' }]).ops).toHaveLength(4);
    expect(() => validateOps([{ op: 'wall.draw', id: 'nw1', a: [0, 0], b: [3, 0], thickness: 2 }])).toThrow(/ops\.0\.thickness/);
    const r = validateOps([{ op: 'door.move', id: 'd1', t: 0.5, fremd: 1 }]);
    expect(r.ops).toEqual([{ op: 'door.move', id: 'd1', t: 0.5 }]);
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: 0.5 }, { op: 'wall.delete', id: 'w1' }])).toThrow(/ops\.1\.op: unknown operation/);
    expect(() => validateOps([{ op: 'door.move', id: 'd 1', t: 0.5 }])).toThrow(/ops\.0\.id/);
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: Infinity }])).toThrow(/ops\.0\.t/);
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: '0.5' }])).toThrow(/ops\.0\.t/);
    expect(() => validateOps({})).toThrow(/array/);
  });

  it('Rückgängig-Gruppe (Wandzug): Feld group bleibt erhalten, optional, Form wie eine Kennung', () => {
    const ops = [
      { op: 'wall.draw', id: 'nw1', a: [0, 0], b: [3, 0], group: 'g1' },
      { op: 'wall.draw', id: 'nw2', a: [3, 0], b: [3, 2], group: 'g1' },
      { op: 'room.set', id: 'nw1.r', type: 'SCHLAFEN' },
      { op: 'node.move', id: 'w28', p: [1, 2], to: [1, 2.5], group: 'g2' },
    ];
    expect(validateOps(ops).ops).toEqual(ops);
    expect(validateOps(ops).json).toContain('"group":"g1"');
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: 0.5, group: 'g 1' }])).toThrow(/ops\.0\.group/);
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: 0.5, group: 7 }])).toThrow(/ops\.0\.group/);
    expect(() => validateOps([{ op: 'door.move', id: 'd1', t: 0.5, group: 'x'.repeat(65) }])).toThrow(/ops\.0\.group/);
  });

  it('Operationen des Editors E2b/E2c und des Möbelkatalogs werden angenommen', () => {
    const all = [
      { op: 'wall.remove', id: 'w31' },
      // Wandreste mitnehmen bzw. ganze Wandlinie (Nutzerbefund 19.11.); „Raum löschen“ = Gruppe solcher wall.remove
      { op: 'wall.remove', id: 'w46', clean: true, group: 'g2:room' },
      { op: 'wall.move', id: 'w48', delta: -0.5, line: true },
      { op: 'wall.add', id: 'nw.1', roomId: 'r4', p: [1.6, 3], angle: 90, type: 'ZIMMER', label: 'Zimmer', door: true },
      { op: 'wall.add', id: 'nw.2', roomId: 'r4', p: [-3.25, 0], angle: 0 },
      { op: 'door.add', id: 'nd1', wallId: 'w28', t: 0.6 },
      { op: 'door.add', id: 'nd2', wallId: 'w28', t: 1.6, width: 1.01 },
      { op: 'door.remove', id: 'd2' },
      { op: 'furniture.add', id: 'f1', type: 'bett-doppel', w: 1.6, d: 2, t: 1, offset: 0.05, rotation: 90, refWallId: 'w28' },
      { op: 'furniture.swap', id: 'm18', type: 'esstisch', w: 1.6, d: 1.8, t: 1, offset: 0.05, rotation: 0, refWallId: null },
      { op: 'furniture.swap', id: 'm4', type: 'kuechenzeile', w: 3.3, d: 0.6, t: 1, offset: 0.125, rotation: 90 },
    ];
    expect(validateOps(all).ops).toEqual(all);
    for (const name of ['wall.remove', 'wall.add', 'door.add', 'door.remove', 'furniture.add', 'furniture.swap']) expect(PLAN_OP_NAMES).toContain(name);
    // Fehler nennen Stelle und Feld
    const bad: [unknown, RegExp][] = [
      [{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1], angle: 0 }, /ops\.0\.p/],
      [{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1, 2], angle: 400 }, /ops\.0\.angle/],
      [{ op: 'wall.add', id: 'n', roomId: 'r 4', p: [1, 2], angle: 0 }, /ops\.0\.roomId/],
      [{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1, 20000], angle: 0 }, /ops\.0\.p/],
      [{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1, 2], angle: 0, door: 'ja' }, /ops\.0\.door/],
      [{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1, 2], angle: 0, type: 'x'.repeat(41) }, /ops\.0\.type/],
      [{ op: 'door.add', id: 'n', wallId: 'w1' }, /ops\.0\.t/],
      [{ op: 'door.add', id: 'n', wallId: 'w1', t: 1, width: 0.2 }, /ops\.0\.width/],
      [{ op: 'furniture.add', id: 'f', type: 'Bett', w: 1, d: 2, t: 0, offset: 0, rotation: 0, refWallId: 'w1' }, /ops\.0\.type/],
      [{ op: 'furniture.add', id: 'f', type: 'bett', w: 0, d: 2, t: 0, offset: 0, rotation: 0, refWallId: 'w1' }, /ops\.0\.w/],
      [{ op: 'furniture.add', id: 'f', type: 'bett', w: 1, d: 11, t: 0, offset: 0, rotation: 0, refWallId: 'w1' }, /ops\.0\.d/],
      [{ op: 'furniture.add', id: 'f', type: 'bett', w: 1, d: 2, t: 0, offset: 0, rotation: 0 }, /ops\.0\.refWallId/],
      [{ op: 'furniture.swap', id: 'f', type: 'bett', w: 1, d: 2, t: 0, offset: 0 }, /ops\.0\.rotation/],
    ];
    for (const [op, re] of bad) expect(() => validateOps([op]), JSON.stringify(op)).toThrow(re);
  });

  it('Operationen für Fenster und Türen werden angenommen und geprüft', () => {
    const all = [
      { op: 'window.move', id: 'f3', t: 5.2 },
      { op: 'window.resize', id: 'f3', width: 1.5 },
      { op: 'window.resize', id: 'f2', width: 1.25, t: 3 },
      { op: 'window.add', id: 'nf1', wallId: 'w12', t: 2, width: 0.75 },
      { op: 'window.add', id: 'nf2', wallId: 'w1', t: 14, width: 2, sill: 0, frenchDoor: true },
      { op: 'window.remove', id: 'f6' },
      { op: 'window.set', id: 'f3', frenchDoor: true },
      { op: 'window.set', id: 'f4', sill: 0.6 },
      { op: 'door.set', id: 'd2', width: 1.01 },
      { op: 'door.set', id: 'd3', swing: 'sliding' },
      { op: 'door.rehost', id: 'd2', wallId: 'w28', t: 1.2 },
    ];
    expect(validateOps(all).ops).toEqual(all);
    for (const name of ['window.move', 'window.resize', 'window.add', 'window.remove', 'window.set', 'door.set', 'door.rehost']) expect(PLAN_OP_NAMES).toContain(name);
    const bad: [unknown, RegExp][] = [
      [{ op: 'window.move', id: 'f3' }, /ops\.0\.t/],
      [{ op: 'window.resize', id: 'f3', width: 0.3 }, /ops\.0\.width/],
      [{ op: 'window.resize', id: 'f3', width: 4.5 }, /ops\.0\.width/],
      [{ op: 'window.add', id: 'nf', wallId: 'w 1', t: 1, width: 1 }, /ops\.0\.wallId/],
      [{ op: 'window.add', id: 'nf', wallId: 'w1', t: 1, width: 1, sill: -0.1 }, /ops\.0\.sill/],
      [{ op: 'window.set', id: 'f3', frenchDoor: 'ja' }, /ops\.0\.frenchDoor/],
      [{ op: 'window.set', id: 'f3', sill: 2.5 }, /ops\.0\.sill/],
      [{ op: 'door.set', id: 'd2', swing: 'pendel' }, /ops\.0\.swing/],
      [{ op: 'door.set', id: 'd2', width: 5 }, /ops\.0\.width/],
      [{ op: 'door.rehost', id: 'd2', t: 1 }, /ops\.0\.wallId/],
    ];
    for (const [op, re] of bad) expect(() => validateOps([op]), JSON.stringify(op)).toThrow(re);
  });

  it('Schlüssel aus dem Pfad', () => {
    expect(parsePlanEditKey('b-1', '12')).toEqual({ buildingId: 'b-1', blockIndex: 12 });
    for (const bad of ['-1', '1.5', '01', 'x', '', '1e3']) expect(() => parsePlanEditKey('b1', bad)).toThrow(/blockIndex/);
    expect(() => parsePlanEditKey('b/1', '0')).toThrow(/buildingId/);
    expect(() => parsePlanEditKey('x'.repeat(65), '0')).toThrow(/buildingId/);
  });
});

describe('Bearbeitung anlegen, lesen, fortschreiben, löschen', () => {
  it('ohne Anmeldung 401', async () => {
    await request(app).get(`/api/projects/${projectId}/plan-edits`).expect(401);
    await request(app).get(url()).expect(401);
    await request(app).put(url()).send({ variantKey: 'v1', base, ops }).expect(401);
    await request(app).delete(url()).expect(401);
  });

  it('erstes Speichern friert die Ausgangsfassung ein; Lesen liefert sie zurück', async () => {
    const h = await token();
    await request(app).get(url()).set(h).expect(404);
    const put = await request(app).put(url()).set(h).send({ variantKey: 'v1', generatorVersion: 'gen-7', base, ops }).expect(200);
    const edit = put.body.edit;
    expect(edit).toMatchObject({ schema: 'plotra-plan-edit/1', buildingId: 'b1', blockIndex: 0, variantKey: 'v1', generatorVersion: 'gen-7', revision: 1, updatedBy: userId });
    expect(edit.baseHash).toBe(sha256(canonicalJson(base)));
    expect(edit.ops).toEqual(ops);
    expect(edit.createdAt).toBe(edit.updatedAt);
    expect(Object.keys(edit).sort()).toEqual(['baseHash', 'blockIndex', 'buildingId', 'createdAt', 'generatorVersion', 'ops', 'revision', 'schema', 'updatedAt', 'updatedBy', 'variantKey']);

    const got = await request(app).get(url()).set(h).expect(200);
    expect(got.body.edit).toEqual(edit);
    expect(got.body.base).toEqual(base);

    const list = await request(app).get(`/api/projects/${projectId}/plan-edits`).query({ scenarioId }).set(h).expect(200);
    expect(list.body.edits).toEqual([edit]);
    expect(JSON.stringify(list.body)).not.toContain('Variante 1');
  });

  it('erstes Speichern ohne Ausgangsfassung: 400; generatorVersion fehlt → null', async () => {
    const h = await token();
    const r = await request(app).put(url()).set(h).send({ variantKey: 'v1', ops }).expect(400);
    expect(r.body.message).toMatch(/base/);
    await request(app).put(url()).set(h).send({ variantKey: 'v1', base: null, ops }).expect(400);
    const ok = await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops: [] }).expect(200);
    expect(ok.body.edit.generatorVersion).toBeNull();
    expect(ok.body.edit.ops).toEqual([]);
  });

  it('Folgespeichern ohne Ausgangsfassung erhöht die Fassung und lässt die Ausgangsfassung stehen', async () => {
    const h = await token();
    const first = (await request(app).put(url()).set(h).send({ variantKey: 'v1', generatorVersion: 'gen-7', base, ops }).expect(200)).body.edit;
    const next = (await request(app).put(url()).set(h).send({ variantKey: 'v1', generatorVersion: 'gen-8', ops: [ops[0]], ifRevision: 1 }).expect(200)).body.edit;
    expect(next).toMatchObject({ revision: 2, baseHash: first.baseHash, generatorVersion: 'gen-7', createdAt: first.createdAt });
    expect(next.ops).toEqual([ops[0]]);
    // dieselbe Ausgangsfassung in anderer Schlüsselreihenfolge ist kein Konflikt
    const reordered = { walls: base.walls, flats: base.flats, label: base.label, key: base.key };
    const third = (await request(app).put(url()).set(h).send({ variantKey: 'v1', base: reordered, ops, ifRevision: 2 }).expect(200)).body.edit;
    expect(third.revision).toBe(3);
    // erneutes „erstes Speichern“ (Ausgangsfassung ohne Fassung) überschreibt eine vorhandene Bearbeitung nicht (zweiter Nutzer)
    const clash = await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops: [] }).expect(409);
    expect(clash.body).toMatchObject({ reason: 'REVISION', edit: { revision: 3 } });
    expect((await request(app).get(url()).set(h).expect(200)).body.base).toEqual(base);
  });

  it('409 bei anderer Ausgangsfassung, anderer Variante und veralteter Fassung – nichts wird ersetzt', async () => {
    const h = await token();
    const first = (await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops }).expect(200)).body.edit;

    const otherBase = await request(app).put(url()).set(h).send({ variantKey: 'v1', base: { ...base, label: 'neu berechnet' }, ops: [] }).expect(409);
    expect(otherBase.body).toMatchObject({ reason: 'BASE', edit: first });
    expect(typeof otherBase.body.error).toBe('string');

    const otherVariant = await request(app).put(url()).set(h).send({ variantKey: 'v2', ops: [] }).expect(409);
    expect(otherVariant.body).toMatchObject({ reason: 'VARIANT', edit: first });

    const stale = await request(app).put(url()).set(h).send({ variantKey: 'v1', ops: [], ifRevision: 7 }).expect(409);
    expect(stale.body).toMatchObject({ reason: 'REVISION', edit: first });

    const got = await request(app).get(url()).set(h).expect(200);
    expect(got.body.edit).toEqual(first);
    expect(got.body.base).toEqual(base);
  });

  it('ifRevision auf eine inzwischen zurückgesetzte Bearbeitung: 409 ohne Neuanlage', async () => {
    const h = await token();
    const r = await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops, ifRevision: 3 }).expect(409);
    expect(r.body.edit).toBeNull();
    expect(count()).toBe(0);
    // ifRevision 0 = "es gibt noch keine"
    await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops, ifRevision: 0 }).expect(200);
    await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops, ifRevision: 0 }).expect(409);
  });

  it('Abschnitte, Gebäude und Varianten sind getrennt; Liste nach Variante gefiltert', async () => {
    const h = await token();
    const other = (await request(app).post('/api/evaluation/new').set(h).send({ projectId }).expect(200)).body;
    const otherId = (other._id ?? other.id ?? other.evaluationId) as string;
    expect(otherId).toMatch(/^[0-9a-f]{24}$/);
    await request(app).put(url('b1', 0)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url('b1', 1)).set(h).send({ variantKey: 'v3', base, ops: [] }).expect(200);
    await request(app).put(url('b2', 0)).set(h).send({ variantKey: 'v1', base, ops: [] }).expect(200);
    await request(app).put(url('b1', 0, otherId)).set(h).send({ variantKey: 'v9', base, ops: [] }).expect(200);
    const mine = (await request(app).get(`/api/projects/${projectId}/plan-edits`).query({ scenarioId }).set(h).expect(200)).body.edits;
    expect(mine.map((e: { buildingId: string; blockIndex: number }) => `${e.buildingId}/${e.blockIndex}`)).toEqual(['b1/0', 'b1/1', 'b2/0']);
    const all = (await request(app).get(`/api/projects/${projectId}/plan-edits`).set(h).expect(200)).body.edits;
    expect(all).toHaveLength(4);
    expect((await request(app).get(url('b1', 0, otherId)).set(h).expect(200)).body.edit.variantKey).toBe('v9');
  });

  it('Löschen setzt zurück (204, auch wenn nichts da ist); danach beginnt die Zählung neu', async () => {
    const h = await token();
    await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url()).set(h).send({ variantKey: 'v1', ops }).expect(200);
    const del = await request(app).delete(url()).set(h).expect(204);
    expect(del.text).toBe('');
    await request(app).get(url()).set(h).expect(404);
    await request(app).delete(url()).set(h).expect(204);
    const again = await request(app).put(url()).set(h).send({ variantKey: 'v2', base: { ...base, key: 'v2' }, ops: [] }).expect(200);
    expect(again.body.edit).toMatchObject({ revision: 1, variantKey: 'v2' });
  });

  it('verbraucht keine Credits', async () => {
    const h = await token();
    const credits = () => ctx.db.prepare('SELECT credits_free AS f, credits_license AS l FROM users WHERE id = ?').get(userId);
    const ledger = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM credit_ledger').get() as { n: number }).n;
    const before = { c: credits(), l: ledger() };
    await request(app).put(url()).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url()).set(h).send({ variantKey: 'v1', ops }).expect(200);
    await request(app).get(url()).set(h).expect(200);
    await request(app).delete(url()).set(h).expect(204);
    expect({ c: credits(), l: ledger() }).toEqual(before);
  });
});

describe('Grenzen', () => {
  const put = async (body: unknown, target = url()) => request(app).put(target).set(await token()).send(body as object);

  it('Ausgangsfassung über 2 MB: 400', async () => {
    const big = { ...base, blob: 'x'.repeat(PLAN_EDIT_LIMITS.baseBytes) };
    const r = await put({ variantKey: 'v1', base: big, ops: [] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/base is too large/);
    // knapp darunter geht
    const fits = { blob: 'x'.repeat(PLAN_EDIT_LIMITS.baseBytes - 100) };
    expect((await put({ variantKey: 'v1', base: fits, ops: [] })).status).toBe(200);
    expect(count()).toBe(1);
  });

  it('Ausgangsfassung muss ein Objekt sein', async () => {
    for (const b of [[base], 'plan', 5]) expect((await put({ variantKey: 'v1', base: b, ops: [] })).status).toBe(400);
  });

  it('zu viele oder zu große Operationen: 400', async () => {
    const many = Array.from({ length: PLAN_EDIT_LIMITS.opsCount + 1 }, (_, i) => ({ op: 'furniture.remove', id: `f${i}` }));
    const r = await put({ variantKey: 'v1', base, ops: many });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/at most 2000/);
    expect((await put({ variantKey: 'v1', base, ops: many.slice(0, PLAN_EDIT_LIMITS.opsCount) })).status).toBe(200);
    // 2000 Einträge mit je größtmöglichen Feldern überschreiten 300 kB
    const fat = Array.from({ length: 2000 }, (_, i) => ({ op: 'room.rename', id: `r${i}`.padEnd(64, 'x'), label: 'L'.repeat(80), type: 'T'.repeat(40) }));
    const r2 = await put({ variantKey: 'v1', ops: fat });
    expect(r2.status).toBe(400);
    expect(r2.body.message).toMatch(/300 kB/);
  });

  it('unbekannte Operation, kaputte Kennungen, zu lange Texte, falsche Zahlen: 400', async () => {
    const cases: unknown[] = [
      [{ op: 'wall.move', id: 'w1', t: 1 }],
      [{ id: 'w1' }],
      ['furniture.remove'],
      [null],
      [{ op: 'furniture.remove', id: 'a b' }],
      [{ op: 'furniture.remove', id: '' }],
      [{ op: 'furniture.remove', id: 'x'.repeat(65) }],
      [{ op: 'furniture.remove', id: '<script>' }],
      [{ op: 'furniture.remove', id: 7 }],
      [{ op: 'furniture.move', id: 'f1', t: 0.5, offset: 0, rotation: 0, refWallId: 'w/1' }],
      [{ op: 'furniture.move', id: 'f1', t: 0.5, offset: 0 }],
      [{ op: 'furniture.move', id: 'f1', t: null, offset: 0, rotation: 0 }],
      [{ op: 'door.move', id: 'd1', t: '0.5' }],
      [{ op: 'door.flip', id: 'd1', hinge: 'c' }],
      [{ op: 'door.flip', id: 'd1', swingInto: 'r 1' }],
      [{ op: 'room.rename', id: 'r1', label: 'x'.repeat(81) }],
      [{ op: 'room.rename', id: 'r1', type: 'x'.repeat(41) }],
      [{ op: 'wall.move', id: 'w1' }],
      [{ op: 'wall.move', id: 'w1', delta: 51 }],
      [{ op: 'wall.move', id: 'w1', delta: '0.5' }],
      [{ op: 'wall.move', id: 'w1', delta: 0.5, line: 'yes' }],
      [{ op: 'wall.remove', id: 'w1', clean: 1 }],
      { op: 'furniture.remove', id: 'f1' },
    ];
    for (const c of cases) {
      const r = await put({ variantKey: 'v1', base, ops: c });
      expect(r.status, JSON.stringify(c)).toBe(400);
      expect(r.body.message, JSON.stringify(c)).toMatch(/ops/);
    }
    expect(count()).toBe(0);
    // Grenzwerte selbst sind erlaubt
    const ok = await put({ variantKey: 'v1', base, ops: [{ op: 'room.rename', id: 'x'.repeat(64), label: 'ä'.repeat(80), type: 'x'.repeat(40) }, { op: 'door.flip', id: 'A.b_c:d-1' }] });
    expect(ok.status).toBe(200);
  });

  it('Rumpf und Pfad: fehlende Variante, falsche Fassung, falscher Abschnitt, fremde Variante', async () => {
    expect((await put({ base, ops: [] })).status).toBe(400);
    expect((await put({ variantKey: '', base, ops: [] })).status).toBe(400);
    expect((await put({ variantKey: 'v'.repeat(201), base, ops: [] })).status).toBe(400);
    expect((await put({ variantKey: 'v1', base })).status).toBe(400);
    expect((await put({ variantKey: 'v1', base, ops: [], ifRevision: 1.5 })).status).toBe(400);
    expect((await put({ variantKey: 'v1', base, ops: [], ifRevision: -1 })).status).toBe(400);
    expect((await put({ variantKey: 'v1', base, ops: [], generatorVersion: 5 })).status).toBe(400);
    for (const i of ['-1', '1.5', 'x', '01']) expect((await put({ variantKey: 'v1', base, ops: [] }, url('b1', i))).status, i).toBe(400);
    expect((await put({ variantKey: 'v1', base, ops: [] }, url('b%201', 0))).status).toBe(400);
    expect((await put({ variantKey: 'v1', base, ops: [] }, url('b1', 0, 'a'.repeat(24)))).status).toBe(404);
    expect((await put({ variantKey: 'v1', base, ops: [] }, url('b1', 0, 'keine-id'))).status).toBe(404);
    const h = await token();
    await request(app).get(`/api/projects/${projectId}/plan-edits`).query({ scenarioId: 'a'.repeat(24) }).set(h).expect(404);
    expect(count()).toBe(0);
  });
});

describe('Rechte', () => {
  it('Nutzer ohne Mitgliedschaft: 404 wie beim Projekt selbst, nichts lesbar oder änderbar', async () => {
    addUser('fremd@plotra.local');
    const owner = await token();
    await request(app).put(url()).set(owner).send({ variantKey: 'v1', base, ops }).expect(200);
    const h = await token('fremd@plotra.local');
    await request(app).get(`/api/project/${projectId}`).set(h).expect(404);
    await request(app).get(`/api/projects/${projectId}/plan-edits`).set(h).expect(404);
    await request(app).get(url()).set(h).expect(404);
    await request(app).put(url()).set(h).send({ variantKey: 'v1', ops: [] }).expect(404);
    await request(app).delete(url()).set(h).expect(404);
    expect((await request(app).get(url()).set(owner).expect(200)).body.edit.revision).toBe(1);
  });

  it('Leser darf lesen, aber weder schreiben noch löschen (403); Contributor darf beides', async () => {
    addUser('leser@plotra.local', ROLE_IDS.VIEWER);
    const contributorId = addUser('mitarbeit@plotra.local', ROLE_IDS.CONTRIBUTOR);
    const owner = await token();
    await request(app).put(url()).set(owner).send({ variantKey: 'v1', base, ops }).expect(200);

    const viewer = await token('leser@plotra.local');
    expect((await request(app).get(`/api/projects/${projectId}/plan-edits`).query({ scenarioId }).set(viewer).expect(200)).body.edits).toHaveLength(1);
    expect((await request(app).get(url()).set(viewer).expect(200)).body.base).toEqual(base);
    await request(app).put(url()).set(viewer).send({ variantKey: 'v1', ops: [] }).expect(403);
    await request(app).put(url('b9', 0)).set(viewer).send({ variantKey: 'v1', base, ops: [] }).expect(403);
    await request(app).delete(url()).set(viewer).expect(403);
    expect(count()).toBe(1);

    const contributor = await token('mitarbeit@plotra.local');
    const saved = await request(app).put(url()).set(contributor).send({ variantKey: 'v1', ops: [], ifRevision: 1 }).expect(200);
    expect(saved.body.edit).toMatchObject({ revision: 2, updatedBy: contributorId });
    // der erste Bearbeiter hat noch Fassung 1 → Konflikt
    await request(app).put(url()).set(owner).send({ variantKey: 'v1', ops, ifRevision: 1 }).expect(409);
    await request(app).delete(url()).set(contributor).expect(204);
  });

  it('Freigabe-Link: kein Zugriff auf Bearbeitungen (weder lesen noch schreiben)', async () => {
    const owner = await token();
    await request(app).put(url()).set(owner).send({ variantKey: 'v1', base, ops }).expect(200);
    const link = await request(app).post('/api/share-link').set(owner).send({ projectId });
    expect(link.status).toBeLessThan(300);
    const shareToken = new URL(link.body.url as string).searchParams.get('token')!;
    await request(app).get('/api/shared/project').query({ token: shareToken }).expect(200);
    await request(app).get(url()).query({ token: shareToken }).expect(401);
    await request(app).put(url()).query({ token: shareToken }).send({ variantKey: 'v1', ops: [] }).expect(401);
    await request(app).put(url()).set({ Authorization: `Bearer ${shareToken}` }).send({ variantKey: 'v1', ops: [] }).expect(401);
    await request(app).delete(url()).query({ token: shareToken }).expect(401);
    expect(count()).toBe(1);
  });
});

describe('Mitlöschen', () => {
  it('gelöschte Variante nimmt ihre Bearbeitungen mit, die der anderen bleiben', async () => {
    const h = await token();
    const other = (await request(app).post('/api/evaluation/new').set(h).send({ projectId }).expect(200)).body;
    const otherId = (other._id ?? other.id ?? other.evaluationId) as string;
    await request(app).put(url('b1', 0)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url('b1', 0, otherId)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url('b1', 1, otherId)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    expect(count()).toBe(3);
    await request(app).delete(`/api/evaluation/${otherId}`).set(h).expect(200);
    expect(count()).toBe(1);
    await request(app).get(url('b1', 0, otherId)).set(h).expect(404);
    await request(app).get(url('b1', 0)).set(h).expect(200);
  });

  it('gelöschtes Projekt: Bearbeitungen nicht mehr erreichbar; endgültig weg, sobald das Projekt aus der Datenbank fällt', async () => {
    const h = await token();
    // eigenes Projekt samt Variante direkt anlegen (das Demo-Projekt brauchen die anderen Tests)
    const src = ctx.db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as Record<string, unknown>;
    const pid = objectId();
    const cols = Object.keys(src);
    ctx.db.prepare(`INSERT INTO projects (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => (c === 'id' ? pid : src[c])));
    ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(pid, userId, ROLE_IDS.ADMIN, new Date().toISOString());
    const ev = (await request(app).post('/api/evaluation/new').set(h).send({ projectId: pid }).expect(200)).body;
    const sid = (ev._id ?? ev.id ?? ev.evaluationId) as string;
    await request(app).put(url('b1', 0, sid, pid)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    await request(app).put(url('b1', 0)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);

    // Projekte werden weich gelöscht (deleted_at), wie die übrigen Projekttabellen bleibt die Zeile zunächst liegen
    await request(app).delete(`/api/project/${pid}`).set(h).expect(200);
    await request(app).get(url('b1', 0, sid, pid)).set(h).expect(404);
    await request(app).get(`/api/projects/${pid}/plan-edits`).set(h).expect(404);
    await request(app).put(url('b1', 0, sid, pid)).set(h).send({ variantKey: 'v1', ops: [] }).expect(404);

    // hartes Löschen (Konto löschen: DELETE FROM projects) räumt über den Fremdschlüssel mit auf
    ctx.db.prepare('DELETE FROM projects WHERE id = ?').run(pid);
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM floorplan_edits WHERE project_id = ?').get(pid) as { n: number }).n).toBe(0);
    expect(count()).toBe(1);
  });
});

describe('Nachrechnen auf dem Server (Dok. 57 E4)', () => {
  const REAL = JSON.parse(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json'), 'utf8')) as Record<string, unknown>;
  const serverResult = () => JSON.parse((ctx.db.prepare('SELECT server_result FROM floorplan_edits').get() as { server_result: string }).server_result) as Record<string, unknown>;

  it('Speichern rechnet nach und merkt das Ergebnis; nicht greifende neue Schritte: 422 mit ihren Nummern', async () => {
    const h = await token();
    const grow = { op: 'wall.move', id: 'w28', delta: -0.5 };
    const put = await request(app).put(url()).set(h).send({ variantKey: 'v1', base: REAL, ops: [grow] }).expect(200);
    expect(put.body.server).toEqual({ replayed: true, skipped: 0 });
    const r = serverResult();
    expect(r).toMatchObject({ v: 1, replayed: true, skipped: 0, ops: 1 });
    // das Bad (Wohnung 1) ist größer geworden: Fläche aus der Nachrechnung, nicht aus dem Browser
    const bath = (r.units as { index: number; rooms: { type: string; areaM2: number }[] }[]).find((u) => u.index === 1)!.rooms.find((x) => x.type === 'BAD')!;
    expect(bath.areaM2).toBeGreaterThan(5);
    // Möbel, das es nicht gibt: abgelehnt, nichts gespeichert
    const bad = await request(app).put(url()).set(h).send({ variantKey: 'v1', ops: [grow, { op: 'furniture.remove', id: 'gibtsnicht' }], ifRevision: 1 }).expect(422);
    expect(bad.body).toMatchObject({ reason: 'SKIPPED', skipped: 1, skippedAt: [1], ops: ['furniture.remove'] });
    expect((ctx.db.prepare('SELECT revision FROM floorplan_edits').get() as { revision: number }).revision).toBe(1);
    // erstes Speichern mit nicht greifendem Schritt ebenso
    await request(app).put(url('b2', 0)).set(h).send({ variantKey: 'v1', base: REAL, ops: [{ op: 'wall.remove', id: 'w1' }] }).expect(422);
  });

  it('Altdaten: gespeicherte Bearbeitung mit übersprungenem Schritt lädt und lässt sich fortschreiben; ohne Modell nicht nachgerechnet', async () => {
    const h = await token();
    const frozen = freezeBase(REAL);
    const now = new Date().toISOString();
    const legacyOps = [{ op: 'furniture.remove', id: 'gibtsnicht' }];
    ctx.db
      .prepare(`INSERT INTO floorplan_edits (project_id, scenario_id, building_id, block_index, variant_key, generator_version, base, base_hash, ops, revision, created_at, updated_at, updated_by)
                VALUES (?, ?, 'b1', 0, 'v1', NULL, ?, ?, ?, 3, ?, ?, ?)`)
      .run(projectId, scenarioId, frozen.json, frozen.hash, JSON.stringify(legacyOps), now, now, userId);
    const got = await request(app).get(url()).set(h).expect(200);
    expect(got.body.edit.ops).toEqual(legacyOps);
    // der alte, wirkungslose Schritt bleibt erlaubt; ein neuer, greifender kommt dazu
    const put = await request(app).put(url()).set(h).send({ variantKey: 'v1', ops: [...legacyOps, { op: 'door.flip', id: 'd2', hinge: 'b' }], ifRevision: 3 }).expect(200);
    expect(put.body.server).toEqual({ replayed: true, skipped: 1 });
    // Ausgangsfassung ohne Bauteilmodell (ältere Ergebnisse): gespeichert wie bisher, markiert als nicht nachgerechnet
    await request(app).put(url('b3', 0)).set(h).send({ variantKey: 'v1', base, ops }).expect(200);
    const old = JSON.parse((ctx.db.prepare("SELECT server_result FROM floorplan_edits WHERE building_id = 'b3'").get() as { server_result: string }).server_result);
    expect(old).toMatchObject({ replayed: false, units: [] });
  });

  it('Grenzen: zu viele Schritte zum Nachrechnen → 413 mit Grund', async () => {
    const h = await token();
    const many = Array.from({ length: 801 }, (_, i) => ({ op: 'door.flip', id: 'd2', hinge: i % 2 ? 'a' : 'b' }));
    const r = await request(app).put(url()).set(h).send({ variantKey: 'v1', base: REAL, ops: many }).expect(413);
    expect(r.body).toMatchObject({ reason: 'REPLAY_OPS', ops: 801, max: 800 });
    expect(r.body.message).toMatch(/too many steps/);
  });

  it('harte Zeitgrenze (O3): hängender Schritt im Rechenprozess wird abgebrochen → 422 REPLAY_TIME, die API antwortet währenddessen', async () => {
    const h = await token();
    await request(app).get('/api/health').expect(200); // Engine laden (sonst misst die Antwortzeit unten das Laden)
    const hang = new URL('./fixtures/hang-planedit.mjs', import.meta.url).href;
    await configureReplayWorkers({ moduleUrl: hang, hardMs: 1500 });
    try {
      const t0 = Date.now();
      const put = request(app).put(url('b9', 0)).set(h).send({ variantKey: 'v1', base: REAL, ops: [{ op: 'door.flip', id: 'd2', hinge: 'a' }] }).then((r) => r);
      await new Promise((r) => setTimeout(r, 400));
      // der Schritt hängt im Rechenprozess, der Hauptthread ist frei
      const t1 = Date.now();
      const health = await request(app).get('/api/health').expect(200);
      expect(Date.now() - t1).toBeLessThan(400);
      expect(health.body.replayPool).toMatchObject({ size: 1, running: 1 });
      const r = await put;
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ reason: 'REPLAY_TIME', total: 1 });
      expect(r.body.message).toMatch(/took too long/);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(1400);
      expect(count()).toBe(0);
      // der Prozess wurde ersetzt: frei für die nächste Nachrechnung
      expect(replayPoolLoad()).toMatchObject({ size: 1, running: 0 });
    } finally {
      await configureReplayWorkers();
    }
    // mit dem echten Modul rechnet derselbe Abschnitt wieder
    const ok = await request(app).put(url('b9', 0)).set(h).send({ variantKey: 'v1', base: REAL, ops: [{ op: 'door.flip', id: 'd2', hinge: 'a' }] }).expect(200);
    expect(ok.body.server).toEqual({ replayed: true, skipped: 0 });
  }, 20_000);

  it('Warteschlange begrenzt: ist sie voll, kommt sofort 503 REPLAY_BUSY statt unbegrenztem Warten', async () => {
    const h = await token();
    const hang = new URL('./fixtures/hang-planedit.mjs', import.meta.url).href;
    resetReplayState(); // sonst antwortet der Zwischenspeicher aus dem vorigen Test
    await configureReplayWorkers({ moduleUrl: hang, hardMs: 1500, workers: 1, maxQueue: 1 });
    try {
      const body = { variantKey: 'v1', base: REAL, ops: [{ op: 'door.flip', id: 'd2', hinge: 'a' }] };
      const first = request(app).put(url('b9', 0)).set(h).send(body).then((r) => r); // rechnet (hängt)
      await new Promise((r) => setTimeout(r, 300));
      const second = request(app).put(url('b9', 1)).set(h).send(body).then((r) => r); // wartet
      await new Promise((r) => setTimeout(r, 300));
      expect(replayPoolLoad()).toMatchObject({ running: 1, queued: 1 });
      const t0 = Date.now();
      const third = await request(app).put(url('b9', 2)).set(h).send(body);
      expect(Date.now() - t0).toBeLessThan(500);
      expect(third.status).toBe(503);
      expect(third.body).toMatchObject({ reason: 'REPLAY_BUSY', retryAfterSec: 2 });
      expect((await first).status).toBe(422);
      expect((await second).status).toBe(422);
    } finally {
      await configureReplayWorkers();
    }
  }, 20_000);
});
