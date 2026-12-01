/**
 * Werkzeuge der Chat-gesteuerten Generierung (Dok. 88):
 * - run_script: Agent-Skript in der Sandbox gegen eine Kopie des Szenarios, Messbericht, einmal speichern
 * - read_api_types: API-Doku je Modul bei Bedarf
 * - ask_user: Rückfragen als Auswahlkarten (die Schleife pausiert bis zur Antwort)
 * - set_brief: Projektbrief mit Entscheidungen und Herkunft (Nutzer / Grundstück / Vorschlag / Annahme)
 * - suggest_next_steps: nächste Schritte als Knöpfe unter der Antwort
 * - create_variant: neue Variante (Szenario) anlegen und für den Rest der Antwort öffnen
 * - get_zoning_plan: Bebauungsplan-Steckbrief des Projekts (Dok. 75), z. B. aus dem Chat hochgeladen und bestätigt (Dok. 88 §14)
 */
import { withAccessVariants } from '../accessVariants.js';
import type { Ctx } from '../../context.js';
import type { BplanRecord, BplanZone } from '../site/bplanTypes.js';
import { recordScriptError } from './script/scriptLog.js';
import { z } from 'zod';
import { fromJson } from '../../db.js';
import { insertEvaluation, projectReferencePoint, variantBaseObjects } from '../domain.js';
import { sanitizedName } from '../validate.js';
import { API_MODULES, apiTypes, type ApiModule } from './script/apiTypes.js';
import { commitScript, expectSchema, runScript, type ScriptOutcome } from './script/run.js';
import { currentEvaluation, de, engineFn, objectsOf, saveObjects, siteCentre, summarize, TOOLS, ToolError, type ToolCtx, type ToolSpec } from './tools.js';

type Obj = Record<string, any>;

/** Werkzeuge, die ein Skript aufrufen darf (nach Name) */
const baseTool = (name: string): ToolSpec | undefined => TOOLS.find((x) => x.name === name) ?? (name === 'plan_units' ? (planUnitsTool as unknown as ToolSpec) : undefined);

/* ---------------- run_script ---------------- */

const scriptInput = z
  .object({
    title: z.string().trim().min(1).max(120),
    code: z.string().min(1).max(20_000),
    dryRun: z.boolean().optional(),
    expect: expectSchema.optional(),
  })
  .strict();

const fmtNum = (n: number | null | undefined, lang: string, d = 0) => (n === null || n === undefined ? '–' : n.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }));

/** kurze Zusammenfassung für Freigabekarte und Verlauf */
export function outcomeSummary(o: ScriptOutcome, t: ToolCtx): string {
  const r = o.report;
  const l = t.lang;
  const D = de(t);
  const bits: string[] = [];
  if (r.added.length) bits.push(D ? `${r.added.length} neu` : `${r.added.length} new`);
  if (r.modified.length) bits.push(D ? `${r.modified.length} geändert` : `${r.modified.length} changed`);
  if (r.removed.length) bits.push(D ? `${r.removed.length} entfernt` : `${r.removed.length} removed`);
  const objs = bits.length ? bits.join(', ') : D ? 'keine Änderung' : 'no change';
  const far = r.before.far !== r.after.far ? `${D ? 'GFZ' : 'FAR'} ${fmtNum(r.before.far, l, 2)} → ${fmtNum(r.after.far, l, 2)}` : '';
  const gfa = r.before.gfa !== r.after.gfa ? `${D ? 'BGF' : 'GFA'} ${fmtNum(r.after.gfa, l)} m²` : '';
  const sb = r.setbacks ? (D ? `${r.setbacks.violations} Abstandsflächen-Verstöße` : `${r.setbacks.violations} setback violations`) : '';
  return [objs, far, gfa, sb].filter(Boolean).join(' · ');
}

const MAX_SCRIPT_RUNS_PER_TURN = 6;

export const runScriptTool: ToolSpec<typeof scriptInput> = {
  name: 'run_script',
  kind: 'write',
  description:
    'Run a short JavaScript program against the open scenario – for anything that needs several changes at once, loops, positions computed from the site or from other buildings, queries ("all buildings above 6 floors"), or trying alternatives. The script calls scene.* (read), geom.* (geometry), build.custom/update/remove/toTower/facade and zone.generate (the same checked operations as the single tools) and log(). It runs on a copy: if any call fails and is not caught, NOTHING is saved and you get the error with its line; otherwise the result is saved once. After the run you get a report: operations, key figures before/after (GFA, FAR, site coverage, units, buildings, max height), Abstandsflächen violations and your `expect` targets. Read the API with read_api_types first (module "overview", then "build"/"zone"/"scene"/"geom" as needed). Prefer the single tools for one simple change. dryRun = measure without saving (e.g. to compare options before you decide).',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'What the script does, for the user, in the user\'s language, ≤ 120 characters (e.g. "Vier verdrehte Punkthäuser entlang der Bahn").' },
      code: { type: 'string', description: 'JavaScript (ES2020). No imports, no async. Coordinates in metres east/north of the site centre. `return` a value to get it back.' },
      dryRun: { type: 'boolean', description: 'Only measure, do not save.' },
      expect: {
        type: 'object',
        description: 'Targets checked after the run (reported, not enforced): far/gfa/units/siteCoverage/buildings as {min,max}, maxHeight (m), setbackViolations (max count).',
        properties: {
          far: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          gfa: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          units: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          siteCoverage: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          buildings: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          maxHeight: { type: 'number' },
          setbackViolations: { type: 'integer' },
        },
        additionalProperties: false,
      },
    },
    required: ['title', 'code'],
    additionalProperties: false,
  },
  schema: scriptInput,
  readOnlyCall: (i) => i.dryRun === true,
  describe: (i, t) => (de(t) ? `Skript: ${i.title}` : `Script: ${i.title}`) + (i.dryRun ? (de(t) ? ' (Probelauf)' : ' (dry run)') : ''),
  async preview(i, t) {
    const o = await runScript({ ...i, dryRun: true }, t, baseTool);
    if (!o.ok) recordScriptError(t.ctx, { message: o.error ?? 'unknown', title: i.title, code: i.code, dryRun: true });
    return { ok: o.ok, summary: o.ok ? outcomeSummary(o, t) : (de(t) ? `Probelauf fehlgeschlagen: ${o.error}` : `Dry run failed: ${o.error}`), plan: o.plan, report: o.report };
  },
  async run(i, t) {
    const n = (t.scriptRuns = (t.scriptRuns ?? 0) + 1);
    if (n > MAX_SCRIPT_RUNS_PER_TURN) throw new ToolError(`More than ${MAX_SCRIPT_RUNS_PER_TURN} script runs in one answer. Report what you have to the user and ask before continuing.`);
    const o = await runScript(i, t, baseTool);
    const r = o.report;
    const compact = {
      operations: r.operations.length > 40 ? [...r.operations.slice(0, 40), `… ${r.operations.length - 40} more`] : r.operations,
      before: r.before,
      after: r.after,
      added: r.added.length,
      modified: r.modified.length,
      removed: r.removed.length,
      setbacks: r.setbacks,
      expectations: r.expectations,
    };
    if (!o.ok) {
      recordScriptError(t.ctx, { message: o.error ?? 'unknown', title: i.title, code: i.code, dryRun: i.dryRun === true });
      const done = r.operations.length ? ` Operations that ran before the error (all discarded): ${r.operations.slice(-8).join('; ')}.` : '';
      const logs = o.logs.length ? ` Log: ${o.logs.join(' | ').slice(0, 1500)}` : '';
      throw new ToolError(`Script failed: ${o.error}.${done} Nothing was saved.${logs}`);
    }
    const saved = !i.dryRun && r.changed;
    if (saved) await commitScript(t, o);
    const missed = r.expectations.filter((e) => !e.ok);
    return {
      ok: true,
      saved,
      dryRun: !!i.dryRun,
      ...(o.value !== undefined && o.value !== null ? { result: o.value } : {}),
      ...(o.logs.length ? { log: o.logs } : {}),
      report: compact,
      ...(missed.length ? { targetsMissed: missed.map((e) => `${e.name}: expected ${e.expected}, got ${e.actual ?? '–'}`) } : {}),
      ms: o.ms,
    };
  },
};

/* ---------------- read_api_types ---------------- */

const apiInput = z.object({ module: z.enum(API_MODULES) }).strict();
export const readApiTypesTool: ToolSpec<typeof apiInput> = {
  name: 'read_api_types',
  kind: 'read',
  description: `TypeScript declarations of the script API for run_script, one module at a time: ${API_MODULES.join(', ')}. Start with "overview"; read "build" before creating or changing buildings, "zone" before generating, "scene"/"geom" for reading and geometry, "examples" for patterns.`,
  input_schema: { type: 'object', properties: { module: { type: 'string', enum: [...API_MODULES] } }, required: ['module'], additionalProperties: false },
  schema: apiInput,
  async run(i) {
    return apiTypes(i.module as ApiModule, baseTool);
  },
};

/* ---------------- ask_user ---------------- */

const askInput = z
  .object({
    intro: z.string().max(400).optional(),
    questions: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            header: z.string().max(30).optional(),
            question: z.string().min(1).max(300),
            options: z.array(z.object({ label: z.string().min(1).max(80), description: z.string().max(240).optional() }).strict()).min(2).max(5),
            multiSelect: z.boolean().optional(),
            recommended: z.number().int().min(0).max(4).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(6),
  })
  .strict();
export const askUserTool: ToolSpec<typeof askInput> = {
  name: 'ask_user',
  kind: 'ask',
  description:
    'Ask the user one to six multiple-choice questions as cards (each 2–5 options with a one-line explanation; the user can always type another answer). Your turn ends and you get the answers as the tool result. Use it for decisions that really change the design and cannot be read from the request, the site or the brief: density (GFZ or number of units), parking, typology/building form, height or high point, ground-floor use, unit mix, number of variants. Never ask what the user already said. Put your recommended option first and mark it with `recommended`. Questions and options in the user\'s language.',
  input_schema: {
    type: 'object',
    properties: {
      intro: { type: 'string', description: 'One sentence before the questions (optional).' },
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Short key, e.g. "density".' },
            header: { type: 'string', description: 'Very short label (≤ 30 characters), e.g. "Dichte".' },
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label'], additionalProperties: false } },
            multiSelect: { type: 'boolean' },
            recommended: { type: 'integer', description: 'Index of the recommended option.' },
          },
          required: ['id', 'question', 'options'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  },
  schema: askInput,
  async run() {
    throw new ToolError('ask_user is answered by the user.');
  },
};

/* ---------------- set_brief ---------------- */

const briefInput = z
  .object({
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(600),
    decisions: z
      .array(
        z
          .object({
            topic: z.string().min(1).max(60),
            value: z.string().min(1).max(200),
            source: z.enum(['user', 'site', 'proposed', 'assumed']),
            note: z.string().max(240).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    variants: z.array(z.object({ name: z.string().min(1).max(60), idea: z.string().min(1).max(240) }).strict()).max(4).optional(),
    openPoints: z.array(z.string().min(1).max(200)).max(8).optional(),
  })
  .strict();
export const setBriefTool: ToolSpec<typeof briefInput> = {
  name: 'set_brief',
  kind: 'read',
  description:
    'Publish the project brief as a card in the chat (and update it later when decisions change): title, a two-sentence summary, every decision with its source – user (said by the user or answered in a question), site (read from the site, zone or location data), proposed (your proposal the user accepted or did not object to), assumed (a default you chose, to be confirmed) – an optional note (e.g. the legal basis), the planned variants and open points. Call it after the questions are answered and before you build; call it again after the user changes a decision.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      summary: { type: 'string' },
      decisions: {
        type: 'array',
        items: {
          type: 'object',
          properties: { topic: { type: 'string', description: 'e.g. "Dichte", "Stellplätze", "Bauform".' }, value: { type: 'string' }, source: { type: 'string', enum: ['user', 'site', 'proposed', 'assumed'] }, note: { type: 'string' } },
          required: ['topic', 'value', 'source'],
          additionalProperties: false,
        },
      },
      variants: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, idea: { type: 'string' } }, required: ['name', 'idea'], additionalProperties: false } },
      openPoints: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'summary', 'decisions'],
    additionalProperties: false,
  },
  schema: briefInput,
  async run(i) {
    return { ok: true, shown: true, decisions: i.decisions.length };
  },
};

/* ---------------- suggest_next_steps ---------------- */

const suggestInput = z
  .object({
    report: z.string().trim().min(20).max(2000),
    suggestions: z
      .array(z.object({ label: z.string().trim().min(1).max(48), prompt: z.string().trim().min(1).max(400) }).strict())
      .min(1)
      .max(4),
  })
  .strict();
export const suggestNextStepsTool: ToolSpec<typeof suggestInput> = {
  name: 'suggest_next_steps',
  kind: 'read',
  description:
    'Report the result and offer the user 2–4 concrete next steps as buttons under it (one click sends the prompt as the user\'s next message). report: your short report to the user in their language, Markdown allowed – it is shown as your answer text right above the buttons, so do not write it again as text. Two to four sentences or a short list: what was built or found, GFZ/BGF/units measured against the targets of the brief (name a missed target plainly with the reason, e.g. "55 of ~100 units: with the setback areas the site holds GFZ 1.6"), setback violations; never "see above" or a pointer to cards or buttons. label: a short button text (max. 48 characters, in the UI language, e.g. "Turm 2 Geschosse höher"); prompt: the full request as the user would write it (e.g. "Erhöhe den Turm an der Südostecke um 2 Geschosse und prüfe die Abstandsflächen."). Call it once, at the end of an answer in which you built or changed something or finished a report – not while you wait for answers to ask_user, not for questions back to the user.',
  input_schema: {
    type: 'object',
    properties: {
      report: { type: 'string', description: 'Short report to the user (shown as your answer text above the buttons).' },
      suggestions: {
        type: 'array',
        items: { type: 'object', properties: { label: { type: 'string' }, prompt: { type: 'string' } }, required: ['label', 'prompt'], additionalProperties: false },
      },
    },
    required: ['report', 'suggestions'],
    additionalProperties: false,
  },
  schema: suggestInput,
  async run(i) {
    return { ok: true, shown: i.suggestions.length, note: 'Report and buttons are shown; the answer ends here.' };
  },
};

/* ---------------- create_variant ---------------- */

const variantInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    basis: z.enum(['site', 'copy']).optional(),
  })
  .strict();
export const createVariantTool: ToolSpec<typeof variantInput> = {
  name: 'create_variant',
  kind: 'write',
  noApproval: true,
  description:
    'Create a new variant (scenario) of the project and open it: basis "site" (default) = only the site and zones of the open scenario, no buildings; "copy" = a copy of the open scenario. All following tools of this answer work on the new variant. Use it when the user wants alternatives to compare (e.g. "Variante A – Blockrand", "Variante B – Punkthäuser"); build each variant right after creating it. The user can compare variants side by side in the app.',
  input_schema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Name of the variant, ≤ 80 characters, e.g. "Variante B – Punkthäuser".' }, basis: { type: 'string', enum: ['site', 'copy'] } },
    required: ['name'],
    additionalProperties: false,
  },
  schema: variantInput,
  describe: (i, t) => (de(t) ? `Neue Variante „${i.name}“ anlegen` : `Create the variant "${i.name}"`),
  async run(i, t) {
    const src = currentEvaluation(t);
    const name = sanitizedName.safeParse(i.name);
    if (!name.success) throw new ToolError('Invalid name: at most 100 characters, no special characters such as < > { }.');
    const count = (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM evaluations WHERE project_id = ?').get(t.access.project.id) as { n: number }).n;
    if (count >= 30) throw new ToolError('The project already has 30 variants – ask the user to delete some first.');
    const objects = fromJson<unknown[]>(src.plotra_objects, []);
    const ev = insertEvaluation(t.ctx, {
      projectId: t.access.project.id,
      creatorId: t.user.id,
      name: name.data,
      plotraObjects: i.basis === 'copy' ? structuredClone(objects) : variantBaseObjects(objects),
      referencePoint: fromJson(src.reference_point, projectReferencePoint(t.ctx, t.access.project)),
      config: fromJson(src.config, {}),
      ...(i.basis === 'copy' ? { statistics: fromJson<unknown[]>(src.statistics, []) } : {}),
      seed: src.seed,
    });
    t.ctx.rt.toProject(t.access.project.id, 'evaluationCreated', { projectId: t.access.project.id, evaluationId: ev.id, sourceEvaluationId: src.id });
    t.switchTo?.(ev.id, ev.name);
    return { ok: true, evaluationId: ev.id, name: ev.name, basis: i.basis ?? 'site', open: true, note: 'The new variant is open now; the following tools work on it.' };
  },
};

/* ---------------- plan_units ---------------- */

const mixSchema = z
  .object({ studio: z.number().min(0).max(100).optional(), oneBed: z.number().min(0).max(100).optional(), twoBed: z.number().min(0).max(100).optional(), threeBed: z.number().min(0).max(100).optional(), fourBed: z.number().min(0).max(100).optional() })
  .strict();
const planInput = z.object({ buildingIds: z.array(z.string().min(1)).max(40).optional(), allBuildings: z.boolean().optional(), mix: mixSchema.optional() }).strict();
const MIX_NAMES = [['studio', 'Studio'], ['oneBed', '1-bed'], ['twoBed', '2-bed'], ['threeBed', '3-bed'], ['fourBed', '4-bed']] as const;

/**
 * Typengrundrisse für Gebäude (wie „Typengrundrisse generieren“ im Gebäudepanel): Liniengebäude bekommen Wohnungen und
 * Grundrisse, kompakte Vielecke eine Fächerteilung, verzweigte Umrisse werden in Teile eines Verbunds zerlegt. Danach zählen
 * Wohnungen, Wohnfläche und Stellplatzbedarf.
 */
export const planUnitsTool: ToolSpec<typeof planInput> = {
  name: 'plan_units',
  kind: 'write',
  description:
    'Generate unit plans (Typengrundrisse) for buildings that are still massing – e.g. buildings created with create_custom_building or build.custom: line buildings get units and floor plans, compact polygons a fan division around a core, branching outlines are divided into parts. Afterwards units, living area and parking demand are counted. Optional unit mix in percent (studio, oneBed, twoBed, threeBed, fourBed; default 0/40/40/20/0). Buildings that cannot be planned stay massing and are reported. Also available in scripts as build.planUnits(ids | "all", mix?).',
  input_schema: {
    type: 'object',
    properties: {
      buildingIds: { type: 'array', items: { type: 'string' }, description: 'Buildings to plan (ids from get_scenario).' },
      allBuildings: { type: 'boolean', description: 'All unlocked buildings without unit plans.' },
      mix: {
        type: 'object',
        description: 'Target unit mix in percent.',
        properties: { studio: { type: 'number' }, oneBed: { type: 'number' }, twoBed: { type: 'number' }, threeBed: { type: 'number' }, fourBed: { type: 'number' } },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  },
  schema: planInput,
  describe: (i, t) => {
    const n = i.allBuildings ? (de(t) ? 'aller Gebäude' : 'of all buildings') : de(t) ? `für ${i.buildingIds?.length ?? 0} Gebäude` : `for ${i.buildingIds?.length ?? 0} building(s)`;
    return de(t) ? `Typengrundrisse ${n} erzeugen` : `Generate unit plans ${n}`;
  },
  async run(i, t) {
    const ev = currentEvaluation(t);
    let objects = objectsOf(ev);
    const ids = new Set(i.buildingIds ?? []);
    const targets = objects.filter((o) => o.type === 'building' && (i.allBuildings ? o.detailing?.type !== 'detailed' : ids.has(o.id)));
    if (!targets.length) throw new ToolError(i.allBuildings ? 'No building without unit plans.' : 'None of these buildings exist – call get_scenario for the ids.');
    const regen = await engineFn('regenerateBuilding');
    const mix = i.mix
      ? MIX_NAMES.map(([k, name]) => ({ name, percentage: Number((i.mix as Record<string, number | undefined>)[k] ?? 0) }))
      : null;
    const results: Obj[] = [];
    for (const b0 of targets) {
      if (b0.properties?.isLocked) {
        results.push({ id: b0.id, ok: false, message: 'locked' });
        continue;
      }
      const b = structuredClone(b0);
      if (b.properties) delete b.properties.plainVolume;
      const blocks = b.detailing?.type === 'detailed' && b.detailing.blocks?.length ? b.detailing.blocks : [null];
      const targetDistribution = mix ?? b.targets?.targetUnitDistribution?.targetDistribution ?? [
        { name: 'Studio', percentage: 0 },
        { name: '1-bed', percentage: 40 },
        { name: '2-bed', percentage: 40 },
        { name: '3-bed', percentage: 20 },
        { name: '4-bed', percentage: 0 },
      ];
      let res: Obj;
      try {
        res = (await regen({
          projectId: t.access.project.id,
          building: b,
          blockPlanGenerationParamsList: blocks.map((_: unknown, k: number) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === blocks.length - 1 })),
          userProjectDefaults: withAccessVariants(t.ctx, t.user, fromJson(ev.config, {})),
          options: { changedParameter: 'unit_mix', targetUnitDistribution: { targetDistribution } },
        })) as Obj;
      } catch (err) {
        console.warn('[api] agent plan_units failed', err);
        results.push({ id: b0.id, ok: false, message: 'The floor plan generator failed for this building.' });
        continue;
      }
      const parts = ((res?.plotraObjects ?? []) as Obj[]).filter((o) => o.type === 'building');
      if (!res?.success || !parts.length) {
        results.push({ id: b0.id, ok: false, message: res?.messages?.[0]?.message ?? 'Could not plan this building – it stays massing.' });
        continue;
      }
      const first: Obj = { ...parts[0], id: b0.id };
      const rest = parts.slice(1);
      objects = objects.flatMap((o) => (o.id === b0.id ? [first, ...rest] : [o]));
      results.push({ id: b0.id, ok: true, parts: parts.length, detailing: first.detailing?.type, ...(first.detailing?.fan ? { fanUnitsPerFloor: first.detailing.fan.units?.length } : {}) });
    }
    if (!results.some((r) => r.ok)) throw new ToolError(`No building could be planned: ${results.map((r) => `${r.id}: ${r.message}`).join('; ')}`);
    await saveObjects(t, ev, objects);
    const after = currentEvaluation(t);
    const stats = fromJson<Obj[]>(after.statistics, []);
    const v = (n: string) => stats.find((x) => x.name === n)?.value;
    const ref = siteCentre(objects);
    return {
      ok: true,
      results,
      buildings: objects.filter((o) => results.some((r) => r.ok && r.id === o.id)).map((o) => summarize(o, ref)),
      scenario: { units: v('NUMBER_OF_APTS'), GFA: v('GFA'), NIA: v('NIA'), FAR: v('FLOOR_AREA_RATIO'), requiredSpots: v('PARKING_REQUIRED') },
    };
  },
};

/* ---------------- get_zoning_plan ---------------- */

const zoningRecord = (ctx: Ctx, projectId: string): BplanRecord | null => {
  const row = ctx.db.prepare('SELECT data FROM site_bplan WHERE project_id = ?').get(projectId) as { data: string } | undefined;
  return row ? fromJson<BplanRecord | null>(row.data, null) : null;
};
const zoneFigures = (z: BplanZone): string =>
  [
    z.landUse,
    z.grz !== undefined ? `GRZ ${z.grz}` : z.gr !== undefined ? `GR ${z.gr} m²` : '',
    z.gfz !== undefined ? `GFZ ${z.gfz}` : z.gf !== undefined ? `GF ${z.gf} m²` : '',
    z.storeys !== undefined ? `${z.storeysKind === 'mandatory' ? 'exactly' : z.storeysKind === 'range' ? `${z.storeysMin ?? '?'}–` : 'max. '}${z.storeys} full storeys` : '',
    z.heightM !== undefined ? `height max. ${z.heightM} m` : '',
    z.eavesM !== undefined ? `eaves max. ${z.eavesM} m` : '',
    z.roof ? `roof ${z.roof}${z.roofPitch ? ` ${z.roofPitch}°` : ''}` : '',
    z.buildingMode ? `${z.buildingMode} building mode` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** eine Kontextzeile zum Steckbrief (maßgebliches Baugebiet), null ohne Baugebiete */
export function zoningContextLine(ctx: Ctx, projectId: string): string | null {
  const r = zoningRecord(ctx, projectId);
  if (!r?.zones?.length) return null;
  const z = r.zones.find((x) => x.id === r.activeZoneId) ?? r.zones[0];
  return `Zoning plan record${r.planName ? ` "${r.planName}"` : ''}: ${r.zones.length} zone(s); applicable to the site: "${z.name}" (${z.confirmed ? 'confirmed by the user' : 'NOT yet confirmed – values may be wrong'}): ${zoneFigures(z) || 'no figures'}. Design within these limits unless the user asks otherwise; call get_zoning_plan for all zones and notes.`;
}

export const getZoningPlanTool: ToolSpec<z.ZodObject<{}>> = {
  name: 'get_zoning_plan',
  kind: 'read',
  description:
    'The zoning plan record (Bebauungsplan-Steckbrief) of the project as the user entered, read from an uploaded plan or confirmed: plan name, stage, and per zone the land use (BauNVO), GRZ/GR, GFZ/GF, BMZ, full storeys (max / mandatory / range), eaves/ridge/building height (m, reference), building mode, house types, roof and pitch, building lines, notes from the text part, whether the user confirmed the zone, and which zone applies to the site. Returns {record: null} when there is none – the user can upload the plan with the paperclip in the chat or in the Site step.',
  input_schema: { type: 'object', properties: {}, additionalProperties: false },
  schema: z.object({}).strict(),
  async run(_i, t) {
    const r = zoningRecord(t.ctx, t.access.project.id);
    if (!r) return { record: null };
    return {
      record: {
        planName: r.planName ?? null,
        stage: r.stage ?? null,
        date: r.date ?? null,
        baunvo: r.baunvo ?? null,
        applicableZoneId: r.activeZoneId ?? r.zones[0]?.id ?? null,
        zones: r.zones.map((z) => ({ ...z, summary: zoneFigures(z) })),
        hasBuildingWindows: !!r.windows?.length,
      },
    };
  },
};

export const EXTRA_TOOLS: ToolSpec[] = [runScriptTool, readApiTypesTool, askUserTool, setBriefTool, suggestNextStepsTool, createVariantTool, planUnitsTool, getZoningPlanTool] as unknown as ToolSpec[];
export type { Obj };
