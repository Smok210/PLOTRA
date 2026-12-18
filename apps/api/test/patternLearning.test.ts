/**
 * Lernen aus Mustern (Dok. 131 Stufe 5): Urteil je Wohnung aus einem Bibliotheksmuster (behalten / leicht / stark bearbeitet),
 * Gewicht je Muster über das vorhandene Lernen (letzte Stimme je Projekt, global nur allgemeine Muster), Wirkung auf `prior`,
 * Nutzungszählung, Bündeln ähnlicher Vorschläge, „Zurück ans Büro“.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { hashPassword, type UserRow } from '../src/lib/auth.js';
import { aggregate, officeOf, type SignalRow } from '../src/lib/learning.js';
import { nowIso, objectId } from '../src/lib/ids.js';
import { patternSignals, patternStats, patternVerdicts, recordJobPatternUsage, recordPatternUsage } from '../src/lib/patternLearning.js';
import { learnedPrior, similarInQueue, similarKey, type UnitPatternRow } from '../src/lib/unitPatterns.js';
import { DEMO_EMAIL } from '../src/seed.js';
import type { PlanState } from '@plotra/planedit';

type Obj = Record<string, any>;
const PASSWORD = 'demo-password-123';

/* ---------------- Urteil je Wohnung ---------------- */

const room = (id: string, type: string, unitId: string, areaM2: number) => ({ id, type, unitId, areaM2, at: [0, 0], wallIds: [] });
function state(units: { index: number; unitType: string; pattern?: string }[], rooms: ReturnType<typeof room>[][]): PlanState {
  return {
    variant: { units: units.map((u) => ({ ...u, woflvM2: 0, persons: 0, polygon: [], rooms: [], freisitze: [] })) },
    parts: rooms.map((rs) => ({ frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } }, rooms: rs, walls: [], furniture: [] })),
  } as unknown as PlanState;
}
const UNITS = [
  { index: 1, unitType: '3Zi', pattern: 'MU-3Zi-aaaa' },
  { index: 2, unitType: '2Zi' },
  { index: 3, unitType: '2Zi', pattern: 'PLOTRA-2Zi-bbbb' },
];
// zwei Teilstücke: u1, u2 im ersten, u1 (= Wohnung 3) im zweiten
const BASE = state(UNITS, [
  [room('r1', 'WOHNEN', 'u1', 30), room('r2', 'SCHLAFEN', 'u1', 14), room('r3', 'BAD', 'u1', 5), room('r4', 'WOHNEN', 'u2', 25)],
  [room('s1', 'WOHNEN', 'u1', 24), room('s2', 'BAD', 'u1', 5)],
]);

describe('Urteil je Wohnung aus einem Muster', () => {
  it('unverändert = behalten; nur Wohnungen mit Muster; Teilstücke fortlaufend nummeriert', () => {
    const v = patternVerdicts(UNITS, BASE, BASE);
    expect([...v.keys()]).toEqual([1, 3]);
    expect(v.get(1)!.verdict).toBe('kept');
    expect(v.get(3)).toMatchObject({ verdict: 'kept', pattern: 'PLOTRA-2Zi-bbbb' });
  });
  it('kleine Flächenänderung = leicht, ≥ 10 % der Fläche verschoben = stark, Umwidmung = stark', () => {
    const light = state(UNITS, [
      [room('r1', 'WOHNEN', 'u1', 30.5), room('r2', 'SCHLAFEN', 'u1', 13.5), room('r3', 'BAD', 'u1', 5), room('r4', 'WOHNEN', 'u2', 20)],
      [room('s1', 'WOHNEN', 'u1', 24), room('s2', 'BAD', 'u1', 5)],
    ]);
    expect(patternVerdicts(UNITS, BASE, light).get(1)!.verdict).toBe('minor');
    // Wohnung 2 (ohne Muster) stark verändert: kein Urteil
    expect(patternVerdicts(UNITS, BASE, light).has(2)).toBe(false);
    const heavy = state(UNITS, [
      [room('r1', 'WOHNEN', 'u1', 34), room('r2', 'SCHLAFEN', 'u1', 10), room('r3', 'BAD', 'u1', 5), room('r4', 'WOHNEN', 'u2', 25)],
      [room('s1', 'WOHNEN', 'u1', 24), room('s2', 'WC', 'u1', 5)],
    ]);
    const v = patternVerdicts(UNITS, BASE, heavy);
    expect(v.get(1)!.verdict).toBe('edited');
    expect(v.get(1)!.share).toBeCloseTo(8 / 49, 2);
    expect(v.get(3)!.verdict).toBe('edited');
  });
  it('Signale nur bei geändertem Urteil; erste Fassung: alle', () => {
    const first = patternSignals(UNITS, BASE, null, BASE);
    expect(first.map((s) => [s.unitIndex, s.signal, s.value])).toEqual([[1, 'pattern.kept', 1], [3, 'pattern.kept', 1]]);
    expect(patternSignals(UNITS, BASE, BASE, BASE)).toEqual([]);
    const heavy = state(UNITS, [
      [room('r1', 'WOHNEN', 'u1', 30), room('r2', 'ZIMMER', 'u1', 14), room('r3', 'BAD', 'u1', 5), room('r4', 'WOHNEN', 'u2', 25)],
      [room('s1', 'WOHNEN', 'u1', 24), room('s2', 'BAD', 'u1', 5)],
    ]);
    const next = patternSignals(UNITS, BASE, BASE, heavy);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ unitIndex: 1, signal: 'pattern.edited', value: -1, pattern: 'MU-3Zi-aaaa' });
    expect(next[0]!.label_de).toContain('stark bearbeitet');
  });
});

/* ---------------- Gewicht über das Lernen ---------------- */

let sid = 0;
const sig = (o: Partial<SignalRow> & { project: string; office: string; pattern: string; value: number }): SignalRow => ({
  id: ++sid, office_key: o.office, project_id: o.project, office_hash: `h-${o.office}`, project_hash: `p-${o.project}`,
  signal: o.value > 0 ? 'pattern.kept' : o.value < 0 ? 'pattern.edited' : 'pattern.minor', room_type: '3Zi', other_type: o.pattern, value: o.value, dir: o.value as -1 | 0 | 1,
});

describe('Gewicht je Muster', () => {
  it('Büro: ab zwei Projekten eine Stufe; je Projekt zählt die letzte Stimme', () => {
    const rows = [
      sig({ project: 'a', office: 'o1', pattern: 'MU-3Zi-aaaa', value: 1 }),
      sig({ project: 'b', office: 'o1', pattern: 'MU-3Zi-aaaa', value: 1 }),
      sig({ project: 'c', office: 'o1', pattern: 'MU-3Zi-aaaa', value: 1 }),
    ];
    const ev = aggregate(rows, 'office').get('pattern:MU-3Zi-aaaa')!;
    expect(ev).toMatchObject({ decided: true, dir: 1, target: 1.1 });
    // Projekt c später stark bearbeitet: zählt als bearbeitet, nicht als Mittel 0
    const later = aggregate([...rows, sig({ project: 'c', office: 'o1', pattern: 'MU-3Zi-aaaa', value: -1 })], 'office').get('pattern:MU-3Zi-aaaa')!;
    expect(later.projects).toBe(3);
    expect(later.agreement).toBeCloseTo(2 / 3, 3);
    expect(later.decided).toBe(false);
  });
  it('global nur allgemeine Muster (PLOTRA-), Büromuster bleiben im Büro', () => {
    const rows: SignalRow[] = [];
    for (const [i, o] of ['o1', 'o2', 'o3', 'o4', 'o5'].entries()) {
      rows.push(sig({ project: `g${i}`, office: o, pattern: 'PLOTRA-3Zi-cccc', value: -1 }));
      rows.push(sig({ project: `g${i}`, office: o, pattern: 'MU-3Zi-aaaa', value: -1 }));
    }
    const ev = aggregate(rows.map((r) => ({ ...r, global: 1 }) as SignalRow), 'global');
    expect(ev.has('pattern:MU-3Zi-aaaa')).toBe(false);
    expect(ev.get('pattern:PLOTRA-3Zi-cccc')).toMatchObject({ decided: true, dir: -1, target: 0.9 });
  });
  it('Faktor → Zuschlag prior: bevorzugt kleiner, zurückgestellt größer, begrenzt', () => {
    expect(learnedPrior(0.05, undefined)).toBe(0.05);
    expect(learnedPrior(0.05, 1)).toBe(0.05);
    expect(learnedPrior(0.05, 1.1)).toBe(0.025);
    expect(learnedPrior(0.05, 1.3)).toBe(0);
    expect(learnedPrior(0.05, 0.7)).toBe(0.125);
  });
});

/* ---------------- Ähnliche Vorschläge ---------------- */

const pat = (rules: unknown, tags: string[] = ['WOHNEN', 'BAD']) => JSON.stringify({ unitTypes: ['3Zi'], contract: { tags: tags.map((t, i) => ({ tag: `t${i}`, type: t })) }, rules, prior: 0.05 });
const row = (office: string, id: string, pattern: string) => ({ office_key: office, id, pattern }) as UnitPatternRow;

describe('Ähnliche Vorschläge bündeln', () => {
  it('gleicher Typ, gleiche Räume, gleiche Baumstruktur – Maße zählen nicht', () => {
    const a = pat([{ lhs: 'U', rhs: { split: 'x', kids: [{ sym: 'w', size: { min: 3000, max: 4000 } }, { sym: 'b' }] } }]);
    const b = pat([{ lhs: 'U', rhs: { split: 'x', kids: [{ sym: 'w', size: { min: 3500, max: 4500 } }, { sym: 'b' }] } }]);
    const c = pat([{ lhs: 'U', rhs: { split: 'y', kids: [{ sym: 'w' }, { sym: 'b' }] } }]);
    expect(similarKey(a)).toBe(similarKey(b));
    expect(similarKey(a)).not.toBe(similarKey(c));
    const sim = similarInQueue([row('o1', 'MU-1', a), row('o2', 'MU-2', b), row('o2', 'MU-3', c)]);
    expect(sim.get('o1|MU-1')).toMatchObject({ count: 1, offices: 2, ids: ['MU-2'] });
    expect(sim.get('o2|MU-3')).toMatchObject({ count: 0, offices: 1 });
  });
});

/* ---------------- Nutzung, Statistik, Route ---------------- */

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
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-patlearn-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6, adminEmails: [DEMO_EMAIL] }, { seed: true });
  app = createApp(ctx);
  addUser('anna@buero-eins.de', 'Büro Eins');
  H.a = await login('anna@buero-eins.de');
  H.admin = await login(DEMO_EMAIL);
}, 60_000);
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Nutzung und Prüfliste', () => {
  it('Nutzung je Abschnitt: Neuberechnung zählt nicht doppelt, Abschnitt ohne Muster fällt heraus', () => {
    const anna = userOf('anna@buero-eins.de');
    const plan = (ids: (string | undefined)[]) => ({ variants: [{ units: ids.map((p, i) => ({ index: i + 1, unitType: '3Zi', ...(p ? { pattern: p } : {}) })) }] });
    recordJobPatternUsage(ctx, anna.id, 'proj1', 'b1', [{ blockIndex: 0, plan: plan(['MU-3Zi-aaaa', undefined, 'MU-3Zi-aaaa']) }, { blockIndex: 1, plan: plan(['MU-3Zi-aaaa']) }]);
    recordJobPatternUsage(ctx, anna.id, 'proj1', 'b1', [{ blockIndex: 0, plan: plan(['MU-3Zi-aaaa', 'PLOTRA-2Zi-bbbb']) }]);
    recordPatternUsage(ctx, officeOf(anna).key, 'proj2', 'b9', 0, new Map([['MU-3Zi-aaaa', 2]]));
    const st = patternStats(ctx, ['MU-3Zi-aaaa', 'PLOTRA-2Zi-bbbb', 'MU-none'], officeOf(anna).key);
    expect(st.get('MU-3Zi-aaaa')).toMatchObject({ sections: 3, projects: 2, units: 4 });
    expect(st.get('PLOTRA-2Zi-bbbb')).toMatchObject({ sections: 1, units: 1 });
    expect(st.get('MU-none')).toMatchObject({ sections: 0, kept: 0 });
    // anderes Büro sieht keine Zahlen des ersten; der Admin alle
    expect(patternStats(ctx, ['MU-3Zi-aaaa'], 'anderes-buero').get('MU-3Zi-aaaa')!.sections).toBe(0);
    expect(patternStats(ctx, ['MU-3Zi-aaaa'], null).get('MU-3Zi-aaaa')!.sections).toBe(3);
  });

  it('Urteile: letztes je Wohnung zählt', () => {
    const anna = userOf('anna@buero-eins.de');
    const office = officeOf(anna).key;
    const ins = ctx.db.prepare(
      `INSERT INTO plan_feedback (created_at, office_key, project_id, scenario_id, building_id, block_index, user_id, global, office_hash, project_hash, op, signal, element_id, room_type, other_type, value, dir, label_de)
       VALUES (?, ?, 'proj1', 's', 'b1', 0, ?, 1, 'oh', 'ph1', 'pattern', ?, ?, '3Zi', 'MU-3Zi-aaaa', ?, ?, 'x')`,
    );
    ins.run(nowIso(), office, anna.id, 'pattern.kept', 'u1', 1, 1);
    ins.run(nowIso(), office, anna.id, 'pattern.kept', 'u3', 1, 1);
    ins.run(nowIso(), office, anna.id, 'pattern.edited', 'u3', -1, -1);
    const st = patternStats(ctx, ['MU-3Zi-aaaa'], office).get('MU-3Zi-aaaa')!;
    expect(st).toMatchObject({ kept: 1, edited: 1, minor: 0 });
  });

  it('Bibliothek des Büros zeigt die Nutzung; Admin: „Zurück ans Büro“ mit Notiz, Büro schlägt erneut vor', async () => {
    const anna = userOf('anna@buero-eins.de');
    const office = officeOf(anna).key;
    const now = nowIso();
    ctx.db
      .prepare(`INSERT INTO unit_patterns (office_key, id, label_de, unit_type, pattern, bench, status, project_id, created_by, created_at, updated_at, scope, review, source)
                VALUES (?, 'MU-3Zi-aaaa', 'Drei Zimmer aus Plan', '3Zi', ?, '{}', 'active', NULL, ?, ?, ?, 'office', 'pending', '{}')`)
      .run(office, pat([{ lhs: 'U', rhs: { split: 'x', kids: [{ sym: 'w' }, { sym: 'b' }] } }]), anna.id, now, now);
    const lib = (await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body as Obj;
    expect(lib.patterns[0].usage).toMatchObject({ sections: 3, kept: 1, edited: 1 });
    const q = (await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns as Obj[];
    expect(q.map((p) => p.id)).toEqual(['MU-3Zi-aaaa']);
    expect(q[0]!.similar).toMatchObject({ count: 0, offices: 1 });
    expect(q[0]!.usage.sections).toBe(3);
    // Notiz ist Pflicht
    await request(app).post(`/api/admin/unit-patterns/queue/${encodeURIComponent(office)}/MU-3Zi-aaaa/return`).set(H.admin!).send({}).expect(400);
    await request(app).post(`/api/admin/unit-patterns/queue/${encodeURIComponent(office)}/MU-3Zi-aaaa/return`).set(H.admin!).send({ note: 'Bad bitte an den Schacht' }).expect(200);
    const back = (await request(app).get('/api/unit-patterns').set(H.a!).expect(200)).body.patterns[0] as Obj;
    expect(back).toMatchObject({ review: 'returned', reviewNote: 'Bad bitte an den Schacht' });
    expect((await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns).toEqual([]);
    const audit = ctx.db.prepare("SELECT action FROM admin_audit WHERE action = 'unit-pattern.return'").all();
    expect(audit).toHaveLength(1);
    await request(app).patch('/api/unit-patterns/MU-3Zi-aaaa').set(H.a!).send({ propose: true }).expect(200);
    expect((await request(app).get('/api/admin/unit-patterns/queue').set(H.admin!).expect(200)).body.patterns.map((p: Obj) => p.id)).toEqual(['MU-3Zi-aaaa']);
  });
});
