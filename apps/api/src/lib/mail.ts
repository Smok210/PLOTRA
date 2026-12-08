/**
 * E-Mail-Versand über SMTP (IONOS: smtp.ionos.de, Absender hello@plotra.ai). Ohne SMTP-Konfiguration (lokale
 * Entwicklung) wird nur ins Log geschrieben. Versand läuft im Hintergrund; Fehler werden geloggt, nicht geworfen.
 * Jede Mail an Nutzer endet mit dem persönlichen Abschluss von Nicolai (nur Vorname; Antworten gehen an hello@plotra.ai).
 */
import nodemailer, { type Transporter } from 'nodemailer';
import type { Ctx } from '../context.js';

export interface MailMessage {
  to: string;
  subject: string;
  /** große Überschrift über dem Text (optional) */
  title?: string;
  /** Absätze des Haupttexts (Klartext); `code` wird hervorgehoben */
  paragraphs: string[];
  code?: string;
  /** Schaltfläche/Link */
  action?: { label: string; url: string };
  /** ohne persönlichen Abschluss (interne Mails) */
  internal?: boolean;
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
  contentDisposition: 'inline';
}

export interface Mailer {
  send(m: { from: string; replyTo: string; to: string; subject: string; text: string; html: string; attachments?: MailAttachment[] }): Promise<unknown>;
}

/*
 * Gestaltung „Kopfband“ (Nutzer 08.12.2026): Nachtband mit Zeichen, Wortmarke und Claim wie plotra.ai, darunter helle
 * Karte. Werte aus packages/marke (Nacht, Graphit, Frost/Fog, Akzent-Gelb nur für den Code, Knöpfe 8 px, Flächen 16 px,
 * Funnel Sans mit Helvetica als Ersatz). Unten nur der Vorname; Name und Anschrift stehen im verlinkten Impressum.
 */
const C = {
  nacht: '#121516', nachtText: '#E6E8E8', nachtText2: '#9A9FA1',
  text: '#22292B', text2: '#5F6669', fuss: '#7C8F8A',
  grund: '#F5F8F8', linie: '#EAEEED', kante: '#D5DEDB', akzent: '#EEF39A', weiss: '#FFFFFF',
} as const;
const SANS = "'Funnel Sans',Helvetica,Arial,sans-serif";
const DISPLAY = "'Funnel Display','Funnel Sans',Helvetica,Arial,sans-serif";
const CLAIM = 'Vom Grundstück zum Grundriss.';
const SITE = 'https://plotra.ai';

/** Stern-Zeichen der Website (hell, 66 px für Retina) – als eingebettetes Bild, weil Gmail kein SVG zeigt */
const LOGO_CID = 'plotra-zeichen';
const LOGO: MailAttachment = {
  filename: 'plotra.png',
  content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEIAAABCCAYAAADjVADoAAADrElEQVR4AeyZC3abMBBFIauw28U0WVmTlcVdTItXEaorPA5WDEgCPZFznJOxZPSZeVcaQchT8/jxBB4gPIam2RWIruueL3HJi2og/nbdq1ztjMMqIKZW/qNpnqfaZjRs0lQFBIIno2/b35NtBRuqgHhq218FNWVNXQVE71JgKlraaqSHHMTeDklbEDkIczxbVjgn5CDaCJGkxyyoAo1SEClpoT4npCCSFjJi5yTNt9BZCiImLSxedXrIQORs9ZwxBjK1lIEInyajAhWmhwzEHp8mx4shA5GT84xRpYcERMptc7xKyroExKq0EJ0TEhBs8dzVXTM2xWdxEFukheKcKA4iZVUm+wrSoziIlKfJKRCK9CgCgq3cnc/v/85np2FKXtp15iLNsLSRcb03AeGFu1fxJr5v23dHYPNX8+wuDCj42hJKNggv3q06AXnhhcRPrSegQyjENNV/6XoSCBwhnBXx4t27RwJaclK6nRiAQkzExk7BUvzOgvDCBVs+JeCYvkDBUqB8AeHFV9zyMUJT+gAEAwq7mZ2CxnCOKwgaMf5c/uj7P1jf92+lzDk+3QnmVMof86KpcU7RCBBXvf66eIb68Xg8YT+Px1eF4Wvw/PnJNYVv8/HpeWf/DR8Hpq5fd4Ta8d78PUBcVuQGBAeIyjiYLzFcC64p/ePPnN+A4BBxF/xpzssUbjuljJPbgrCSa6X8MS+avDWNvzFwOJtvp9uqQ0kjQI6Hw8uPw6HltoMNrd/vs3WinYgXDE3e3B0yVPIFRNgBKNh3gmLiidmEs8ChtvH3RRDjzgDBcABhdgpOx31q1InBW9/7XWziU2JJAjGeGMJAwSlg1FBMOAtCDN7ubPlxzHP1bBDhpCEUwIR91n438YA34SzI2nkZvxkIJjMDCkbAdm1tyVwmfu1c98YXATF2xCqOv+fUS+yuMI7iIJq+fwud7vF7cRBb5DBpVhpecRCNU7AmPdaMda6jfyUg1qSHvUyJVpTZUQMiMziGKdICPxIQnBM5WzxnDKJyTAIiJzDGqNICXzoQGbdRF5x/JUCgpc35Ku1imJ/0GGrxnzlj4me/7SkDgduUnFc8TRKTmRTEmtuoBVyqlIJI2eqq26aBlYLAaUx6qNOCuOQg9poeehDgXzB1WhCOHATnxFx6zLURcCmTg1gSonyaHMdSB8TMU6YLaKOnybHM5brzu9xp6x6kh3N8VzBtW/uLmc/FE9NN06fGIWnKqoGotfImPCyrgQgDqf39PwAAAP//6Z4XvwAAAAZJREFUAwC71SayEeIEqgAAAABJRU5ErkJggg==', 'base64'),
  contentType: 'image/png',
  cid: LOGO_CID,
  contentDisposition: 'inline',
};

const SIGNATURE = [
  'Ich bin Nicolai und entwickle PLOTRA. Fragen, Fehler, Ideen für weitere Funktionen? Antworten Sie einfach auf diese E-Mail – ich lese jede selbst.',
];
const GREETING = ['Herzliche Grüße', 'Nicolai'];
const FOOTER_TEXT = `PLOTRA · Dresden · plotra.ai · Impressum: ${SITE}/impressum/ · Datenschutz: ${SITE}/datenschutz/`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderMail(m: MailMessage): { text: string; html: string; attachments: MailAttachment[] } {
  const text = [
    ...(m.title ? [m.title] : []),
    ...m.paragraphs,
    ...(m.code ? [`Ihr Code: ${m.code}`] : []),
    ...(m.action ? [`${m.action.label}: ${m.action.url}`] : []),
    ...(m.internal ? [] : [...SIGNATURE, GREETING.join('\n')]),
    '—',
    FOOTER_TEXT,
  ].join('\n\n');

  // erster Absatz (Anrede) in voller Textfarbe, weitere etwas leiser
  const p = (s: string, i: number) =>
    `<p style="margin:0 0 ${i === m.paragraphs.length - 1 ? 24 : 16}px;color:${i === 0 ? C.text : C.text2}">${esc(s)}</p>`;
  const link = (href: string, label: string) => `<a href="${href}" style="color:${C.text2};text-decoration:none">${label}</a>`;

  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Funnel+Display:wght@500&family=Funnel+Sans:wght@400;500&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${C.grund}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.grund}"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:${C.weiss};border:1px solid ${C.kante};border-radius:16px;overflow:hidden;border-collapse:separate">
<tr><td style="background:${C.nacht};padding:28px 40px;border-radius:15px 15px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle;padding-right:10px"><img src="cid:${LOGO_CID}" width="22" height="22" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;font-family:${SANS};font-size:16px;font-weight:500;letter-spacing:.08em;color:${C.nachtText}">PLOTRA</td>
</tr></table></td>
<td align="right" style="vertical-align:middle;font-family:${SANS};font-size:13px;color:${C.nachtText2}">${CLAIM}</td>
</tr></table>
</td></tr>
<tr><td style="padding:40px 40px 32px;font-family:${SANS};color:${C.text};font-size:16px;line-height:1.5">
${m.title ? `<div style="font-family:${DISPLAY};font-size:28px;line-height:1.2;font-weight:500;color:${C.text};margin:0 0 24px">${esc(m.title)}</div>` : ''}
${m.paragraphs.map(p).join('\n')}
${m.code ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 32px"><tr><td style="background:${C.akzent};border-radius:8px;padding:16px 24px;font-family:${SANS};font-size:32px;line-height:1.2;letter-spacing:.24em;font-weight:500;font-variant-numeric:tabular-nums;color:${C.text}">${esc(m.code)}</td></tr></table>` : ''}
${m.action ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 32px"><tr><td style="background:${C.text};border-radius:8px"><a href="${esc(m.action.url)}" style="display:inline-block;padding:12px 20px;font-family:${SANS};font-size:15px;font-weight:500;color:${C.weiss};text-decoration:none">${esc(m.action.label)}&nbsp;→</a></td></tr></table>` : ''}
${m.internal ? '' : `<div style="border-top:1px solid ${C.linie};padding-top:24px;font-size:15px;color:${C.text2}">${SIGNATURE.map((s) => `<p style="margin:0 0 16px">${esc(s)}</p>`).join('')}<p style="margin:0;color:${C.text}">${GREETING.map(esc).join('<br>')}</p></div>`}
</td></tr>
<tr><td style="background:${C.grund};border-top:1px solid ${C.linie};padding:20px 40px;font-family:${SANS};font-size:12px;line-height:1.4;color:${C.fuss};border-radius:0 0 15px 15px">
PLOTRA · Dresden · ${link(SITE, 'plotra.ai')} · ${link(`${SITE}/impressum/`, 'Impressum')} · ${link(`${SITE}/datenschutz/`, 'Datenschutz')}
</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html, attachments: [LOGO] };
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
  const { text, html, attachments } = renderMail(m);
  void mailer
    .send({ from: ctx.cfg.smtp.from, replyTo: ctx.cfg.smtp.replyTo, to: m.to, subject: m.subject, text, html, attachments })
    .then(() => console.log(`[mail] „${m.subject}“ an ${m.to} versendet`))
    .catch((err) => console.error(`[mail] Versand an ${m.to} fehlgeschlagen:`, err instanceof Error ? err.message : err));
}

/** Verschickt sofort und wartet auf das Ergebnis (Testmail der Verwaltung); ohne SMTP: nicht eingerichtet */
export async function sendMailNow(ctx: Ctx, m: MailMessage): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const mailer = ctx.mailer ?? smtpMailer(ctx);
  if (!mailer) return { ok: false, configured: false, error: 'Kein SMTP eingerichtet (SMTP_HOST, SMTP_USER, SMTP_PASS).' };
  const { text, html, attachments } = renderMail(m);
  try {
    await mailer.send({ from: ctx.cfg.smtp.from, replyTo: ctx.cfg.smtp.replyTo, to: m.to, subject: m.subject, text, html, attachments });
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
    title: 'Willkommen bei PLOTRA.',
    paragraphs: [
      firstName ? `Hallo ${firstName},` : 'Hallo,',
      'bitte bestätigen Sie Ihre E-Mail-Adresse mit diesem Code. Er ist 30 Minuten gültig.',
    ],
    code,
  }),
  changeEmail: (to: string, code: string, firstName?: string): MailMessage => ({
    to,
    subject: 'Neue E-Mail-Adresse bestätigen – PLOTRA',
    title: 'Neue E-Mail-Adresse bestätigen',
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
    title: 'Passwort zurücksetzen',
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
    title: 'Einladung zum Projekt',
    paragraphs: ['Hallo,', `${inviter} hat Sie eingeladen, im Projekt „${project}“ auf PLOTRA mitzuarbeiten.`],
    action: { label: 'Einladung ansehen', url },
  }),
  referral: (to: string, from: string, url: string): MailMessage => ({
    to,
    subject: `${from} empfiehlt Ihnen PLOTRA`,
    title: 'Eine Empfehlung für Sie',
    paragraphs: [
      'Hallo,',
      `${from} empfiehlt Ihnen PLOTRA – das Werkzeug für die frühe Bebauungsstudie: vom Grundstück über Baukörper bis zu Grundrissen und Kennzahlen.`,
    ],
    action: { label: 'PLOTRA kennenlernen', url },
  }),
};
