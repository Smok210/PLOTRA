/**
 * Grundriss-Dienst: nimmt Grundriss-Aufträge je Gebäude an, rechnet sie nacheinander im Rechen-Pool von
 * `@plotra/floorplan` (worker_threads), meldet den Fortschritt per socket.io und speichert Ergebnisse im Cache.
 *
 * - Ein Auftrag = ein Gebäude, ein Block nach dem anderen (der Pool verteilt innerhalb eines Blocks auf alle Kerne).
 * - Cache: Schlüssel = sha256(Generatorstand + Blockeingabe); Inhalt = DTO in Plan-Metern, beim Ausliefern in die
 *   Lage des Blocks verschoben. Gleiche Blöcke an anderer Stelle treffen also denselben Eintrag.
 *   Abgebrochene Läufe (Sicherheitsbremse) werden nicht gespeichert.
 * - Aufträge liegen im Speicher (1 h nach Abschluss gelöscht); Ergebnisse überdauern über den Cache.
 */
import crypto from 'node:crypto';
import type { Ctx } from '../context.js';
import { nowIso } from './ids.js';

/* ---------------- Schnittstelle zu @plotra/floorplan (dynamisch geladen, wie die Engine) ---------------- */

type Pt = { x: number; y: number };
export interface FloorplanBlockGeometry { centerline: Pt[]; width: number; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; [k: string]: unknown }
export interface FloorplanVariantDTO { key: string; aborted: boolean; [k: string]: unknown }
export interface FloorplanDTO { schema: string; buildingId: string; blockIndex: number; variants: FloorplanVariantDTO[]; notice_de: string | null; attribution: string | null }
interface GenResultLike { variants: unknown[]; stats: { safetyBrakeHit?: boolean } }
interface HandleLike { result: Promise<GenResultLike>; onProgress(cb: (p: { phase: string; jobsDone: number; jobsTotal: number }) => void): () => void; cancel(): void }
interface GeneratorLike { generate(input: unknown): HandleLike; dispose(): void }

export interface FloorplanModule {
  blocksOfBuilding(b: unknown): FloorplanBlockGeometry[];
  blockToGenInput(block: FloorplanBlockGeometry, project: unknown): { ok: true; input: unknown; frame: unknown } | { ok: false; reason_de: string };
  createServerGenerator(o?: { workers?: number }): GeneratorLike;
  resultToDTO(r: GenResultLike, frame: unknown, ctx: { buildingId: string; blockIndex: number; attribution: string | null; maxVariants?: number }): FloorplanDTO;
  placeDTO<T>(dto: T, frame: unknown): T;
  attributionText(): string | null;
  generatorVersion(): string;
  IDENTITY_FRAME: unknown;
}

let override: FloorplanModule | null | undefined;
let cached: FloorplanModule | null = null;
let lastError: string | null = null;

/** Test-Hook: Ersatzmodul einsetzen (`null` = nicht verfügbar, `undefined` = echtes Paket). */
export function setFloorplanOverride(m: FloorplanModule | null | undefined) {
  override = m;
}

export async function loadFloorplan(): Promise<FloorplanModule | null> {
  if (override !== undefined) return override;
  if (cached) return cached;
  try {
    const spec = '@plotra/floorplan';
    cached = (await import(spec)) as FloorplanModule;
    lastError = null;
    return cached;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    return null;
  }
}
export const floorplanLoadError = () => lastError;

/* ---------------- Aufträge ---------------- */

export type BlockStatus = 'pending' | 'running' | 'done' | 'cached' | 'unsupported' | 'failed' | 'cancelled';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface BlockJob {
  blockIndex: number;
  status: BlockStatus;
  reason?: string;
  plan?: FloorplanDTO;
  input?: unknown;
  frame?: unknown;
  key?: string;
}

export interface FloorplanJob {
  id: string;
  userId: string;
  projectId: string;
  buildingId: string;
  status: JobStatus;
  createdAt: string;
  finishedAt?: string;
  blocks: BlockJob[];
  /** Credits, die bei Erfolg gebucht werden (0 = alles aus dem Cache) */
  cost: number;
  charged: boolean;
  error?: string;
  progress: { blockIndex: number; jobsDone: number; jobsTotal: number } | null;
}

export interface JobRequest {
  userId: string;
  projectId: string;
  building: Record<string, unknown> & { id?: string };
  blockIndex?: number;
  project: { state: 'SN' | 'BY'; mix?: Record<string, number>; effort?: 'fast' | 'normal' };
}

export interface FloorplanServiceDeps {
  /** bucht Credits nach erfolgreichem Lauf (wirft bei Mangel) */
  charge(userId: string, amount: number, ref: string): void;
}

const KEEP_FINISHED_MS = 60 * 60 * 1000;
const PROGRESS_MIN_MS = 500;

export class FloorplanService {
  private jobs = new Map<string, FloorplanJob>();
  private queue: FloorplanJob[] = [];
  private running: { job: FloorplanJob; handle: HandleLike | null } | null = null;
  private gen: GeneratorLike | null = null;
  private mod: FloorplanModule | null = null;

  constructor(private ctx: Ctx, private deps: FloorplanServiceDeps) {}

  get(id: string): FloorplanJob | undefined {
    return this.jobs.get(id);
  }

  openJobsOf(userId: string): number {
    return [...this.jobs.values()].filter((j) => j.userId === userId && (j.status === 'queued' || j.status === 'running')).length;
  }

  queueLength(): number {
    return this.queue.length + (this.running ? 1 : 0);
  }

  /** Legt einen Auftrag an. Blöcke aus dem Cache sind sofort fertig; die übrigen gehen in die Warteschlange. */
  async create(req: JobRequest): Promise<FloorplanJob> {
    const mod = await loadFloorplan();
    if (!mod) throw new Error(`@plotra/floorplan nicht verfügbar${lastError ? `: ${lastError}` : ''}`);
    this.mod = mod;
    const buildingId = String(req.building.id ?? '');
    const geoms = mod.blocksOfBuilding(req.building);
    const picked = req.blockIndex === undefined ? geoms.map((g, i) => [i, g] as const) : geoms[req.blockIndex] ? [[req.blockIndex, geoms[req.blockIndex]!] as const] : [];
    const blocks: BlockJob[] = picked.map(([blockIndex, g]) => {
      const a = mod.blockToGenInput(g, { state: req.project.state, mix: req.project.mix, effort: req.project.effort ?? 'normal', nVariants: 10, safetyMs: this.ctx.cfg.floorplanSafetyMs });
      if (!a.ok) return { blockIndex, status: 'unsupported', reason: a.reason_de };
      const key = crypto.createHash('sha256').update(mod.generatorVersion()).update(JSON.stringify(a.input)).digest('hex');
      const hit = this.cacheGet(key);
      if (hit) return { blockIndex, status: 'cached', plan: this.place(mod, hit, a.frame, buildingId, blockIndex), key };
      return { blockIndex, status: 'pending', input: a.input, frame: a.frame, key };
    });
    const pending = blocks.filter((b) => b.status === 'pending').length;
    const job: FloorplanJob = {
      id: crypto.randomBytes(12).toString('hex'),
      userId: req.userId,
      projectId: req.projectId,
      buildingId,
      status: pending ? 'queued' : 'done',
      createdAt: nowIso(),
      blocks,
      cost: pending ? this.ctx.cfg.floorplanCost : 0,
      charged: false,
      progress: null,
      ...(pending ? {} : { finishedAt: nowIso() }),
    };
    this.jobs.set(job.id, job);
    if (pending) {
      this.queue.push(job);
      this.pump();
    } else this.emit(job, 'floorPlanReady');
    this.gc();
    return job;
  }

  cancel(id: string): FloorplanJob | undefined {
    const job = this.jobs.get(id);
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return job;
    this.queue = this.queue.filter((j) => j !== job);
    if (this.running?.job === job) this.running.handle?.cancel();
    for (const b of job.blocks) if (b.status === 'pending' || b.status === 'running') b.status = 'cancelled';
    job.status = 'cancelled';
    job.finishedAt = nowIso();
    this.emit(job, 'floorPlanReady');
    return job;
  }

  dispose() {
    for (const j of this.queue) this.cancel(j.id);
    this.running?.handle?.cancel();
    this.gen?.dispose();
    this.gen = null;
  }

  /** öffentliche Sicht eines Auftrags (ohne Eingaben, Rahmen und Cache-Schlüssel) */
  view(job: FloorplanJob) {
    return {
      id: job.id,
      status: job.status,
      buildingId: job.buildingId,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt ?? null,
      cost: job.cost,
      progress: job.progress,
      position: job.status === 'queued' ? this.queue.indexOf(job) + 1 : 0,
      error: job.error ?? null,
      blocks: job.blocks.map((b) => ({ blockIndex: b.blockIndex, status: b.status, reason: b.reason ?? null, plan: b.plan ?? null })),
    };
  }

  /* ---------------- intern ---------------- */

  private place(mod: FloorplanModule, dtoPlan: FloorplanDTO, frame: unknown, buildingId: string, blockIndex: number): FloorplanDTO {
    // Quellenhinweis immer aktuell beim Ausliefern (nicht aus dem Cache)
    return { ...mod.placeDTO(dtoPlan, frame), buildingId, blockIndex, attribution: mod.attributionText() };
  }

  private generator(mod: FloorplanModule): GeneratorLike {
    const w = this.ctx.cfg.floorplanWorkers;
    this.gen ??= mod.createServerGenerator(w > 0 ? { workers: w } : {});
    return this.gen;
  }

  private pump() {
    if (this.running) return;
    const job = this.queue.shift();
    if (!job) return;
    this.running = { job, handle: null };
    job.status = 'running';
    void this.runJob(job).finally(() => {
      this.running = null;
      this.pump();
    });
  }

  private async runJob(job: FloorplanJob) {
    const mod = this.mod ?? (await loadFloorplan());
    if (!mod) {
      job.status = 'failed';
      job.error = 'Grundrissgenerator nicht verfügbar';
      job.finishedAt = nowIso();
      this.emit(job, 'floorPlanReady');
      return;
    }
    const attribution = mod.attributionText();
    let computed = 0;
    for (const b of job.blocks) {
      if (b.status !== 'pending') continue;
      if ((job.status as JobStatus) === 'cancelled') break;
      // gleicher Block weiter vorn im selben Auftrag (oder parallel gerechnet) → aus dem Cache
      const hit = b.key ? this.cacheGet(b.key) : null;
      if (hit) {
        b.plan = this.place(mod, hit, b.frame, job.buildingId, b.blockIndex);
        b.status = 'cached';
        delete b.input;
        continue;
      }
      b.status = 'running';
      try {
        const h = this.generator(mod).generate(b.input);
        if (this.running) this.running.handle = h;
        let last = 0;
        const off = h.onProgress((p) => {
          job.progress = { blockIndex: b.blockIndex, jobsDone: p.jobsDone, jobsTotal: p.jobsTotal };
          const now = Date.now();
          if (now - last >= PROGRESS_MIN_MS) {
            last = now;
            this.emit(job, 'floorPlanProgress');
          }
        });
        const r = await h.result;
        off();
        const plan = mod.resultToDTO(r, mod.IDENTITY_FRAME, { buildingId: '', blockIndex: b.blockIndex, attribution, maxVariants: 5 });
        if (!r.stats.safetyBrakeHit && plan.variants.length) this.cachePut(b.key!, plan);
        b.plan = this.place(mod, plan, b.frame, job.buildingId, b.blockIndex);
        b.status = 'done';
        computed++;
      } catch (err) {
        if ((job.status as JobStatus) === 'cancelled') {
          b.status = 'cancelled';
          break;
        }
        b.status = 'failed';
        b.reason = err instanceof Error ? err.message : String(err);
        console.warn('[api] floorplan block failed', job.id, b.blockIndex, b.reason);
      }
      delete b.input;
    }
    if ((job.status as JobStatus) === 'cancelled') return;
    const anyOk = job.blocks.some((b) => b.status === 'done' || b.status === 'cached');
    if (computed > 0 && job.cost > 0) {
      try {
        this.deps.charge(job.userId, job.cost, job.id);
        job.charged = true;
      } catch (err) {
        console.warn('[api] floorplan charge failed', job.id, err instanceof Error ? err.message : err);
      }
    }
    job.status = anyOk ? 'done' : 'failed';
    if (!anyOk) job.error = job.blocks.map((b) => b.reason).filter(Boolean).join(' · ') || 'Kein Grundriss gefunden';
    job.finishedAt = nowIso();
    job.progress = null;
    this.emit(job, 'floorPlanReady');
  }

  private emit(job: FloorplanJob, event: 'floorPlanProgress' | 'floorPlanReady') {
    this.ctx.rt.toUser(job.userId, event, { jobId: job.id, status: job.status, progress: job.progress, buildingId: job.buildingId });
  }

  private cacheGet(key: string): FloorplanDTO | null {
    const row = this.ctx.db.prepare('SELECT dto FROM floorplan_cache WHERE key = ?').get(key) as { dto: string } | undefined;
    if (!row) return null;
    this.ctx.db.prepare('UPDATE floorplan_cache SET hits = hits + 1, last_used_at = ? WHERE key = ?').run(nowIso(), key);
    return JSON.parse(row.dto) as FloorplanDTO;
  }

  private cachePut(key: string, dto: FloorplanDTO) {
    const now = nowIso();
    this.ctx.db
      .prepare('INSERT INTO floorplan_cache (key, dto, created_at, last_used_at, hits) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET dto = excluded.dto, last_used_at = excluded.last_used_at')
      .run(key, JSON.stringify(dto), now, now);
  }

  private gc() {
    const cutoff = Date.now() - KEEP_FINISHED_MS;
    for (const [id, j] of this.jobs) if (j.finishedAt && Date.parse(j.finishedAt) < cutoff) this.jobs.delete(id);
  }
}
