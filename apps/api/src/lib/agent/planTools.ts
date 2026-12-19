/**
 * Assistent bearbeitet Grundrisse (Dok. 113, K1/K2/K4).
 *
 * - get_floor_plan_detail: ein Abschnitt als Text (Wohnungen W1…, Räume, Wände, Türen, Fenster mit Kennungen, Himmelsrichtungen,
 *   Spielräume, Befunde), auf Wunsch mit Planbild.
 * - edit_floor_plan: Befehle in Nutzersprache (Räume tauschen, Raum vergrößern, Wand verschieben, zusammenlegen, teilen, Türen, Fenster)
 *   bzw. jede Operation des Editors; dryRun = Vorschau ohne Speichern. Gespeichert wird wie im Editor (lib/planEditSave.ts): nachrechnen,
 *   Fassung prüfen, lernen; die App lädt die Bearbeitung neu. Jeder Befehl ist ein Rückgängig-Schritt im Plan-Blatt.
 * - revert_floor_plan_edit: letzte Schritte des Assistenten zurücknehmen bzw. die Bearbeitung ganz verwerfen.
 *
 * Grundlage je Abschnitt: die gespeicherte Bearbeitung (eingefrorene Ausgangsfassung + Operationen) oder – noch unbearbeitet – die
 * berechnete Variante aus dem jüngsten Auftrag beim Grundriss-Dienst (im Plan-Blatt gezeigte Variante, sonst Rang 1).
 * Die Rechnung läuft im Rechenprozess (lib/planReplay.ts runAgentPlan), nie im Hauptthread.
 */
import { z } from 'zod';
import type { AgentRunOutput, FpVariant, PlanActionWithScope, PlanOp } from '@plotra/planedit';
import { HttpError } from '../errors.js';
import { parsePlanEditBody } from '../planEdits.js';
import { loadPlanEditRow, parseOps, savePlanEditCore, type PlanEditKey } from '../planEditSave.js';
import { parseBase, runAgentPlan } from '../planReplay.js';
import { buildingsOf, nameOf, plannable } from './floorPlanTools.js';
import { renderPlanPng } from './planImage.js';
import { currentEvaluation, de, ToolError, type ToolCtx, type ToolSpec } from './tools.js';
import { loadFloorplan } from '../floorplans.js';
import { officeOf } from '../learning.js';
import { planPatternView, savePlanPattern } from '../unitPatterns.js';

type Obj = Record<string, any>;

/** höchstens so viele Befehle je Aufruf */
const MAX_ACTIONS = 24;

/* ---------------- Ziel: Gebäude, Abschnitt, Grundlage ---------------- */

interface PlanTarget {
  key: PlanEditKey;
  building: Obj;
  name: string;
  rotationDeg: number;
  base: FpVariant;
  ops: PlanOp[];
  revision: number | null;
  variantKey: string;
  variantRank: number | null;
  generatorVersion: string | null;
  /** Grundlage ist eine gespeicherte Bearbeitung */
  stored: boolean;
  state: string | null;
  /** der Baukörper hat sich nach der Berechnung geändert */
  outdated?: boolean;
}

const sectionsOf = (b: Obj): number => (b.detailing?.type === 'detailed' ? (b.detailing.blocks ?? []).length : 1);

function resolveTarget(t: ToolCtx, building: string | undefined, section: number | undefined, variantKey: string | undefined): PlanTarget {
  const ev = currentEvaluation(t);
  const ctxPlan = t.plan ?? null;
  const bRef = building ?? ctxPlan?.buildingId;
  if (!bRef) throw new ToolError('Which building? Pass building (id or name from get_scenario), or the user opens its floor plan in the app.');
  const b = buildingsOf(t, [bRef]).picked[0]!;
  if (!plannable(b)) throw new ToolError(`${nameOf(b)} has no detailed floor plans (only detailed buildings with sections and fan point houses have them).`);
  const n = sectionsOf(b);
  let blockIndex = section ?? (ctxPlan && ctxPlan.buildingId === b.id ? ctxPlan.blockIndex : undefined);
  if (blockIndex === undefined) {
    if (n <= 1) blockIndex = 0;
    else throw new ToolError(`${nameOf(b)} has ${n} sections (0…${n - 1}) – pass section. get_floor_plans lists them.`);
  }
  if (blockIndex < 0 || blockIndex >= Math.max(1, n)) throw new ToolError(`${nameOf(b)} has sections 0…${Math.max(1, n) - 1}.`);
  const key: PlanEditKey = { projectId: t.access.project.id, scenarioId: ev.id, buildingId: b.id, blockIndex };
  const rotationDeg = Number(b.transformation?.rotation ?? 0) || 0;
  const svc = t.ctx.floorplans;
  const job = svc?.latestFor(t.user.id, t.access.project.id, b.id);
  const view = job ? (svc!.view(job) as Obj) : null;
  const state = (view?.settings?.state as string | undefined) ?? null;
  const row = loadPlanEditRow(t.ctx, key);
  if (row) {
    const base = parseBase(row.base);
    if (!base) throw new ToolError('The stored floor plan of this section is damaged – the user can reset the edit in the plan sheet.');
    if (variantKey && variantKey !== row.variant_key) throw new ToolError(`This section is already edited on variant ${row.variant_key}; another variant needs the edit reset first (revert_floor_plan_edit reset).`);
    return { key, building: b, name: nameOf(b), rotationDeg, base, ops: parseOps(row.ops), revision: row.revision, variantKey: row.variant_key, variantRank: base.rank ?? null, generatorVersion: row.generator_version, stored: true, state };
  }
  if (!view) throw new ToolError(`No floor plans of ${nameOf(b)} in this session – calculate them first (start_floor_plans; cached plans are free), then call this again.`);
  if (view.status === 'queued' || view.status === 'running') throw new ToolError(`The floor plans of ${nameOf(b)} are still being calculated – wait with get_floor_plans (waitSeconds), then call this again.`);
  const block = ((view.blocks ?? []) as Obj[]).find((x) => x.blockIndex === blockIndex);
  const variants = ((block?.plan?.variants ?? []) as FpVariant[]);
  if (!variants.length) throw new ToolError(`Section ${blockIndex} of ${nameOf(b)} has no floor plan${block?.reason ? ` (${block.reason})` : ''}.`);
  const want = variantKey ?? (ctxPlan && ctxPlan.buildingId === b.id && ctxPlan.blockIndex === blockIndex ? ctxPlan.variantKey : undefined);
  const v = (want ? variants.find((x) => x.key === want) : undefined) ?? variants[0]!;
  if (variantKey && v.key !== variantKey) throw new ToolError(`Variant ${variantKey} not found; variants: ${variants.map((x) => `${x.key} (rank ${x.rank})`).join(', ')}.`);
  return { key, building: b, name: nameOf(b), rotationDeg, base: v, ops: [], revision: null, variantKey: v.key, variantRank: v.rank ?? null, generatorVersion: (view.generatorVersion as string | null) ?? null, stored: false, state };
}

const headOf = (tg: PlanTarget) => ({
  building: { id: tg.building.id, name: tg.name },
  section: tg.key.blockIndex,
  variant: { key: tg.variantKey, rank: tg.variantRank },
  edited: tg.stored ? { steps: tg.ops.length, revision: tg.revision } : false,
});

/** Bild als Teil des Werkzeugergebnisses (agent.ts setzt es als Bildblock, das Modell sieht es) */
export const IMAGE_FIELD = '__image';

function imageOf(tg: PlanTarget, out: AgentRunOutput, highlight: string[], format: 'png' | 'webp' = 'png'): string | null {
  if (!out.render) return null;
  try {
    const after = { parts: out.render.parts, units: out.render.units, rotationDeg: tg.rotationDeg, highlight };
    const before = out.render.before ? { parts: out.render.before.parts, units: out.render.before.units, rotationDeg: tg.rotationDeg } : undefined;
    return renderPlanPng(after, before, format);
  } catch (err) {
    console.warn('[api] agent: plan image failed', err);
    return null;
  }
}

/* ---------------- get_floor_plan_detail ---------------- */

const targetProps = {
  building: { type: 'string', description: 'Building id or name. Omit for the floor plan open in the app.' },
  section: { type: 'integer', minimum: 0, description: 'Section (block) index. Omit for the open one or a single-section building.' },
  variantKey: { type: 'string', description: 'Floor plan variant key; omit for the edited one, else the one shown in the app, else rank 1.' },
} as const;
const targetSchema = { building: z.string().min(1).max(100).optional(), section: z.number().int().min(0).max(999).optional(), variantKey: z.string().min(1).max(200).optional() };

const detailInput = z.object({ ...targetSchema, furniture: z.boolean().optional(), geometry: z.boolean().optional(), image: z.boolean().optional() }).strict();

const getDetail: ToolSpec<typeof detailInput> = {
  name: 'get_floor_plan_detail',
  kind: 'read',
  description:
    'Read one floor plan section in detail before changing it: apartments W1… with their rooms (room ids r…, name, type, area, clear width×length, facade directions, windows, doors, neighbours), editable walls (ids w…, the rooms on both sides, direction, how far each can move and which way + points, removable), doors (d…), windows (f…), optional furniture (m…) and geometry (model-frame coordinates for free operations), and the current rule findings. image = true adds a north-up picture of the plan with all ids – use it when the layout matters (where rooms lie, what is next to what). The ids are stable across edits but internal: the user does NOT see wall, door or window ids in the app – the plan sheet only shows the selected apartment as W2 and a selected room as R 2.1 (apartment.room, listed per room as "number R 2.1"). Users describe walls in words ("the wall between kitchen and bath", "the north wall of the living room in W2"): work out which wall they mean from this description yourself, never ask them for a wall id, and talk to them in room names, apartment numbers and R numbers. Works on the edited state when the section was edited.',
  input_schema: {
    type: 'object',
    properties: {
      ...targetProps,
      furniture: { type: 'boolean', description: 'List furniture too.' },
      geometry: { type: 'boolean', description: 'Add model-frame coordinates (room points, wall ends) – only for wall.draw / node.move operations.' },
      image: { type: 'boolean', description: 'Add a picture of the plan with all ids.' },
    },
    additionalProperties: false,
  },
  schema: detailInput,
  async run(i, t) {
    const tg = resolveTarget(t, i.building, i.section, i.variantKey);
    const out = await runAgentPlan({ base: tg.base, ops: tg.ops, rotationDeg: tg.rotationDeg, state: tg.state, describe: true, furniture: i.furniture, geometry: i.geometry, render: !!i.image });
    if (!out.ok) throw new ToolError(out.reason ?? 'The floor plan cannot be read.');
    const img = i.image ? imageOf(tg, out, []) : null;
    return {
      ...headOf(tg),
      ...(out.skippedBefore ? { note: `${out.skippedBefore} stored step(s) of the edit do not apply on this plan.` } : {}),
      plan: out.description,
      ...(img ? { [IMAGE_FIELD]: img } : {}),
    };
  },
};

/* ---------------- edit_floor_plan ---------------- */

const roomRef = z.string().min(1).max(80);
const scope = { forUnits: z.union([z.array(z.string().min(1).max(10)).max(60), z.string().min(1).max(40)]).optional() };
const actionSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('swap_rooms'), a: roomRef, b: roomRef, force: z.boolean().optional(), ...scope }).strict(),
  z.object({ do: z.literal('move_room'), room: roomRef, into: roomRef.optional(), option: z.number().int().min(0).max(50).optional(), ...scope }).strict(),
  z.object({ do: z.literal('resize_room'), room: roomRef, area: z.number().positive().max(500).optional(), by: z.number().min(-200).max(200).optional(), side: z.string().max(40).optional(), ...scope }).strict(),
  z.object({ do: z.literal('move_wall'), wall: z.string().min(1).max(80), delta: z.number().min(-20).max(20).optional(), distance: z.number().min(0).max(20).optional(), towards: z.string().max(80).optional(), push: z.boolean().optional(), line: z.boolean().optional() }).strict(),
  z.object({ do: z.literal('merge_rooms'), rooms: z.array(roomRef).min(2).max(8), type: z.string().max(40).optional(), label: z.string().max(60).optional(), ...scope }).strict(),
  z.object({ do: z.literal('remove_room'), room: roomRef, into: roomRef.optional(), ...scope }).strict(),
  z.object({ do: z.literal('split_room'), room: roomRef, direction: z.string().max(20).optional(), share: z.number().min(0.05).max(0.95).optional(), newArea: z.number().positive().max(200).optional(), side: z.string().max(20).optional(), at: z.tuple([z.number(), z.number()]).optional(), type: z.string().max(40).optional(), label: z.string().max(60).optional(), door: z.boolean().optional(), ...scope }).strict(),
  z.object({ do: z.literal('set_room'), room: roomRef, type: z.string().max(40).optional(), label: z.string().max(60).optional(), ...scope }).strict(),
  z.object({ do: z.literal('add_door'), between: z.tuple([roomRef, roomRef]), width: z.number().min(0.6).max(2.5).optional(), ...scope }).strict(),
  z.object({ do: z.literal('add_window'), room: roomRef, facade: z.string().max(20).optional(), width: z.number().min(0.5).max(4).optional(), frenchDoor: z.boolean().optional(), ...scope }).strict(),
  z.object({ do: z.literal('op'), op: z.record(z.string(), z.unknown()) }).strict(),
]);
const editInput = z.object({ ...targetSchema, actions: z.array(actionSchema).min(1).max(MAX_ACTIONS), dryRun: z.boolean().optional(), image: z.boolean().optional() }).strict();

const ACTION_DOC = [
  'swap_rooms {a, b, force?}: two rooms of one apartment swap use and name (walls stay, furniture moves along); refused if one misses the other type\'s minimum size unless force.',
  'move_room {room, into?, option?}: cut a room of the same size out of another room of the apartment (into) – its old area goes to a neighbour. Without option and several spots, the result lists options to choose from (ask the user when it matters).',
  'resize_room {room, area | by, side?}: bring a room to a target area (m²) or by ± m² by moving one of its walls (side = compass direction or wall id; neighbours give or take the area, walls ahead are pushed along).',
  'move_wall {wall, delta | distance+towards, push?, line?}: move an inner or party wall (party wall = apartment boundary – changes apartment sizes) or a core wall (moves the stair core). towards = compass (N, SE …) or a room id. push (default true) pushes walls ahead along.',
  'merge_rooms {rooms[], type?, label?}: join neighbouring rooms of one apartment (the larger keeps its id).',
  'remove_room {room, into?}: remove a room – its area goes to a neighbour (not into a bathroom if avoidable).',
  'split_room {room, direction?, share? | newArea?, side?, at?, type?, label?, door?}: divide a room with a new wall running direction (N-S, E-W …); the new part (type/label) gets share of the room or newArea m² on side (compass); door default true.',
  'set_room {room, type?, label?}: change use/name (types: WOHNEN, WOHNKUECHE, KUECHE, ESSEN, SCHLAFEN, ZIMMER, BAD, WC, DIELE, FLUR, ABSTELL, HWR – German or English words work).',
  'add_door {between: [room, room], width?}: inner door in their shared wall (default 0.885 m).',
  'add_window {room, facade?, width?, frenchDoor?}: window in an outer wall of the room.',
  'op {op}: any editor operation directly (full access) – door.move/flip/set/remove/rehost, window.move/resize/set/remove, furniture.move/swap/add/remove, wall.add/draw/split/trim/remove, node(s).move, core.move, room.set … with the fields of the operation; ids of new parts may be omitted.',
].join('\n');

const editTool: ToolSpec<typeof editInput> = {
  name: 'edit_floor_plan',
  kind: 'write',
  readOnlyCall: (i) => !!i.dryRun,
  description:
    `Change a detailed floor plan section exactly like the plan editor in the app (the user can undo every action there with ⌘Z). Read the section with get_floor_plan_detail first and refer to rooms by id (r5) or apartment + room (W2.Bad, W2.Zimmer#2), to walls by id (w28) or by description: the two rooms they separate (r1|r4, W2.Bad|W2.Küche, R 2.1|R 2.3), a room and outside (W2.Wohnen|outside) or a room and its side (W2.Wohnen N, "north wall of R 2.1"). Rooms may also be given by their number R 2.1. Actions run in order, each on the result of the previous; an action that does not work is skipped with the reason and the others still run. forUnits on room actions applies the action to several apartments, with the room given by name/type only: a list ["W1","W3"], "all", "like:W2" (same type and rooms as W2) or "2Zi". dryRun = preview without saving (allowed in every chat mode) – only needed when the user asks for a preview; otherwise apply directly and fix new findings with further calls. Every applied action is completed automatically like in the editor (door, window area, standard furniture of touched rooms, unfitting furniture removed, furniture with clearance findings rearranged). image = true adds a before/after picture. The result lists per action what happened, the room and apartment changes, and new or resolved findings.\nActions:\n${ACTION_DOC}`,
  input_schema: {
    type: 'object',
    properties: {
      ...targetProps,
      actions: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_ACTIONS,
        items: {
          type: 'object',
          properties: {
            do: { type: 'string', enum: ['swap_rooms', 'move_room', 'resize_room', 'move_wall', 'merge_rooms', 'remove_room', 'split_room', 'set_room', 'add_door', 'add_window', 'op'] },
            room: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' }, into: { type: 'string' }, rooms: { type: 'array', items: { type: 'string' } },
            between: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 },
            wall: { type: 'string' }, delta: { type: 'number' }, distance: { type: 'number' }, towards: { type: 'string' }, push: { type: 'boolean' }, line: { type: 'boolean' },
            area: { type: 'number' }, by: { type: 'number' }, side: { type: 'string' }, option: { type: 'integer' }, force: { type: 'boolean' },
            direction: { type: 'string' }, share: { type: 'number' }, newArea: { type: 'number' }, at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            type: { type: 'string' }, label: { type: 'string' }, door: { type: 'boolean' }, width: { type: 'number' }, facade: { type: 'string' }, frenchDoor: { type: 'boolean' },
            forUnits: { anyOf: [{ type: 'array', items: { type: 'string' } }, { type: 'string' }] },
            op: { type: 'object', description: 'Editor operation for do = op, e.g. {"op":"door.flip","id":"d3","hinge":"b"}.' },
          },
          required: ['do'],
        },
      },
      dryRun: { type: 'boolean', description: 'Preview only – nothing is saved.' },
      image: { type: 'boolean', description: 'Add a before/after picture.' },
    },
    required: ['actions'],
    additionalProperties: false,
  },
  schema: editInput,
  describe: (i, t) => describeActions(i.actions as PlanActionWithScope[], de(t)),
  async preview(i, t) {
    try {
      const r = (await runEdit({ ...i, dryRun: true, image: true }, t, 'webp')) as Obj;
      const ok = (r.actions as Obj[]).some((a) => a.ok);
      const failed = (r.actions as Obj[]).filter((a) => !a.ok).map((a) => `${a.action}: ${a.note}`);
      return {
        ok,
        summary: ok ? (r.changes as string[]).slice(0, 3).join('; ') || 'No visible change.' : failed.join(' '),
        lines: [...(r.changes as string[]).slice(0, 10), ...failed.slice(0, 4).map((x) => `✗ ${x}`)],
        findings: (r.newFindings as string[]).slice(0, 4),
        ...(r[IMAGE_FIELD] ? { image: `data:image/webp;base64,${r[IMAGE_FIELD]}` } : {}),
      };
    } catch (err) {
      return { ok: false, summary: err instanceof ToolError ? err.message : 'The preview failed.' };
    }
  },
  run: (i, t) => runEdit(i, t),
};

async function runEdit(i: z.infer<typeof editInput>, t: ToolCtx, imageFormat: 'png' | 'webp' = 'png'): Promise<unknown> {
  if (t.draft) throw new ToolError('Floor plans cannot be edited inside a script. Call edit_floor_plan after the script.');
  for (let attempt = 0; attempt < 2; attempt++) {
    const tg = resolveTarget(t, i.building, i.section, i.variantKey);
    const out = await runAgentPlan({ base: tg.base, ops: tg.ops, actions: i.actions as PlanActionWithScope[], rotationDeg: tg.rotationDeg, state: tg.state, describe: true, render: !!i.image });
    if (!out.ok) throw new ToolError(out.reason ?? 'The floor plan cannot be edited.');
    const touched = touchedUnits(out);
    const result: Obj = {
      ...headOf(tg),
      ...(i.dryRun ? { dryRun: true } : {}),
      actions: out.outcomes,
      changes: out.summary?.lines ?? [],
      apartments: out.summary?.units ?? [],
      newFindings: out.summary?.newIssues ?? [],
      resolvedFindings: out.summary?.resolvedIssues ?? [],
      // Räume der berührten Wohnungen nach der Änderung (neue Kennungen, Flächen) – für weitere Schritte ohne neues Lesen
      after: touched.size ? out.description?.units.filter((u) => touched.has(u.ref)) : undefined,
    };
    const img = i.image ? imageOf(tg, out, highlightOf(out), imageFormat) : null;
    if (img) result[IMAGE_FIELD] = img;
    if (!out.newOps.length) {
      result.note = 'Nothing was changed.';
      return result;
    }
    if (i.dryRun) {
      result.note = 'Preview only – call again without dryRun to apply.';
      return result;
    }
    const body = parsePlanEditBody({
      variantKey: tg.variantKey,
      generatorVersion: tg.generatorVersion,
      ...(tg.stored ? { ifRevision: tg.revision } : { base: tg.base }),
      ops: [...tg.ops, ...out.newOps],
    });
    try {
      const saved = await savePlanEditCore(t.ctx, t.user, tg.key, body, { state: tg.state, source: 'agent' });
      result.saved = { revision: saved.edit.revision, steps: saved.edit.ops.length };
      t.onPlanEdit?.({ evaluationId: tg.key.scenarioId, buildingId: tg.key.buildingId, blockIndex: tg.key.blockIndex, revision: saved.edit.revision });
      return result;
    } catch (err) {
      if (err instanceof HttpError && err.status === 409 && attempt === 0) continue; // inzwischen gespeichert (Editor im Browser): neu lesen, einmal wiederholen
      if (err instanceof HttpError) throw new ToolError(`Saving failed: ${err.message}`);
      throw err;
    }
  }
  throw new ToolError('The floor plan was changed in the meantime (probably in the plan sheet). Read it again and repeat.');
}

/** Wohnungen, die ein Ergebnis berührt (aus den Zeilen und den Befehlen) */
function touchedUnits(out: AgentRunOutput): Set<string> {
  const s = new Set<string>();
  for (const l of out.summary?.lines ?? []) for (const m of l.matchAll(/\bW(\d+)\b/g)) s.add(`W${m[1]}`);
  for (const u of out.summary?.units ?? []) s.add(u.ref);
  for (const o of out.outcomes) for (const m of `${o.action} ${o.note}`.matchAll(/\bW(\d+)\b/g)) s.add(`W${m[1]}`);
  // Raumkennungen in den Ergebnissen → ihre Wohnung
  const ids = new Set<string>();
  for (const o of out.outcomes) for (const m of o.note.matchAll(/\b(r\d+|ai\w+\.r)\b/g)) ids.add(m[1]!);
  for (const u of out.description?.units ?? []) if (u.rooms.some((r) => ids.has(r.split(' ')[0]!))) s.add(u.ref);
  return s;
}
/** geänderte Räume für das Bild */
function highlightOf(out: AgentRunOutput): string[] {
  const ids = new Set<string>();
  for (const l of out.summary?.lines ?? []) for (const m of l.matchAll(/\b(r[\w.~-]+|ai\w+\.r)\b/g)) ids.add(m[1]!);
  return [...ids];
}

/** Text der Freigabekarte */
export function describeActions(actions: readonly PlanActionWithScope[], german: boolean): string {
  const one = (a: PlanActionWithScope): string => {
    const x = a as Obj;
    const scopeTxt = x.forUnits ? (german ? ` (in ${Array.isArray(x.forUnits) ? x.forUnits.join(', ') : x.forUnits})` : ` (in ${Array.isArray(x.forUnits) ? x.forUnits.join(', ') : x.forUnits})`) : '';
    const g = german;
    switch (a.do) {
      case 'swap_rooms': return (g ? `${x.a} und ${x.b} tauschen` : `swap ${x.a} and ${x.b}`) + scopeTxt;
      case 'move_room': return (g ? `${x.room} versetzen${x.into ? ` in ${x.into}` : ''}` : `move ${x.room}${x.into ? ` into ${x.into}` : ''}`) + scopeTxt;
      case 'resize_room': return (g ? `${x.room} auf ${x.area ?? `${x.by > 0 ? '+' : ''}${x.by}`} m²` : `${x.room} to ${x.area ?? `${x.by > 0 ? '+' : ''}${x.by}`} m²`) + scopeTxt;
      case 'move_wall': return g ? `Wand ${x.wall} ${x.distance ?? Math.abs(x.delta ?? 0)} m${x.towards ? ` nach ${x.towards}` : ''} verschieben` : `move wall ${x.wall} ${x.distance ?? Math.abs(x.delta ?? 0)} m${x.towards ? ` towards ${x.towards}` : ''}`;
      case 'merge_rooms': return (g ? `${(x.rooms as string[]).join(' + ')} zusammenlegen` : `join ${(x.rooms as string[]).join(' + ')}`) + scopeTxt;
      case 'remove_room': return (g ? `${x.room} entfernen` : `remove ${x.room}`) + scopeTxt;
      case 'split_room': return (g ? `${x.room} teilen${x.type || x.label ? ` (${x.label ?? x.type})` : ''}` : `split ${x.room}${x.type || x.label ? ` (${x.label ?? x.type})` : ''}`) + scopeTxt;
      case 'set_room': return (g ? `${x.room} → ${x.label ?? x.type}` : `${x.room} → ${x.label ?? x.type}`) + scopeTxt;
      case 'add_door': return (g ? `Tür zwischen ${x.between[0]} und ${x.between[1]}` : `door between ${x.between[0]} and ${x.between[1]}`) + scopeTxt;
      case 'add_window': return (g ? `Fenster in ${x.room}${x.facade ? ` (${x.facade})` : ''}` : `window in ${x.room}${x.facade ? ` (${x.facade})` : ''}`) + scopeTxt;
      case 'op': return `${String((x.op as Obj).op)}${(x.op as Obj).id ? ` ${(x.op as Obj).id}` : ''}`;
    }
  };
  const list = actions.slice(0, 6).map(one).join('; ');
  const more = actions.length > 6 ? (german ? ` und ${actions.length - 6} weitere` : ` and ${actions.length - 6} more`) : '';
  return german ? `Grundriss ändern: ${list}${more}` : `Change floor plan: ${list}${more}`;
}

/* ---------------- revert_floor_plan_edit ---------------- */

const revertInput = z.object({ ...targetSchema, steps: z.number().int().min(1).max(50).optional(), reset: z.boolean().optional() }).strict();

const revertTool: ToolSpec<typeof revertInput> = {
  name: 'revert_floor_plan_edit',
  kind: 'write',
  description:
    'Undo changes to a floor plan section: steps = undo that many of your own last actions (default 1; only when nothing was edited by the user after them), reset = true drops the whole edit of the section (also the user\'s) and returns to the calculated plan – only when the user asks for it.',
  input_schema: {
    type: 'object',
    properties: { ...targetProps, steps: { type: 'integer', minimum: 1, maximum: 50, description: 'How many of your own last actions to undo (default 1).' }, reset: { type: 'boolean', description: 'Drop the whole edit of the section.' } },
    additionalProperties: false,
  },
  schema: revertInput,
  describe: (i, t) => (i.reset ? (de(t) ? 'Bearbeitung des Grundrisses ganz verwerfen (zurück zum berechneten Plan)' : 'Drop the whole floor plan edit (back to the calculated plan)') : de(t) ? `Letzte ${i.steps ?? 1} Änderung(en) des Assistenten am Grundriss zurücknehmen` : `Undo the assistant's last ${i.steps ?? 1} floor plan change(s)`),
  async run(i, t) {
    const tg = resolveTarget(t, i.building, i.section, i.variantKey);
    if (!tg.stored) return { ...headOf(tg), note: 'This section has no edit – nothing to undo.' };
    if (i.reset) {
      t.ctx.db.prepare('DELETE FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? AND building_id = ? AND block_index = ?').run(tg.key.projectId, tg.key.scenarioId, tg.key.buildingId, tg.key.blockIndex);
      t.onPlanEdit?.({ evaluationId: tg.key.scenarioId, buildingId: tg.key.buildingId, blockIndex: tg.key.blockIndex, revision: 0 });
      return { ...headOf(tg), reset: true, note: 'The edit was dropped; the calculated plan applies again.' };
    }
    const want = i.steps ?? 1;
    let ops = [...tg.ops];
    let undone = 0;
    while (undone < want && ops.length) {
      const g = ops[ops.length - 1]!.group;
      if (!g || !/^g\d+:ai(?::|$)/.test(g)) break;
      while (ops.length && ops[ops.length - 1]!.group === g) ops.pop();
      undone++;
    }
    if (!undone) throw new ToolError('The last change of this section was made by the user, not by you – ask the user to undo it in the plan sheet (⌘Z), or reset the whole edit if they want that.');
    if (!ops.length) {
      t.ctx.db.prepare('DELETE FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? AND building_id = ? AND block_index = ?').run(tg.key.projectId, tg.key.scenarioId, tg.key.buildingId, tg.key.blockIndex);
      t.onPlanEdit?.({ evaluationId: tg.key.scenarioId, buildingId: tg.key.buildingId, blockIndex: tg.key.blockIndex, revision: 0 });
      return { ...headOf(tg), undone, note: 'All changes undone; the calculated plan applies again.' };
    }
    const body = parsePlanEditBody({ variantKey: tg.variantKey, generatorVersion: tg.generatorVersion, ifRevision: tg.revision, ops });
    try {
      const saved = await savePlanEditCore(t.ctx, t.user, tg.key, body, { state: tg.state, source: 'agent' });
      t.onPlanEdit?.({ evaluationId: tg.key.scenarioId, buildingId: tg.key.buildingId, blockIndex: tg.key.blockIndex, revision: saved.edit.revision });
      return { ...headOf(tg), undone, ...(undone < want ? { note: `Only ${undone} of your actions were at the end of the edit; earlier ones are followed by the user's changes.` } : {}), saved: { revision: saved.edit.revision, steps: saved.edit.ops.length } };
    } catch (err) {
      if (err instanceof HttpError) throw new ToolError(`Undo failed: ${err.message}`);
      throw err;
    }
  },
};

/* ---------------- save_unit_as_pattern (Dok. 131 §7) ---------------- */

const patternInput = z
  .object({
    ...targetSchema,
    unit: z.string().regex(/^W?\d{1,3}$/i),
    label: z.string().trim().min(10).max(120),
    onlyOffice: z.boolean().optional(),
    tolerance: z.enum(['eng', 'normal', 'weit']).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

const unitNo = (u: string) => Number(u.replace(/^W/i, ''));

const savePatternTool: ToolSpec<typeof patternInput> = {
  name: 'save_unit_as_pattern',
  kind: 'write',
  readOnlyCall: (i) => !!i.dryRun,
  description:
    'Save one apartment of a (possibly edited) floor plan section as a pattern of the office floor plan library, exactly like "Save apartment as pattern" in the plan sheet: Plotra reads the layout (room order, zones, sizes; the edits compared with the computed plan become the core of the pattern), recreates it in its own field and in other field sizes, and only saves it when the recreation works. Saved patterns are drafts of the office (switch on with set_unit_pattern_status) and go to Plotra for review for every office unless onlyOffice is true. tolerance: eng / normal (default) / weit = how far other fields may differ. dryRun = only check (recreation, deviations, changes) without saving. Only when the user asks for it.',
  input_schema: {
    type: 'object',
    properties: {
      ...targetProps,
      unit: { type: 'string', description: 'Apartment, e.g. "W3" (as in get_floor_plan_detail).' },
      label: { type: 'string', description: 'Name of the pattern, at least 10 characters, e.g. "3 Zi, Abstellraum am Flurende".' },
      onlyOffice: { type: 'boolean', description: 'true = no review by Plotra, the pattern stays with the office.' },
      tolerance: { type: 'string', enum: ['eng', 'normal', 'weit'] },
      dryRun: { type: 'boolean' },
    },
    required: ['unit', 'label'],
    additionalProperties: false,
  },
  schema: patternInput,
  describe: (i, t) =>
    de(t)
      ? `Wohnung ${i.unit.toUpperCase().startsWith('W') ? i.unit.toUpperCase() : `W${i.unit}`} als Muster „${i.label}“ in der Grundrissbibliothek speichern${i.onlyOffice ? ' (nur für das Büro)' : ''}`
      : `Save apartment ${i.unit} as the pattern "${i.label}" in the floor plan library${i.onlyOffice ? ' (office only)' : ''}`,
  async run(i, t) {
    const tg = resolveTarget(t, i.building, i.section, i.variantKey);
    const index = unitNo(i.unit);
    if (!tg.base.units.some((u) => u.index === index)) throw new ToolError(`Apartment W${index} not found; apartments: ${tg.base.units.map((u) => `W${u.index}`).join(', ')}.`);
    const fp = await loadFloorplan();
    if (!fp?.planPatternFromPlan) throw new ToolError('The floor plan generator cannot build patterns from plans on this server.');
    // Fassung wie im Plan-Blatt aus dem Bauteilmodell nachrechnen (Rechenprozess): mit den Bearbeitungen, sonst die berechnete
    const out = await runAgentPlan({ base: tg.base, ops: tg.ops, rotationDeg: tg.rotationDeg, state: tg.state, variant: true });
    if (!out.ok || !out.variant) throw new ToolError(out.reason ?? 'The floor plan could not be recalculated.');
    const after: FpVariant = out.variant;
    const author = officeOf(t.user).label ?? 'Plotra';
    const plan = { after, before: tg.ops.length ? tg.base : null, unitIndex: index, label_de: i.label, ...(i.tolerance ? { tolerance: i.tolerance } : {}), ...(tg.state ? { state: tg.state } : {}) };
    const o = fp.planPatternFromPlan({ ...plan, author });
    const check = { reproduced: o.reproduced, maxDevCm: o.maxDevMm === null ? null : Math.round(o.maxDevMm / 10), probes: (o.probes as { label_de: string; derived: boolean; reason_de: string | null }[]).map((p) => ({ field: p.label_de, derived: p.derived, ...(p.reason_de ? { reason: p.reason_de } : {}) })), changes: (o.changes as { text_de: string; strength: string }[]).map((c) => ({ text: c.text_de, strength: c.strength })), ...(o.notes_de?.length ? { notes: o.notes_de } : {}) };
    if (!o.ok || !o.pattern) return { ok: false, saved: false, ...headOf(tg), unit: `W${index}`, errors: o.errors, check };
    if (i.dryRun) return { ok: true, saved: false, ...headOf(tg), unit: `W${index}`, pattern: { id: o.pattern.id, label: o.pattern.label_de }, check };
    const req0 = { after: o.sketchAfter, before: o.sketchBefore, field: o.field, label_de: i.label, ...(i.tolerance ? { tolerance: i.tolerance } : {}), ...(tg.state ? { state: tg.state } : {}) };
    const src = { request: req0, outcome: { reproduced: o.reproduced, maxDevMm: o.maxDevMm, devByTag: o.devByTag, probes: o.probes, changes: o.changes, ...(o.notes_de?.length ? { notes_de: o.notes_de } : {}) } };
    const row = savePlanPattern(t.ctx, t.user, o.pattern, src, { onlyOffice: !!i.onlyOffice, projectId: t.access.project.id });
    const v = planPatternView(row);
    return {
      ok: true,
      saved: true,
      ...headOf(tg),
      unit: `W${index}`,
      pattern: { id: v.id, label: v.label, status: v.status, review: v.review },
      check,
      note: i.onlyOffice
        ? 'Saved as a draft of the office. Switch it on (set_unit_pattern_status active) to use it.'
        : 'Saved as a draft of the office and proposed to Plotra for every office. The office can use it right away once switched on (set_unit_pattern_status active).',
    };
  },
};

export const PLAN_EDIT_TOOLS = [getDetail, editTool, revertTool, savePatternTool] as unknown as ToolSpec[];
