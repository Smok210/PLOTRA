// Projekt-Export und -Import (lib/projectTransfer.ts). Der Export nimmt neben der Anmeldung auch einen lesenden API-Schlüssel
// (Bearer hk_…) – damit holt `npm run pull-project` ein Projekt vom Server in die lokale Entwicklungsumgebung, ohne Passwort.
import { Router, type Request } from 'express';
import type { Ctx } from '../context.js';
import { authenticateToken, authOf, bearer, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { requireProject } from '../lib/permissions.js';
import { exportProject, importProject, userOfReadKey } from '../lib/projectTransfer.js';

function readerOf(ctx: Ctx, req: Request): string {
  const token = bearer(req);
  const key = userOfReadKey(ctx, token);
  if (key) return key.id;
  if (token?.startsWith('hk_')) throw new HttpError(401, 'Invalid API key');
  return authenticateToken(ctx, token).user.id;
}

export function projectTransferRouter(ctx: Ctx): Router {
  const r = Router();

  // eigene und geteilte Projekte (für die Auswahl beim Holen)
  r.get('/project-export', (req, res) => {
    const userId = readerOf(ctx, req);
    const rows = ctx.db
      .prepare(
        `SELECT DISTINCT p.id, p.name, p.city, p.district, p.updated_at FROM projects p LEFT JOIN project_members m ON m.project_id = p.id
         WHERE p.deleted_at IS NULL AND (p.creator_id = ? OR m.user_id = ?) ORDER BY p.updated_at DESC`
      )
      .all(userId, userId);
    res.json(rows);
  });

  r.get('/project-export/:projectId', (req, res) => {
    const userId = readerOf(ctx, req);
    requireProject(ctx, userId, String(req.params.projectId));
    res.json(exportProject(ctx, String(req.params.projectId)));
  });

  r.post('/project-import', requireAuth(ctx), (req, res) => {
    const { user } = authOf(req);
    res.status(201).json(importProject(ctx, user.id, req.body));
  });

  return r;
}
