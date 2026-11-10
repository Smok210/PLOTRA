import type { CostTerms, DoorIntent, GenBudget, ProfileView, ProjectOptions, Rect, Rejection, RoomType, SlotContext, Synthesizer, TraceStep, UnitDerivation } from '@/model';
import { InvariantError, fmtM, fmtNum, makeId, rejection, resolveProjectOptions, roundScore, trace } from '@/core';
import { areaMm2 } from '@/geom';
import { buildConstraintsT, slack, type FastCon } from './engine/constraints';
import { evaluate, polishVals } from './engine/derive';
import { flagsOf } from './engine/design';
import { frameOf } from './engine/frame';
import { unitParams } from './engine/params';
import { repairFast } from './engine/repair';
import { NON_LEAF_TYPES, typeOfTag } from './engine/tags';
import { buildGuillotine, carveVoids, cutValues, layoutValid, leafRect, pLeaf, roomRects, toModelTree, toTopo, type PNode } from './engine/tree';

/**
 * RFC 014 U4 (Referenzmodus, WP-E9): a fixed room layout from outside the grammar (an adapted Swiss reference unit,
 * gen/reference) through the SAME validation and cost as every pattern layout: guillotine tree → void carving →
 * contact repair (min widths/areas incl. hard caps such as WC ≤ 3,8 m², door/entrance/shaft contacts, windows) →
 * exact evaluation (engine/derive.evaluate: room hard checks, C-H8 reach, intents, furniture probes, design flags)
 * → polish (±125/±250 mm). The pieces are in the CANONICAL frame of ctx (as returned by deriveUnit).
 */
export interface FixedPiece {
  rect: Rect;
  /** room tag of the certified instance ('' = void cell, must lie in a slot void) */
  tag: string;
  type: RoomType | null;
}

export interface FixedLayoutSpec {
  /** alternative tilings of ctx.box (first one that is guillotine-separable is used), canonical frame */
  pieceSets: FixedPiece[][];
  intents: DoorIntent[];
  instanceId: string;
  patternId: string;
  synthesizer: Synthesizer;
  /** fixed cost added like a pattern prior (similarity / adaptation cost of a reference) */
  prior: number;
  /** extra cost terms recorded as such (e.g. 'refStretch') and added to the cost */
  extraTerms?: CostTerms;
  trace: TraceStep[];
  index: number;
}

/** Guillotine tree of the first separable piece set (horizontal cuts preferred, then vertical). */
function treeOf(f: ReturnType<typeof frameOf>, sets: readonly FixedPiece[][]): PNode | null {
  for (const set of sets) {
    if (!set.length) continue;
    const leaves = set.map((p) => pLeaf(p.rect, p.tag, p.type, 'reference'));
    for (const prefer of ['y', 'x'] as const) {
      try {
        return buildGuillotine(f.box, leaves, prefer, 'reference');
      } catch (e) {
        if (!(e instanceof InvariantError)) throw e;
      }
    }
  }
  return null;
}

/**
 * Validates, repairs and costs a fixed layout (see above). Returns a UnitDerivation in the canonical frame or the
 * rejection that explains why the layout does not hold in this slot.
 */
export function deriveFixedLayout(ctx: SlotContext, P: ProfileView, budget: GenBudget, spec: FixedLayoutSpec, options?: ProjectOptions): UnitDerivation | Rejection {
  const opts = options ?? resolveProjectOptions(undefined);
  const f = frameOf(ctx, 'canon');
  const params = unitParams(P, opts);
  const key = spec.patternId;
  const root = treeOf(f, spec.pieceSets);
  if (!root) return rejection('derive', key, 'B2-MINWIDTH', `${key} verworfen: Raumteilung nicht als Schnittbaum darstellbar`);
  let topo;
  try {
    topo = toTopo(carveVoids(root, f.voids), f.box, f.voids);
  } catch (e) {
    if (e instanceof InvariantError) return rejection('derive', key, 'B2-MINWIDTH', `${key} verworfen: ${e.message}`);
    throw e;
  }
  let vals = cutValues(topo);
  for (const l of topo.leaves) {
    const n = topo.nodes[l];
    if (!n || n.tag) continue;
    const r = leafRect(topo, l, vals);
    let inVoid = 0;
    for (const v of f.voids) {
      const w = Math.min(r.x1, v.x1) - Math.max(r.x0, v.x0);
      const h = Math.min(r.y1, v.y1) - Math.max(r.y0, v.y0);
      if (w > 0 && h > 0) inVoid += w * h;
    }
    if (inVoid < areaMm2(r)) return rejection('derive', key, 'B2-MINAREA', `${key} verworfen: Leerstelle ohne Kerbe/Schacht (${fmtM(r.x1 - r.x0)} × ${fmtM(r.y1 - r.y0)})`);
  }
  const types = new Map<string, RoomType>();
  for (const l of topo.leaves) {
    const n = topo.nodes[l];
    if (n?.tag && n.type) types.set(n.tag, n.type);
  }
  const nonRoom = new Set<string>();
  for (const it of spec.intents) for (const t of [it.a, it.b]) {
    if (t === 'EXT' || t === 'SHAFT' || types.has(t)) continue;
    const ty = typeOfTag(t);
    if (ty && NON_LEAF_TYPES.has(ty)) nonRoom.add(t);
    else return rejection('derive', key, 'C-H9', `${key} verworfen: Raum '${t}' nicht erzeugt`);
  }
  const zimmer = f.rooms;
  let moved = 0;
  let nodes = 0;
  for (let round = 0; round < 2; round++) {
    const fast = buildConstraintsT(topo, vals, spec.intents, f, params, zimmer, nonRoom, false, spec.patternId).fast;
    if (fast.every((c) => slack(c, vals) >= 0)) break;
    const infos = topo.cuts.map((c, i) => ({ value: vals[i] as number, min: c.min, max: c.max, fixed: c.fixed, depth: c.depth, id: c.id }));
    const rep = repairFast(infos, vals, fast, budget.maxRepairNodes);
    nodes += rep.nodes;
    if (!rep.ok) {
      const b = rep.binding;
      return rejection('repair', key, b?.ruleId ?? 'C-H3', `${key} verworfen: ${b?.message_de ?? 'Kontakt-Reparatur erfolglos'}`, b ? { measured: b.measured, required: b.required } : {});
    }
    for (let i = 0; i < vals.length; i++) moved += Math.abs((rep.vals[i] as number) - (vals[i] as number));
    vals = rep.vals;
  }
  if (!layoutValid(topo, vals)) return rejection('repair', key, 'B2-MINWIDTH', `${key} verworfen: Topologie nach Reparatur ungültig`);
  const fast: FastCon[] = buildConstraintsT(topo, vals, spec.intents, f, params, zimmer, nonRoom, false, spec.patternId).fast;
  if (!fast.every((c) => slack(c, vals) >= 0)) {
    const worst = [...fast].sort((a, b) => slack(a, vals) - slack(b, vals))[0] as FastCon;
    return rejection('repair', key, worst.src.ruleId, `${key} verworfen: ${worst.group} nach Reparatur verletzt`, { measured: slack(worst, vals) + worst.src.rhs, required: worst.src.rhs });
  }
  const ev = evaluate(topo, vals, f, params, zimmer, spec.intents, nonRoom, spec.patternId);
  if (!ev.ok) return rejection('derive', key, ev.ruleId, `${key} verworfen: ${ev.message_de}`, { measured: ev.measured, required: ev.required });
  const pol = polishVals(topo, vals, fast, f, params, spec.intents, nonRoom, budget.maxPolishSweeps, spec.patternId);
  const fin = pol ?? { vals, cost: ev.cost, terms: ev.terms, sweeps: 0 };
  const extra = spec.extraTerms ?? {};
  const extraSum = Object.keys(extra).sort().reduce((s, k) => s + (extra[k] as number), 0);
  const terms: CostTerms = { ...fin.terms, prior: roundScore(spec.prior) };
  for (const k of Object.keys(extra).sort()) terms[k] = roundScore(extra[k] as number);
  const cost = roundScore(fin.cost + spec.prior + extraSum);
  const tr: TraceStep[] = [...spec.trace];
  if (moved > 0) tr.push(trace('repair', 'CONTACT_REPAIR', `Kontakt-Reparatur: Schnitte um Σ ${fmtM(moved)} verschoben`, ['C-H1', 'C-H8', 'LBO-FENSTER'], { movedL1: moved, nodes }));
  if (fin.sweeps > 0 && fin.cost < ev.cost) tr.push(trace('polish', 'POLISH', `Polish: ${fin.sweeps} Durchläufe, Kosten ${fmtNum(ev.cost, 3)} → ${fmtNum(fin.cost, 3)}`, ['B-05', 'B-06', 'B-07'], { sweeps: fin.sweeps }));
  const { tree, cuts } = toModelTree(topo, fin.vals, f.toCanon);
  return {
    id: makeId('der', ctx.cacheKey, spec.patternId, spec.index),
    cacheKey: ctx.cacheKey,
    patternId: spec.patternId,
    instanceId: spec.instanceId,
    synthesizer: spec.synthesizer,
    rooms: roomRects(topo, fin.vals, f.toCanon),
    tree,
    cuts,
    intents: spec.intents.map((i) => ({ ...i })),
    cost,
    costTerms: terms,
    repair: moved > 0 || nodes > 0 ? { movedL1: moved, nodes } : null,
    trace: tr,
  };
}

/** Number of design flags (engine/design: Diele vs Wohnen, room hierarchy, wet rooms at the day facade, HWR) in cost terms. */
export function designFlagCount(terms: CostTerms | undefined): number {
  return flagsOf(terms).length;
}
