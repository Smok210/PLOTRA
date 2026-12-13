/**
 * Lernen aus Korrekturen (Dok. 52 §3, L-a/L-b) Ende zu Ende: mehrere Büros speichern Bearbeitungen (Bad über wall.move
 * vergrößert) → Signale im Protokoll → Präferenzen je Büro und global (Schwelle, stilles Nachjustieren, Admin-Meldung und Mail) →
 * POST /compute/floor-plans trägt die Präferenz in die Generator-Eingabe (anderer Cache-Schlüssel) → der echte Generator plant an
 * einem kleinen Block größere Bäder. Dazu Opt-out, Admin-Routen und Rücknahme.
 *
 * Ausgangsfassung: echte Grundrissvariante (apps/web/…/__fixtures__/planModel-zeile-neustadt.json); Wand w28 trennt BAD (links, r1)
 * und WOHNEN (rechts, r4) in Wohnung 1. Negativer Versatz längs der linken Normalen a→b verschiebt die Wand ins Wohnen: Bad größer.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { ROLE_IDS } from '../src/db.js';
import { hashPassword } from '../src/lib/auth.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { objectId } from '../src/lib/ids.js';
import { aggregate, compareGate, recoverLearningGates, rollbackPreferences, deriveSignals, effectiveLearned, forgetFeedback, latestVersion, normalizeCompany, officeOf, runLearning, scheduleLearning, splitShares } from '../src/lib/learning.js';
import type { Mailer } from '../src/lib/mail.js';
import type { PlanOp } from '../src/lib/planEdits.js';
import { recordAgreement } from '../src/routes/auth.js';
import { setFloorplanEnvironmentOverride } from '../src/routes/floorplans.js';
import { replayPlanEdit, type FpVariant } from '@plotra/planedit';

const PASSWORD = 'demo-password-123';
const ADMIN = 'admin@plotra.test';
const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = JSON.parse(fs.readFileSync(path.resolve(here, '../../web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json'), 'utf8')) as Record<string, unknown>;
const GROW_BATH: PlanOp[] = [{ op: 'wall.move', id: 'w28', delta: -0.5 }];

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
const mails: { to: string; subject: string; text: string }[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- dist des Generators ohne Typen
let real: any;

interface TestUser { id: string; email: string; h: Record<string, string>; projects: { projectId: string; scenarioId: string }[] }

async function addUser(email: string, company: string | null, learning?: 'on' | 'office' | 'off'): Promise<TestUser> {
  const id = objectId();
  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, email_confirmed, company, settings, plan_type, credits_license, created_at, updated_at)
       VALUES (?, ?, ?, 'T', 'Est', 1, ?, ?, 'STUDIO', 100, ?, ?)`,
    )
    .run(id, email, hashPassword(PASSWORD), company ? JSON.stringify({ name: company }) : null, JSON.stringify(learning ? { learning } : {}), now, now);
  recordAgreement(ctx, id);
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { id, email, h: { Authorization: `Bearer ${res.body.accessToken as string}` }, projects: [] };
}

function addProject(u: TestUser): { projectId: string; scenarioId: string } {
  const projectId = objectId();
  const scenarioId = objectId();
  const now = new Date().toISOString();
  ctx.db
    .prepare(`INSERT INTO projects (id, name, context_bounds, context_status, creator_id, created_at, updated_at) VALUES (?, ?, '[13.7,51.0,13.8,51.1]', 'READY', ?, ?, ?)`)
    .run(projectId, `Projekt ${u.email}`, u.id, now, now);
  ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, u.id, ROLE_IDS.OWNER, now);
  ctx.db
    .prepare(`INSERT INTO evaluations (id, project_id, name, creator_id, reference_point, config, checksum, created_at, updated_at) VALUES (?, ?, 'Variante 1', ?, '[13.75,51.05]', '{}', 'x', ?, ?)`)
    .run(scenarioId, projectId, u.id, now, now);
  const p = { projectId, scenarioId };
  u.projects.push(p);
  return p;
}

const editUrl = (p: { projectId: string; scenarioId: string }) => `/api/projects/${p.projectId}/plan-edits/${p.scenarioId}/b1/0`;
const feedbackCount = (where = '1 = 1', ...args: unknown[]) => (ctx.db.prepare(`SELECT COUNT(*) AS n FROM plan_feedback WHERE ${where}`).get(...args) as { n: number }).n;

/** neue Bearbeitung (erste Fassung) mit Bad-Vergrößerung speichern */
async function growBath(u: TestUser, p = addProject(u), ops: PlanOp[] = GROW_BATH) {
  await request(app).put(editUrl(p)).set(u.h).send({ variantKey: String(BASE.key), generatorVersion: 'test', base: BASE, ops }).expect(200);
  return p;
}

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-learning-test-'));
  const mailer: Mailer = { send: async (m) => void mails.push({ to: m.to, subject: m.subject, text: m.text }) };
  ctx = createContext(
    { dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [ADMIN], learningDebounceMs: 3_600_000, learningGate: false },
    { seed: true },
  );
  ctx.mailer = mailer;
  app = createApp(ctx);
  real = await import('@plotra/floorplan');
});

afterAll(() => {
  setFloorplanOverride(undefined);
  setFloorplanEnvironmentOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Signale aus der Ausgangsfassung (L-a, rein)', () => {
  it('Wand zwischen BAD und WOHNEN: Bad größer als gerichtetes Signal, Wohnen nur Protokoll; Kontext ohne Ortsbezug', () => {
    const s = deriveSignals(BASE, [], GROW_BATH);
    expect(s.map((x) => [x.signal, x.roomType, x.dir])).toEqual([['room.area', 'BAD', 1], ['room.area', 'WOHNEN', 0]]);
    const bad = s[0]!;
    // 0,5 m × 2,025 m Wandlänge = 1,01 m² auf 4,49 m² Bad
    expect(bad.value).toBeCloseTo(1.0125 / 4.493, 3);
    expect(bad.valueM).toBe(0.5);
    expect(bad.label_de).toBe('Wand zwischen BAD und WOHNEN: BAD +0,50 m tiefer (+1,01 m², +23 %)');
    expect(bad.context).toMatchObject({ unitType: '1Zi', persons: 1, access: 'laubengang', units: 6 });
    // keine Koordinaten, Adressen oder Polygone im Kontext
    const json = JSON.stringify(s.map((x) => x.context));
    expect(json).not.toMatch(/"x"|"y"|polygon|outline|address|lat|lon/i);
  });

  it('Glied einer Gruppe einzeln verschoben (E0): Signal nennt das Hauptmöbel', () => {
    const s = deriveSignals(BASE, [], [{ op: 'furniture.move', id: 'm6', t: 5, offset: 1.5, rotation: 270, refWallId: 'w12' }]);
    expect(s).toHaveLength(1);
    expect(s[0]!.detail).toMatchObject({ furniture: 'couchtisch', memberOf: 'sofa' });
    expect(deriveSignals(BASE, [], [{ op: 'furniture.move', id: 'm5', t: 5, offset: 0.1, rotation: 270 }])[0]!.detail).not.toHaveProperty('memberOf');
  });

  it('Möbel, Türen, Raumtyp; nur neue bzw. geänderte Operationen gegenüber der vorigen Fassung', () => {
    const prev: PlanOp[] = [...GROW_BATH];
    const next: PlanOp[] = [
      ...GROW_BATH,
      { op: 'furniture.remove', id: 'm5' },
      { op: 'door.flip', id: 'd2', hinge: 'b' },
      { op: 'room.rename', id: 'r3', type: 'ZIMMER' },
    ];
    const s = deriveSignals(BASE, prev, next);
    expect(s.map((x) => x.label_de)).toEqual(['Tür Anschlag gewechselt (DIELE/BAD)', 'Möbel sofa entfernt in WOHNEN', 'Raumtyp ABSTELL → ZIMMER']);
    // weitere Verschiebung derselben Wand: nur der Zuwachs zählt (relativ zur schon vergrößerten Fläche)
    const more = deriveSignals(BASE, prev, [{ op: 'wall.move', id: 'w28', delta: -0.75 }]);
    expect(more[0]!.valueM).toBe(0.25);
    expect(more[0]!.value).toBeCloseTo((0.25 * 2.025) / (4.493 + 1.0125), 3);
    // Rücknahme hebt auf: Gegensignal
    expect(deriveSignals(BASE, prev, [])[0]!.dir).toBe(-1);
  });

  it('Editor E2b/E2c und Katalog: Wand löschen/einfügen, Tür setzen/entfernen, Möbel hinzufügen/tauschen werden protokolliert', () => {
    const s = deriveSignals(BASE, [], [
      { op: 'wall.remove', id: 'w28' },
      { op: 'wall.add', id: 'nw1', roomId: 'r4', p: [3, 3], angle: 90, door: true },
      { op: 'door.add', id: 'nd1', wallId: 'w30', t: 1 },
      { op: 'door.remove', id: 'd2' },
      { op: 'furniture.add', id: 'nf1', type: 'sessel', w: 0.8, d: 0.85, t: 1, offset: 0.05, rotation: 0, refWallId: 'w1' },
      { op: 'furniture.swap', id: 'm5', type: 'sofa', w: 2.4, d: 0.9, t: 1, offset: 0.05, rotation: 0 },
    ] as PlanOp[]);
    const by = Object.fromEntries(s.map((x) => [x.signal, x]));
    expect(Object.keys(by).sort()).toEqual(['door.add', 'door.remove', 'furniture.add', 'furniture.swap', 'room.merge', 'room.split']);
    // Bad (4,5 m²) geht im Wohnraum auf: gerichtetes Signal „Bad kleiner“
    expect(by['room.merge']).toMatchObject({ roomType: 'BAD', otherType: 'WOHNEN', dir: -1 });
    expect(by['room.split']).toMatchObject({ roomType: 'WOHNEN' });
    expect(by['furniture.swap']!.label_de).toBe('Möbel sofa getauscht gegen sofa (240 cm)');
    const json = JSON.stringify(s.map((x) => x.context));
    expect(json).not.toMatch(/"x"|"y"|polygon|outline|address|lat|lon/i);
  });

  it('Wandgraph (Dok. 57 E2): gezeichnete Wand teilt den Raum an ihrer Mitte (room.split), Wandende/Teilung nur Protokoll; room.set wie Umbenennen', () => {
    const r4 = ((BASE.model as { rooms: { id: string; at: [number, number] }[] }[])[0]!.rooms).find((r) => r.id === 'r4')!;
    const ops = [
      { op: 'wall.draw', id: 'nw1', a: [r4.at[0], 0.4], b: [r4.at[0] + 0.2, 6], door: true },
      { op: 'node.move', id: 'w28', p: [2.375, 6.15], to: [2.375, 5.9] },
      { op: 'wall.split', id: 'w30', t: 1.8 },
      { op: 'room.set', id: 'r1', type: 'WC' },
    ] as PlanOp[];
    const s = deriveSignals(BASE, [], ops);
    const by = Object.fromEntries(s.map((x) => [x.signal, x]));
    expect(Object.keys(by).sort()).toEqual(['node.move', 'room.retype', 'room.split', 'wall.split']);
    expect(by['room.split']).toMatchObject({ op: 'wall.draw', roomType: 'WOHNEN', dir: 0 });
    // Raumvergleich (E4-Vorstufe): die Wand läuft von Wand zu Wand durch den Wohnraum – geteilt, mit Flächenanteilen beiderseits
    const sh = by['room.split']!.detail.shares as [number, number];
    expect(sh[0]).toBeGreaterThan(0.2);
    expect(sh[0] + sh[1]).toBeCloseTo(1, 3);
    expect(by['room.split']!.value).toBe(sh[0]);
    expect(by['node.move']!.valueM).toBe(0.25);
    expect(by['room.retype']).toMatchObject({ roomType: 'BAD', otherType: 'WC' });
    // zurückgenommen: keine Wand-Signale (die Raumart meldet sich wie bei room.rename zurück)
    expect(deriveSignals(BASE, ops, []).every((x) => x.signal.startsWith('room.re'))).toBe(true);
    expect(JSON.stringify(s.map((x) => x.context))).not.toMatch(/"x"|"y"|polygon|outline|address|lat|lon/i);
  });

  it('gezeichnete Wand: frei endend nur am Raum der Mitte, quer durch zwei Räume je ein room.split mit Anteilen', () => {
    const r4 = ((BASE.model as { rooms: { id: string; at: [number, number] }[] }[])[0]!.rooms).find((r) => r.id === 'r4')!;
    const free = deriveSignals(BASE, [], [{ op: 'wall.draw', id: 'nw1', a: [r4.at[0], 0.4], b: [r4.at[0], 2.5] }] as PlanOp[]);
    expect(free).toHaveLength(1);
    expect(free[0]).toMatchObject({ signal: 'room.split', roomType: 'WOHNEN', value: null });
    expect(free[0]!.detail.freeEnd).toBe(true);
    // Hilfsfunktion: Quadrat 4 × 4, Wand bei x = 1 von Rand zu Rand → 25 % / 75 %
    const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
    const inside = (q: { x: number; y: number }, r: { x: number; y: number }[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, b = r[j]!; if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
    expect(splitShares(sq, { x: 1, y: -0.1 }, { x: 1, y: 4.1 }, inside)).toEqual([0.25, 0.75]);
    expect(splitShares(sq, { x: 1, y: 0.1 }, { x: 1, y: 2 }, inside)).toBeNull();
  });

  it('Fenster und Türen werden nur protokolliert (kein Beitrag zu Präferenzen)', () => {
    const ops = [
      { op: 'window.move', id: 'f3', t: 5.2 },
      { op: 'window.resize', id: 'f3', width: 1.5 },
      { op: 'window.add', id: 'nf1', wallId: 'w12', t: 2, width: 0.75 },
      { op: 'window.remove', id: 'f6' },
      { op: 'window.set', id: 'f4', frenchDoor: true },
      { op: 'door.set', id: 'd2', width: 1.01 },
      { op: 'door.set', id: 'd2', swing: 'sliding' },
      { op: 'door.rehost', id: 'd3', wallId: 'w28', t: 1 },
    ] as PlanOp[];
    const s = deriveSignals(BASE, [], ops);
    expect(s.map((x) => x.signal).sort()).toEqual(['door.rehost', 'door.set', 'window.add', 'window.move', 'window.remove', 'window.resize', 'window.set']);
    expect(s.every((x) => x.dir === 0 && x.value === null)).toBe(true);
    expect(s.find((x) => x.signal === 'door.set')!.label_de).toMatch(/^Tür 101 cm, Schiebetür/);
    expect(s.find((x) => x.signal === 'window.resize')!.label_de).toMatch(/^Fenster auf 150 cm geändert/);
    // zurückgenommen: kein Signal
    expect(deriveSignals(BASE, ops, [])).toEqual([]);
    expect(JSON.stringify(s.map((x) => x.context))).not.toMatch(/"x"|"y"|polygon|outline|address|lat|lon/i);
  });

  describe('Raumvergleich der Server-Ergebnisse (Dok. 57 E4)', () => {
    const plans = (prevOps: PlanOp[], nextOps: PlanOp[]) => ({ prev: replayPlanEdit(BASE as unknown as FpVariant, prevOps as never), next: replayPlanEdit(BASE as unknown as FpVariant, nextOps as never) });
    const cmp = (prevOps: PlanOp[], nextOps: PlanOp[]) => deriveSignals(BASE, prevOps, nextOps, {}, plans(prevOps, nextOps));

    it('Wand verschoben: Fläche aus dem Ergebnis, Format wie bisher (op, Typen, Richtung, Tiefe)', () => {
      const s = cmp([], GROW_BATH);
      expect(s.map((x) => [x.op, x.signal, x.roomType, x.otherType, x.dir])).toEqual([['wall.move', 'room.area', 'BAD', 'WOHNEN', 1], ['wall.move', 'room.area', 'WOHNEN', 'BAD', 0]]);
      const bad = s[0]!;
      // tatsächliche Flächen statt Versatz × Wandlänge: ≈ +1 m² auf 4,49 m²
      expect(bad.value).toBeGreaterThan(0.2);
      expect(bad.value).toBeLessThan(0.24);
      expect(bad.valueM).toBeCloseTo(0.5, 1);
      expect(bad.detail).toMatchObject({ compared: true, roomId: 'r1', wallKind: 'innen' });
      expect(bad.label_de).toMatch(/^Wand zwischen BAD und WOHNEN: BAD \+0,\d\d m tiefer/);
      expect(bad.context).toMatchObject({ unitType: '1Zi', persons: 1, access: 'laubengang', units: 6 });
      // zurückgenommen: Gegensignal
      expect(cmp(GROW_BATH, []).find((x) => x.roomType === 'BAD')!.dir).toBe(-1);
      // unverändert: nichts
      expect(cmp(GROW_BATH, GROW_BATH)).toEqual([]);
    });

    it('Wandende verschoben: jeder Raum mit seiner tatsächlichen Flächenänderung (bisher nur Protokoll)', () => {
      const s = cmp([], [{ op: 'node.move', id: 'w28', p: [2.375, 6.15], to: [2.375, 5.9] }] as PlanOp[]);
      const area = s.filter((x) => x.signal === 'room.area');
      expect(area.map((x) => x.roomType).sort()).toEqual(['BAD', 'DIELE', 'WOHNEN']);
      expect(area.every((x) => x.op === 'node.move' && x.detail.compared === true)).toBe(true);
      // die Diele liegt nicht an w28: ohne Nachbarn
      expect(area.find((x) => x.roomType === 'DIELE')!.otherType).toBeNull();
      expect(s.find((x) => x.signal === 'node.move')).toBeDefined();
    });

    it('gezeichnete Wand teilt den Wohnraum: Anteile aus den Ergebnisflächen, neuer Wohnungstyp', () => {
      const ops = [{ op: 'wall.draw', id: 'nw1', a: [4.5, 0.175], b: [4.5, 6.15], door: true, type: 'SCHLAFEN' }] as PlanOp[];
      const s = cmp([], ops);
      const sp = s.find((x) => x.signal === 'room.split')!;
      expect(sp).toMatchObject({ op: 'wall.draw', elementId: 'nw1', roomType: 'WOHNEN', otherType: 'SCHLAFEN', dir: 0 });
      const sh = sp.detail.shares as number[];
      expect(sh[0]! + sh[1]!).toBeCloseTo(1, 2);
      expect(sp.value).toBe(sh[0]);
      expect(s.find((x) => x.signal === 'unit.retype')).toMatchObject({ roomType: '1Zi', otherType: '2Zi', dir: 0 });
      // keine Flächensignale für den geteilten Raum (das ist eine Teilung, keine Verkleinerung)
      expect(s.filter((x) => x.signal === 'room.area')).toEqual([]);
    });

    it('Wand gelöscht: zusammengelegt (kleinerer Raum, gerichtet); Raumart; Möbel nur mit Wirkung, Raum aus dem Ergebnis', () => {
      const merged = cmp([], [{ op: 'wall.remove', id: 'w28' }] as PlanOp[]);
      expect(merged.map((x) => [x.signal, x.roomType, x.otherType, x.dir])).toEqual([['room.merge', 'BAD', 'WOHNEN', -1]]);
      const s = cmp([], [{ op: 'room.set', id: 'r3', type: 'ZIMMER' }, { op: 'furniture.remove', id: 'm5' }] as PlanOp[]);
      expect(s.find((x) => x.signal === 'room.retype')).toMatchObject({ roomType: 'ABSTELL', otherType: 'ZIMMER' });
      expect(s.find((x) => x.signal === 'furniture.remove')).toMatchObject({ roomType: 'WOHNEN' });
      const moved = cmp([], [{ op: 'furniture.move', id: 'm6', t: 5, offset: 1.5, rotation: 270, refWallId: 'w12' }] as PlanOp[]);
      expect(moved.find((x) => x.signal === 'furniture.move')!.detail).toMatchObject({ furniture: 'couchtisch', memberOf: 'sofa' });
      // Couchtisch mit dem Sofa entfernt: die Verschiebung hat keine Wirkung mehr – kein Signal
      const gone = cmp([], [{ op: 'furniture.remove', id: 'm5' }, { op: 'furniture.move', id: 'm6', t: 5, offset: 1.5, rotation: 270, refWallId: 'w12' }] as PlanOp[]);
      expect(gone.map((x) => x.signal)).toEqual(['furniture.remove']);
      // Kontext ohne Ortsbezug
      expect(JSON.stringify([...merged, ...s].map((x) => x.context))).not.toMatch(/"x"|"y"|polygon|outline|address|lat|lon/i);
    });
  });

  it('Verdichtung: Gewichte aus eindeutigen Korrekturen, Einigkeit und Stufen begrenzt', () => {
    let id = 0;
    const row = (office: string, project: string, signal: string, roomType: string, otherType: string | null, value: number | null, dir: number) => ({
      id: ++id, office_key: office, project_id: project, office_hash: office, project_hash: project, signal, room_type: roomType, other_type: otherType, value, dir,
    });
    const offices = ['A', 'A', 'B', 'B', 'C'];
    // Abstellraum fünfmal zum Zimmer umgewidmet, Diele fünfmal um 20 % verkleinert
    const rows = offices.flatMap((o, i) => [row(o, `p${i}`, 'room.retype', 'ABSTELL', 'ZIMMER', null, 0), row(o, `p${i}`, 'room.area', 'DIELE', 'WOHNEN', -0.2, -1)]);
    const ev = aggregate(rows, 'global');
    expect(ev.get('weight:s_storage')).toMatchObject({ dir: -1, offices: 3, projects: 5, target: 0.9 });
    expect(ev.get('weight:s_circ')).toMatchObject({ dir: 1, target: 1.1 });
    expect(ev.get('room:DIELE')).toMatchObject({ dir: -1, target: 0.9 });
    // uneinig (3 : 2) → Standard
    const mixed = offices.map((o, i) => row(o, `q${i}`, 'room.area', 'BAD', 'WOHNEN', i < 3 ? 0.2 : -0.2, i < 3 ? 1 : -1));
    expect(aggregate(mixed, 'global').get('room:BAD')!.target).toBe(1);
    // 15 Projekte aus 5 Büros, Bad im Mittel +8 %: drei Stufen erlaubt, aber nie mehr als die beobachtete Änderung
    const many = Array.from({ length: 15 }, (_, i) => row(`O${i % 5}`, `r${i}`, 'room.area', 'BAD', 'WOHNEN', 0.08, 1));
    expect(aggregate(many, 'global').get('room:BAD')!.target).toBe(1.08);
    // Büro: ein Projekt reicht nie
    expect(aggregate([row('A', 'p1', 'room.area', 'BAD', null, 0.2, 1), row('A', 'p1', 'room.area', 'BAD', null, 0.2, 1), row('A', 'p1', 'room.area', 'BAD', null, 0.2, 1)], 'office').get('room:BAD')!.target).toBe(1);
  });

  it('Büro-Schlüssel: normalisierter Firmenname, sonst Nutzer', () => {
    expect(normalizeCompany('Müller Architekten GmbH')).toBe('muller');
    expect(normalizeCompany('  MÜLLER architekten ')).toBe('muller');
    expect(officeOf({ id: 'u1', email: 'x@mueller-arch.de', company: JSON.stringify({ name: 'Müller Architekten GmbH' }) }).key).toBe('office:muller@mueller-arch.de');
    // nur der Firmenname verbindet nicht: andere Domain bzw. Freemail → eigenes Büro (kein Zugriff auf fremde Büro-Präferenzen)
    expect(officeOf({ id: 'u2', email: 'x@andere.de', company: JSON.stringify({ name: 'Müller Architekten' }) }).key).toBe('office:muller@andere.de');
    expect(officeOf({ id: 'u3', email: 'x@gmail.com', company: JSON.stringify({ name: 'Müller Architekten' }) }).key).toBe('user:u3');
    expect(officeOf({ id: 'u1', company: null }).key).toBe('user:u1');
  });
});

describe('Ende zu Ende: Bearbeitungen → Präferenz → Generator', () => {
  let a1: TestUser, a2: TestUser, b1: TestUser, c1: TestUser, d1: TestUser, e1: TestUser;
  let captured: unknown[] = [];

  it('Protokoll beim Speichern; Opt-out ohne Protokoll; „nur Büro“ ohne globalen Beitrag', async () => {
    a1 = await addUser('a1@buero-a.test', 'Müller Architekten GmbH');
    a2 = await addUser('a2@buero-a.test', 'Müller Architekten');
    b1 = await addUser('b1@buero-b.test', 'Schmidt + Partner');
    c1 = await addUser('c1@einzel.test', null);
    d1 = await addUser('d1@aus.test', 'Ohne Lernen GmbH', 'off');
    e1 = await addUser('e1@nurbuero.test', 'Weber', 'office');

    const p1 = await growBath(a1);
    expect(feedbackCount()).toBe(2);
    const row = ctx.db.prepare("SELECT * FROM plan_feedback WHERE room_type = 'BAD'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ office_key: 'office:muller@buero-a.test', project_id: p1.projectId, global: 1, op: 'wall.move', signal: 'room.area', dir: 1, generator_version: 'test' });
    // Dok. 57 E4: aus dem Raumvergleich der Server-Nachrechnung
    expect(JSON.parse(row.detail as string)).toMatchObject({ compared: true, roomId: 'r1' });
    expect(row.project_hash).not.toBe(p1.projectId);

    // Folgespeichern: dieselben Operationen plus eine neue → nur das Neue wird protokolliert
    await request(app).put(editUrl(p1)).set(a1.h).send({ variantKey: String(BASE.key), ops: [...GROW_BATH, { op: 'furniture.remove', id: 'm5' }] }).expect(200);
    expect(feedbackCount()).toBe(3);
    expect(feedbackCount("signal = 'furniture.remove' AND room_type = 'WOHNEN'")).toBe(1);

    await growBath(d1);
    expect(feedbackCount('user_id = ?', d1.id)).toBe(0);
    await growBath(e1);
    expect(feedbackCount('user_id = ? AND global = 0', e1.id)).toBe(2);
  });

  it('Büro erreicht seine Schwelle (2 Projekte, 3 Signale), global noch nicht (zu wenige Büros/Projekte)', async () => {
    await growBath(a1);
    expect(runLearning(ctx).offices).toHaveLength(0); // Büro A: 2 Projekte, nur 2 gerichtete Signale
    await growBath(a2);
    const r = runLearning(ctx);
    expect(r.global).toBeNull();
    expect(r.offices.map((v) => [v.scope_key, v.version, JSON.parse(v.prefs)])).toEqual([['office:muller@buero-a.test', 1, { roomScale: { BAD: 1.1 } }]]);
    // ohne neue Signale: keine neue Version
    expect(runLearning(ctx).offices).toHaveLength(0);
    // Büro B mit einem Projekt: noch nichts global (2 Büros, 4 Projekte)
    await growBath(b1);
    expect(runLearning(ctx).global).toBeNull();
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM learning_notices').get()).toEqual({ n: 0 });
  });

  it('dritte Kanzlei, fünftes Projekt: globaler Standard still nachjustiert, Admin-Meldung und Mail', async () => {
    await growBath(c1);
    const r = runLearning(ctx);
    expect(r.global).not.toBeNull();
    expect(r.global!.version).toBe(1);
    expect(JSON.parse(r.global!.prefs)).toEqual({ roomScale: { BAD: 1.1 } });
    const ev = JSON.parse(r.global!.evidence)['room:BAD'];
    expect(ev).toMatchObject({ offices: 3, projects: 5, dir: 1, agreement: 1, target: 1.1 });
    const notices = ctx.db.prepare('SELECT * FROM learning_notices').all() as { kind: string; summary_de: string }[];
    expect(notices).toHaveLength(1);
    expect(notices[0]!.kind).toBe('global-adjust');
    expect(notices[0]!.summary_de).toContain('Bad +10 %');
    await new Promise((res) => setTimeout(res, 20));
    expect(mails.map((m) => m.to)).toEqual([ADMIN]);
    expect(mails[0]!.subject).toContain('still nachjustiert');
    expect(mails[0]!.text).toContain('3 Büros, 5 Projekte');
    // Bündelung im Hintergrund: entprellt, ein Lauf
    scheduleLearning(ctx);
    scheduleLearning(ctx);
    expect(ctx.timers.size).toBeGreaterThanOrEqual(1);
  });

  it('wirksame Präferenzen: Büro gewinnt, global für andere, nichts bei Opt-out', () => {
    const user = (u: TestUser) => ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as Parameters<typeof effectiveLearned>[1];
    expect(effectiveLearned(ctx, user(a1))?.info).toMatchObject({ version: 'B1', scope: 'office', summary_de: 'Gelernt (Büro): Bad +10 %' });
    expect(effectiveLearned(ctx, user(b1))?.info).toMatchObject({ version: 'G1', scope: 'global', summary_de: 'Gelernt (global): Bad +10 %' });
    expect(effectiveLearned(ctx, user(b1))?.settings).toEqual({ roomScale: { BAD: 1.1 } });
    expect(effectiveLearned(ctx, user(d1))).toBeNull();
  });

  it('POST /compute/floor-plans: Präferenz in der Generator-Eingabe, eigener Cache-Schlüssel, Version im Auftrag', async () => {
    captured = [];
    const stub: FloorplanModule = {
      ...(real as FloorplanModule),
      createServerGenerator: () => ({
        generate: (input) => {
          captured.push(input);
          return { result: Promise.resolve({ variants: [{ ok: true }], stats: {} }), onProgress: () => () => {}, cancel: () => {} };
        },
        dispose: () => {},
      }),
      resultToDTO: (_r, _f, c) => ({ schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: null, attribution: null, variants: [{ key: 'v1', aborted: false, units: [] }] }),
      combinePlans: (plans, c) => ({ ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex }),
      placeDTO: <T,>(dto: T) => dto,
      planCirculationShare: () => 0,
      skewAcceptor: () => null,
    };
    setFloorplanOverride(stub);
    setFloorplanEnvironmentOverride(async () => null);
    const building = { id: 'lern-1', type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] }, transformation: { rotation: 0 } };
    const run = async (u: TestUser) => {
      const p = u.projects[0]!;
      const r = await request(app).post('/api/compute/floor-plans').set(u.h).send({ projectId: p.projectId, building, effort: 'fast' }).expect(202);
      let job = r.body;
      for (let i = 0; i < 200 && (job.status === 'queued' || job.status === 'running'); i++) {
        await new Promise((res) => setTimeout(res, 10));
        job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(u.h).expect(200)).body;
      }
      return job;
    };
    const cacheKeys = () => (ctx.db.prepare('SELECT key FROM floorplan_cache ORDER BY key').all() as { key: string }[]).map((x) => x.key);

    const withLearning = await run(b1);
    expect(withLearning.status).toBe('done');
    expect(withLearning.settings.learned).toMatchObject({ version: 'G1', scope: 'global', items: [{ key: 'room:BAD', factor: 1.1, scope: 'global' }] });
    expect(captured).toHaveLength(1);
    expect((captured[0] as { learnedRoomScale?: unknown }).learnedRoomScale).toEqual({ BAD: 1.1 });
    expect(cacheKeys()).toHaveLength(1);

    const optOut = await run(d1);
    expect(optOut.settings.learned).toBeUndefined();
    expect(captured).toHaveLength(2);
    expect('learnedRoomScale' in (captured[1] as object)).toBe(false);
    // gleiche Blockeingabe, andere Präferenz → anderer Cache-Schlüssel
    expect(cacheKeys()).toHaveLength(2);

    // Büro A (eigene Version B1) mit denselben Werten wie global: gleiche Eingabe → Cache-Treffer, kein Rechenlauf
    const office = await run(a1);
    expect(office.settings.learned.version).toBe('B1');
    expect(office.blocks[0].status).toBe('cached');
    expect(captured).toHaveLength(2);
  });

  it('echter Generator, kleiner Block (2-Zi, 20 × 12 m): mit der gelernten Präferenz werden die Bäder größer', () => {
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(b1.id) as Parameters<typeof effectiveLearned>[1];
    const learned = effectiveLearned(ctx, user)!.settings;
    const block = { centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 };
    const baths = (settings: Record<string, unknown>) => {
      const a = real.blockToGenInputs(block, { state: 'SN', effort: 'fast', nVariants: 5, mix: { '2Zi': 1 }, ...settings });
      const r = real.generate(a.parts[0].input);
      // je Wohnungszahl der Variante: die Präferenz verschiebt auch, welche Varianten gewinnen (13.12.2026: mit Bad ×1,1 kam eine
      // Variante mit drei statt zwei Wohnungen in die Auswahl – der Mittelwert über alle Bäder sank, obwohl jedes Bad größer wurde)
      const areas = new Map<number, number[]>();
      for (const v of r.variants) {
        const dto = real.resultToDTO({ ...r, variants: [v] }, real.IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null });
        const us = dto.variants[0]?.units ?? [];
        const list = areas.get(us.length) ?? [];
        for (const u of us) for (const room of u.rooms) if (room.type === 'BAD') list.push(room.areaM2);
        areas.set(us.length, list);
      }
      return areas;
    };
    const t0 = Date.now();
    const before = baths({});
    const after = baths({ learned });
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    // verglichen wird Gleiches mit Gleichem: Varianten mit derselben Wohnungszahl
    const shared = [...before.keys()].filter((n) => after.has(n) && before.get(n)!.length && after.get(n)!.length).sort((x, y) => before.get(y)!.length + after.get(y)!.length - before.get(x)!.length - after.get(x)!.length);
    console.log(`[learning] echter Generator: ${((Date.now() - t0) / 1000).toFixed(1)} s; ${shared.map((n) => `${n} WE: Bäder ohne ${before.get(n)!.length} × Ø ${mean(before.get(n)!).toFixed(2)} m², mit Bad ×1,1 ${after.get(n)!.length} × Ø ${mean(after.get(n)!).toFixed(2)} m²`).join('; ')}`);
    expect(shared.length).toBeGreaterThan(0);
    // die häufigste Wohnungszahl: deutlich größer; keine wird kleiner
    expect(mean(after.get(shared[0]!)!)).toBeGreaterThan(mean(before.get(shared[0]!)!) + 0.1);
    for (const n of shared) expect(mean(after.get(n)!)).toBeGreaterThanOrEqual(mean(before.get(n)!) - 0.01);
    // einzeln 32 s, neben anderen Testdateien 100 s (Messung 13.12.2026)
  }, 300_000);

  it('Admin-Routen: Meldungen, Versionen, Rücknahme auf den Standard; Belege danach verworfen', async () => {
    await request(app).get('/api/admin/learning/notices').set(b1.h).expect(403);
    await request(app).get('/api/admin/learning/notices').expect(401);
    const admin = await addUser(ADMIN, 'PLOTRA');
    const status = await request(app).get('/api/learning/status').set(admin.h).expect(200);
    expect(status.body).toMatchObject({ mode: 'on', admin: true, office: 'PLOTRA' });
    expect((await request(app).get('/api/learning/status').set(b1.h).expect(200)).body).toMatchObject({ admin: false, effective: { version: 'G1' } });

    const notices = await request(app).get('/api/admin/learning/notices').set(admin.h).expect(200);
    expect(notices.body.notices).toHaveLength(1);
    await request(app).post(`/api/admin/learning/notices/${notices.body.notices[0].id}/read`).set(admin.h).expect(200);
    const versions = await request(app).get('/api/admin/learning/versions?scope=global').set(admin.h).expect(200);
    expect(versions.body.versions.map((v: { version: number; summary_de: string }) => [v.version, v.summary_de])).toEqual([[1, 'Bad +10 %']]);
    expect(versions.body.scopes).toEqual(expect.arrayContaining([{ scope: 'global', key: '', version: 1 }, { scope: 'office', key: 'office:muller@buero-a.test', version: 1 }]));

    await request(app).post('/api/admin/learning/rollback').set(admin.h).send({ scope: 'global', toVersion: 7 }).expect(404);
    const rb = await request(app).post('/api/admin/learning/rollback').set(admin.h).send({ scope: 'global', toVersion: 0 }).expect(200);
    expect(rb.body.version).toMatchObject({ version: 2, reason: 'rollback', basedOn: 0, prefs: {} });
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(b1.id) as Parameters<typeof effectiveLearned>[1];
    expect(effectiveLearned(ctx, user)).toBeNull();
    // die alten Belege tragen keine neue Anpassung mehr
    expect((await request(app).post('/api/admin/learning/run').set(admin.h).expect(200)).body.global).toBeNull();
    const kinds = (ctx.db.prepare('SELECT kind FROM learning_notices ORDER BY id').all() as { kind: string }[]).map((n) => n.kind);
    expect(kinds).toEqual(['global-adjust', 'rollback']);
    const report = await request(app).get('/api/admin/learning/report').set(admin.h).expect(200);
    expect(report.body.rows[0]).toMatchObject({ signal: 'room.area', roomType: 'BAD', dir: 1 });
    expect(JSON.stringify(report.body.rows)).not.toMatch(/project_id|office_key/);
  });

  it('Einstellung „Aus meinen Korrekturen lernen“ über PATCH /user/settings', async () => {
    const r = await request(app).patch('/api/user/settings').set(c1.h).send({ learning: 'off' }).expect(200);
    expect(r.body.learning).toBe('off');
    await request(app).patch('/api/user/settings').set(c1.h).send({ learning: 'sometimes' }).expect(400);
    expect((await request(app).get('/api/learning/status').set(c1.h).expect(200)).body).toMatchObject({ mode: 'off', effective: null });
    const n = feedbackCount();
    await growBath(c1);
    expect(feedbackCount()).toBe(n);
    // „nur Büro“ nimmt auch frühere Beiträge aus dem globalen Lernen; „aus“ löscht die eigenen Signale
    const own = (id: string) => ctx.db.prepare('SELECT global FROM plan_feedback WHERE user_id = ?').all(id) as { global: number }[];
    expect(own(a1.id).some((r) => r.global === 1)).toBe(true);
    await request(app).patch('/api/user/settings').set(a1.h).send({ learning: 'office' }).expect(200);
    expect(own(a1.id).every((r) => r.global === 0)).toBe(true);
    await request(app).patch('/api/user/settings').set(a1.h).send({ learning: 'off' }).expect(200);
    expect(own(a1.id)).toHaveLength(0);
  });
});

describe('Vergessen (DSGVO Art. 17)', () => {
  it('Konto gelöscht: Büro-Signale weg, globale Beiträge ohne Personen- und Projektbezug', () => {
    const ins = ctx.db.prepare(`INSERT INTO plan_feedback (created_at, office_key, project_id, scenario_id, building_id, user_id, global, office_hash, project_hash, op, signal, element_id, label_de, detail) VALUES ('2026-11-18', 'firma x', 'pX', 'sX', 'bX', 'uX', ?, 'oh', 'ph', 'wall.move', 'room.area', 'w1', 'l', '{"label":"Arbeiten"}')`);
    ins.run(0);
    ins.run(1);
    expect(forgetFeedback(ctx.db, { userId: 'uX' })).toEqual({ deleted: 1, anonymised: 1 });
    const rows = ctx.db.prepare("SELECT * FROM plan_feedback WHERE office_hash = 'oh'").all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: null, project_id: null, scenario_id: null, building_id: null, element_id: null, office_key: 'gelöscht', detail: '{}', global: 1, signal: 'room.area' });
    ctx.db.prepare("DELETE FROM plan_feedback WHERE office_hash = 'oh'").run();
  });
});

describe('Benchmark-Gate vor globalen Anpassungen', () => {
  it('Vergleich: Note, Konformität, Befunde, Varianten', () => {
    const m = (grade: string, conform = true, findings = 0, variants = 3) => ({ variants, grade, conform, findings });
    expect(compareGate(m('A'), m('A'))).toEqual({ ok: true });
    expect(compareGate(m('A'), m('B')).ok).toBe(false);
    expect(compareGate(m('B'), m('A')).ok).toBe(true);
    expect(compareGate(m('A', true), m('A', false)).ok).toBe(false);
    expect(compareGate(m('A', true, 1), m('A', true, 2)).ok).toBe(true);
    expect(compareGate(m('A', true, 1), m('A', true, 3)).ok).toBe(false);
    expect(compareGate(m('A'), m('A', true, 0, 0)).ok).toBe(false);
  });

  it('globale Anpassung wird erst nach bestandenem Probelauf wirksam; bei Verschlechterung verworfen mit Meldung', async () => {
    // eigener Kontext mit Gate und nachgestelltem Dienst: „besser“ bzw. „schlechter“ je nach Präferenz
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-learning-gate-'));
    const c = createContext({ dbPath: ':memory:', filesDir: dir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [ADMIN], learningDebounceMs: 3_600_000, learningGate: true }, { seed: true });
    c.mailer = { send: async () => {} };
    let worse = false;
    const runs: unknown[] = [];
    // „schlechter“ erst ab Bad > +15 % (die zweite Stufe), damit vorher/nachher sich unterscheiden
    const bad = (s: Record<string, unknown>) => ((s.learned as { roomScale?: Record<string, number> } | undefined)?.roomScale?.BAD ?? 1);
    c.floorplans = { runInternal: async (_b: unknown, s: Record<string, unknown>) => { runs.push(s.learned ?? null); return { variants: [{ grade: worse && bad(s) > 1.15 ? "C" : "A", conform: true, findings: [] }] }; }, dispose: () => {} } as never;
    const ins = c.db.prepare(`INSERT INTO plan_feedback (created_at, office_key, project_id, user_id, global, office_hash, project_hash, op, signal, room_type, value, dir, label_de) VALUES ('2026-11-18', ?, ?, 'u', 1, ?, ?, 'wall.move', 'room.area', 'BAD', 0.2, 1, 'l')`);
    const seedSignals = (tag: string) => { for (let o = 0; o < 3; o++) for (let p = 0; p < 2; p++) ins.run(`office ${o}`, `${tag}${o}${p}`, `oh${o}`, `ph${tag}${o}${p}`); };
    seedSignals('a');
    const r = runLearning(c);
    expect(r.global).toBeTruthy();
    expect(latestVersion(c, 'global', '')!.gate).toBe('pending');
    expect(latestVersion(c, 'global', '', true)).toBeUndefined();
    await new Promise((res) => setTimeout(res, 20));
    expect(latestVersion(c, 'global', '')!.gate).toBe('passed');
    expect(latestVersion(c, 'global', '', true)!.version).toBe(1);
    expect(runs.length).toBe(4);
    // nächste Stufe, diesmal mit Verschlechterung im Probelauf
    worse = true;
    seedSignals('b');
    expect(runLearning(c).global).toBeTruthy();
    await new Promise((res) => setTimeout(res, 20));
    const v2 = latestVersion(c, 'global', '')!;
    expect(v2).toMatchObject({ version: 2, gate: 'failed' });
    expect(latestVersion(c, 'global', '', true)!.version).toBe(1);
    expect((c.db.prepare('SELECT kind FROM learning_notices ORDER BY id').all() as { kind: string }[]).map((n) => n.kind)).toEqual(['global-adjust', 'gate-failed']);
    // dieselben Belege lösen nicht gleich wieder aus
    expect(runLearning(c).global).toBeNull();
    // Rücknahme auf v1, danach ein beliebiges neues Signal: die zurückgenommene Präferenz bleibt (kein Rückfall Richtung Standard)
    rollbackPreferences(c, 'global', '', 1, 'admin');
    ins.run('office 9', 'pz', 'oh9', 'phz');
    c.db.prepare("UPDATE plan_feedback SET signal = 'furniture.move', dir = 0, room_type = NULL WHERE project_id = 'pz'").run();
    expect(runLearning(c).global).toBeNull();
    expect(JSON.parse(latestVersion(c, 'global', '', true)!.prefs)).toEqual({ roomScale: { BAD: 1.1 } });
    // Neustart während eines Probelaufs: pending → failed
    c.db.prepare("UPDATE learned_preferences SET gate = 'pending' WHERE version = 2").run();
    expect(recoverLearningGates(c)).toBe(1);
    expect(latestVersion(c, 'global', '')!.gate).not.toBe('pending');
    closeContext(c);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
