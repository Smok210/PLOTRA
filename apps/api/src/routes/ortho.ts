// Amtliches Luftbild (DOP) für den Projektausschnitt und Bäume aus dem Luftbild (orthophoto.ts, orthoTrees.ts).
//  GET  /project/:projectId/ortho                  → { services }   Kandidaten für das Projektgebiet (ohne Netzabruf)
//  GET  /project/:projectId/ortho/image?scope=…    → OrthoImage     Bild für das Projektgebiet (site) oder die Umgebung (surround,
//                                                                    je Seite + 4 × Breite wie die Außenkarte der Szene); 404 ohne Dienst
//  POST /project/:projectId/context-trees/ortho    { sensitivity }  Luftbild-Bäume neu erkennen und die Kontextbäume ergänzen
// Der Ausschnitt kommt immer aus den Projektgrenzen (keine freien Koordinaten von außen).
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { mergeOrthoTrees, type ContextTree } from '../lib/contextTrees.js';
import type { ContextBuilding } from '../lib/contextBuilder.js';
import { HttpError } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';
import { orthoImage, orthoServicesFor, serviceInfo, type Bounds, type OrthoImage } from '../lib/orthophoto.js';
import { orthoTrees } from '../lib/orthoTrees.js';
import { requireProject } from '../lib/permissions.js';
import { parse } from '../lib/validate.js';

/** wie Viewport.svelte: Außenkarte je Seite + 4 × Breite */
const SURROUND_EXP = 4;

function projectBounds(raw: string | null | undefined): Bounds {
  const b = fromJson<number[]>(raw ?? null, []);
  if (b.length !== 4 || !b.every(Number.isFinite)) throw new HttpError(404, 'Project has no context area');
  return b as Bounds;
}

export function surroundBounds(b: Bounds): Bounds {
  const dx = (b[2] - b[0]) * SURROUND_EXP;
  const dy = (b[3] - b[1]) * SURROUND_EXP;
  return [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
}

export function orthoRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/project', requireAuth(ctx));
  // gleiche Anfrage nur einmal gleichzeitig beim Landesdienst
  const pending = new Map<string, Promise<OrthoImage | null>>();

  r.get('/project/:projectId/ortho', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const b = projectBounds(access.project.context_bounds);
    res.json({ services: ctx.cfg.offlineLayers ? [] : orthoServicesFor(b).map(serviceInfo) });
  });

  r.get('/project/:projectId/ortho/image', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const q = parse(z.object({ scope: z.enum(['site', 'surround']).default('site'), service: z.string().max(40).optional() }), req.query);
    const site = projectBounds(access.project.context_bounds);
    const b = q.scope === 'surround' ? surroundBounds(site) : site;
    const key = `${q.service ?? ''}|${b.join(',')}`;
    let job = pending.get(key);
    if (!job) {
      job = orthoImage(ctx.cfg, b, { serviceId: q.service }).finally(() => pending.delete(key));
      pending.set(key, job);
    }
    const img = await job;
    if (!img) throw new HttpError(404, 'No official aerial photo available for this area');
    res.json(img);
  });

  r.post('/project/:projectId/context-trees/ortho', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, PERMISSIONS.UPDATE_PROJECT);
    const body = parse(z.object({ sensitivity: z.number().min(0).max(1).default(0.5) }), req.body ?? {});
    const p = access.project;
    const b = projectBounds(p.context_bounds);
    const buildings = fromJson<ContextBuilding[]>(p.context_buildings, []);
    const found = await orthoTrees(ctx.cfg, b, buildings, body.sensitivity);
    // vorige Luftbild-Bäume ersetzen; die übrigen Quellen bleiben
    const current = fromJson<ContextTree[]>(p.context_trees, []).filter((t) => t && t.source !== 'ortho');
    if (!found.service) {
      res.json({ trees: fromJson<ContextTree[]>(p.context_trees, []), added: 0, service: null });
      return;
    }
    const measured = current.filter((t) => t.source !== 'fill');
    const added = mergeOrthoTrees(measured, found.trees);
    // erkannte Kronen ersetzen die geschätzte Flächenfüllung in ihrer Nähe
    const near = (t: ContextTree) => added.some((a) => Math.hypot((a.position[0] - t.position[0]) * 111320 * Math.cos((t.position[1] * Math.PI) / 180), (a.position[1] - t.position[1]) * 110540) < 4);
    const fill = current.filter((t) => t.source === 'fill' && !near(t));
    const trees = [...measured, ...added, ...fill];
    ctx.db.prepare('UPDATE projects SET context_trees = ?, updated_at = ? WHERE id = ?').run(toJson(trees), nowIso(), p.id);
    res.json({ trees, added: added.length, service: serviceInfo(found.service) });
  });

  return r;
}
