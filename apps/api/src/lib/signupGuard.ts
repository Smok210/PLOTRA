/**
 * Schutz der Registrierung gegen massenhaft angelegte Gratiskonten (Dok. 64, Nutzerentscheidung 20.11.2026):
 * - Wegwerf-Mail-Domains ablehnen (eingebaute Liste + DISPOSABLE_EMAIL_DOMAINS)
 * - Cloudflare Turnstile (nur wenn TURNSTILE_SECRET_KEY gesetzt ist; lokal und in Tests aus)
 * - höchstens signupsPerNetPerDay neue Konten je Netz (IP bzw. IPv6-/64) in 24 h – zusätzlich zum Limit je Stunde in app.ts
 */
import type { Ctx } from '../context.js';
import { HttpError } from './errors.js';

/**
 * Bekannte Wegwerf- und Kurzzeit-Postfächer (Auswahl der verbreitetsten Anbieter und ihrer Zweitdomains). Bewusst kurz und gepflegt:
 * lieber einzelne Domains über DISPOSABLE_EMAIL_DOMAINS nachtragen als echte Anbieter versehentlich sperren.
 */
const DISPOSABLE = new Set([
  '10minutemail.com', '10minutemail.net', '10minutemail.de', '10minemail.com', '20minutemail.com', '33mail.com',
  'anonbox.net', 'anonymbox.com', 'burnermail.io', 'byom.de', 'cock.li', 'deadaddress.com', 'discard.email', 'discardmail.com',
  'discardmail.de', 'dispostable.com', 'dropmail.me', 'einrot.com', 'emailondeck.com', 'emailtemporanea.net', 'emltmp.com',
  'fakeinbox.com', 'fakemail.net', 'fakemailgenerator.com', 'getairmail.com', 'getnada.com', 'grr.la', 'guerrillamail.biz',
  'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com',
  'harakirimail.com', 'inboxbear.com', 'incognitomail.org', 'jetable.org', 'kasmail.com', 'mail-temp.com', 'mail.tm',
  'mailcatch.com', 'maildrop.cc', 'mailinator.com', 'mailinator.net', 'mailinator2.com', 'mailnesia.com', 'mailnull.com',
  'mailpoof.com', 'mailsac.com', 'mailtemp.info', 'mintemail.com', 'moakt.com', 'mohmal.com', 'muellmail.com', 'mvrht.net',
  'my10minutemail.com', 'mytemp.email', 'mytrashmail.com', 'nada.email', 'nospam.ze.tc', 'nwytg.net', 'one-time.email',
  'owlymail.com', 'pokemail.net', 'sharklasers.com', 'spam4.me', 'spambog.com', 'spambog.de', 'spambox.us', 'spamgourmet.com',
  'spamex.com', 'spamfree24.org', 'spaml.de', 'spammotel.com', 'tempail.com', 'tempinbox.com', 'tempmail.com', 'tempmail.de',
  'tempmail.net', 'tempmail.plus', 'tempmailo.com', 'tempmailaddress.com', 'tempr.email', 'temp-mail.io', 'temp-mail.org',
  'temporary-mail.net', 'thankyou2010.com', 'throwam.com', 'throwawaymail.com', 'tmail.ws', 'tmailor.com', 'tmpmail.net',
  'tmpmail.org', 'trash-mail.com', 'trash-mail.de', 'trashmail.at', 'trashmail.com', 'trashmail.de', 'trashmail.io',
  'trashmail.me', 'trashmail.net', 'trashmail.ws', 'trbvm.com', 'wegwerfadresse.de', 'wegwerfemail.de', 'wegwerfmail.de',
  'wegwerfmail.net', 'wegwerfmail.org', 'yopmail.com', 'yopmail.fr', 'yopmail.net', 'zetmail.com', 'zippymail.info',
]);

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase();
}

/** true für bekannte Wegwerf-Domains, auch deren Subdomains (z. B. x.mailinator.com) */
export function isDisposableEmail(ctx: Ctx, email: string): boolean {
  const extra = new Set(ctx.cfg.extraDisposableDomains);
  const parts = emailDomain(email).split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const d = parts.slice(i).join('.');
    if (DISPOSABLE.has(d) || extra.has(d)) return true;
  }
  return false;
}

export const DISPOSABLE_MESSAGE = 'Please use a permanent email address. Disposable email addresses cannot be used for PLOTRA.';

/** Aktion des Widgets auf der Registrierungsseite (data-action / render({ action })) */
export const TURNSTILE_ACTION = 'signup';

/**
 * Turnstile-Token bei Cloudflare prüfen (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/):
 * Token 1–2048 Zeichen, siteverify erfolgreich, Aktion `signup` und Hostname aus der Freigabeliste (TURNSTILE_HOSTNAMES,
 * sonst der Host von PUBLIC_BASE_URL). Tokens sind einmalig – eine Wiederholung lehnt Cloudflare ab.
 */
export async function verifyTurnstile(ctx: Ctx, token: unknown, ip: string | undefined): Promise<void> {
  if (!ctx.cfg.turnstileSecret) return;
  if (typeof token !== 'string' || token.length === 0) throw new HttpError(400, 'Please complete the security check.');
  if (token.length > 2048 || ctx.cfg.turnstileHostnames.length === 0) throw new HttpError(400, 'The security check failed. Please try again.');
  let result: { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] };
  try {
    const form = new URLSearchParams({ secret: ctx.cfg.turnstileSecret, response: token });
    if (ip) form.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    result = (await res.json()) as typeof result;
  } catch (e) {
    console.warn('[signup] Turnstile nicht erreichbar:', (e as Error).message);
    throw new HttpError(503, 'The security check is not reachable right now. Please try again in a moment.');
  }
  if (result.success !== true || result.action !== TURNSTILE_ACTION || !ctx.cfg.turnstileHostnames.includes(String(result.hostname))) {
    console.warn(`[signup] Turnstile abgelehnt: success=${result.success} action=${result.action ?? '-'} host=${result.hostname ?? '-'} codes=${(result['error-codes'] ?? []).join(',') || '-'}`);
    throw new HttpError(400, 'The security check failed. Please try again.');
  }
}

/** neue Konten aus diesem Netz in den letzten 24 h */
export function checkSignupsPerNet(ctx: Ctx, net: string): void {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE signup_net = ? AND created_at > ?').get(net, since) as { n: number }).n;
  if (n >= ctx.cfg.signupsPerNetPerDay) throw new HttpError(429, 'Too many new accounts from your network today. Please try again tomorrow.');
}
