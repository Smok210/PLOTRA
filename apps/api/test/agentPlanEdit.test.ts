/**
 * Assistent bearbeitet Grundrisse (Dok. 113): Werkzeuge get_floor_plan_detail, edit_floor_plan, revert_floor_plan_edit mit echter
 * Datenbank – Grundlage aus dem Auftrag bzw. der gespeicherten Bearbeitung, Vorschau ohne Speichern, Speichern wie der Editor
 * (Gruppen g<n>:ai…, Fassung), Ereignis an die App, Zurücknehmen, Plan-Blatt als Vorgabe, Bild.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { toolByName } from '../src/lib/agent/registry.js';
import type { ToolCtx } from '../src/lib/agent/tools.js';
import { describeActions } from '../src/lib/agent/planTools.js';
import { planContextLines } from '../src/lib/agent/agent.js';

type Obj = Record<string, any>;

const FIXTURE = JSON.parse(fs.readFileSync(new URL('../../web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as Obj;
const VARIANT = { ...FIXTURE, key: 'v-neustadt', rank: 1 };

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

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-agentplan-test-'));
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
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

beforeEach(() => {
  ctx.db.prepare('DELETE FROM floorplan_edits').run();
  events.length = 0;
});

describe('get_floor_plan_detail', () => {
  it('beschreibt den Abschnitt mit Kennungen, Himmelsrichtungen und Spielräumen; Bild auf Wunsch', async () => {
    const out = await run('get_floor_plan_detail', { building: 'Zeile', image: true });
    expect(out.building).toEqual({ id: 'b1', name: 'Zeile' });
    expect(out.variant.key).toBe('v-neustadt');
    expect(out.edited).toBe(false);
    expect(out.plan.units.map((u: Obj) => u.ref)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
    expect(out.plan.units[0].rooms[0]).toMatch(/^r1 Bad \[BAD\] 4\.49 m²/);
    expect(out.plan.walls.find((w: string) => w.startsWith('w28 '))).toMatch(/r1 Bad \| r4 Wohnen.*move -?\d/);
    expect(out.plan.axes).toMatch(/\+x points/);
    expect(typeof out.__image).toBe('string');
    expect(Buffer.from(out.__image, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });
  it('Plan-Blatt als Vorgabe: ohne Gebäude gilt der offene Abschnitt und seine Variante', async () => {
    const out = await run('get_floor_plan_detail', {}, tctx({ plan: { buildingId: 'b1', blockIndex: 0, variantKey: 'v2' } }));
    expect(out.variant.key).toBe('v2');
    await expect(run('get_floor_plan_detail', {})).rejects.toThrow(/Which building/);
  });
});

describe('edit_floor_plan', () => {
  it('Vorschau speichert nichts und meldet Vorher/Nachher', async () => {
    const out = await run('edit_floor_plan', { building: 'b1', dryRun: true, actions: [{ do: 'resize_room', room: 'W1.Bad', area: 6 }] });
    expect(out.dryRun).toBe(true);
    expect(out.actions[0]).toMatchObject({ ok: true });
    expect(out.changes.some((l: string) => /r1 Bad: 4\.49 → 6\.0\d/.test(l))).toBe(true);
    expect(row()).toBeUndefined();
    expect(events).toEqual([]);
  });

  it('speichert wie der Editor: ein Rückgängig-Schritt je Befehl, Fassung, Ereignis an die App; Folgeaufruf hängt an', async () => {
    const out = await run('edit_floor_plan', { building: 'b1', actions: [{ do: 'swap_rooms', a: 'W3.Abstellraum', b: 'W3.Bad' }, { do: 'add_door', between: ['W1.Diele', 'W1.HWR'] }] });
    expect(out.actions.map((a: Obj) => a.ok)).toEqual([true, true]);
    expect(out.saved).toMatchObject({ revision: 1 });
    const r1 = row()!;
    const ops = JSON.parse(r1.ops) as Obj[];
    expect(new Set(ops.map((o) => o.group))).toEqual(new Set(['g1:ai:roomswap', 'g2:ai']));
    expect(r1.variant_key).toBe('v-neustadt');
    expect(events).toEqual([{ evaluationId: scenarioId, buildingId: 'b1', blockIndex: 0, revision: 1 }]);
    const again = await run('edit_floor_plan', { building: 'b1', actions: [{ do: 'move_wall', wall: 'w28', distance: 0.25, towards: 'r4' }] });
    expect(again.edited).toMatchObject({ steps: ops.length, revision: 1 });
    expect(again.saved.revision).toBe(2);
    const ops2 = JSON.parse(row()!.ops) as Obj[];
    // der Befehl samt Automatik (Möbel der berührten Räume, planComplete.ts autoFinish) als ein Schritt
    const added = ops2.slice(ops.length);
    expect(added[0]).toMatchObject({ op: 'wall.move', id: 'w28', group: 'g3:ai' });
    expect(new Set(added.map((o) => o.group))).toEqual(new Set(['g3:ai']));
  });

  it('nicht greifende und mehrdeutige Befehle: Begründung, die übrigen laufen weiter', async () => {
    const out = await run('edit_floor_plan', { building: 'b1', dryRun: true, actions: [{ do: 'merge_rooms', rooms: ['W2.Bad', 'W2.HWR'] }, { do: 'set_room', room: 'W9.Bad', type: 'WC' }, { do: 'set_room', room: 'W1.Bad', label: 'Duschbad' }] });
    expect(out.actions[0]).toMatchObject({ ok: false });
    expect(out.actions[0].note).toMatch(/share no removable wall/);
    expect(out.actions[1].note).toMatch(/Apartment W9 not found/);
    expect(out.actions[2]).toMatchObject({ ok: true });
  });

  it('forUnits: derselbe Befehl in allen gleichen Wohnungen', async () => {
    const out = await run('edit_floor_plan', { building: 'b1', dryRun: true, actions: [{ do: 'set_room', room: 'Bad', label: 'Duschbad', forUnits: 'like:W2' }] });
    expect(out.actions.map((a: Obj) => a.action)).toEqual(['set_room (W1)', 'set_room (W2)', 'set_room (W3)', 'set_room (W4)', 'set_room (W5)', 'set_room (W6)']);
    expect(out.actions.every((a: Obj) => a.ok)).toBe(true);
  });

  it('Freigabekarte: Text und Vorschau mit Bild', async () => {
    const spec = toolByName('edit_floor_plan')!;
    const input = spec.schema.parse({ building: 'b1', actions: [{ do: 'resize_room', room: 'W1.Bad', area: 6 }] });
    expect(spec.describe!(input, tctx())).toBe('Grundriss ändern: W1.Bad auf 6 m²');
    const pv = await spec.preview!(input, tctx());
    expect(pv.ok).toBe(true);
    expect(String((pv as Obj).image)).toMatch(/^data:image\/webp;base64,/);
    expect(row()).toBeUndefined();
    expect(spec.readOnlyCall!(spec.schema.parse({ building: 'b1', dryRun: true, actions: [{ do: 'set_room', room: 'r1', type: 'WC' }] }))).toBe(true);
    expect(describeActions([{ do: 'move_wall', wall: 'w28', distance: 0.5, towards: 'N' }], false)).toBe('Change floor plan: move wall w28 0.5 m towards N');
  });
});

describe('revert_floor_plan_edit', () => {
  it('nimmt eigene Schritte zurück, nicht die des Nutzers; reset verwirft alles', async () => {
    await run('edit_floor_plan', { building: 'b1', actions: [{ do: 'set_room', room: 'r1', label: 'Duschbad' }, { do: 'set_room', room: 'r5', label: 'Duschbad' }] });
    const back = await run('revert_floor_plan_edit', { building: 'b1' });
    expect(back.undone).toBe(1);
    expect((JSON.parse(row()!.ops) as Obj[]).map((o) => o.id)).toEqual(['r1']);
    // Nutzer bearbeitet danach im Plan-Blatt (Operation ohne KI-Gruppe)
    const ops = [...(JSON.parse(row()!.ops) as Obj[]), { op: 'door.flip', id: 'd2', hinge: 'a' }];
    ctx.db.prepare('UPDATE floorplan_edits SET ops = ? WHERE building_id = ?').run(JSON.stringify(ops), 'b1');
    await expect(run('revert_floor_plan_edit', { building: 'b1' })).rejects.toThrow(/made by the user/);
    const reset = await run('revert_floor_plan_edit', { building: 'b1', reset: true });
    expect(reset.reset).toBe(true);
    expect(row()).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ revision: 0 });
  });
});

describe('Kontext', () => {
  it('Plan-Blatt und Auswahl als Kontextzeilen', () => {
    expect(planContextLines(null)).toEqual([]);
    expect(planContextLines({ buildingId: 'b1', blockIndex: 0, selection: [{ kind: 'room', id: 'r5', label: 'Bad, W2' }, { kind: 'wall', id: 'w28' }] })).toEqual([
      'Floor plan open in the plan sheet: building b1, section 0 (default for the floor plan tools)',
      'Selected in plan: room r5 (Bad, W2), wall w28',
    ]);
  });
});
