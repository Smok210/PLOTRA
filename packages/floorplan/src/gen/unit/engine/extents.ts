import type { GRule, Mm, ProfileView, RoomType, SizeSpec, SlotContext, SymbolId, UnitPattern } from '@/model';
import { InvariantError, mm } from '@/core';
import type { FlexKid } from './flex';
import { unitParams, type UnitParams } from './params';
import { armMinW, hasCorridorDiele } from './roomCost';
import { NON_LEAF_TYPES } from './tags';

/** Compiled pattern (rules by symbol, tag statistics). Cached per pattern object. */
export interface CPattern {
  p: UnitPattern;
  rulesBy: Map<SymbolId, GRule[]>;
  /** number of room productions per tag (> 1 ⇒ L-room pieces) */
  roomTagCount: Map<string, number>;
  tagType: Map<string, RoomType>;
  nonRoomTags: Set<string>;
}

const COMPILED = new WeakMap<UnitPattern, CPattern>();

/** Authoring checks of a pattern (empty = ok). */
export function patternErrors(p: UnitPattern): string[] {
  const errs: string[] = [];
  const by = new Map<string, GRule[]>();
  for (const r of p.rules) {
    const a = by.get(r.lhs) ?? [];
    a.push(r);
    by.set(r.lhs, a);
  }
  if (!by.has(p.axiom)) errs.push(`${p.id}: Axiom '${p.axiom}' ohne Regel`);
  const contractTags = new Map(p.contract.tags.map((t) => [t.tag, t.type]));
  for (const r of p.rules) {
    const rhs = r.rhs;
    const syms: string[] =
      rhs.kind === 'split' ? rhs.children.map((c) => c.sym) : rhs.kind === 'anchor' ? [rhs.sym, ...rhs.rest] : rhs.kind === 'choice' ? rhs.alts.map((a) => a.sym) : [];
    for (const s of syms) if (!by.has(s)) errs.push(`${p.id}: Symbol '${s}' (Regel ${r.id}) ohne Regel`);
    if (rhs.kind === 'room') {
      const t = contractTags.get(rhs.tag);
      if (!t) errs.push(`${p.id}: Raum-Tag '${rhs.tag}' nicht im Vertrag`);
      else if (t !== rhs.type) errs.push(`${p.id}: Raum-Tag '${rhs.tag}' hat Typ ${rhs.type}, Vertrag ${t}`);
    }
    if (rhs.kind === 'anchor' && (rhs.rest.length < 1 || rhs.rest.length > 2)) errs.push(`${p.id}: anchor ${r.id} braucht 1–2 Rest-Symbole`);
  }
  for (const t of p.contract.tags) {
    if (NON_LEAF_TYPES.has(t.type)) continue;
    if (!p.rules.some((r) => r.rhs.kind === 'room' && r.rhs.tag === t.tag)) errs.push(`${p.id}: Vertrags-Tag '${t.tag}' wird nie erzeugt`);
  }
  return errs;
}

export function compilePattern(p: UnitPattern): CPattern {
  const hit = COMPILED.get(p);
  if (hit) return hit;
  const errs = patternErrors(p);
  if (errs.length) throw new InvariantError(errs.join('; '));
  const rulesBy = new Map<SymbolId, GRule[]>();
  const roomTagCount = new Map<string, number>();
  for (const r of p.rules) {
    const a = rulesBy.get(r.lhs) ?? [];
    a.push(r);
    rulesBy.set(r.lhs, a);
    if (r.rhs.kind === 'room') roomTagCount.set(r.rhs.tag, (roomTagCount.get(r.rhs.tag) ?? 0) + 1);
  }
  const tagType = new Map(p.contract.tags.map((t) => [t.tag, t.type]));
  // RFC 017: a FREISITZ tag is a non-room only when no rule produces it (a loggia leaf is a room rect of the tree)
  const nonRoomTags = new Set(p.contract.tags.filter((t) => NON_LEAF_TYPES.has(t.type) && !roomTagCount.has(t.tag)).map((t) => t.tag));
  const cp: CPattern = { p, rulesBy, roomTagCount, tagType, nonRoomTags };
  COMPILED.set(p, cp);
  return cp;
}

/**
 * Memo per pattern AND per parameter set: the extents depend on the room minima of `params`, which besides the mode also
 * follow the resolved project options (storage room, skewRoomMinScale of a skewed corner, unitParams caches one object per
 * profile view and options). Keyed by mode alone (bis 15.11.2026), a skewed corner part (minima × 1,05) left its larger
 * extents for every later block of the same worker – the next straight Laubengang section found no layout
 * („Grammatik ohne Ableitung“) and fell to the free search (Leipziger Zone 10 m, Prüfung 15.11.2026).
 */
const EXT_MEMO = new WeakMap<CPattern, WeakMap<UnitParams, Map<string, { mx: Mm; my: Mm }>>>();

/** Lower bounds of the extents (along = x, across = y; axis mm incl. one inner wall) of a symbol – Stockmeyer, bottom-up. */
export function extentsOf(cp: CPattern, sym: SymbolId, params: UnitParams, zimmer: number, stack: string[] = []): { mx: Mm; my: Mm } {
  let byParams = EXT_MEMO.get(cp);
  if (!byParams) {
    byParams = new WeakMap();
    EXT_MEMO.set(cp, byParams);
  }
  let memo = byParams.get(params);
  if (!memo) {
    memo = new Map();
    byParams.set(params, memo);
  }
  const key = `${sym}|${zimmer}`;
  const hit = memo.get(key);
  if (hit) return hit;
  if (stack.includes(sym)) throw new InvariantError(`${cp.p.id}: zyklische Produktion über '${sym}'`);
  const rules = cp.rulesBy.get(sym);
  if (!rules?.length) throw new InvariantError(`${cp.p.id}: Symbol '${sym}' ohne Regel`);
  let best: { mx: Mm; my: Mm } | null = null;
  const st = [...stack, sym];
  for (const r of rules) {
    const rhs = r.rhs;
    let e: { mx: Mm; my: Mm };
    switch (rhs.kind) {
      case 'room': {
        // RFC 017: a FREISITZ leaf (loggia) has no room spec – its minimum is the Freisitz depth (B-10)
        if (rhs.type === 'FREISITZ') {
          const m = params.freisitz.minDepth + params.wall;
          e = { mx: m, my: m };
          break;
        }
        const rp = params.room(rhs.type, zimmer);
        // D4: arm of an L-shaped Wohnen/Essen behind the kitchen bay – passage width (roomCost.isLivingArm)
        const arm = armMinW(rhs.type, rhs.tag, (cp.roomTagCount.get(rhs.tag) ?? 0) > 1, hasCorridorDiele(cp.p.contract.intents));
        const m = (arm !== null ? Math.min(rp.minW, arm) : rp.minW) + params.wall;
        e = { mx: m, my: m };
        break;
      }
      case 'void':
        e = { mx: 0, my: 0 };
        break;
      case 'split': {
        let along = 0;
        let cross = 0;
        for (const c of rhs.children) {
          const ce = extentsOf(cp, c.sym, params, zimmer, st);
          const [a, b] = rhs.axis === 'along' ? [ce.mx, ce.my] : [ce.my, ce.mx];
          along += Math.max(a, mm(c.size.min ?? 0));
          cross = Math.max(cross, b);
        }
        e = rhs.axis === 'along' ? { mx: along, my: cross } : { mx: cross, my: along };
        break;
      }
      case 'anchor': {
        const a = extentsOf(cp, rhs.sym, params, zimmer, st);
        let mx = Math.max(a.mx, mm(rhs.w.min ?? 0));
        let my = Math.max(a.my, mm(rhs.h.min ?? 0));
        for (const s of rhs.rest) {
          const re = extentsOf(cp, s, params, zimmer, st);
          mx = Math.max(mx, re.mx);
          my = Math.max(my, re.my);
        }
        e = { mx, my };
        break;
      }
      case 'choice': {
        let mx = Number.POSITIVE_INFINITY;
        let my = Number.POSITIVE_INFINITY;
        for (const alt of rhs.alts) {
          const ae = extentsOf(cp, alt.sym, params, zimmer, st);
          mx = Math.min(mx, ae.mx);
          my = Math.min(my, ae.my);
        }
        e = { mx: Number.isFinite(mx) ? mx : 0, my: Number.isFinite(my) ? my : 0 };
        break;
      }
    }
    best = best ? { mx: Math.min(best.mx, e.mx), my: Math.min(best.my, e.my) } : e;
  }
  const res = best as { mx: Mm; my: Mm };
  memo.set(key, res);
  return res;
}

/** Public contract: minimal extents of a pattern symbol (memoised per pattern, symbol, mode). */
export function minExtents(p: UnitPattern, sym: SymbolId, ctx: SlotContext, P: ProfileView): { mx: Mm; my: Mm } {
  return extentsOf(compilePattern(p), sym, unitParams(P), ctx.rooms);
}

/** SizeSpec (metres) → FlexKid (mm); the minimum is raised to the subtree's extent. */
export function flexKid(s: SizeSpec, extent: Mm): FlexKid {
  const min = Math.max(mm(s.min ?? 0), extent);
  const max = s.max !== undefined ? Math.max(min, mm(s.max)) : null;
  const pref = s.pref !== undefined ? Math.min(Math.max(mm(s.pref), min), max ?? Number.POSITIVE_INFINITY) : min;
  return { min, pref, max, rest: s.rest === true, grow: s.grow ?? 1, shrink: s.shrink ?? 1, snapAxis: s.snap === 'axis', w: 1 };
}
