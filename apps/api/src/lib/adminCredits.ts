/**
 * Verwaltung · Credits: Verbrauch und Gutschriften aus `credit_ledger`, dazu abgewiesene Buchungen (`credit_denials`, Antwort 461).
 * - Zusammenfassung für den Zeitraum: verbraucht, gutgeschrieben, Nutzer mit Verbrauch, Abweisungen; Verbrauch je Tag und Zweck.
 * - „An der Grenze“: Nutzer, die im Zeitraum keine Credits mehr hatten (häufigste zuerst) – Kandidaten für ein Upgrade.
 * - Buchungen neueste zuerst mit Nutzer, Zweck, Topf; Filter nach Nutzer (Text) und Zweck.
 */
import type { Ctx } from '../context.js';

export interface CreditQuery {
  days: number;
  q?: string;
  reason?: string;
  limit: number;
  offset: number;
}

export function parseCreditQuery(raw: Record<string, unknown>): CreditQuery {
  const num = (v: unknown, d: number, min: number, max: number) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.floor(x))) : d;
  };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : undefined);
  return { days: num(raw.days, 30, 1, 365), q: str(raw.q), reason: str(raw.reason), limit: num(raw.limit, 50, 1, 200), offset: num(raw.offset, 0, 0, 1e6) };
}

export function listCredits(ctx: Ctx, query: CreditQuery) {
  const since = new Date(Date.now() - query.days * 86_400_000).toISOString();
  const where = ['l.created_at >= @since'];
  const args: Record<string, unknown> = { since };
  if (query.q) {
    where.push("u.email LIKE @q ESCAPE '\\'");
    args.q = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  if (query.reason) {
    where.push('l.reason = @reason');
    args.reason = query.reason;
  }
  const from = `FROM credit_ledger l LEFT JOIN users u ON u.id = l.user_id WHERE ${where.join(' AND ')}`;
  const sum = ctx.db
    .prepare(
      `SELECT COALESCE(-SUM(CASE WHEN l.amount < 0 THEN l.amount END), 0) AS used, COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount END), 0) AS granted,
              COUNT(DISTINCT CASE WHEN l.amount < 0 THEN l.user_id END) AS users, COUNT(*) AS n ${from}`,
    )
    .get(args) as { used: number; granted: number; users: number; n: number };
  const byDay = ctx.db
    .prepare(`SELECT substr(l.created_at, 1, 10) AS day, -SUM(CASE WHEN l.amount < 0 THEN l.amount ELSE 0 END) AS used ${from} GROUP BY day ORDER BY day`)
    .all(args) as { day: string; used: number }[];
  const byReason = ctx.db
    .prepare(
      `SELECT l.reason, COALESCE(-SUM(CASE WHEN l.amount < 0 THEN l.amount END), 0) AS used, COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount END), 0) AS granted, COUNT(*) AS n
       ${from} GROUP BY l.reason ORDER BY used DESC, granted DESC`,
    )
    .all(args) as { reason: string; used: number; granted: number; n: number }[];
  const rows = ctx.db
    .prepare(
      `SELECT l.id, l.created_at AS time, l.user_id AS userId, u.email, l.amount, l.pool, l.reason, l.ref
       ${from} ORDER BY l.created_at DESC, l.id DESC LIMIT @limit OFFSET @offset`,
    )
    .all({ ...args, limit: query.limit, offset: query.offset });

  const denials = ctx.db
    .prepare(
      `SELECT d.user_id AS userId, u.email, u.plan_type AS plan, COUNT(*) AS n, MAX(d.created_at) AS last, GROUP_CONCAT(DISTINCT d.reason) AS reasons
       FROM credit_denials d LEFT JOIN users u ON u.id = d.user_id WHERE d.created_at >= ? GROUP BY d.user_id ORDER BY n DESC, last DESC LIMIT 20`,
    )
    .all(since) as { userId: string; email: string | null; plan: string | null; n: number; last: string; reasons: string }[];
  const denialCount = (ctx.db.prepare('SELECT COUNT(*) AS n FROM credit_denials WHERE created_at >= ?').get(since) as { n: number }).n;

  return {
    days: query.days,
    summary: { used: sum.used, granted: sum.granted, users: sum.users, denials: denialCount, denialUsers: denials.length },
    byDay,
    byReason,
    denials: denials.map((d) => ({ ...d, reasons: d.reasons ? d.reasons.split(',') : [] })),
    rows,
    total: sum.n,
  };
}
