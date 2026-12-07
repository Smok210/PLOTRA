/**
 * Öffentliche Routen der Warteliste (Closed Beta, ohne Anmeldung), siehe lib/warteliste.ts:
 * - POST /warteliste/anmelden  {email, lang?, rolle?, grundstueck?, quelle?, firma?}: Double-Opt-in. `firma` ist ein
 *   unsichtbares Fangfeld für Bots. Antwort immer {ok: true}. Je IP höchstens 10 je Stunde. CORS für die Website
 *   (app.ts, NEWSLETTER_ORIGINS).
 * - GET/POST /warteliste/bestaetigen?t=…: Seite mit Knopf / Bestätigung.
 * - GET/POST /warteliste/abmelden?t=…: Seite mit Knopf / Austragen.
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { seite } from '../lib/newsletter.js';
import { createLimiter, ipKey, rateLimit } from '../lib/rateLimit.js';
import { parse } from '../lib/validate.js';
import { confirmWaitlistByToken, joinWaitlist, removeWaitlistByToken, WARTELISTE_SEITEN, waitlistTokenLang, waitlistTokenStatus } from '../lib/warteliste.js';

const anmeldung = z.object({
  email: z.string().trim().email().max(254),
  lang: z.enum(['de', 'en']).optional(),
  rolle: z.string().max(80).optional(),
  grundstueck: z.string().max(300).optional(),
  quelle: z.string().max(60).optional(),
  firma: z.string().max(200).optional(),
});

function html(res: Response, status: number, body: string) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('X-Robots-Tag', 'noindex');
  res.send(body);
}

export function wartelisteRouter(ctx: Ctx): Router {
  const r = Router();
  const limiter = createLimiter(10, 60 * 60 * 1000);

  r.post('/warteliste/anmelden', rateLimit(limiter, ipKey('warteliste')), (req, res) => {
    const body = parse(anmeldung, req.body);
    // Fangfeld ausgefüllt: so tun, als ob (Bots sollen nichts lernen)
    if (!body.firma) joinWaitlist(ctx, body);
    res.json({ ok: true });
  });

  const token = (q: unknown) => (typeof q === 'string' ? q : '');

  r.get('/warteliste/bestaetigen', (req, res) => {
    const t = token(req.query.t);
    const lang = waitlistTokenLang(ctx, t);
    const s = WARTELISTE_SEITEN[lang];
    const status = waitlistTokenStatus(ctx, t);
    if (!status || status === 'removed') return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    if (status === 'active') return html(res, 200, seite(lang, s.bestaetigt[0], s.bestaetigt[1]));
    html(res, 200, seite(lang, s.bestaetigen[0], s.bestaetigen[1], { action: `bestaetigen?t=${encodeURIComponent(t)}`, knopf: s.bestaetigen[2] }));
  });
  r.post('/warteliste/bestaetigen', (req, res) => {
    const row = confirmWaitlistByToken(ctx, token(req.query.t));
    const lang = row?.lang ?? 'de';
    const s = WARTELISTE_SEITEN[lang];
    if (!row || row.status !== 'active') return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    html(res, 200, seite(lang, s.bestaetigt[0], s.bestaetigt[1]));
  });

  r.get('/warteliste/abmelden', (req, res) => {
    const t = token(req.query.t);
    const lang = waitlistTokenLang(ctx, t);
    const s = WARTELISTE_SEITEN[lang];
    const status = waitlistTokenStatus(ctx, t);
    if (!status) return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    if (status === 'removed') return html(res, 200, seite(lang, s.abgemeldet[0], s.abgemeldet[1]));
    html(res, 200, seite(lang, s.abmelden[0], s.abmelden[1], { action: `abmelden?t=${encodeURIComponent(t)}`, knopf: s.abmelden[2] }));
  });
  r.post('/warteliste/abmelden', (req, res) => {
    const row = removeWaitlistByToken(ctx, token(req.query.t));
    const lang = row?.lang ?? 'de';
    const s = WARTELISTE_SEITEN[lang];
    if (!row) return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    html(res, 200, seite(lang, s.abgemeldet[0], s.abgemeldet[1]));
  });

  return r;
}
