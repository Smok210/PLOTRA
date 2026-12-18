import { isGalleryRecess } from '@/core';
import { ALIGN_NEAR_W, alignEdges } from './align';
import type { Axis, DoorIntent, GRule, ParamKey, ProfileView, Rect, RoomType, SymbolId } from '@/model';
import { roundScore, type WorkCounter, hardCapApplies, roomHardCap } from '@/core';
import { areaMm2, guillotineRemainders, sharedLength } from '@/geom';
import { placementsF } from './anchor';
import { extentsOf, flexKid, type CPattern } from './extents';
import { flexSolve, type FlexKid, type FlexSolution } from './flex';
import { contactLen, looseContact, rectContact, voidArea, type FCtx } from './frame';
import { compileGuard, type GuardEnv } from './guards';
import type { Memo } from './memo';
import type { UnitParams } from './params';
import { freisitzEval, hasCorridorDiele, isLivingArm, roomEval } from './roomCost';
import { WET_TYPES, hasKitchen } from './tags';
import { buildGuillotine, pLeaf, type PNode } from './tree';

export interface Leaf {
  rect: Rect;
  tag: string;
  type: RoomType | null;
}

/** Partial solution of a symbol in a rectangle. */
export interface Part {
  node: PNode;
  /** geometric + structural cost (rooms, flex deviations, rule/choice priors) */
  geom: number;
  /** geom + intent penalty of the contained leaves */
  cost: number;
  leaves: Leaf[];
  key: string;
}

export interface FailInfo {
  ruleId: string;
  message_de: string;
  measured: number;
  required: number;
  count: number;
}

export interface XCtx {
  f: FCtx;
  params: UnitParams;
  P: ProfileView;
  cp: CPattern;
  intents: readonly DoorIntent[];
  work: WorkCounter;
  memo: Memo<Part[]>;
  K: number;
  zimmer: number;
  exhausted: boolean;
  fails: Map<string, FailInfo>;
  /** Muster aus Plan (Dok. 131): Spannen des Musters an den Blättern festhalten */
  planRanges?: boolean;
}

const IPEN_W = 2;
const FLEX_W = 0.25;
/** Muster aus Plan: Kosten je Meter Abweichung von den Maßen des Plans (Dok. 131) */
const PLAN_DEV_W = 4;
const CHOICE_CAP = 12;
/** cost per m² of a void leaf not covered by a notch/shaft (rejected in finalize) */
const VOID_UNCOVERED_W = 50;

function rectKey(r: Rect): string {
  return `${r.x0},${r.y0},${r.x1},${r.y1}`;
}

function guardEnv(x: XCtx, r: Rect): GuardEnv {
  const f = x.f;
  return {
    ctx: f.src,
    box: {
      w: (r.x1 - r.x0) / 1000,
      h: (r.y1 - r.y0) / 1000,
      touches: (s) => (s === 'S' ? r.y0 === f.box.y0 : s === 'N' ? r.y1 === f.box.y1 : s === 'W' ? r.x0 === f.box.x0 : r.x1 === f.box.x1),
      touchesLabel: (k) => {
        if (k === 'ENTRY') return f.entry ? contactLen(r, f.entry) > 0 : false;
        for (const l of f.labels) {
          if (l.kind !== k) continue;
          if (l.side !== null ? contactLen(r, l) > 0 : l.rect ? rectContact(r, l.rect) > 0 : false) return true;
        }
        return false;
      },
    },
    P: {
      m: (key: ParamKey) => {
        const v = x.P.tryGet(key);
        return typeof v === 'number' ? v : Number.NaN;
      },
    },
  };
}

/** Intent penalty: how far the leaves are from realising the contract (guides the beam; final check is exact). */
export function intentPenalty(leaves: readonly Leaf[], x: XCtx): number {
  let pen = 0;
  const by = new Map<string, Leaf[]>();
  for (const l of leaves) {
    if (!l.tag) continue;
    const a = by.get(l.tag);
    if (a) a.push(l);
    else by.set(l.tag, [l]);
  }
  const p = x.params;
  // the same production used twice (choice alternatives) duplicates a room – never valid
  for (const [tag, ls] of by) if (ls.length > 1 && (x.cp.roomTagCount.get(tag) ?? 0) <= 1) pen += 5 * (ls.length - 1);
  for (const it of x.intents) {
    const A = by.get(it.a);
    if (!A) continue;
    if (it.kind === 'entrance') {
      const E = x.f.entry;
      if (!E) continue;
      let best = 0;
      for (const l of A) best = Math.max(best, looseContact(l.rect, E, x.f.voids));
      pen += best <= 0 ? 1.5 : best < p.doorEnt ? (0.75 * (p.doorEnt - best)) / p.doorEnt : 0;
      continue;
    }
    if (it.kind === 'adjShaft') {
      const t = A[0]?.type;
      if (!t || !x.f.shafts.length) continue;
      const wet = WET_TYPES.has(t);
      if (!wet && !hasKitchen(it.a, t)) continue;
      // C-H8 reach is hard downstream (design.shaftMaxDist): steer the beam to orders with the room near a shaft
      let gap = Number.POSITIVE_INFINITY;
      for (const l of A) for (const s of x.f.shafts) gap = Math.min(gap, Math.max(0, s.x0 - l.rect.x1, l.rect.x0 - s.x1) + Math.max(0, s.y0 - l.rect.y1, l.rect.y0 - s.y1));
      const lim = wet ? p.shaftMaxWC : p.shaftMaxSink;
      if (gap > lim) pen += 2 + (gap - lim) / 1000;
      if (!wet) continue;
      let best = 0;
      for (const l of A) for (const s of x.f.shafts) best = Math.max(best, rectContact(l.rect, s));
      pen += best <= 0 ? (it.a === 'b' ? 0.3 : 0.1) : best < p.shaftContact ? 0.1 : 0;
      continue;
    }
    if (it.b === 'EXT' || it.b === 'SHAFT') continue;
    const B = by.get(it.b);
    if (!B) continue;
    const need = it.kind === 'open' ? p.openMin : p.doorInt;
    let best = 0;
    for (const a of A) for (const b of B) best = Math.max(best, sharedLength(a.rect, b.rect));
    pen += best <= 0 ? 1 : best < need ? (0.5 * (need - best)) / need : 0;
  }
  return pen * IPEN_W;
}

function mkPart(node: PNode, geom: number, leaves: Leaf[], key: string, x: XCtx): Part {
  return { node, geom: roundScore(geom), cost: roundScore(geom + intentPenalty(leaves, x)), leaves, key };
}

function fail(x: XCtx, ruleId: string, message_de: string, measured: number, required: number): void {
  const k = `${ruleId}|${message_de}`;
  const e = x.fails.get(k);
  if (e) e.count++;
  else x.fails.set(k, { ruleId, message_de, measured, required, count: 1 });
}

function sortParts(ps: Part[], cap: number): Part[] {
  ps.sort((a, b) => a.cost - b.cost || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const out: Part[] = [];
  const seen = new Set<string>();
  for (const p of ps) {
    if (seen.has(p.key)) continue;
    seen.add(p.key);
    out.push(p);
    if (out.length >= cap) break;
  }
  return out;
}

/** Beam product of child solution lists (k best combinations); pieces are joined to a guillotine subtree. */
function combine(x: XCtx, rect: Rect, lists: readonly Part[][], prefer: Axis, ruleId: string, extra: number): Part[] {
  let acc: { parts: Part[]; geom: number; leaves: Leaf[]; cost: number }[] = (lists[0] as Part[]).map((p) => ({ parts: [p], geom: p.geom, leaves: p.leaves, cost: p.cost }));
  for (let i = 1; i < lists.length; i++) {
    const next: typeof acc = [];
    for (const a of acc) for (const p of lists[i] as Part[]) {
      const leaves = a.leaves.concat(p.leaves);
      const geom = a.geom + p.geom;
      next.push({ parts: [...a.parts, p], geom, leaves, cost: geom + intentPenalty(leaves, x) });
    }
    next.sort((u, v) => u.cost - v.cost || (u.parts.map((q) => q.key).join('|') < v.parts.map((q) => q.key).join('|') ? -1 : 1));
    acc = next.slice(0, x.K);
  }
  return acc.map((a) => {
    const node = buildGuillotine(rect, a.parts.map((p) => p.node), prefer, ruleId);
    return mkPart(node, a.geom + extra, a.leaves, `(${a.parts.map((p) => p.key).join('|')})`, x);
  });
}

function expandRule(x: XCtx, rule: GRule, rect: Rect): Part[] {
  const rhs = rule.rhs;
  const rc = rule.cost ?? 0;
  const f = x.f;
  switch (rhs.kind) {
    case 'room': {
      const partial = (x.cp.roomTagCount.get(rhs.tag) ?? 0) > 1;
      // RFC 017: a FREISITZ leaf (loggia inside the slot) has its own evaluation (B-10), no room rules
      const e = rhs.type === 'FREISITZ'
        ? freisitzEval(rect, f, x.params, { lenient: true })
        : roomEval(rhs.type, rect, f, x.params, { zimmer: x.zimmer, partial, lenient: true, tag: rhs.tag, corridorDiele: hasCorridorDiele(x.intents), ...(x.cp.p.freisitz === 'loggia' && x.cp.p.family === 'LAUBENGANG' ? { deferFacade: true } : {}), ...(isGalleryRecess(x.cp.p.id, rhs.tag) ? { galleryRecess: true } : {}) });
      if (!e.ok) {
        fail(x, e.ruleId, e.message_de, e.measured, e.required);
        return [];
      }
      const leaf = { rect, tag: rhs.tag, type: rhs.type };
      return [mkPart(pLeaf(rect, rhs.tag, rhs.type, rule.id), e.cost + rc, [leaf], `${rhs.tag}@${rectKey(rect)}`, x)];
    }
    case 'void': {
      const a = areaMm2(rect);
      const va = voidArea(rect, f.voids);
      if (a <= 0 || va * 2 < a) return [];
      // finalize rejects a void leaf beyond the notch/shaft: the uncovered part costs (per m²), so the beam keeps the
      // size variant whose cut lies on the notch edge (withVoidSnaps)
      return [mkPart(pLeaf(rect, '', null, rule.id), rc + VOID_UNCOVERED_W * ((a - va) / 1e6), [], `void@${rectKey(rect)}`, x)];
    }
    case 'choice': {
      const out: Part[] = [];
      for (const alt of rhs.alts) {
        for (const p of expand(x, alt.sym, rect)) out.push({ ...p, geom: roundScore(p.geom + alt.prior + rc), cost: roundScore(p.cost + alt.prior + rc) });
      }
      return sortParts(out, Math.min(CHOICE_CAP, x.K * Math.max(1, rhs.alts.length)));
    }
    case 'split': {
      if (rhs.children.length === 1) {
        // pass-through (alias / guarded remainder): keep all alternatives of the child (no truncation)
        return expand(x, (rhs.children[0] as { sym: SymbolId }).sym, rect).map((p) => ({ ...p, geom: roundScore(p.geom + rc), cost: roundScore(p.cost + rc) }));
      }
      const axis: Axis = rhs.axis === 'along' ? 'x' : 'y';
      const L = axis === 'x' ? rect.x1 - rect.x0 : rect.y1 - rect.y0;
      const lo = axis === 'x' ? rect.x0 : rect.y0;
      const ph = f.phase[axis];
      const ap = f.axisPos[axis].map((p) => p - ph);
      const out: Part[] = [];
      const orders = rhs.order === 'mirrorable' ? [false, true] : [false];
      for (const rev of orders) {
        const outO: Part[] = [];
        const cs = rev ? [...rhs.children].reverse() : rhs.children;
        const cross = axis === 'x' ? rect.y1 - rect.y0 : rect.x1 - rect.x0;
        const kids = cs.map((c) => {
          const e = extentsOf(x.cp, c.sym, x.params, x.zimmer);
          const k = flexKid(c.size, axis === 'x' ? e.mx : e.my);
          // a direct room child knows its cross extent: its minimum area becomes a minimum length (B2)
          const t = leafTypeOf(x.cp, c.sym);
          const tg = leafTagOf(x.cp, c.sym);
          // Muster aus einem Plan (Dok. 131): ein Stück eines Raums aus mehreren Stücken trägt nicht dessen ganze Mindestfläche
          // (Lang15 Whg. 1: Dielenstück neben der Kerbe 1,5 m breit – 2,25 m Mindestlänge passten nicht mehr)
          const multi = (x.cp.roomTagCount.get(tg ?? '') ?? 0) > 1;
          if (t && cross > x.params.wall && !isLivingArm(t, tg ?? undefined, multi) && !(x.planRanges && multi)) {
            const rp = x.params.room(t, x.zimmer);
            const need = Math.ceil((rp.minA / (cross - x.params.wall) + x.params.wall) / 125) * 125;
            if (need > k.min && (k.max === null || need <= k.max)) {
              k.min = need;
              if (k.pref < need) k.pref = need;
            }
            // NUTZER 05.11.2026: an Aufenthaltsraum never exceeds ROOM_OVER_HARD_FACTOR × its plausibility cap – the
            // hard area becomes a maximum length of the child, so the flex solver gives the surplus of a large slot to
            // the other children (before: the rest child took it – Zimmer 31 m², Schlafen 37 m² on the bench)
            if (hardCapApplies(t)) {
              const hard = roomHardCap(rp.capA + ((tg ?? '').includes('+') ? 8e6 : 0), t);
              let maxLen = Math.floor((hard / (cross - x.params.wall) + x.params.wall) / 125) * 125;
              // Muster aus einem Plan (Dok. 131, „Muster gilt“): der Raum darf so groß bleiben wie im Plan (Riegel Whg. 2:
              // Schlafen 4,25 m breit im Plan, die Kappung ließ 3,75 m)
              if (x.planRanges) maxLen = Math.max(maxLen, k.pref);
              if (maxLen >= k.min) k.max = k.max === null ? maxLen : Math.min(k.max, maxLen);
            }
          }
          return k;
        });
        // Phase C (4 Zi at core notches): a notch/shaft void that covers an END of the band across (most of) its cross
        // extent makes the room there shorter by the void depth – its sizes are measured on the usable length, so the
        // end child is also tried with min/pref/max extended by the void depth (G1/G2/G4 end units: the landing notch
        // in the night band left the first Zimmer 1,58 m wide). The plain solutions stay (variants, not a replacement).
        const sols: FlexSolution[] = flexSolve(kids, L, ap, lo - ph);
        const seenSol = new Set(sols.map((q) => q.sizes.join(',')));
        for (const [end, t] of endVoidDepths(f, rect, axis)) {
          const i = end === 'lo' ? 0 : kids.length - 1;
          const k0 = kids[i] as FlexKid;
          // a fixed pattern size (min = max) is not extended (Nutzer 04.11.2026: the fixed Mittelzone of Z2-3Zi-KERBE-d
          // grew by the notch depth in the inner units – Diele widths differed from unit to unit)
          if (k0.max !== null && k0.min === k0.max) continue;
          const ext = kids.map((k, j) => (j === i ? { ...k0, min: k0.min + t, pref: k0.pref + t, max: k0.max === null ? null : k0.max + t } : k));
          for (const q of flexSolve(ext, L, ap, lo - ph)) {
            const key = q.sizes.join(',');
            if (seenSol.has(key)) continue;
            seenSol.add(key);
            sols.push({ sizes: q.sizes, cost: q.cost + NOTCH_EXT_COST });
          }
        }
        // neighbour wall lines (align.ts) snap in a pass of their own: the nearest void edge must not hide them
        const snapped = withVoidSnaps(sols, kids, lo, voidEdges(f, rect, axis));
        const aligned = withVoidSnaps(snapped, kids, lo, alignEdges(f.align, rect, axis), ALIGN_SNAP_REACH);
        for (const [si, sol] of aligned.entries()) {
          // a variant snapped onto a neighbour line is credited with the near-miss cost it saves (evaluate charges
          // ALIGN_NEAR_W), so that the beam keeps it until the final evaluation
          const credit = si >= snapped.length ? ALIGN_NEAR_W : 0;
          const rects: Rect[] = [];
          let p = lo;
          for (const s of sol.sizes) {
            rects.push(axis === 'x' ? { x0: p, y0: rect.y0, x1: p + s, y1: rect.y1 } : { x0: rect.x0, y0: p, x1: rect.x1, y1: p + s });
            p += s;
          }
          const lists: Part[][] = [];
          let ok = true;
          for (let i = 0; i < cs.length; i++) {
            const l = expand(x, (cs[i] as { sym: SymbolId }).sym, rects[i] as Rect);
            if (!l.length) {
              ok = false;
              break;
            }
            // a room leaf of fixed size (min = max) keeps that size in polish (PNode lock)
            const k = kids[i] as FlexKid;
            const size = sol.sizes[i] as number;
            const ll = k.max !== null && k.min === k.max ? l.map((q) => ({ ...q, node: lockNode(q.node, axis, size) })) : l;
            // Muster aus einem Plan (Dok. 131): die Spanne des Musters gilt auch nach dem Flex-Löser – Polish und Reparatur
            // dürfen die Zone nicht unter ihr Minimum schieben (Winkel Whg. 5: Mittelzone 2,0 → 1,625 m bei min 1,875 m)
            lists.push(x.planRanges ? ll.map((q) => ({ ...q, node: rangeNode(q.node, axis, size, [k.min, k.max ?? Number.POSITIVE_INFINITY]) })) : ll);
          }
          if (!ok) continue;
          // Muster aus einem Plan (Dok. 131): jede Abweichung von den Maßen des Plans kostet linear – sonst gewinnen die
          // weichen Raumkosten (Übergröße, Fläche) gegen das Muster (Riegel Whg. 2: Schlafen 4,0 statt 4,25 m)
          let planDev = 0;
          if (x.planRanges) for (let i = 0; i < kids.length; i++) planDev += Math.abs((sol.sizes[i] as number) - (kids[i] as FlexKid).pref);
          for (const part of combine(x, rect, lists, axis, rule.id, sol.cost * FLEX_W + (planDev / 1000) * PLAN_DEV_W + rc - credit)) outO.push(part);
        }
        // keep the best per order (beam diversity: mirrored alternatives must survive for the parent's intents)
        out.push(...sortParts(outO, x.K));
      }
      return sortParts(out, x.K * orders.length);
    }
    case 'anchor': {
      const e = extentsOf(x.cp, rhs.sym, x.params, x.zimmer);
      const w = flexKid(rhs.w, e.mx);
      const h = flexKid(rhs.h, e.my);
      const out: Part[] = [];
      for (const pl of placementsF(rhs.to, rect, f, x.params, w, h)) {
        const rems = guillotineRemainders(rect, pl.rect, pl.side)[0];
        if (!rems || rems.rects.length !== rhs.rest.length) continue;
        const lists: Part[][] = [];
        const a = expand(x, rhs.sym, pl.rect);
        if (!a.length) continue;
        lists.push(a);
        let ok = true;
        for (let i = 0; i < rhs.rest.length; i++) {
          const l = expand(x, rhs.rest[i] as SymbolId, rems.rects[i] as Rect);
          if (!l.length) {
            ok = false;
            break;
          }
          lists.push(l);
        }
        if (!ok) continue;
        const prefer: Axis = pl.side === 'S' || pl.side === 'N' ? 'y' : 'x';
        out.push(...sortParts(combine(x, rect, lists, prefer, rule.id, rc), 2));
      }
      return sortParts(out, 2 * x.K);
    }
  }
}

/** Gibt jedem Raumblatt, das die ganze Größe des Kinds längs `axis` einnimmt, die Spanne des Musters; eine innere Spanne bleibt. */
function rangeNode(n: PNode, axis: Axis, size: number, span: [number, number]): PNode {
  if (n.k === 'leaf') {
    const ext = axis === 'x' ? n.rect.x1 - n.rect.x0 : n.rect.y1 - n.rect.y0;
    if (!n.tag || ext !== size || n.range?.[axis]) return n;
    const lo = Math.min(span[0], size);
    const hi = Math.max(span[1], size);
    return { ...n, range: { ...n.range, [axis]: [lo, hi] } };
  }
  return { ...n, lo: rangeNode(n.lo, axis, size, span), hi: rangeNode(n.hi, axis, size, span) };
}

/** Locks every room leaf of a fixed-size child that spans the child's full size along `axis` (polish keeps it). */
function lockNode(n: PNode, axis: Axis, size: number): PNode {
  if (n.k === 'leaf') {
    const ext = axis === 'x' ? n.rect.x1 - n.rect.x0 : n.rect.y1 - n.rect.y0;
    return n.tag && ext === size ? { ...n, lock: { axis, size } } : n;
  }
  return { ...n, lo: lockNode(n.lo, axis, size), hi: lockNode(n.hi, axis, size) };
}

/** Room type of a symbol that is a plain room leaf (exactly one 'room' production), else null. */
function leafTagOf(cp: CPattern, sym: SymbolId): string | null {
  const rs = cp.rulesBy.get(sym);
  if (!rs || rs.length !== 1) return null;
  const r = (rs[0] as GRule).rhs;
  return r.kind === 'room' ? r.tag : null;
}

function leafTypeOf(cp: CPattern, sym: SymbolId): RoomType | null {
  const rs = cp.rulesBy.get(sym);
  if (!rs || rs.length !== 1) return null;
  const r = (rs[0] as GRule).rhs;
  return r.kind === 'room' ? r.type : null;
}

/** solver cost of a notch-extended size variant (prefers the plain solution when both fit) */
const NOTCH_EXT_COST = 0.02;
/** a void counts as an end notch of a band when it covers at least this share of the band's cross extent */
const NOTCH_COVER = 0.5;

/**
 * Depth (along `axis`) of voids at the low / high end of a band that cover ≥ NOTCH_COVER of its cross extent
 * (core notch, landing, interior shaft at a band end). At most one value per end (the deepest), on the 125 grid.
 */
function endVoidDepths(f: FCtx, r: Rect, axis: Axis): ['lo' | 'hi', number][] {
  const lo = axis === 'x' ? r.x0 : r.y0;
  const hi = axis === 'x' ? r.x1 : r.y1;
  const c0 = axis === 'x' ? r.y0 : r.x0;
  const c1 = axis === 'x' ? r.y1 : r.x1;
  let tLo = 0;
  let tHi = 0;
  for (const v of f.voids) {
    const v0 = axis === 'x' ? v.x0 : v.y0;
    const v1 = axis === 'x' ? v.x1 : v.y1;
    const w0 = axis === 'x' ? v.y0 : v.x0;
    const w1 = axis === 'x' ? v.y1 : v.x1;
    const cover = Math.min(c1, w1) - Math.max(c0, w0);
    if (cover < NOTCH_COVER * (c1 - c0)) continue;
    if (v0 <= lo && v1 > lo && v1 < hi) tLo = Math.max(tLo, v1 - lo);
    if (v1 >= hi && v0 < hi && v0 > lo) tHi = Math.max(tHi, hi - v0);
  }
  const g = (t: number) => Math.ceil(t / 125) * 125;
  const out: ['lo' | 'hi', number][] = [];
  if (tLo > 0) out.push(['lo', g(tLo)]);
  if (tHi > 0) out.push(['hi', g(tHi)]);
  return out;
}

/** Void edges (perpendicular to `axis`) crossing the rectangle – cut lines are attracted to them (no slivers). */
function voidEdges(f: FCtx, r: Rect, axis: Axis): number[] {
  const out: number[] = [];
  for (const v of f.voids) {
    const crosses = axis === 'x' ? v.y0 < r.y1 && v.y1 > r.y0 : v.x0 < r.x1 && v.x1 > r.x0;
    if (!crosses) continue;
    for (const e of axis === 'x' ? [v.x0, v.x1] : [v.y0, v.y1]) if (e > (axis === 'x' ? r.x0 : r.y0) && e < (axis === 'x' ? r.x1 : r.y1)) out.push(e);
  }
  return out;
}

/** Adds size variants whose inner boundaries lie exactly on nearby void edges (≤ 750 mm away). */
/** Neighbour wall lines (align.ts): every line within this reach of a cut is tried (not only the nearest one). */
const ALIGN_SNAP_REACH = 1000;

/**
 * Size variants whose cuts lie on `edges`: per cut the nearest edge within 750 mm, or – with `reach` – every edge
 * within reach (neighbour lines: a nearer unrelated line must not hide the one the neighbour continues).
 */
function withVoidSnaps(sols: FlexSolution[], kids: readonly FlexKid[], lo: number, edges: readonly number[], reach?: number): FlexSolution[] {
  if (!edges.length || !sols.length) return sols;
  const out = [...sols];
  const seen = new Set(sols.map((s) => s.sizes.join(',')));
  for (const sol of sols) {
    let p = lo;
    for (let i = 0; i < sol.sizes.length - 1; i++) {
      p += sol.sizes[i] as number;
      let best: number | null = null;
      for (const e of edges) if (e !== p && Math.abs(e - p) <= 750 && (best === null || Math.abs(e - p) < Math.abs(best - p))) best = e;
      const targets = reach === undefined ? (best === null ? [] : [best]) : edges.filter((e) => e !== p && Math.abs(e - p) <= reach);
      for (const t of targets) {
        const d = t - p;
        const z = [...sol.sizes];
        z[i] = (z[i] as number) + d;
        z[i + 1] = (z[i + 1] as number) - d;
        const ki = kids[i] as FlexKid;
        const kj = kids[i + 1] as FlexKid;
        if ((z[i] as number) < ki.min || (z[i + 1] as number) < kj.min) continue;
        // a fixed or bounded size stays within its maximum (the Flur of flurOver must not snap to a notch edge)
        if ((ki.max !== null && (z[i] as number) > ki.max) || (kj.max !== null && (z[i + 1] as number) > kj.max)) continue;
        const key = z.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ sizes: z, cost: sol.cost + 0.01 });
      }
    }
  }
  return out;
}

/** Expands a symbol in a rectangle: ≤ K partial solutions (memoised per pattern, symbol and rectangle). */
export function expand(x: XCtx, sym: SymbolId, rect: Rect): Part[] {
  const key = `${sym}|${rectKey(rect)}`;
  const hit = x.memo.get(key);
  if (hit) return hit;
  if (!x.work.spend()) {
    x.exhausted = true;
    return [];
  }
  const rules = x.cp.rulesBy.get(sym) ?? [];
  let out: Part[] = [];
  for (const r of rules) {
    if (r.guard && !compileGuard(r.guard)(guardEnv(x, rect))) continue;
    for (const p of expandRule(x, r, rect)) out.push(p);
  }
  const cap = rules.length > 1 || rules[0]?.rhs.kind === 'choice' ? CHOICE_CAP : 2 * x.K;
  out = sortParts(out, cap);
  x.memo.set(key, out);
  return out;
}

/** Guard environment for pattern `requires` (whole slot box). */
export function slotGuardEnv(x: XCtx): GuardEnv {
  return guardEnv(x, x.f.box);
}
