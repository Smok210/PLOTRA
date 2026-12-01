/**
 * Öffentliche Newsletter-Routen (ohne Anmeldung), siehe lib/newsletter.ts:
 * - POST /newsletter/subscribe  {email, lang, firma?}: Website-Anmeldung, Double-Opt-in. `firma` ist ein unsichtbares Fangfeld
 *   für Bots. Antwort immer {ok: true}. Je IP höchstens 10 je Stunde. CORS für die Website (app.ts, NEWSLETTER_ORIGINS).
 * - GET/POST /newsletter/bestaetigen?t=…: Seite mit Knopf / Bestätigung.
 * - GET/POST /newsletter/abmelden?t=…: Seite mit Knopf / Abmeldung; POST nimmt auch „List-Unsubscribe=One-Click“ (RFC 8058).
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { createLimiter, ipKey, rateLimit } from '../lib/rateLimit.js';
import { confirmByToken, seite, SEITEN, subscribeWebsite, tokenLang, tokenStatus, unsubscribeByToken } from '../lib/newsletter.js';
import { parse } from '../lib/validate.js';

const anmeldung = z.object({
  email: z.string().trim().email().max(254),
  lang: z.enum(['de', 'en']).optional(),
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

export function newsletterRouter(ctx: Ctx): Router {
  const r = Router();
  const limiter = createLimiter(10, 60 * 60 * 1000);

  r.post('/newsletter/subscribe', rateLimit(limiter, ipKey('newsletter')), (req, res) => {
    const body = parse(anmeldung, req.body);
    // Fangfeld ausgefüllt: so tun, als ob (Bots sollen nichts lernen)
    if (!body.firma) subscribeWebsite(ctx, body.email, body.lang ?? 'de');
    res.json({ ok: true });
  });

  const token = (q: unknown) => (typeof q === 'string' ? q : '');

  r.get('/newsletter/bestaetigen', (req, res) => {
    const t = token(req.query.t);
    const lang = tokenLang(ctx, t);
    const s = SEITEN[lang];
    const status = tokenStatus(ctx, t);
    if (!status || status === 'unsubscribed') return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    if (status === 'active') return html(res, 200, seite(lang, s.bestaetigt[0], s.bestaetigt[1]));
    html(res, 200, seite(lang, s.bestaetigen[0], s.bestaetigen[1], { action: `bestaetigen?t=${encodeURIComponent(t)}`, knopf: s.bestaetigen[2] }));
  });
  r.post('/newsletter/bestaetigen', (req, res) => {
    const t = token(req.query.t);
    const row = confirmByToken(ctx, t);
    const s = SEITEN[row?.lang ?? 'de'];
    if (!row || row.status !== 'active') return html(res, 404, seite(row?.lang ?? 'de', s.ungueltig[0], s.ungueltig[1]));
    html(res, 200, seite(row.lang, s.bestaetigt[0], s.bestaetigt[1]));
  });

  r.get('/newsletter/abmelden', (req, res) => {
    const t = token(req.query.t);
    const lang = tokenLang(ctx, t);
    const s = SEITEN[lang];
    const status = tokenStatus(ctx, t);
    if (!status) return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    if (status === 'unsubscribed') return html(res, 200, seite(lang, s.abgemeldet[0], s.abgemeldet[1]));
    html(res, 200, seite(lang, s.abmelden[0], s.abmelden[1], { action: `abmelden?t=${encodeURIComponent(t)}`, knopf: s.abmelden[2] }));
  });
  r.post('/newsletter/abmelden', (req, res) => {
    const t = token(req.query.t);
    const row = unsubscribeByToken(ctx, t);
    const lang = row?.lang ?? 'de';
    const s = SEITEN[lang];
    if (!row) return html(res, 404, seite(lang, s.ungueltig[0], s.ungueltig[1]));
    html(res, 200, seite(lang, s.abgemeldet[0], s.abgemeldet[1]));
  });

  return r;
}
