// Projekt-Übertragung (Nutzer 02.12.2026): ein einzelnes Projekt mit seinen Varianten und Grundriss-Bearbeitungen als JSON aus
// einer PLOTRA-Instanz holen und in eine andere (z. B. die lokale Entwicklungsumgebung) einspielen – ohne die ganze Datenbank,
// also ohne Daten anderer Nutzer. Nutzer-Ids, Bilder und Dateiverweise des Servers bleiben draußen; Kontext, Standortanalyse und
// Grundrisse rechnet die Zielinstanz selbst nach.
import type { Ctx } from '../context.js';
import { ROLE_IDS } from '../db.js';
import { HttpError } from './errors.js';
import { nowIso, objectId, sha256 } from './ids.js';

export const TRANSFER_FORMAT = 'plotra-project';
export const TRANSFER_VERSION = 1;

type Row = Record<string, unknown>;
export interface ProjectBundle {
  format: typeof TRANSFER_FORMAT;
  version: number;
  exportedAt: string;
  project: Row;
  evaluations: Row[];
  floorplanEdits: Row[];
}

// Spalten, die nie mitgehen (Personenbezug, Serverdateien) bzw. beim Einspielen neu gesetzt werden
const DROP_PROJECT = ['creator_id', 'thumbnail', 'zoomed_thumbnail', 'iso_image', 'deleted_at'];
const DROP_EVALUATION = ['creator_id', 'img_url'];
const DROP_EDIT = ['updated_by'];

const omit = (r: Row, keys: string[]) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));

export function exportProject(ctx: Ctx, projectId: string): ProjectBundle {
  const project = ctx.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as Row | undefined;
  if (!project) throw new HttpError(404, 'Project not found');
  const evaluations = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at').all(projectId) as Row[];
  const floorplanEdits = ctx.db.prepare('SELECT * FROM floorplan_edits WHERE project_id = ?').all(projectId) as Row[];
  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: nowIso(),
    project: omit(project, DROP_PROJECT),
    evaluations: evaluations.map((e) => omit(e, DROP_EVALUATION)),
    floorplanEdits: floorplanEdits.map((e) => omit(e, DROP_EDIT))
  };
}

function columns(ctx: Ctx, table: string): Set<string> {
  return new Set((ctx.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
}

const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const scalar = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'number';

/** Zeile auf die Spalten der Zieltabelle beschränken (Spaltennamen nur aus der eigenen Tabelle, nie aus der Datei) */
function insertRow(ctx: Ctx, table: string, cols: Set<string>, row: Row) {
  const keys = Object.keys(row).filter((k) => cols.has(k));
  for (const k of keys) if (!scalar(row[k])) throw new HttpError(400, `Invalid value for ${table}.${k}`);
  ctx.db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k] as string | number | null));
}

export function parseBundle(raw: unknown): ProjectBundle {
  if (!isRow(raw) || raw.format !== TRANSFER_FORMAT) throw new HttpError(400, 'Not a PLOTRA project export');
  if (typeof raw.version !== 'number' || raw.version > TRANSFER_VERSION) throw new HttpError(400, 'Unsupported export version');
  if (!isRow(raw.project) || !Array.isArray(raw.evaluations) || !raw.evaluations.every(isRow)) throw new HttpError(400, 'Invalid project export');
  const edits = Array.isArray(raw.floorplanEdits) ? raw.floorplanEdits : [];
  if (!edits.every(isRow)) throw new HttpError(400, 'Invalid project export');
  return { ...(raw as unknown as ProjectBundle), floorplanEdits: edits as Row[] };
}

/** Projekt als neues Projekt des Nutzers einspielen (neue Ids); liefert die neue Projekt-Id */
export function importProject(ctx: Ctx, userId: string, raw: unknown, opts: { name?: string } = {}): { projectId: string; evaluations: number; floorplanEdits: number } {
  const b = parseBundle(raw);
  const now = nowIso();
  const projectId = objectId();
  const evalIds = new Map<string, string>();
  ctx.db.transaction(() => {
    insertRow(ctx, 'projects', columns(ctx, 'projects'), {
      ...omit(b.project, DROP_PROJECT),
      id: projectId,
      name: opts.name ?? b.project.name ?? 'Imported project',
      creator_id: userId,
      created_at: now,
      updated_at: now
    });
    ctx.db.prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)').run(projectId, userId, ROLE_IDS.OWNER, now);
    const ec = columns(ctx, 'evaluations');
    for (const e of b.evaluations) {
      const id = objectId();
      if (typeof e.id === 'string') evalIds.set(e.id, id);
      insertRow(ctx, 'evaluations', ec, { ...omit(e, DROP_EVALUATION), id, project_id: projectId, creator_id: userId });
    }
    const fc = columns(ctx, 'floorplan_edits');
    for (const f of b.floorplanEdits) {
      const scenario = typeof f.scenario_id === 'string' ? evalIds.get(f.scenario_id) : undefined;
      if (!scenario) continue;
      // Prüfsumme der Ausgangsfassung neu bilden: die Datei könnte verändert sein
      const base = typeof f.base === 'string' ? f.base : '';
      insertRow(ctx, 'floorplan_edits', fc, { ...omit(f, DROP_EDIT), project_id: projectId, scenario_id: scenario, base_hash: sha256(base), updated_by: userId });
    }
  })();
  return { projectId, evaluations: evalIds.size, floorplanEdits: b.floorplanEdits.filter((f) => typeof f.scenario_id === 'string' && evalIds.has(f.scenario_id)).length };
}

/**
 * Lesender API-Schlüssel (Einstellungen → API-Schlüssel, Bereich mcp:read): nur für den Projekt-Export. Liefert den Nutzer des
 * Schlüssels oder null; der Schlüssel selbst wird nie gespeichert oder protokolliert (nur sein SHA-256).
 */
export function userOfReadKey(ctx: Ctx, token: string | undefined): { id: string } | null {
  if (!token?.startsWith('hk_')) return null;
  const row = ctx.db
    .prepare(
      `SELECT k.id, k.user_id, k.scopes, k.expires_at FROM api_keys k JOIN users u ON u.id = k.user_id
       WHERE k.key_hash = ? AND k.revoked_at IS NULL AND u.status = 'ACTIVE'`
    )
    .get(sha256(token)) as { id: string; user_id: string; scopes: string; expires_at: string | null } | undefined;
  if (!row) return null;
  if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return null;
  let scopes: unknown = [];
  try {
    scopes = JSON.parse(row.scopes);
  } catch {
    /* ungültig → keine Rechte */
  }
  if (!Array.isArray(scopes) || !scopes.includes('mcp:read')) return null;
  ctx.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id);
  return { id: row.user_id };
}
