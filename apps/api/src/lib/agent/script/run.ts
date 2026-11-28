/**
 * Skript-Läufer (Dok. 88 §3): ein Agent-Skript läuft in der Sandbox gegen eine Kopie des Szenarios. Schreibende Aufrufe
 * gehen durch dieselben Werkzeuge wie im Chat (create_custom_building, update_building, …) – also durch dieselben
 * Prüfungen –, aber nur auf die Kopie. Danach misst der Server (Kennzahlen vorher/nachher, Abstandsflächen, Sollwerte),
 * und nur wenn alles gelingt und kein Probelauf verlangt ist, wird das Ergebnis genau einmal gespeichert.
 */
import { z } from 'zod';
import { fromJson } from '../../../db.js';
import type { EvaluationRow } from '../../domain.js';
import { contextSolidsFor, contextSolidsOf, currentEvaluation, engineFn, objectCentre, objectsOf, saveObjects, siteCentre, streetsOf, summarize, ToolError, worldPolygon, type ToolCtx, type ToolSpec } from '../tools.js';
import { runInSandbox, SandboxLimitError } from './sandbox.js';

type Obj = Record<string, any>;
type P = { x: number; y: number };

export const MAX_WRITES = 200;

export const expectSchema = z
  .object({
    far: z.object({ min: z.number().optional(), max: z.number().optional() }).strict().optional(),
    gfa: z.object({ min: z.number().optional(), max: z.number().optional() }).strict().optional(),
    units: z.object({ min: z.number().optional(), max: z.number().optional() }).strict().optional(),
    siteCoverage: z.object({ min: z.number().optional(), max: z.number().optional() }).strict().optional(),
    buildings: z.object({ min: z.number().optional(), max: z.number().optional() }).strict().optional(),
    maxHeight: z.number().optional(),
    setbackViolations: z.number().int().min(0).optional(),
  })
  .strict();
export type Expectations = z.infer<typeof expectSchema>;

export interface Figures {
  gfa: number | null;
  far: number | null;
  siteCoverage: number | null;
  units: number | null;
  buildings: number;
  maxHeight: number;
}

export interface PlanShape {
  /** Umrisse relativ zum Grundstücksmittelpunkt (m, x = Ost, y = Nord) */
  zones: { kind: string; poly: [number, number][] }[];
  buildings: { id: string; poly: [number, number][]; floors: number; height: number; status: 'new' | 'changed' | 'same' }[];
  removed: { id: string; poly: [number, number][] }[];
  context?: { poly: [number, number][]; height: number }[];
}

export interface ScriptReport {
  changed: boolean;
  operations: string[];
  before: Figures;
  after: Figures;
  added: string[];
  removed: string[];
  modified: string[];
  setbacks: { violations: number; buildings: { buildingId: string; issues: string[]; maxDepth: number }[] } | null;
  expectations: { name: string; expected: string; actual: number | null; ok: boolean }[];
}

export interface ScriptOutcome {
  ok: boolean;
  error?: string;
  value?: unknown;
  logs: string[];
  report: ScriptReport;
  plan: PlanShape;
  objects: Obj[];
  beforeObjects: Obj[];
  stats: Obj[];
  calls: number;
  ms: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function figuresOf(objects: Obj[], stats: Obj[]): Figures {
  const v = (n: string) => {
    const x = stats.find((s) => s.name === n)?.value;
    return typeof x === 'number' && Number.isFinite(x) ? x : null;
  };
  const buildings = objects.filter((o) => o.type === 'building');
  return {
    gfa: v('GFA') === null ? null : Math.round(v('GFA')!),
    far: v('FLOOR_AREA_RATIO') === null ? null : r2(v('FLOOR_AREA_RATIO')!),
    siteCoverage: v('SITE_COVERAGE_RATIO') === null ? null : r2(v('SITE_COVERAGE_RATIO')!),
    units: v('NUMBER_OF_APTS') === null ? null : Math.round(v('NUMBER_OF_APTS')!),
    buildings: buildings.length,
    maxHeight: r1(Math.max(0, ...buildings.map(heightOf))),
  };
}

export function heightOf(o: Obj): number {
  const d = o.detailing ?? {};
  if (d.type === 'detailed') return Math.max(0, ...((d.blocks ?? []) as Obj[]).map((b) => (b.firstFloorHeight ?? 4) + Math.max(0, (b.numberOfFloors ?? 1) - 1) * (b.floorHeight ?? 3)));
  if (d.type === 'basic') return ((d.floors ?? []) as Obj[]).reduce((s, f) => s + (f.height ?? 0), 0);
  return Number(d.height) || 0;
}
export function floorsOf(o: Obj): number {
  const d = o.detailing ?? {};
  if (d.type === 'detailed') return Math.max(0, ...((d.blocks ?? []) as Obj[]).map((b) => b.numberOfFloors ?? 1));
  if (d.type === 'basic') return (d.floors ?? []).length;
  return Math.max(1, Math.round((Number(d.height) || 3) / 3));
}

/** Umriss eines Gebäudes in Weltkoordinaten (Linien mit Tiefe → Polygon über die Engine) */
async function outlineOf(o: Obj): Promise<P[]> {
  const fp = o.footprint;
  if (!fp) return [];
  let local: P[] = fp.type === 'polygon' ? fp.polygon : [];
  if (fp.type !== 'polygon') {
    try {
      const fo = await engineFn<(f: Obj) => P[]>('footprintOutline');
      local = fo(fp) ?? [];
    } catch {
      local = fp.points ?? [];
    }
  }
  const tr = o.transformation ?? {};
  const a = ((tr.rotation ?? 0) * Math.PI) / 180;
  return local.map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a) + (tr.position?.x ?? 0), y: p.x * Math.sin(a) + p.y * Math.cos(a) + (tr.position?.y ?? 0) }));
}

const rel = (poly: P[], ref: P | null): P[] => poly.map((p) => ({ x: r1(p.x - (ref?.x ?? 0)), y: r1(p.y - (ref?.y ?? 0)) }));
const tuple = (poly: P[]): [number, number][] => poly.map((p) => [p.x, p.y]);
const areaOf = (poly: P[]) => Math.abs(poly.reduce((s, p, i) => s + p.x * poly[(i + 1) % poly.length].y - poly[(i + 1) % poly.length].x * p.y, 0)) / 2;
const vertexCentre = (poly: P[]): P => poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });

/** Grundriss-Skizze für die Chat-Karte: Zonen, Gebäude (neu/geändert/gleich), entfernte Gebäude */
export async function planOf(before: Obj[], after: Obj[], t?: ToolCtx): Promise<PlanShape> {
  const ref = siteCentre(after) ?? siteCentre(before);
  const zones = after
    .filter((o) => o.type === 'zone' && o.properties?.isVisible !== false && (o.footprint?.polygon?.length ?? 0) >= 3)
    .map((z) => ({ kind: String(z.properties?.type ?? 'zone'), poly: tuple(rel(worldPolygon(z), ref)) }));
  const prev = new Map(before.filter((o) => o.type === 'building').map((o) => [o.id, JSON.stringify(o)]));
  const buildings: PlanShape['buildings'] = [];
  for (const o of after.filter((x) => x.type === 'building' && x.properties?.isVisible !== false)) {
    const old = prev.get(o.id);
    buildings.push({ id: o.id, poly: tuple(rel(await outlineOf(o), ref)), floors: floorsOf(o), height: r1(heightOf(o)), status: old === undefined ? 'new' : old === JSON.stringify(o) ? 'same' : 'changed' });
  }
  const afterIds = new Set(after.map((o) => o.id));
  const removed: PlanShape['removed'] = [];
  for (const o of before.filter((x) => x.type === 'building' && !afterIds.has(x.id))) removed.push({ id: o.id, poly: tuple(rel(await outlineOf(o), ref)) });
  const plan: PlanShape = { zones, buildings, removed };
  if (t && ref) {
    const ctxB = neighboursOf(t, after, 60).slice(0, 80);
    if (ctxB.length) plan.context = ctxB.map((c) => ({ poly: tuple(c.polygon.map((p) => ({ x: p.x, y: p.y }))), height: c.height }));
  }
  return plan;
}

/** Nachbargebäude im Umkreis (m) um das Grundstück, relativ zum Grundstücksmittelpunkt */
function neighboursOf(t: ToolCtx, objects: Obj[], radius: number): { id: string; polygon: P[]; height: number; distance: number }[] {
  const ev = currentEvaluation(t);
  const refPt = fromJson<[number, number]>(ev.reference_point, [0, 0]);
  if (!refPt[0]) return [];
  const row = t.ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(t.access.project.id) as { context_buildings?: string } | undefined;
  const solids = contextSolidsOf(fromJson<Obj[]>(row?.context_buildings, []), refPt);
  const centre = siteCentre(objects);
  if (!centre) return [];
  const site = siteZonePoly(objects);
  const out: { id: string; polygon: P[]; height: number; distance: number }[] = [];
  for (const s of solids) {
    const d = site.length ? Math.min(...s.polygon.map((p) => distPointPoly(p, site))) : Math.min(...s.polygon.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y)));
    if (d > radius) continue;
    out.push({ id: s.id, polygon: rel(s.polygon, centre), height: r1(s.height), distance: r1(d) });
  }
  return out.sort((a, b) => a.distance - b.distance);
}
function siteZonePoly(objects: Obj[]): P[] {
  const zones = objects.filter((o) => o.type === 'zone' && o.footprint?.polygon?.length);
  const z = zones.find((x) => x.properties?.type === 'site-boundary') ?? zones.find((x) => x.properties?.type === 'generative-zone');
  return z ? worldPolygon(z) : [];
}
function distPointPoly(p: P, poly: P[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return d;
}

/** Zone, die create_custom_building ohne zoneId nimmt (gleiche Regel wie buildCustomBuilding) */
function defaultZone(objects: Obj[], zoneId?: string): Obj | undefined {
  const zones = objects.filter((o) => o.type === 'zone' && o.footprint?.polygon?.length >= 3 && o.properties?.isVisible !== false);
  if (zoneId) return zones.find((z) => z.id === zoneId);
  const gen = zones.filter((z) => z.properties?.type === 'generative-zone');
  if (gen.length === 1) return gen[0];
  const site = zones.filter((z) => z.properties?.type === 'site-boundary');
  if (!gen.length && site.length === 1) return site[0];
  return undefined;
}

function zodMessage(err: z.ZodError, prefix: string): string {
  return `${prefix}: ${err.issues
    .slice(0, 4)
    .map((x) => `${x.path.join('.') || 'input'}: ${x.message}`)
    .join('; ')}`;
}

export interface RunScriptInput {
  code: string;
  dryRun?: boolean;
  expect?: Expectations;
  title?: string;
}

/**
 * Führt das Skript aus. `tools` = die Chat-Werkzeuge nach Name (zum Abspielen der schreibenden Aufrufe).
 * Speichert nichts – das macht der Aufrufer mit `commit`, wenn `ok`.
 */
export async function runScript(i: RunScriptInput, t: ToolCtx, tools: (name: string) => ToolSpec | undefined, seed = 1): Promise<ScriptOutcome> {
  const t0 = Date.now();
  const real: EvaluationRow = currentEvaluation({ ...t, draft: undefined });
  const draftCtx: ToolCtx = { ...t, draft: { ev: { ...real } } };
  const beforeObjects = objectsOf(real);
  const beforeStats = fromJson<Obj[]>(real.statistics, []);
  const logs: string[] = [];
  let logChars = 0;
  const operations: string[] = [];
  let writes = 0;

  const objectsNow = () => objectsOf(draftCtx.draft!.ev);
  const ref = () => siteCentre(objectsNow());

  const write = async (label: string, toolName: string, input: unknown, tctx: ToolCtx = draftCtx): Promise<unknown> => {
    // nur gelungene Änderungen zählen: abgelehnte Versuche (passt nicht, überschneidet) ändern nichts (Live-Test 28.11.2026)
    if (writes >= MAX_WRITES) throw new SandboxLimitError(`More than ${MAX_WRITES} changes in one script – split the work.`);
    const spec = tools(toolName);
    if (!spec) throw new Error(`${label} is not available.`);
    const parsed = spec.schema.safeParse(input);
    if (!parsed.success) throw new Error(zodMessage(parsed.error, label));
    try {
      const out = await spec.run(parsed.data, tctx);
      writes++;
      operations.push(spec.describe ? spec.describe(parsed.data, tctx) : label);
      return out;
    } catch (err) {
      if (err instanceof ToolError) throw new Error(`${label}: ${err.message}`);
      console.warn('[api] agent script: tool failed', toolName, err);
      throw new Error(`${label} failed unexpectedly.`);
    }
  };

  const host = async (name: string, args: unknown[]): Promise<unknown> => {
    switch (name) {
      case 'log': {
        const line = String(args[0] ?? '').slice(0, 1000);
        if (logChars < 4000) {
          logs.push(line);
          logChars += line.length;
        }
        return null;
      }
      case 'scene.zones': {
        const objs = objectsNow();
        const c = ref();
        return objs
          .filter((o) => o.type === 'zone' && o.properties?.isVisible !== false && (o.footprint?.polygon?.length ?? 0) >= 3)
          .map((z) => {
            const poly = rel(worldPolygon(z), c);
            return { id: z.id, kind: z.properties?.type ?? 'zone', name: z.properties?.name ?? null, area: r1(areaOf(poly)), centre: (() => { const m = vertexCentre(poly); return { x: r1(m.x), y: r1(m.y) }; })(), polygon: poly, streetEdges: ((z.properties?.streetHalfWidths ?? []) as number[]).map((h, k) => (h > 0 ? k : -1)).filter((k) => k >= 0), streets: streetsOf(z) };
          });
      }
      case 'scene.site': {
        const objs = objectsNow();
        const poly = siteZonePoly(objs);
        if (!poly.length) return null;
        const p = rel(poly, ref());
        return { polygon: p, area: r1(areaOf(p)) };
      }
      case 'scene.buildings':
      case 'scene.building': {
        const objs = objectsNow();
        const c = ref();
        const totals = await engineFn<(b: Obj) => Obj>('buildingTotals').catch(() => null);
        const f = (name === 'scene.building' ? { ids: [String(args[0])] } : (args[0] ?? {})) as Obj;
        const list: Obj[] = [];
        for (const o of objs.filter((x) => x.type === 'building')) {
          if (Array.isArray(f.ids) && !f.ids.includes(o.id)) continue;
          const fl = floorsOf(o);
          if (typeof f.minFloors === 'number' && fl < f.minFloors) continue;
          if (typeof f.maxFloors === 'number' && fl > f.maxFloors) continue;
          if (f.zoneId) {
            const z = objs.find((x) => x.id === f.zoneId);
            if (!z || !pointIn(objectCentre(o), worldPolygon(z))) continue;
          }
          let gfa: number | null = null;
          try {
            gfa = totals ? Math.round(Number(totals(o)?.gfa) || 0) : null;
          } catch {
            gfa = null;
          }
          list.push({ ...summarize(o, c), floors: fl, height: r1(heightOf(o)), gfa, outline: rel(await outlineOf(o), c) });
        }
        if (name === 'scene.building') {
          if (!list.length) throw new Error(`Building ${String(args[0])} not found.`);
          return list[0];
        }
        return list;
      }
      case 'scene.stats':
        return figuresOf(objectsNow(), fromJson<Obj[]>(draftCtx.draft!.ev.statistics, []));
      case 'scene.setbacks':
        return await setbacksOf(objectsNow(), null, contextSolidsFor(t));
      case 'scene.neighbours':
        return neighboursOf(draftCtx, objectsNow(), Math.max(10, Math.min(300, Number(args[0]) || 80))).slice(0, 60);

      case 'build.custom': {
        const input = { ...((args[0] ?? {}) as Obj) };
        if (input.position && typeof input.position === 'object') {
          // im Skript: Position relativ zum Grundstücksmittelpunkt → Werkzeug: relativ zur Zonenmitte
          const objs = objectsNow();
          const z = defaultZone(objs, input.zoneId);
          const c = ref();
          if (z && c) {
            const zc = vertexCentre(worldPolygon(z));
            input.position = { east: r2(Number(input.position.east ?? input.position.x ?? 0) + c.x - zc.x), north: r2(Number(input.position.north ?? input.position.y ?? 0) + c.y - zc.y) };
          }
        }
        const out = (await write('build.custom', 'create_custom_building', input)) as Obj;
        return { id: out?.building?.id, ...out };
      }
      case 'build.update': {
        const out = await write('build.update', 'update_building', { ...((args[1] ?? {}) as Obj), buildingId: String(args[0]) });
        return out;
      }
      case 'build.remove':
        return await write('build.remove', 'delete_objects', { ids: (args[0] as unknown[]).map(String) });
      case 'build.toTower':
        return await write('build.toTower', 'section_to_tower', { buildingId: String(args[0]), sectionIndex: Number(args[1] ?? 0), ...(args[2] !== undefined && args[2] !== null ? { extend: Number(args[2]) } : {}) });
      case 'build.facade': {
        const which = args[0];
        const patch = (args[1] ?? {}) as Obj;
        return await write('build.facade', 'set_facade_design', which === 'all' ? { ...patch, allBuildings: true } : { ...patch, buildingId: String(which) });
      }
      case 'build.planUnits': {
        const which = args[0];
        const mix = args[1] && typeof args[1] === 'object' ? args[1] : undefined;
        return await write('build.planUnits', 'plan_units', which === 'all' ? { allBuildings: true, ...(mix ? { mix } : {}) } : { buildingIds: (which as unknown[]).map(String), ...(mix ? { mix } : {}) });
      }
      case 'zone.generate': {
        const input = { ...((args[0] ?? {}) as Obj) };
        if (!input.zoneId) {
          const z = defaultZone(objectsNow());
          if (z) input.zoneId = z.id;
        }
        return await write('zone.generate', 'generate_zone', input);
      }
      default:
        throw new Error(`Unknown API call ${name}.`);
    }
  };

  const res = await runInSandbox(i.code, host, {}, seed);
  const objects = objectsNow();
  const stats = fromJson<Obj[]>(draftCtx.draft!.ev.statistics, []);
  const report = await reportOf(beforeObjects, beforeStats, objects, stats, operations, i.expect, contextSolidsFor(t));
  const plan = await planOf(beforeObjects, objects, t);
  return { ok: res.ok, error: res.error, value: res.value, logs, report, plan, objects, beforeObjects, stats, calls: res.calls, ms: Date.now() - t0 };
}

async function setbacksOf(objects: Obj[], only: Set<string> | null, context: unknown[] = []): Promise<ScriptReport['setbacks']> {
  if (!objects.some((o) => o.type === 'building')) return { violations: 0, buildings: [] };
  try {
    const check = await engineFn<(o: unknown[], r?: unknown, c?: unknown) => Obj>('scenarioSetbackCheck');
    const r = await check(objects, { enabled: true }, context);
    const by = new Map<string, { issues: Set<string>; maxDepth: number; bad: boolean }>();
    for (const a of r.areas as Obj[]) {
      if (only && !only.has(a.buildingId)) continue;
      const e = by.get(a.buildingId) ?? { issues: new Set<string>(), maxDepth: 0, bad: false };
      for (const x of a.issues as string[]) e.issues.add(x);
      e.maxDepth = Math.max(e.maxDepth, a.depth);
      if (!a.ok) e.bad = true;
      by.set(a.buildingId, e);
    }
    const buildings = [...by].filter(([, e]) => e.bad).map(([id, e]) => ({ buildingId: id, issues: [...e.issues], maxDepth: r1(e.maxDepth) }));
    return { violations: only ? buildings.length : Number(r.violations ?? buildings.length), buildings };
  } catch (err) {
    console.warn('[api] agent script: setback check failed', err);
    return null;
  }
}

export async function reportOf(beforeObjects: Obj[], beforeStats: Obj[], objects: Obj[], stats: Obj[], operations: string[], expect?: Expectations, context: unknown[] = []): Promise<ScriptReport> {
  const before = figuresOf(beforeObjects, beforeStats);
  const after = figuresOf(objects, stats);
  const prev = new Map(beforeObjects.map((o) => [o.id, JSON.stringify(o)]));
  const ids = new Set(objects.map((o) => o.id));
  const added = objects.filter((o) => !prev.has(o.id)).map((o) => o.id);
  const removed = beforeObjects.filter((o) => !ids.has(o.id)).map((o) => o.id);
  const modified = objects.filter((o) => prev.has(o.id) && prev.get(o.id) !== JSON.stringify(o)).map((o) => o.id);
  const changed = added.length + removed.length + modified.length > 0;
  const setbacks = changed ? await setbacksOf(objects, null, context) : null;
  const expectations: ScriptReport['expectations'] = [];
  if (expect) {
    const range = (name: string, r: { min?: number; max?: number } | undefined, actual: number | null) => {
      if (!r) return;
      const ok = actual !== null && (r.min === undefined || actual >= r.min - 1e-9) && (r.max === undefined || actual <= r.max + 1e-9);
      expectations.push({ name, expected: [r.min !== undefined ? `≥ ${r.min}` : '', r.max !== undefined ? `≤ ${r.max}` : ''].filter(Boolean).join(' '), actual, ok });
    };
    range('far', expect.far, after.far);
    range('gfa', expect.gfa, after.gfa);
    range('units', expect.units, after.units);
    range('siteCoverage', expect.siteCoverage, after.siteCoverage);
    range('buildings', expect.buildings, after.buildings);
    if (expect.maxHeight !== undefined) expectations.push({ name: 'maxHeight', expected: `≤ ${expect.maxHeight}`, actual: after.maxHeight, ok: after.maxHeight <= expect.maxHeight + 1e-9 });
    if (expect.setbackViolations !== undefined) {
      const v = setbacks?.violations ?? 0;
      expectations.push({ name: 'setbackViolations', expected: `≤ ${expect.setbackViolations}`, actual: v, ok: v <= expect.setbackViolations });
    }
  }
  return { changed, operations, before, after, added, removed, modified, setbacks, expectations };
}

/** Ergebnis speichern (einmal, mit Kennzahlen, Socket-Ereignis) */
export async function commitScript(t: ToolCtx, outcome: ScriptOutcome) {
  const ev = currentEvaluation({ ...t, draft: undefined });
  await saveObjects({ ...t, draft: undefined }, ev, outcome.objects);
}

function pointIn(p: P, poly: P[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

