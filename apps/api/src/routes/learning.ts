/**
 * Lernen aus Korrekturen (Dok. 52 §3): Stand für den Nutzer und Verwaltung für Admins (E-Mail in ADMIN_EMAILS).
 *
 *   GET  /api/learning/status                         → { mode, office, admin, effective }   (angemeldet)
 *   GET  /api/admin/learning/notices                  → { notices }                          (Admin)
 *   POST /api/admin/learning/notices/:id/read         → { ok }
 *   GET  /api/admin/learning/versions?scope=&key=     → { versions, scopes }                 (ohne scope: alle Ebenen)
 *   POST /api/admin/learning/rollback                 → { version }   Rumpf { scope, key?, toVersion }
 *   POST /api/admin/learning/run                      → { global, offices }   Auswertung sofort (sonst entprellt)
 *   GET  /api/admin/learning/report                   → { rows }   häufigste Korrekturen (ohne Projektbezug)
 *
 * Die Einstellung selbst (users.settings.learning: 'on' | 'office' | 'off') schreibt PATCH /user/settings.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { fromJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import {
  effectiveLearned, feedbackReport, isLearningAdmin, learningModeOf, officeOf, rollbackPreferences, runLearning, type PrefVersionRow,
} from '../lib/learning.js';
import { parse } from '../lib/validate.js';

const versionView = (v: PrefVersionRow) => ({
  id: v.id,
  scope: v.scope,
  key: v.scope_key,
  version: v.version,
  prefs: fromJson(v.prefs, {}),
  evidence: fromJson(v.evidence, {}),
  summary_de: v.summary_de,
  reason: v.reason,
  basedOn: v.based_on,
  createdAt: v.created_at,
  createdBy: v.created_by,
  gate: v.gate ?? 'none',
  gateSummary: (fromJson<{ summary_de?: string }>(v.gate_detail, {}).summary_de ?? null),
});

export function learningRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/learning', requireAuth(ctx));
  r.use('/admin/learning', requireAuth(ctx), (req: Request, _res: Response, next: NextFunction) => {
    if (!isLearningAdmin(ctx, authOf(req).user)) throw new HttpError(403, 'Only administrators can manage learned preferences.');
    next();
  });

  r.get('/learning/status', (req, res) => {
    const { user } = authOf(req);
    const eff = effectiveLearned(ctx, user);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ mode: learningModeOf(user), office: officeOf(user).label, admin: isLearningAdmin(ctx, user), effective: eff?.info ?? null });
  });

  r.get('/admin/learning/notices', (_req, res) => {
    const rows = ctx.db.prepare('SELECT * FROM learning_notices ORDER BY id DESC LIMIT 200').all() as {
      id: number; created_at: string; kind: string; scope: string; scope_key: string; version: number; summary_de: string; detail: string; read_at: string | null;
    }[];
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      notices: rows.map((n) => ({ id: n.id, createdAt: n.created_at, kind: n.kind, scope: n.scope, key: n.scope_key, version: n.version, summary_de: n.summary_de, detail: fromJson(n.detail, {}), readAt: n.read_at })),
    });
  });

  r.post('/admin/learning/notices/:id/read', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'id: must be a positive integer');
    const n = ctx.db.prepare('UPDATE learning_notices SET read_at = COALESCE(read_at, ?) WHERE id = ?').run(new Date().toISOString(), id).changes;
    if (!n) throw new HttpError(404, 'Notice not found');
    res.json({ ok: true });
  });

  r.get('/admin/learning/versions', (req, res) => {
    const q = parse(z.object({ scope: z.enum(['global', 'office']).optional(), key: z.string().max(200).optional() }), req.query);
    const rows = (q.scope
      ? ctx.db.prepare('SELECT * FROM learned_preferences WHERE scope = ? AND scope_key = ? ORDER BY version DESC').all(q.scope, q.scope === 'global' ? '' : (q.key ?? ''))
      : ctx.db.prepare('SELECT * FROM learned_preferences ORDER BY scope DESC, scope_key, version DESC LIMIT 500').all()) as PrefVersionRow[];
    const scopes = ctx.db
      .prepare('SELECT scope, scope_key AS key, MAX(version) AS version FROM learned_preferences GROUP BY scope, scope_key ORDER BY scope DESC, scope_key')
      .all();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ versions: rows.map(versionView), scopes });
  });

  r.post('/admin/learning/rollback', (req, res) => {
    const body = parse(z.object({ scope: z.enum(['global', 'office']), key: z.string().max(200).optional(), toVersion: z.number().int().min(0) }), req.body);
    const key = body.scope === 'global' ? '' : (body.key ?? '');
    if (body.scope === 'office' && !key) throw new HttpError(400, 'key: the office is required');
    const exists = ctx.db.prepare('SELECT 1 FROM learned_preferences WHERE scope = ? AND scope_key = ? LIMIT 1').get(body.scope, key);
    if (!exists) throw new HttpError(404, 'No learned preferences for this scope');
    if (body.toVersion !== 0 && !ctx.db.prepare('SELECT 1 FROM learned_preferences WHERE scope = ? AND scope_key = ? AND version = ?').get(body.scope, key, body.toVersion)) {
      throw new HttpError(404, 'Version not found');
    }
    const v = rollbackPreferences(ctx, body.scope, key, body.toVersion, authOf(req).user.id);
    res.json({ version: versionView(v) });
  });

  r.post('/admin/learning/run', (_req, res) => {
    const r0 = runLearning(ctx);
    res.json({ global: r0.global ? versionView(r0.global) : null, offices: r0.offices.map(versionView) });
  });

  r.get('/admin/learning/report', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rows: feedbackReport(ctx) });
  });

  return r;
}
