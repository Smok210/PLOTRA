/**
 * Verwaltung (Nutzer 27.11.2026): Kennzahlen, Nutzer (Tarif, Status, Credits, Abmelden), Projekte, Funktionsschalter und ein
 * Protokoll aller Eingriffe. Zugang nur für die Adressen in ADMIN_EMAILS. Jede Änderung läuft über dieselben Regeln wie die
 * App (Credits über das Kassenbuch, Sperren und Abmelden über token_version und widerrufene Sitzungen) und steht im
 * Protokoll `admin_audit`.
 *
 * Erweiterbar: neue Spalten in USER_COLUMNS/PROJECT_COLUMNS (Name → SQL-Ausdruck, sortierbar), neue Schalter in FLAGS,
 * neue Kennzahlen in overview(). Die Oberfläche liest Spalten, Filter und Schalter aus den Antworten.
 */
import type { Ctx } from '../context.js';
import type { UserRow } from './auth.js';
import { PLANS } from './catalog.js';
import { getCredits } from './credits.js';
import { HttpError } from './errors.js';
import { nowIso, objectId } from './ids.js';

export const isAdmin = (ctx: Ctx, user: Pick<UserRow, 'email'>): boolean => ctx.cfg.adminEmails.includes(user.email.toLowerCase());

export const PLAN_TYPES = ['FREE', 'TRIAL', 'PRO', 'STUDIO', 'ENTERPRISE'] as const;
export const USER_STATUSES = ['ACTIVE', 'INACTIVE', 'BANNED'] as const;
export const LICENSE_STATUSES = ['FREE', 'PRO', 'CHURNED'] as const;

/** Funktionsschalter mit Beschreibung; unbekannte Schlüssel aus der Datenbank erscheinen ohne Beschreibung */
export const FLAGS: { key: string; label: string; description: string; default: boolean }[] = [
  { key: 'charge-on-save', label: 'Credits beim Speichern', description: 'Speichern eines Entwurfs kostet Credits (nur wenn CHARGE_ON_SAVE in der Serverkonfiguration an ist).', default: true },
];

/** Protokoll der Eingriffe */
export function audit(ctx: Ctx, adminId: string, action: string, targetType: string, targetId: string | null, detail: Record<string, unknown> = {}) {
  ctx.db
    .prepare('INSERT INTO admin_audit (id, admin_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(objectId(), adminId, action, targetType, targetId, JSON.stringify(detail), nowIso());
}

const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const n = (ctx: Ctx, sql: string, ...args: unknown[]) => Number((ctx.db.prepare(sql).get(...args) as { n: number | null } | undefined)?.n ?? 0);

/** Kennzahlen der Übersicht */
export function overview(ctx: Ctx) {
  const d7 = daysAgo(7);
  const d30 = daysAgo(30);
  const byPlan = Object.fromEntries((ctx.db.prepare('SELECT plan_type AS k, COUNT(*) AS n FROM users GROUP BY plan_type').all() as { k: string; n: number }[]).map((r) => [r.k, r.n]));
  const signups = ctx.db
    .prepare("SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY day ORDER BY day")
    .all(d30) as { day: string; n: number }[];
  return {
    users: {
      total: n(ctx, 'SELECT COUNT(*) AS n FROM users'),
      new7: n(ctx, 'SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', d7),
      new30: n(ctx, 'SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', d30),
      active7: n(ctx, 'SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE last_used_at >= ?', d7),
      active30: n(ctx, 'SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE last_used_at >= ?', d30),
      banned: n(ctx, "SELECT COUNT(*) AS n FROM users WHERE status <> 'ACTIVE'"),
      byPlan,
    },
    projects: {
      total: n(ctx, 'SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL'),
      new30: n(ctx, 'SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND created_at >= ?', d30),
      variants: n(ctx, 'SELECT COUNT(*) AS n FROM evaluations'),
    },
    renders: {
      total30: n(ctx, 'SELECT COUNT(*) AS n FROM renders WHERE created_at >= ?', d30),
      costUsd30: Math.round(n(ctx, 'SELECT SUM(cost_usd) AS n FROM renders WHERE created_at >= ?', d30) * 100) / 100,
    },
    credits: {
      used30: -n(ctx, 'SELECT SUM(amount) AS n FROM credit_ledger WHERE amount < 0 AND created_at >= ?', d30),
      byReason30: ctx.db
        .prepare('SELECT reason, -SUM(amount) AS used FROM credit_ledger WHERE amount < 0 AND created_at >= ? GROUP BY reason ORDER BY used DESC LIMIT 10')
        .all(d30) as { reason: string; used: number }[],
    },
    signups,
  };
}

/* ---------------- Nutzer ---------------- */

/** Spalten der Nutzerliste: SQL-Ausdruck (u = users), sortierbar */
const USER_COLUMNS: Record<string, string> = {
  email: 'u.email',
  name: "u.last_name || ' ' || u.first_name",
  plan: 'u.plan_type',
  status: 'u.status',
  created: 'u.created_at',
  lastSeen: '(SELECT MAX(s.last_used_at) FROM sessions s WHERE s.user_id = u.id)',
  projects: '(SELECT COUNT(*) FROM projects p WHERE p.creator_id = u.id AND p.deleted_at IS NULL)',
  logins: 'u.login_count',
};

export interface ListQuery {
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  filters?: Record<string, string | undefined>;
}

const companyName = (raw: string | null) => {
  try {
    return raw ? ((JSON.parse(raw) as { name?: string }).name ?? null) : null;
  } catch {
    return null;
  }
};

export function listUsers(ctx: Ctx, q: ListQuery) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.q?.trim()) {
    where.push("(u.email LIKE ? OR (u.first_name || ' ' || u.last_name) LIKE ? OR u.company LIKE ? OR u.id = ?)");
    const like = `%${q.q.trim()}%`;
    args.push(like, like, like, q.q.trim());
  }
  if (q.filters?.plan && (PLAN_TYPES as readonly string[]).includes(q.filters.plan)) {
    where.push('u.plan_type = ?');
    args.push(q.filters.plan);
  }
  if (q.filters?.status && (USER_STATUSES as readonly string[]).includes(q.filters.status)) {
    where.push('u.status = ?');
    args.push(q.filters.status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sort = USER_COLUMNS[q.sort ?? ''] ?? USER_COLUMNS.created;
  const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(200, Math.max(1, q.limit ?? 50));
  const offset = Math.max(0, q.offset ?? 0);
  const total = n(ctx, `SELECT COUNT(*) AS n FROM users u ${w}`, ...args);
  const rows = ctx.db
    .prepare(
      `SELECT u.id, u.email, u.first_name, u.last_name, u.company, u.plan_type, u.license_status, u.status, u.email_confirmed,
              u.credits_free, u.credits_license, u.credits_license_max, u.login_count, u.created_at,
              ${USER_COLUMNS.lastSeen} AS last_seen, ${USER_COLUMNS.projects} AS projects
       FROM users u ${w} ORDER BY ${sort} ${dir} NULLS LAST, u.id LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset) as (Record<string, unknown> & { company: string | null })[];
  return {
    total,
    limit,
    offset,
    rows: rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim(),
      company: companyName(r.company),
      plan: r.plan_type,
      licenseStatus: r.license_status,
      status: r.status,
      emailConfirmed: r.email_confirmed === 1,
      credits: { free: r.credits_free, license: r.credits_license, licenseMax: r.credits_license_max },
      logins: r.login_count,
      projects: r.projects,
      lastSeen: r.last_seen ?? null,
      created: r.created_at,
    })),
  };
}

function userRow(ctx: Ctx, id: string): UserRow {
  const u = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!u) throw new HttpError(404, 'User not found');
  return u;
}

export function userDetail(ctx: Ctx, id: string) {
  userRow(ctx, id);
  const credits = getCredits(ctx, id); // wendet den Monatswechsel der Gratis-Credits an
  const base = listUsers(ctx, { q: id, limit: 1 }).rows[0];
  const projects = ctx.db
    .prepare('SELECT id, name, city, created_at, updated_at, deleted_at, (SELECT COUNT(*) FROM evaluations e WHERE e.project_id = p.id) AS variants FROM projects p WHERE creator_id = ? ORDER BY updated_at DESC LIMIT 100')
    .all(id);
  const ledger = ctx.db.prepare('SELECT amount, pool, reason, ref, created_at FROM credit_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(id);
  const sessions = ctx.db
    .prepare('SELECT created_at, last_used_at, revoked_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC LIMIT 10')
    .all(id);
  const renders = n(ctx, 'SELECT COUNT(*) AS n FROM renders WHERE user_id = ?', id);
  const auditRows = ctx.db.prepare("SELECT action, detail, created_at FROM admin_audit WHERE target_type = 'user' AND target_id = ? ORDER BY created_at DESC LIMIT 30").all(id) as {
    action: string;
    detail: string;
    created_at: string;
  }[];
  return {
    ...base,
    credits,
    projects,
    ledger,
    sessions,
    renders,
    audit: auditRows.map((a) => ({ ...a, detail: JSON.parse(a.detail || '{}') })),
  };
}

/** alle Sitzungen beenden und ausgegebene Zugangsschlüssel ungültig machen */
function signOutEverywhere(ctx: Ctx, id: string) {
  ctx.db.prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
  ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), id);
}

export interface UserPatch {
  plan?: (typeof PLAN_TYPES)[number];
  status?: (typeof USER_STATUSES)[number];
  licenseStatus?: (typeof LICENSE_STATUSES)[number];
  emailConfirmed?: boolean;
  /** Lizenz-Credits auf das Kontingent des (neuen) Tarifs setzen */
  resetCredits?: boolean;
}

export function updateUser(ctx: Ctx, admin: UserRow, id: string, patch: UserPatch) {
  const before = userRow(ctx, id);
  if (id === admin.id && patch.status && patch.status !== 'ACTIVE') throw new HttpError(400, 'You cannot block your own account.');
  ctx.db.transaction(() => {
    const now = nowIso();
    if (patch.plan && patch.plan !== before.plan_type) ctx.db.prepare('UPDATE users SET plan_type = ?, user_version = user_version + 1, updated_at = ? WHERE id = ?').run(patch.plan, now, id);
    if (patch.licenseStatus && patch.licenseStatus !== before.license_status) ctx.db.prepare('UPDATE users SET license_status = ?, updated_at = ? WHERE id = ?').run(patch.licenseStatus, now, id);
    if (patch.emailConfirmed !== undefined) ctx.db.prepare('UPDATE users SET email_confirmed = ?, updated_at = ? WHERE id = ?').run(patch.emailConfirmed ? 1 : 0, now, id);
    if (patch.resetCredits) {
      const plan = PLANS.find((p) => p.planType === (patch.plan ?? before.plan_type));
      if (plan && typeof plan.credits === 'number' && plan.planType !== 'FREE') {
        const delta = plan.credits - before.credits_license;
        ctx.db.prepare('UPDATE users SET credits_license = ?, credits_license_max = ?, updated_at = ? WHERE id = ?').run(plan.credits, plan.credits, now, id);
        if (delta !== 0)
          ctx.db
            .prepare('INSERT INTO credit_ledger (id, user_id, amount, pool, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(objectId(), id, delta, 'license', 'admin:plan-reset', admin.id, now);
      }
    }
    if (patch.status && patch.status !== before.status) {
      ctx.db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(patch.status, now, id);
      if (patch.status !== 'ACTIVE') signOutEverywhere(ctx, id);
    }
    audit(ctx, admin.id, 'user.update', 'user', id, {
      ...patch,
      before: { plan: before.plan_type, status: before.status, licenseStatus: before.license_status, emailConfirmed: before.email_confirmed === 1 },
    });
  })();
  const credits = getCredits(ctx, id);
  ctx.rt.toUser(id, 'onCreditsChanged', credits);
  return userDetail(ctx, id);
}

/** Credits gutschreiben (+) oder abziehen (−); nie unter null */
export function adjustCredits(ctx: Ctx, admin: UserRow, id: string, pool: 'free' | 'license', amount: number, reason: string) {
  userRow(ctx, id);
  if (!Number.isInteger(amount) || amount === 0) throw new HttpError(400, 'Amount must be a whole number other than 0.');
  const result = ctx.db.transaction(() => {
    const c = getCredits(ctx, id);
    const cur = pool === 'free' ? c.free : c.license;
    const next = Math.max(0, cur + amount);
    const applied = next - cur;
    const col = pool === 'free' ? 'credits_free' : 'credits_license';
    ctx.db.prepare(`UPDATE users SET ${col} = ?, updated_at = ? WHERE id = ?`).run(next, nowIso(), id);
    // ein Kontingent über dem Maximum hebt das Maximum mit an (Anzeige „x von y“)
    if (pool === 'license') ctx.db.prepare('UPDATE users SET credits_license_max = MAX(credits_license_max, credits_license) WHERE id = ?').run(id);
    if (applied !== 0)
      ctx.db
        .prepare('INSERT INTO credit_ledger (id, user_id, amount, pool, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(objectId(), id, applied, pool, `admin:${reason || 'adjustment'}`, admin.id, nowIso());
    audit(ctx, admin.id, 'user.credits', 'user', id, { pool, requested: amount, applied, reason });
    return getCredits(ctx, id);
  })();
  ctx.rt.toUser(id, 'onCreditsChanged', result);
  return userDetail(ctx, id);
}

export function signOutUser(ctx: Ctx, admin: UserRow, id: string) {
  userRow(ctx, id);
  signOutEverywhere(ctx, id);
  audit(ctx, admin.id, 'user.signout', 'user', id);
  return userDetail(ctx, id);
}

/* ---------------- Projekte ---------------- */

const PROJECT_COLUMNS: Record<string, string> = {
  name: 'p.name',
  city: 'p.city',
  owner: 'u.email',
  variants: '(SELECT COUNT(*) FROM evaluations e WHERE e.project_id = p.id)',
  created: 'p.created_at',
  updated: 'p.updated_at',
};

export function listProjects(ctx: Ctx, q: ListQuery) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.filters?.deleted !== 'all') where.push(q.filters?.deleted === 'only' ? 'p.deleted_at IS NOT NULL' : 'p.deleted_at IS NULL');
  if (q.q?.trim()) {
    where.push('(p.name LIKE ? OR p.city LIKE ? OR p.district LIKE ? OR u.email LIKE ? OR p.id = ?)');
    const like = `%${q.q.trim()}%`;
    args.push(like, like, like, like, q.q.trim());
  }
  if (q.filters?.owner) {
    where.push('p.creator_id = ?');
    args.push(q.filters.owner);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sort = PROJECT_COLUMNS[q.sort ?? ''] ?? PROJECT_COLUMNS.updated;
  const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(200, Math.max(1, q.limit ?? 50));
  const offset = Math.max(0, q.offset ?? 0);
  const total = n(ctx, `SELECT COUNT(*) AS n FROM projects p JOIN users u ON u.id = p.creator_id ${w}`, ...args);
  const rows = ctx.db
    .prepare(
      `SELECT p.id, p.name, p.city, p.district, p.created_at, p.updated_at, p.deleted_at, p.creator_id, u.email AS owner,
              ${PROJECT_COLUMNS.variants} AS variants,
              (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS members
       FROM projects p JOIN users u ON u.id = p.creator_id ${w} ORDER BY ${sort} ${dir} NULLS LAST, p.id LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset) as Record<string, unknown>[];
  return {
    total,
    limit,
    offset,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      place: [r.city, r.district].filter(Boolean).join(' · '),
      owner: r.owner,
      ownerId: r.creator_id,
      variants: r.variants,
      members: r.members,
      created: r.created_at,
      updated: r.updated_at,
      deleted: r.deleted_at ?? null,
    })),
  };
}

/* ---------------- Funktionsschalter ---------------- */

export function listFlags(ctx: Ctx) {
  const rows = new Map((ctx.db.prepare('SELECT key, enabled FROM feature_flags').all() as { key: string; enabled: number }[]).map((r) => [r.key, r.enabled === 1]));
  const known = FLAGS.map((f) => ({ ...f, enabled: rows.get(f.key) ?? f.default }));
  const unknown = [...rows].filter(([k]) => !FLAGS.some((f) => f.key === k)).map(([key, enabled]) => ({ key, label: key, description: '', default: false, enabled }));
  return [...known, ...unknown];
}

export function setFlag(ctx: Ctx, admin: UserRow, key: string, enabled: boolean) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)) throw new HttpError(400, 'Invalid flag key.');
  ctx.db.prepare('INSERT INTO feature_flags (key, enabled) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled').run(key, enabled ? 1 : 0);
  audit(ctx, admin.id, 'flag.set', 'flag', key, { enabled });
  return listFlags(ctx);
}

/* ---------------- Protokoll ---------------- */

export function listAudit(ctx: Ctx, limit = 100, offset = 0) {
  const rows = ctx.db
    .prepare(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, u.email AS admin,
              CASE WHEN a.target_type = 'user' THEN (SELECT email FROM users t WHERE t.id = a.target_id) END AS target_label
       FROM admin_audit a LEFT JOIN users u ON u.id = a.admin_id ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(Math.min(500, limit), offset) as { detail: string }[];
  return rows.map((r) => ({ ...r, detail: JSON.parse(r.detail || '{}') }));
}
