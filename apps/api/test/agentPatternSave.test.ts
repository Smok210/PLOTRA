/**
 * Assistent speichert eine Wohnung als Muster (Dok. 131 §7, save_unit_as_pattern): berechnete und bearbeitete Fassung, nur prüfen,
 * Vorschlag an Plotra bzw. „nur für mein Büro“, unbekannte Wohnung – mit dem Grundriss-Paket dieses Arbeitsstands (dist).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { toolByName } from '../src/lib/agent/registry.js';
import type { ToolCtx } from '../src/lib/agent/tools.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';

type Obj = Record<string, any>;

const FIXTURE = JSON.parse(fs.readFileSync(new URL('../../web/src/lib/workspace/__fixtures__/planModel-stufe3.json', import.meta.url), 'utf8')) as Obj;
const VARIANT = { ...FIXTURE, key: 'v-stufe3', rank: 1 };
const DIST = path.join(__dirname, '../../../packages/floorplan/dist/index.js');

let ctx: Ctx;
let filesDir: string;
let user: Obj;
let projectId: string;
let scenarioId: string;
const events: Obj[] = [];

const building = { id: 'b1', type: 'building', properties: { name: 'Zeile' }, footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 38, y: 0 }], width: 12 }, transformation: { rotation: 30, position: { x: 0, y: 0 } }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 38, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] } };

function tctx(over: Partial<ToolCtx> = {}): ToolCtx {
  return { ctx, user, access: { project: { id: projectId } }, evaluationId: scenarioId, lang: 'de', onPlanEdit: (e) => events.push(e), ...over } as unknown as ToolCtx;
}
const run = async (name: string, input: Obj, t = tctx()) => {
  const spec = toolByName(name)!;
  return (await spec.run(spec.schema.parse(input), t)) as Obj;
};
const row = () => ctx.db.prepare('SELECT * FROM floorplan_edits WHERE scenario_id = ? AND building_id = ?').get(scenarioId, 'b1') as Obj | undefined;

beforeAll(async () => {
  if (fs.existsSync(DIST)) setFloorplanOverride((await import(DIST)) as unknown as FloorplanModule);
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-agentpattern-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1e6 }, { seed: true });
  user = ctx.db.prepare('SELECT * FROM users LIMIT 1').get() as Obj;
  projectId = (ctx.db.prepare('SELECT id FROM projects WHERE creator_id = ? LIMIT 1').get(user.id) as { id: string }).id;
  scenarioId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
  ctx.db.prepare('UPDATE evaluations SET plotra_objects = ? WHERE id = ?').run(JSON.stringify([building]), scenarioId);
  const job = { id: 'j1', userId: user.id, projectId, buildingId: 'b1', status: 'done', createdAt: new Date().toISOString() };
  (ctx as { floorplans: unknown }).floorplans = {
    dispose: () => undefined,
    latestFor: (u: string, p: string, b: string) => (u === user.id && p === projectId && b === 'b1' ? job : undefined),
    view: () => ({ ...job, settings: { state: 'SN' }, generatorVersion: 'gen-1', blocks: [{ blockIndex: 0, status: 'done', plan: { variants: [VARIANT, { ...VARIANT, key: 'v2', rank: 2 }] } }] }),
  };
});

afterAll(() => {
  setFloorplanOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

beforeEach(() => {
  ctx.db.prepare('DELETE FROM floorplan_edits').run();
  events.length = 0;
});

describe.skipIf(!fs.existsSync(DIST))('save_unit_as_pattern', () => {
  const patterns = () => ctx.db.prepare("SELECT id, review, status, label_de, source FROM unit_patterns WHERE id LIKE 'MU-%'").all() as Obj[];

  it('nur prüfen: Nachbau und Probefelder, nichts gespeichert; unbekannte Wohnung mit Liste', async () => {
    const outs: Obj[] = [];
    for (const u of ['W1', 'W2', 'W3', 'W4']) outs.push(await run('save_unit_as_pattern', { building: 'Zeile', unit: u, label: 'Prüfung aus dem Chat', dryRun: true }));
    const good = outs.filter((o) => o.ok);
    expect(good.length).toBeGreaterThan(0);
    expect(good[0]).toMatchObject({ saved: false, check: { reproduced: true }, edited: false });
    expect(good[0]!.pattern.id).toMatch(/^MU-/);
    for (const o of outs.filter((x) => !x.ok)) expect(o.errors.length).toBeGreaterThan(0);
    expect(patterns()).toEqual([]);
    await expect(run('save_unit_as_pattern', { building: 'Zeile', unit: 'W42', label: 'Prüfung aus dem Chat' })).rejects.toThrow(/W42 not found; apartments: W1, W2, W3, W4/);
    await expect(run('save_unit_as_pattern', { building: 'Zeile', unit: 'W1', label: 'kurz' })).rejects.toThrow();
  });

  it('bearbeitete Wohnung: Nachbau scheitert → Grund, nichts gespeichert; gelingt er → Vorschlag an Plotra, nur für das Büro ohne Prüfung', async () => {
    // Bad vergrößern: in dieser Fassung (älterer Generatorstand) lässt sich die Wohnung danach nicht mehr nachbauen
    await run('edit_floor_plan', { building: 'b1', actions: [{ do: 'resize_room', room: 'W4.Bad', area: 5.5 }] });
    expect(row()).toBeTruthy();
    const bad = await run('save_unit_as_pattern', { building: 'Zeile', unit: 'W4', label: '2 Zi mit größerem Bad' });
    expect(bad).toMatchObject({ ok: false, saved: false, unit: 'W4' });
    expect(bad.errors[0]).toMatch(/nicht wieder erzeugen|weicht/);
    expect(patterns()).toEqual([]);
    // zurück und nur umbenennen: die Bearbeitung wird nachgerechnet und als Vorher/Nachher gelesen
    await run('revert_floor_plan_edit', { building: 'b1', reset: true });
    await run('edit_floor_plan', { building: 'b1', actions: [{ do: 'set_room', room: 'W4.Abstellraum', label: 'Vorrat' }] });
    expect(row()).toBeTruthy();
    const out = await run('save_unit_as_pattern', { building: 'Zeile', unit: 'W4', label: '2 Zi mit Vorratsraum' });
    expect(out.errors ?? []).toEqual([]);
    expect(out).toMatchObject({ ok: true, saved: true, edited: { steps: expect.any(Number) }, pattern: { status: 'draft', review: 'pending' }, check: { reproduced: true } });
    const p = patterns().find((x) => x.id === out.pattern.id)!;
    expect(p).toMatchObject({ review: 'pending', label_de: '2 Zi mit Vorratsraum' });
    expect(Object.keys(JSON.parse(p.source).request)).toEqual(expect.arrayContaining(['after', 'before', 'field', 'label_de', 'state']));
    const only = await run('save_unit_as_pattern', { building: 'Zeile', unit: 'W4', label: '2 Zi nur für das Büro', onlyOffice: true, tolerance: 'weit' });
    expect(only.ok).toBe(true);
    expect(patterns().find((x) => x.id === only.pattern.id)!.review).toBeNull();
  });

  it('Freigabekarte beschreibt die Aktion', () => {
    const spec = toolByName('save_unit_as_pattern')!;
    expect(spec.kind).toBe('write');
    expect(spec.describe!(spec.schema.parse({ unit: '3', label: '3 Zi Abstell am Flurende', onlyOffice: true }), tctx())).toBe('Wohnung W3 als Muster „3 Zi Abstell am Flurende“ in der Grundrissbibliothek speichern (nur für das Büro)');
    expect(spec.readOnlyCall!(spec.schema.parse({ unit: 'W1', label: 'nur prüfen bitte', dryRun: true }))).toBe(true);
  });
});
