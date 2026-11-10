import type { Ctx } from '../context.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso, objectId } from './ids.js';

export interface Credits {
  free: number;
  license: number;
  licenseMax: number;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Applies the daily free-credit reset (UTC day) and returns the current credit state. */
export function getCredits(ctx: Ctx, userId: string): Credits {
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  if (!user) throw new HttpError(404, 'User not found');
  const day = today();
  if (user.credits_free_day !== day) {
    ctx.db
      .prepare('UPDATE users SET credits_free = ?, credits_free_day = ? WHERE id = ?')
      .run(ctx.cfg.freeDailyCredits, day, userId);
    user.credits_free = ctx.cfg.freeDailyCredits;
  }
  return { free: user.credits_free, license: user.credits_license, licenseMax: user.credits_license_max };
}

export function outOfCreditsMessage(plan: string): string {
  if (plan === 'PRO') return 'You have used all credits of your plan. Your credits renew at the start of your next billing period.';
  if (plan === 'TRIAL') return 'Your trial credits are used up. Upgrade your plan to get more credits.';
  return "You've reached today's free credit limit. Upgrade your plan to get more credits or come back tomorrow.";
}

/**
 * Charges `amount` credits (FREE → daily free pool, TRIAL/PRO → license pool).
 * Throws 461 RequiresPlanUpgrade when insufficient. Emits `onCreditsChanged` to the user's socket room.
 */
export function chargeCredits(ctx: Ctx, userId: string, amount: number, reason: string, ref?: string): Credits {
  if (amount <= 0) return getCredits(ctx, userId);
  const result = ctx.db.transaction(() => {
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
  ctx.rt.toUser(userId, 'onCreditsChanged', result);
  return result;
}

export function isFlagEnabled(ctx: Ctx, key: string): boolean {
  const row = ctx.db.prepare('SELECT enabled FROM feature_flags WHERE key = ?').get(key) as { enabled: number } | undefined;
  return row ? row.enabled === 1 : false;
}

export function chargeOnSaveEnabled(ctx: Ctx): boolean {
  return ctx.cfg.chargeOnSave && isFlagEnabled(ctx, 'charge-on-save');
}
