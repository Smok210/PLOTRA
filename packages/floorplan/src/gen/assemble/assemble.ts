/**
 * S14 – Geschoss-Beam mit Paartermen (architektur-generator §4.13).
 * Per partition the top-3 derivations per slot are combined by a beam (width = budget.floorBeam) over the slots
 * in arm order:  s(beam ∪ o) = s(beam) − cost(o) + Σ pairWeight · pairTerm.
 */
import type {
  DeriveResult, FloorAssembly, GenBudget, PlateContext, ProfileView, ShaftPlan, Skeleton, Slot, SlotContext, SlotPartition,
  UnitDerivation,
} from '@/model';
import { fmtNum, roundScore, trace } from '@/core';
import { toFloorFrame } from './transform';
import { pairTerms, pairTermValue } from './pairTerms';

export interface DerivedSlot { ctx: SlotContext; result: DeriveResult }

/** Number of derivations per slot entering the beam (architektur-generator §4.13). */
export const TOP_PER_SLOT = 3;

type Placed = FloorAssembly['placed'][number];

interface BeamState {
  placed: Placed[];
  cost: number;
  score: number;
  key: string;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function slotOrder(a: Slot, b: Slot): number {
  return cmpStr(a.armId ?? '', b.armId ?? '') || a.index - b.index || cmpStr(a.id, b.id);
}

const hasLoggia = (d: UnitDerivation): boolean => d.rooms.some((r) => r.type === 'FREISITZ');

/**
 * Freisitz einheitlich je Geschoss (Nutzer 18.12.2026: „Nicht einzelne Wohnungen mit Loggia, andere nicht“): a floor whose
 * units mix loggia layouts and layouts without loggia loses this much beam score – more than any derivation cost difference
 * the loggia decides (LOGGIA_OPTION_PENALTY 0,5), so a mixed floor is chosen only when no slot offers the other kind.
 */
export const FREISITZ_MIX_PENALTY = 1.5;

function topDerivations(r: DeriveResult): UnitDerivation[] {
  const all = [...r.derivations].sort((a, b) => roundScore(a.cost) - roundScore(b.cost) || cmpStr(a.id, b.id));
  const top = all.slice(0, TOP_PER_SLOT);
  // the beam needs both kinds per slot to find a floor of one kind: add the best layout of the kind missing in the top 3
  for (const want of [true, false]) {
    if (top.some((d) => hasLoggia(d) === want)) continue;
    const alt = all.find((d) => hasLoggia(d) === want);
    if (alt) top.push(alt);
  }
  return top;
}

function freisitzMix(placed: readonly Placed[]): number {
  const n = placed.filter((p) => hasLoggia(p.derivation)).length;
  return n > 0 && n < placed.length ? FREISITZ_MIX_PENALTY : 0;
}

/**
 * Floor assemblies of one partition, ≤ budget.floorBeam, sorted by beam score desc, then by the key of the
 * chosen derivation ids. Returns [] when a slot has no derivation (the pipeline reports the derive rejections).
 */
export function assembleFloor(
  sk: Skeleton, part: SlotPartition, sp: ShaftPlan, plate: PlateContext,
  derived: readonly DerivedSlot[], P: ProfileView, budget: GenBudget,
): FloorAssembly[] {
  void P; // profile-independent: all inputs are already resolved in the derivations and contexts
  const B = Math.max(1, Math.floor(budget.floorBeam));
  const slots = [...part.slots].sort(slotOrder);
  const ctxBySlot = new Map<string, DerivedSlot>();
  for (const d of derived) if (!ctxBySlot.has(d.ctx.slotId)) ctxBySlot.set(d.ctx.slotId, d);
  const ctxs: SlotContext[] = [];
  const options: { slot: Slot; ctx: SlotContext; ders: UnitDerivation[] }[] = [];
  for (const slot of slots) {
    const d = ctxBySlot.get(slot.id);
    if (!d) return [];
    const ders = topDerivations(d.result);
    if (!ders.length) return [];
    ctxs.push(d.ctx);
    options.push({ slot, ctx: d.ctx, ders });
  }
  if (!options.length) return [];

  let beam: BeamState[] = [{ placed: [], cost: 0, score: 0, key: '' }];
  for (const opt of options) {
    const next: BeamState[] = [];
    for (const st of beam) {
      for (const der of opt.ders) {
        const p: Placed = {
          slotId: opt.slot.id,
          derivation: der,
          roomsLocal: toFloorFrame(der, opt.ctx),
          mirrored: opt.slot.mirrorOfSlotId !== undefined,
        };
        const placed = [...st.placed, p];
        const cost = st.cost + der.cost;
        const pt = pairTerms(placed, sp, sk, ctxs);
        next.push({ placed, cost, score: roundScore(-cost + pairTermValue(pt) - freisitzMix(placed)), key: st.key ? `${st.key}|${der.id}` : der.id });
      }
    }
    next.sort((a, b) => b.score - a.score || cmpStr(a.key, b.key));
    beam = next.slice(0, B);
  }

  return beam.map((st, i) => {
    const pt = pairTerms(st.placed, sp, sk, ctxs);
    const params: Record<string, number | string | boolean> = { beamScore: st.score, cost: roundScore(st.cost), rank: i + 1, freisitzMix: freisitzMix(st.placed) };
    for (const k of Object.keys(pt).sort()) params[`pair_${k}`] = pt[k as keyof typeof pt] ?? 0;
    const asm: FloorAssembly = {
      plate,
      skeleton: sk,
      partition: part,
      shaftPlan: sp,
      slots,
      contexts: ctxs,
      placed: st.placed,
      pairTerms: pt,
      trace: [
        trace('assemble', 'FLOOR_BEAM',
          `Geschoss-Kombination ${i + 1} von ${beam.length}: Beam-Score ${fmtNum(st.score, 3)} (Ableitungskosten ${fmtNum(st.cost, 3)}, Paarterme gemeinsamer Schacht/Akustik/Kern/Achsen/Freisitz/Spiegelung)`,
          ['EV-16', 'EV-17'], params),
      ],
    };
    return asm;
  });
}
