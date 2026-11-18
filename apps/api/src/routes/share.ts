import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { evaluationFull, evaluationSummary, getEvaluation, projectToJson, type EvaluationRow } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, randomToken } from '../lib/ids.js';
import { accessFor, getProject, hasPerm, requireProject } from '../lib/permissions.js';
import { objectIdSchema, parse } from '../lib/validate.js';
import { projectContext } from './project.js';
import { listPlanEditsWithBase } from '../lib/planEditsLifecycle.js';

const P = PERMISSIONS;

interface ShareLinkRow {
  id: string;
  project_id: string;
  evaluation_id: string | null;
  token: string;
  created_by: string;
  expires_at: number | null;
  created_at: string;
  revoked_at: string | null;
}

export function shareRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/share-link', requireAuth(ctx));

  const toJson = (l: ShareLinkRow) => {
    const project = getProject(ctx, l.project_id);
    return {
      shareLinkId: l.id,
      _id: l.id,
      projectId: l.project_id,
      evaluationId: l.evaluation_id ?? undefined,
      projectName: project?.name ?? '',
      url: `${ctx.cfg.publicBaseUrl}/shared/project?token=${encodeURIComponent(l.token)}`,
      expiresAt: l.expires_at,
      createdAt: l.created_at,
      projectThumbnail: project?.thumbnail ?? null,
    };
  };

  r.post('/share-link', (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        projectId: objectIdSchema,
        expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
        evaluationId: objectIdSchema.optional(),
      }),
      req.body,
    );
    requireProject(ctx, user.id, body.projectId, P.CREATE_SHARE_LINK);
    if (body.evaluationId) {
      const ev = getEvaluation(ctx, body.evaluationId);
      if (!ev || ev.project_id !== body.projectId) throw new HttpError(404, 'Scenario not found');
    }
    const days = body.expiresInDays === undefined ? 7 : body.expiresInDays;
    const row: ShareLinkRow = {
      id: objectId(),
      project_id: body.projectId,
      evaluation_id: body.evaluationId ?? null,
      token: randomToken(32),
      created_by: user.id,
      expires_at: days === null ? null : Date.now() + days * 86400_000,
      created_at: nowIso(),
      revoked_at: null,
    };
    ctx.db
      .prepare(
        `INSERT INTO share_links (id, project_id, evaluation_id, token, created_by, expires_at, created_at)
         VALUES (@id, @project_id, @evaluation_id, @token, @created_by, @expires_at, @created_at)`,
      )
      .run(row);
    res.status(201).json(toJson(row));
  });

  r.get('/share-link', (req, res) => {
    const { user } = authOf(req);
    const rows = ctx.db
      .prepare(
        `SELECT s.* FROM share_links s JOIN projects p ON p.id = s.project_id
         WHERE s.created_by = ? AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?) AND p.deleted_at IS NULL
         ORDER BY s.created_at DESC`,
      )
      .all(user.id, Date.now()) as ShareLinkRow[];
    res.json(rows.map(toJson));
  });

  r.delete('/share-link/:shareLinkId', (req, res) => {
    const { user } = authOf(req);
    const row = ctx.db.prepare('SELECT * FROM share_links WHERE id = ?').get(req.params.shareLinkId) as ShareLinkRow | undefined;
    if (!row || row.revoked_at) throw new HttpError(404, 'Share link not found');
    const project = getProject(ctx, row.project_id);
    const allowed = row.created_by === user.id || (project && hasPerm(accessFor(ctx, user.id, project), P.REVOKE_SHARE_LINK));
    if (!allowed) throw new HttpError(403, 'You are not allowed to revoke this share link');
    ctx.db.prepare('UPDATE share_links SET revoked_at = ? WHERE id = ?').run(nowIso(), row.id);
    res.json({ success: true, shareLinkId: row.id });
  });

  /* ---------------- anonymous read-only access ---------------- */

  const resolveToken = (token: unknown): ShareLinkRow => {
    if (typeof token !== 'string' || token.length < 1 || token.length > 256) throw new HttpError(400, 'token is required');
    const row = ctx.db.prepare('SELECT * FROM share_links WHERE token = ?').get(token) as ShareLinkRow | undefined;
    if (!row || row.revoked_at) throw new HttpError(404, 'This share link is invalid or has been revoked.');
    if (row.expires_at !== null && row.expires_at <= Date.now()) throw new HttpError(404, 'This share link has expired.');
    if (!getProject(ctx, row.project_id)) throw new HttpError(404, 'This share link is invalid or has been revoked.');
    return row;
  };

  r.get('/shared/project', (req, res) => {
    const link = resolveToken(req.query.token);
    const project = getProject(ctx, link.project_id)!;
    const rows = (
      link.evaluation_id
        ? ctx.db.prepare('SELECT * FROM evaluations WHERE id = ?').all(link.evaluation_id)
        : ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at').all(project.id)
    ) as EvaluationRow[];
    const pj = projectToJson(ctx, project, null, { includeMembers: false });
    res.json({
      project: { ...pj, members: undefined, userPermissions: [P.READ_PROJECT], creator: { firstName: pj.creator.firstName, lastName: pj.creator.lastName } },
      evaluations: rows.map((e) => evaluationSummary(ctx, e)),
      evaluationId: link.evaluation_id ?? rows[0]?.id ?? null,
      context: projectContext(ctx, project),
      shareLink: { shareLinkId: link.id, expiresAt: link.expires_at, readOnly: true },
    });
  });

  r.get('/shared/project/evaluation/:evaluationId', (req, res) => {
    const link = resolveToken(req.query.token);
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev || ev.project_id !== link.project_id || (link.evaluation_id && link.evaluation_id !== ev.id)) {
      throw new HttpError(404, 'Scenario not found');
    }
    const full = evaluationFull(ctx, ev);
    res.json({ ...full, creator: { firstName: full.creator.firstName, lastName: full.creator.lastName } });
  });

  /** Grundriss-Bearbeitungen der Variante, nur lesend (bearbeitete Pläne erscheinen auch im Freigabe-Link) */
  r.get('/shared/project/evaluation/:evaluationId/plan-edits', (req, res) => {
    const link = resolveToken(req.query.token);
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev || ev.project_id !== link.project_id || (link.evaluation_id && link.evaluation_id !== ev.id)) {
      throw new HttpError(404, 'Scenario not found');
    }
    res.json({ edits: listPlanEditsWithBase(ctx.db, ev.project_id, ev.id) });
  });

  return r;
}
