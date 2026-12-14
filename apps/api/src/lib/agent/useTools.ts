// Planbefehle der Nutzungen (Dok. 121 §14.2, Dok. 113): Nutzung je Geschoss und Hauptnutzung der Variante für den Assistenten.
// Katalog: packages/engine/src/uses.ts. Detaillierte Gebäude werden wie in der App neu geteilt (Geschosse ohne Wohnungen als
// eine Fläche), einfache und Volumen direkt geändert.
import { z } from 'zod';
import { USE_ORDER, applyRoofVolume, roofOf, useOf } from '@plotra/engine/uses';
import { offsetEdges } from '@plotra/engine/stack';
import { fromJson, toJson } from '../../db.js';
import { nowIso } from '../ids.js';
import { parseGeneratorTargets, sanitizeGeneratorTargets } from '../generatorTargets.js';
import { withAccessVariants } from '../accessVariants.js';
import { ToolError, currentEvaluation, de, engineFn, objectsOf, saveObjects, siteCentre, summarize, type ToolSpec } from './tools.js';

type Obj = Record<string, any>;
const USE_IDS = [...USE_ORDER] as [string, ...string[]];
const useText = (id: string, t: { lang?: string }) => (t.lang === 'de' ? (useOf(id)?.name ?? id) : id);

/** alle Geschoss-Nutzungen eines Abschnitts (fehlende wie die Engine: letztes wiederholen, über Gewerbe Wohnen) */
function fullIds(ids: string[] | undefined, n: number): string[] {
  const out = [...(ids ?? [])].slice(0, n);
  while (out.length < n) {
    const last = out[out.length - 1];
    out.push(!last ? (out.length === 0 ? 'commercial' : 'apartments') : last === 'commercial' ? 'apartments' : last);
  }
  return out;
}

const floorUseInput = z
  .object({
    buildingId: z.string().min(1),
    use: z.string().min(1).max(40),
    section: z.number().int().min(0).optional(),
    floors: z.array(z.number().int().min(0).max(80)).max(80).optional(),
  })
  .strict();

const setFloorUse: ToolSpec<typeof floorUseInput> = {
  name: 'set_floor_use',
  kind: 'write',
  description:
    'Assign a use (Nutzung) to floors of a building: apartments, hotel, student (housing), office, retail, gastro, datacenter, logistics, production, parking (garage), civic, house, technical, or commercial (shop ground floor). `floors` = floor numbers (0 = ground floor, 1 = 1st upper floor …), default all floors; `section` limits it to one building section (0-based, see get_scenario), default all sections. Detailed buildings are divided again: floors without apartments become one usable area. Statistics then show key figures of the use (rooms, workplaces, racks …) and its parking guide value.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id from get_scenario.' },
      use: { type: 'string', enum: [...USE_IDS, 'commercial'], description: 'Use id.' },
      section: { type: 'integer', description: 'Only this building section (0-based).' },
      floors: { type: 'array', items: { type: 'integer' }, description: 'Floor numbers, 0 = ground floor. Default: all.' },
    },
    required: ['buildingId', 'use'],
    additionalProperties: false,
  },
  schema: floorUseInput,
  describe: (i, t) => {
    const fl = i.floors?.length ? (de(t) ? `Geschosse ${i.floors.map((k) => (k === 0 ? 'EG' : `${k}. OG`)).join(', ')}` : `floors ${i.floors.join(', ')}`) : de(t) ? 'alle Geschosse' : 'all floors';
    const sec = i.section !== undefined ? (de(t) ? `, Abschnitt ${i.section + 1}` : `, section ${i.section + 1}`) : '';
    return `${de(t) ? 'Nutzung' : 'Use'} ${useText(i.use, t)}: ${fl}${sec}`;
  },
  async run(i, t) {
    if (i.use !== 'commercial' && !USE_IDS.includes(i.use)) throw new ToolError(`Unknown use ${i.use}. Use one of: ${USE_IDS.join(', ')}, commercial.`);
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const idx = objects.findIndex((o) => o.id === i.buildingId && o.type === 'building');
    if (idx < 0) throw new ToolError(`Building ${i.buildingId} not found.`);
    const b = structuredClone(objects[idx]) as Obj;
    if (b.properties?.isLocked) throw new ToolError('The building is locked.');
    const d = b.detailing;
    const pick = (k: number) => !i.floors?.length || i.floors.includes(k);
    let changed = false;
    if (d.type === 'detailed') {
      (d.blocks as Obj[]).forEach((bl, k) => {
        if (i.section !== undefined && i.section !== k) return;
        const ids = fullIds(bl.floorFunctionIds, bl.numberOfFloors);
        const next = ids.map((u, f) => (pick(f) ? i.use : u));
        if (next.join() !== ids.join()) changed = true;
        bl.floorFunctionIds = next;
      });
      if (!changed) return { ok: true, unchanged: true, building: summarize(objects[idx], siteCentre(objects)) };
      const regen = await engineFn('regenerateBuilding');
      const blocks = d.blocks.length ? d.blocks : [null];
      const res = (await regen({
        projectId: t.access.project.id,
        building: b,
        blockPlanGenerationParamsList: blocks.map((_: unknown, k: number) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === blocks.length - 1 })),
        userProjectDefaults: withAccessVariants(t.ctx, t.user, fromJson(ev.config, {})),
        options: { targetUnitDistribution: b.targets?.targetUnitDistribution, changedParameter: 'floors' },
      })) as Obj;
      const nb = (res?.plotraObjects as Obj[] | undefined)?.find((o) => o.type === 'building');
      if (!res?.success || !nb) throw new ToolError(res?.messages?.[0]?.message ?? 'Could not regenerate the building.');
      objects[idx] = { ...nb, id: b.id };
    } else if (d.type === 'basic') {
      (d.floors as Obj[]).forEach((f, k) => {
        if (pick(k) && f.functionId !== i.use) {
          f.functionId = i.use;
          changed = true;
        }
      });
      objects[idx] = b;
    } else {
      if (i.floors?.length) throw new ToolError('This building is a plain volume with one use; leave out floors.');
      changed = d.functionId !== i.use;
      d.functionId = i.use;
      objects[idx] = b;
    }
    if (changed) await saveObjects(t, ev, objects);
    return { ok: true, building: summarize(objects[idx], siteCentre(objects)) };
  },
};

const scenarioUseInput = z.object({ use: z.string().min(1).max(40) }).strict();

const setScenarioUse: ToolSpec<typeof scenarioUseInput> = {
  name: 'set_scenario_use',
  kind: 'write',
  description:
    'Set the main use of the open scenario (“What should be built?”): apartments (default), hotel, student, office, retail, gastro, datacenter, logistics, production, parking, civic, house, technical. The next generate_zone builds this use (shop ground floor where it fits; halls, garages and houses without), and the zone panel shows its key figures. Existing buildings are not changed – use set_floor_use for those.',
  input_schema: {
    type: 'object',
    properties: { use: { type: 'string', enum: USE_IDS, description: 'Use id; apartments = residential default.' } },
    required: ['use'],
    additionalProperties: false,
  },
  schema: scenarioUseInput,
  describe: (i, t) => `${de(t) ? 'Hauptnutzung der Variante' : 'Main use of the scenario'}: ${useText(i.use, t)}`,
  async run(i, t) {
    if (!USE_IDS.includes(i.use)) throw new ToolError(`Unknown use ${i.use}. Use one of: ${USE_IDS.join(', ')}.`);
    const ev = currentEvaluation(t);
    const cur = parseGeneratorTargets(ev.generator_targets);
    const next = sanitizeGeneratorTargets({ zones: cur?.zones ?? {}, ...(i.use !== 'apartments' ? { use: i.use } : {}) }) ?? { zones: {} };
    const json = Object.keys(next.zones).length || next.use ? toJson(next) : null;
    t.ctx.db.prepare('UPDATE evaluations SET generator_targets = ?, updated_at = ? WHERE id = ?').run(json, nowIso(), ev.id);
    ev.generator_targets = json as never;
    t.ctx.rt.toProject(ev.project_id, 'evaluationUpdated', { projectId: ev.project_id, evaluationId: ev.id, checksum: ev.checksum, updatedBy: t.user.id, source: 'agent' });
    const p = useOf(i.use);
    return { ok: true, use: i.use, ...(p ? { floorHeight: p.floorHeight, keyFigures: p.leads.map((l) => l.label) } : {}) };
  },
};

const roofInput = z
  .object({
    buildingId: z.string().min(1),
    use: z.string().min(1).max(40),
    floors: z.number().int().min(1).max(10),
    section: z.number().int().min(0).optional(),
    setback: z.number().min(0).max(30).optional(),
    outline: z.array(z.object({ x: z.number(), y: z.number() }).strict()).min(3).max(60).optional(),
  })
  .strict();

const addRoofVolume: ToolSpec<typeof roofInput> = {
  name: 'add_roof_volume',
  kind: 'write',
  description:
    'Put a volume on the roof of a building (aufgesetztes Volumen, e.g. two hotel floors on an office block, a set-back penthouse): `floors` new floors with their own use on top of the building (or of one section, 0-based). The outline is the roof outline set back by `setback` metres on all sides (default 2 m), or `outline` in building-local metres (as in get_scenario footprints), clipped to the roof. Floors without apartments become one usable area; statistics show the key figures of the use.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id from get_scenario.' },
      use: { type: 'string', enum: [...USE_IDS, 'commercial'], description: 'Use of the new floors.' },
      floors: { type: 'integer', description: 'Number of new floors, 1–10.' },
      section: { type: 'integer', description: 'Building section (0-based) to build on; default the tallest.' },
      setback: { type: 'number', description: 'Set-back from the roof edge in m (default 2).' },
      outline: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false }, description: 'Own outline in building-local metres instead of the set-back.' },
    },
    required: ['buildingId', 'use', 'floors'],
    additionalProperties: false,
  },
  schema: roofInput,
  describe: (i, t) => (de(t) ? `${i.floors} ${i.floors === 1 ? 'Geschoss' : 'Geschosse'} ${useText(i.use, t)} aufs Dach setzen` : `Put ${i.floors} ${useText(i.use, t)} floor(s) on the roof`),
  async run(i, t) {
    if (i.use !== 'commercial' && !USE_IDS.includes(i.use)) throw new ToolError(`Unknown use ${i.use}. Use one of: ${USE_IDS.join(', ')}, commercial.`);
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const idx = objects.findIndex((o) => o.id === i.buildingId && o.type === 'building');
    if (idx < 0) throw new ToolError(`Building ${i.buildingId} not found.`);
    const b = structuredClone(objects[idx]) as Obj;
    if (b.properties?.isLocked) throw new ToolError('The building is locked.');
    const d = b.detailing;
    if (d.type === 'volume') throw new ToolError('Plain volumes have one use; this building cannot take a roof volume.');
    let bi: number | null = null;
    if (d.type === 'detailed') {
      bi = i.section ?? (d.blocks as Obj[]).reduce((m: number, bl: Obj, k: number) => (bl.numberOfFloors > d.blocks[m].numberOfFloors ? k : m), 0);
      if (!d.blocks[bi!]) throw new ToolError(`Section ${i.section} not found.`);
    }
    const roof = roofOf(b as never, bi);
    if (!roof) throw new ToolError('The roof outline of this building could not be read.');
    const set = i.setback ?? 2;
    const drawn = i.outline ?? (set > 0 ? offsetEdges(roof.polygon, () => set) : roof.polygon);
    if (!drawn) throw new ToolError(`The roof is too small for a set-back of ${set} m.`);
    const r = applyRoofVolume(b as never, bi, drawn, i.floors, i.use);
    if (!r.ok) throw new ToolError(r.reason === 'tooHigh' ? 'The building would get more than 40 floors.' : 'The outline does not lie on the roof (at least 4 m² needed).');
    if (d.type === 'detailed') {
      const regen = await engineFn('regenerateBuilding');
      const blocks = d.blocks.length ? d.blocks : [null];
      const res = (await regen({
        projectId: t.access.project.id,
        building: b,
        blockPlanGenerationParamsList: blocks.map((_: unknown, k: number) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === blocks.length - 1 })),
        userProjectDefaults: withAccessVariants(t.ctx, t.user, fromJson(ev.config, {})),
        options: { targetUnitDistribution: b.targets?.targetUnitDistribution, changedParameter: 'floors' },
      })) as Obj;
      const nb = (res?.plotraObjects as Obj[] | undefined)?.find((o) => o.type === 'building');
      if (!res?.success || !nb) throw new ToolError(res?.messages?.[0]?.message ?? 'Could not regenerate the building.');
      objects[idx] = { ...nb, id: b.id };
    } else objects[idx] = b;
    await saveObjects(t, ev, objects);
    return { ok: true, floors: { from: r.floorFrom, to: r.floorTo }, building: summarize(objects[idx], siteCentre(objects)) };
  },
};

export const USE_TOOLS = [setFloorUse, setScenarioUse, addRoofVolume];
