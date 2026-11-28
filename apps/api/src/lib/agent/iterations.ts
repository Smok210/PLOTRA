/**
 * Iterationen der Chat-gesteuerten Generierung (Dok. 88): jede vom Agenten gespeicherte Änderung wird mit dem Stand
 * davor und danach, den Kennzahlen und einer Grundriss-Skizze abgelegt. Der Chat zeigt sie als Karte; „Wiederherstellen“
 * setzt das Szenario auf einen dieser Stände zurück. Je Variante bleiben die letzten 40.
 */
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import type { UserRow } from '../auth.js';
import type { EvaluationRow } from '../domain.js';
import { nowIso, uuid } from '../ids.js';
import { figuresOf, planOf, type Figures, type PlanShape } from './script/run.js';
import { objectsOf, saveObjects, type ToolCtx } from './tools.js';

type Obj = Record<string, any>;

export interface IterationPart {
  type: 'iteration';
  id: string;
  iterationId: string;
  evaluationId: string;
  evaluationName: string;
  /** laufende Nummer je Variante (1, 2, …) */
  index: number;
  tool: string;
  title: string;
  before: Figures;
  after: Figures;
  setbackViolations: number | null;
  plan: PlanShape;
  createdAt: string;
}

const KEEP = 40;

export async function recordIteration(a: {
  ctx: Ctx;
  tctx: ToolCtx;
  user: UserRow;
  projectId: string;
  messageId: string | null;
  tool: string;
  title: string;
  before: EvaluationRow;
  after: EvaluationRow;
  output: unknown;
}): Promise<IterationPart> {
  const beforeObjects = objectsOf(a.before);
  const afterObjects = objectsOf(a.after);
  const before = figuresOf(beforeObjects, fromJson<Obj[]>(a.before.statistics, []));
  const after = figuresOf(afterObjects, fromJson<Obj[]>(a.after.statistics, []));
  const plan = await planOf(beforeObjects, afterObjects, { ...a.tctx, evaluationId: a.after.id, draft: undefined });
  const out = (a.output ?? {}) as Obj;
  const setbackViolations: number | null =
    typeof out?.report?.setbacks?.violations === 'number' ? out.report.setbacks.violations : typeof out?.setbacks?.violations === 'number' ? out.setbacks.violations : null;
  const id = uuid();
  const createdAt = nowIso();
  const figures = { before, after, setbackViolations };
  a.ctx.db
    .prepare(
      'INSERT INTO agent_iterations (id, project_id, evaluation_id, user_id, message_id, tool, title, before_objects, after_objects, figures, plan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, a.projectId, a.after.id, a.user.id, a.messageId, a.tool, a.title.slice(0, 200), a.before.plotra_objects, a.after.plotra_objects, toJson(figures), toJson(plan), createdAt);
  const n = (a.ctx.db.prepare('SELECT COUNT(*) AS n FROM agent_iterations WHERE project_id = ? AND evaluation_id = ?').get(a.projectId, a.after.id) as { n: number }).n;
  if (n > KEEP)
    a.ctx.db
      .prepare('DELETE FROM agent_iterations WHERE id IN (SELECT id FROM agent_iterations WHERE project_id = ? AND evaluation_id = ? ORDER BY created_at LIMIT ?)')
      .run(a.projectId, a.after.id, n - KEEP);
  return { type: 'iteration', id: `it:${id}`, iterationId: id, evaluationId: a.after.id, evaluationName: a.after.name, index: n, tool: a.tool, title: a.title, before, after, setbackViolations, plan, createdAt };
}

export interface IterationRow {
  id: string;
  project_id: string;
  evaluation_id: string;
  title: string;
  tool: string;
  figures: string;
  plan: string;
  before_objects: string;
  after_objects: string;
  created_at: string;
}

/** Verlauf eines Projekts (ohne die Objektstände), neueste zuletzt */
export function listIterations(ctx: Ctx, projectId: string): { id: string; evaluationId: string; title: string; tool: string; figures: unknown; plan: unknown; createdAt: string }[] {
  const rows = ctx.db
    .prepare('SELECT id, evaluation_id, title, tool, figures, plan, created_at FROM agent_iterations WHERE project_id = ? ORDER BY created_at, rowid')
    .all(projectId) as IterationRow[];
  return rows.map((r) => ({ id: r.id, evaluationId: r.evaluation_id, title: r.title, tool: r.tool, figures: fromJson(r.figures, null), plan: fromJson(r.plan, null), createdAt: r.created_at }));
}

/** Szenario auf den Stand vor oder nach einer Iteration setzen (speichert wie der Agent, mit Kennzahlen) */
export async function restoreIteration(t: ToolCtx, iterationId: string, which: 'before' | 'after'): Promise<{ evaluationId: string }> {
  const row = t.ctx.db.prepare('SELECT * FROM agent_iterations WHERE id = ? AND project_id = ?').get(iterationId, t.access.project.id) as IterationRow | undefined;
  if (!row) throw new Error('not-found');
  const ev = t.ctx.db.prepare('SELECT * FROM evaluations WHERE id = ? AND project_id = ?').get(row.evaluation_id, t.access.project.id) as EvaluationRow | undefined;
  if (!ev) throw new Error('scenario-gone');
  const objects = fromJson<unknown[]>(which === 'before' ? row.before_objects : row.after_objects, []);
  await saveObjects({ ...t, evaluationId: ev.id, draft: undefined }, ev, objects);
  t.ctx.db.prepare('UPDATE agent_iterations SET restored = ?, restored_at = ?, restore_reported = 0 WHERE id = ?').run(which, nowIso(), row.id);
  return { evaluationId: ev.id };
}

/**
 * Wiederherstellungen, die das Modell noch nicht kennt (seit seiner letzten Antwort), als Kontextzeilen – und als gemeldet
 * markieren. Ohne diese Zeile sähe das Modell nur eine neue Szenario-Version und hielte seine letzte Änderung für gültig.
 */
export function takeRestoreNotes(ctx: Ctx, projectId: string): string[] {
  const rows = ctx.db
    .prepare(
      `SELECT i.id, i.title, i.restored, i.evaluation_id, e.name AS ev_name,
              (SELECT COUNT(*) FROM agent_iterations j WHERE j.project_id = i.project_id AND j.evaluation_id = i.evaluation_id AND (j.created_at < i.created_at OR (j.created_at = i.created_at AND j.rowid <= i.rowid))) AS idx
         FROM agent_iterations i LEFT JOIN evaluations e ON e.id = i.evaluation_id
        WHERE i.project_id = ? AND i.restore_reported = 0 ORDER BY i.restored_at`,
    )
    .all(projectId) as { id: string; title: string; restored: string; evaluation_id: string; ev_name: string | null; idx: number }[];
  if (!rows.length) return [];
  ctx.db.prepare('UPDATE agent_iterations SET restore_reported = 1 WHERE project_id = ? AND restore_reported = 0').run(projectId);
  return rows.map(
    (r) =>
      `Restored by the user since your last reply: scenario "${r.ev_name ?? r.evaluation_id}" (id ${r.evaluation_id}) was set back to the state ${r.restored === 'before' ? 'BEFORE' : 'AFTER'} iteration ${r.idx} "${r.title}"${r.restored === 'before' ? ' – that change is undone' : ''}. Build on the restored state; read the scenario again before changing it.`,
  );
}
