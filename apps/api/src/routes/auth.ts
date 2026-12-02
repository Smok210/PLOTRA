import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { toJson } from '../db.js';
import {
  authOf,
  clearRefreshCookie,
  createSession,
  hashPassword,
  issueAccessToken,
  parseRefreshCookie,
  requireAuth,
  setRefreshCookie,
  verifyPassword,
  type UserRow,
} from '../lib/auth.js';
import { CONTRACTS, DEFAULT_MARKETING_CONSENT, DEFAULT_USER_SETTINGS } from '../lib/defaults.js';
import { confirmUserNewsletter, syncUserNewsletter } from '../lib/newsletter.js';
import { getUser, getUserByEmail, userToJson } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, randomToken, sha256, sixDigitCode } from '../lib/ids.js';
import { WORK_MODES } from '../lib/modes.js';
import { lowercaseEmail, parse, sanitizedName, securePassword, sixDigit } from '../lib/validate.js';
import { mails, sendMail } from '../lib/mail.js';
import { freeCreditPeriod } from '../lib/credits.js';
import { netHash } from '../lib/renderGuard.js';
import { DISPOSABLE_MESSAGE, checkSignupsPerNet, isDisposableEmail, verifyTurnstile } from '../lib/signupGuard.js';

export const CODE_TTL_MS = 30 * 60_000;

/** Kulanzfenster für den eben ersetzten Refresh-Token (zwei Tabs, Neuladen während des Austauschs) */
const REFRESH_GRACE_MS = 30_000;

export function logCode(ctx: Ctx, kind: string, email: string, code: string) {
  if (ctx.cfg.logCodes) console.log(`[mail] ${kind} code for ${email}: ${code}`);
}

function login(ctx: Ctx, req: Request, res: Response, user: UserRow) {
  const sessionId = createSession(ctx, req, res, user.id);
  ctx.db.prepare('UPDATE users SET login_count = login_count + 1 WHERE id = ?').run(user.id);
  return { accessToken: issueAccessToken(ctx, user, sessionId) };
}

export function hasAgreement(ctx: Ctx, userId: string): boolean {
  return !!ctx.db
    .prepare('SELECT 1 FROM agreements WHERE user_id = ? AND contract_type = ? AND version = ?')
    .get(userId, 'terms-of-use', CONTRACTS['terms-of-use'].version);
}

export function recordAgreement(ctx: Ctx, userId: string) {
  const now = nowIso();
  for (const type of ['terms-of-use', 'privacy-policy'] as const) {
    ctx.db
      .prepare('INSERT INTO agreements (id, user_id, contract_type, version, accepted_at) VALUES (?, ?, ?, ?, ?)')
      .run(objectId(), userId, type, CONTRACTS[type].version, now);
  }
}

/** höchstens so viele Fehlversuche je ausgegebenem Code; danach ist er verbraucht (Schutz gegen Durchprobieren) */
export const MAX_CODE_ATTEMPTS = 5;

/** prüft einen 6-stelligen Code (zeitkonstant), zählt Fehlversuche und verwirft den Code nach MAX_CODE_ATTEMPTS */
export function checkCode(ctx: Ctx, u: UserRow, field: 'email_code' | 'reset_code', code: string): boolean {
  const stored = u[field];
  const expires = field === 'email_code' ? u.email_code_expires_at : u.reset_code_expires_at;
  if (!stored || (expires ?? 0) < Date.now() || (u.code_attempts ?? 0) >= MAX_CODE_ATTEMPTS) return false;
  const a = Buffer.from(stored, 'hex');
  const b = Buffer.from(sha256(code), 'hex');
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  const attempts = (u.code_attempts ?? 0) + 1;
  if (attempts >= MAX_CODE_ATTEMPTS) {
    ctx.db.prepare(`UPDATE users SET ${field} = NULL, ${field}_expires_at = NULL, code_attempts = ? WHERE id = ?`).run(attempts, u.id);
  } else {
    ctx.db.prepare('UPDATE users SET code_attempts = ? WHERE id = ?').run(attempts, u.id);
  }
  return false;
}

export function authRouter(ctx: Ctx): Router {
  const r = Router();
  const auth = requireAuth(ctx);

  r.post('/auth/validate-email', (req, res) => {
    const { email } = parse(z.object({ email: lowercaseEmail }), req.body);
    const u = getUserByEmail(ctx, email);
    res.json({
      exists: !!u,
      isRegistered: !!u,
      /** Wegwerf-Adresse: Registrierung wird abgelehnt (früh im Formular anzeigen) */
      disposable: !u && isDisposableEmail(ctx, email),
      emailConfirmed: u ? u.email_confirmed === 1 : false,
      hasPassword: u ? !!u.password_hash : false,
      authProviders: u ? [{ provider: 'local' }] : [],
    });
  });

  /** öffentliche Einstellungen der Registrierung (Turnstile-Site-Key; ohne Schlüssel keine Prüfung) */
  r.get('/auth/signup-config', (_req, res) => {
    res.json({ turnstileSiteKey: ctx.cfg.turnstileSecret ? ctx.cfg.turnstileSiteKey : null });
  });

  r.post('/auth/signup', async (req, res) => {
    const body = parse(
      z.object({
        email: lowercaseEmail,
        password: securePassword,
        firstName: sanitizedName,
        lastName: sanitizedName,
        country: sanitizedName,
        agreedToTermsAndPrivacyPolicy: z.boolean(),
        addToNewsletter: z.boolean(),
        partnerOptIn: z.boolean(),
        personalizedEmailsOptIn: z.boolean().optional(),
        phone: z.string().max(40).optional(),
        utmParameters: z.record(z.string(), z.string()).optional(),
        /** Arbeitsmodus aus „Womit starten Sie?“ (Dok. 61 §3.2) */
        mode: z.enum(WORK_MODES).optional(),
        /** Cloudflare-Turnstile-Token (Pflicht, wenn TURNSTILE_SECRET_KEY gesetzt ist) */
        turnstileToken: z.string().max(4096).optional(),
      }),
      req.body,
    );
    if (!body.agreedToTermsAndPrivacyPolicy) {
      throw new HttpError(400, 'You must agree to the terms of use and the privacy policy');
    }
    // Schutz gegen massenhaft angelegte Gratiskonten (Dok. 64): Wegwerf-Adressen, Konten je Netz, Turnstile
    if (isDisposableEmail(ctx, body.email)) throw new HttpError(400, DISPOSABLE_MESSAGE, { reason: 'DISPOSABLE_EMAIL' });
    const net = netHash(ctx, req.ip);
    checkSignupsPerNet(ctx, net);
    await verifyTurnstile(ctx, body.turnstileToken, req.ip);
    if (getUserByEmail(ctx, body.email)) throw new HttpError(409, 'A user with this email already exists');
    const id = objectId();
    const code = sixDigitCode();
    const now = nowIso();
    ctx.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, country, phone, utm_parameters, email_confirmed,
          email_code, email_code_expires_at, settings, marketing_consent, credits_free, credits_free_day, signup_net, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        body.email,
        hashPassword(body.password),
        body.firstName,
        body.lastName,
        body.country,
        body.phone ?? null,
        body.utmParameters ? toJson(body.utmParameters) : null,
        sha256(code),
        Date.now() + CODE_TTL_MS,
        toJson(body.mode ? { ...DEFAULT_USER_SETTINGS, mode: body.mode } : DEFAULT_USER_SETTINGS),
        toJson({
          ...DEFAULT_MARKETING_CONSENT,
          newsletterOptIn: body.addToNewsletter,
          personalizedEmailsOptIn: body.personalizedEmailsOptIn ?? false,
          partnerOptIn: body.partnerOptIn,
        }),
        ctx.cfg.freeMonthlyCredits,
        freeCreditPeriod(),
        net,
        now,
        now,
      );
    recordAgreement(ctx, id);
    // Newsletter: Häkchen bei der Registrierung → offen bis zur Bestätigung der E-Mail-Adresse
    if (body.addToNewsletter) syncUserNewsletter(ctx, { id, email: body.email, email_confirmed: 0 }, true, 'signup');
    logCode(ctx, 'email confirmation', body.email, code);
    sendMail(ctx, mails.confirmEmail(body.email, code, body.firstName));
    res.status(200).json({ success: true, userId: id, message: 'A confirmation code has been sent to your email address.' });
  });

  r.post('/auth/send-confirmation-mail', (req, res) => {
    const { email } = parse(z.object({ email: lowercaseEmail }), req.body);
    const u = getUserByEmail(ctx, email);
    if (u && u.email_confirmed !== 1) {
      const code = sixDigitCode();
      ctx.db.prepare('UPDATE users SET email_code = ?, email_code_expires_at = ?, code_attempts = 0 WHERE id = ?').run(sha256(code), Date.now() + CODE_TTL_MS, u.id);
      logCode(ctx, 'email confirmation', email, code);
      sendMail(ctx, mails.confirmEmail(email, code, u.first_name || undefined));
    }
    res.json({ success: true });
  });

  r.patch('/auth/confirm-email', (req, res) => {
    const { email, code } = parse(z.object({ email: lowercaseEmail, code: sixDigit }), req.body);
    const u = getUserByEmail(ctx, email);
    if (!u) throw new HttpError(400, 'Invalid confirmation code');
    if (u.email_confirmed === 1) throw new HttpError(409, 'Email already confirmed');
    if (!checkCode(ctx, u, 'email_code', code)) throw new HttpError(400, 'Invalid confirmation code');
    ctx.db.prepare('UPDATE users SET email_confirmed = 1, email_code = NULL, email_code_expires_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), u.id);
    confirmUserNewsletter(ctx, u.id);
    res.json(login(ctx, req, res, getUser(ctx, u.id)!));
  });

  r.post('/auth/login', (req, res) => {
    const { email, password } = parse(z.object({ email: lowercaseEmail, password: z.string().min(1) }), req.body);
    const u = getUserByEmail(ctx, email);
    if (!u || !verifyPassword(password, u.password_hash)) throw new HttpError(400, 'Invalid email or password');
    if (u.status !== 'ACTIVE') throw new HttpError(403, 'This account is not active');
    if (u.email_confirmed !== 1) throw new HttpError(462, 'Please confirm your email address first.');
    res.json(login(ctx, req, res, u));
  });

  r.post('/auth/refresh', (req, res) => {
    const c = parseRefreshCookie(ctx, req);
    if (!c) throw new HttpError(401, 'No refresh token provided');
    const s = ctx.db.prepare('SELECT * FROM sessions WHERE id = ?').get(c.sessionId) as
      | { id: string; user_id: string; refresh_hash: string; prev_refresh_hash: string | null; rotated_at: number | null; revoked_at: string | null; expires_at: number }
      | undefined;
    const hash = sha256(c.secret);
    // Kulanzfenster: zwei Tabs (oder ein Neuladen mitten im Austausch) erneuern gleichzeitig – der zweite kommt mit dem eben
    // ersetzten Token. Innerhalb von REFRESH_GRACE_MS gilt er noch: neuer Token und neues Cookie (falls die erste Antwort samt
    // Cookie verloren ging), das Fenster selbst (prev_refresh_hash, rotated_at) verlängert sich dadurch nicht.
    const kulanz = !!s && !s.revoked_at && s.expires_at >= Date.now() && !!s.prev_refresh_hash && s.prev_refresh_hash === hash && Date.now() - (s.rotated_at ?? 0) <= REFRESH_GRACE_MS;
    if (!s || s.revoked_at || s.expires_at < Date.now() || (s.refresh_hash !== hash && !kulanz)) {
      clearRefreshCookie(ctx, res);
      throw new HttpError(401, 'Invalid refresh token');
    }
    const u = getUser(ctx, s.user_id);
    if (!u || u.status !== 'ACTIVE') throw new HttpError(401, 'Invalid refresh token');
    // rotate refresh secret
    const secret = randomToken(32);
    const expires = Date.now() + ctx.cfg.refreshTtlDays * 86400_000;
    if (kulanz)
      ctx.db.prepare('UPDATE sessions SET refresh_hash = ?, last_used_at = ?, expires_at = ? WHERE id = ?').run(sha256(secret), nowIso(), expires, s.id);
    else
      ctx.db
        .prepare('UPDATE sessions SET refresh_hash = ?, prev_refresh_hash = ?, rotated_at = ?, last_used_at = ?, expires_at = ? WHERE id = ?')
        .run(sha256(secret), hash, Date.now(), nowIso(), expires, s.id);
    setRefreshCookie(ctx, res, `${s.id}.${secret}`);
    res.json({ accessToken: issueAccessToken(ctx, u, s.id) });
  });

  r.delete('/auth/logout', (req, res) => {
    const c = parseRefreshCookie(ctx, req);
    if (c) ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), c.sessionId);
    clearRefreshCookie(ctx, res);
    res.json({ success: true });
  });

  r.get('/auth/validate-session', auth, (req, res) => {
    const { user } = authOf(req);
    if (!hasAgreement(ctx, user.id)) throw new HttpError(460, 'Please accept the latest terms of use.');
    if (user.onboarding_completed !== 1) throw new HttpError(465, 'Please complete the onboarding.');
    res.json(userToJson(ctx, user));
  });

  r.get('/auth/sessions', auth, (req, res) => {
    const { user, sessionId } = authOf(req);
    const rows = ctx.db
      .prepare('SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC')
      .all(user.id, Date.now()) as { id: string; user_agent: string | null; ip: string | null; created_at: string; last_used_at: string }[];
    res.json(
      rows.map((s) => ({
        _id: s.id,
        userAgent: s.user_agent ?? 'Unknown',
        ip: s.ip,
        createdAt: s.created_at,
        lastUsedAt: s.last_used_at,
        isCurrent: s.id === sessionId,
      })),
    );
  });

  r.delete('/auth/sessions/:sessionId', auth, (req, res) => {
    const { user } = authOf(req);
    const info = ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
      .run(nowIso(), req.params.sessionId, user.id);
    if (info.changes === 0) throw new HttpError(404, 'Session not found');
    res.json({ success: true });
  });

  r.delete('/auth/sessions', auth, (req, res) => {
    const { user } = authOf(req);
    ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), user.id);
    ctx.db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(user.id);
    clearRefreshCookie(ctx, res);
    res.json({ success: true });
  });

  r.patch('/auth/change-password', auth, (req, res) => {
    const { user, sessionId } = authOf(req);
    const body = parse(z.object({ currentPassword: z.string(), newPassword: securePassword }), req.body);
    if (!verifyPassword(body.currentPassword, user.password_hash)) throw new HttpError(400, 'Current password is incorrect');
    ctx.db
      .prepare('UPDATE users SET password_hash = ?, user_version = user_version + 1, updated_at = ? WHERE id = ?')
      .run(hashPassword(body.newPassword), nowIso(), user.id);
    // end all other sessions
    ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL').run(nowIso(), user.id, sessionId);
    res.json({ success: true });
  });

  r.post('/auth/send-reset-password-code', (req, res) => {
    const { email } = parse(z.object({ email: lowercaseEmail }), req.body);
    const u = getUserByEmail(ctx, email);
    if (u) {
      const code = sixDigitCode();
      ctx.db.prepare('UPDATE users SET reset_code = ?, reset_code_expires_at = ?, code_attempts = 0 WHERE id = ?').run(sha256(code), Date.now() + CODE_TTL_MS, u.id);
      logCode(ctx, 'password reset', email, code);
      sendMail(ctx, mails.resetPassword(email, code));
    }
    // same answer whether the user exists or not
    res.json({ success: true });
  });

  r.patch('/auth/reset-password', (req, res) => {
    const body = parse(z.object({ email: lowercaseEmail, password: securePassword, code: sixDigit }), req.body);
    const u = getUserByEmail(ctx, body.email);
    if (!u || !checkCode(ctx, u, 'reset_code', body.code)) throw new HttpError(400, 'Invalid or expired reset code');
    ctx.db
      .prepare(
        `UPDATE users SET password_hash = ?, reset_code = NULL, reset_code_expires_at = NULL, email_confirmed = 1,
           token_version = token_version + 1, updated_at = ? WHERE id = ?`,
      )
      .run(hashPassword(body.password), nowIso(), u.id);
    ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), u.id);
    res.json({ success: true });
  });

  r.post('/auth/send-referal-email', auth, (req, res) => {
    const { email } = parse(z.object({ email: lowercaseEmail }), req.body);
    const { user } = authOf(req);
    sendMail(ctx, mails.referral(email, [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email, ctx.cfg.publicBaseUrl));
    res.json({ success: true });
  });

  r.post('/agreement/terms-of-use', auth, (req, res) => {
    const { user } = authOf(req);
    if (!hasAgreement(ctx, user.id)) recordAgreement(ctx, user.id);
    res.json({ success: true });
  });

  /* ---------------- SSO (not available offline) ---------------- */
  const ssoUnavailable = (_req: Request, _res: Response) => {
    throw new HttpError(501, 'Single sign-on (Google/Microsoft) is not available yet. Please use email and password.');
  };
  r.get('/sso/:provider/authorize', ssoUnavailable);
  r.get('/sso/:provider/callback', ssoUnavailable);
  r.post('/sso/link', ssoUnavailable);
  r.patch('/sso/complete-profile', ssoUnavailable);
  r.delete('/sso/disconnect', ssoUnavailable);

  return r;
}
