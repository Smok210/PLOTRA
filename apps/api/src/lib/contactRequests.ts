/**
 * Anfragen an das Team: Demo buchen (Seite /book-demo) und Business-Tarif (Tarife). Bisher gingen sie nur per Mail an
 * MAIL_CONTACT; jetzt liegen sie zusätzlich in `contact_requests`, damit nichts verloren geht, wenn kein SMTP eingerichtet ist
 * oder die Mail untergeht. Die Verwaltung listet sie (Abschnitt Anfragen) und markiert sie als erledigt.
 * Je Nutzer höchstens 5 Anfragen in 24 Stunden.
 */
import type { Ctx } from '../context.js';
import { audit } from './admin.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso, objectId } from './ids.js';
import { sendMail } from './mail.js';

export const REQUEST_KINDS = ['demo', 'enterprise'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_STATUS = ['new', 'done'] as const;

export interface DemoInput {
  company?: string;
  phone?: string;
  message: string;
  preferred?: string;
}

const MAX_JE_TAG = 5;
const fullName = (u: UserRow) => [u.first_name, u.last_name].filter(Boolean).join(' ');

export function createContactRequest(ctx: Ctx, user: UserRow, kind: RequestKind, input: Partial<DemoInput> = {}) {
  const seit = new Date(Date.now() - 86400_000).toISOString();
  const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM contact_requests WHERE user_id = ? AND created_at >= ?').get(user.id, seit) as { n: number }).n;
  if (n >= MAX_JE_TAG) throw new HttpError(429, 'Too many requests. Please try again later.');
  const row = {
    id: objectId(),
    kind,
    user_id: user.id,
    email: user.email,
    name: fullName(user) || null,
    company: input.company?.trim() || null,
    phone: input.phone?.trim() || null,
    message: input.message?.trim() || null,
    preferred: input.preferred?.trim() || null,
    created_at: nowIso(),
  };
  ctx.db
    .prepare(
      `INSERT INTO contact_requests (id, kind, user_id, email, name, company, phone, message, preferred, status, created_at)
       VALUES (@id, @kind, @user_id, @email, @name, @company, @phone, @message, @preferred, 'new', @created_at)`,
    )
    .run(row);
  const was = kind === 'demo' ? 'eine Demo' : 'den Business-Tarif';
  sendMail(ctx, {
    to: ctx.cfg.smtp.contact,
    subject: `${kind === 'demo' ? 'Demo-Anfrage' : 'Business-Anfrage'} von ${user.email}`,
    paragraphs: [
      `${row.name ?? user.email} (${user.email}) interessiert sich für ${was}.`,
      ...(row.company ? [`Firma: ${row.company}`] : []),
      ...(row.phone ? [`Telefon: ${row.phone}`] : []),
      ...(row.preferred ? [`Wunschtermin: ${row.preferred}`] : []),
      ...(row.message ? [`Nachricht: ${row.message}`] : []),
      'Die Anfrage steht auch in der Verwaltung unter Anfragen.',
    ],
    internal: true,
  });
  return { id: row.id };
}

export function listContactRequests(ctx: Ctx, status?: string) {
  const where = status && (REQUEST_STATUS as readonly string[]).includes(status) ? 'WHERE r.status = ?' : '';
  const rows = ctx.db
    .prepare(
      `SELECT r.id, r.kind, r.user_id AS userId, r.email, r.name, r.company, r.phone, r.message, r.preferred, r.status, r.note,
              r.created_at AS created, r.handled_at AS handled, h.email AS handledBy, u.plan_type AS plan
       FROM contact_requests r LEFT JOIN users h ON h.id = r.handled_by LEFT JOIN users u ON u.id = r.user_id
       ${where} ORDER BY r.status = 'new' DESC, r.created_at DESC LIMIT 200`,
    )
    .all(...(where ? [status] : []));
  const offen = (ctx.db.prepare("SELECT COUNT(*) AS n FROM contact_requests WHERE status = 'new'").get() as { n: number }).n;
  return { requests: rows, open: offen };
}

export function updateContactRequest(ctx: Ctx, admin: UserRow, id: string, patch: { status?: (typeof REQUEST_STATUS)[number]; note?: string }) {
  const vorher = ctx.db.prepare('SELECT status, note FROM contact_requests WHERE id = ?').get(id) as { status: string; note: string | null } | undefined;
  if (!vorher) throw new HttpError(404, 'Request not found');
  const status = patch.status ?? vorher.status;
  const note = patch.note !== undefined ? patch.note.trim().slice(0, 2000) || null : vorher.note;
  const erledigt = status === 'done' && vorher.status !== 'done';
  ctx.db
    .prepare(
      `UPDATE contact_requests SET status = ?, note = ?,
         handled_by = CASE WHEN ? THEN ? WHEN ? = 'new' THEN NULL ELSE handled_by END,
         handled_at = CASE WHEN ? THEN ? WHEN ? = 'new' THEN NULL ELSE handled_at END
       WHERE id = ?`,
    )
    .run(status, note, erledigt ? 1 : 0, admin.id, status, erledigt ? 1 : 0, nowIso(), status, id);
  audit(ctx, admin.id, 'request.update', 'request', id, { status, ...(patch.note !== undefined ? { note: true } : {}) });
  return listContactRequests(ctx);
}
