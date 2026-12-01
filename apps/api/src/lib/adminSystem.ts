/**
 * Verwaltung · System und Mitteilungen (Nutzer 27.11.2026).
 * - Zustand: Dienste (Engine, Grundrissgenerator, Rechen-Pools, Warteschlange, Zensus-Datenbank), Prozess, ausgerollter Stand,
 *   Datenbank- und Dateigröße, freier Speicher, Zeilen der wichtigsten Tabellen, Sicherungen.
 * - Sicherung auf Knopfdruck: dieselbe WAL-sichere Kopie wie scripts/backup.mjs (better-sqlite3 backup), behält 14 Stände.
 * - Mitteilungen: Banner für alle angemeldeten Nutzer (Tabelle notifications, GET /notification); Änderungen gehen per
 *   Echtzeit-Ereignis `onNotificationsChanged` sofort an alle offenen Sitzungen.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Ctx } from '../context.js';
import { enginePoolLoad, loadEngine } from '../engine.js';
import { loadFloorplan } from './floorplans.js';
import { replayPoolLoad } from './planReplay.js';
import { zensusDbStatus } from './site/zensusDb.js';
import { HttpError } from './errors.js';
import { nowIso, objectId } from './ids.js';
import { audit } from './admin.js';
import type { UserRow } from './auth.js';
import { mailConfigured, sendMailNow } from './mail.js';

const BACKUP_KEEP = Number(process.env.BACKUP_KEEP ?? 14);
export const backupDir = (ctx: Ctx) => process.env.BACKUP_DIR ?? path.join(path.dirname(ctx.cfg.dbPath === ':memory:' ? ctx.cfg.filesDir : ctx.cfg.dbPath), 'backups');

/** Größe eines Ordners (Bytes, Anzahl Dateien); bricht nach `max` Dateien ab (dann `partial`) */
function dirSize(dir: string, max = 50_000): { bytes: number; files: number; partial: boolean } {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          bytes += fs.statSync(p).size;
        } catch {
          /* gelöscht */
        }
        if (++files >= max) return { bytes, files, partial: true };
      }
    }
  }
  return { bytes, files, partial: false };
}

const fileSize = (p: string) => {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
};

/** ausgerollter Stand: Datei REVISION (Deploy legt sie neben den Quellen ab und bindet sie ein) oder APP_REVISION */
export function revision(): string | null {
  if (process.env.APP_REVISION) return process.env.APP_REVISION;
  for (const p of ['/app/REVISION', path.resolve('REVISION'), path.resolve('../../REVISION')]) {
    try {
      const s = fs.readFileSync(p, 'utf8').trim();
      if (s) return s;
    } catch {
      /* nächste */
    }
  }
  return null;
}

export function listBackups(ctx: Ctx) {
  const dir = backupDir(ctx);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((f) => /^data-.*\.sqlite$/.test(f));
  } catch {
    return { dir, backups: [] as { name: string; bytes: number; time: string }[] };
  }
  const backups = names
    .map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, bytes: st.size, time: st.mtime.toISOString() };
    })
    .sort((a, b) => b.time.localeCompare(a.time));
  return { dir, backups };
}

export async function systemStatus(ctx: Ctx) {
  const [engine, floorplan] = await Promise.all([loadEngine().catch(() => null), loadFloorplan().catch(() => null)]);
  const pageCount = Number(ctx.db.pragma('page_count', { simple: true }));
  const pageSize = Number(ctx.db.pragma('page_size', { simple: true }));
  const dbPath = ctx.cfg.dbPath;
  const count = (t: string, where = '') => Number((ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} ${where}`).get() as { n: number }).n);
  let disk: { total: number; free: number } | null = null;
  try {
    const s = fs.statfsSync(dbPath === ':memory:' ? ctx.cfg.filesDir : path.dirname(dbPath));
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    disk = null;
  }
  const mem = process.memoryUsage();
  const { backups } = listBackups(ctx);
  return {
    time: nowIso(),
    revision: revision(),
    services: {
      engine: !!engine,
      floorplan: !!floorplan,
      floorplanQueue: ctx.floorplans?.queueLength() ?? 0,
      enginePool: enginePoolLoad(),
      replayPool: replayPoolLoad(),
      zensusDb: zensusDbStatus(ctx),
      mail: mailConfigured(ctx),
      // unerwartete Fehler der letzten 24 Stunden (Verwaltung · Serverfehler)
      errors24: (ctx.db.prepare('SELECT COUNT(*) AS n FROM server_errors WHERE created_at >= ?').get(new Date(Date.now() - 86400_000).toISOString()) as { n: number }).n,
    },
    process: {
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      rss: mem.rss,
      heapUsed: mem.heapUsed,
      load: os.loadavg(),
      cpus: os.cpus().length,
      hostMemory: { total: os.totalmem(), free: os.freemem() },
    },
    storage: {
      db: { bytes: pageCount * pageSize, wal: dbPath === ':memory:' ? 0 : fileSize(`${dbPath}-wal`) },
      files: dirSize(ctx.cfg.filesDir),
      disk,
    },
    tables: {
      users: count('users'),
      projects: count('projects', 'WHERE deleted_at IS NULL'),
      variants: count('evaluations'),
      renders: count('renders'),
      files: count('files'),
      sessionsOpen: count('sessions', `WHERE revoked_at IS NULL AND expires_at > ${Date.now()}`),
      shareLinks: count('share_links', 'WHERE revoked_at IS NULL'),
      floorplanCache: count('floorplan_cache'),
    },
    backups: { latest: backups[0] ?? null, count: backups.length },
  };
}

/** Sicherung jetzt (WAL-sicher), ältere über BACKUP_KEEP hinaus entfernen */
export async function backupNow(ctx: Ctx, admin: UserRow) {
  if (ctx.cfg.dbPath === ':memory:') throw new HttpError(400, 'No database file to back up.');
  const dir = backupDir(ctx);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const target = path.join(dir, `data-${stamp}.sqlite`);
  await ctx.db.backup(target);
  const old = fs.readdirSync(dir).filter((f) => /^data-.*\.sqlite$/.test(f)).sort().reverse().slice(BACKUP_KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f));
  audit(ctx, admin.id, 'system.backup', 'system', null, { file: path.basename(target), bytes: fileSize(target), removed: old.length });
  return listBackups(ctx);
}

/* ---------------- Mitteilungen ---------------- */

export const LEVELS = ['INFO', 'WARNING', 'ERROR'] as const;
/** Zielgruppe einer Mitteilung nach Tarif */
export const AUDIENCES = ['all', 'free', 'trial', 'paid'] as const;
export const AUDIENCE_PLANS: Record<(typeof AUDIENCES)[number], string[] | null> = { all: null, free: ['FREE'], trial: ['TRIAL'], paid: ['PRO', 'STUDIO', 'ENTERPRISE'] };

export interface NotificationInput {
  level: (typeof LEVELS)[number];
  message: string;
  audience?: (typeof AUDIENCES)[number];
  activeFrom?: string | null;
  activeUntil?: string | null;
}
type NotificationRow = { id: string; level: string; message: string; action: string | null; active_from: string | null; active_until: string | null; created_at: string; audience: string };

export function listNotifications(ctx: Ctx) {
  const now = nowIso();
  return (ctx.db.prepare('SELECT * FROM notifications ORDER BY created_at DESC').all() as NotificationRow[]).map((n) => ({
    id: n.id,
    level: n.level,
    message: n.message,
    audience: n.audience ?? 'all',
    activeFrom: n.active_from,
    activeUntil: n.active_until,
    created: n.created_at,
    state: n.active_from && n.active_from > now ? 'scheduled' : n.active_until && n.active_until <= now ? 'ended' : 'active',
  }));
}

const iso = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Invalid date.');
  return d.toISOString();
};

function changed(ctx: Ctx) {
  ctx.rt.toAll('onNotificationsChanged', { at: nowIso() });
  return listNotifications(ctx);
}

export function createNotification(ctx: Ctx, admin: UserRow, n: NotificationInput) {
  const id = objectId();
  const from = iso(n.activeFrom);
  const until = iso(n.activeUntil);
  if (from && until && until <= from) throw new HttpError(400, 'The end must be after the start.');
  ctx.db
    .prepare('INSERT INTO notifications (id, level, message, action, active_from, active_until, created_at, audience) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)')
    .run(id, n.level, n.message.trim(), from, until, nowIso(), n.audience ?? 'all');
  audit(ctx, admin.id, 'notification.create', 'notification', id, { level: n.level, message: n.message.trim().slice(0, 200), activeFrom: from, activeUntil: until, audience: n.audience ?? 'all' });
  return changed(ctx);
}

export function updateNotification(ctx: Ctx, admin: UserRow, id: string, n: Partial<NotificationInput>) {
  const cur = ctx.db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as NotificationRow | undefined;
  if (!cur) throw new HttpError(404, 'Notification not found');
  const level = n.level ?? cur.level;
  const message = n.message !== undefined ? n.message.trim() : cur.message;
  const from = n.activeFrom !== undefined ? iso(n.activeFrom) : cur.active_from;
  const until = n.activeUntil !== undefined ? iso(n.activeUntil) : cur.active_until;
  const audience = n.audience ?? cur.audience ?? 'all';
  if (from && until && until <= from) throw new HttpError(400, 'The end must be after the start.');
  ctx.db.prepare('UPDATE notifications SET level = ?, message = ?, active_from = ?, active_until = ?, audience = ? WHERE id = ?').run(level, message, from, until, audience, id);
  audit(ctx, admin.id, 'notification.update', 'notification', id, { level, message: message.slice(0, 200), activeFrom: from, activeUntil: until, audience });
  return changed(ctx);
}

export function deleteNotification(ctx: Ctx, admin: UserRow, id: string) {
  const cur = ctx.db.prepare('SELECT message FROM notifications WHERE id = ?').get(id) as { message: string } | undefined;
  if (!cur) throw new HttpError(404, 'Notification not found');
  ctx.db.prepare('DELETE FROM notifications WHERE id = ?').run(id);
  audit(ctx, admin.id, 'notification.delete', 'notification', id, { message: cur.message.slice(0, 200) });
  return changed(ctx);
}

/** Testmail an den angemeldeten Verwalter: prüft SMTP-Zugang, Absender und Zustellung */
export async function sendTestMail(ctx: Ctx, admin: UserRow) {
  const r = await sendMailNow(ctx, {
    to: admin.email,
    subject: 'PLOTRA: Testmail aus der Verwaltung',
    paragraphs: [
      'Diese Mail kam über den eingerichteten Mailversand der App an.',
      `Absender: ${ctx.cfg.smtp.from} · Antworten an: ${ctx.cfg.smtp.replyTo} · Server: ${ctx.cfg.smtp.host ?? '–'}:${ctx.cfg.smtp.port}`,
      `Stand: ${revision() ?? '–'} · ${nowIso()}`,
    ],
    internal: true,
  });
  audit(ctx, admin.id, 'system.mail-test', 'system', null, { ok: r.ok, configured: r.configured });
  return { ...r, to: admin.email, from: ctx.cfg.smtp.from, host: ctx.cfg.smtp.host };
}
