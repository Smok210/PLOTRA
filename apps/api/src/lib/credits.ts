import type { Ctx } from '../context.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso, objectId } from './ids.js';

export interface Credits {
  free: number;
  license: number;
  licenseMax: number;
}

/** Abrechnungsmonat des Free-Tarifs (UTC, „JJJJ-MM“); steht in der Spalte credits_free_day (Name aus der Zeit der Tagescredits) */
export const freeCreditPeriod = (d = new Date()) => d.toISOString().slice(0, 7);

/** Applies the monthly free-credit reset (UTC calendar month) and returns the current credit state. */
export function getCredits(ctx: Ctx, userId: string): Credits {
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  if (!user) throw new HttpError(404, 'User not found');
  const period = freeCreditPeriod();
  if (user.credits_free_day !== period) {
    ctx.db
      .prepare('UPDATE users SET credits_free = ?, credits_free_day = ? WHERE id = ?')
      .run(ctx.cfg.freeMonthlyCredits, period, userId);
    user.credits_free = ctx.cfg.freeMonthlyCredits;
  }
  return { free: user.credits_free, license: user.credits_license, licenseMax: user.credits_license_max };
}

export function outOfCreditsMessage(plan: string): string {
  if (plan === 'PRO' || plan === 'STUDIO' || plan === 'ENTERPRISE') return 'You have used all credits of your plan. Your credits renew at the start of your next billing period.';
  if (plan === 'TRIAL') return 'Your trial credits are used up. Upgrade your plan to get more credits.';
  return "You've used this month's free credits. Upgrade your plan to get more credits or come back next month.";
}

/**
 * Charges `amount` credits (FREE → monthly free pool, TRIAL/PRO/STUDIO/ENTERPRISE → license pool).
 * Throws 461 RequiresPlanUpgrade when insufficient. Emits `onCreditsChanged` to the user's socket room.
 */
export function chargeCredits(ctx: Ctx, userId: string, amount: number, reason: string, ref?: string): Credits {
  if (amount <= 0) return getCredits(ctx, userId);
  let result: Credits;
  try {
    result = charge(ctx, userId, amount, reason, ref);
  } catch (err) {
    // keine Credits mehr: festhalten (Verwaltung · Credits), dann wie bisher 461 an den Aufrufer. Erst im nächsten Durchlauf
    // der Ereignisschleife schreiben: läuft chargeCredits in einer äußeren Transaktion (Variante speichern, Rendering), rollt
    // der 461 sie zurück – ein sofortiges INSERT ginge dabei mit verloren.
    if (err instanceof HttpError && err.status === 461) {
      const d = err.extra as { required?: number; available?: number } | undefined;
      const zeit = nowIso();
      setImmediate(() => {
        try {
          const plan = (ctx.db.prepare('SELECT plan_type FROM users WHERE id = ?').get(userId) as { plan_type: string } | undefined)?.plan_type ?? null;
          ctx.db
            .prepare('INSERT INTO credit_denials (user_id, reason, required, available, plan, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(userId, reason, d?.required ?? amount, d?.available ?? 0, plan, zeit);
        } catch {
          /* Protokoll darf nichts stören (z. B. Datenbank schon geschlossen) */
        }
      });
    }
    throw err;
  }
  ctx.rt.toUser(userId, 'onCreditsChanged', result);
  return result;
}

function charge(ctx: Ctx, userId: string, amount: number, reason: string, ref?: string): Credits {
  return ctx.db.transaction(() => {
    const credits = getCredits(ctx, userId);
    const user = ctx.db.prepare('SELECT plan_type FROM users WHERE id = ?').get(userId) as { plan_type: string };
    const pool = user.plan_type === 'FREE' ? 'free' : 'license';
    const available = pool === 'free' ? credits.free : credits.license;
    if (available < amount) {
      throw new HttpError(461, outOfCreditsMessage(user.plan_type), { reason: 'OUT_OF_CREDITS', required: amount, available });
    }
    const col = pool === 'free' ? 'credits_free' : 'credits_license';
    ctx.db.prepare(`UPDATE users SET ${col} = ${col} - ? WHERE id = ?`).run(amount, userId);
    ctx.db
      .prepare('INSERT INTO credit_ledger (id, user_id, amount, pool, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(objectId(), userId, -amount, pool, reason, ref ?? null, nowIso());
    return pool === 'free' ? { ...credits, free: credits.free - amount } : { ...credits, license: credits.license - amount };
  })();
}

export function isFlagEnabled(ctx: Ctx, key: string): boolean {
  const row = ctx.db.prepare('SELECT enabled FROM feature_flags WHERE key = ?').get(key) as { enabled: number } | undefined;
  return row ? row.enabled === 1 : false;
}

export function chargeOnSaveEnabled(ctx: Ctx): boolean {
  return ctx.cfg.chargeOnSave && isFlagEnabled(ctx, 'charge-on-save');
}
