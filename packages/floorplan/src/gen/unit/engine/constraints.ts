import { isGalleryRecess, SHAFT_HOST } from '@/core';
import { GRID_MM } from '@/model';
import type { ContactGroup, CutVar, DoorIntent, GuillotineTree, LinearConstraint, Mm, ParamKey, ProfileView, Rect, RoomType, RuleId, SlotContext } from '@/model';
import { contactLen, frameOf, type FCtx, type FLabel } from './frame';
import { unitParams, windowNeed, type UnitParams } from './params';
import { insets, isHabitableRoom } from './roomCost';
import { entryContact, maxShared, ownShaftBath, shaftRule } from './intents';
import { NIGHT_TYPES, NON_LEAF_TYPES, typeOfTag } from './tags';
import { ev, leafRect, topoFromModel, type EdgeExpr, type TNode, type Topo } from './tree';

/** Linear form Σ co·vals[idx] + k ≥ 0 (index-based twin of LinearConstraint for the hot path). */
export interface FastCon {
  idx: number[];
  co: number[];
  k: number;
  hard: boolean;
  group: ContactGroup;
  src: LinearConstraint;
}

interface Lin {
  co: Map<number, number>;
  c: number;
}

const lin = (): Lin => ({ co: new Map(), c: 0 });
function addE(l: Lin, e: EdgeExpr, s: number): void {
  if (e.v < 0) l.c += s * e.c;
  else l.co.set(e.v, (l.co.get(e.v) ?? 0) + s);
}

const MIN_PIECE = 250; // non-main pieces of L-rooms / pieces beside a shaft (ANNAHME BKG-H)

export interface ConstraintSet {
  cons: LinearConstraint[];
  fast: FastCon[];
}

/**
 * Builds all linear contact constraints of a fixed guillotine topology (architektur-generator §4.10). The second
 * axis is held at the current values (area, window need linearised at `vals`).
 */
export function buildConstraintsT(
  topo: Topo,
  vals: readonly number[],
  intents: readonly DoorIntent[],
  f: FCtx,
  params: UnitParams,
  zimmer: number,
  nonRoomTags: ReadonlySet<string>,
  ownShaft = false,
  patternId = '',
): ConstraintSet {
  const cons: LinearConstraint[] = [];
  const fast: FastCon[] = [];
  let n = 0;
  const push = (l: Lin, rhs: number, group: ContactGroup, ruleId: RuleId, tags: string[], paramKey?: ParamKey): void => {
    const coeffs: Record<string, number> = {};
    const idx: number[] = [];
    const co: number[] = [];
    for (const [i, v] of [...l.co.entries()].sort((a, b) => a[0] - b[0])) {
      if (v === 0) continue;
      coeffs[(topo.cuts[i] as { id: string }).id] = v;
      idx.push(i);
      co.push(v);
    }
    const lc: LinearConstraint = { id: `${group}:${tags.join('/')}:${n++}`, group, ruleId, coeffs, constant: l.c, rhs, hard: true, tags };
    if (paramKey) lc.paramKey = paramKey;
    cons.push(lc);
    fast.push({ idx, co, k: l.c - rhs, hard: true, group, src: lc });
  };
  const diff = (hiE: EdgeExpr, loE: EdgeExpr): Lin => {
    const l = lin();
    addE(l, hiE, 1);
    addE(l, loE, -1);
    return l;
  };
  const constE = (c: Mm): EdgeExpr => ({ v: -1, c });
  const infeasible = (group: ContactGroup, ruleId: RuleId, need: number, tags: string[], paramKey?: ParamKey): void => push(lin(), need, group, ruleId, tags, paramKey);
  const eq = (a: EdgeExpr, b: EdgeExpr, group: ContactGroup, ruleId: RuleId, tags: string[]): void => {
    if (a.v === b.v && a.v >= 0) return;
    if (a.v < 0 && b.v < 0) return;
    push(diff(a, b), 0, group, ruleId, tags);
    push(diff(b, a), 0, group, ruleId, tags);
  };

  // ---------- rooms ----------
  const byTag = new Map<string, number[]>();
  for (const l of topo.leaves) {
    const nd = topo.nodes[l] as TNode;
    if (!nd.tag || !nd.type) {
      const e = topo.edges[l] as EdgeExpr[];
      push(diff(e[2] as EdgeExpr, e[0] as EdgeExpr), 125, 'minWidth', 'B2-MINWIDTH', ['']);
      push(diff(e[3] as EdgeExpr, e[1] as EdgeExpr), 125, 'minWidth', 'B2-MINWIDTH', ['']);
      continue;
    }
    const arr = byTag.get(nd.tag) ?? [];
    arr.push(l);
    byTag.set(nd.tag, arr);
  }
  const rectOf = (l: number): Rect => leafRect(topo, l, vals);
  const area = (r: Rect): number => Math.max(0, (r.x1 - r.x0 - params.wall) * (r.y1 - r.y0 - params.wall));
  const typeOfTagT = new Map<string, RoomType>();
  // RFC 017: the sides of the loggia leaves as facade pieces seen from the neighbouring rooms (as shaftSides)
  const loggiaLabels: FLabel[] = [];
  const loggiaRects: Rect[] = [];
  for (const [, ls] of byTag) {
    if ((topo.nodes[ls[0] as number] as TNode).type !== 'FREISITZ') continue;
    for (const l of ls) {
      loggiaLabels.push(...loggiaSides(rectOf(l)));
      loggiaRects.push(rectOf(l));
    }
  }
  for (const [tag, ls] of [...byTag.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const type = (topo.nodes[ls[0] as number] as TNode).type as RoomType;
    typeOfTagT.set(tag, type);
    if (type === 'FREISITZ') continue;
    const rp = params.room(type, zimmer);
    let main = ls[0] as number;
    for (const l of ls) if (area(rectOf(l)) > area(rectOf(main))) main = l;
    for (const l of ls) {
      const e = topo.edges[l] as EdgeExpr[];
      const r = rectOf(l);
      // RFC 017: a side on a loggia wall is inset like an outer wall (roomCost.sideInset)
      const ins = insets(r, f, params, loggiaRects);
      push(diff(e[2] as EdgeExpr, e[0] as EdgeExpr), l === main ? rp.minW + ins.x : MIN_PIECE, 'minWidth', 'B2-MINWIDTH', [tag], 'design.rooms');
      push(diff(e[3] as EdgeExpr, e[1] as EdgeExpr), l === main ? rp.minW + ins.y : MIN_PIECE, 'minWidth', 'B2-MINWIDTH', [tag], 'design.rooms');
      if (l !== main) continue;
      if (ls.length === 1 && rp.minA > 0) {
        const w = r.x1 - r.x0 - params.wall;
        const h = r.y1 - r.y0 - params.wall;
        const xVar = (e[0] as EdgeExpr).v >= 0 || (e[2] as EdgeExpr).v >= 0;
        if (xVar && h > 0) push(diff(e[2] as EdgeExpr, e[0] as EdgeExpr), Math.ceil(rp.minA / h) + params.wall, 'minArea', 'B2-MINAREA', [tag], 'design.rooms');
        else if (w > 0) push(diff(e[3] as EdgeExpr, e[1] as EdgeExpr), Math.ceil(rp.minA / w) + params.wall, 'minArea', 'B2-MINAREA', [tag], 'design.rooms');
      }
      if (type === 'DIELE') {
        const [s, lg] = params.dieleFree;
        const wide = r.x1 - r.x0 >= r.y1 - r.y0;
        push(diff(e[2] as EdgeExpr, e[0] as EdgeExpr), (wide ? lg : s) + params.wall, 'dieleFree', 'B2-MINWIDTH', [tag], 'design.diele');
        push(diff(e[3] as EdgeExpr, e[1] as EdgeExpr), (wide ? s : lg) + params.wall, 'dieleFree', 'B2-MINWIDTH', [tag], 'design.diele');
      }
    }
    // facade window (habitable): Σ facade overlap ≥ need(area) – linearised at the current geometry
    // Wohnhalle: the hall 'e' is lit through the open Wohnen (roomCost) – no window constraint of its own
    if (isHabitableRoom(type, tag, params, zimmer) && !(type === 'ESSEN' && tag === 'e')) {
      // RFC 023 R7: a room behind a recess of the gallery (Luftraum) may have its window on the gallery side
      const night = NIGHT_TYPES.has(type) && !isGalleryRecess(patternId, tag);
      const sum = lin();
      let any = false;
      let anyGallery = false;
      let totalArea = 0;
      for (const l of ls) totalArea += area(rectOf(l));
      for (const l of ls) {
        const r = rectOf(l);
        const e = topo.edges[l] as EdgeExpr[];
        // RFC 017: a wall onto a loggia leaf of the unit is a facade of the room (window into the open loggia)
        for (const F of [...f.facades, ...loggiaLabels]) {
          const c = contactLen(r, F);
          if (c <= 0) continue;
          if (night && F.gallery) {
            anyGallery = true;
            continue;
          }
          any = true;
          const horiz = F.side === 'S' || F.side === 'N';
          const loE = (horiz ? e[0] : e[1]) as EdgeExpr;
          const hiE = (horiz ? e[2] : e[3]) as EdgeExpr;
          const loV = horiz ? r.x0 : r.y0;
          const hiV = horiz ? r.x1 : r.y1;
          addE(sum, hiV <= F.hi ? hiE : constE(F.hi), 1);
          addE(sum, loV >= F.lo ? loE : constE(F.lo), -1);
        }
      }
      const need = windowNeed(params, totalArea);
      if (any) push(sum, need, 'facadeWindow', 'LBO-FENSTER', [tag], 'law.window.ratio');
      else if (anyGallery) infeasible('gallery', 'C-H7', need, [tag], 'design.typologies');
      else infeasible('facadeWindow', 'LBO-AUFENTHALT-FASSADE', need, [tag], 'law.window.ratio');
    }
  }

  // ---------- intents ----------
  const leavesOf = (tag: string): number[] => byTag.get(tag) ?? [];
  // Schacht im Bad (Zweig dielen, 16.11.2026): a shaft inside the slot (not on its edge – the wet-led plan moves one into
  // the bath, gen/floor planShaftsAtWet) that a Tageslichtbad misses by at most one grid step while the rest stands in a
  // room that cannot host it (Diele, Flur, living/bed room; core.SHAFT_HOST) is pulled completely into the bath. Without
  // the pull the search shifted the Mittelzone of Z2-3Zi-TIEF-a by a cut step around the moved shaft, the shaft stood
  // half in the Diele (core.shaftSeated fails in gen/pipeline movedShaftsUsed), and in Leipziger 1 B3 the zone search
  // with a 12,9-m² Diele won. Narrow on purpose – applied to every Bad/WC or to shafts further beside the bath it moved
  // shafts in G1/G2/G11 (other layouts, left to the cost terms). Only one room can pull a shaft: a WC or an inner bath
  // never does, and of two Tageslichtbäder within one grid step of the same shaft the larger overlap (tie: smaller tag)
  // wins – two enclosures of one shaft would contradict each other and the derivation would fail silently.
  // Linearised at the current geometry like the other contact constraints.
  const overhang = (r: Rect, sh: Rect): number =>
    Math.max(0, r.x0 - sh.x0) + Math.max(0, sh.x1 - r.x1) + Math.max(0, r.y0 - sh.y0) + Math.max(0, sh.y1 - r.y1);
  const seatInteriorShaft = (wetLeaves: readonly number[], tag: string): void => {
    for (const sh of f.shafts) {
      if (sh.x0 <= f.box.x0 || sh.y0 <= f.box.y0 || sh.x1 >= f.box.x1 || sh.y1 >= f.box.y1) continue;
      const ov = (r: Rect): number => Math.max(0, Math.min(r.x1, sh.x1) - Math.max(r.x0, sh.x0)) * Math.max(0, Math.min(r.y1, sh.y1) - Math.max(r.y0, sh.y0));
      const host = wetLeaves.find((l) => ov(rectOf(l)) > 0);
      if (host === undefined || overhang(rectOf(host), sh) > GRID_MM) continue;
      const mine = ov(rectOf(host));
      let foreign = false;
      let rival = false;
      for (const [t, ls] of byTag) {
        if (t === tag) continue;
        const ty = typeOfTagT.get(t);
        if (ty === 'BAD' || ty === 'WC') {
          if (!ownShaftBath(ty, ls.map(rectOf), f, params)) continue;
          for (const l of ls) {
            const o = ov(rectOf(l));
            if (o > 0 && overhang(rectOf(l), sh) <= GRID_MM && (o > mine || (o === mine && t < tag))) rival = true;
          }
          continue;
        }
        if (!ty || SHAFT_HOST({ type: ty, tag: t })) continue;
        if (ls.some((l) => ov(rectOf(l)) > 0)) foreign = true;
      }
      if (!foreign || rival) continue;
      const e = topo.edges[host] as EdgeExpr[];
      push(diff(constE(sh.x0), e[0] as EdgeExpr), 0, 'shaft', 'C-H8', [tag]);
      push(diff(constE(sh.y0), e[1] as EdgeExpr), 0, 'shaft', 'C-H8', [tag]);
      push(diff(e[2] as EdgeExpr, constE(sh.x1)), 0, 'shaft', 'C-H8', [tag]);
      push(diff(e[3] as EdgeExpr, constE(sh.y1)), 0, 'shaft', 'C-H8', [tag]);
    }
  };
  for (const it of intents) {
    if (it.kind === 'entrance') {
      const E = f.entry;
      const ls = leavesOf(it.a);
      if (!E || !E.side) continue;
      let best: { l: number; c: number } | null = null;
      for (const l of ls) {
        const c = contactLen(rectOf(l), E);
        if (c > 0 && (!best || c > best.c)) best = { l, c };
      }
      if (!best) {
        infeasible('entrance', 'C-H1', params.doorEnt, [it.a], 'design.doorClear');
        continue;
      }
      if (best.c < params.doorEnt && entryContact(ls.map(rectOf), f) >= params.doorEnt) continue;
      contactCons(best.l, E, params.doorEnt, 'entrance', 'C-H1', [it.a]);
      continue;
    }
    if (it.kind === 'adjShaft') {
      const type = typeOfTagT.get(it.a);
      if (!type || !f.shafts.length) continue;
      const rule = shaftRule(it.a, type, params);
      if (!rule) continue;
      if (rule.kind === 'dist') {
        // C-H8 reach (design.shaftMaxDist): gap(room, nearest shaft) ≤ max, linearised at the current geometry
        let best: { l: number; s: Rect; g: number } | null = null;
        for (const l of leavesOf(it.a)) {
          const r = rectOf(l);
          for (const sh of f.shafts) {
            const g = Math.max(0, sh.x0 - r.x1, r.x0 - sh.x1) + Math.max(0, sh.y0 - r.y1, r.y0 - sh.y1);
            if (!best || g < best.g) best = { l, s: sh, g };
          }
        }
        if (best && best.g === 0 && ownShaftBath(type, leavesOf(it.a).map(rectOf), f, params)) {
          seatInteriorShaft(leavesOf(it.a), it.a);
          continue;
        }
        if (!best || best.g === 0) continue;
        // Nutzer 03.11.2026 („Schächte vernachlässigen oder schwächer gewichten“): beyond the reach the room gets a shaft of
        // its own (pipeline addOwnWetShafts) – the reach is a cost (derive.ts shaftFar), no hard pull in the repair
        if (best.g > rule.max) continue;
        // second attempt of finalize (ownShaft): a Tageslichtbad beyond the reach waits for a shaft of its own
        // (intents.ts ownShaftBath) – no pull to the slot's shaft
        if (ownShaft && best.g > rule.max && ownShaftBath(type, leavesOf(it.a).map(rectOf), f, params)) continue;
        const r = rectOf(best.l);
        const e = topo.edges[best.l] as EdgeExpr[];
        const sh = best.s;
        const l = lin();
        // −gap ≥ −max with gap = Σ active axis gaps (each linear in one room edge)
        if (r.x1 <= sh.x0 && sh.x0 - r.x1 > 0) { addE(l, e[2] as EdgeExpr, 1); l.c -= sh.x0; }
        else if (r.x0 >= sh.x1 && r.x0 - sh.x1 > 0) { addE(l, e[0] as EdgeExpr, -1); l.c += sh.x1; }
        if (r.y1 <= sh.y0 && sh.y0 - r.y1 > 0) { addE(l, e[3] as EdgeExpr, 1); l.c -= sh.y0; }
        else if (r.y0 >= sh.y1 && r.y0 - sh.y1 > 0) { addE(l, e[1] as EdgeExpr, -1); l.c += sh.y1; }
        push(l, -rule.max, 'shaft', 'C-H8', [it.a], 'design.shaftMaxDist');
        continue;
      }
      let best: { l: number; F: FLabel; c: number } | null = null;
      for (const l of leavesOf(it.a)) {
        const r = rectOf(l);
        for (const s of f.shafts) for (const F of shaftSides(s)) {
          const c = contactLen(r, F);
          if (c > 0 && (!best || c > best.c)) best = { l, F, c };
        }
      }
      if (!best) {
        infeasible('shaft', 'C-H8', params.shaftContact, [it.a], 'design.shaftMaxDist');
        continue;
      }
      contactCons(best.l, best.F, params.shaftContact, 'shaft', 'C-H8', [it.a]);
      continue;
    }
    if (it.b === 'EXT' || it.b === 'SHAFT' || nonRoomTags.has(it.a) || nonRoomTags.has(it.b)) continue;
    const la = leavesOf(it.a);
    const lb = leavesOf(it.b);
    const group: ContactGroup = it.kind === 'open' ? 'open' : 'door';
    const ruleId: RuleId = it.kind === 'open' ? 'C-H5' : 'C-H3';
    const need = it.kind === 'open' ? params.openMin : params.doorInt;
    let best: { a: number; b: number; s: number; same: boolean; ax: 'x' | 'y'; ea: EdgeExpr; eb: EdgeExpr } | null = null;
    for (const a of la) for (const b of lb) {
      const A = topo.edges[a] as EdgeExpr[];
      const B = topo.edges[b] as EdgeExpr[];
      const ra = rectOf(a);
      const rb = rectOf(b);
      const pairs: [EdgeExpr, EdgeExpr, 'x' | 'y', number][] = [
        [A[2] as EdgeExpr, B[0] as EdgeExpr, 'x', Math.min(ra.y1, rb.y1) - Math.max(ra.y0, rb.y0)],
        [B[2] as EdgeExpr, A[0] as EdgeExpr, 'x', Math.min(ra.y1, rb.y1) - Math.max(ra.y0, rb.y0)],
        [A[3] as EdgeExpr, B[1] as EdgeExpr, 'y', Math.min(ra.x1, rb.x1) - Math.max(ra.x0, rb.x0)],
        [B[3] as EdgeExpr, A[1] as EdgeExpr, 'y', Math.min(ra.x1, rb.x1) - Math.max(ra.x0, rb.x0)],
      ];
      for (const [e1, e2, ax, ov] of pairs) {
        if (ev(e1, vals) !== ev(e2, vals) || ov <= 0) continue;
        const same = e1.v === e2.v;
        const score = ov + (same ? 1e6 : 0);
        if (!best || score > best.s + (best.same ? 1e6 : 0)) best = { a, b, s: ov, same, ax, ea: e1, eb: e2 };
      }
    }
    if (!best) {
      infeasible(group, ruleId, need, [it.a, it.b], 'design.doorClear');
      continue;
    }
    // pieces of carved rooms: if the merged common wall already suffices but no single leaf pair does, the
    // topology is kept as is (polish re-checks every move exactly)
    if (best.s < need && maxShared(la.map(rectOf), lb.map(rectOf)) >= need) continue;
    if (!best.same) eq(best.ea, best.eb, group, ruleId, [it.a, it.b]);
    const A = topo.edges[best.a] as EdgeExpr[];
    const B = topo.edges[best.b] as EdgeExpr[];
    // along the shared edge: overlap of the perpendicular intervals ≥ need (4 inequalities)
    const [loA, hiA, loB, hiB] = best.ax === 'x' ? [A[1], A[3], B[1], B[3]] : [A[0], A[2], B[0], B[2]];
    for (const [h, l] of [
      [hiA, loA],
      [hiA, loB],
      [hiB, loA],
      [hiB, loB],
    ] as [EdgeExpr, EdgeExpr][]) push(diff(h, l), need, group, ruleId, [it.a, it.b], 'design.doorClear');
  }
  // RFC 014 (U3a) EV-PASSAGE: the walkable pieces of one Diele/Flur are joined by a common edge of at least the clear
  // passage width + one inner wall (G5 Punkthaus: Diele and Dielenarm met over 0,25 m between WC and Abstellraum).
  // Spanning tree over the current contacts (longest first); thin pieces beside notches stay unconstrained (the
  // free-polygon check in evaluate() decides whether the path needs them).
  {
    const need = params.passage.clear + params.wall;
    for (const [tag, ls] of [...byTag.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (ls.length < 2) continue;
      const type = typeOfTagT.get(tag);
      if (type !== 'DIELE' && type !== 'FLUR') continue;
      const thick = ls.filter((l) => {
        const r = rectOf(l);
        return Math.min(r.x1 - r.x0, r.y1 - r.y0) >= need;
      });
      if (thick.length < 2) continue;
      const pairs: { a: number; b: number; ov: number; ax: 'x' | 'y'; ea: EdgeExpr; eb: EdgeExpr }[] = [];
      for (let i = 0; i < thick.length; i++) for (let j = i + 1; j < thick.length; j++) {
        const a = thick[i] as number;
        const b = thick[j] as number;
        const A = topo.edges[a] as EdgeExpr[];
        const B = topo.edges[b] as EdgeExpr[];
        const ra = rectOf(a);
        const rb = rectOf(b);
        const cand: [EdgeExpr, EdgeExpr, 'x' | 'y', number][] = [
          [A[2] as EdgeExpr, B[0] as EdgeExpr, 'x', Math.min(ra.y1, rb.y1) - Math.max(ra.y0, rb.y0)],
          [B[2] as EdgeExpr, A[0] as EdgeExpr, 'x', Math.min(ra.y1, rb.y1) - Math.max(ra.y0, rb.y0)],
          [A[3] as EdgeExpr, B[1] as EdgeExpr, 'y', Math.min(ra.x1, rb.x1) - Math.max(ra.x0, rb.x0)],
          [B[3] as EdgeExpr, A[1] as EdgeExpr, 'y', Math.min(ra.x1, rb.x1) - Math.max(ra.x0, rb.x0)],
        ];
        for (const [e1, e2, ax, ov] of cand) if (ev(e1, vals) === ev(e2, vals) && ov > 0) pairs.push({ a, b, ov, ax, ea: e1, eb: e2 });
      }
      pairs.sort((p, q) => q.ov - p.ov || p.a - q.a || p.b - q.b);
      const root = new Map<number, number>(thick.map((l) => [l, l]));
      const find = (x: number): number => {
        let y = x;
        while (root.get(y) !== y) y = root.get(y) as number;
        return y;
      };
      for (const p of pairs) {
        const ra = find(p.a);
        const rb = find(p.b);
        if (ra === rb) continue;
        root.set(ra, rb);
        if (p.ov >= need) continue; // already wide enough – keep the cut free (polish re-checks the free polygon)
        if (p.ea.v !== p.eb.v) eq(p.ea, p.eb, 'open', 'EV-PASSAGE', [tag, tag]);
        const A = topo.edges[p.a] as EdgeExpr[];
        const B = topo.edges[p.b] as EdgeExpr[];
        const [loA, hiA, loB, hiB] = p.ax === 'x' ? [A[1], A[3], B[1], B[3]] : [A[0], A[2], B[0], B[2]];
        for (const [h, l] of [[hiA, loA], [hiA, loB], [hiB, loA], [hiB, loB]] as [EdgeExpr, EdgeExpr][]) push(diff(h, l), need, 'open', 'EV-PASSAGE', [tag, tag], 'design.rooms');
      }
    }
  }
  return { cons, fast };

  /** contact of leaf l with a fixed line piece F ≥ need (edge stays on the line, overlap ≥ need). */
  function contactCons(l: number, F: FLabel, need: number, group: ContactGroup, ruleId: RuleId, tags: string[]): void {
    const e = topo.edges[l] as EdgeExpr[];
    const sideE = (F.side === 'S' ? e[1] : F.side === 'N' ? e[3] : F.side === 'W' ? e[0] : e[2]) as EdgeExpr;
    eq(sideE, constE(F.c), group, ruleId, tags);
    const horiz = F.side === 'S' || F.side === 'N';
    const loE = (horiz ? e[0] : e[1]) as EdgeExpr;
    const hiE = (horiz ? e[2] : e[3]) as EdgeExpr;
    push(diff(hiE, loE), need, group, ruleId, tags);
    push(diff(hiE, constE(F.lo)), need, group, ruleId, tags);
    push(diff(constE(F.hi), loE), need, group, ruleId, tags);
    push(diff(constE(F.hi), constE(F.lo)), need, group, ruleId, tags);
  }
}

/** RFC 017: the four sides of a loggia leaf as facade pieces seen from a room touching it from outside. */
export function loggiaSides(s: Rect): FLabel[] {
  const base = { kind: 'FACADE' as const, tags: [], noise: null, weight: 0.6, sunHours: 0, best: false, acoustic: 0, gallery: false };
  return [
    { ...base, id: 'loggia:W', side: 'E', c: s.x0, lo: s.y0, hi: s.y1 },
    { ...base, id: 'loggia:E', side: 'W', c: s.x1, lo: s.y0, hi: s.y1 },
    { ...base, id: 'loggia:S', side: 'N', c: s.y0, lo: s.x0, hi: s.x1 },
    { ...base, id: 'loggia:N', side: 'S', c: s.y1, lo: s.x0, hi: s.x1 },
  ];
}

/** The four sides of a shaft rect as line pieces seen from a room touching it from outside. */
export function shaftSides(s: Rect): FLabel[] {
  const base = { kind: 'SHAFT' as const, tags: [], noise: null, weight: 0, sunHours: 0, best: false, acoustic: 0, gallery: false };
  return [
    { ...base, id: 'shaft:W', side: 'E', c: s.x0, lo: s.y0, hi: s.y1 }, // room west of the shaft: its E edge at s.x0
    { ...base, id: 'shaft:E', side: 'W', c: s.x1, lo: s.y0, hi: s.y1 },
    { ...base, id: 'shaft:S', side: 'N', c: s.y0, lo: s.x0, hi: s.x1 },
    { ...base, id: 'shaft:N', side: 'S', c: s.y1, lo: s.x0, hi: s.x1 },
  ];
}

/** Public contract: constraints of a model guillotine tree (canonical frame of ctx; room types by tag convention). */
export function buildConstraints(tree: GuillotineTree, cuts: readonly CutVar[], intents: readonly DoorIntent[], ctx: SlotContext, P: ProfileView): LinearConstraint[] {
  const { topo, vals } = topoFromModel(tree, cuts, typeOfTag);
  const nonRoom = new Set<string>();
  const leafTags = new Set(topo.leaves.map((l) => topo.nodes[l]?.tag ?? ''));
  for (const it of intents) for (const t of [it.a, it.b]) {
    const ty = typeOfTag(t);
    // RFC 017: a FREISITZ leaf in the tree is a room of the constraints (door to the loggia)
    if (ty && NON_LEAF_TYPES.has(ty) && !leafTags.has(t)) nonRoom.add(t);
  }
  return buildConstraintsT(topo, vals, intents, frameOf(ctx, 'canon'), unitParams(P), ctx.rooms, nonRoom).cons;
}

/** Slack of a fast constraint at vals (≥ 0 ⇔ satisfied). */
export function slack(c: FastCon, vals: readonly number[]): number {
  let s = c.k;
  for (let i = 0; i < c.idx.length; i++) s += (c.co[i] as number) * (vals[c.idx[i] as number] as number);
  return s;
}
