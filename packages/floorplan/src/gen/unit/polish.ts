import type { ProfileView, RoomType, SlotContext, UnitDerivation } from '@/model';
import { fmtNum, roundScore, trace } from '@/core';
import { buildConstraintsT, slack } from './engine/constraints';
import { polishVals } from './engine/derive';
import { frameOf } from './engine/frame';
import { unitParams } from './engine/params';
import { NON_LEAF_TYPES, typeOfTag } from './engine/tags';
import { roomRects, toModelTree, topoFromModel } from './engine/tree';

/**
 * Public contract (module-contracts §4.7): polish of a derivation with fixed topology – coordinate descent over the
 * cut variables with moves ±125/±250 mm; a move is accepted iff all hard contact constraints stay valid and the full
 * cost (rooms + furniture probes) drops. The derivation is in the canonical frame of ctx (as returned by deriveUnit).
 */
export function polish(d: UnitDerivation, ctx: SlotContext, P: ProfileView, maxSweeps: number): UnitDerivation {
  const f = frameOf(ctx, 'canon');
  const params = unitParams(P);
  const types = new Map<string, RoomType>(d.rooms.map((r) => [r.tag, r.type]));
  const { topo, vals } = topoFromModel(d.tree, d.cuts, (t) => types.get(t) ?? typeOfTag(t));
  const nonRoom = new Set<string>();
  for (const it of d.intents) for (const t of [it.a, it.b]) {
    const ty = types.get(t) ?? typeOfTag(t);
    // RFC 017: a loggia leaf ('f' in d.rooms) is a room of the constraints; only absent optional tags are non-rooms
    if (!types.has(t) && ty && NON_LEAF_TYPES.has(ty)) nonRoom.add(t);
  }
  const fast = buildConstraintsT(topo, vals, d.intents, f, params, ctx.rooms, nonRoom, false, d.patternId).fast;
  if (!fast.every((c) => slack(c, vals) >= 0)) return d;
  const r = polishVals(topo, vals, fast, f, params, d.intents, nonRoom, maxSweeps, d.patternId);
  if (!r) return d;
  const fixedTerms = (d.costTerms['prior'] ?? 0) + (d.costTerms['structure'] ?? 0);
  const cost = roundScore(r.cost + fixedTerms);
  if (cost >= d.cost) return d;
  const id = { d4: 0 as const, tx: 0, ty: 0 };
  const { tree, cuts } = toModelTree(topo, r.vals, id);
  const terms = { ...r.terms };
  if (d.costTerms['prior'] !== undefined) terms['prior'] = d.costTerms['prior'];
  if (d.costTerms['structure'] !== undefined) terms['structure'] = d.costTerms['structure'];
  return {
    ...d,
    rooms: roomRects(topo, r.vals, id),
    tree,
    cuts,
    cost,
    costTerms: terms,
    trace: [...d.trace, trace('polish', 'POLISH', `Polish: ${r.sweeps} Durchläufe, Kosten ${fmtNum(d.cost, 3)} → ${fmtNum(cost, 3)}`, ['B-05', 'B-06', 'B-07'], { sweeps: r.sweeps })],
  };
}
