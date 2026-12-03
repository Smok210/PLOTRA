/**
 * E-Mail-Versand über SMTP (IONOS: smtp.ionos.de, Absender hello@plotra.ai). Ohne SMTP-Konfiguration (lokale
 * Entwicklung) wird nur ins Log geschrieben. Versand läuft im Hintergrund; Fehler werden geloggt, nicht geworfen.
 * Jede Mail an Nutzer endet mit dem persönlichen Abschluss von Nicolai (Antworten gehen an hello@plotra.ai).
 */
import nodemailer, { type Transporter } from 'nodemailer';
import type { Ctx } from '../context.js';

export interface MailMessage {
  to: string;
  subject: string;
  /** Absätze des Haupttexts (Klartext); `code` wird hervorgehoben */
  paragraphs: string[];
  code?: string;
  /** Schaltfläche/Link */
  action?: { label: string; url: string };
  /** ohne persönlichen Abschluss (interne Mails) */
  internal?: boolean;
}

export interface Mailer {
  send(m: { from: string; replyTo: string; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}

const SIGNATURE = [
  'Ich bin Nicolai und entwickle PLOTRA. Wenn Sie Fragen haben, auf einen Fehler stoßen oder ein anderes Anliegen haben, melden Sie sich jederzeit gern bei mir – antworten Sie einfach auf diese E-Mail.',
  'Auch über Ihr Feedback und Vorschläge für weitere Funktionen freue ich mich sehr.',
];
const GREETING = ['Herzliche Grüße', 'Nicolai Scheinhardt', 'PLOTRA'];
const FOOTER = 'PLOTRA · Nicolai Scheinhardt · Sebnitzer Str. 35 · 01099 Dresden · hello@plotra.ai · plotra.ai';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderMail(m: MailMessage): { text: string; html: string } {
  const text = [
    ...m.paragraphs,
    ...(m.code ? [`Ihr Code: ${m.code}`] : []),
    ...(m.action ? [`${m.action.label}: ${m.action.url}`] : []),
    ...(m.internal ? [] : [...SIGNATURE, GREETING.join('\n')]),
    '—',
    FOOTER,
  ].join('\n\n');
  const p = (s: string) => `<p style="margin:0 0 16px;line-height:1.55">${esc(s)}</p>`;
  const html = `<!doctype html><html lang="de"><body style="margin:0;padding:24px;background:#f4f6f5;font-family:Helvetica,Arial,sans-serif;color:#16332D;font-size:15px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe5e2;border-radius:10px">
<tr><td style="padding:28px 32px 8px;font-weight:600;letter-spacing:.06em;font-size:17px">PLOTRA</td></tr>
<tr><td style="padding:8px 32px 8px">
${m.paragraphs.map(p).join('\n')}
${m.code ? `<p style="margin:8px 0 24px;font-family:Menlo,Consolas,monospace;font-size:28px;letter-spacing:.18em;font-weight:600">${esc(m.code)}</p>` : ''}
${m.action ? `<p style="margin:8px 0 24px"><a href="${esc(m.action.url)}" style="display:inline-block;padding:10px 18px;background:#16332D;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">${esc(m.action.label)}</a></p>` : ''}
${m.internal ? '' : `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e4f0eb">${SIGNATURE.map(p).join('\n')}<p style="margin:0;line-height:1.55">${GREETING.map(esc).join('<br>')}</p></div>`}
</td></tr>
<tr><td style="padding:16px 32px 24px;font-size:12px;color:#5C706A">${esc(FOOTER)}</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}

let transport: Transporter | null = null;

function smtpMailer(ctx: Ctx): Mailer | null {
  const c = ctx.cfg.smtp;
  if (!c.host || !c.user || !c.pass) return null;
  transport ??= nodemailer.createTransport({ host: c.host, port: c.port, secure: c.port === 465, auth: { user: c.user, pass: c.pass } });
  return { send: (m) => transport!.sendMail(m) };
}

/** true, wenn echte Mails verschickt werden (sonst nur Log) */
export function mailConfigured(ctx: Ctx): boolean {
  return !!(ctx.mailer ?? smtpMailer(ctx));
}

/** Verschickt im Hintergrund; ohne SMTP nur Log-Zeile (ohne Inhalt). */
export function sendMail(ctx: Ctx, m: MailMessage): void {
  const mailer = ctx.mailer ?? smtpMailer(ctx);
  if (!mailer) {
    console.log(`[mail] „${m.subject}“ an ${m.to} (nicht versendet – kein SMTP konfiguriert)`);
    return;
  }
  const { text, html } = renderMail(m);
  void mailer
    .send({ from: ctx.cfg.smtp.from, replyTo: ctx.cfg.smtp.replyTo, to: m.to, subject: m.subject, text, html })
    .then(() => console.log(`[mail] „${m.subject}“ an ${m.to} versendet`))
    .catch((err) => console.error(`[mail] Versand an ${m.to} fehlgeschlagen:`, err instanceof Error ? err.message : err));
}

/** Verschickt sofort und wartet auf das Ergebnis (Testmail der Verwaltung); ohne SMTP: nicht eingerichtet */
export async function sendMailNow(ctx: Ctx, m: MailMessage): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const mailer = ctx.mailer ?? smtpMailer(ctx);
  if (!mailer) return { ok: false, configured: false, error: 'Kein SMTP eingerichtet (SMTP_HOST, SMTP_USER, SMTP_PASS).' };
  const { text, html } = renderMail(m);
  try {
    await mailer.send({ from: ctx.cfg.smtp.from, replyTo: ctx.cfg.smtp.replyTo, to: m.to, subject: m.subject, text, html });
    return { ok: true, configured: true };
  } catch (err) {
    return { ok: false, configured: true, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  }
}

/* ---------------- Vorlagen ---------------- */

export const mails = {
  confirmEmail: (to: string, code: string, firstName?: string): MailMessage => ({
    to,
    subject: 'Ihr Bestätigungscode für PLOTRA',
    paragraphs: [
      firstName ? `Hallo ${firstName},` : 'Hallo,',
      'willkommen bei PLOTRA! Bitte bestätigen Sie Ihre E-Mail-Adresse mit diesem Code. Er ist 30 Minuten gültig.',
    ],
    code,
  }),
  changeEmail: (to: string, code: string, firstName?: string): MailMessage => ({
    to,
    subject: 'Neue E-Mail-Adresse bestätigen – PLOTRA',
    paragraphs: [
      firstName ? `Hallo ${firstName},` : 'Hallo,',
      'Sie möchten Ihre Anmeldung bei PLOTRA auf diese E-Mail-Adresse umstellen. Bitte bestätigen Sie die neue Adresse mit diesem Code. Er ist 30 Minuten gültig.',
      'Falls Sie das nicht waren, können Sie diese E-Mail ignorieren – Ihre Anmeldung bleibt unverändert.',
    ],
    code,
  }),
  resetPassword: (to: string, code: string): MailMessage => ({
    to,
    subject: 'Passwort zurücksetzen – PLOTRA',
    paragraphs: [
      'Hallo,',
      'Sie haben angefordert, Ihr Passwort für PLOTRA zurückzusetzen. Geben Sie dazu diesen Code ein. Er ist 30 Minuten gültig.',
      'Falls Sie das nicht waren, können Sie diese E-Mail ignorieren – Ihr Passwort bleibt unverändert.',
    ],
    code,
  }),
  projectInvitation: (to: string, inviter: string, project: string, url: string): MailMessage => ({
    to,
    subject: `${inviter} lädt Sie zum Projekt „${project}“ ein`,
    paragraphs: ['Hallo,', `${inviter} hat Sie eingeladen, im Projekt „${project}“ auf PLOTRA mitzuarbeiten.`],
    action: { label: 'Einladung ansehen', url },
  }),
  referral: (to: string, from: string, url: string): MailMessage => ({
    to,
    subject: `${from} empfiehlt Ihnen PLOTRA`,
    paragraphs: [
      'Hallo,',
      `${from} empfiehlt Ihnen PLOTRA – das Werkzeug für die frühe Bebauungsstudie: vom Grundstück über Baukörper bis zu Grundrissen und Kennzahlen.`,
    ],
    action: { label: 'PLOTRA kennenlernen', url },
  }),
};
