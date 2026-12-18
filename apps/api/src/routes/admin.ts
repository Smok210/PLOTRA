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
 *   GET   /api/admin/audit?limit&offset&action&target
 *   GET   /api/admin/users.csv?… · POST /api/admin/users/:id/reset-mail · PUT /api/admin/users/:id/note { note }
 *   GET   /api/admin/projects/:id · POST /api/admin/projects/:id/shares/:shareId/revoke
 *   GET   /api/admin/system · GET/POST /api/admin/backups
 *   GET/POST /api/admin/notifications · PATCH/DELETE /api/admin/notifications/:id
 *   GET   /api/admin/agent/script-errors?limit → gesammelte Skriptfehler des Assistenten und gepflegte Hinweise (Dok. 88 Stufe 5)
 */
import { listScriptErrors, SCRIPT_API_VERSION, SCRIPT_HINTS } from '../lib/agent/script/scriptLog.js';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { PLANS } from '../lib/catalog.js';
import { HttpError } from '../lib/errors.js';
import { loadFloorplan } from '../lib/floorplans.js';
import { isModuleRow, releaseModulePattern, setPatternMeta, validateModulePattern, type PatternUse } from '../lib/modulePatterns.js';
import { deleteGeneralPattern, getGeneralPattern, getOfficePattern, listGeneralPatterns, markReviewed, planPatternView, reviewQueue, similarInQueue, statsFor, reworkFor, saveGeneralPattern, setGeneralStatus, type PlanPatternSource } from '../lib/unitPatterns.js';
import { fromJson } from '../db.js';
import {
  adjustCredits,
  adminSearch,
  audit,
  auditCsv,
  csvCell,
  isAdmin,
  LICENSE_STATUSES,
  listAudit,
  listFlags,
  listProjects,
  listUsers,
  overview,
  PLAN_TYPES,
  projectDetail,
  restoreProject,
  revokeSession,
  revokeShare,
  sendResetMail,
  setFlag,
  setNote,
  signOutUser,
  type ListQuery,
  updateUser,
  USER_STATUSES,
  userDetail,
  usersCsv,
} from '../lib/admin.js';
import { AUDIENCES, backupNow, createNotification, deleteNotification, LEVELS, listBackups, listNotifications, sendTestMail, systemStatus, updateNotification } from '../lib/adminSystem.js';
import { listRenders, parseRenderQuery } from '../lib/adminRenders.js';
import { clearServerErrors, listServerErrors } from '../lib/serverErrors.js';
import { metricsSnapshot } from '../lib/metrics.js';
import { listCredits, parseCreditQuery } from '../lib/adminCredits.js';
import { exportUserData } from '../lib/adminExport.js';
import { adminUnsubscribe, listNewsletter, newsletterCsv } from '../lib/newsletter.js';
import { adminRemoveWaitlist, listWaitlist, waitlistCsv } from '../lib/warteliste.js';
import { listContactRequests, REQUEST_STATUS, updateContactRequest } from '../lib/contactRequests.js';
import { parse } from '../lib/validate.js';
import { recheckPlanPatterns } from '../lib/patternRecheck.js';
import { startImpact } from '../lib/patternImpact.js';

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
  // Lernendes API-Gedächtnis des Assistenten (Dok. 88 Stufe 5): gesammelte Skriptfehler, häufigste zuerst
  r.get('/admin/agent/script-errors', (req, res) => res.json({ apiVersion: SCRIPT_API_VERSION, hints: SCRIPT_HINTS, errors: listScriptErrors(ctx, Number(req.query.limit ?? 100) || 100) }));
  r.get('/admin/meta', (_req, res) =>
    res.json({ plans: PLANS.map((p) => ({ planType: p.planType, title: p.title, credits: p.credits })), planTypes: PLAN_TYPES, statuses: USER_STATUSES, licenseStatuses: LICENSE_STATUSES }),
  );

  r.get('/admin/search', (req, res) => res.json(adminSearch(ctx, typeof req.query.q === 'string' ? req.query.q : '')));
  r.get('/admin/users', (req, res) => res.json(listUsers(ctx, listQuery(req, ['plan', 'status']))));
  // vor /admin/users/:id: CSV mit denselben Filtern
  r.get('/admin/users.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="plotra-nutzer-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(usersCsv(ctx, listQuery(req, ['plan', 'status'])));
  });
  r.get('/admin/users/:id/export', (req, res) => {
    const id = String(req.params.id);
    const daten = exportUserData(ctx, authOf(req).user, id);
    res.setHeader('Content-Disposition', `attachment; filename="plotra-auskunft-${id}-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(daten);
  });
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
  r.post('/admin/users/:id/sessions/:sid/revoke', (req, res) => res.json(revokeSession(ctx, authOf(req).user, String(req.params.id), String(req.params.sid))));
  r.post('/admin/users/:id/signout', (req, res) => res.json(signOutUser(ctx, authOf(req).user, String(req.params.id))));
  r.post('/admin/users/:id/reset-mail', (req, res) => res.json(sendResetMail(ctx, authOf(req).user, String(req.params.id))));
  r.put('/admin/users/:id/note', (req, res) => {
    const body = parse(z.object({ note: z.string().max(4000) }), req.body);
    res.json(setNote(ctx, authOf(req).user, String(req.params.id), body.note));
  });

  r.get('/admin/projects', (req, res) => res.json(listProjects(ctx, listQuery(req, ['owner', 'deleted']))));
  r.get('/admin/projects/:id', (req, res) => res.json(projectDetail(ctx, String(req.params.id))));
  r.post('/admin/projects/:id/restore', (req, res) => res.json(restoreProject(ctx, authOf(req).user, String(req.params.id))));
  r.post('/admin/projects/:id/shares/:shareId/revoke', (req, res) => res.json(revokeShare(ctx, authOf(req).user, String(req.params.id), String(req.params.shareId))));

  r.get('/admin/renders', (req, res) => res.json(listRenders(ctx, parseRenderQuery(req.query as Record<string, unknown>))));

  r.get('/admin/requests', (req, res) => res.json(listContactRequests(ctx, typeof req.query.status === 'string' ? req.query.status : undefined)));
  r.patch('/admin/requests/:id', (req, res) =>
    res.json(updateContactRequest(ctx, authOf(req).user, String(req.params.id), parse(z.object({ status: z.enum(REQUEST_STATUS).optional(), note: z.string().max(2000).optional() }), req.body))),
  );
  r.get('/admin/newsletter', (req, res) =>
    res.json(
      listNewsletter(ctx, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: Number(req.query.limit) || 100,
        offset: Number(req.query.offset) || 0,
      }),
    ),
  );
  r.get('/admin/newsletter.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="plotra-newsletter-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(newsletterCsv(ctx, authOf(req).user, csvCell));
  });
  r.post('/admin/newsletter/:id/unsubscribe', (req, res) => {
    adminUnsubscribe(ctx, authOf(req).user, String(req.params.id));
    res.json({ ok: true });
  });
  r.get('/admin/waitlist', (req, res) =>
    res.json(
      listWaitlist(ctx, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: Number(req.query.limit) || 100,
        offset: Number(req.query.offset) || 0,
      }),
    ),
  );
  r.get('/admin/waitlist.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="plotra-warteliste-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(waitlistCsv(ctx, authOf(req).user, csvCell));
  });
  r.post('/admin/waitlist/:id/remove', (req, res) => {
    adminRemoveWaitlist(ctx, authOf(req).user, String(req.params.id));
    res.json({ ok: true });
  });
  r.get('/admin/credits', (req, res) => res.json(listCredits(ctx, parseCreditQuery(req.query as Record<string, unknown>))));
  r.get('/admin/metrics', (_req, res) => res.json(metricsSnapshot()));
  r.get('/admin/errors', (req, res) => res.json(listServerErrors(ctx, Number(req.query.days ?? 7))));
  r.delete('/admin/errors', (req, res) => res.json({ deleted: clearServerErrors(ctx, authOf(req).user) }));

  // Musterbibliothek (Dok. 131 Stufe 2): Warteschlange der Büromuster, Freigabe für alle (Kopie PLOTRA-…), Ablehnung mit Grund,
  // allgemeine Bibliothek an/aus/löschen; jede Aktion im Protokoll
  // Dok. 131 §6.3: ähnliche Vorschläge mehrerer Büros gebündelt (gleicher Typ, gleiche Räume, gleiche Baumstruktur)
  r.get('/admin/unit-patterns/queue', (_req, res) => {
    const rows = reviewQueue(ctx);
    // Dok. 131 §18: ähnlich auch zu allgemeinen Mustern (zusammenführen statt doppelt freigeben)
    const sim = similarInQueue([...rows, ...listGeneralPatterns(ctx)]);
    const stats = statsFor(ctx, rows, null);
    const rework = reworkFor(ctx, rows, null);
    res.json({ patterns: rows.map((p) => planPatternView(p, { admin: true, stats: stats.get(p.id), rework: rework.get(p.id), similar: sim.get(`${p.office_key}|${p.id}`) })) });
  });
  r.post('/admin/unit-patterns/queue/:office/:id/release', async (req, res) => {
    const office = String(req.params.office);
    const id = String(req.params.id);
    const row = getOfficePattern(ctx, office, id);
    if (!row || row.review !== 'pending') throw new HttpError(404, 'No pending pattern with this id.');
    // Zimmer- und Büromodule (Dok. 121 §18): gleiche Vorlage unter PLOTRA-Z-…, ohne Generator
    if (isModuleRow(row)) {
      const { label } = parse(z.object({ label: z.string().trim().min(10).max(120).optional() }), req.body ?? {});
      const v = validateModulePattern(fromJson<unknown>(row.pattern, null));
      if (!v.pattern) throw new HttpError(422, v.errors.join(' '));
      const g = releaseModulePattern({ ...v.pattern, id: row.id }, label);
      const admin = authOf(req).user;
      const gen = saveGeneralPattern(ctx, admin, { ...g, unitTypes: [g.kind] }, null, office);
      setPatternMeta(ctx, gen.office_key, gen.id, row.use_id as PatternUse, 'module');
      markReviewed(ctx, office, id, 'released', null, g.id);
      audit(ctx, admin.id, 'unit-pattern.release', 'unit_pattern', g.id, { from: id, office, kind: 'module' });
      res.json({ pattern: planPatternView(getGeneralPattern(ctx, g.id)!, { admin: true }) });
      return;
    }
    const fp = await loadFloorplan();
    if (!fp?.releasePlanPattern) throw new HttpError(503, 'The floor plan generator cannot release patterns on this server.');
    const { label } = parse(z.object({ label: z.string().trim().min(10).max(120).optional() }), req.body ?? {});
    const src = fromJson<PlanPatternSource | null>(row.source ?? '{}', null);
    const g = fp.releasePlanPattern({ ...fromJson<Record<string, unknown>>(row.pattern, {}), ...(label ? { label_de: label } : {}) });
    const admin = authOf(req).user;
    const gen = saveGeneralPattern(ctx, admin, g, src, office);
    markReviewed(ctx, office, id, 'released', null, g.id);
    audit(ctx, admin.id, 'unit-pattern.release', 'unit_pattern', g.id, { from: id, office });
    res.json({ pattern: planPatternView(gen, { admin: true }) });
  });
  // Dok. 131 §18 Vorschlag 6: fast gleiche Muster (Prüfliste und/oder allgemeine, Büro '*') zu einem allgemeinen Muster zusammenführen.
  // Das erste Muster führt (Türen, Absichten); die Spannen umfassen alle. Vorschläge gelten danach als freigegeben (mit Verweis),
  // allgemeine Vorlagen werden ausgeschaltet (nicht gelöscht).
  r.post('/admin/unit-patterns/merge', async (req, res) => {
    const { items, label } = parse(
      z.object({ items: z.array(z.object({ office: z.string().min(1).max(200), id: z.string().min(1).max(80) })).min(2).max(12), label: z.string().trim().min(10).max(120).optional() }),
      req.body ?? {},
    );
    const rows = items.map((it) => {
      const row = getOfficePattern(ctx, it.office, it.id);
      if (!row) throw new HttpError(404, `Pattern ${it.id} not found`);
      if (it.office !== '*' && row.review !== 'pending') throw new HttpError(409, `Pattern ${it.id} is not waiting for review.`);
      return row;
    });
    if (rows.some(isModuleRow)) throw new HttpError(422, 'Only apartment patterns can be merged so far.');
    const fp = await loadFloorplan();
    if (!fp?.mergePlanPatterns) throw new HttpError(503, 'The floor plan generator cannot merge patterns on this server.');
    const sources = rows.map((r) => ({ pattern: fromJson<Record<string, unknown>>(r.pattern, {}), request: fromJson<Partial<PlanPatternSource>>(r.source ?? '{}', {}).request }));
    const out = fp.mergePlanPatterns(sources, label ? { label_de: label } : {});
    if (!out.ok || !out.pattern) {
      res.status(422).json({ merged: false, errors: out.errors, checks: out.checks });
      return;
    }
    const admin = authOf(req).user;
    const lead = rows[0]!;
    const gen = saveGeneralPattern(ctx, admin, out.pattern, fromJson<PlanPatternSource | null>(lead.source ?? '{}', null), lead.office_key === '*' ? lead.origin_office ?? null : lead.office_key);
    for (const r of rows) {
      if (r.office_key === '*') {
        if (r.id !== gen.id) setGeneralStatus(ctx, r.id, 'off');
      } else markReviewed(ctx, r.office_key, r.id, 'released', 'Mit ähnlichen Mustern zu einem allgemeinen Muster zusammengeführt', gen.id);
    }
    audit(ctx, admin.id, 'unit-pattern.merge', 'unit_pattern', gen.id, { from: items });
    res.json({ merged: true, pattern: planPatternView(gen, { admin: true }), checks: out.checks });
  });
  // Dok. 131 §18: Wirkung an den Prüfgebäuden (neu) berechnen – Büromuster der Prüfliste oder allgemeines Muster (office '*')
  r.post('/admin/unit-patterns/impact/:office/:id', (req, res) => {
    const office = String(req.params.office);
    const id = String(req.params.id);
    const row = getOfficePattern(ctx, office, id);
    if (!row) throw new HttpError(404, 'Pattern not found');
    if (isModuleRow(row)) throw new HttpError(422, 'The impact on test buildings is only computed for apartment patterns so far.');
    const started = startImpact(ctx, office, id);
    res.status(started ? 202 : 200).json({ started });
  });
  r.post('/admin/unit-patterns/queue/:office/:id/reject', (req, res) => {
    const office = String(req.params.office);
    const id = String(req.params.id);
    const row = getOfficePattern(ctx, office, id);
    if (!row || row.review !== 'pending') throw new HttpError(404, 'No pending pattern with this id.');
    const { note } = parse(z.object({ note: z.string().trim().max(500).optional() }), req.body ?? {});
    markReviewed(ctx, office, id, 'rejected', note ?? null, null);
    audit(ctx, authOf(req).user.id, 'unit-pattern.reject', 'unit_pattern', id, { office, note: note ?? null });
    res.json({ ok: true });
  });
  // Dok. 131 §9: Muster aus Plänen mit dem aktuellen Generator nachprüfen (force = auch schon geprüfte)
  r.post('/admin/unit-patterns/recheck', async (req, res) => {
    const { force } = parse(z.object({ force: z.boolean().optional() }), req.body ?? {});
    const sum = await recheckPlanPatterns(ctx, { force: !!force });
    audit(ctx, authOf(req).user.id, 'unit-pattern.recheck', 'unit_pattern', '*', { ...sum });
    res.json(sum);
  });
  // Dok. 131 §7: „Zurück ans Büro“ mit Notiz – das Büro überarbeitet das Muster und schlägt es erneut vor
  r.post('/admin/unit-patterns/queue/:office/:id/return', (req, res) => {
    const office = String(req.params.office);
    const id = String(req.params.id);
    const row = getOfficePattern(ctx, office, id);
    if (!row || row.review !== 'pending') throw new HttpError(404, 'No pending pattern with this id.');
    const { note } = parse(z.object({ note: z.string().trim().min(1).max(500) }), req.body ?? {});
    markReviewed(ctx, office, id, 'returned', note, null);
    audit(ctx, authOf(req).user.id, 'unit-pattern.return', 'unit_pattern', id, { office, note });
    res.json({ ok: true });
  });
  r.get('/admin/unit-patterns/general', (_req, res) => {
    const rows = listGeneralPatterns(ctx);
    const stats = statsFor(ctx, rows, null);
    const rework = reworkFor(ctx, rows, null);
    const sim = similarInQueue(rows);
    res.json({ patterns: rows.map((p) => planPatternView(p, { admin: true, stats: stats.get(p.id), rework: rework.get(p.id), similar: sim.get(`${p.office_key}|${p.id}`) })) });
  });
  r.patch('/admin/unit-patterns/general/:id', (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['active', 'off']) }), req.body);
    const id = String(req.params.id);
    if (!getGeneralPattern(ctx, id)) throw new HttpError(404, 'Pattern not found');
    const row = setGeneralStatus(ctx, id, status)!;
    audit(ctx, authOf(req).user.id, `unit-pattern.${status === 'active' ? 'on' : 'off'}`, 'unit_pattern', id);
    res.json({ pattern: planPatternView(row, { admin: true }) });
  });
  r.delete('/admin/unit-patterns/general/:id', (req, res) => {
    const id = String(req.params.id);
    if (!deleteGeneralPattern(ctx, id)) throw new HttpError(404, 'Pattern not found');
    audit(ctx, authOf(req).user.id, 'unit-pattern.delete', 'unit_pattern', id);
    res.json({ ok: true });
  });

  r.get('/admin/system', async (_req, res) => res.json(await systemStatus(ctx)));
  r.post('/admin/mail-test', async (req, res) => res.json(await sendTestMail(ctx, authOf(req).user)));
  r.get('/admin/backups', (_req, res) => res.json(listBackups(ctx)));
  r.post('/admin/backups', async (req, res) => res.json(await backupNow(ctx, authOf(req).user)));

  const notification = z.object({
    level: z.enum(LEVELS),
    message: z.string().trim().min(1, 'Message must not be empty').max(500),
    activeFrom: z.string().nullable().optional(),
    activeUntil: z.string().nullable().optional(),
    audience: z.enum(AUDIENCES).optional(),
  });
  r.get('/admin/notifications', (_req, res) => res.json({ notifications: listNotifications(ctx) }));
  r.post('/admin/notifications', (req, res) => res.json({ notifications: createNotification(ctx, authOf(req).user, parse(notification, req.body)) }));
  r.patch('/admin/notifications/:id', (req, res) =>
    res.json({ notifications: updateNotification(ctx, authOf(req).user, String(req.params.id), parse(notification.partial(), req.body)) }),
  );
  r.delete('/admin/notifications/:id', (req, res) => res.json({ notifications: deleteNotification(ctx, authOf(req).user, String(req.params.id)) }));

  r.get('/admin/flags', (_req, res) => res.json({ flags: listFlags(ctx) }));
  r.put('/admin/flags/:key', (req, res) => {
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    res.json({ flags: setFlag(ctx, authOf(req).user, String(req.params.key), body.enabled) });
  });

  r.get('/admin/audit.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="plotra-protokoll-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(
      auditCsv(ctx, {
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        target: typeof req.query.target === 'string' ? req.query.target : undefined,
      }),
    );
  });
  r.get('/admin/audit', (req, res) =>
    res.json({
      rows: listAudit(ctx, Number(req.query.limit) || 100, Number(req.query.offset) || 0, {
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        target: typeof req.query.target === 'string' ? req.query.target : undefined,
      }),
    }),
  );
  return r;
}
