/**
 * Schutz der KI-Renderings im Gratis-Tarif (Dok. 64, Nutzerentscheidung 20.11.2026). Ein Bild kostet beim Bilddienst 0,13–0,24 $;
 * ohne Deckel könnte jedes Gratiskonto monatlich Kosten erzeugen, und viele Konten ließen sich mit Wegwerf-Adressen anlegen.
 *
 * - Monatsdeckel je Konto (freeMonthlyRenders), nur 1K, Ergebnis mit Wasserzeichen
 * - Deckel je Netz und Tag über alle Gratiskonten (freeRendersPerNetPerDay) – gegen viele Konten von einem Anschluss
 * - Tagesbudget aller Gratis-Renders zusammen (freeRenderDailyBudgetUsd); bei 80 % und bei Erreichen eine Mail an ADMIN_EMAILS,
 *   danach sind Gratis-Renders bis zum nächsten UTC-Tag pausiert. Laufende Aufrufe sind reserviert (keine Überschreitung durch
 *   gleichzeitige Anfragen).
 *
 * Netze werden nur gehasht gespeichert (HMAC mit dem Server-Geheimnis), nie als Klartext-IP.
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { GlobalFonts, createCanvas, loadImage } from '@napi-rs/canvas';
import type { RenderSize } from '../config.js';
import type { Ctx } from '../context.js';
import { HttpError } from './errors.js';
import { sendMail } from './mail.js';
import { clientNet } from './rateLimit.js';

export const RENDER_SIZES = ['1K', '2K', '4K'] as const satisfies readonly RenderSize[];

/** Netz (IPv4 einzeln, IPv6 je /64) als nicht umkehrbarer Schlüssel */
export function netHash(ctx: Ctx, ip: string | undefined): string {
  return crypto.createHmac('sha256', `plotra-net|${ctx.cfg.jwtSecret}`).update(clientNet(ip)).digest('hex').slice(0, 24);
}

const monthStart = (d = new Date()) => `${d.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
const dayStart = (d = new Date()) => `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;

export interface FreeRenderQuota {
  used: number;
  limit: number;
  /** Gratis-Renders heute insgesamt pausiert (Tagesbudget erreicht) */
  paused: boolean;
}

/** laufende, noch nicht gespeicherte Gratis-Aufrufe (USD) – gehört zum Tagesbudget */
let reservedUsd = 0;
/** je UTC-Tag höchstens eine Meldung je Schwelle */
const notified = new Set<string>();

function spentTodayUsd(ctx: Ctx): number {
  const row = ctx.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM renders WHERE free = 1 AND created_at >= ?').get(dayStart()) as { s: number };
  return row.s;
}

export function freeRenderQuota(ctx: Ctx, userId: string): FreeRenderQuota {
  const used = (ctx.db.prepare('SELECT COUNT(*) AS n FROM renders WHERE user_id = ? AND free = 1 AND created_at >= ?').get(userId, monthStart()) as { n: number }).n;
  const cheapest = ctx.cfg.renderCostUsd['1K'];
  return { used, limit: ctx.cfg.freeMonthlyRenders, paused: spentTodayUsd(ctx) + reservedUsd + cheapest > ctx.cfg.freeRenderDailyBudgetUsd };
}

function notifyBudget(ctx: Ctx, level: 'warn' | 'reached', spent: number) {
  const key = `${dayStart().slice(0, 10)}:${level}`;
  if (notified.has(key)) return;
  notified.add(key);
  const budget = ctx.cfg.freeRenderDailyBudgetUsd;
  const text =
    level === 'reached'
      ? [`Das Tagesbudget für Gratis-Renderings (${budget.toFixed(2)} $) ist erreicht: heute ${spent.toFixed(2)} $.`, 'Gratis-Renderings sind bis 0:00 Uhr UTC pausiert. Zahlende Konten rendern weiter.', 'Ungewöhnlich hoher Verbrauch kann auf massenhaft angelegte Konten hindeuten – bitte die Registrierungen von heute ansehen.']
      : [`Gratis-Renderings haben heute 80 % des Tagesbudgets erreicht: ${spent.toFixed(2)} von ${budget.toFixed(2)} $.`, 'Bei 100 % werden Gratis-Renderings bis zum nächsten Tag pausiert.'];
  console.warn(`[render] Gratis-Tagesbudget ${level === 'reached' ? 'erreicht' : 'zu 80 % verbraucht'}: ${spent.toFixed(2)} / ${budget.toFixed(2)} USD`);
  for (const to of ctx.cfg.adminEmails) {
    sendMail(ctx, {
      to,
      subject: level === 'reached' ? 'PLOTRA: Gratis-Renderings für heute pausiert (Tagesbudget erreicht)' : 'PLOTRA: Gratis-Renderings bei 80 % des Tagesbudgets',
      paragraphs: text,
      internal: true,
    });
  }
}

/**
 * Prüft einen Gratis-Render vor dem (kostenpflichtigen) Aufruf beim Bilddienst und reserviert seine Kosten im Tagesbudget.
 * Wirft HttpError mit Nutzermeldung; sonst `release()` nach dem Aufruf aufrufen (Erfolg oder Fehler).
 */
export function reserveFreeRender(ctx: Ctx, opts: { userId: string; net: string; size: RenderSize }): { costUsd: number; release: () => void } {
  if (opts.size !== '1K') throw new HttpError(461, 'Higher resolutions (2K, 4K) are available in paid plans.', { reason: 'RENDER_SIZE_PLAN' });
  const quota = freeRenderQuota(ctx, opts.userId);
  if (quota.used >= quota.limit) {
    throw new HttpError(461, 'You have used the free renders for this month. Upgrade for more renders.', { reason: 'FREE_RENDERS_USED', used: quota.used, limit: quota.limit });
  }
  const fromNet = (ctx.db.prepare('SELECT COUNT(*) AS n FROM renders WHERE free = 1 AND net = ? AND created_at >= ?').get(opts.net, dayStart()) as { n: number }).n;
  if (fromNet >= ctx.cfg.freeRendersPerNetPerDay) throw new HttpError(429, 'The free render limit for your network has been reached for today.');
  const cost = ctx.cfg.renderCostUsd[opts.size];
  const spent = spentTodayUsd(ctx) + reservedUsd;
  const budget = ctx.cfg.freeRenderDailyBudgetUsd;
  if (spent + cost > budget) {
    notifyBudget(ctx, 'reached', spent);
    throw new HttpError(503, 'Free renders are paused for today. Please try again tomorrow or upgrade your plan.', { reason: 'FREE_RENDER_BUDGET' });
  }
  if (spent + cost >= budget * 0.8) notifyBudget(ctx, 'warn', spent + cost);
  reservedUsd += cost;
  let released = false;
  return {
    costUsd: cost,
    release: () => {
      if (released) return;
      released = true;
      reservedUsd = Math.max(0, reservedUsd - cost);
    },
  };
}

/** nur für Tests: Reservierungen und Meldungs-Merker zurücksetzen */
export function resetRenderGuard() {
  reservedUsd = 0;
  notified.clear();
}

/* ---------------- Wasserzeichen ---------------- */

const WATERMARK_FONT = 'PlotraWatermark';
let fontState: 'unknown' | 'ok' | 'missing' = 'unknown';

/** Liberation Sans Bold (SIL OFL) aus pdfjs-dist – auf dem Server gibt es sonst keine verlässliche Schrift */
function ensureFont(): string {
  if (fontState === 'unknown') {
    try {
      const pkg = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
      const ok = GlobalFonts.registerFromPath(path.join(path.dirname(pkg), 'standard_fonts', 'LiberationSans-Bold.ttf'), WATERMARK_FONT);
      fontState = ok ? 'ok' : 'missing';
    } catch {
      fontState = 'missing';
    }
  }
  return fontState === 'ok' ? WATERMARK_FONT : 'sans-serif';
}

export const WATERMARK_TEXT = 'PLOTRA · Free plan';

/** Schriftzug unten rechts (halbtransparent, mit Schatten für helle und dunkle Bilder); gleiches Format wie die Eingabe */
export async function applyWatermark(data: Buffer, mimeType: string): Promise<{ data: Buffer; mimeType: string }> {
  const img = await loadImage(data);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const size = Math.max(14, Math.round(Math.min(img.width, img.height) * 0.035));
  const pad = Math.round(size * 0.8);
  g.font = `${size}px ${ensureFont()}`;
  g.textAlign = 'right';
  g.textBaseline = 'bottom';
  g.shadowColor = 'rgba(0, 0, 0, 0.55)';
  g.shadowBlur = Math.round(size * 0.35);
  g.fillStyle = 'rgba(255, 255, 255, 0.85)';
  g.fillText(WATERMARK_TEXT, img.width - pad, img.height - pad);
  if (mimeType === 'image/jpeg') return { data: await c.encode('jpeg', 92), mimeType };
  return { data: await c.encode('png'), mimeType: 'image/png' };
}
