/**
 * Verwaltung · Serverfehler: unerwartete Fehler der API (Antwort 500) dauerhaft ablegen, damit sie nach einem Neustart oder
 * Ausrollen noch sichtbar sind (das Container-Log beginnt dann neu).
 * - Abgelegt werden Zeit, Methode, Pfad (ohne Abfrage, IDs → :id, damit keine Tokens oder Suchbegriffe hineingeraten), Nutzer,
 *   Meldung, Stack und ausgerollter Stand. Es bleiben die letzten 2000.
 * - Ein Fehler, den es in den letzten 24 Stunden noch nicht gab (gleiche Meldung, Methode, Pfad), geht als kurze Mail an
 *   ADMIN_EMAILS; höchstens MAX_MAILS je Tag und Prozess, damit eine Fehlerwelle das Postfach nicht flutet.
 * - Die Verwaltung zeigt sie gruppiert nach Meldung und Pfad (häufigste zuerst) und die neuesten einzeln.
 */
import type { Request } from 'express';
import type { Ctx } from '../context.js';
import { audit } from './admin.js';
import { revision } from './adminSystem.js';
import type { UserRow } from './auth.js';
import { nowIso } from './ids.js';
import { sendMail } from './mail.js';

const BEHALTEN = 2000;
const MAX_MAILS = 10;
let mailTag = '';
let mailsHeute = 0;

/** /api/projects/6b07…/renders/abc → /api/projects/:id/renders/:id */
export function normalizePath(p: string): string {
  return (
    p
      .split('?')[0]
      .split('/')
      .map((s) => (/^[0-9a-f]{16,}$/i.test(s) || /^[0-9a-f-]{32,36}$/i.test(s) || /^\d+$/.test(s) || s.length > 40 ? ':id' : s))
      .join('/')
      .slice(0, 300) || '/'
  );
}

export function recordServerError(ctx: Ctx, err: unknown, req: Request) {
  const e = err as { message?: unknown; stack?: unknown; name?: unknown } | null;
  const message = String((e && (e.message ?? e.name)) ?? err ?? 'Unbekannter Fehler').slice(0, 1000);
  const stack = typeof e?.stack === 'string' ? e.stack.slice(0, 6000) : null;
  const pfad = normalizePath(req.originalUrl ?? req.url ?? '/');
  const seit = new Date(Date.now() - 86400_000).toISOString();
  const bekannt = !!ctx.db.prepare('SELECT 1 FROM server_errors WHERE message = ? AND method = ? AND path = ? AND created_at >= ? LIMIT 1').get(message, req.method, pfad, seit);
  const zeit = nowIso();
  const stand = revision();
  ctx.db
    .prepare('INSERT INTO server_errors (created_at, method, path, user_id, message, stack, revision) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(zeit, req.method, pfad, req.auth?.user?.id ?? null, message, stack, stand);
  ctx.db.prepare('DELETE FROM server_errors WHERE id <= (SELECT MAX(id) FROM server_errors) - ?').run(BEHALTEN);
  if (!bekannt) melden(ctx, { message, method: req.method, pfad, zeit, stand });
}

/** Neuer Fehler → kurze interne Mail an die Verwalter (gedeckelt je Tag) */
function melden(ctx: Ctx, f: { message: string; method: string; pfad: string; zeit: string; stand: string | null }) {
  if (!ctx.cfg.adminEmails.length) return;
  const tag = f.zeit.slice(0, 10);
  if (tag !== mailTag) {
    mailTag = tag;
    mailsHeute = 0;
  }
  if (mailsHeute >= MAX_MAILS) return;
  mailsHeute++;
  for (const to of ctx.cfg.adminEmails) {
    sendMail(ctx, {
      to,
      subject: `PLOTRA: neuer Serverfehler – ${f.message.slice(0, 80)}`,
      paragraphs: [
        `${f.method} ${f.pfad}`,
        `Meldung: ${f.message}`,
        `Zeit: ${f.zeit}${f.stand ? ` · Stand ${f.stand}` : ''}`,
        mailsHeute === MAX_MAILS ? `Das war die ${MAX_MAILS}. Meldung heute; weitere neue Fehler stehen nur in der Verwaltung.` : 'Gleiche Fehler in den nächsten 24 Stunden werden nicht erneut gemeldet.',
      ],
      action: { label: 'Serverfehler ansehen', url: `${ctx.cfg.publicBaseUrl.replace(/\/$/, '')}/admin/errors` },
      internal: true,
    });
  }
}

export function listServerErrors(ctx: Ctx, days: number) {
  const d = Math.min(365, Math.max(1, Math.floor(Number(days) || 7)));
  const since = new Date(Date.now() - d * 86400_000).toISOString();
  const groups = ctx.db
    .prepare(
      `SELECT message, method, path, COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last, COUNT(DISTINCT user_id) AS users
       FROM server_errors WHERE created_at >= ? GROUP BY message, method, path ORDER BY n DESC, last DESC LIMIT 50`,
    )
    .all(since) as { message: string; method: string; path: string; n: number; first: string; last: string; users: number }[];
  const rows = ctx.db
    .prepare(
      `SELECT e.id, e.created_at AS time, e.method, e.path, e.user_id AS userId, u.email, e.message, e.stack, e.revision
       FROM server_errors e LEFT JOIN users u ON u.id = e.user_id WHERE e.created_at >= ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100`,
    )
    .all(since);
  const count24 = (ctx.db.prepare('SELECT COUNT(*) AS n FROM server_errors WHERE created_at >= ?').get(new Date(Date.now() - 86400_000).toISOString()) as { n: number }).n;
  const total = (ctx.db.prepare('SELECT COUNT(*) AS n FROM server_errors WHERE created_at >= ?').get(since) as { n: number }).n;
  return { days: d, total, count24, groups, rows };
}

export function clearServerErrors(ctx: Ctx, admin: UserRow) {
  const n = ctx.db.prepare('DELETE FROM server_errors').run().changes;
  audit(ctx, admin.id, 'errors.clear', 'system', null, { deleted: n });
  return n;
}
