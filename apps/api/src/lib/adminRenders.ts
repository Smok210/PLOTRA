/**
 * Verwaltung · Renderings: alle KI-Renderings über alle Nutzer mit Kosten (Kostenkontrolle beim Bilddienst).
 * - Zusammenfassung für den Zeitraum: Anzahl, Kosten, Anteil im Gratis-Tarif, Kosten je Tag, nach Bildgröße und Anbieter.
 * - Liste neueste zuerst mit Nutzer, Projekt, Größe, Anbieter, Kosten und Vorschaubild; Filter nach Nutzer (Text) und Anbieter.
 * Anbieter, Modell und Laufzeit stehen im JSON `params` (siehe routes/render.ts).
 */
import type { Ctx } from '../context.js';
import { fromJson } from '../db.js';

export interface RenderQuery {
  days: number;
  q?: string;
  provider?: string;
  limit: number;
  offset: number;
}

const round = (v: number) => Math.round(v * 100) / 100;

export function parseRenderQuery(raw: Record<string, unknown>): RenderQuery {
  const num = (v: unknown, d: number, min: number, max: number) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.floor(x))) : d;
  };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : undefined);
  return { days: num(raw.days, 30, 1, 365), q: str(raw.q), provider: str(raw.provider), limit: num(raw.limit, 48, 1, 200), offset: num(raw.offset, 0, 0, 1e6) };
}

export function listRenders(ctx: Ctx, query: RenderQuery) {
  const since = new Date(Date.now() - query.days * 86_400_000).toISOString();
  const where = ['r.created_at >= @since'];
  const args: Record<string, unknown> = { since };
  if (query.q) {
    where.push("(u.email LIKE @q ESCAPE '\\' OR p.name LIKE @q ESCAPE '\\')");
    args.q = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  if (query.provider) {
    where.push("COALESCE(json_extract(r.params, '$.provider'), '') = @provider");
    args.provider = query.provider === '–' ? '' : query.provider;
  }
  const from = `FROM renders r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN projects p ON p.id = r.project_id WHERE ${where.join(' AND ')}`;

  const sum = ctx.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(r.cost_usd), 0) AS cost, COALESCE(SUM(r.free), 0) AS free, COUNT(DISTINCT r.user_id) AS users ${from}`).get(args) as {
    n: number;
    cost: number;
    free: number;
    users: number;
  };
  const group = (expr: string, order = 'k') =>
    (ctx.db.prepare(`SELECT ${expr} AS k, COUNT(*) AS n, COALESCE(SUM(r.cost_usd), 0) AS cost ${from} GROUP BY k ORDER BY ${order}`).all(args) as { k: string | null; n: number; cost: number }[]).map(
      (g) => ({ key: g.k ?? '–', n: g.n, cost: round(g.cost) }),
    );

  const rows = (
    ctx.db
      .prepare(
        `SELECT r.id, r.created_at, r.user_id, u.email, r.project_id, p.name AS project, r.output_size, r.cost_usd, r.free, r.params, r.thumbnail_path, r.image_path
         ${from} ORDER BY r.created_at DESC LIMIT @limit OFFSET @offset`,
      )
      .all({ ...args, limit: query.limit, offset: query.offset }) as {
      id: string;
      created_at: string;
      user_id: string;
      email: string | null;
      project_id: string;
      project: string | null;
      output_size: string | null;
      cost_usd: number;
      free: number;
      params: string;
      thumbnail_path: string;
      image_path: string;
    }[]
  ).map((r) => {
    const p = fromJson<Record<string, unknown>>(r.params, {});
    return {
      id: r.id,
      createdAt: r.created_at,
      userId: r.user_id,
      email: r.email,
      projectId: r.project_id,
      project: r.project,
      size: r.output_size,
      costUsd: round(r.cost_usd),
      free: !!r.free,
      provider: typeof p.provider === 'string' ? p.provider : null,
      model: typeof p.model === 'string' ? p.model : null,
      elapsedMs: typeof p.elapsedMs === 'number' ? p.elapsedMs : null,
      thumbnailUrl: `/api/files/${r.thumbnail_path}`,
      imageUrl: `/api/files/${r.image_path}`,
    };
  });

  return {
    days: query.days,
    summary: {
      count: sum.n,
      costUsd: round(sum.cost),
      free: sum.free,
      users: sum.users,
      avgCostUsd: sum.n ? Math.round((sum.cost / sum.n) * 1000) / 1000 : 0,
    },
    byDay: group('substr(r.created_at, 1, 10)'),
    bySize: group("COALESCE(r.output_size, '–')", 'n DESC'),
    byProvider: group("COALESCE(json_extract(r.params, '$.provider'), '–')", 'n DESC'),
    rows,
    total: sum.n,
  };
}
