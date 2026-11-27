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
import { nowIso, objectId, sha256, sixDigitCode } from './ids.js';
import { mailConfigured, mails, sendMail } from './mail.js';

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

/** Suchtext als LIKE-Muster „%text%“; % _ \\ im Text gelten wörtlich (mit ESCAPE '\\') */
const likeMuster = (text: string) => `%${text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const n = (ctx: Ctx, sql: string, ...args: unknown[]) => Number((ctx.db.prepare(sql).get(...args) as { n: number | null } | undefined)?.n ?? 0);

/** Kennzahlen der Übersicht */
export function overview(ctx: Ctx) {
  const d7 = daysAgo(7);
  const d30 = daysAgo(30);
  const byPlan = Object.fromEntries((ctx.db.prepare('SELECT plan_type AS k, COUNT(*) AS n FROM users GROUP BY plan_type').all() as { k: string; n: number }[]).map((r) => [r.k, r.n]));
  const signups = ctx.db
    .prepare("SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY day ORDER BY day")
    .all(daysAgo(90)) as { day: string; n: number }[];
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
      active7: n(ctx, 'SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND updated_at >= ?', d7),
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
    paid: {
      total: n(ctx, "SELECT COUNT(*) AS n FROM users WHERE plan_type IN ('PRO','STUDIO','ENTERPRISE')"),
      trial: n(ctx, "SELECT COUNT(*) AS n FROM users WHERE plan_type = 'TRIAL'"),
      churned: n(ctx, "SELECT COUNT(*) AS n FROM users WHERE license_status = 'CHURNED'"),
    },
    floorPlans30: n(ctx, "SELECT COUNT(*) AS n FROM credit_ledger WHERE reason = 'floor-plans' AND amount < 0 AND created_at >= ?", d30),
    topUsers30: ctx.db
      .prepare(
        `SELECT u.id, u.email, -SUM(l.amount) AS used FROM credit_ledger l JOIN users u ON u.id = l.user_id
         WHERE l.amount < 0 AND l.created_at >= ? GROUP BY u.id ORDER BY used DESC LIMIT 5`,
      )
      .all(d30) as { id: string; email: string; used: number }[],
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
    where.push("(u.email LIKE ? ESCAPE '\\' OR (u.first_name || ' ' || u.last_name) LIKE ? ESCAPE '\\' OR u.company LIKE ? ESCAPE '\\' OR u.id = ?)");
    const like = likeMuster(q.q);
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
    .prepare('SELECT id, created_at, last_used_at, revoked_at, expires_at, user_agent, ip FROM sessions WHERE user_id = ? ORDER BY revoked_at IS NOT NULL, last_used_at DESC LIMIT 15')
    .all(id);
  const renders = n(ctx, 'SELECT COUNT(*) AS n FROM renders WHERE user_id = ?', id);
  const auditRows = ctx.db.prepare("SELECT action, detail, created_at FROM admin_audit WHERE target_type = 'user' AND target_id = ? ORDER BY created_at DESC LIMIT 30").all(id) as {
    action: string;
    detail: string;
    created_at: string;
  }[];
  const note = ctx.db.prepare('SELECT note, updated_at, (SELECT email FROM users a WHERE a.id = n.updated_by) AS updated_by FROM admin_notes n WHERE user_id = ?').get(id) as
    | { note: string; updated_at: string; updated_by: string | null }
    | undefined;
  const recentRenders = ctx.db
    .prepare('SELECT id, project_id, output_size, cost_usd, free, created_at FROM renders WHERE user_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(id);
  const renderCost = Math.round(n(ctx, 'SELECT SUM(cost_usd) AS n FROM renders WHERE user_id = ?', id) * 100) / 100;
  return {
    ...base,
    credits,
    projects,
    ledger,
    sessions,
    renders,
    renderCost,
    recentRenders,
    note: note ?? null,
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
  // offene Sitzungen des Nutzers übernehmen den Tarif sofort (Freischaltungen wie Grundrisse ohne Neuladen)
  if (patch.plan && patch.plan !== before.plan_type) ctx.rt.toUser(id, 'onUserPlanTypeChanged', { planType: patch.plan });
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

/** eine Sitzung (ein Gerät) beenden; ihr Zugriffs-Token gilt danach nicht mehr (requireAuth prüft die Sitzung) */
export function revokeSession(ctx: Ctx, admin: UserRow, id: string, sessionId: string) {
  userRow(ctx, id);
  const r = ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL').run(nowIso(), sessionId, id);
  if (!r.changes) throw new HttpError(404, 'Session not found or already ended');
  audit(ctx, admin.id, 'user.session-revoke', 'user', id, { session: sessionId });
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
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.city LIKE ? ESCAPE '\\' OR p.district LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR p.id = ?)");
    const like = likeMuster(q.q);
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

export function listAudit(ctx: Ctx, limit = 100, offset = 0, filter: { action?: string; target?: string } = {}) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.action) {
    where.push("a.action LIKE ? ESCAPE '\\'");
    args.push(`${filter.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  if (filter.target) {
    where.push('a.target_id = ?');
    args.push(filter.target);
  }
  const rows = ctx.db
    .prepare(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, u.email AS admin,
              CASE WHEN a.target_type = 'user' THEN (SELECT email FROM users t WHERE t.id = a.target_id)
                   WHEN a.target_type = 'project' THEN (SELECT name FROM projects t WHERE t.id = a.target_id) END AS target_label
       FROM admin_audit a LEFT JOIN users u ON u.id = a.admin_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, Math.min(500, Math.max(1, Math.floor(limit) || 100)), Math.max(0, Math.floor(offset) || 0)) as { detail: string }[];
  return rows.map((r) => ({ ...r, detail: JSON.parse(r.detail || '{}') }));
}

/* ---------------- Notiz, Mail, Export ---------------- */

export function setNote(ctx: Ctx, admin: UserRow, id: string, note: string) {
  userRow(ctx, id);
  const t = note.trim();
  if (t) ctx.db.prepare('INSERT INTO admin_notes (user_id, note, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at').run(id, t, admin.id, nowIso());
  else ctx.db.prepare('DELETE FROM admin_notes WHERE user_id = ?').run(id);
  audit(ctx, admin.id, 'user.note', 'user', id, { length: t.length });
  return userDetail(ctx, id);
}

/** CSV (Semikolon, UTF-8 mit BOM für Excel) mit denselben Filtern wie die Liste, höchstens 10 000 Zeilen */
/**
 * Eine Zelle für CSV mit Semikolon (Excel, deutsch). Texte, die mit = + - @ oder Tab beginnen, bekommen ein ' davor, damit
 * Tabellenprogramme sie nicht als Formel ausführen (Nutzer können Name und Firma frei wählen).
 */
export function csvCell(v: unknown): string {
  let t = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function auditCsv(ctx: Ctx, filter: { action?: string; target?: string } = {}): string {
  const rows: ReturnType<typeof listAudit> = [];
  for (let offset = 0; offset < 20_000; offset += 500) {
    const page = listAudit(ctx, 500, offset, filter);
    rows.push(...page);
    if (page.length < 500) break;
  }
  const head = ['Zeit', 'Verwalter', 'Aktion', 'Ziel', 'Ziel-ID', 'Details'];
  const lines = rows.map((r) => {
    const x = r as unknown as { created_at: string; admin: string | null; action: string; target_label: string | null; target_id: string | null; detail: unknown };
    return [x.created_at, x.admin, x.action, x.target_label, x.target_id, JSON.stringify(x.detail)].map(csvCell).join(';');
  });
  return '\uFEFF' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}

export function usersCsv(ctx: Ctx, q: ListQuery): string {
  const rows: ReturnType<typeof listUsers>['rows'] = [];
  for (let offset = 0; offset < 10_000; offset += 200) {
    const page = listUsers(ctx, { ...q, limit: 200, offset });
    rows.push(...page.rows);
    if (page.rows.length < 200) break;
  }
  const cell = csvCell;
  const head = ['E-Mail', 'Name', 'Firma', 'Tarif', 'Lizenz', 'Status', 'E-Mail bestätigt', 'Credits Gratis', 'Credits Lizenz', 'Projekte', 'Anmeldungen', 'Zuletzt aktiv', 'Angemeldet seit', 'ID'];
  const lines = rows.map((r) =>
    [r.email, r.name, r.company, r.plan, r.licenseStatus, r.status, r.emailConfirmed ? 'ja' : 'nein', r.credits.free, r.credits.license, r.projects, r.logins, r.lastSeen ?? '', r.created, r.id].map(cell).join(';'),
  );
  return '\uFEFF' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}

/* ---------------- Projekt im Detail ---------------- */

export function projectDetail(ctx: Ctx, id: string) {
  const p = ctx.db
    .prepare('SELECT p.id, p.name, p.city, p.district, p.created_at, p.updated_at, p.deleted_at, p.creator_id, p.context_status, p.mode, u.email AS owner FROM projects p JOIN users u ON u.id = p.creator_id WHERE p.id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!p) throw new HttpError(404, 'Project not found');
  const variants = ctx.db.prepare('SELECT id, name, updated_at, created_at FROM evaluations WHERE project_id = ? ORDER BY updated_at DESC').all(id);
  const members = ctx.db
    .prepare('SELECT u.id, u.email, m.joined_at, r.name AS role FROM project_members m JOIN users u ON u.id = m.user_id LEFT JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? ORDER BY m.joined_at')
    .all(id);
  const shares = ctx.db
    .prepare('SELECT s.id, s.created_at, s.expires_at, s.revoked_at, s.evaluation_id, u.email AS created_by FROM share_links s LEFT JOIN users u ON u.id = s.created_by WHERE s.project_id = ? ORDER BY s.created_at DESC')
    .all(id);
  const files = ctx.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM files WHERE project_id = ?').get(id) as { n: number; bytes: number };
  const renders = ctx.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS cost FROM renders WHERE project_id = ?').get(id) as { n: number; cost: number };
  return {
    id: p.id,
    name: p.name,
    place: [p.city, p.district].filter(Boolean).join(' · '),
    owner: p.owner,
    ownerId: p.creator_id,
    mode: p.mode ?? null,
    contextStatus: p.context_status,
    created: p.created_at,
    updated: p.updated_at,
    deleted: p.deleted_at ?? null,
    variants,
    members,
    shares,
    files,
    renders: { n: renders.n, cost: Math.round(renders.cost * 100) / 100 },
  };
}

/** Freigabelink beenden (z. B. versehentlich öffentlich geteilt) */
/** gelöschtes Projekt wiederherstellen (Löschen setzt nur deleted_at); beim Löschen beendete Freigabelinks bleiben beendet */
export function restoreProject(ctx: Ctx, admin: UserRow, projectId: string) {
  const r = ctx.db.prepare('UPDATE projects SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').run(projectId);
  if (!r.changes) throw new HttpError(404, 'Project not found or not deleted');
  audit(ctx, admin.id, 'project.restore', 'project', projectId);
  ctx.rt.toProject(projectId, 'projectUpdated', { projectId, deleted: false });
  return projectDetail(ctx, projectId);
}

export function revokeShare(ctx: Ctx, admin: UserRow, projectId: string, shareId: string) {
  const r = ctx.db.prepare('UPDATE share_links SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL').run(nowIso(), shareId, projectId);
  if (!r.changes) throw new HttpError(404, 'Share link not found or already revoked');
  audit(ctx, admin.id, 'share.revoke', 'project', projectId, { shareId });
  return projectDetail(ctx, projectId);
}

/** Code zum Zurücksetzen des Passworts schicken – derselbe Ablauf wie „Passwort vergessen“ (30 Minuten gültig) */
export function sendResetMail(ctx: Ctx, admin: UserRow, id: string) {
  const u = userRow(ctx, id);
  if (!mailConfigured(ctx)) throw new HttpError(503, 'Mail is not configured on this server.');
  const code = sixDigitCode();
  ctx.db.prepare('UPDATE users SET reset_code = ?, reset_code_expires_at = ?, code_attempts = 0 WHERE id = ?').run(sha256(code), Date.now() + 30 * 60_000, u.id);
  sendMail(ctx, mails.resetPassword(u.email, code));
  audit(ctx, admin.id, 'user.reset-mail', 'user', id);
  return userDetail(ctx, id);
}

/* ---------------- Schnellsuche ---------------- */

/**
 * Schnellsuche der Verwaltung: Nutzer (E-Mail, Name, ID) und Projekte (Name, Ort, ID), je höchstens 8.
 * Genaue ID-Treffer zuerst; Text ab 2 Zeichen, LIKE mit Escape.
 */
export function adminSearch(ctx: Ctx, raw: string) {
  const q = raw.trim().slice(0, 120);
  if (q.length < 2) return { users: [], projects: [] };
  const like = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const users = ctx.db
    .prepare(
      `SELECT id, email, TRIM(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) AS name, plan_type AS plan, status
       FROM users
       WHERE id = @q OR LOWER(email) LIKE @like ESCAPE '\\' OR LOWER(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) LIKE @like ESCAPE '\\'
       ORDER BY id = @q DESC, email LIMIT 8`,
    )
    .all({ q, like }) as { id: string; email: string; name: string; plan: string; status: string }[];
  const projects = ctx.db
    .prepare(
      `SELECT p.id, p.name, p.city, p.deleted_at AS deleted, u.email AS owner
       FROM projects p LEFT JOIN users u ON u.id = p.creator_id
       WHERE p.id = @q OR LOWER(p.name) LIKE @like ESCAPE '\\' OR LOWER(COALESCE(p.city, '')) LIKE @like ESCAPE '\\'
       ORDER BY p.id = @q DESC, p.deleted_at IS NOT NULL, p.updated_at DESC LIMIT 8`,
    )
    .all({ q, like }) as { id: string; name: string; city: string | null; deleted: string | null; owner: string | null }[];
  return { users, projects };
}
