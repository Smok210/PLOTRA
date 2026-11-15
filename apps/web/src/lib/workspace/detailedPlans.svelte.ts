// Detaillierte Grundrisse je Gebäude (Pro): Auftrag an den Server, Fortschritt per Socket, Variantenwahl je Block.
// Der Generator läuft ausschließlich auf dem Server; hier liegen nur Ergebnisse (FpPlan) und die Auswahl.
import { floorPlanApi } from '../api/endpoints';
import { ApiError } from '../api/http';
import { on } from '../socket';
import { notify, openUpgrade, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BuildingObject } from '../types';
import type { FpJob, FpPlan, FpVariant } from './floorPlanDto';

export type LegalState = 'SN' | 'BY';

interface Entry {
  job: FpJob | null;
  /** Signatur der Blockgeometrie, für die das Ergebnis gilt (Änderung am Baukörper → veraltet) */
  signature: string;
  /** gewählte Variante je Block (Index in plan.variants) */
  choice: Record<number, number>;
  error: string | null;
}

/** Geometrie, die das Ergebnis bestimmt: Mittellinien, Tiefe, Geschosse, Drehung, Wohnungsmix */
export function buildingSignature(b: BuildingObject): string {
  const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
  const fp = b.footprint as { width?: number; widths?: number[] };
  return JSON.stringify({
    w: fp.width ?? null,
    // Tiefe je Schenkel: eine geänderte Seitentiefe macht die Grundrisse veraltet, auch wenn die Mittellinien gleich bleiben
    ws: fp.widths ?? null,
    r: b.transformation.rotation,
    b: blocks.map((bl) => [bl.centerline.map((p) => [Math.round(p.x * 100), Math.round(p.y * 100)]), bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight, bl.widths ?? null]),
    m: b.targets?.targetUnitDistribution?.targetDistribution ?? null
  });
}

class DetailedPlans {
  entries = $state<Record<string, Entry>>({});
  legalState = $state<LegalState>(storage.get<LegalState>('fpLegalState', 'SN'));
  private wired = false;

  setLegalState(s: LegalState) {
    this.legalState = s;
    storage.set('fpLegalState', s);
  }

  entry(buildingId: string): Entry | undefined {
    return this.entries[buildingId];
  }

  /** Ergebnis gilt noch für den aktuellen Baukörper */
  isCurrent(b: BuildingObject): boolean {
    const e = this.entries[b.id];
    return !!e?.job && e.signature === buildingSignature(b);
  }

  running(buildingId: string): boolean {
    const s = this.entries[buildingId]?.job?.status;
    return s === 'queued' || s === 'running';
  }

  /** gewählte Variante je Block mit Plan (nur aktuelle Ergebnisse) */
  selected(b: BuildingObject): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.isCurrent(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      const v = bl.plan?.variants[e.choice[bl.blockIndex] ?? 0];
      if (bl.plan && v) out.push({ blockIndex: bl.blockIndex, plan: bl.plan, variant: v });
    }
    return out;
  }

  /** vorläufige beste Variante je Block, solange gerechnet wird (Zwischenstand des Generators) */
  previews(b: BuildingObject): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.running(b.id) || e.signature !== buildingSignature(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      const p = bl.plan ?? bl.preview ?? null;
      const v = p?.variants[bl.plan ? (e.choice[bl.blockIndex] ?? 0) : 0];
      if (p && v) out.push({ blockIndex: bl.blockIndex, plan: p, variant: v });
    }
    return out;
  }

  choose(buildingId: string, blockIndex: number, variant: number) {
    const e = this.entries[buildingId];
    if (e) e.choice = { ...e.choice, [blockIndex]: variant };
  }

  async start(projectId: string, b: BuildingObject, effort: 'fast' | 'normal' = 'normal') {
    this.wire();
    const signature = buildingSignature(b);
    const mix = Object.fromEntries((b.targets?.targetUnitDistribution?.targetDistribution ?? []).filter((d) => d.percentage > 0).map((d) => [d.name, d.percentage]));
    this.entries[b.id] = { job: null, signature, choice: {}, error: null };
    try {
      const job = await floorPlanApi.create({ projectId, building: $state.snapshot(b), state: this.legalState, effort, ...(Object.keys(mix).length ? { mix } : {}) });
      this.entries[b.id] = { ...this.entries[b.id]!, job };
      this.poll(job.id);
    } catch (err) {
      const e = this.entries[b.id]!;
      if (err instanceof ApiError && err.status === 461) {
        e.error = null;
        delete this.entries[b.id];
        openUpgrade(String(err.body?.reason) === 'OUT_OF_CREDITS' ? 'credit_cap_pro' : 'feature_gate');
        return;
      }
      e.error = err instanceof Error ? err.message : String(err);
      notify.error(e.error, t('Floor plans'));
    }
  }

  async cancel(buildingId: string) {
    const id = this.entries[buildingId]?.job?.id;
    if (!id) return;
    try {
      const job = await floorPlanApi.cancel(id);
      this.entries[buildingId]!.job = job;
    } catch {
      /* Auftrag ist bereits beendet */
    }
  }

  /** Rückfall ohne Socket (und für Zwischenstände): alle 3 s nachsehen, solange der Auftrag läuft */
  private poll(jobId: string) {
    const tick = () => {
      const e = Object.values(this.entries).find((x) => x.job?.id === jobId);
      if (!e?.job || (e.job.status !== 'queued' && e.job.status !== 'running')) return;
      void this.refresh(jobId).finally(() => setTimeout(tick, 3000));
    };
    setTimeout(tick, 3000);
  }

  private async refresh(jobId: string) {
    const bid = Object.keys(this.entries).find((k) => this.entries[k]?.job?.id === jobId);
    if (!bid) return;
    try {
      const job = await floorPlanApi.get(jobId);
      const was = this.entries[bid]!.job?.status;
      this.entries[bid] = { ...this.entries[bid]!, job };
      if (job.status === 'failed' && was !== 'failed') notify.warning(job.error ?? t('No floor plan was found for this building.'), t('Floor plans'));
    } catch (err) {
      this.entries[bid]!.error = err instanceof Error ? err.message : String(err);
    }
  }

  private wire() {
    if (this.wired) return;
    this.wired = true;
    on('floorPlanProgress', (p: { jobId: string; status: FpJob['status']; progress: FpJob['progress'] }) => {
      const bid = Object.keys(this.entries).find((k) => this.entries[k]?.job?.id === p?.jobId);
      const e = bid ? this.entries[bid] : undefined;
      if (!e?.job) return;
      const before = e.job.progress;
      e.job = { ...e.job, status: p.status, progress: p.progress };
      // neuer Zwischenstand (bereits gefundene Varianten) oder nächster Abschnitt → sofort holen
      const newRev = (p.progress?.previewRev ?? 0) > (before?.previewRev ?? 0);
      const nextBlock = !!p.progress && !!before && p.progress.blockIndex !== before.blockIndex;
      if (newRev || nextBlock) void this.refresh(p.jobId);
    });
    on('floorPlanReady', (p: { jobId: string }) => void this.refresh(p?.jobId));
  }
}

export const detailedPlans = new DetailedPlans();
