import type { ContactGroup, ContactRepairResult, CutVar, GuillotineTree, Infeasibility, LinearConstraint, Mm } from '@/model';
import { GRID_MM } from '@/model';
import { fmtM } from '@/core';
import { slack, type FastCon } from './constraints';

/** Order in which groups are tried when diagnosing the binding group (architektur-generator §4.10). */
export const GROUP_ORDER: readonly ContactGroup[] = ['minWidth', 'door', 'entrance', 'shaft', 'facadeWindow', 'open', 'minArea', 'dieleFree', 'gallery', 'aspect'];

const DELTAS = [0, -125, 125, -250, 250, -375, 375, -500, 500];
const MAX_SEARCH_VARS = 10;

const GROUP_DE: Record<ContactGroup, string> = {
  minWidth: 'Mindestbreite',
  minArea: 'Mindestfläche',
  aspect: 'Seitenverhältnis',
  door: 'Tür',
  open: 'Öffnung',
  entrance: 'Wohnungstür',
  facadeWindow: 'Fensterbedarf',
  shaft: 'Schachtanschluss',
  dieleFree: 'Freifläche Diele',
  gallery: 'Laubengangfenster',
};

export interface CutInfo {
  value: Mm;
  min: Mm;
  max: Mm;
  fixed: boolean;
  depth: number;
  id: string;
}

export interface RepairOutcome {
  ok: boolean;
  vals: number[];
  moved: Mm;
  nodes: number;
  binding?: Infeasibility;
}

interface SearchResult {
  vals: number[] | null;
  moved: number;
  nodes: number;
}

/** Bounded DFS over cut moves (±125 … ±500) minimising Σ|Δ|; pruning by optimistic constraint bounds. */
function search(cuts: readonly CutInfo[], vals0: readonly number[], cons: readonly FastCon[], maxNodes: number): SearchResult {
  const violated = cons.filter((c) => slack(c, vals0) < 0);
  if (!violated.length) return { vals: [...vals0], moved: 0, nodes: 0 };
  // a violated constraint without movable variables can never be repaired
  for (const c of violated) if (!c.idx.some((i) => !(cuts[i] as CutInfo).fixed)) return { vals: null, moved: 0, nodes: 0 };
  const inv = new Map<number, number>();
  for (const c of violated) for (const i of c.idx) if (!(cuts[i] as CutInfo).fixed) inv.set(i, (inv.get(i) ?? 0) + 1);
  const chosen = [...inv.keys()].sort((a, b) => (inv.get(b) as number) - (inv.get(a) as number) || (cuts[a] as CutInfo).depth - (cuts[b] as CutInfo).depth || a - b);
  // 1-hop neighbours (they may have to make room)
  const set = new Set(chosen);
  for (const c of cons) {
    if (set.size >= MAX_SEARCH_VARS) break;
    if (!c.idx.some((i) => set.has(i))) continue;
    for (const i of c.idx) if (!(cuts[i] as CutInfo).fixed && !set.has(i) && set.size < MAX_SEARCH_VARS) {
      set.add(i);
      chosen.push(i);
    }
  }
  const order = chosen.slice(0, MAX_SEARCH_VARS);
  const pos = new Map(order.map((v, i) => [v, i]));
  const dom = order.map((i) => {
    const c = cuts[i] as CutInfo;
    return DELTAS.map((d) => c.value + d).filter((v) => v >= c.min && v <= c.max);
  });
  const domMax = dom.map((d) => Math.max(...d));
  const domMin = dom.map((d) => Math.min(...d));
  // constraints relevant to the search, with their last-assigned position
  const rel = cons.filter((c) => c.idx.some((i) => pos.has(i)));
  const vals = [...vals0];
  let best: { vals: number[]; moved: number } | null = null;
  let nodes = 0;
  const bound = (c: FastCon, depth: number): number => {
    let s = c.k;
    for (let j = 0; j < c.idx.length; j++) {
      const i = c.idx[j] as number;
      const co = c.co[j] as number;
      const p = pos.get(i);
      if (p === undefined || p < depth) s += co * (vals[i] as number);
      else s += co * (co > 0 ? (domMax[p] as number) : (domMin[p] as number));
    }
    return s;
  };
  const dfs = (d: number, moved: number): void => {
    if (++nodes > maxNodes) return;
    if (best && moved >= best.moved) return;
    for (const c of rel) if (bound(c, d) < 0) return;
    if (d === order.length) {
      best = { vals: [...vals], moved };
      return;
    }
    const i = order[d] as number;
    const v0 = (cuts[i] as CutInfo).value;
    for (const v of dom[d] as number[]) {
      vals[i] = v;
      dfs(d + 1, moved + Math.abs(v - v0));
      if (nodes > maxNodes) break;
    }
    vals[i] = v0;
  };
  dfs(0, 0);
  const b = best as { vals: number[]; moved: number } | null;
  if (b && cons.every((c) => slack(c, b.vals) >= 0)) return { vals: b.vals, moved: b.moved, nodes };
  return { vals: null, moved: 0, nodes };
}

function infeasibilityOf(c: FastCon, vals: readonly number[]): Infeasibility {
  const s = slack(c, vals);
  const required = c.src.rhs;
  const measured = required + s;
  const inf: Infeasibility = {
    group: c.group,
    ruleId: c.src.ruleId,
    constraintIds: [c.src.id],
    measured,
    required,
    message_de: `${GROUP_DE[c.group]} nicht erfüllbar (${c.src.tags.filter(Boolean).join('–') || 'Raum'}): ${fmtM(Math.max(0, measured))} < ${fmtM(required)}`,
  };
  if (c.src.paramKey) inf.paramKey = c.src.paramKey;
  return inf;
}

/** Integer contact repair with diagnosis of the binding group (architektur-generator §4.10). */
export function repairFast(cuts: readonly CutInfo[], vals0: readonly number[], cons: readonly FastCon[], maxNodes: number): RepairOutcome {
  const hard = cons.filter((c) => c.hard);
  const r = search(cuts, vals0, hard, maxNodes);
  if (r.vals) return { ok: true, vals: r.vals, moved: r.moved, nodes: r.nodes };
  let nodes = r.nodes;
  for (const g of GROUP_ORDER) {
    const inG = hard.filter((c) => c.group === g);
    if (!inG.length) continue;
    const rr = search(cuts, vals0, hard.filter((c) => c.group !== g), Math.max(64, Math.floor(maxNodes / 8)));
    nodes += rr.nodes;
    if (rr.vals) {
      const worst = [...inG].sort((a, b) => slack(a, vals0) - slack(b, vals0) || (a.src.id < b.src.id ? -1 : 1))[0] as FastCon;
      return { ok: false, vals: [...vals0], moved: 0, nodes, binding: infeasibilityOf(worst, vals0) };
    }
  }
  const worst = [...hard].sort((a, b) => slack(a, vals0) - slack(b, vals0) || (a.src.id < b.src.id ? -1 : 1))[0];
  return worst ? { ok: false, vals: [...vals0], moved: 0, nodes, binding: infeasibilityOf(worst, vals0) } : { ok: false, vals: [...vals0], moved: 0, nodes };
}

/** Public contract: repair of a model tree's cut variables against linear constraints. */
export function repairContacts(tree: GuillotineTree, cuts: readonly CutVar[], cons: readonly LinearConstraint[], maxNodes: number): ContactRepairResult {
  void tree; // topology is encoded in the constraints; the tree is part of the contract signature
  const idx = new Map(cuts.map((c, i) => [c.id, i]));
  const info: CutInfo[] = cuts.map((c) => ({ value: c.value, min: c.lo, max: c.hi, fixed: c.lo === c.hi, depth: c.depth, id: c.id }));
  const fast: FastCon[] = cons.map((c) => {
    const ids = Object.keys(c.coeffs).sort();
    return {
      idx: ids.map((id) => {
        const i = idx.get(id);
        if (i === undefined) throw new RangeError(`repairContacts: unbekannte Schnittvariable ${id}`);
        return i;
      }),
      co: ids.map((id) => c.coeffs[id] as number),
      k: c.constant - c.rhs,
      hard: c.hard,
      group: c.group,
      src: c,
    };
  });
  const r = repairFast(info, cuts.map((c) => c.value), fast, maxNodes);
  const out: ContactRepairResult = {
    ok: r.ok,
    cuts: cuts.map((c, i) => ({ ...c, value: r.vals[i] as number })),
    movedL1: r.moved,
    nodes: r.nodes,
  };
  if (r.binding) out.binding = r.binding;
  return out;
}

export const REPAIR_STEP = GRID_MM;
