import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson } from '../db.js';
import { engineLoadError, loadEngine, runEngine, type PlotraEngine } from '../engine.js';
import { PoolError } from '../enginePool.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { DEFAULT_GLOBAL_INPUTS } from '../lib/defaults.js';
import { getEvaluation } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { createLimiter, rateLimit } from '../lib/rateLimit.js';
import { requireProject } from '../lib/permissions.js';
import { objectIdSchema, parse } from '../lib/validate.js';
import { cachedNoise } from '../lib/environment/index.js';
import { serviceNoiseOf } from '../lib/environment/teilung.js';

const P = PERMISSIONS;
const obj = z.record(z.string(), z.unknown());

async function engineOrFail(): Promise<PlotraEngine> {
  const engine = await loadEngine();
  if (!engine) {
    throw new HttpError(
      503,
      `The geometry engine (@plotra/engine) is not available. Build packages/engine first (npm run build -w packages/engine).${
        engineLoadError() ? ` Cause: ${engineLoadError()}` : ''
      }`,
    );
  }
  return engine;
}

function fn(engine: PlotraEngine, name: string): (req: unknown) => unknown {
  const f = engine[name];
  if (typeof f !== 'function') throw new HttpError(503, `@plotra/engine does not export ${name}()`);
  return f as (req: unknown) => unknown;
}

/** Runs an engine function; engine exceptions become a ComputeResult with success:false (HTTP 200). */
async function run(res: Response, call: () => unknown, shape: (r: unknown) => unknown = (r) => r) {
  try {
    const result = await call();
    res.json(shape(result));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.warn('[api] engine error', err);
    res.json({ plotraObjects: [], messages: [{ message: err instanceof Error ? err.message : String(err) }], success: false });
  }
}

function normalizeComputeResult(r: unknown) {
  const o = (r ?? {}) as Record<string, unknown>;
  return { ...o, plotraObjects: o.plotraObjects ?? [], messages: o.messages ?? [], success: o.success ?? true };
}

export function computeRouter(ctx: Ctx): Router {
  const r = Router();
  const limiter = createLimiter(ctx.cfg.computePerMinute, 60 * 1000);
  r.use('/compute', requireAuth(ctx), rateLimit(limiter, (req) => req.auth?.user.id ?? null, 'Too many calculations in a short time. Please wait a moment.'));

  const projectAccess = (req: Request, projectId: string) => requireProject(ctx, authOf(req).user.id, projectId, P.CREATE_EVALUATION);

  r.post('/compute/generate-on-parcel/:evaluationId', async (req, res) => {
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    projectAccess(req, ev.project_id);
    const body = parse(
      z.object({ generativeZone: obj, inputs: obj, plotraObjects: z.array(obj).max(1000), globalInputs: obj }).passthrough(),
      req.body,
    );
    const engine = await engineOrFail();
    const generate = fn(engine, 'generateOnParcel');
    await run(
      res,
      () =>
        generate({
          ...body,
          evaluationId: ev.id,
          projectId: ev.project_id,
          referencePoint: fromJson(ev.reference_point, [0, 0]),
          // the app sends a new seed per click ("Generieren" → new variant); otherwise the scenario seed
          seed: typeof body.variantSeed === 'number' && Number.isFinite(body.variantSeed) ? Math.floor(body.variantSeed) : ev.seed,
          variation: typeof body.variation === 'number' ? body.variation : 0,
        }),
      normalizeComputeResult,
    );
  });

  // Tiefgarage nach dem Generieren (22.11.2026): generate-on-parcel mit `deferGarage` liefert die Gebäude sofort und Garagenaufträge;
  // die App schickt sie mit den Objekten der Zone hierher (Rechenpool) und setzt die Garage danach ein
  r.post('/compute/plan-garage/:evaluationId', async (req, res) => {
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    projectAccess(req, ev.project_id);
    const body = parse(z.object({ garageJobs: z.array(obj).max(50), plotraObjects: z.array(obj).max(1000) }), req.body);
    const engine = await engineOrFail();
    fn(engine, 'planDeferredGarage');
    // die App bricht ab, sobald ihr Browser-Ergebnis fertig ist (meist nach unter einer Sekunde): dann rechnet der Server nicht zu Ende
    const ctrl = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) ctrl.abort();
    });
    try {
      const result = await runEngine('planDeferredGarage', [body], ctrl.signal);
      if (!ctrl.signal.aborted) res.json(normalizeComputeResult(result));
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof PoolError && err.code === 'POOL_ABORTED')) return;
      console.warn('[api] engine error', err);
      res.json({ plotraObjects: [], messages: [{ message: err instanceof Error ? err.message : String(err) }], success: false });
    }
  });

  // Abstandsflächen check of a scenario (§ 6 MBO, gleichlautend § 6 SächsBO und Art. 6 BayBO: 0,4 H, mindestens 3 m), see packages/engine/src/abstand.ts
  r.post('/compute/setback-check', async (req, res) => {
    const body = parse(z.object({ plotraObjects: z.array(obj).max(1000), rules: obj.optional(), context: z.array(obj).max(5000).optional() }), req.body);
    const engine = await engineOrFail();
    const check = fn(engine, 'scenarioSetbackCheck') as unknown as (o: unknown[], r?: unknown, c?: unknown) => unknown;
    await run(res, () => check(body.plotraObjects, body.rules, body.context));
  });

  r.post('/compute/regenerate-building', async (req, res) => {
    const body = parse(
      z
        .object({
          projectId: objectIdSchema,
          building: obj,
          blockPlanGenerationParamsList: z.array(obj),
          userProjectDefaults: obj,
          options: obj,
          /** Regel UMW-L12: Lärmwerte des Umweltdienstes, die die App für dieses Gebäude geladen hat (je Block und Seite) */
          environment: z
            .object({ blocks: z.array(z.object({ blockIndex: z.number().int().min(0).max(1000), sideNoise: z.record(z.string(), obj).optional() })).max(1000) })
            .optional(),
        })
        .passthrough(),
      req.body,
    );
    const access = projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    const regen = fn(engine, 'regenerateBuilding');
    // Regel UMW-L12: Lärmwerte für die Teilung – die der Server für diese Fassaden schon kennt (keine neue Abfrage), sonst die, die die
    // App geladen hat (nach einem Neustart des Servers); ohne beide fiele die Teilung nach Lärm bei jeder Änderung am Baukörper auf die
    // Teilung ohne Lärm zurück
    const known = cachedNoise(ctx, access.project, body.building);
    const environment = known ? { blocks: serviceNoiseOf({ blocks: known }) } : body.environment ?? null;
    const { environment: _e, ...rest } = body;
    void _e;
    await run(res, () => regen(environment?.blocks.length ? { ...rest, environment } : rest), normalizeComputeResult);
  });

  // one section of a detailed building → free-standing point tower (inner core); the rest of the
  // building stays as its own building(s). `rect`: explicit world rectangle (face push in the app), else automatic.
  r.post('/compute/section-to-tower', async (req, res) => {
    const pt = z.object({ x: z.number(), y: z.number() });
    const body = parse(
      z.object({ projectId: objectIdSchema, building: obj, sectionIndex: z.number().int().min(0), rect: z.array(pt).length(4).optional(), extend: z.number().min(0).max(40).optional() }).passthrough(),
      req.body,
    );
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    const toTower = fn(engine, 'sectionToTower') as unknown as (b: unknown, k: number, o: unknown) => unknown;
    await run(res, () => {
      const r = toTower(body.building, body.sectionIndex, { rect: body.rect, extend: body.extend, newId: () => crypto.randomUUID() }) as { buildings: { building: unknown }[]; messages: string[] };
      return { plotraObjects: r.buildings.map((a) => a.building), messages: r.messages.map((m) => ({ message: m })), success: true };
    }, normalizeComputeResult);
  });

  // unit mix optimiser ("Optimize unit mix"), see packages/engine/src/mix.ts
  r.post('/compute/optimize-unit-mix', async (req, res) => {
    const body = parse(
      z.object({
        projectId: objectIdSchema,
        buildings: z.array(obj).max(500),
        targetUnitDistribution: obj.optional(),
        userProjectDefaults: obj.optional(),
        fixedCounts: z.record(z.string(), z.number()).optional(),
      }),
      req.body,
    );
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    const optimize = fn(engine, 'optimizeUnitMix') as unknown as (r: unknown) => unknown;
    await run(res, () => optimize(body), normalizeComputeResult);
  });

  r.post('/compute/block-plan-typologies', async (req, res) => {
    const body = parse(
      z
        .object({
          projectId: objectIdSchema,
          block: obj,
          width: z.number(),
          transformation: obj,
          userProjectDefaults: obj,
          isStartGable: z.boolean(),
          isEndGable: z.boolean(),
        })
        .passthrough(),
      req.body,
    );
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    const typologies = fn(engine, 'getBlockPlanTypologies');
    try {
      res.json(await typologies(body));
    } catch (err) {
      res.json({ blockPlanTypologies: [], success: false, messages: [{ message: err instanceof Error ? err.message : String(err) }] });
    }
  });

  r.post('/compute/generate-on-block', async (req, res) => {
    const body = parse(
      z.object({ projectId: objectIdSchema, building: obj, blockPlanGenerationParams: obj, userProjectDefaults: obj }).passthrough(),
      req.body,
    );
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    if (typeof engine.generateOnBlock === 'function') {
      await run(res, () => engine.generateOnBlock!(body), normalizeComputeResult);
      return;
    }
    const regen = fn(engine, 'regenerateBuilding');
    await run(
      res,
      () =>
        regen({
          projectId: body.projectId,
          building: body.building,
          blockPlanGenerationParamsList: [body.blockPlanGenerationParams],
          userProjectDefaults: body.userProjectDefaults,
          options: {},
        }),
      normalizeComputeResult,
    );
  });

  r.post('/compute/create-detailed-building', async (req, res) => {
    const body = parse(
      z
        .object({ projectId: objectIdSchema, footprint: obj, transformation: obj, detailing: obj, buildingSpecification: obj })
        .passthrough(),
      req.body,
    );
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    if (typeof engine.createDetailedBuilding === 'function') {
      await run(res, () => engine.createDetailedBuilding!(body), normalizeComputeResult);
      return;
    }
    // Fallback: build a building object and let regenerateBuilding detail it.
    const spec = body.buildingSpecification as Record<string, unknown>;
    const buildingId = crypto.randomUUID();
    const blocks = ((body.detailing as { blocks?: unknown[] }).blocks ?? [{}]) as unknown[];
    const building = {
      id: buildingId,
      type: 'building',
      footprint: body.footprint,
      transformation: body.transformation,
      detailing: body.detailing,
      targets: spec.targetUnitDistribution ? { targetUnitDistribution: spec.targetUnitDistribution } : undefined,
      properties: { isLocked: false, isVisible: true },
    };
    const regen = fn(engine, 'regenerateBuilding');
    await run(
      res,
      () =>
        regen({
          projectId: body.projectId,
          building,
          blockPlanGenerationParamsList: blocks.map((_, i) => ({
            buildingId,
            blockIndex: i,
            isStartGable: i === 0 ? Boolean(spec.startIsGable) : false,
            isEndGable: i === blocks.length - 1 ? Boolean(spec.endIsGable) : false,
          })),
          userProjectDefaults: {
            blockPlanConfig: spec.blockPlanConfig ?? DEFAULT_GLOBAL_INPUTS.blockPlanConfig,
            parkingConfig: DEFAULT_GLOBAL_INPUTS.parkingConfig,
          },
          options: { targetUnitDistribution: spec.targetUnitDistribution, changedParameter: 'detailing' },
        }),
      normalizeComputeResult,
    );
  });

  r.post('/compute/street-network', async (req, res) => {
    const body = parse(z.object({ projectId: objectIdSchema, areas: z.array(obj) }).passthrough(), req.body);
    projectAccess(req, body.projectId);
    const engine = await engineOrFail();
    const streets = fn(engine, 'createStreetNetwork');
    try {
      const result = (await streets(body)) as Record<string, unknown>;
      res.json({ ...result, zones: result?.zones ?? [], messages: result?.messages ?? [], success: result?.success ?? true });
    } catch (err) {
      res.json({ zones: [], messages: [{ message: err instanceof Error ? err.message : String(err) }], success: false });
    }
  });

  const legacy = () => {
    throw new HttpError(501, 'The legacy GeoJSON compute endpoints are not supported. Use /compute/create-detailed-building.');
  };
  r.post('/compute/create-building', legacy);
  r.post('/compute/edit-building', legacy);

  return r;
}
