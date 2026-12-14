/**
 * Unit mix compliance and optimiser ("Unit mix compliance … % matching" and "Optimize unit mix").
 *
 * Compliance = overlap of the target and the actual share per unit type (Σ min(target, actual)); 100 % = exact mix.
 * Optimiser: every detailed block may switch to another unit variant of its own typology that fits its geometry about
 * as well as the best one (fit score within a tolerance); a greedy local search over all blocks of all buildings picks
 * the variants that bring the scenario mix closest to the target. The buildings are then re-planned with the chosen
 * variants (regenerateBuilding keeps a set variantId), so floor plans, cores and corner layouts follow the usual rules.
 */
import { DEFAULT_BLOCK_PLAN_CONFIG, resolveGlobalInputs } from './defaults.js';
import { regenerateBuilding } from './generate.js';
import { polylineLength } from './geometry.js';
import { UNIT_TYPES, estimateFloorNia, fitScore, getFamily, getVariants, targetShares, type UnitType, type Variant } from './typologies.js';
import type { Building, DetailedDetailing, GlobalInputs, TargetUnitDistribution } from './types.js';
import { hasDwellings } from './uses.js';

export type UnitCounts = Record<UnitType, number>;

const emptyCounts = (): UnitCounts => Object.fromEntries(UNIT_TYPES.map((u) => [u, 0])) as UnitCounts;

/** Compliance (0…1) of unit counts with a target distribution. */
export function mixCompliance(counts: Partial<Record<string, number>>, target: TargetUnitDistribution | undefined): number {
  const shares = targetShares(target);
  const total = UNIT_TYPES.reduce((s, u) => s + (counts[u] ?? 0), 0);
  if (total <= 0) return 0;
  return UNIT_TYPES.reduce((s, u) => s + Math.min(shares[u] ?? 0, (counts[u] ?? 0) / total), 0);
}

interface Slot {
  building: number;
  block: number;
  floors: number;
  options: Variant[];
  current: number;
}

const apartmentFloors = (fns: string[] | undefined, floors: number) => {
  const list = fns?.length ? fns.slice(0, floors) : [];
  const n = list.filter((f) => hasDwellings(f)).length;
  return list.length ? n : Math.max(0, floors - 1);
};

/** Candidate variants per block: same typology, fit within `tol` of the best fit for the block geometry. */
function slotsOf(buildings: Building[], cfgIn: Partial<GlobalInputs> | undefined, tol = 0.15): Slot[] {
  const cfg = resolveGlobalInputs(cfgIn).blockPlanConfig ?? DEFAULT_BLOCK_PLAN_CONFIG;
  const slots: Slot[] = [];
  buildings.forEach((b, bi) => {
    if (b.detailing?.type !== 'detailed' || b.properties?.isLocked || b.footprint.type !== 'polyline') return;
    const d = b.detailing as DetailedDetailing;
    const width = b.footprint.width;
    d.blocks.forEach((bl, k) => {
      const fam = getFamily(bl.typologyId);
      if (!fam) return;
      const corner = bl.typologyId.endsWith('_corner');
      const avail = estimateFloorNia(polylineLength(bl.centerline), bl.widths?.[0] ?? width, cfg, fam.spans, k === 0, k === d.blocks.length - 1, corner, !!fam.laubengang);
      const seen = new Set<string>();
      const all = getVariants(bl.typologyId).filter((v) => {
        const key = [...v.units].sort().join(',');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const scored = all.map((v) => ({ v, s: fitScore(v.units, avail) }));
      const best = Math.min(...scored.map((x) => x.s));
      const options = scored.filter((x) => x.s <= best + tol).map((x) => x.v);
      const curKey = [...(getVariants(bl.typologyId).find((v) => v.variantId === bl.variantId)?.units ?? [])].sort().join(',');
      let current = options.findIndex((v) => [...v.units].sort().join(',') === curKey);
      if (current < 0) {
        // the block's present variant is outside the tolerance: keep it as an option so "no change" is possible
        const present = getVariants(bl.typologyId).find((v) => v.variantId === bl.variantId);
        if (present) {
          options.push(present);
          current = options.length - 1;
        } else current = 0;
      }
      const floors = apartmentFloors(bl.floorFunctionIds, bl.numberOfFloors);
      if (floors > 0 && options.length) slots.push({ building: bi, block: k, floors, options, current });
    });
  });
  return slots;
}

function countsOf(slots: Slot[], pick: number[], fixed: UnitCounts): UnitCounts {
  const c = { ...fixed };
  slots.forEach((s, i) => {
    for (const u of s.options[pick[i]].units) c[u] += s.floors;
  });
  return c;
}

export interface OptimizeUnitMixRequest {
  buildings: Building[];
  targetUnitDistribution?: TargetUnitDistribution;
  userProjectDefaults?: Partial<GlobalInputs>;
  /** units of buildings that are not optimised (locked, basic, other zones) – counted in the mix */
  fixedCounts?: Partial<Record<string, number>>;
}

export interface OptimizeUnitMixResult {
  plotraObjects: Building[];
  complianceBefore: number;
  complianceAfter: number;
  changedBlocks: number;
  messages: { message: string }[];
  success: boolean;
}

export function optimizeUnitMix(req: OptimizeUnitMixRequest): OptimizeUnitMixResult {
  const target = req.targetUnitDistribution;
  const slots = slotsOf(req.buildings, req.userProjectDefaults);
  const fixed = emptyCounts();
  for (const u of UNIT_TYPES) fixed[u] = Math.max(0, Number(req.fixedCounts?.[u] ?? 0));
  const start = slots.map((s) => s.current);
  const pick = [...start];
  const score = () => mixCompliance(countsOf(slots, pick, fixed), target);
  const before = score();
  let cur = before;
  // greedy coordinate descent; a few passes are enough (each pass is O(slots · variants))
  for (let pass = 0; pass < 8; pass++) {
    let improved = false;
    for (let i = 0; i < slots.length; i++) {
      const keep = pick[i];
      let bestJ = keep;
      let bestS = cur;
      for (let j = 0; j < slots[i].options.length; j++) {
        if (j === keep) continue;
        pick[i] = j;
        const s = score();
        if (s > bestS + 1e-9) {
          bestS = s;
          bestJ = j;
        }
      }
      pick[i] = bestJ;
      if (bestJ !== keep) {
        cur = bestS;
        improved = true;
      }
    }
    if (!improved) break;
  }
  // re-plan the changed buildings with the chosen variants
  const changed = new Set<number>();
  const out = req.buildings.map((b) => JSON.parse(JSON.stringify(b)) as Building);
  slots.forEach((s, i) => {
    if (pick[i] === start[i]) return;
    const d = out[s.building].detailing as DetailedDetailing;
    const v = s.options[pick[i]];
    d.blocks[s.block] = { ...d.blocks[s.block], typologyId: v.typologyId, variantId: v.variantId };
    changed.add(s.building);
  });
  const messages: { message: string }[] = [];
  for (const bi of changed) {
    const b = out[bi];
    const blocks = (b.detailing as DetailedDetailing).blocks;
    const r = regenerateBuilding({
      building: b,
      blockPlanGenerationParamsList: blocks.map((_, k) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === blocks.length - 1 })),
      userProjectDefaults: req.userProjectDefaults,
      options: { targetUnitDistribution: target ?? b.targets?.targetUnitDistribution, keepLength: false },
    });
    const nb = r.plotraObjects.find((o) => o.type === 'building') as Building | undefined;
    if (r.success && nb) out[bi] = { ...nb, id: b.id };
    else messages.push(...r.messages);
  }
  const changedBlocks = slots.filter((s, i) => pick[i] !== start[i]).length;
  return { plotraObjects: out, complianceBefore: before, complianceAfter: cur, changedBlocks, messages, success: true };
}
