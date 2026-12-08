// Amtliches Gelände (DGM1) und Brückendecks für die 3D-Szene, Prototyp 29.11.2026 (lib/dgm.ts, lib/bridges.ts).
//  GET /project/:projectId/terrain/dgm      → { url, width, height, bounds, min, max, resolutionM, source }  404 ohne Quelle
//  GET /project/:projectId/terrain/dgm/raster → Float32-Höhen (application/octet-stream; /api/files gibt nur Bilder/PDF aus)
//  GET /project/:projectId/terrain/bridges  → { decks, source }
// Der Ausschnitt kommt immer aus den Projektgrenzen (keine freien Koordinaten von außen).
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { Ctx } from '../context.js';
import { fromJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { requireProject } from '../lib/permissions.js';
import { projectBridges, projectDgm, type Bounds } from '../lib/dgm.js';

function projectBounds(raw: string | null | undefined): Bounds {
  const b = fromJson<number[]>(raw ?? null, []);
  if (b.length !== 4 || !b.every(Number.isFinite)) throw new HttpError(404, 'Project has no context area');
  return b as Bounds;
}

export function terrainRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/project', requireAuth(ctx));
  const pending = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    let p = pending.get(key) as Promise<T> | undefined;
    if (!p) {
      p = job().finally(() => pending.delete(key));
      pending.set(key, p);
    }
    return p;
  };

  r.get('/project/:projectId/terrain/dgm', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const b = projectBounds(access.project.context_bounds);
    if (ctx.cfg.offlineLayers) throw new HttpError(404, 'No official terrain model available for this area');
    const meta = await once(`dgm|${b.join(',')}`, () => projectDgm(ctx.cfg, b));
    if (!meta) throw new HttpError(404, 'No official terrain model available for this area');
    res.json({ ...meta, url: `/project/${access.project.id}/terrain/dgm/raster` });
  });

  r.get('/project/:projectId/terrain/dgm/raster', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const b = projectBounds(access.project.context_bounds);
    const meta = ctx.cfg.offlineLayers ? null : await once(`dgm|${b.join(',')}`, () => projectDgm(ctx.cfg, b));
    if (!meta) throw new HttpError(404, 'No official terrain model available for this area');
    const file = path.join(ctx.cfg.filesDir, meta.url.replace(/^\/api\/files\//, ''));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(fs.readFileSync(file));
  });

  r.get('/project/:projectId/terrain/bridges', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const b = projectBounds(access.project.context_bounds);
    if (ctx.cfg.offlineLayers) {
      res.json({ decks: [], source: null });
      return;
    }
    res.json(await once(`br|${b.join(',')}`, () => projectBridges(ctx.cfg, b)));
  });

  return r;
}
