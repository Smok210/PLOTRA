/**
 * Nachbildung der Rückfallkette des Servers (apps/api/src/lib/floorplans.ts, FloorplanService.nextStage) für Integrationstests:
 * blockToGenInputs → generate mit skewAcceptor → resultToDTO → placeDTO je Teilstück, dann
 * 1. die Ersatzteilungen der Engine (Teilung.alt → alt.alt …, höchstens drei), solange kein Plan geliefert ist oder die Erschließung
 *    des besten über CIRCULATION_SHARE_LIMIT liegt – ausgeliefert wird der gelieferte Plan mit dem kleinsten Anteil;
 * 2. ohne Plan und ohne SKEW-UNSAFE-Meldung: die gewählte Teilung ohne Reserve der spitzen schiefen Ecke;
 * 3. ohne Plan und ohne SKEW-UNSAFE-Meldung: an den Ecken geteilt.
 */
import {
  blockToGenInputs, generate, newCaches, resultToDTO, placeDTO, combinePlans, IDENTITY_FRAME, skewAcceptor, planCirculationShare,
  CIRCULATION_SHARE_LIMIT, type BlockGeometry, type FloorPlanDTO,
} from '@/host';

const MAX_ALT = 3;

export interface StageRun {
  stage: string;
  /** Plan mit mindestens einer Variante */
  delivered: boolean;
  plan: FloorPlanDTO | null;
  share: number;
  notice: string;
  /** Teilstück mit Reserve der spitzen schiefen Ecke geplant */
  reserved: boolean;
}

export interface ServerChainResult {
  /** ausgelieferter Plan (null: kein Grundriss) */
  plan: FloorPlanDTO | null;
  stage: string;
  share: number;
  conform: boolean;
  runs: StageRun[];
}

/** ein Planungslauf wie im Server */
export function planStage(blk: BlockGeometry, ki: number, stage: string, settings: { split?: boolean; noReserve?: boolean } = {}): StageRun {
  const g = blockToGenInputs(blk, { state: 'SN', effort: 'normal', ...(settings.split ? { splitCorners: 'all' as const } : {}), ...(settings.noReserve ? { skewReserve: false } : {}) });
  if (!g.ok) return { stage, delivered: false, plan: null, share: 0, notice: g.reason_de, reserved: false };
  const plans: FloorPlanDTO[] = [];
  for (const p of g.parts) {
    const accept = skewAcceptor(p.frame, p.skew);
    const res = generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches(), ...(accept ? { accept } : {}) } as Parameters<typeof generate>[1]);
    plans.push(placeDTO(resultToDTO(res, IDENTITY_FRAME, { buildingId: 'b', blockIndex: ki, attribution: null, maxVariants: 5 }), p.frame, p.skew));
  }
  const plan = combinePlans(plans, { buildingId: 'b', blockIndex: ki, attribution: null });
  const delivered = plans.every((p) => p.variants.length > 0);
  return {
    stage,
    delivered,
    plan: delivered ? plan : null,
    share: delivered ? planCirculationShare(plan) : 0,
    notice: plans.map((p) => p.notice_de ?? '').filter(Boolean).join(' / '),
    reserved: !!g.reserved,
  };
}

export function planServerChain(blk0: BlockGeometry, ki: number): ServerChainResult {
  const runs: StageRun[] = [];
  let blk = blk0;
  let r = planStage(blk, ki, 'teilung');
  runs.push(r);
  let best: StageRun | null = r.delivered ? r : null;
  for (let n = 0; n < MAX_ALT && (!best || best.share > CIRCULATION_SHARE_LIMIT) && blk.teilung?.alt; n++) {
    blk = { ...blk, teilung: blk.teilung.alt };
    r = planStage(blk, ki, `alt${n + 1}`);
    runs.push(r);
    if (r.delivered && (!best || r.share < best.share - 1e-9)) best = r;
  }
  if (!best && r.reserved && !r.notice.startsWith('SKEW-UNSAFE')) {
    blk = blk0;
    r = planStage(blk0, ki, 'ohneReserve', { noReserve: true });
    runs.push(r);
    if (r.delivered) best = r;
  }
  // wie der Server (needsSplit): mit nur einem Kern der Teilung bliebe ein Teilstück ohne Kern – kein Teilen
  const oneCore = !!blk.teilung && blk.teilung.cores.length + (blk.teilung.externalCores?.length ?? 0) < 2;
  if (!best && !oneCore && !r.notice.startsWith('SKEW-UNSAFE') && blk.centerline.length >= 3) {
    r = planStage(blk, ki, 'geteilt', { split: true });
    runs.push(r);
    if (r.delivered) best = r;
  }
  return {
    plan: best?.plan ?? null,
    stage: best?.stage ?? 'ohne Plan',
    share: best?.share ?? 0,
    conform: !!best?.plan && best.plan.variants[0]!.conform,
    runs,
  };
}
