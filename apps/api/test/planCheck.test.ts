/**
 * Prüfung bearbeiteter Grundrisse (Dok. 52 E3): Befunde (Hausregeln, Landesrecht), „durch Bearbeitung entstanden“, Kennzahlen,
 * Route POST …/plan-edits/…/check mit Rechten und Grenzen. Grundlage: echte Variante (Zeile Neustadt) mit Bauteilmodell.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { ROLE_IDS } from '../src/db.js';
import { hashPassword } from '../src/lib/auth.js';
import { objectId } from '../src/lib/ids.js';
import { checkEditedPlan, planMetrics, unitWoflv, type CheckVariant, type PlanCheckModule } from '../src/lib/planCheck.js';
import { recordAgreement } from '../src/routes/auth.js';
import { DEMO_EMAIL } from '../src/seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, '../../web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json');
const load = (): CheckVariant => JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as CheckVariant;
type Furn = { id: string; type: string; roomId: string };
type MRoom = { id: string; type: string; unitId: string | null };

let mod: PlanCheckModule;

/** WC der ersten Wohnung entfernen (wie furniture.remove im Editor) */
function withoutWc(v: CheckVariant): CheckVariant {
  const part = v.model[0]!;
  const rooms = part.rooms as unknown as MRoom[];
  const u1Bath = rooms.find((r) => r.unitId === 'u1' && r.type === 'BAD')!.id;
  const furniture = (part.furniture as unknown as Furn[]).filter((f) => !(f.type === 'wc' && f.roomId === u1Bath));
  return { ...v, model: [{ ...part, furniture } as typeof part, ...v.model.slice(1)] };
}
/** Wohnraum der zweiten Wohnung auf 12 m² (Wandverschiebung im Editor ändert Polygon und Fläche) */
function smallLiving(v: CheckVariant): CheckVariant {
  return { ...v, units: v.units.map((u) => (u.index !== 2 ? u : { ...u, rooms: u.rooms.map((r) => (r.type === 'WOHNEN' ? { ...r, areaM2: 12 } : r)) })) };
}

beforeAll(async () => {
  mod = (await import('@plotra/floorplan')) as unknown as PlanCheckModule;
});

describe('Kennzahlen (WoFlV wie im Generator)', () => {
  it('ohne Ausgangsfassung: Räume ohne Schacht/Freisitz plus angerechnete Freisitze', () => {
    const u = { rooms: [{ type: 'WOHNEN', label: 'Wohnen', areaM2: 20, polygon: [] }, { type: 'SCHACHT', label: 'S', areaM2: 0.5, polygon: [] }], freisitze: [{ kind: 'balcony', polygon: [], areaM2: 1.5 }] };
    expect(unitWoflv(u)).toBe(21.5);
  });
  it('mit Ausgangsfassung: deren Wohnfläche plus Änderung der Raumflächen', () => {
    const v = load();
    const m0 = planMetrics(v, v);
    expect(m0.units.map((u) => u.woflvM2)).toEqual(v.units.map((u) => u.woflvM2));
    expect(m0.wohnungen).toBe(6);
    expect(m0.mix).toEqual({ '1Zi': 6 });
    const before = v.units.find((u) => u.index === 2)!;
    const living = before.rooms.find((r) => r.type === 'WOHNEN')!.areaM2;
    const m1 = planMetrics(smallLiving(v), v);
    const u2 = m1.units.find((u) => u.index === 2)!;
    expect(u2.woflvM2).toBeCloseTo(before.woflvM2 - (living - 12), 2);
    expect(u2.deltaM2).toBeCloseTo(-(living - 12), 2);
    expect(m1.wohnflaecheM2).toBeCloseTo(m0.wohnflaecheM2 - (living - 12), 2);
    // BGF der Ausgangsfassung → Effizienz
    expect(planMetrics(v, { ...v, metrics: { bgfM2: 400 } }).effizienz).toBeCloseTo(m0.wohnflaecheM2 / 400, 2);
  });
});

describe('Befunde', () => {
  it('Dusche und WC außerhalb eines Bads (Badwand gelöscht, Raum ist jetzt Wohnraum): kein Bad, keine Toilette', () => {
    const v = load();
    const e = JSON.parse(JSON.stringify(v)) as CheckVariant;
    const rooms = e.model[0]!.rooms as unknown as MRoom[];
    const bath = rooms.find((x) => x.unitId === 'u1' && x.type === 'BAD')!;
    bath.type = 'WOHNEN';
    const codes = checkEditedPlan(mod, e, v, 'SN').findings.filter((f) => f.unit === 1 && f.category === 'law').map((f) => f.code).sort();
    expect(codes).toEqual(['LBO-BAD', 'LBO-WC']);
  });

  it('unbearbeitet: kein Befund durch Bearbeitung, keine Gesetzes- und Mindestmaßbefunde', () => {
    const v = load();
    const r = checkEditedPlan(mod, v, v, 'SN');
    expect(r.findings.every((f) => f.fromEdit === false)).toBe(true);
    expect(r.findings.filter((f) => f.category === 'law' || f.rule.startsWith('B2-'))).toEqual([]);
    expect(r.deltaWohnflaecheM2).toBe(0);
    expect(r.base).toMatchObject({ wohnungen: 6 });
  });

  it('entferntes WC: Gesetz (Landesprofil), Fundstelle des Landes, Bad als Bauteil', () => {
    const v = load();
    const r = checkEditedPlan(mod, withoutWc(v), v, 'SN');
    const wc = r.findings.filter((f) => f.code === 'LBO-WC');
    expect(wc).toHaveLength(1);
    expect(wc[0]).toMatchObject({ category: 'law', severity: 'error', unit: 1, fromEdit: true, ref: expect.stringContaining('SächsBO') });
    const bath = (v.model[0]!.rooms as unknown as MRoom[]).find((x) => x.unitId === 'u1' && x.type === 'BAD')!.id;
    expect(wc[0]!.ids[0]).toBe(bath);
    expect(r.findings.filter((f) => f.fromEdit)).toHaveLength(1);
    // Musterbauordnung und Bayern: eigene Fundstelle
    expect(checkEditedPlan(mod, withoutWc(v), v, 'MBO').findings.find((f) => f.code === 'LBO-WC')!.ref).toContain('MBO');
    expect(checkEditedPlan(mod, withoutWc(v), v, 'BY').findings.find((f) => f.code === 'LBO-WC')!.ref).toContain('BayBO');
  });

  it('Raumgrößen sind kein Befund der Bearbeitung mehr (Nutzerwunsch 18.11.): zu kleiner und zu schmaler Raum ohne B2-*', () => {
    const v = load();
    const r = checkEditedPlan(mod, smallLiving(v), v, 'SN');
    expect(r.findings.some((f) => f.rule.startsWith('B2-'))).toBe(false);
    expect(r.deltaWohnflaecheM2).toBeLessThan(0);
    expect(JSON.stringify(r)).not.toMatch(/score|grade|terms/i);
    const narrow = { ...v, units: v.units.map((u) => (u.index !== 3 ? u : { ...u, rooms: u.rooms.map((x) => {
      if (x.type !== 'BAD') return x;
      const xs = x.polygon.map((p) => p.x), ys = x.polygon.map((p) => p.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      return { ...x, polygon: [{ x: x0, y: y0 }, { x: x0 + 1.1, y: y0 }, { x: x0 + 1.1, y: y1 }, { x: x0, y: y1 }] };
    }) })) };
    expect(checkEditedPlan(mod, narrow, v, 'SN').findings.some((f) => f.rule.startsWith('B2-') || (f.rule === 'STREIFEN' && f.fromEdit))).toBe(false);
  });

  it('Bewegungsflächen (Dok. 58): Möbel vor ein anderes geschoben → MOEBEL-* mit Norm, Bauteilen und „durch Bearbeitung“', () => {
    const v = load();
    const e = JSON.parse(JSON.stringify(v)) as CheckVariant;
    type F = { id: string; type: string; roomId: string; refWallId: string; t: number; offset: number; rotation: number; w: number; d: number; group?: string };
    const furn = e.model[0]!.furniture as unknown as F[];
    const sofa = furn.find((f) => f.type === 'sofa' && f.w > 1.5)!;
    const base = checkEditedPlan(mod, v, v, 'SN').findings.filter((f) => f.rule.startsWith('MOEBEL-'));
    expect(base.every((f) => f.fromEdit === false)).toBe(true);
    // ein zweites Sofa gegenüber, 0,2 m vor der Vorderkante des ersten (Bezug wie das Sofa, umgedreht)
    furn.push({ ...sofa, id: 'x-sofa', group: undefined, offset: sofa.offset + (sofa.offset >= 0 ? 1 : -1) * (sofa.d * 2 + 0.2), rotation: (sofa.rotation + 180) % 360 });
    const r = checkEditedPlan(mod, e, v, 'SN');
    const mine = r.findings.filter((f) => f.fromEdit && f.rule === 'MOEBEL-BEWEGUNG');
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0]).toMatchObject({ category: 'norm', severity: 'error', ref: expect.stringContaining('Raumpilot') });
    expect(mine.some((f) => f.ids.includes('x-sofa'))).toBe(true);
    expect(mine[0]!.message_de).toMatch(/fehlen \d+ cm/);
  });

  it('Couchtisch näher als 0,40 m am Sofa: PLOTRA-Annahme nur auf dem Server (Warnung)', () => {
    const v = load();
    const e = JSON.parse(JSON.stringify(v)) as CheckVariant;
    type F = { id: string; type: string; group?: string; offset: number; refWallId: string };
    const furn = e.model[0]!.furniture as unknown as F[];
    const ct = furn.find((f) => f.type === 'couchtisch' && f.group)!;
    const sofa = furn.find((f) => f.id === ct.group)!;
    expect(sofa.refWallId).toBe(ct.refWallId);
    // 0,25 m näher an die Wand des Sofas
    ct.offset += (ct.offset > sofa.offset ? -1 : 1) * 0.25;
    const r = checkEditedPlan(mod, e, v, 'SN');
    const f = r.findings.find((x) => x.code === 'MOEBEL-COUCHTISCH');
    expect(f).toMatchObject({ severity: 'warning', fromEdit: true, ids: [ct.id, sofa.id] });
  });

  it('barrierefrei (DIN 18040-2): strengere Bewegungsflächen und Wendefläche; Ausgangsfassung im selben Modus verglichen', () => {
    const v = load();
    const std = checkEditedPlan(mod, v, v, 'SN', undefined, 'standard').findings.filter((f) => f.rule.startsWith('MOEBEL-'));
    const bf = checkEditedPlan(mod, v, v, 'SN', undefined, 'BF').findings.filter((f) => f.rule.startsWith('MOEBEL-'));
    expect(bf.length).toBeGreaterThan(std.length);
    expect(bf.some((f) => f.ref?.includes('DIN 18040-2'))).toBe(true);
    expect(bf.every((f) => f.fromEdit === false)).toBe(true);
  });

  it('Pfeiler: zwei Türen derselben Wand übereinander → Bauteil-Ids von Wand und Öffnungen', () => {
    const v = load();
    const part = v.model[0]!;
    const doors = part.doors as unknown as { id: string; wallId: string; t: number; width: number }[];
    const byWall = new Map<string, typeof doors>();
    for (const d of doors) byWall.set(d.wallId, [...(byWall.get(d.wallId) ?? []), d]);
    const [a, b] = [...byWall.values()].find((l) => l.length >= 2)!;
    const moved: CheckVariant = { ...v, model: [{ ...part, doors: doors.map((d) => (d.id === b!.id ? { ...d, t: a!.t + 0.2 } : d)) } as typeof part] };
    const r = checkEditedPlan(mod, moved, v, 'SN');
    const f = r.findings.filter((x) => x.rule === 'PFEILER' && x.fromEdit);
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => x.severity === 'error' && x.category === 'design')).toBe(true);
    expect(f.some((x) => x.ids.includes(b!.id) && x.ids.includes(b!.wallId))).toBe(true);
  });

  it('ohne Ausgangsfassung: Prüfung ohne Vergleich', () => {
    const v = load();
    const r = checkEditedPlan(mod, withoutWc(v), null, 'SN');
    expect(r.base).toBeNull();
    expect(r.deltaWohnflaecheM2).toBeNull();
    expect(r.findings.find((f) => f.code === 'LBO-WC')!.fromEdit).toBeUndefined();
  });
});

describe('Route POST …/check', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let projectId: string;
  let scenarioId: string;
  const url = (b = 'b1', i: number | string = 0, s = scenarioId, p = projectId) => `/api/projects/${p}/plan-edits/${s}/${b}/${i}`;
  const token = async (email = DEMO_EMAIL) => {
    const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    return { Authorization: `Bearer ${res.body.accessToken as string}` };
  };
  function addUser(email: string, roleId?: string) {
    const id = objectId();
    const now = new Date().toISOString();
    ctx.db.prepare(`INSERT INTO users (id, email, password_hash, first_name, last_name, email_confirmed, created_at, updated_at) VALUES (?, ?, ?, 'T', 'Est', 1, ?, ?)`).run(id, email, hashPassword(PASSWORD), now, now);
    recordAgreement(ctx, id);
    if (roleId) ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, id, roleId, now);
  }
  const edited = () => { const v = withoutWc(load()); return { units: v.units, model: v.model }; };

  beforeAll(() => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-plancheck-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6 }, { seed: true });
    app = createApp(ctx);
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    projectId = (ctx.db.prepare('SELECT id FROM projects WHERE creator_id = ? LIMIT 1').get(userId) as { id: string }).id;
    scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
    addUser('leser-check@plotra.local', ROLE_IDS.VIEWER);
    addUser('fremd-check@plotra.local');
  });
  afterAll(() => {
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });
  beforeEach(() => ctx.db.prepare('DELETE FROM floorplan_edits').run());

  /** WC der ersten Wohnung (Möbel-Id), wie der Editor es mit furniture.remove entfernt */
  const wcOfFirstUnit = () => {
    const part = load().model[0]!;
    const bath = (part.rooms as unknown as MRoom[]).find((r) => r.unitId === 'u1' && r.type === 'BAD')!.id;
    return (part.furniture as unknown as Furn[]).find((f) => f.type === 'wc' && f.roomId === bath)!.id;
  };

  it('mit gespeicherter Ausgangsfassung: Befunde mit Vergleich und Kennzahlen; Leserecht genügt; nichts wird gespeichert', async () => {
    const auth = await token();
    await request(app).put(url()).set(auth).send({ variantKey: 'k', base: load(), ops: [{ op: 'furniture.remove', id: wcOfFirstUnit() }] }).expect(200);
    const viewer = await token('leser-check@plotra.local');
    const res = await request(app).post(`${url()}/check`).set(viewer).send({ variant: edited(), state: 'SN' }).expect(200);
    // Dok. 57 E4: geprüft wird die Nachrechnung des Servers; die mitgeschickte Variante stimmt mit ihr überein
    expect(res.body.recalculated).toMatchObject({ source: 'server', skipped: 0, mismatches: 0 });
    expect(res.headers['cache-control']).toBe('no-store');
    const wc = (res.body.findings as { code: string; fromEdit?: boolean; ids: string[] }[]).filter((f) => f.code === 'LBO-WC');
    expect(wc).toHaveLength(1);
    expect(wc[0]!.fromEdit).toBe(true);
    expect(res.body.metrics.wohnungen).toBe(6);
    expect(res.body.base.wohnungen).toBe(6);
    expect(res.body.deltaWohnflaecheM2).toBe(0);
    const row = ctx.db.prepare('SELECT revision FROM floorplan_edits').get() as { revision: number };
    expect(row.revision).toBe(1);
  });

  it('Laubengang (DTO 34): Schlafraumfenster zur Galerie und verlorenes Rettungsfenster stehen auch im Prüfbericht des Servers', async () => {
    const auth = await token();
    const LG = JSON.parse(fs.readFileSync(path.resolve(here, '../../web/src/lib/workspace/__fixtures__/planModel-laubengang.json'), 'utf8')) as CheckVariant;
    // Raum r18 mit Galeriefenster f8 wird Schlafraum; in Wohnung u1 entfällt das letzte Rettungsfenster (wie packages/planedit/test/facade.test.ts)
    const ops = [{ op: 'room.set', id: 'r18', type: 'SCHLAFEN' }, { op: 'room.set', id: 'r6', type: 'ABSTELL' }, { op: 'window.remove', id: 'f2' }];
    await request(app).put(url('lg', 0)).set(auth).send({ variantKey: 'k', base: LG, ops }).expect(200);
    const res = await request(app).post(`${url('lg', 0)}/check`).set(auth).send({ state: 'SN' }).expect(200);
    const f = res.body.findings as { code: string; category: string; severity: string; ids: string[]; unit?: number; fromEdit?: boolean }[];
    expect(f.find((x) => x.code === 'FENSTER-GALERIE')).toMatchObject({ ids: ['f8'], category: 'design', severity: 'warning', fromEdit: true });
    expect(f.find((x) => x.code === 'RAUM-RETTUNGSFENSTER')).toMatchObject({ ids: ['r5'], category: 'law', severity: 'error', unit: 1, fromEdit: true });
    // ohne Operationen: keine Fassadenbefunde
    const none = await request(app).post(`${url('lg', 0)}/check`).set(auth).send({ ops: [], state: 'SN' }).expect(200);
    expect((none.body.findings as { code: string }[]).filter((x) => x.code === 'FENSTER-GALERIE' || x.code === 'RAUM-RETTUNGSFENSTER')).toEqual([]);
  });

  it('Server-Ergebnis ist maßgeblich (Dok. 57 E4): abweichende Variante des Browsers wird gemeldet, ohne Variante die gespeicherten Operationen', async () => {
    const auth = await token();
    await request(app).put(url()).set(auth).send({ variantKey: 'k', base: load(), ops: [{ op: 'furniture.remove', id: wcOfFirstUnit() }] }).expect(200);
    const wc = (b: { findings: { code: string }[] }) => b.findings.filter((f) => f.code === 'LBO-WC').length;
    // der Browser behauptet, das WC stehe noch (unbearbeitete Variante): geprüft wird trotzdem ohne WC
    const lie = await request(app).post(`${url()}/check`).set(auth).send({ variant: (({ units, model }) => ({ units, model }))(load()) }).expect(200);
    expect(wc(lie.body)).toBe(1);
    expect(lie.body.recalculated.source).toBe('server');
    expect(lie.body.recalculated.mismatches).toBeGreaterThan(0);
    expect(lie.body.recalculated.diffs.join(' ')).toMatch(/Möbel/);
    // ohne Variante: nur die gespeicherten Operationen
    const plain = await request(app).post(`${url()}/check`).set(auth).send({}).expect(200);
    expect(wc(plain.body)).toBe(1);
    expect(plain.body.recalculated).toEqual({ source: 'server', skipped: 0, ms: expect.any(Number) });
    // Operationen im Rumpf (Stand im Browser, noch nicht gespeichert): ohne Operationen kein Befund aus der Bearbeitung
    const none = await request(app).post(`${url()}/check`).set(auth).send({ ops: [] }).expect(200);
    expect(wc(none.body)).toBe(0);
    await request(app).post(`${url()}/check`).set(auth).send({ ops: [{ op: 'nope' }] }).expect(400);
  });

  it('Prüfmodus barrierefrei über den Rumpf; unbekannter Modus 400', async () => {
    const auth = await token();
    const std = await request(app).post(`${url('b9', 4)}/check`).set(auth).send({ variant: edited() }).expect(200);
    const bf = await request(app).post(`${url('b9', 4)}/check`).set(auth).send({ variant: edited(), clearanceMode: 'BF' }).expect(200);
    const n = (b: { findings: { rule: string }[] }) => b.findings.filter((f) => f.rule.startsWith('MOEBEL-')).length;
    expect(n(bf.body)).toBeGreaterThan(n(std.body));
    await request(app).post(`${url('b9', 4)}/check`).set(auth).send({ variant: edited(), clearanceMode: 'XL' }).expect(400);
  });

  it('ohne gespeicherte Bearbeitung: Prüfung ohne Vergleich; Land wählbar, Vorgabe Sachsen', async () => {
    const auth = await token();
    const res = await request(app).post(`${url('b9', 3)}/check`).set(auth).send({ variant: edited() }).expect(200);
    expect(res.body.base).toBeNull();
    expect(res.body.findings.find((f: { code: string }) => f.code === 'LBO-WC').ref).toContain('SächsBO');
    const by = await request(app).post(`${url('b9', 3)}/check`).set(auth).send({ variant: edited(), state: 'BY' }).expect(200);
    expect(by.body.findings.find((f: { code: string }) => f.code === 'LBO-WC').ref).toContain('BayBO');
  });

  it('Umfang begrenzt: zu viele Räume → 413', async () => {
    const auth = await token();
    const v = edited();
    const room = v.units[0]!.rooms[0]!;
    // je Wohnung ≤ 200 Räume (Schema); insgesamt 6 × 150 = 900 > 600
    for (const u of v.units) u.rooms = Array.from({ length: 150 }, () => room);
    const r = await request(app).post(`${url()}/check`).set(auth).send({ variant: v });
    expect(r.status, JSON.stringify(r.body)).toBe(413);
  });

  it('Rechte und Eingaben: ohne Anmeldung 401, fremd abgewiesen, falscher Rumpf 400, fremde Variante 404', async () => {
    await request(app).post(`${url()}/check`).send({ variant: edited() }).expect(401);
    const stranger = await token('fremd-check@plotra.local');
    const s = await request(app).post(`${url()}/check`).set(stranger).send({ variant: edited() });
    expect([403, 404]).toContain(s.status);
    const auth = await token();
    await request(app).post(`${url()}/check`).set(auth).send({}).expect(400);
    await request(app).post(`${url()}/check`).set(auth).send({ variant: { units: [], model: [] } }).expect(400);
    await request(app).post(`${url()}/check`).set(auth).send({ variant: edited(), state: 'XX' }).expect(400);
    await request(app).post(`${url()}/check`).set(auth).send({ variant: { ...edited(), units: [{ index: 1, unitType: '1Zi', polygon: [{ x: 'a', y: 0 }], rooms: [] }] } }).expect(400);
    await request(app).post(`${url('b1', 0, objectId())}/check`).set(auth).send({ variant: edited() }).expect(404);
  });

  it('Größenlimit wie bei der Ausgangsfassung (2 MB)', async () => {
    const auth = await token();
    const v = edited();
    const big = { ...v, model: [{ ...v.model[0]!, pad: 'x'.repeat(2_100_000) }] };
    const res = await request(app).post(`${url()}/check`).set(auth).send({ variant: big }).expect(400);
    expect(res.body.message).toMatch(/too large/);
  });
});
