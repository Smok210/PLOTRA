/**
 * Newsletter: Abonnenten mit Nachweis der Einwilligung, Double-Opt-in für die Website, Abmelden ohne Anmeldung.
 * Versendet wird hier nichts: die Verwaltung exportiert die aktiven Abonnenten (CSV mit persönlichem Abmeldelink) für einen
 * Newsletter-Dienst.
 *
 * - Konten: Häkchen bei der Registrierung → „pending“, aktiv mit der Bestätigung der E-Mail-Adresse (Code); Schalter in den
 *   Einstellungen → sofort aktiv bzw. abgemeldet. Die Einwilligung am Konto (marketing_consent.newsletterOptIn) bleibt gleich.
 * - Website: POST /newsletter/subscribe → „pending“ + Bestätigungsmail; Link → Seite mit Knopf → aktiv. Links öffnen erst eine
 *   Seite mit Knopf (POST), damit Mail-Scanner, die Links vorab aufrufen, nichts bestätigen oder abmelden.
 * - Antworten verraten nie, ob eine Adresse schon eingetragen ist.
 * Nachweis: Quelle, Zeitpunkt der Einwilligung und der Bestätigung, Zeitpunkt der Abmeldung.
 */
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import { audit } from './admin.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso, objectId, randomToken } from './ids.js';
import { sendMail } from './mail.js';

export type NewsletterStatus = 'pending' | 'active' | 'unsubscribed';
export type NewsletterSource = 'signup' | 'settings' | 'website' | 'altbestand';
type Lang = 'de' | 'en';
interface Row {
  id: string;
  email: string;
  user_id: string | null;
  status: NewsletterStatus;
  source: NewsletterSource;
  lang: Lang;
  token: string;
  consent_at: string | null;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
  confirm_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Bestätigungsmail höchstens so oft je Adresse */
const ERNEUT_NACH_MS = 10 * 60_000;
/** unbestätigte Website-Anmeldungen verfallen (Datensparsamkeit) */
const PENDING_TAGE = 30;

const norm = (e: string) => e.trim().toLowerCase();
const basis = (ctx: Ctx) => ctx.cfg.publicBaseUrl.replace(/\/$/, '');
export const confirmUrl = (ctx: Ctx, token: string) => `${basis(ctx)}/api/newsletter/bestaetigen?t=${token}`;
export const unsubscribeUrl = (ctx: Ctx, token: string) => `${basis(ctx)}/api/newsletter/abmelden?t=${token}`;

const byEmail = (ctx: Ctx, email: string) => ctx.db.prepare('SELECT * FROM newsletter WHERE email = ?').get(norm(email)) as Row | undefined;
const byToken = (ctx: Ctx, token: string) => (/^[\w-]{20,80}$/.test(token) ? (ctx.db.prepare('SELECT * FROM newsletter WHERE token = ?').get(token) as Row | undefined) : undefined);

/** Einwilligung am Konto nachziehen (Einstellungen zeigen sie an) */
function setUserFlag(ctx: Ctx, userId: string | null, on: boolean) {
  if (!userId) return;
  const u = ctx.db.prepare('SELECT marketing_consent FROM users WHERE id = ?').get(userId) as { marketing_consent: string } | undefined;
  if (!u) return;
  const c = fromJson<Record<string, unknown>>(u.marketing_consent, {});
  if (c.newsletterOptIn === on) return;
  ctx.db.prepare('UPDATE users SET marketing_consent = ?, updated_at = ? WHERE id = ?').run(toJson({ ...c, newsletterOptIn: on }), nowIso(), userId);
}

/**
 * Konto: Einwilligung gesetzt oder entzogen (Registrierung, Einstellungen, Bestätigung der E-Mail).
 * `confirmed` = E-Mail-Adresse des Kontos ist bestätigt.
 */
export function syncUserNewsletter(ctx: Ctx, user: Pick<UserRow, 'id' | 'email'> & { email_confirmed?: number }, on: boolean, source: NewsletterSource) {
  const now = nowIso();
  const cur = byEmail(ctx, user.email);
  const bestaetigt = user.email_confirmed === 1;
  if (on) {
    const status: NewsletterStatus = bestaetigt ? 'active' : 'pending';
    if (!cur) {
      ctx.db
        .prepare(
          `INSERT INTO newsletter (id, email, user_id, status, source, lang, token, consent_at, confirmed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'de', ?, ?, ?, ?, ?)`,
        )
        .run(objectId(), norm(user.email), user.id, status, source, randomToken(24), now, bestaetigt ? now : null, now, now);
    } else if (cur.status !== 'active') {
      ctx.db
        .prepare('UPDATE newsletter SET user_id = ?, status = ?, source = ?, consent_at = ?, confirmed_at = ?, unsubscribed_at = NULL, updated_at = ? WHERE id = ?')
        .run(user.id, status, source, now, bestaetigt ? now : null, now, cur.id);
    } else if (!cur.user_id) ctx.db.prepare('UPDATE newsletter SET user_id = ?, updated_at = ? WHERE id = ?').run(user.id, now, cur.id);
  } else if (cur && cur.status !== 'unsubscribed') {
    ctx.db.prepare("UPDATE newsletter SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?").run(now, now, cur.id);
  }
}

/** E-Mail des Kontos bestätigt: offene Anmeldung aus der Registrierung wird aktiv */
export function confirmUserNewsletter(ctx: Ctx, userId: string) {
  const now = nowIso();
  ctx.db.prepare("UPDATE newsletter SET status = 'active', confirmed_at = ?, updated_at = ? WHERE user_id = ? AND status = 'pending'").run(now, now, userId);
}

/**
 * Konto hat die E-Mail-Adresse geändert: Eintrag des Kontos zieht mit (Status, Einwilligung und Token bleiben). Gibt es zur
 * neuen Adresse schon einen eigenen Eintrag (z. B. von der Website), bleibt der alte Eintrag unverändert stehen und der
 * neue wird mit dem Konto verknüpft; ist das Konto angemeldet, gilt die Anmeldung für die neue Adresse.
 */
export function moveUserNewsletter(ctx: Ctx, userId: string, oldEmail: string, newEmail: string) {
  const now = nowIso();
  const alt = byEmail(ctx, oldEmail);
  const neu = byEmail(ctx, newEmail);
  if (alt && alt.user_id === userId && !neu) {
    ctx.db.prepare('UPDATE newsletter SET email = ?, updated_at = ? WHERE id = ?').run(norm(newEmail), now, alt.id);
    return;
  }
  if (neu && !neu.user_id) ctx.db.prepare('UPDATE newsletter SET user_id = ?, updated_at = ? WHERE id = ?').run(userId, now, neu.id);
  if (alt && alt.user_id === userId && alt.status === 'active') {
    syncUserNewsletter(ctx, { id: userId, email: newEmail, email_confirmed: 1 }, true, 'settings');
    ctx.db.prepare("UPDATE newsletter SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?").run(now, now, alt.id);
  }
}

const TEXTE = {
  de: {
    betreff: 'Bitte bestätigen Sie Ihre Anmeldung zum PLOTRA-Newsletter',
    absatz: [
      'Sie haben sich auf plotra.ai für den Newsletter angemeldet: Neuigkeiten zu PLOTRA, neue Funktionen und Fachartikel zu Machbarkeitsstudien, höchstens etwa einmal im Monat.',
      'Bitte bestätigen Sie die Anmeldung über den Knopf. Wenn Sie sich nicht angemeldet haben, ignorieren Sie diese E-Mail einfach – ohne Bestätigung erhalten Sie nichts, und die Adresse wird nach 30 Tagen gelöscht.',
    ],
    knopf: 'Anmeldung bestätigen',
  },
  en: {
    betreff: 'Please confirm your subscription to the PLOTRA newsletter',
    absatz: [
      'You signed up for the newsletter on plotra.ai: PLOTRA news, new features and articles on feasibility studies, at most about once a month.',
      "Please confirm with the button. If you didn't sign up, simply ignore this email – without confirmation you won't receive anything, and the address is deleted after 30 days.",
    ],
    knopf: 'Confirm subscription',
  },
} as const;

/**
 * Website-Anmeldung (Double-Opt-in). Antwortet immer gleich, damit niemand herausfindet, welche Adressen eingetragen sind.
 */
export function subscribeWebsite(ctx: Ctx, emailRaw: string, lang: Lang) {
  const email = norm(emailRaw);
  const now = nowIso();
  aufraeumen(ctx);
  const cur = byEmail(ctx, email);
  if (cur?.status === 'active') return;
  if (cur?.status === 'pending' && cur.confirm_sent_at && Date.now() - Date.parse(cur.confirm_sent_at) < ERNEUT_NACH_MS) return;
  let token: string;
  if (!cur) {
    token = randomToken(24);
    ctx.db
      .prepare(
        `INSERT INTO newsletter (id, email, user_id, status, source, lang, token, consent_at, confirm_sent_at, created_at, updated_at)
         VALUES (?, ?, NULL, 'pending', 'website', ?, ?, ?, ?, ?, ?)`,
      )
      .run(objectId(), email, lang, token, now, now, now, now);
  } else {
    // neu anmelden nach Abmeldung oder Bestätigungsmail erneut: neuer Token, alter Link gilt nicht mehr
    token = randomToken(24);
    ctx.db
      .prepare("UPDATE newsletter SET status = 'pending', source = 'website', lang = ?, token = ?, consent_at = ?, confirmed_at = NULL, confirm_sent_at = ?, updated_at = ? WHERE id = ?")
      .run(lang, token, now, now, now, cur.id);
  }
  const t = TEXTE[lang];
  sendMail(ctx, { to: email, subject: t.betreff, paragraphs: [...t.absatz], action: { label: t.knopf, url: confirmUrl(ctx, token) }, internal: true });
}

/** unbestätigte Website-Anmeldungen nach PENDING_TAGE löschen */
function aufraeumen(ctx: Ctx) {
  const grenze = new Date(Date.now() - PENDING_TAGE * 86400_000).toISOString();
  ctx.db.prepare("DELETE FROM newsletter WHERE status = 'pending' AND user_id IS NULL AND created_at < ?").run(grenze);
}

export function confirmByToken(ctx: Ctx, token: string): Row | null {
  const r = byToken(ctx, token);
  if (!r) return null;
  if (r.status === 'pending') {
    const now = nowIso();
    ctx.db.prepare("UPDATE newsletter SET status = 'active', confirmed_at = ?, updated_at = ? WHERE id = ?").run(now, now, r.id);
    setUserFlag(ctx, r.user_id, true);
  }
  return byToken(ctx, token) ?? null;
}

export function unsubscribeByToken(ctx: Ctx, token: string): Row | null {
  const r = byToken(ctx, token);
  if (!r) return null;
  if (r.status !== 'unsubscribed') {
    const now = nowIso();
    ctx.db.prepare("UPDATE newsletter SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?").run(now, now, r.id);
    setUserFlag(ctx, r.user_id, false);
  }
  return byToken(ctx, token) ?? null;
}

export const tokenLang = (ctx: Ctx, token: string): Lang => byToken(ctx, token)?.lang ?? 'de';
export const tokenStatus = (ctx: Ctx, token: string): NewsletterStatus | null => byToken(ctx, token)?.status ?? null;

/* ---------------- Verwaltung ---------------- */

export function listNewsletter(ctx: Ctx, q: { status?: string; q?: string; limit: number; offset: number }) {
  aufraeumen(ctx);
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.status && ['pending', 'active', 'unsubscribed'].includes(q.status)) {
    where.push('n.status = ?');
    args.push(q.status);
  }
  if (q.q?.trim()) {
    where.push("n.email LIKE ? ESCAPE '\\'");
    args.push(`%${q.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = ctx.db
    .prepare(
      `SELECT n.id, n.email, n.user_id AS userId, n.status, n.source, n.lang, n.consent_at AS consentAt, n.confirmed_at AS confirmedAt,
              n.unsubscribed_at AS unsubscribedAt, n.created_at AS created, u.plan_type AS plan
       FROM newsletter n LEFT JOIN users u ON u.id = n.user_id ${w} ORDER BY n.updated_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, Math.min(500, Math.max(1, q.limit)), Math.max(0, q.offset));
  const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM newsletter n ${w}`).get(...args) as { n: number }).n;
  const counts = Object.fromEntries(
    (ctx.db.prepare('SELECT status, COUNT(*) AS n FROM newsletter GROUP BY status').all() as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  );
  const bySource = ctx.db.prepare("SELECT source, COUNT(*) AS n FROM newsletter WHERE status = 'active' GROUP BY source ORDER BY n DESC").all();
  const seit = new Date(Date.now() - 30 * 86400_000).toISOString();
  const neu30 = (ctx.db.prepare("SELECT COUNT(*) AS n FROM newsletter WHERE status = 'active' AND confirmed_at >= ?").get(seit) as { n: number }).n;
  const ab30 = (ctx.db.prepare('SELECT COUNT(*) AS n FROM newsletter WHERE unsubscribed_at >= ?').get(seit) as { n: number }).n;
  return { counts: { active: counts.active ?? 0, pending: counts.pending ?? 0, unsubscribed: counts.unsubscribed ?? 0 }, bySource, neu30, ab30, rows, total };
}

/** CSV der aktiven Abonnenten für einen Newsletter-Dienst, mit persönlichem Abmeldelink */
export function newsletterCsv(ctx: Ctx, admin: UserRow, csvCell: (v: unknown) => string) {
  const rows = ctx.db
    .prepare(
      `SELECT n.email, n.lang, n.source, n.consent_at, n.confirmed_at, n.token, u.first_name, u.last_name
       FROM newsletter n LEFT JOIN users u ON u.id = n.user_id WHERE n.status = 'active' ORDER BY n.confirmed_at`,
    )
    .all() as { email: string; lang: string; source: string; consent_at: string | null; confirmed_at: string | null; token: string; first_name: string | null; last_name: string | null }[];
  audit(ctx, admin.id, 'newsletter.export', 'system', null, { rows: rows.length });
  const head = ['E-Mail', 'Vorname', 'Nachname', 'Sprache', 'Quelle', 'Einwilligung', 'Bestätigt', 'Abmeldelink'];
  const lines = rows.map((r) => [r.email, r.first_name, r.last_name, r.lang, r.source, r.consent_at, r.confirmed_at, unsubscribeUrl(ctx, r.token)].map(csvCell).join(';'));
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}

export function adminUnsubscribe(ctx: Ctx, admin: UserRow, id: string) {
  const r = ctx.db.prepare('SELECT * FROM newsletter WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new HttpError(404, 'Subscriber not found');
  if (r.status !== 'unsubscribed') {
    const now = nowIso();
    ctx.db.prepare("UPDATE newsletter SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
    setUserFlag(ctx, r.user_id, false);
  }
  audit(ctx, admin.id, 'newsletter.unsubscribe', 'newsletter', id, { email: r.email });
}

/* ---------------- Seiten für Bestätigen und Abmelden (ohne App, zweisprachig) ---------------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function seite(lang: Lang, titel: string, text: string, form?: { action: string; knopf: string }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(titel)} · PLOTRA</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f6f5;font:16px/1.55 Helvetica,Arial,sans-serif;color:#16332D}
main{max-width:460px;margin:24px;padding:28px 32px;background:#fff;border:1px solid #dfe5e2;border-radius:12px}
b{display:block;letter-spacing:.06em;margin-bottom:16px}h1{font-size:22px;margin:0 0 10px}p{margin:0 0 18px}
button{font:inherit;font-weight:600;padding:10px 18px;border:0;border-radius:8px;background:#16332D;color:#fff;cursor:pointer}
a{color:#16332D}</style></head><body><main><b>PLOTRA</b><h1>${esc(titel)}</h1><p>${esc(text)}</p>
${form ? `<form method="post" action="${esc(form.action)}"><button type="submit">${esc(form.knopf)}</button></form>` : `<p><a href="https://plotra.ai/">plotra.ai</a></p>`}
</main></body></html>`;
}

export const SEITEN = {
  de: {
    bestaetigen: ['Anmeldung bestätigen', 'Bitte bestätigen Sie, dass Sie den PLOTRA-Newsletter erhalten möchten.', 'Jetzt bestätigen'],
    bestaetigt: ['Danke, Sie sind angemeldet', 'Sie erhalten künftig den PLOTRA-Newsletter. Abmelden können Sie sich jederzeit über den Link in jeder Ausgabe.'],
    abmelden: ['Vom Newsletter abmelden', 'Möchten Sie den PLOTRA-Newsletter nicht mehr erhalten?', 'Abmelden'],
    abgemeldet: ['Sie sind abgemeldet', 'Sie erhalten keinen PLOTRA-Newsletter mehr. Falls das ein Versehen war, können Sie sich auf plotra.ai jederzeit wieder anmelden.'],
    ungueltig: ['Link nicht gültig', 'Dieser Link ist nicht (mehr) gültig. Melden Sie sich bei Bedarf auf plotra.ai neu an.'],
  },
  en: {
    bestaetigen: ['Confirm subscription', 'Please confirm that you would like to receive the PLOTRA newsletter.', 'Confirm now'],
    bestaetigt: ['Thank you, you are subscribed', 'You will receive the PLOTRA newsletter. You can unsubscribe at any time using the link in every issue.'],
    abmelden: ['Unsubscribe from the newsletter', "Don't want to receive the PLOTRA newsletter anymore?", 'Unsubscribe'],
    abgemeldet: ['You are unsubscribed', "You won't receive the PLOTRA newsletter anymore. If that was a mistake, you can subscribe again on plotra.ai at any time."],
    ungueltig: ['Link not valid', 'This link is not (or no longer) valid. Please subscribe again on plotra.ai if needed.'],
  },
} as const;
