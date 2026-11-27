/**
 * Verwaltung (lib/admin.ts): nur für ADMIN_EMAILS.
 *   GET   /api/admin/status                 → { admin }            (angemeldet; zeigt der App, ob die Verwaltung erscheint)
 *   GET   /api/admin/overview               → Kennzahlen
 *   GET   /api/admin/meta                   → Tarife, Status, Lizenzstatus (Auswahllisten)
 *   GET   /api/admin/users?q&plan&status&sort&dir&limit&offset
 *   GET   /api/admin/users/:id
 *   PATCH /api/admin/users/:id              { plan?, status?, licenseStatus?, emailConfirmed?, resetCredits? }
 *   POST  /api/admin/users/:id/credits      { pool, amount, reason }
 *   POST  /api/admin/users/:id/signout
 *   GET   /api/admin/projects?q&owner&deleted&sort&dir&limit&offset
 *   GET   /api/admin/flags · PUT /api/admin/flags/:key { enabled }
 *   GET   /api/admin/audit?limit&offset
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { PLANS } from '../lib/catalog.js';
import { HttpError } from '../lib/errors.js';
import {
  adjustCredits, isAdmin, LICENSE_STATUSES, listAudit, listFlags, listProjects, listUsers, overview, PLAN_TYPES, setFlag, signOutUser, updateUser,
  USER_STATUSES, userDetail, type ListQuery,
} from '../lib/admin.js';
import { parse } from '../lib/validate.js';

const listQuery = (req: Request, filters: string[]): ListQuery => {
  const s = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
  return {
    q: s('q'),
    sort: s('sort'),
    dir: s('dir') === 'asc' ? 'asc' : 'desc',
    limit: Number(s('limit')) || undefined,
    offset: Number(s('offset')) || undefined,
    filters: Object.fromEntries(filters.map((f) => [f, s(f)])),
  };
};

export function adminRouter(ctx: Ctx): Router {
  const r = Router();
  r.get('/admin/status', requireAuth(ctx), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ admin: isAdmin(ctx, authOf(req).user) });
  });
  // alles weitere unter /admin nur für Verwalter (auch /admin/learning, das learningRouter bedient)
  r.use('/admin', requireAuth(ctx), (req: Request, res: Response, next: NextFunction) => {
    if (!isAdmin(ctx, authOf(req).user)) throw new HttpError(403, 'Only administrators can use the administration.');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  r.get('/admin/overview', (_req, res) => res.json(overview(ctx)));
  r.get('/admin/meta', (_req, res) =>
    res.json({ plans: PLANS.map((p) => ({ planType: p.planType, title: p.title, credits: p.credits })), planTypes: PLAN_TYPES, statuses: USER_STATUSES, licenseStatuses: LICENSE_STATUSES }),
  );

  r.get('/admin/users', (req, res) => res.json(listUsers(ctx, listQuery(req, ['plan', 'status']))));
  r.get('/admin/users/:id', (req, res) => res.json(userDetail(ctx, String(req.params.id))));
  r.patch('/admin/users/:id', (req, res) => {
    const body = parse(
      z.object({
        plan: z.enum(PLAN_TYPES).optional(),
        status: z.enum(USER_STATUSES).optional(),
        licenseStatus: z.enum(LICENSE_STATUSES).optional(),
        emailConfirmed: z.boolean().optional(),
        resetCredits: z.boolean().optional(),
      }),
      req.body,
    );
    res.json(updateUser(ctx, authOf(req).user, String(req.params.id), body));
  });
  r.post('/admin/users/:id/credits', (req, res) => {
    const body = parse(z.object({ pool: z.enum(['free', 'license']), amount: z.number().int().min(-1_000_000).max(1_000_000), reason: z.string().max(200).default('') }), req.body);
    res.json(adjustCredits(ctx, authOf(req).user, String(req.params.id), body.pool, body.amount, body.reason));
  });
  r.post('/admin/users/:id/signout', (req, res) => res.json(signOutUser(ctx, authOf(req).user, String(req.params.id))));

  r.get('/admin/projects', (req, res) => res.json(listProjects(ctx, listQuery(req, ['owner', 'deleted']))));

  r.get('/admin/flags', (_req, res) => res.json({ flags: listFlags(ctx) }));
  r.put('/admin/flags/:key', (req, res) => {
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    res.json({ flags: setFlag(ctx, authOf(req).user, String(req.params.key), body.enabled) });
  });

  r.get('/admin/audit', (req, res) => res.json({ rows: listAudit(ctx, Number(req.query.limit) || 100, Number(req.query.offset) || 0) }));
  return r;
}
