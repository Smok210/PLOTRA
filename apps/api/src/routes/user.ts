import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { forgetFeedback } from '../lib/learning.js';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { toJson } from '../db.js';
import { authOf, clearRefreshCookie, requireAuth, verifyPassword } from '../lib/auth.js';
import { getCredits } from '../lib/credits.js';
import { getUser, getUserByEmail, marketingConsent, userSettings, userToJson } from '../lib/domain.js';
import { moveUserNewsletter, syncUserNewsletter } from '../lib/newsletter.js';
import { mails, sendMail } from '../lib/mail.js';
import { nowIso, sha256, sixDigitCode } from '../lib/ids.js';
import { CODE_TTL_MS, checkCode, logCode } from './auth.js';
import { HttpError } from '../lib/errors.js';
import { LEARNING_MODES, applyLearningMode } from '../lib/learning.js';
import { WORK_MODES } from '../lib/modes.js';
import { lowercaseEmail, parse, sanitizedName, sixDigit } from '../lib/validate.js';

const num = z.number().finite();
const globalInputsSchema = z.object({
  blockPlanConfig: z
    .object({
      outerWallThickness: num,
      coreSeparatingWallThickness: num,
      shaftWallThickness: num,
      unitSeparatingWallThickness: num,
      landingDepth: num,
    })
    .passthrough(),
  parkingConfig: z
    .object({
      standardParkingDepth: num,
      standardParkingWidth: num,
      standardDrivewayDepth: num,
      parkingSizeGround: num,
      parkingSizeUnderGround: num,
      parkingSizeParkingHouse: num,
      maxParkingRatio: num,
    })
    .passthrough(),
});

const settingsPatch = z
  .object({
    language: z.enum(['EN', 'DE', 'SV', 'LV']).optional(),
    uiLanguage: z.enum(['en', 'de', 'fr', 'it', 'es', 'nl', 'pl', 'sv']).optional(),
    projectDefaults: globalInputsSchema.optional(),
    onboarding: z.object({ firstBuildingGuideCompleted: z.boolean() }).optional(),
    aiChatMode: z.enum(['read-only', 'ask-for-approval', 'accept-edits']).optional(),
    /** Lernen aus Korrekturen (Dok. 52 §3): 'on' Büro und global (Standard), 'office' nur fürs eigene Büro, 'off' aus */
    learning: z.enum(LEARNING_MODES).optional(),
    /** Kartenebenen vorladen (Dok. 56 §3): 'all' im Hintergrund beim Anlegen/Öffnen (Standard), 'onDemand' erst beim Einschalten */
    preloadLayers: z.enum(['all', 'onDemand']).optional(),
    /** Arbeitsmodus (Dok. 61): Standard für neue Projekte und die Projektübersicht */
    mode: z.enum(WORK_MODES).optional(),
  })
  .strict();

export function userRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/user', requireAuth(ctx));

  r.get('/user/credits', (req, res) => {
    res.json(getCredits(ctx, authOf(req).user.id));
  });

  r.get('/user/profile', (req, res) => {
    res.json(userToJson(ctx, authOf(req).user));
  });

  r.patch('/user/profile', (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        firstName: sanitizedName.optional(),
        lastName: sanitizedName.optional(),
        country: sanitizedName.optional(),
        phone: z.string().max(40).optional(),
        jobTitle: sanitizedName.optional(),
        seniorityLevel: sanitizedName.optional(),
        company: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
    );
    ctx.db
      .prepare(
        `UPDATE users SET first_name = COALESCE(?, first_name), last_name = COALESCE(?, last_name), country = COALESCE(?, country),
          phone = COALESCE(?, phone), job_title = COALESCE(?, job_title), seniority_level = COALESCE(?, seniority_level),
          company = COALESCE(?, company), user_version = user_version + 1, updated_at = ? WHERE id = ?`,
      )
      .run(
        body.firstName ?? null,
        body.lastName ?? null,
        body.country ?? null,
        body.phone ?? null,
        body.jobTitle ?? null,
        body.seniorityLevel ?? null,
        body.company ? toJson(body.company) : null,
        nowIso(),
        user.id,
      );
    res.json(userToJson(ctx, getUser(ctx, user.id)!));
  });

  /**
   * E-Mail-Adresse ändern, Schritt 1: Passwort prüfen, Code an die NEUE Adresse. Ist die Adresse schon vergeben, antwortet der
   * Server genauso, verschickt aber nichts (keine Auskunft, welche Adressen ein Konto haben).
   */
  r.post('/user/email', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ newEmail: lowercaseEmail, password: z.string().max(200) }), req.body);
    if (!user.password_hash) throw new HttpError(400, 'Your account has no password. Set a password first to change your email address.', { reason: 'NO_PASSWORD' });
    if (!verifyPassword(body.password, user.password_hash)) throw new HttpError(400, 'Password is incorrect', { reason: 'WRONG_PASSWORD' });
    if (body.newEmail === user.email) throw new HttpError(400, 'This is already your email address', { reason: 'SAME_EMAIL' });
    if (!getUserByEmail(ctx, body.newEmail)) {
      const code = sixDigitCode();
      ctx.db
        .prepare('UPDATE users SET pending_email = ?, email_code = ?, email_code_expires_at = ?, code_attempts = 0, updated_at = ? WHERE id = ?')
        .run(body.newEmail, sha256(code), Date.now() + CODE_TTL_MS, nowIso(), user.id);
      logCode(ctx, 'email change', body.newEmail, code);
      sendMail(ctx, mails.changeEmail(body.newEmail, code, user.first_name || undefined));
    }
    res.json({ success: true, message: 'If the address can be used, a confirmation code has been sent to it.' });
  });

  /** E-Mail-Adresse ändern, Schritt 2: Code bestätigen → neue Adresse ist die Anmeldung */
  r.patch('/user/email', (req, res) => {
    const { user } = authOf(req);
    const { code } = parse(z.object({ code: sixDigit }), req.body);
    if (!user.pending_email || !checkCode(ctx, user, 'email_code', code)) throw new HttpError(400, 'Invalid confirmation code', { reason: 'INVALID_CODE' });
    const newEmail = user.pending_email;
    if (getUserByEmail(ctx, newEmail)) {
      ctx.db.prepare('UPDATE users SET pending_email = NULL, email_code = NULL, email_code_expires_at = NULL WHERE id = ?').run(user.id);
      throw new HttpError(409, 'This email address is already in use', { reason: 'EMAIL_TAKEN' });
    }
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `UPDATE users SET email = ?, email_confirmed = 1, pending_email = NULL, email_code = NULL, email_code_expires_at = NULL,
             code_attempts = 0, user_version = user_version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(newEmail, nowIso(), user.id);
      moveUserNewsletter(ctx, user.id, user.email, newEmail);
    })();
    res.json(userToJson(ctx, getUser(ctx, user.id)!));
  });

  r.post('/user/delete', (req, res) => {
    const { user } = authOf(req);
    const { password } = parse(z.object({ password: z.string().optional() }), req.body ?? {});
    if (user.password_hash && !verifyPassword(password ?? '', user.password_hash)) {
      throw new HttpError(400, 'Password is incorrect');
    }
    const projectIds = (ctx.db.prepare('SELECT id FROM projects WHERE creator_id = ?').all(user.id) as { id: string }[]).map((p) => p.id);
    ctx.db.transaction(() => {
      // Lernprotokolle: Büro-Daten löschen, globale Beiträge ohne Personen- und Projektbezug behalten
      forgetFeedback(ctx.db, { userId: user.id });
      for (const id of projectIds) forgetFeedback(ctx.db, { projectId: id });
      ctx.db.prepare('DELETE FROM projects WHERE creator_id = ?').run(user.id);
      ctx.db.prepare('DELETE FROM evaluations WHERE creator_id = ?').run(user.id);
      ctx.db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    })();
    // Dateien der gelöschten Projekte (Uploads, Renderings, Ebenen-Bilder) mit entfernen
    for (const id of projectIds) {
      if (!/^[0-9a-f]{24}$/i.test(id)) continue;
      fs.rmSync(path.join(ctx.cfg.filesDir, id), { recursive: true, force: true });
      fs.rmSync(path.join(ctx.cfg.filesDir, 'project-layers', id), { recursive: true, force: true });
    }
    clearRefreshCookie(ctx, res);
    res.json({ success: true });
  });

  r.get('/user/marketing-consent', (req, res) => {
    res.json(marketingConsent(authOf(req).user));
  });

  r.patch('/user/marketing-consent', (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        newsletterOptIn: z.boolean().optional(),
        personalizedEmailsOptIn: z.boolean().optional(),
        partnerOptIn: z.boolean().optional(),
      }),
      req.body,
    );
    const next = { ...marketingConsent(user), ...body };
    ctx.db.prepare('UPDATE users SET marketing_consent = ?, updated_at = ? WHERE id = ?').run(toJson(next), nowIso(), user.id);
    if (body.newsletterOptIn !== undefined) syncUserNewsletter(ctx, user, body.newsletterOptIn, 'settings');
    res.json(next);
  });

  r.get('/user/settings', (req, res) => {
    res.json(userSettings(authOf(req).user));
  });

  r.patch('/user/settings', (req, res) => {
    const { user } = authOf(req);
    const body = parse(settingsPatch, req.body);
    const current = userSettings(user);
    const next = {
      ...current,
      ...(body.language ? { language: body.language } : {}),
      ...(body.uiLanguage ? { uiLanguage: body.uiLanguage } : {}),
      ...(body.projectDefaults ? { projectDefaults: body.projectDefaults } : {}),
      ...(body.onboarding ? { onboarding: { ...current.onboarding, ...body.onboarding } } : {}),
      ...(body.aiChatMode ? { aiChatMode: body.aiChatMode } : {}),
      ...(body.learning ? { learning: body.learning } : {}),
      ...(body.preloadLayers ? { preloadLayers: body.preloadLayers } : {}),
      ...(body.mode ? { mode: body.mode } : {}),
    };
    ctx.db.prepare('UPDATE users SET settings = ?, updated_at = ? WHERE id = ?').run(toJson(next), nowIso(), user.id);
    if (body.learning) applyLearningMode(ctx.db, user.id, body.learning);
    res.json(next);
  });

  return r;
}
