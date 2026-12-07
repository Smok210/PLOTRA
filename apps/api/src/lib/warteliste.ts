/**
 * Warteliste der Closed Beta (Website): Interessenten mit Nachweis der Einwilligung, Double-Opt-in, Abmelden ohne Anmeldung.
 * Muster wie lib/newsletter.ts, aber ohne Konten.
 *
 * - POST /warteliste/anmelden → „pending“ + Bestätigungsmail; Link → Seite mit Knopf (POST) → „active“. Links öffnen erst eine
 *   Seite mit Knopf, damit Mail-Scanner, die Links vorab aufrufen, nichts bestätigen oder abmelden.
 * - Erneute Anmeldung aktualisiert Rolle, Grundstück und Quelle (nur mitgeschickte Felder).
 * - Antworten verraten nie, ob eine Adresse schon eingetragen ist.
 * - Abmelden/Entfernen: Status „removed“, Rolle und Grundstück werden gelöscht (Datensparsamkeit); Adresse und Zeitpunkte
 *   bleiben als Nachweis.
 * - Unbestätigte Einträge werden nach 30 Tagen gelöscht.
 */
import type { Ctx } from '../context.js';
import { audit } from './admin.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso, objectId, randomToken } from './ids.js';
import { sendMail } from './mail.js';

export type WaitlistStatus = 'pending' | 'active' | 'removed';
type Lang = 'de' | 'en';
interface Row {
  id: string;
  email: string;
  status: WaitlistStatus;
  lang: Lang;
  role: string | null;
  plot: string | null;
  source: string | null;
  token: string;
  consent_at: string | null;
  confirmed_at: string | null;
  removed_at: string | null;
  confirm_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WaitlistAnmeldung {
  email: string;
  lang?: Lang;
  rolle?: string;
  grundstueck?: string;
  quelle?: string;
}

/** Bestätigungsmail höchstens so oft je Adresse */
const ERNEUT_NACH_MS = 10 * 60_000;
/** unbestätigte Anmeldungen verfallen (Datensparsamkeit) */
const PENDING_TAGE = 30;

const norm = (e: string) => e.trim().toLowerCase();
const leer = (s: string | undefined) => (s === undefined ? undefined : s.trim() || null);
const basis = (ctx: Ctx) => ctx.cfg.publicBaseUrl.replace(/\/$/, '');
export const waitlistConfirmUrl = (ctx: Ctx, token: string) => `${basis(ctx)}/api/warteliste/bestaetigen?t=${token}`;
export const waitlistRemoveUrl = (ctx: Ctx, token: string) => `${basis(ctx)}/api/warteliste/abmelden?t=${token}`;

const byEmail = (ctx: Ctx, email: string) => ctx.db.prepare('SELECT * FROM waitlist WHERE email = ?').get(norm(email)) as Row | undefined;
const byToken = (ctx: Ctx, token: string) => (/^[\w-]{20,80}$/.test(token) ? (ctx.db.prepare('SELECT * FROM waitlist WHERE token = ?').get(token) as Row | undefined) : undefined);

const TEXTE = {
  de: {
    betreff: 'Bitte bestätigen Sie Ihren Eintrag in die Warteliste der PLOTRA-Beta',
    absatz: [
      'Sie haben sich auf plotra.ai für die Warteliste der PLOTRA-Beta eingetragen. Sobald ein Platz frei wird, melden wir uns bei Ihnen.',
      'Bitte bestätigen Sie den Eintrag über den Knopf. Wenn Sie sich nicht eingetragen haben, ignorieren Sie diese E-Mail einfach – ohne Bestätigung wird die Adresse nach 30 Tagen gelöscht.',
    ],
    knopf: 'Eintrag bestätigen',
  },
  en: {
    betreff: 'Please confirm your place on the PLOTRA beta waitlist',
    absatz: [
      "You joined the waitlist for the PLOTRA beta on plotra.ai. We'll get in touch as soon as a place becomes available.",
      "Please confirm with the button. If you didn't sign up, simply ignore this email – without confirmation the address is deleted after 30 days.",
    ],
    knopf: 'Confirm',
  },
} as const;

/** Anmeldung (Double-Opt-in). Antwortet immer gleich, damit niemand herausfindet, welche Adressen eingetragen sind. */
export function joinWaitlist(ctx: Ctx, a: WaitlistAnmeldung) {
  const email = norm(a.email);
  const lang: Lang = a.lang ?? 'de';
  const now = nowIso();
  aufraeumen(ctx);
  const cur = byEmail(ctx, email);
  const role = leer(a.rolle);
  const plot = leer(a.grundstueck);
  const source = leer(a.quelle);
  if (cur && cur.status !== 'removed') {
    // Angaben aktualisieren (nur mitgeschickte Felder)
    ctx.db
      .prepare('UPDATE waitlist SET role = ?, plot = ?, source = ?, updated_at = ? WHERE id = ?')
      .run(role === undefined ? cur.role : role, plot === undefined ? cur.plot : plot, source === undefined ? cur.source : source, now, cur.id);
    if (cur.status === 'active') return;
    if (cur.confirm_sent_at && Date.now() - Date.parse(cur.confirm_sent_at) < ERNEUT_NACH_MS) return;
  }
  // neu, nach Entfernen oder Bestätigungsmail erneut: neuer Token, alter Link gilt nicht mehr
  const token = randomToken(24);
  if (!cur) {
    ctx.db
      .prepare(
        `INSERT INTO waitlist (id, email, status, lang, role, plot, source, token, consent_at, confirm_sent_at, created_at, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(objectId(), email, lang, role ?? null, plot ?? null, source ?? null, token, now, now, now, now);
  } else {
    const neu = cur.status === 'removed';
    ctx.db
      .prepare(
        `UPDATE waitlist SET status = 'pending', lang = ?, role = ?, plot = ?, source = ?, token = ?, consent_at = ?, confirmed_at = NULL,
         removed_at = NULL, confirm_sent_at = ?, created_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        lang,
        role === undefined ? (neu ? null : cur.role) : role,
        plot === undefined ? (neu ? null : cur.plot) : plot,
        source === undefined ? (neu ? null : cur.source) : source,
        token,
        now,
        now,
        // nach Entfernen zählt die Frist für die Bestätigung neu
        neu ? now : cur.created_at,
        now,
        cur.id,
      );
  }
  const t = TEXTE[lang];
  sendMail(ctx, { to: email, subject: t.betreff, paragraphs: [...t.absatz], action: { label: t.knopf, url: waitlistConfirmUrl(ctx, token) }, internal: true });
}

/** unbestätigte Anmeldungen nach PENDING_TAGE löschen */
function aufraeumen(ctx: Ctx) {
  const grenze = new Date(Date.now() - PENDING_TAGE * 86400_000).toISOString();
  ctx.db.prepare("DELETE FROM waitlist WHERE status = 'pending' AND created_at < ?").run(grenze);
}

function entfernen(ctx: Ctx, id: string) {
  const now = nowIso();
  ctx.db.prepare("UPDATE waitlist SET status = 'removed', role = NULL, plot = NULL, removed_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
}

export function confirmWaitlistByToken(ctx: Ctx, token: string): Row | null {
  const r = byToken(ctx, token);
  if (!r) return null;
  if (r.status === 'pending') {
    const now = nowIso();
    ctx.db.prepare("UPDATE waitlist SET status = 'active', confirmed_at = ?, updated_at = ? WHERE id = ?").run(now, now, r.id);
  }
  return byToken(ctx, token) ?? null;
}

export function removeWaitlistByToken(ctx: Ctx, token: string): Row | null {
  const r = byToken(ctx, token);
  if (!r) return null;
  if (r.status !== 'removed') entfernen(ctx, r.id);
  return byToken(ctx, token) ?? null;
}

export const waitlistTokenLang = (ctx: Ctx, token: string): Lang => byToken(ctx, token)?.lang ?? 'de';
export const waitlistTokenStatus = (ctx: Ctx, token: string): WaitlistStatus | null => byToken(ctx, token)?.status ?? null;

/* ---------------- Verwaltung ---------------- */

export function listWaitlist(ctx: Ctx, q: { status?: string; q?: string; limit: number; offset: number }) {
  aufraeumen(ctx);
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.status && ['pending', 'active', 'removed'].includes(q.status)) {
    where.push('status = ?');
    args.push(q.status);
  }
  if (q.q?.trim()) {
    const like = `%${q.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(email LIKE ? ESCAPE '\\' OR role LIKE ? ESCAPE '\\' OR plot LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = ctx.db
    .prepare(
      `SELECT id, email, status, lang, role, plot, source, consent_at AS consentAt, confirmed_at AS confirmedAt, removed_at AS removedAt,
              created_at AS created
       FROM waitlist ${w} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, Math.min(500, Math.max(1, q.limit)), Math.max(0, q.offset));
  const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM waitlist ${w}`).get(...args) as { n: number }).n;
  const counts = Object.fromEntries(
    (ctx.db.prepare('SELECT status, COUNT(*) AS n FROM waitlist GROUP BY status').all() as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  );
  const bySource = ctx.db.prepare("SELECT COALESCE(source, '') AS source, COUNT(*) AS n FROM waitlist WHERE status = 'active' GROUP BY 1 ORDER BY n DESC").all();
  const byRole = ctx.db.prepare("SELECT COALESCE(role, '') AS role, COUNT(*) AS n FROM waitlist WHERE status = 'active' GROUP BY 1 ORDER BY n DESC").all();
  const seit = new Date(Date.now() - 30 * 86400_000).toISOString();
  const neu30 = (ctx.db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE status = 'active' AND confirmed_at >= ?").get(seit) as { n: number }).n;
  return { counts: { active: counts.active ?? 0, pending: counts.pending ?? 0, removed: counts.removed ?? 0 }, bySource, byRole, neu30, rows, total };
}

/** CSV der bestätigten Einträge, mit persönlichem Abmeldelink */
export function waitlistCsv(ctx: Ctx, admin: UserRow, csvCell: (v: unknown) => string) {
  const rows = ctx.db
    .prepare("SELECT email, lang, role, plot, source, consent_at, confirmed_at, token FROM waitlist WHERE status = 'active' ORDER BY confirmed_at")
    .all() as { email: string; lang: string; role: string | null; plot: string | null; source: string | null; consent_at: string | null; confirmed_at: string | null; token: string }[];
  audit(ctx, admin.id, 'waitlist.export', 'system', null, { rows: rows.length });
  const head = ['E-Mail', 'Sprache', 'Rolle', 'Grundstück', 'Quelle', 'Einwilligung', 'Bestätigt', 'Abmeldelink'];
  const lines = rows.map((r) => [r.email, r.lang, r.role, r.plot, r.source, r.consent_at, r.confirmed_at, waitlistRemoveUrl(ctx, r.token)].map(csvCell).join(';'));
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}

export function adminRemoveWaitlist(ctx: Ctx, admin: UserRow, id: string) {
  const r = ctx.db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new HttpError(404, 'Waitlist entry not found');
  if (r.status !== 'removed') entfernen(ctx, id);
  audit(ctx, admin.id, 'waitlist.remove', 'waitlist', id, { email: r.email });
}

/* ---------------- Texte der Seiten für Bestätigen und Abmelden (seite() aus lib/newsletter.ts) ---------------- */

export const WARTELISTE_SEITEN = {
  de: {
    bestaetigen: ['Eintrag bestätigen', 'Bitte bestätigen Sie, dass Sie auf die Warteliste der PLOTRA-Beta möchten.', 'Jetzt bestätigen'],
    bestaetigt: ['Danke, Sie stehen auf der Warteliste', 'Sobald ein Platz in der PLOTRA-Beta frei wird, melden wir uns per E-Mail bei Ihnen.'],
    abmelden: ['Von der Warteliste austragen', 'Möchten Sie nicht mehr auf der Warteliste der PLOTRA-Beta stehen?', 'Austragen'],
    abgemeldet: ['Sie sind ausgetragen', 'Sie stehen nicht mehr auf der Warteliste. Falls das ein Versehen war, können Sie sich auf plotra.ai jederzeit wieder eintragen.'],
    ungueltig: ['Link nicht gültig', 'Dieser Link ist nicht (mehr) gültig. Tragen Sie sich bei Bedarf auf plotra.ai neu ein.'],
  },
  en: {
    bestaetigen: ['Confirm your place', 'Please confirm that you would like to join the PLOTRA beta waitlist.', 'Confirm now'],
    bestaetigt: ["Thank you, you're on the waitlist", "We'll email you as soon as a place in the PLOTRA beta becomes available."],
    abmelden: ['Leave the waitlist', "Don't want to be on the PLOTRA beta waitlist anymore?", 'Leave waitlist'],
    abgemeldet: ['You have left the waitlist', "You're no longer on the waitlist. If that was a mistake, you can join again on plotra.ai at any time."],
    ungueltig: ['Link not valid', 'This link is not (or no longer) valid. Please join again on plotra.ai if needed.'],
  },
} as const;
