/**
 * Stilbibliothek der Fassadengestaltung, Stil aus Referenzfoto und das Werkzeug des Assistenten (Dok. 76 §16).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { fromJson } from '../src/db.js';
import { toolByName, toolDefinitions } from '../src/lib/agent/tools.js';
import { applyDesignPatch, designPatchSchema } from '../src/lib/facadeDesign.js';
import { designFromPhoto, photoMediaType } from '../src/lib/facadePhoto.js';
import { requireProject } from '../src/lib/permissions.js';
import { resetFacadePhotoLimiter, setFacadePhotoReaderOverride } from '../src/routes/facadeStyles.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let projectId: string;
let userId: string;
let auth: { Authorization: string };

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const design = { style: 'brick', wall: 'brick_dark', scopes: { base: { wall: 'concrete' } }, trims: { band: { mat: 'stone', size: 0.25, out: 0.03 } } };

/** zweiter Nutzer: Kopie des Demo-Nutzers mit eigener Kennung und Adresse (gleiches Passwort), ohne Projekte */
function cloneUser(id: string, email: string, company: string | null) {
  const cols = (ctx.db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
  const sel = cols.map((c) => (c === 'id' ? '@id' : c === 'email' ? '@email' : c === 'company' ? '@company' : c)).join(', ');
  ctx.db.prepare(`INSERT INTO users (${cols.join(', ')}) SELECT ${sel} FROM users WHERE id = @src`).run({ id, email, company, src: userId });
}

async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-facade-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  auth = await login(DEMO_EMAIL);
});

afterAll(() => {
  setFacadePhotoReaderOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Änderung an einer Gestaltung', () => {
  it('nur genannte Felder ändern sich; null entfernt Bereich, Bauteil und Regel', () => {
    const a = applyDesignPatch(design, { scopes: { top: 'metal_light', base: null }, trims: { plinth: {}, band: null }, shade: { sides: ['S', 'W', 'S'], add: 'awning' }, noise: 'loud', revealCm: 22 });
    expect(a).toMatchObject({ style: 'brick', wall: 'brick_dark', reveal: 0.22, scopes: { top: { wall: 'metal_light' } }, trims: { plinth: { mat: 'concrete', size: 0.9, out: 0.03 } }, shade: { sides: ['S', 'W'], add: 'awning' }, noise: { from: 'loud' } });
    expect((a.scopes as Record<string, unknown>).base).toBeUndefined();
    expect((a.trims as Record<string, unknown>).band).toBeUndefined();
    const b = applyDesignPatch(a, { shade: null, noise: null, scopes: { top: null }, trims: { plinth: null } });
    expect(b).toEqual({ style: 'brick', wall: 'brick_dark', reveal: 0.22 });
    // das Original bleibt unverändert
    expect(design.scopes.base.wall).toBe('concrete');
  });

  it('Fensterformat, Teilung und Fassadenraster (Dok. 94): Format und Teilung gehören zum Stil, das Raster bleibt beim Stilwechsel', () => {
    const a = applyDesignPatch(design, { format: 'low', division: 'classic', grid: 'narrow' });
    expect(a).toMatchObject({ format: 'low', division: 'classic', grid: 'narrow' });
    const b = applyDesignPatch(a, { style: 'brick_tall' });
    expect(b.format).toBeUndefined();
    expect(b.division).toBeUndefined();
    expect(b.grid).toBe('narrow');
    const c = applyDesignPatch(b, { grid: 'plan', format: null });
    expect(c.grid).toBeUndefined();
    expect(designPatchSchema.safeParse({ grid: 'huge' }).success).toBe(false);
  });

  it('Fassadenordnung (Dok. 94 Schritt 5): verwirft eigene Werte der Ordnungsfelder, bleibt beim Stilwechsel, null entfernt sie', () => {
    const own = applyDesignPatch(design, { format: 'low', division: 'classic', trims: { plinth: {} } });
    const a = applyDesignPatch({ ...own, rules: [{ id: 'r1', action: 'balcony', target: 'typical', pattern: 'all' }] }, { order: 'loggias' });
    expect(a.order).toBe('loggias');
    for (const k of ['format', 'division', 'rules', 'trims']) expect(a[k], k).toBeUndefined();
    expect(a.wall).toBe('brick_dark');
    // in derselben Änderung genannte Werte gelten als eigene Abweichung
    expect(applyDesignPatch(own, { order: 'calm', format: 'floor' })).toMatchObject({ order: 'calm', format: 'floor' });
    const b = applyDesignPatch(a, { style: 'render' });
    expect(b.order).toBe('loggias');
    // dieselbe Ordnung noch einmal: nichts verworfen
    expect(applyDesignPatch({ ...a, format: 'floor' }, { order: 'loggias' }).format).toBe('floor');
    expect(applyDesignPatch(b, { order: null }).order).toBeUndefined();
    expect(designPatchSchema.safeParse({ order: 'chaos' }).success).toBe(false);
    // Deckung geneigter Dächer: eigene Wahl, null = passend zur Wand
    expect(applyDesignPatch(b, { pitchedRoof: 'roof_slate' }).pitchedRoof).toBe('roof_slate');
    expect(applyDesignPatch({ ...b, pitchedRoof: 'roof_slate' }, { pitchedRoof: null }).pitchedRoof).toBeUndefined();
    expect(designPatchSchema.safeParse({ pitchedRoof: 'roof_gravel' }).success).toBe(false);
  });

  it('Stilwechsel verwirft eigene Symbole sowie Wand und Dach des alten Stils, behält Ordnung und Gliederung', () => {
    const old = { ...design, roof: 'roof_green', groups: { 'window:m': [] }, scopes: { base: { wall: 'concrete', groups: { door: [] } } } };
    const a = applyDesignPatch(old, { style: 'timber' });
    expect(a).toEqual({ style: 'timber', scopes: { base: { wall: 'concrete' } }, trims: design.trims });
    // gleicher Stil: nichts geht verloren
    expect(applyDesignPatch(old, { style: 'brick' }).groups).toEqual({ 'window:m': [] });
    expect(applyDesignPatch(undefined, {})).toEqual({ style: 'render' });
    // einfache Wahlen: Rahmenfarbe und Bogenfenster; der Stilwechsel nimmt die Rahmenfarbe des neuen Stils
    const f = applyDesignPatch({ style: 'render' }, { frame: 'frame_wood', arched: true });
    expect(f).toEqual({ style: 'render', frame: 'frame_wood', arched: true });
    expect(applyDesignPatch(f, { style: 'brick' })).toEqual({ style: 'brick', arched: true });
    expect(applyDesignPatch(f, { frame: null, arched: false })).toEqual({ style: 'render' });
  });

  it('unbekannte Felder und Werte werden abgelehnt', () => {
    expect(designPatchSchema.safeParse({ wall: 'gold' }).success).toBe(false);
    expect(designPatchSchema.safeParse({ scopes: { roofside: 'timber' } }).success).toBe(false);
    expect(designPatchSchema.safeParse({ groups: {} }).success).toBe(false);
    expect(designPatchSchema.safeParse({ trims: { band: { sizeCm: 9999 } } }).success).toBe(false);
  });
});

describe('Stilbibliothek', () => {
  it('ohne Anmeldung 401; eigene Stile speichern, überschreiben, löschen', async () => {
    await request(app).get('/api/facade-styles').expect(401);
    const empty = await request(app).get('/api/facade-styles').set(auth).expect(200);
    expect(empty.body).toMatchObject({ own: [], project: [], office: [] });
    const a = await request(app).post('/api/facade-styles').set(auth).send({ name: ' Klinker dunkel ', scope: 'user', design }).expect(201);
    expect(a.body).toMatchObject({ name: 'Klinker dunkel', scope: 'user', mine: true, design });
    // gleicher Name (Groß-/Kleinschreibung egal): überschreibt
    const b = await request(app).post('/api/facade-styles').set(auth).send({ name: 'klinker DUNKEL', scope: 'user', design: { style: 'render' } }).expect(200);
    expect(b.body.id).toBe(a.body.id);
    const list = await request(app).get('/api/facade-styles').set(auth).expect(200);
    expect(list.body.own).toHaveLength(1);
    expect(list.body.own[0].design).toEqual({ style: 'render' });
    await request(app).delete(`/api/facade-styles/${a.body.id as string}`).set(auth).expect(200);
    await request(app).delete(`/api/facade-styles/${a.body.id as string}`).set(auth).expect(404);
  });

  it('Eingaben: Name, Bereich und Größe werden geprüft', async () => {
    await request(app).post('/api/facade-styles').set(auth).send({ name: '', scope: 'user', design }).expect(400);
    await request(app).post('/api/facade-styles').set(auth).send({ name: 'x', scope: 'team', design }).expect(400);
    await request(app).post('/api/facade-styles').set(auth).send({ name: 'x', scope: 'project', design }).expect(400);
    await request(app).post('/api/facade-styles').set(auth).send({ name: 'x', scope: 'user', design: { blob: 'x'.repeat(130_000) } }).expect(400);
  });

  it('Projektstile sehen alle Mitglieder des Projekts, Fremde nicht; löschen darf nur der Urheber', async () => {
    const p = await request(app).post('/api/facade-styles').set(auth).send({ name: 'Quartier', scope: 'project', projectId, design }).expect(201);
    const mine = await request(app).get(`/api/facade-styles?projectId=${projectId}`).set(auth).expect(200);
    expect(mine.body.project.map((s: { name: string }) => s.name)).toEqual(['Quartier']);
    // ohne projectId erscheinen Projektstile nicht
    expect((await request(app).get('/api/facade-styles').set(auth).expect(200)).body.project).toEqual([]);
    // zweiter Nutzer ohne Zugang zum Projekt
    cloneUser('aaaaaaaaaaaaaaaaaaaaaaa1', 'fremd@anderes-buero.example', null);
    const o = await login('fremd@anderes-buero.example');
    await request(app).get(`/api/facade-styles?projectId=${projectId}`).set(o).expect(404);
    await request(app).post('/api/facade-styles').set(o).send({ name: 'Y', scope: 'project', projectId, design }).expect(404);
    await request(app).delete(`/api/facade-styles/${p.body.id as string}`).set(o).expect(404);
    await request(app).delete(`/api/facade-styles/${p.body.id as string}`).set(auth).expect(200);
  });

  it('Bürostile: nur mit Firmenname und geschäftlicher E-Mail-Domain; Kolleginnen und Kollegen sehen sie', async () => {
    // ohne Firmenname → 409
    cloneUser('aaaaaaaaaaaaaaaaaaaaaaa2', 'anna@buero-nord.example', null);
    const anna = await login('anna@buero-nord.example');
    await request(app).post('/api/facade-styles').set(anna).send({ name: 'Büro', scope: 'office', design }).expect(409);
    // Firmenname mit Freemail-Adresse → ebenfalls kein Büro
    cloneUser('aaaaaaaaaaaaaaaaaaaaaaa3', 'jemand@gmail.com', JSON.stringify({ name: 'Büro Nord' }));
    await request(app).post('/api/facade-styles').set(await login('jemand@gmail.com')).send({ name: 'Büro', scope: 'office', design }).expect(409);
    // Büro = Firmenname + geschäftliche Domain
    ctx.db.prepare('UPDATE users SET company = ? WHERE id = ?').run(JSON.stringify({ name: 'Büro Nord' }), 'aaaaaaaaaaaaaaaaaaaaaaa2');
    const s = await request(app).post('/api/facade-styles').set(anna).send({ name: 'Bürostandard', scope: 'office', design }).expect(201);
    const mine = await request(app).get('/api/facade-styles').set(anna).expect(200);
    expect(mine.body.officeName).toBe('Büro Nord');
    expect(mine.body.office).toMatchObject([{ name: 'Bürostandard', mine: true }]);
    // Kollege: gleiche Domain und gleicher Firmenname (andere Schreibweise) → sieht den Stil, darf ihn aber nicht löschen oder überschreiben
    cloneUser('aaaaaaaaaaaaaaaaaaaaaaa4', 'ben@buero-nord.example', JSON.stringify({ name: 'büro nord' }));
    const ben = await login('ben@buero-nord.example');
    const seen = await request(app).get('/api/facade-styles').set(ben).expect(200);
    expect(seen.body.office).toMatchObject([{ name: 'Bürostandard', mine: false }]);
    await request(app).post('/api/facade-styles').set(ben).send({ name: 'Bürostandard', scope: 'office', design }).expect(409);
    await request(app).delete(`/api/facade-styles/${s.body.id as string}`).set(ben).expect(404);
    // gleiche Firma, andere Domain → fremdes Büro
    cloneUser('aaaaaaaaaaaaaaaaaaaaaaa5', 'carl@buero-sued.example', JSON.stringify({ name: 'Büro Nord' }));
    expect((await request(app).get('/api/facade-styles').set(await login('carl@buero-sued.example')).expect(200)).body.office).toEqual([]);
    await request(app).delete(`/api/facade-styles/${s.body.id as string}`).set(anna).expect(200);
  });
});

describe('Stil aus Referenzfoto', () => {
  it('ohne Schlüssel 503; Bildart und Größe werden geprüft', async () => {
    resetFacadePhotoLimiter();
    await request(app).post('/api/facade-styles/from-photo').send({ image: PNG.toString('base64') }).expect(401);
    await request(app).post('/api/facade-styles/from-photo').set(auth).send({ image: PNG.toString('base64') }).expect(503);
    await request(app).post('/api/facade-styles/from-photo').set(auth).send({ image: Buffer.alloc(300, 7).toString('base64') }).expect(400);
    expect(photoMediaType(PNG)).toBe('image/png');
    expect(photoMediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(photoMediaType(Buffer.from('GIF89a........'))).toBeNull();
  });

  it('liefert den Vorschlag des Lesers, speichert nichts und begrenzt die Zahl der Fotos', async () => {
    resetFacadePhotoLimiter();
    let seen: { bytes: number; type: string } | null = null;
    setFacadePhotoReaderOverride(async (img, type) => {
      seen = { bytes: img.length, type };
      return { design: { style: 'brick', wall: 'brick_red' }, summary: 'Roter Klinker mit tiefen Laibungen.' };
    });
    const res = await request(app).post('/api/facade-styles/from-photo').set(auth).send({ image: `data:image/png;base64,${PNG.toString('base64')}` }).expect(200);
    expect(res.body).toEqual({ design: { style: 'brick', wall: 'brick_red' }, summary: 'Roter Klinker mit tiefen Laibungen.' });
    expect(seen).toEqual({ bytes: PNG.length, type: 'image/png' });
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM facade_styles').get() as { n: number }).n).toBe(0);
    for (let i = 0; i < 19; i++) await request(app).post('/api/facade-styles/from-photo').set(auth).send({ image: PNG.toString('base64') }).expect(200);
    await request(app).post('/api/facade-styles/from-photo').set(auth).send({ image: PNG.toString('base64') }).expect(429);
    resetFacadePhotoLimiter();
  });

  it('Antwort des Modells wird zur Gestaltung: abweichende Geschosse, Gliederung, Sonnenschutz nur wenn der Stil keinen hat', () => {
    const base = { isFacade: true, style: 'render' as const, wall: 'plaster_warm' as const, roof: 'roof_gravel' as const, railing: 'bars' as const, revealCm: 61.4, baseWall: 'brick_dark' as const, topWall: 'plaster_warm' as const, plinth: null, band: 'stone' as const, pilaster: null, cornice: null, frame: 'frame_white' as const, arched: true, shade: 'awning' as const, format: 'plan' as const, division: 'phi' as const, order: null, summary: '' };
    expect(designFromPhoto(base)).toEqual({
      style: 'render', wall: 'plaster_warm', roof: 'roof_gravel', railing: 'bars', reveal: 0.5, frame: 'frame_white', arched: true,
      scopes: { base: { wall: 'brick_dark' } },
      trims: { band: { mat: 'stone', size: 0.25, out: 0.03 } },
      shade: { sides: ['N', 'E', 'S', 'W'], add: 'awning' },
    });
    expect(designFromPhoto({ ...base, style: 'awning' }).shade).toBeUndefined();
    const plain = designFromPhoto({ ...base, frame: null, arched: false });
    expect('frame' in plain || 'arched' in plain).toBe(false);
    // Fensterformat, Teilung und Ordnung (Dok. 94): Ordnung zuerst, Gliederung und Format des Fotos bleiben eigene Werte
    const ordered = designFromPhoto({ ...base, order: 'classic', format: 'low', division: 'classic' });
    expect(ordered).toMatchObject({ order: 'classic', format: 'low', division: 'classic', trims: { band: { mat: 'stone' } } });
    expect('format' in plain || 'division' in plain || 'order' in plain).toBe(false);
  });
});

describe('Werkzeug des Assistenten: set_facade_design', () => {
  const evaluation = () => ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string; plotra_objects: string; version: number };
  const toolCtx = () => {
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as never;
    return { ctx, user, access: requireProject(ctx, userId, projectId), evaluationId: evaluation().id, lang: 'de' };
  };

  it('ist angemeldet und beschreibt die Änderung auf der Freigabekarte', () => {
    const tool = toolByName('set_facade_design')!;
    expect(tool.kind).toBe('write');
    expect(toolDefinitions().some((d) => d.name === 'set_facade_design')).toBe(true);
    expect(tool.describe!({ allBuildings: true, style: 'brick', scopes: { base: 'concrete' }, trims: { band: {} }, shade: { sides: ['S', 'W'] } }, toolCtx() as never)).toBe(
      'Fassade aller Gebäude gestalten: Stil brick; base: concrete; band an; Sonnenschutz nur S/W',
    );
  });

  it('schreibt die Gestaltung in das Gebäude, führt Änderungen zusammen und erhöht die Version', async () => {
    const tool = toolByName('set_facade_design')!;
    // das Demo-Szenario hat kein Gebäude: ein einfaches Volumen einsetzen
    const ev0 = evaluation();
    const objs = fromJson<Record<string, unknown>[]>(ev0.plotra_objects, []);
    objs.push({ id: 'b-test', type: 'building', footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, detailing: { type: 'volume', height: 9, functionId: 'apartments' }, properties: {} });
    ctx.db.prepare('UPDATE evaluations SET plotra_objects = ? WHERE id = ?').run(JSON.stringify(objs), ev0.id);
    const before = evaluation();
    const buildings = fromJson<{ id: string; type: string; properties?: Record<string, unknown> }[]>(before.plotra_objects, []).filter((o) => o.type === 'building');
    expect(buildings.length).toBeGreaterThan(0);
    const id = buildings[0]!.id;
    await tool.run(tool.schema.parse({ buildingId: id, style: 'brick', scopes: { base: 'concrete' } }), toolCtx() as never);
    const r = (await tool.run(tool.schema.parse({ buildingId: id, trims: { band: {} }, scopes: { top: 'metal_light' } }), toolCtx() as never)) as { facadeDesign: unknown };
    expect(r.facadeDesign).toEqual({ style: 'brick', scopes: { base: { wall: 'concrete' }, top: { wall: 'metal_light' } }, trims: { band: { mat: 'plaster_white', size: 0.25, out: 0.03 } } });
    const after = evaluation();
    expect(after.version).toBe(before.version + 2);
    const saved = fromJson<{ id: string; properties?: Record<string, unknown> }[]>(after.plotra_objects, []).find((o) => o.id === id)!;
    expect(saved.properties!.facadeDesign).toEqual(r.facadeDesign);
    await expect(tool.run(tool.schema.parse({ buildingId: 'nope', wall: 'timber' }), toolCtx() as never)).rejects.toThrow('Unknown building id');
    await expect(tool.run(tool.schema.parse({ wall: 'timber' }), toolCtx() as never)).rejects.toThrow('Give a buildingId');
    // zurücksetzen
    const z = (await tool.run(tool.schema.parse({ buildingId: id, reset: true, wall: 'timber' }), toolCtx() as never)) as { facadeDesign: unknown };
    expect(z.facadeDesign).toEqual({ wall: 'timber', style: 'render' });
  });
});
