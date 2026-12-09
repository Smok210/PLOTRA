/**
 * Detaillierte Grundrisse aus dem Chat (Nutzer 29.11.2026: „Lass den Assistenten Grundrisse selbst starten können“).
 *
 * - start_floor_plans: prüft Gebäude, Tarif und Credits und bittet die App, die Berechnung zu starten – derselbe Weg wie der Knopf
 *   „Grundrisse berechnen“ (Landesrecht des Standorts, Übersteuerungen, Nachbargebäude für die Besonnung, Übernahme der Teilung nach
 *   Lärm). Nur die App kennt das Landesrecht des Standorts; der Server rechnet die Aufträge wie bei jedem Start aus dem Panel.
 * - get_floor_plans: liest den jüngsten Auftrag je Gebäude beim Grundriss-Dienst (wartet auf Wunsch bis zum Ende) und fasst die
 *   Varianten zusammen: Wohnungen, Mix, Flächen, Stufe, Regelkonformität, harte Befunde, Hochhauskern.
 */
import { z } from 'zod';
import { FLOORPLAN_PLANS } from '../catalog.js';
import { getCredits } from '../credits.js';
import type { FloorplanJob } from '../floorplans.js';
import { buildingLabel, currentEvaluation, de, objectsOf, ToolError, type ToolCtx, type ToolSpec } from './tools.js';

type Obj = Record<string, any>;

/** Wartezeit von get_floor_plans höchstens (s); der Chat-Stream hält mit seinem Herzschlag offen */
export const MAX_WAIT_S = 150;
/** wie lange eine Startbitte an die App als „startet gleich“ gilt, solange noch kein Auftrag beim Dienst liegt (ms) */
const START_GRACE_MS = 60_000;
const POLL_MS = 2_000;

/** Startbitten an die App je Projekt/Nutzer/Gebäude (Zeitpunkt), damit get_floor_plans auf den Auftrag wartet */
const requested = new Map<string, number>();
const reqKey = (t: ToolCtx, buildingId: string) => `${t.access.project.id}|${t.user.id}|${buildingId}`;

/** Nur für Tests */
export function clearFloorPlanRequests() {
  requested.clear();
}

/** Name wie in der App (eigener Name, sonst „Haus n“); wird beim Lesen der Gebäude gesetzt */
export const nameOf = (b: Obj) => String(b.__label ?? b.properties?.name ?? '') || b.id;
/** Gebäude, für das der Grundriss-Dienst Grundrisse plant: detailliert (Abschnitte) oder Windmühlen-Punkthaus (fan) */
export const plannable = (b: Obj) => b.type === 'building' && (b.detailing?.type === 'detailed' ? (b.detailing.blocks ?? []).length > 0 : b.detailing?.type === 'basic' && !!b.detailing?.fan);

export function buildingsOf(t: ToolCtx, ids: string[] | undefined): { all: Obj[]; picked: Obj[] } {
  const objects = objectsOf(currentEvaluation(t));
  const all: Obj[] = objects.filter((o) => o.type === 'building').map((o) => ({ ...o, __label: buildingLabel(objects, o, t.lang) }));
  if (!ids?.length) return { all, picked: all.filter(plannable) };
  const norm = (s: string) => s.trim().toLowerCase().replace(/^(haus|house|gebäude|building)\s*/, 'h');
  const picked = ids.map((id) => {
    const b = all.find((o) => o.id === id) ?? all.find((o) => nameOf(o).toLowerCase() === id.trim().toLowerCase()) ?? all.find((o) => norm(nameOf(o)) === norm(id));
    if (!b) throw new ToolError(`Building ${id} not found in the open scenario.`);
    return b;
  });
  return { all, picked };
}

/** Lage und Geschosse eines Gebäudes, wie sie die Grundrisse bestimmen (ändert sich das, ist ein Ergebnis veraltet) */
export function shapeKey(b: Obj | undefined): string {
  if (!b) return '';
  const d = b.detailing ?? {};
  const blocks = d.type === 'detailed' ? ((d.blocks ?? []) as Obj[]) : [];
  const fp = b.footprint ?? {};
  return JSON.stringify({
    w: fp.width ?? null,
    ws: fp.widths ?? null,
    r: b.transformation?.rotation ?? null,
    p: fp.type === 'polygon' ? (fp.polygon ?? []).map((q: Obj) => [Math.round(q.x * 100), Math.round(q.y * 100)]) : null,
    b: blocks.map((bl) => [(bl.centerline ?? []).map((q: Obj) => [Math.round(q.x * 100), Math.round(q.y * 100)]), bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight]),
    f: d.type === 'basic' ? (d.floors ?? []).length : null,
  });
}

/* ---------------- start_floor_plans ---------------- */

const startInput = z
  .object({
    buildingIds: z.array(z.string().min(1)).max(30).optional(),
    effort: z.enum(['fast', 'normal']).optional(),
  })
  .strict();

const startFloorPlans: ToolSpec<typeof startInput> = {
  name: 'start_floor_plans',
  kind: 'write',
  description:
    'Start the detailed floor plans (Grundrisse: rooms, doors, windows, cores, unit mix, rule checks; high-rise core for towers above 22 m) for buildings of the open scenario – the same calculation as "Calculate floor plans" in the building panel. The app runs it with the site settings (building law of the federal state, noise map, wind, neighbouring buildings); it takes about one to three minutes per building and uses credits per building (only on success, cached plans are free). Only detailed buildings (with sections) and fan point houses get floor plans. Without buildingIds: all such buildings of the scenario. Afterwards call get_floor_plans with waitSeconds to read the result. Call it only when the user asked for floor plans or agreed to them (it costs credits).',
  input_schema: {
    type: 'object',
    properties: {
      buildingIds: { type: 'array', items: { type: 'string' }, description: 'Building ids (or names) from get_scenario. Omit for all buildings that can get floor plans.' },
      effort: { type: 'string', enum: ['fast', 'normal'], description: 'fast = quicker, fewer variants; default normal.' },
    },
    additionalProperties: false,
  },
  schema: startInput,
  describe: (i, t) => {
    let names: string[] = [];
    try {
      names = buildingsOf(t, i.buildingIds).picked.map(nameOf);
    } catch {
      names = i.buildingIds ?? [];
    }
    const cost = t.ctx.cfg.floorplanCost;
    const list = names.length ? names.join(', ') : de(t) ? 'alle Gebäude' : 'all buildings';
    return de(t)
      ? `Detaillierte Grundrisse berechnen für ${list} – kostet ${cost} Credits je Gebäude (nur bei Erfolg)`
      : `Calculate detailed floor plans for ${list} – uses ${cost} credits per building (only on success)`;
  },
  async run(i, t) {
    if (t.draft) throw new ToolError('Floor plans cannot be started inside a script. Call start_floor_plans after the script.');
    if (!FLOORPLAN_PLANS.has(t.user.plan_type)) {
      throw new ToolError('Detailed floor plans are available from the Studio plan. Tell the user they can upgrade in the building panel ("Calculate floor plans").');
    }
    if (!t.ctx.floorplans) throw new ToolError('The floor plan service is not running. The user can try again later in the building panel.');
    const { picked } = buildingsOf(t, i.buildingIds);
    if (!picked.length) throw new ToolError('The scenario has no building that can get floor plans (detailed buildings with sections, or fan point houses). Generate or detail buildings first.');
    const skip = picked.filter((b) => !plannable(b));
    const go = picked.filter(plannable);
    if (!go.length) {
      throw new ToolError(`No floor plans for ${skip.map(nameOf).join(', ')}: only detailed buildings (with sections) and fan point houses get them. Volumes and free massing need unit plans first (plan_units).`);
    }
    const credits = getCredits(t.ctx, t.user.id);
    const available = t.user.plan_type === 'FREE' ? credits.free : credits.license;
    const cost = t.ctx.cfg.floorplanCost;
    if (available < cost) throw new ToolError(`Not enough credits: ${available} available, ${cost} needed per building. The user can top up in the app.`);
    if (!t.onFloorPlans) throw new ToolError('The app is not connected – the user can start the floor plans in the building panel.');
    const now = Date.now();
    for (const b of go) requested.set(reqKey(t, b.id), now);
    t.onFloorPlans({ evaluationId: currentEvaluation(t).id, buildingIds: go.map((b) => b.id), effort: i.effort ?? 'normal' });
    return {
      ok: true,
      started: go.map((b) => ({ id: b.id, name: nameOf(b) })),
      ...(skip.length ? { skipped: skip.map((b) => ({ id: b.id, name: nameOf(b), reason: 'not detailed – no floor plans' })) } : {}),
      creditsPerBuilding: cost,
      creditsAvailable: available,
      ...(available < cost * go.length ? { warning: `Credits may run out: ${available} available for ${go.length} buildings at ${cost} each.` } : {}),
      note: 'The app now runs the calculation (one to three minutes per building, one after the other) and shows progress in the building panel. Call get_floor_plans with waitSeconds (e.g. 120) to read the result.',
    };
  },
};

/* ---------------- get_floor_plans ---------------- */

const getInput = z
  .object({
    buildingIds: z.array(z.string().min(1)).max(30).optional(),
    waitSeconds: z.number().int().min(0).max(MAX_WAIT_S).optional(),
    details: z.boolean().optional(),
  })
  .strict();

const r1 = (n: unknown) => (typeof n === 'number' ? Math.round(n * 10) / 10 : n);
const running = (j: FloorplanJob | undefined) => !!j && (j.status === 'queued' || j.status === 'running');

/** Variante kurz: Wohnungen, Mix, Flächen, Stufe, Regelkonformität, Befunde, Hochhaus */
export function variantSummary(v: Obj, details = false): Obj {
  const m = v.metrics ?? {};
  const findings = (v.findings ?? []) as Obj[];
  const hard = findings.filter((f) => f.severity === 'hard');
  const warn = findings.filter((f) => f.severity !== 'hard');
  const hh = v.hochhaus as Obj | undefined;
  const units = (v.units ?? []) as Obj[];
  return {
    rank: v.rank,
    grade: v.grade,
    conform: v.conform,
    unitsPerFloor: m.wohnungen ?? units.length,
    mix: m.mix ?? {},
    livingAreaPerFloorM2: r1(m.wohnflaecheM2),
    gfaPerFloorM2: r1(m.bgfM2),
    efficiency: typeof m.effizienz === 'number' ? Math.round(m.effizienz * 100) / 100 : undefined,
    ...(hard.length ? { violations: hard.slice(0, details ? 20 : 5).map((f) => `${f.title}: ${f.message}`) } : {}),
    warnings: warn.length,
    ...(details && warn.length ? { warningTitles: [...new Set(warn.map((f) => String(f.title)))].slice(0, 15) } : {}),
    ...(hh
      ? {
          highRise: {
            core: hh.core ?? null,
            route: hh.route ?? null,
            built: !!hh.built,
            topFloorM: r1(hh.topFloorM),
            failedChecks: ((hh.checks ?? []) as Obj[]).filter((c) => c.status === 'fail').map((c) => c.title),
          },
        }
      : {}),
    ...(details
      ? {
          units: units.map((u) => ({ type: u.unitType, livingAreaM2: r1(u.woflvM2), persons: u.persons, rooms: ((u.rooms ?? []) as Obj[]).map((r) => `${r.label} ${r1(r.areaM2)} m²`) })),
        }
      : {}),
  };
}

function jobSummary(view: Obj, details: boolean): Obj {
  return {
    status: view.status,
    startedAt: view.createdAt,
    ...(view.finishedAt ? { finishedAt: view.finishedAt } : {}),
    ...(view.error ? { error: view.error } : {}),
    ...(view.status === 'queued' ? { queuePosition: view.position } : {}),
    ...(view.progress && (view.status === 'running' || view.status === 'queued') ? { progress: { section: view.progress.blockIndex, checked: view.progress.checked, found: view.progress.found } } : {}),
    settings: { buildingLaw: view.settings?.state, noise: view.settings?.noiseSource, windFromDeg: view.settings?.windFromDeg ?? null },
    sections: ((view.blocks ?? []) as Obj[]).map((b) => {
      const plan = b.plan as Obj | null;
      const variants = (plan?.variants ?? []) as Obj[];
      return {
        section: b.blockIndex,
        status: b.status,
        ...(b.reason ? { reason: b.reason } : {}),
        ...(plan?.notice_de ? { notice: plan.notice_de } : {}),
        variants: variants.length,
        ...(variants.length ? { best: variantSummary(variants[0]!, details) } : {}),
        ...(variants.length > 1 ? { others: variants.slice(1, 6).map((v) => ({ rank: v.rank, grade: v.grade, conform: v.conform, unitsPerFloor: v.metrics?.wohnungen, mix: v.metrics?.mix })) } : {}),
      };
    }),
  };
}

const getFloorPlans: ToolSpec<typeof getInput> = {
  name: 'get_floor_plans',
  kind: 'read',
  description:
    'Read the detailed floor plans of buildings in the open scenario (the latest calculation per building, started by the user or by start_floor_plans): status, and per section the number of variants and the best one – units per floor, unit mix, living area and GFA per floor, efficiency, grade A–C, conform (no hard rule violations), violations, high-rise core and failed high-rise checks. waitSeconds (up to 150) waits until running calculations have finished. details = true adds every unit with its rooms. "outdated" means the building changed after the calculation – the plans no longer fit.',
  input_schema: {
    type: 'object',
    properties: {
      buildingIds: { type: 'array', items: { type: 'string' }, description: 'Building ids (or names). Omit for all buildings that can get floor plans.' },
      waitSeconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_S, description: 'Wait up to this long for running calculations (0 = answer at once).' },
      details: { type: 'boolean', description: 'Include units and rooms of the best variant.' },
    },
    additionalProperties: false,
  },
  schema: getInput,
  async run(i, t) {
    const svc = t.ctx.floorplans;
    if (!svc) throw new ToolError('The floor plan service is not running.');
    const { picked } = buildingsOf(t, i.buildingIds);
    const targets = picked.filter(plannable);
    if (!targets.length) return { buildings: [], note: 'No building of the scenario can get floor plans (only detailed buildings and fan point houses).' };
    const deadline = Date.now() + (i.waitSeconds ?? 0) * 1000;
    const projectId = t.access.project.id;
    const state = () =>
      targets.map((b) => {
        const job = svc.latestFor(t.user.id, projectId, b.id);
        const asked = requested.get(reqKey(t, b.id));
        const pendingStart = !!asked && Date.now() - asked < START_GRACE_MS && (!job || Date.parse(job.createdAt) < asked - 2_000);
        return { b, job, pendingStart };
      });
    let s = state();
    while (Date.now() < deadline && s.some((x) => x.pendingStart || running(x.job))) {
      await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, deadline - Date.now()))));
      s = state();
    }
    // Gebäude jetzt (die App kann es während der Berechnung geändert haben, z. B. Teilung nach Lärm übernommen)
    const nowObjects = objectsOf(currentEvaluation(t));
    return {
      buildings: s.map(({ b, job, pendingStart }) => {
        const base = { id: b.id, name: nameOf(b) };
        if (!job) return { ...base, status: pendingStart ? 'starting' : 'none', ...(pendingStart ? {} : { note: 'No floor plans calculated in this session yet.' }) };
        const view = svc.view(job) as Obj;
        const cur = nowObjects.find((o) => o.id === b.id);
        const basis = (job.adoptBase ?? null) as Obj | null;
        const outdated = !!basis && shapeKey({ ...basis, id: b.id }) !== shapeKey(cur);
        return { ...base, ...jobSummary(view, !!i.details), ...(outdated ? { outdated: true } : {}), ...(pendingStart ? { note: 'A new calculation was requested and is starting; this is the previous one.' } : {}) };
      }),
      ...(s.some((x) => x.pendingStart || running(x.job)) ? { note: 'Still calculating – call again with waitSeconds to read the finished result. The user sees the progress in the building panel.' } : {}),
    };
  },
};

export const FLOOR_PLAN_TOOLS = [startFloorPlans, getFloorPlans] as unknown as ToolSpec[];
