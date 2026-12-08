// Arbeitsmodi Stufe 1 (Dok. 61): Standard aus der Rolle, Modus je Nutzer und Projekt, Kennwerte der Projektübersicht (Zwischenspeicher)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import Database from 'better-sqlite3';
import { ROLE_IDS, openDb } from '../src/db.js';
import { setEngineOverride } from '../src/engine.js';
import { insertEvaluation, insertProject } from '../src/lib/domain.js';
import { effectiveProjectMode, modeFromRole, userModeOf } from '../src/lib/modes.js';
import {
  cachedProjectFigures,
  pickScenario,
  rememberSuitability,
  scenarioFigures,
  summarizeBplan,
  summarizeSuitability,
  type ScenarioFigures,
} from '../src/lib/projectFigures.js';
import type { SuitabilityResponse } from '../src/lib/site/suitabilityTypes.js';

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-modes-test-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 },
    { seed: false },
  );
  app = createApp(ctx);
  // keine echte Engine: Abstandsflächen über einen Zähler-Stub
  setEngineOverride({ scenarioSetbackCheck: () => ({ violations: 2 }) });
});

afterAll(() => {
  setEngineOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let n = 0;
async function signup(extra: Record<string, unknown> = {}) {
  const email = `mode${++n}-${Date.now()}@example.com`;
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'super-secret-pass', firstName: 'Erika', lastName: 'Muster', country: 'Germany', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false, ...extra })
    .expect(200);
  const line = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email) && l.includes('confirmation'));
  spy.mockRestore();
  const code = /(\d{6})$/.exec(line ?? '')?.[1];
  const res = await request(app).patch('/api/auth/confirm-email').send({ email, code }).expect(200);
  const id = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  return { email, id, token: res.body.accessToken as string };
}

const RAW = {
  areas: { grossFloorArea: 8897.2, grossInternalArea: 7932, netInternalArea: 6641.2, footprintArea: 1482.9, parkingArea: 405, siteArea: 3565.7, openArea: 1677.8 },
  ratios: { floorAreaRatio: 2.4952, siteCoverageRatio: 0.4159, parkingPerApartment: 0.3 },
  quantities: { numberOfUnits: 90, numberOfStaircases: 6, numberOfParkingSpots: 27, numberOfBuildings: 3, unitsByType: { Studio: 15, '1-bed': 35, '2-bed': 35, '3-bed': 5, '4-bed': 0 }, averageFloors: 6 },
  statisticsZones: [{ type: 'generative-zone', area: 3565.7 }],
};
const building = { id: 'b1', type: 'building', detailing: { type: 'detailed', blocks: [{ numberOfFloors: 6, teilung: { cores: [] } }, { numberOfFloors: 4 }] } };

describe('Modus aus der Rolle', () => {
  it('ordnet die Rollen der Registrierung zu, unbekannt → Entwicklung', () => {
    expect(modeFromRole('Developer')).toBe('development');
    expect(modeFromRole('Architect')).toBe('design');
    expect(modeFromRole('Urban planner')).toBe('urban');
    expect(modeFromRole('Municipality')).toBe('urban');
    expect(modeFromRole('Student')).toBe('design');
    expect(modeFromRole('Other')).toBe('design');
    expect(modeFromRole('Stadtplanerin')).toBe('urban');
    expect(modeFromRole('Projektentwickler')).toBe('development');
    expect(modeFromRole('')).toBe('development');
    expect(modeFromRole(null)).toBe('development');
    expect(modeFromRole('Astronaut')).toBe('development');
  });

  it('gewählter Modus vor Rolle, Projektmodus vor Ersteller', () => {
    expect(userModeOf({ settings: '{"mode":"urban"}', job_title: 'Architect' })).toBe('urban');
    expect(userModeOf({ settings: '{}', job_title: 'Architect' })).toBe('design');
    expect(effectiveProjectMode('design', { settings: '{"mode":"urban"}', job_title: null })).toBe('design');
    expect(effectiveProjectMode(null, { settings: '{"mode":"urban"}', job_title: null })).toBe('urban');
    expect(effectiveProjectMode('nonsense', null)).toBe('development');
  });
});

describe('Modus je Nutzer', () => {
  it('Registrierung speichert den gewählten Modus; ohne Wahl bleibt er offen (einmalige Auswahl) mit Vorschlag aus der Rolle', async () => {
    const a = await signup({ mode: 'urban' });
    const sa = await request(app).get('/api/user/settings').set(bearer(a.token)).expect(200);
    expect(sa.body.mode).toBe('urban');

    const b = await signup();
    const sb = await request(app).get('/api/user/settings').set(bearer(b.token)).expect(200);
    expect(sb.body.mode).toBeUndefined();
    await request(app).patch('/api/user/profile').set(bearer(b.token)).send({ jobTitle: 'Architect' }).expect(200);
    const prof = await request(app).get('/api/user/profile').set(bearer(b.token)).expect(200);
    expect(prof.body.suggestedMode).toBe('design');

    const upd = await request(app).patch('/api/user/settings').set(bearer(b.token)).send({ mode: 'development' }).expect(200);
    expect(upd.body.mode).toBe('development');
    await request(app).patch('/api/user/settings').set(bearer(b.token)).send({ mode: 'everything' }).expect(400);
    await request(app).post('/api/auth/signup').send({ email: 'x-mode@example.com', password: 'super-secret-pass', firstName: 'A', lastName: 'B', country: 'DE', agreedToTermsAndPrivacyPolicy: true, addToNewsletter: false, partnerOptIn: false, mode: 'nope' }).expect(400);
  });
});

describe('Modus „Prüfung“ (Dok. 75 §4.5)', () => {
  it('Rolle: Bauaufsicht und Genehmigungsbehörde → Prüfung; „Kommune“ allgemein bleibt beim Städtebau', () => {
    expect(modeFromRole('Bauaufsicht')).toBe('review');
    expect(modeFromRole('Untere Bauaufsichtsbehörde')).toBe('review');
    expect(modeFromRole('Genehmigungsbehörde')).toBe('review');
    expect(modeFromRole('Municipality')).toBe('urban');
  });

  it('Nutzer und Projekt nehmen den Modus an', async () => {
    const u = await signup({ mode: 'review' });
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE id = ?").run(u.id);
    const created = await request(app).post('/api/project').set(bearer(u.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    expect(created.body.effectiveMode).toBe('review');
    await request(app).patch('/api/user/settings').set(bearer(u.token)).send({ mode: 'design' }).expect(200);
    await request(app).patch('/api/project').set(bearer(u.token)).send({ projectId: created.body._id, updates: { mode: 'review' } }).expect(200);
    const got = await request(app).get(`/api/project/${created.body._id}`).set(bearer(u.token)).expect(200);
    expect(got.body.mode).toBe('review');
    expect(got.body.effectiveMode).toBe('review');
  });

  it('ältere Datenbank: die Prüfregel der Spalte wird geweitet, Werte und übrige Spalten bleiben', () => {
    const file = path.join(filesDir, 'old.sqlite');
    openDb(file).close();
    // Zustand vor dem Modus „Prüfung“ nachstellen: Spalte mit der engen Regel
    const raw = new Database(file);
    raw.exec("ALTER TABLE projects DROP COLUMN mode; ALTER TABLE projects ADD COLUMN mode TEXT CHECK (mode IS NULL OR mode IN ('development','design','urban'))");
    const cols = (raw.prepare("SELECT name FROM pragma_table_info('projects')").all() as { name: string }[]).map((c) => c.name).filter((c) => c !== 'mode');
    const src = ctx.db.prepare(`SELECT ${cols.join(', ')} FROM projects LIMIT 1`).get() as Record<string, unknown>;
    raw.pragma('foreign_keys = OFF');
    raw.prepare(`INSERT INTO projects (${cols.join(', ')}, mode) VALUES (${cols.map((c) => `@${c}`).join(', ')}, 'urban')`).run(src);
    expect(() => raw.prepare("UPDATE projects SET mode = 'review'").run()).toThrow(/CHECK/);
    raw.close();

    const db = openDb(file);
    const row = db.prepare('SELECT id, name, mode FROM projects').get() as { id: string; name: string; mode: string };
    expect(row).toEqual({ id: src.id, name: src.name, mode: 'urban' });
    db.prepare("UPDATE projects SET mode = 'review'").run();
    expect(() => db.prepare("UPDATE projects SET mode = 'nope'").run()).toThrow(/CHECK/);
    db.close();
    // zweiter Start: nichts mehr zu tun
    const again = openDb(file);
    expect((again.prepare('SELECT mode FROM projects').get() as { mode: string }).mode).toBe('review');
    again.close();
  });

  it('Kurzform des Steckbriefs: maßgebliches Baugebiet und Ersuchen; in der Projektliste', async () => {
    expect(summarizeBplan(null)).toBeNull();
    expect(summarizeBplan({ zones: [], files: [] })).toBeNull();
    const zone = { id: 'z1', name: 'WA 1', origin: 'manual' as const, confirmed: true, grz: 0.4, gfz: 1.2, storeys: 3, note: 'intern' };
    expect(summarizeBplan({ planName: 'Nr. 3038', zones: [zone, { ...zone, id: 'z2', name: 'WA 2' }], activeZoneId: 'z2', files: [], consent: { requestedAt: '2026-11-02', participationDays: 14, conditions: 'x' } })).toEqual({
      planName: 'Nr. 3038',
      zone: { name: 'WA 2', confirmed: true, grz: 0.4, gfz: 1.2, storeys: 3 },
      requestedAt: '2026-11-02',
      participationDays: 14,
    });
    // ein einziges Baugebiet gilt auch ohne Auswahl
    expect(summarizeBplan({ zones: [zone], files: [] })?.zone?.name).toBe('WA 1');

    const u = await signup({ mode: 'review' });
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE id = ?").run(u.id);
    const created = await request(app).post('/api/project').set(bearer(u.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    await request(app).put(`/api/bplan/${created.body._id}`).set(bearer(u.token)).send({ planName: 'Nr. 3038', zones: [zone], activeZoneId: 'z1', files: [], consent: { requestedAt: '2026-11-02' } }).expect(200);
    const list = await request(app).get('/api/project').set(bearer(u.token)).expect(200);
    const mine = (list.body as { _id: string; figures: { bplan: unknown } }[]).find((p) => p._id === created.body._id)!;
    expect(mine.figures.bplan).toEqual({ planName: 'Nr. 3038', zone: { name: 'WA 1', confirmed: true, grz: 0.4, gfz: 1.2, storeys: 3 }, requestedAt: '2026-11-02' });
  });
});

describe('Modus je Projekt', () => {
  it('neues Projekt erbt den Modus des Erstellers, Umschalten am Projekt mit Schreibrecht, null folgt wieder dem Ersteller', async () => {
    const owner = await signup({ mode: 'design' });
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE id = ?").run(owner.id);
    const created = await request(app).post('/api/project').set(bearer(owner.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    const projectId = created.body._id as string;
    expect(created.body.mode).toBeNull();
    expect(created.body.effectiveMode).toBe('design');

    // Nutzer wechselt seinen Modus: Projekte ohne eigenen Modus folgen
    await request(app).patch('/api/user/settings').set(bearer(owner.token)).send({ mode: 'urban' }).expect(200);
    let got = await request(app).get(`/api/project/${projectId}`).set(bearer(owner.token)).expect(200);
    expect(got.body.effectiveMode).toBe('urban');

    const before = got.body.updatedAt;
    const [updated] = (await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { mode: 'development' } }).expect(200)).body;
    expect(updated.mode).toBe('development');
    // nur der Modus: „zuletzt geändert“ bleibt
    expect(updated.updatedAt).toBe(before);
    expect(updated.effectiveMode).toBe('development');

    // Mitglieder sehen den Projektmodus; Betrachter dürfen ihn nicht ändern, Mitwirkende schon (wie andere Projekteinstellungen)
    const viewer = await signup({ mode: 'urban' });
    const contrib = await signup({ mode: 'urban' });
    const now = new Date().toISOString();
    ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, viewer.id, ROLE_IDS.VIEWER, now);
    ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, contrib.id, ROLE_IDS.CONTRIBUTOR, now);
    got = await request(app).get(`/api/project/${projectId}`).set(bearer(viewer.token)).expect(200);
    expect(got.body.effectiveMode).toBe('development');
    await request(app).patch('/api/project').set(bearer(viewer.token)).send({ projectId, updates: { mode: 'urban' } }).expect(403);
    const outsider = await signup();
    // Außenstehende: Projekt nicht sichtbar
    await request(app).patch('/api/project').set(bearer(outsider.token)).send({ projectId, updates: { mode: 'urban' } }).expect(404);
    await request(app).patch('/api/project').set(bearer(contrib.token)).send({ projectId, updates: { mode: null } }).expect(200);
    got = await request(app).get(`/api/project/${projectId}`).set(bearer(owner.token)).expect(200);
    expect(got.body.mode).toBeNull();
    expect(got.body.effectiveMode).toBe('urban');
    await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { mode: 'bogus' } }).expect(400);
  });
});

describe('Kennwerte der Projektübersicht', () => {
  it('rechnet Flächen, Dichte, Mix und Grundriss-Stand aus der gespeicherten Statistik', () => {
    const f = scenarioFigures({ id: 'e', name: 'V', updated_at: '2026-11-20T00:00:00Z', statistics: '[]', statistics_raw: JSON.stringify(RAW), plotra_objects: JSON.stringify([building]) }, { setbackViolations: 1, editedBlocks: 2 });
    expect(f.gfa).toBeCloseTo(8897.2, 1);
    expect(f.nia).toBeCloseTo(6641.2, 1);
    expect(f.units).toBe(90);
    expect(f.unitsByType).toEqual({ Studio: 15, '1-bed': 35, '2-bed': 35, '3-bed': 5 });
    expect(f.far).toBeCloseTo(2.495, 3);
    expect(f.scr).toBeCloseTo(0.416, 3);
    expect(f.parkingPerUnit).toBeCloseTo(0.3, 3);
    expect(f.siteArea).toBeCloseTo(3565.7, 1);
    expect(f.unitsPerHa).toBeCloseTo(90 / 0.35657, 0);
    // 15·1,3 + 35·1,7 + 35·2,4 + 5·3,1 = 178,5
    expect(f.residentsEst).toBe(179);
    expect(f.setbackViolations).toBe(1);
    expect(f.floorplans).toEqual({ floors: 6, totalFloors: 10, editedBlocks: 2 });
  });

  it('ältere Varianten ohne Objektform: Listenform und Zonenfläche aus den statisticsZones', () => {
    const list = [
      { name: 'GFA', value: 1000 },
      { name: 'NIA', value: 800 },
      { name: 'NUMBER_OF_APTS', value: 10 },
      { name: 'FOOTPRINT_AREA', value: 250 },
      { name: 'GROUND_PARKING_SPOTS', value: 5 },
    ];
    const f = scenarioFigures({ id: 'e', name: 'V', updated_at: 'x', statistics: JSON.stringify(list), statistics_raw: null, plotra_objects: '[]' });
    expect(f.gfa).toBe(1000);
    expect(f.units).toBe(10);
    expect(f.parkingPerUnit).toBe(0.5);
    expect(f.siteArea).toBeNull();
    expect(f.far).toBeNull();
    const g = scenarioFigures({ id: 'e', name: 'V', updated_at: 'x', statistics: '[]', statistics_raw: JSON.stringify({ areas: { grossFloorArea: 1000, footprintArea: 200 }, quantities: { numberOfUnits: 0 }, statisticsZones: [{ type: 'generative-zone', area: 2000 }] }), plotra_objects: '[]' });
    expect(g.siteArea).toBe(2000);
    expect(g.far).toBe(0.5);
    expect(g.scr).toBe(0.1);
    expect(g.parkingPerUnit).toBeNull();
  });

  it('wählt Favorit, sonst zuletzt geändert mit Bebauung, sonst zuletzt geändert', () => {
    const s = (id: string, updatedAt: string, hasMassing: boolean) => ({ id, updatedAt, hasMassing }) as ScenarioFigures;
    const list = [s('a', '2026-01-01', true), s('b', '2026-03-01', false), s('c', '2026-02-01', true)];
    expect(pickScenario(list, 'a')).toMatchObject({ pick: 'favourite', scenario: { id: 'a' } });
    expect(pickScenario(list, null)).toMatchObject({ pick: 'latest-massing', scenario: { id: 'c' } });
    expect(pickScenario([s('b', '2026-03-01', false)], 'gone')).toMatchObject({ pick: 'latest', scenario: { id: 'b' } });
    expect(pickScenario([], null)).toEqual({ scenario: null, pick: null });
  });

  it('Zwischenspeicher: rechnet nur bei geändertem Stand neu (Variante gespeichert, Standortanalyse)', async () => {
    const u = await signup({ mode: 'design' });
    const p = insertProject(ctx, { creatorId: u.id, contextBounds: [13.73, 51.06, 13.74, 51.07], contextStatus: 'READY' });
    const ev = insertEvaluation(ctx, { projectId: p.id, creatorId: u.id, name: 'Scenario 1', plotraObjects: [building], referencePoint: [13.735, 51.065], config: {}, statisticsRaw: RAW });
    const check = vi.fn(() => ({ violations: 3 }));
    const first = await cachedProjectFigures(ctx, p.id, check);
    expect(first.scenarios[0]!.setbackViolations).toBe(3);
    expect(check).toHaveBeenCalledTimes(1);
    await cachedProjectFigures(ctx, p.id, check);
    expect(check).toHaveBeenCalledTimes(1);

    // Variante gespeichert → neuer Stand
    ctx.db.prepare("UPDATE evaluations SET statistics_raw = ?, updated_at = '2099-01-01T00:00:00.000Z' WHERE id = ?").run(JSON.stringify({ ...RAW, quantities: { ...RAW.quantities, numberOfUnits: 12 } }), ev.id);
    const second = await cachedProjectFigures(ctx, p.id, check);
    expect(check).toHaveBeenCalledTimes(2);
    expect(second.scenarios[0]!.units).toBe(12);

    // Bodenrichtwert aus der Standortanalyse
    ctx.db.prepare('INSERT INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, 1, ?, ?, ?)').run(p.id, '[0,0]', JSON.stringify({ landValues: { current: { value: 150, year: 2026 }, series: [] } }), new Date().toISOString());
    const third = await cachedProjectFigures(ctx, p.id, check);
    expect(third.landValue).toEqual({ value: 150, year: 2026 });
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('Projektliste liefert Kennwerte der gewählten Variante samt Eignung (Kurzform nach der Berechnung)', async () => {
    const u = await signup({ mode: 'development' });
    const p = insertProject(ctx, { creatorId: u.id, contextBounds: [13.73, 51.06, 13.74, 51.07], contextStatus: 'READY' });
    const ev = insertEvaluation(ctx, { projectId: p.id, creatorId: u.id, name: 'Scenario 1', plotraObjects: [building], referencePoint: [13.735, 51.065], config: {}, statisticsRaw: RAW });
    const body = {
      status: 'ready',
      revision: 1,
      profile: 'family',
      profiles: {
        family: {
          id: 'family',
          score: null,
          dataBasis: 0.8,
          customWeights: false,
          blocks: [{ reason: 'exclusion', criterion: 'flood' }, { reason: 'checklist', item: 'contamination' }],
          subAreas: [
            { id: 'location', criteria: [{ id: 'transit_frequency', value: 24 }, { id: 'green_share', value: 0.31 }] },
            { id: 'environment', criteria: [{ id: 'noise_lden', value: 67 }] },
          ],
        },
      },
      inputs: { siteMap: 'ready', environment: 'ready', analysis: 'ready' },
      checklist: [{ id: 'soil', status: 'open' }, { id: 'groundwater', status: 'problem' }, { id: 'power', status: 'checked' }],
      report: false,
      computedAt: '2026-11-20T10:00:00Z',
    } as unknown as SuitabilityResponse;
    const sum = summarizeSuitability(body)!;
    expect(sum).toMatchObject({ profile: 'family', score: null, blocks: { exclusion: 1, checklist: 1, missing: 0, provisional: 0 }, openChecks: 1, problemChecks: 1, transitPerHour: 24, noiseLden: 67, greenShare: 0.31 });
    rememberSuitability(ctx, p.id, ev.id, body);

    const list = await request(app).get('/api/project').set(bearer(u.token)).expect(200);
    const row = list.body.find((x: { _id: string }) => x._id === p.id);
    expect(row.effectiveMode).toBe('development');
    expect(row.figures.scenario).toMatchObject({ id: ev.id, units: 90, setbackViolations: 2 });
    expect(row.figures.pick).toBe('latest-massing');
    expect(row.figures.scenarioCount).toBe(1);
    expect(row.figures.suitability).toMatchObject({ profile: 'family', score: null, transitPerHour: 24 });

    // Suitability-Route hält die Kurzform selbst fest (hier ohne Grundstück: keine Profile → nichts geschrieben, kein Fehler)
    await request(app).get(`/api/suitability/${p.id}`).set(bearer(u.token)).expect(200);
    // fremde Projekte erscheinen nicht
    const other = await signup();
    const otherList = await request(app).get('/api/project').set(bearer(other.token)).expect(200);
    expect(otherList.body.some((x: { _id: string }) => x._id === p.id)).toBe(false);
  });
});

describe('Projekt umbenennen', () => {
  it('Name speichern mit leerer Stadt und leerem Stadtteil (Dialog schickt beide Felder mit); leerer Name bleibt verboten', async () => {
    const owner = await signup();
    const created = await request(app).post('/api/project').set(bearer(owner.token)).send({ createProject: { contextBounds: [13.73, 51.06, 13.74, 51.07] } }).expect(200);
    const projectId = created.body._id as string;
    const [a] = (await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { name: ' Hafenkante ', city: '', district: '', description: '' } }).expect(200)).body;
    expect(a.name).toBe('Hafenkante');
    // nur der Name (Projektübersicht)
    const [b] = (await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { name: 'Hafenkante 2' } }).expect(200)).body;
    expect(b.name).toBe('Hafenkante 2');
    // Stadt setzen und wieder leeren
    const [c] = (await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { city: 'Dresden' } }).expect(200)).body;
    expect(c.city).toBe('Dresden');
    const [d] = (await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { city: '' } }).expect(200)).body;
    expect(d.city ?? '').toBe('');
    expect(d.name).toBe('Hafenkante 2');
    await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { name: '  ' } }).expect(400);
    await request(app).patch('/api/project').set(bearer(owner.token)).send({ projectId, updates: { city: 'a<b' } }).expect(400);
  });
});
