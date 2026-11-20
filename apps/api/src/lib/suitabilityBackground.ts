/**
 * Eignung für die Projektübersicht im Hintergrund (Dok. 61 Stufe 2).
 *
 * Die Kennwertspalten „Eignung“ (Entwicklung) sowie „ÖPNV“, „Lärm“ und der Grünanteil (Städtebau) lesen die Kurzform
 * `suitability_summary`, die bisher nur beim Öffnen des Reiters „Eignung“ entstand. Zeigt die Liste diese Spalten (Modus des
 * Betrachters Entwicklung oder Städtebau) und fehlt die Kurzform der gewählten Variante oder ist sie veraltet, reiht der Listenabruf
 * das Projekt hier ein; die Liste zeigt solange „wird berechnet“.
 *
 * Schonung der Dienste:
 * - eine Warteschlange je Server, 1 (höchstens 2) Läufe gleichzeitig, höchstens QUEUE_MAX wartende Projekte;
 * - je Projekt ein Lauf (wartend oder laufend); ein weiterer frühestens RETRY_MS nach dem letzten Versuch (auch nach Fehlern);
 * - Projekte ohne Grundstück werden übersprungen (und ebenso lange nicht erneut geprüft);
 * - der Lauf nutzt dieselben Wege wie GET /api/suitability (Standort-Plan, Umweltdaten, Markt, Standortanalyse) mit ihren
 *   Zwischenspeichern und Ständen – was schon gerechnet ist, wird nicht neu abgefragt; die Standortanalyse (rund 20 Dienste)
 *   startet nur, wenn der Betrachter Schreibrecht hat (wie im Reiter).
 * Fertig: Kurzform gespeichert, Socket-Ereignis 'projectFiguresUpdated' an den Betrachter → die Liste lädt neu.
 */
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { accessFor } from './permissions.js';
import type { ProjectFigures, SuitabilitySummary } from './projectFigures.js';
import { resolvePlot } from './site/siteMap.js';
import { SUITABILITY_REVISION } from './site/suitabilityTypes.js';

/** Abstand zwischen zwei Versuchen je Projekt (ms) */
export const RETRY_MS = 5 * 60_000;
/** so viele Projekte warten höchstens */
export const QUEUE_MAX = 50;
/** eine Kurzform mit Status 'running', die älter ist, gilt als hängen geblieben (ms) */
export const RUNNING_STALE_MS = 10 * 60_000;

export interface SuitabilityJob {
  projectId: string;
  /** Variante der Übersicht (Schlüssel der Kurzform); null = ohne Variantenbezug */
  scenarioId: string | null;
  /** Betrachter, der das Ergebnis bekommt (Socket) */
  userId: string;
  /** Standortanalyse anstoßen erlaubt (Schreibrecht) */
  canStartAnalysis: boolean;
}

export type JobRunner = (job: SuitabilityJob, alive: () => boolean) => Promise<void>;
export type EnqueueResult = 'queued' | 'pending' | 'throttled' | 'full' | 'disabled';

/**
 * Ist die Kurzform für die Übersicht neu zu rechnen? (rein)
 * fehlt · andere Rechenfassung · seit über 10 min „wird berechnet“ (Lauf abgebrochen) · Variante danach geändert (Baukörper).
 */
export function suitabilityStale(summary: SuitabilitySummary | null, scenario: { updatedAt: string } | null, now = Date.now()): boolean {
  if (!summary) return true;
  if (summary.revision !== SUITABILITY_REVISION) return true;
  const at = Date.parse(summary.computedAt);
  if (!Number.isFinite(at)) return true;
  if (summary.status === 'running' && now - at > RUNNING_STALE_MS) return true;
  if (scenario && Date.parse(scenario.updatedAt) > at) return true;
  return false;
}

/** Warteschlange mit fester Gleichzeitigkeit, ein Eintrag je Projekt, Mindestabstand je Projekt */
export class SuitabilityQueue {
  private readonly waiting: SuitabilityJob[] = [];
  private readonly running = new Set<string>();
  /** letzter Versuch je Projekt (Zeitpunkt in ms) */
  private readonly attempts = new Map<string, number>();
  private disposed = false;
  readonly concurrency: number;
  private readonly retryMs: number;
  private readonly max: number;
  private readonly now: () => number;
  private readonly onError: (job: SuitabilityJob, e: unknown) => void;

  constructor(
    private readonly run: JobRunner,
    opts: { concurrency?: number; retryMs?: number; max?: number; now?: () => number; onError?: (job: SuitabilityJob, e: unknown) => void } = {},
  ) {
    this.concurrency = Math.max(1, Math.min(2, opts.concurrency ?? 1));
    this.retryMs = opts.retryMs ?? RETRY_MS;
    this.max = opts.max ?? QUEUE_MAX;
    this.now = opts.now ?? Date.now;
    this.onError = opts.onError ?? ((job, e) => console.warn('[api] background suitability failed', job.projectId, (e as Error)?.message ?? e));
  }

  /** wartet oder läuft für das Projekt */
  pending(projectId: string): boolean {
    return this.running.has(projectId) || this.waiting.some((j) => j.projectId === projectId);
  }

  /** darf ein neuer Versuch starten? (Mindestabstand) */
  throttled(projectId: string): boolean {
    const last = this.attempts.get(projectId);
    return last !== undefined && this.now() - last < this.retryMs;
  }

  /** Versuch ohne Lauf festhalten (z. B. Projekt ohne Grundstück) – zählt für den Mindestabstand */
  markAttempt(projectId: string) {
    this.attempts.set(projectId, this.now());
  }

  enqueue(job: SuitabilityJob): EnqueueResult {
    if (this.disposed) return 'disabled';
    if (this.running.has(job.projectId)) return 'pending';
    const queued = this.waiting.find((j) => j.projectId === job.projectId);
    if (queued) {
      // gewählte Variante kann sich inzwischen geändert haben: die neueste zählt
      Object.assign(queued, job);
      return 'pending';
    }
    if (this.throttled(job.projectId)) return 'throttled';
    if (this.waiting.length >= this.max) return 'full';
    this.waiting.push({ ...job });
    this.markAttempt(job.projectId);
    this.pump();
    return 'queued';
  }

  /** Zahl wartender und laufender Projekte (Tests, Diagnose) */
  get size(): { waiting: number; running: number } {
    return { waiting: this.waiting.length, running: this.running.size };
  }

  /** wartet, bis nichts mehr läuft oder wartet (Tests) */
  async idle(): Promise<void> {
    while (this.waiting.length || this.running.size) await new Promise((r) => setTimeout(r, 5));
  }

  dispose() {
    this.disposed = true;
    this.waiting.length = 0;
  }

  private pump() {
    while (!this.disposed && this.running.size < this.concurrency && this.waiting.length) {
      const job = this.waiting.shift()!;
      this.running.add(job.projectId);
      void (async () => {
        try {
          await this.run(job, () => !this.disposed);
        } catch (e) {
          if (!this.disposed) this.onError(job, e);
        } finally {
          this.running.delete(job.projectId);
          this.attempts.set(job.projectId, this.now());
          this.pump();
        }
      })();
    }
  }
}

/** so lange wartet ein Lauf höchstens auf die Eingaben (Standort-Plan, Umweltdaten, Markt, Steigung), dann bleibt die Note vorläufig */
const JOB_MAX_MS = 4 * 60_000;
const JOB_POLL_MS = 4000;

/** echter Lauf: wie GET /api/suitability, danach bis zum Ende der Eingaben nachrechnen; Ergebnis als Kurzform + Socket-Ereignis */
export function suitabilityRunner(ctx: Ctx): JobRunner {
  return async (job, alive) => {
    // dynamisch: die Route hängt an vielen Modulen, die der Listenabruf sonst nicht braucht
    const { suitabilityFor } = await import('../routes/suitability.js');
    const { rememberSuitability } = await import('./projectFigures.js');
    const until = Date.now() + JOB_MAX_MS;
    let body = await suitabilityFor(ctx, job.projectId, job.scenarioId, true, job.canStartAnalysis);
    if (!alive()) return;
    rememberSuitability(ctx, job.projectId, job.scenarioId, body);
    while (body.status === 'running' && Date.now() < until) {
      await new Promise((r) => setTimeout(r, JOB_POLL_MS));
      if (!alive()) return;
      body = await suitabilityFor(ctx, job.projectId, job.scenarioId, false, false);
      if (!alive()) return;
      rememberSuitability(ctx, job.projectId, job.scenarioId, body);
    }
    ctx.rt.toUser(job.userId, 'projectFiguresUpdated', { projectId: job.projectId });
  };
}

/** Warteschlange des Servers (beim ersten Gebrauch angelegt; aus in Tests bzw. mit SUITABILITY_BACKGROUND=off) */
export function suitabilityQueueOf(ctx: Ctx): SuitabilityQueue | null {
  if (ctx.suitabilityQueue === undefined) {
    ctx.suitabilityQueue = ctx.cfg.suitabilityBackground ? new SuitabilityQueue(suitabilityRunner(ctx), { concurrency: ctx.cfg.suitabilityBackgroundConcurrency }) : null;
  }
  return ctx.suitabilityQueue;
}

/**
 * Listenabruf: Projekt einreihen, wenn die Kurzform der gewählten Variante fehlt oder veraltet ist. true = wird berechnet
 * (wartet oder läuft) → die Liste zeigt „wird berechnet“.
 */
export function queueOverviewSuitability(
  ctx: Ctx,
  userId: string,
  project: { id: string } & Parameters<typeof accessFor>[2],
  figures: Pick<ProjectFigures, 'scenario' | 'suitability'>,
  queue: SuitabilityQueue | null = suitabilityQueueOf(ctx),
): boolean {
  if (!queue) return false;
  if (queue.pending(project.id)) return true;
  if (!suitabilityStale(figures.suitability, figures.scenario)) return false;
  if (queue.throttled(project.id)) return false;
  const scenarioId = figures.scenario?.id ?? null;
  // ohne Grundstück keine Eignung (und keine Abfragen); ebenso lange nicht erneut prüfen
  if (!resolvePlot(ctx, project.id, scenarioId)) {
    queue.markAttempt(project.id);
    return false;
  }
  const canStartAnalysis = accessFor(ctx, userId, project).permissions.includes(PERMISSIONS.UPDATE_PROJECT);
  const r = queue.enqueue({ projectId: project.id, scenarioId, userId, canStartAnalysis });
  return r === 'queued' || r === 'pending';
}
