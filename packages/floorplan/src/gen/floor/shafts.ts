/**
 * S5 – Schachtplan und Fassadenachsraster (architektur-generator §4.6).
 *
 * Candidates: pair shafts straddling a party wall in the middle zone (mirrored units share one stack), core shafts
 * beside the stair wall and the lift wall (RFC 017 E3: the wet room is the D-05 buffer to the lift), fixed shafts, and one unit shaft per slot as last resort.
 * Selection: minimal set covering every slot, cost |S| + 0,3 · #core − 0,2 · #mirrored pairs (exact over subsets
 * for ≤ 14 candidates, greedy otherwise). Axis phase per arm: argmin over 0..1125 (step 125) of the distance of all
 * party and core walls to the 1,25 m axes.
 */
import {
  AXIS_GRID_PREFERRED_MM, GRID_MM,
  type Id, type Mm, type PlateContext, type ProfileView, type Rect, type ShaftPlan, type ShaftSlot, type Skeleton, type Slot,
  type RoomRect, type SlotPartition,
} from '@/model';
import { cmpStr, floorTo, hashHex, makeId, roundScore, shaftSeated, trace } from '@/core';
import { applyD4Rect, axisPositions, intersection, intersects, polygonBBox, rect, sharedSegment } from '@/geom';
import { skeletonFrames } from './layout';
import { segInterval } from './util';

/** Shaft size across the wall × along the wall [ANNAHME BKG-H; Installationsschacht inkl. Vorwand]. */
export const SHAFT_ACROSS_MM = 500;
export const SHAFT_ALONG_MM = 1250;

interface Cand {
  rect: Rect;
  kind: ShaftSlot['kind'];
  serves: Id[];
  mirrored: boolean;
  cost: number;
}

function obstacles(sk: Skeleton): Rect[] {
  return [...sk.cores.map((c) => c.rect), ...sk.circulation.map((c) => c.rect)];
}

function insideSlots(r: Rect, slots: readonly Slot[]): Id[] {
  return slots.filter((s) => s.rects.some((q) => intersects(q, r))).map((s) => s.id).sort(cmpStr);
}

/**
 * Shaft-plan variant (Phase B round 2, D5 bath at shaft): 'default' = middle zone / core end (unchanged);
 * 'access' = additionally a pair shaft at the access end (gallery / corridor) of each party wall, preferred over the
 * others. Both plans are solved and compete in the ranking – a pattern or zone layout that cannot use the access-end
 * shaft keeps its default-plan variants.
 */
export type ShaftPlanVariant = 'default' | 'access';

/** Unit types whose corner layouts need the shaft flush at the core (Phase D, Punkthaus). */
const LARGE_UNIT = /^[45]Zi$/;

/** Pair shaft centred on the shared party-wall segment of two slots (middle zone). */
function pairCandidates(part: SlotPartition, sk: Skeleton, variant: ShaftPlanVariant): Cand[] {
  const out: Cand[] = [];
  const obs = obstacles(sk);
  const punkthaus = Object.values(sk.typologyByArm).includes('Punkthaus');
  for (const a of part.slots) {
    for (const bid of a.partyNeighbourSlotIds) {
      if (bid <= a.id) continue;
      const b = part.slots.find((s) => s.id === bid) as Slot;
      // longest shared segment
      let best: { at: Mm; lo: Mm; hi: Mm; vertical: boolean } | null = null;
      for (const r of a.rects) for (const q of b.rects) {
        const sg = sharedSegment(r, q);
        if (!sg) continue;
        const iv = segInterval(sg);
        const vertical = sg.a.x === sg.b.x;
        if (!best || iv.hi - iv.lo > best.hi - best.lo) best = { at: vertical ? sg.a.x : sg.a.y, lo: iv.lo, hi: iv.hi, vertical };
      }
      if (!best || best.hi - best.lo < SHAFT_ALONG_MM + 2 * GRID_MM) continue;
      const mid = floorTo(Math.round((best.lo + best.hi) / 2 - SHAFT_ALONG_MM / 2));
      const h = SHAFT_ACROSS_MM / 2;
      const at = (lo: Mm): Rect => (best!.vertical ? rect(best!.at - h, lo, best!.at + h, lo + SHAFT_ALONG_MM) : rect(lo, best!.at - h, lo + SHAFT_ALONG_MM, best!.at + h));
      const mirrored = a.mirrorOfSlotId === b.id || b.mirrorOfSlotId === a.id;
      const r = at(mid);
      if (!obs.some((o) => intersects(o, r))) out.push({ rect: r, kind: 'pair', serves: [a.id, b.id].sort(cmpStr), mirrored, cost: 1 - (mirrored ? 0.2 : 0) });
      // variant at the end of the party wall next to the core (wet rooms beside the Diele at the entrance – C-H8
      // reach of Bad/WC ≤ 4 m is then met from the entrance zone); preferred when a core is close
      const coreGap = (p: Mm): number => Math.min(...sk.cores.map((c) => {
        const q = best!.vertical ? { x: best!.at, y: p } : { x: p, y: best!.at };
        return Math.max(0, c.rect.x0 - q.x, q.x - c.rect.x1) + Math.max(0, c.rect.y0 - q.y, q.y - c.rect.y1);
      }), Number.POSITIVE_INFINITY);
      // variant at the access end (gallery / corridor side) of the party wall: single-sided units (Laubengang,
      // Mittelgang) have their wet zone between the entrance and the Diele (patterns LG-*, dieleT; Swiss LG practice).
      // A mid-depth shaft lies behind that zone (bath ≈ 2 m away, Phase B round 2), so it is preferred there.
      const accGap = (p: Mm): number => Math.min(...sk.circulation.filter((c) => c.kind !== 'LANDING').map((c) => {
        const q = best!.vertical ? { x: best!.at, y: p } : { x: p, y: best!.at };
        return Math.max(0, c.rect.x0 - q.x, q.x - c.rect.x1) + Math.max(0, c.rect.y0 - q.y, q.y - c.rect.y1);
      }), Number.POSITIVE_INFINITY);
      const accLo = accGap(best.lo) <= accGap(best.hi);
      if (variant === 'access' && Math.min(accGap(best.lo), accGap(best.hi)) <= 600) {
        const lo = accLo ? floorTo(best.lo + 2 * GRID_MM) : floorTo(best.hi - 2 * GRID_MM - SHAFT_ALONG_MM);
        const r3 = at(lo);
        if (lo !== mid && !obs.some((o) => intersects(o, r3))) out.push({ rect: r3, kind: 'pair', serves: [a.id, b.id].sort(cmpStr), mirrored, cost: 0.9 - (mirrored ? 0.2 : 0) });
      }
      const nearLo = coreGap(best.lo) <= coreGap(best.hi);
      if (Math.min(coreGap(best.lo), coreGap(best.hi)) <= 3000) {
        const lo = nearLo ? floorTo(best.lo + 2 * GRID_MM) : floorTo(best.hi - 2 * GRID_MM - SHAFT_ALONG_MM);
        const r2 = at(lo);
        if (lo !== mid && !obs.some((o) => intersects(o, r2))) out.push({ rect: r2, kind: 'pair', serves: [a.id, b.id].sort(cmpStr), mirrored, cost: 0.95 - (mirrored ? 0.2 : 0) });
        // Phase D (integration B/C): in a Punkthaus, where the party wall runs into the core wall (gap ≤ 2 grid
        // steps), the access plan also offers the shaft flush against the core. The 2-grid offset above leaves a
        // 0,25-m strip between shaft and core that no room of the corner patterns can take (derive MIN_PIECE_NET) –
        // the G5 corner slots had no 4-Zi layout at all. Limited to the Punkthaus and to 4/5-Zi slots: in the Spänner
        // bars the extra plan changed every golden floor without a 4-Zi gain, and each extra plan derives every slot
        // once more (G5 run time ×2 when offered for all partitions; measured in the integration of Phase D B/C).
        if (variant === 'access' && punkthaus && (LARGE_UNIT.test(a.unitType) || LARGE_UNIT.test(b.unitType)) && Math.min(coreGap(best.lo), coreGap(best.hi)) <= 2 * GRID_MM) {
          const lf = nearLo ? floorTo(best.lo) : floorTo(best.hi - SHAFT_ALONG_MM);
          const rf = at(lf);
          if (lf !== mid && lf !== lo && !obs.some((o) => intersects(o, rf))) out.push({ rect: rf, kind: 'pair', serves: [a.id, b.id].sort(cmpStr), mirrored, cost: 0.9 - (mirrored ? 0.2 : 0) });
        }
      }
    }
  }
  return out;
}

/** Core shaft inside a slot, beside the stair wall or the lift wall. */
function coreCandidates(part: SlotPartition, sk: Skeleton): Cand[] {
  const out: Cand[] = [];
  const obs = obstacles(sk);
  for (const c of sk.cores) {
    // RFC 017 (E3): also at the lift wall – D-05 wants a buffer (Bad/Abstell) between lift and Wohnräume, and a shaft
    // there pulls the wet room of the unit beside a lift core to that wall
    const walls = [applyD4Rect(c.transform, c.baustein.stair), ...(c.baustein.lift ? [applyD4Rect(c.transform, c.baustein.lift)] : [])];
    for (const stair of walls) for (const s of part.slots) {
      for (const r of s.rects) {
        const sg = sharedSegment(r, stair);
        if (!sg) continue;
        const iv = segInterval(sg);
        if (iv.hi - iv.lo < SHAFT_ALONG_MM) continue;
        const vertical = sg.a.x === sg.b.x;
        // slot lies on the side of r opposite to the stair
        let sh: Rect;
        if (vertical) {
          const x = sg.a.x;
          const intoLeft = r.x1 === x; // slot left of the stair
          sh = intoLeft ? rect(x - SHAFT_ACROSS_MM, iv.hi - SHAFT_ALONG_MM, x, iv.hi) : rect(x, iv.hi - SHAFT_ALONG_MM, x + SHAFT_ACROSS_MM, iv.hi);
        } else {
          const y = sg.a.y;
          const below = r.y1 === y;
          sh = below ? rect(iv.hi - SHAFT_ALONG_MM, y - SHAFT_ACROSS_MM, iv.hi, y) : rect(iv.hi - SHAFT_ALONG_MM, y, iv.hi, y + SHAFT_ACROSS_MM);
        }
        if (!intersection(sh, r) || obs.some((o) => intersects(o, sh))) continue;
        out.push({ rect: sh, kind: 'core', serves: [s.id], mirrored: false, cost: 1 });
      }
    }
  }
  return out;
}

/** Fallback: one shaft per slot in its main rect, middle of the depth, at a party wall if any. */
function unitCandidate(s: Slot, part: SlotPartition, sk: Skeleton): Cand | null {
  const r = s.rects.reduce((m, q) => ((q.x1 - q.x0) * (q.y1 - q.y0) > (m.x1 - m.x0) * (m.y1 - m.y0) ? q : m), s.rects[0] as Rect);
  const obs = obstacles(sk);
  const others = part.slots.filter((o) => o.id !== s.id).flatMap((o) => o.rects);
  const ym = floorTo(Math.round((r.y0 + r.y1) / 2 - SHAFT_ALONG_MM / 2));
  const opts: Rect[] = [rect(r.x1 - SHAFT_ACROSS_MM, ym, r.x1, ym + SHAFT_ALONG_MM), rect(r.x0, ym, r.x0 + SHAFT_ACROSS_MM, ym + SHAFT_ALONG_MM)];
  // prefer the side touching another unit (party wall)
  opts.sort((p, q) => Number(others.some((o) => sharedSegment(q, o) !== null)) - Number(others.some((o) => sharedSegment(p, o) !== null)));
  for (const o of opts) {
    if (o.y0 < r.y0 || o.y1 > r.y1 || obs.some((b) => intersects(b, o))) continue;
    return { rect: o, kind: 'unit', serves: [s.id], mirrored: false, cost: 1.1 };
  }
  return null;
}

function costOf(set: Cand[]): number {
  return roundScore(set.reduce((a, c) => a + c.cost, 0) + 0.3 * set.filter((c) => c.kind === 'core').length);
}

function covers(set: Cand[], ids: Id[]): boolean {
  const cov = new Set(set.flatMap((c) => c.serves));
  return ids.every((i) => cov.has(i));
}

function sigOf(set: Cand[]): string {
  return set.map((c) => `${c.kind}:${c.rect.x0},${c.rect.y0}`).sort(cmpStr).join('|');
}

/** S5: shaft plan + facade axis grid. */
export function planShafts(part: SlotPartition, sk: Skeleton, plate: PlateContext, P: ProfileView, variant: ShaftPlanVariant = 'default'): ShaftPlan {
  const reach = P.tryGet('design.shaftMaxDist') ?? { WC: 4, sink: 6 };
  const ids = part.slots.map((s) => s.id);
  const fixed: Cand[] = plate.fixedShaftsLocal.map((r) => ({ rect: r, kind: 'fixed', serves: insideSlots(r, part.slots), mirrored: false, cost: 0 }));
  const pool: Cand[] = [...pairCandidates(part, sk, variant), ...coreCandidates(part, sk)];
  pool.sort((a, b) => a.cost - b.cost || cmpStr(a.kind, b.kind) || a.rect.y0 - b.rect.y0 || a.rect.x0 - b.rect.x0);
  // no two chosen shafts may overlap: dedupe overlapping candidates
  let chosen: Cand[] = [];
  if (covers(fixed, ids)) chosen = [];
  else if (pool.length <= 14) {
    let best: Cand[] | null = null;
    const n = pool.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const set: Cand[] = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) set.push(pool[i] as Cand);
      if (set.some((c, i) => set.some((d, j) => j > i && intersects(c.rect, d.rect)))) continue;
      if (!covers([...fixed, ...set], ids)) continue;
      if (!best || costOf(set) < costOf(best) || (costOf(set) === costOf(best) && sigOf(set) < sigOf(best))) best = set;
    }
    chosen = best ?? [];
  }
  if (!covers([...fixed, ...chosen], ids)) {
    // greedy completion (large floors or uncovered slots)
    const set = [...chosen];
    for (;;) {
      const cov = new Set([...fixed, ...set].flatMap((c) => c.serves));
      const open = ids.filter((i) => !cov.has(i));
      if (!open.length) break;
      let pick: Cand | null = null;
      let gain = 0;
      for (const c of pool) {
        if (set.includes(c) || set.some((d) => intersects(c.rect, d.rect))) continue;
        const g = c.serves.filter((i) => open.includes(i)).length;
        if (g > gain) {
          gain = g;
          pick = c;
        }
      }
      if (!pick) {
        const s = part.slots.find((x) => x.id === open[0]) as Slot;
        const u = unitCandidate(s, part, sk);
        if (!u) break;
        pick = u;
      }
      set.push(pick);
    }
    chosen = set;
  }
  const all = [...fixed, ...chosen];
  const shafts: ShaftSlot[] = all.map((c, i) => ({
    id: makeId('shaft', c.kind, i),
    rect: { ...c.rect },
    kind: c.kind,
    servesSlotIds: [...c.serves],
    stackKey: `stack:${c.rect.x0}:${c.rect.y0}:${c.rect.x1}:${c.rect.y1}`,
  }));

  // facade axis grid: phase per arm
  const facadeAxisGrid: Record<Id, Mm[]> = {};
  const axisPhase: Record<Id, Mm> = {};
  const phaseFor = (walls: Mm[]): Mm => {
    let best = 0;
    let bestD = Infinity;
    for (let ph = 0; ph < AXIS_GRID_PREFERRED_MM; ph += GRID_MM) {
      let d = 0;
      for (const w of walls) {
        const r = (((w - ph) % AXIS_GRID_PREFERRED_MM) + AXIS_GRID_PREFERRED_MM) % AXIS_GRID_PREFERRED_MM;
        d += Math.min(r, AXIS_GRID_PREFERRED_MM - r);
      }
      if (d < bestD) {
        bestD = d;
        best = ph;
      }
    }
    return best;
  };
  const frames = skeletonFrames(sk, plate);
  const wallsAlong = (axis: 'x' | 'y', slotFilter: (s: Slot) => boolean): Mm[] => {
    const ws: Mm[] = [];
    const ss = part.slots.filter(slotFilter);
    for (const a of ss) for (const bid of a.partyNeighbourSlotIds) {
      const b = part.slots.find((x) => x.id === bid) as Slot;
      for (const r of a.rects) for (const q of b.rects) {
        const sg = sharedSegment(r, q);
        if (!sg) continue;
        if (axis === 'x' && sg.a.x === sg.b.x) ws.push(sg.a.x);
        if (axis === 'y' && sg.a.y === sg.b.y) ws.push(sg.a.y);
      }
    }
    for (const c of sk.cores) ws.push(...(axis === 'x' ? [c.rect.x0, c.rect.x1] : [c.rect.y0, c.rect.y1]));
    return [...new Set(ws)].sort((p, q) => p - q);
  };
  for (const f of frames) {
    const walls = wallsAlong(f.axis, (s) => s.armId === f.id);
    const ph = phaseFor(walls);
    axisPhase[f.id] = ph;
    facadeAxisGrid[f.id] = axisPositions(f.u0, f.u1, ph);
  }
  if (!frames.length) {
    const bb = polygonBBox(plate.innerLocal);
    for (const axis of ['x', 'y'] as const) {
      const id = `point:${axis}`;
      const ph = phaseFor(wallsAlong(axis, () => true));
      axisPhase[id] = ph;
      facadeAxisGrid[id] = axis === 'x' ? axisPositions(bb.x0, bb.x1, ph) : axisPositions(bb.y0, bb.y1, ph);
    }
  }
  // all frames with a non-arm axis also get a cross grid (gables)
  for (const f of frames) {
    const cross = `${f.id}:cross`;
    const ph = phaseFor(wallsAlong(f.axis === 'x' ? 'y' : 'x', (s) => s.armId === f.id));
    axisPhase[cross] = ph;
    facadeAxisGrid[cross] = axisPositions(f.v0, f.v1, ph);
  }
  const nPair = shafts.filter((s) => s.kind === 'pair').length;
  const nCore = shafts.filter((s) => s.kind === 'core').length;
  const nUnit = shafts.filter((s) => s.kind === 'unit').length;
  const nMirror = chosen.filter((c) => c.mirrored).length;
  return {
    id: makeId('sp', hashHex([part.id, sigOf(all)])),
    partitionId: part.id,
    shafts,
    facadeAxisGrid,
    axisPhase,
    trace: [
      trace('shafts', 'SHAFT_PLAN', `${shafts.length} Schächte: ${nPair} Paarschacht/-schächte an Trennwänden${nMirror ? ` (davon ${nMirror} für gespiegelte Wohnungen)` : ''}, ${nCore} am Treppenkern (nie an der Aufzugswand), ${nUnit} Einzelschacht/-schächte${variant === 'access' ? '; Variante: Paarschächte am Erschließungsende der Trennwand (Galerie/Flur), Nassbereich am Eingang' : ''}`, ['C-H8', 'D-05'], {
        pair: nPair, core: nCore, unit: nUnit, fixed: fixed.length, reachWC: reach.WC, reachSink: reach.sink, access: variant === 'access' ? 1 : 0,
      }),
      trace('shafts', 'AXIS_PHASE', `Fassadenachsraster 1,25 m mit Phase ${Object.keys(axisPhase).sort(cmpStr).map((k) => `${k}: ${axisPhase[k]} mm`).join(', ')}`, ['EV-12'], {}),
    ],
  };
}

/** a bath counts as served by a shaft up to this axis-rect gap (one wall in between, gen/unit zones SHAFT_TOUCH) */
const WET_TOUCH_MM = 250;
/** C-H8 reach of a Bad (design.shaftMaxDist.WC, 4 m): beyond it from every base shaft the bath has a shaft of its own */
const OWN_SHAFT_REACH_MM = 4000;

function rectGap(a: Rect, b: Rect): Mm {
  return Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
}

function inside(r: Rect, outer: Rect): boolean {
  return r.x0 >= outer.x0 && r.x1 <= outer.x1 && r.y0 >= outer.y0 && r.y1 <= outer.y1;
}

/**
 * Shaft rect flush inside the bath at one of its walls (wall-axis coordinates like the other shafts): party wall
 * first, then a wall to the core/circulation, then an inner wall; never at the facade. Along the wall it sits in the
 * corner that is also a corner of the slot when possible. null if no wall of the bath takes a shaft.
 */
function shaftInBath(
  bath: readonly Rect[], slot: Slot, part: SlotPartition, sk: Skeleton, taken: readonly Rect[], daylight = false,
  avoid: readonly Rect[] = [], accept: (r: Rect, q: Rect) => boolean = () => true,
  size: { across: Mm; along: Mm } = { across: SHAFT_ACROSS_MM, along: SHAFT_ALONG_MM },
): Rect | null {
  const obs = obstacles(sk);
  const inSlot = (x: Mm, y: Mm) => slot.rects.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1);
  const inOther = (x: Mm, y: Mm) => part.slots.some((o) => o.id !== slot.id && o.rects.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1));
  const inObs = (x: Mm, y: Mm) => obs.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1);
  const opts: { r: Rect; rank: number }[] = [];
  const probe = 300;
  for (const q of [...bath].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))) {
    const edges: { side: 'W' | 'E' | 'S' | 'N'; len: Mm }[] = [
      { side: 'W', len: q.y1 - q.y0 }, { side: 'E', len: q.y1 - q.y0 }, { side: 'S', len: q.x1 - q.x0 }, { side: 'N', len: q.x1 - q.x0 },
    ];
    // Tageslichtbad: the wall opposite the window wall usually takes the door from the Flur end – the shaft goes to a
    // wall across the facade, at its inner end
    const outside = (x: Mm, y: Mm) => !inSlot(x, y) && !inOther(x, y) && !inObs(x, y);
    const opposite: Record<'W' | 'E' | 'S' | 'N', boolean> = {
      W: outside(q.x1 + probe, (q.y0 + q.y1) / 2), E: outside(q.x0 - probe, (q.y0 + q.y1) / 2),
      S: outside((q.x0 + q.x1) / 2, q.y1 + probe), N: outside((q.x0 + q.x1) / 2, q.y0 - probe),
    };
    for (const e of edges) {
      const depth = e.side === 'W' || e.side === 'E' ? q.x1 - q.x0 : q.y1 - q.y0;
      if (e.len < size.along || depth < size.across + 600) continue; // the bath keeps ≥ 0,60 m beside the shaft
      const mx = e.side === 'W' ? q.x0 - probe : e.side === 'E' ? q.x1 + probe : (q.x0 + q.x1) / 2;
      const my = e.side === 'S' ? q.y0 - probe : e.side === 'N' ? q.y1 + probe : (q.y0 + q.y1) / 2;
      const rank = inOther(mx, my) ? 0 : inObs(mx, my) ? 1 : inSlot(mx, my) ? 2 : -1;
      if (rank < 0) continue; // facade
      if (avoid.some((a) => mx > a.x0 && mx < a.x1 && my > a.y0 && my < a.y1)) continue; // door wall of the bath
      for (const atLo of [true, false]) {
        let r: Rect;
        if (e.side === 'W' || e.side === 'E') {
          const y0 = atLo ? q.y0 : q.y1 - size.along;
          r = e.side === 'W' ? rect(q.x0, y0, q.x0 + size.across, y0 + size.along) : rect(q.x1 - size.across, y0, q.x1, y0 + size.along);
        } else {
          const x0 = atLo ? q.x0 : q.x1 - size.along;
          r = e.side === 'S' ? rect(x0, q.y0, x0 + size.along, q.y0 + size.across) : rect(x0, q.y1 - size.across, x0 + size.along, q.y1);
        }
        if (!slot.rects.some((sr) => inside(r, sr)) || obs.some((o) => intersects(o, r)) || taken.some((t) => intersects(t, r)) || !accept(r, q)) continue;
        // the shaft sits in a corner of the slot (beyond its end: party wall, core or facade) before a mid-room
        // position. Ranking facade corners last lost most wet-led G4 layouts (round 2); oversized baths that a facade
        // corner can cause are capped in gen/unit (zones NO_GROW_SOFT_MAX).
        // Fixer round 2 (review „nie die Fassade“): rejecting facade-end shafts, or ranking them last, dropped G2/SN
        // from 10/10 to 4/12 baths at the shaft and G4/SN from 21/21 to 18/21 (measured) – the side of the shaft is
        // never the facade (checked above), its end may be. Open point for the shaft plan (A3).
        const ex = e.side === 'W' || e.side === 'E' ? (r.x0 + r.x1) / 2 : atLo ? r.x0 - probe : r.x1 + probe;
        const ey = e.side === 'W' || e.side === 'E' ? (atLo ? r.y0 - probe : r.y1 + probe) : (r.y0 + r.y1) / 2;
        const end = inSlot(ex, ey) ? 1 : 0;
        // a Tageslichtbad with a shaft of its own (gen/unit ownShaftBath) keeps its facade wall for the window: the
        // shaft goes to the inner end of the wall (Bürovorgabe 02.11.2026)
        const facadeEnd = outside(ex, ey);
        opts.push({ r, rank: daylight ? (facadeEnd ? 10 : 0) + (opposite[e.side] ? 5 : 0) + rank * 2 + (1 - end) : rank * 2 + end });
      }
    }
    if (opts.length) break; // main rect of the bath first
  }
  opts.sort((a, b) => a.rank - b.rank || a.r.y0 - b.r.y0 || a.r.x0 - b.r.x0);
  return opts[0]?.r ?? null;
}

/**
 * Wet-led shaft plan (Phase B round 2, D5 "Bad am Schacht ≥ 65 %"): the shaft follows the bath, as an architect
 * stacks the wet rooms. From the units placed with `base` (best assembly), every slot whose bath does not touch a
 * shaft gets its own shaft flush inside that bath (party wall first); base shafts that no bath uses are dropped.
 * The slots are then derived again around the new shafts; slots in `keepBase` (no layout around the new shaft)
 * keep their base shafts. null when nothing changes.
 */
export function planShaftsAtWet(
  part: SlotPartition, sk: Skeleton, base: ShaftPlan, placed: readonly { slotId: Id; roomsLocal: readonly RoomRect[] }[],
  keepBase: ReadonlySet<Id> = new Set(),
): ShaftPlan | null {
  const used = new Map<number, Set<Id>>();
  const fresh: { rect: Rect; slotId: Id }[] = [];
  const sorted = [...placed].sort((a, b) => cmpStr(a.slotId, b.slotId));
  const misses: { slot: Slot; bath: Rect[]; rooms: readonly RoomRect[] }[] = [];
  for (const p of sorted) {
    const bath = p.roomsLocal.filter((r) => r.type === 'BAD').flatMap((r) => r.rects);
    const slot = part.slots.find((s) => s.id === p.slotId);
    if (!slot) continue;
    // Fixer round 1: a shaft the bath only touches while it stands in the Diele (short side at the bath) does not
    // serve it – the shaft follows the bath into it (shaftSeated)
    const hit = base.shafts.findIndex((sh) => sh.servesSlotIds.includes(p.slotId) && bath.some((q) => rectGap(q, sh.rect) <= WET_TOUCH_MM) && shaftSeated(sh.rect, p.roomsLocal));
    if (hit >= 0 || !bath.length || keepBase.has(p.slotId)) {
      // served (or no bath): keep every base shaft of the slot that its wet rooms use, else all of them
      const own = base.shafts.map((sh, i) => ({ sh, i })).filter(({ sh }) => sh.servesSlotIds.includes(p.slotId));
      const keep = hit >= 0 ? own.filter(({ i }) => i === hit) : own;
      for (const { i } of keep) (used.get(i) ?? used.set(i, new Set()).get(i)!).add(p.slotId);
    } else misses.push({ slot, bath, rooms: p.roomsLocal });
  }
  if (!misses.length) return null;
  const takenBase = (): Rect[] => [...used.keys()].map((i) => (base.shafts[i] as ShaftSlot).rect);
  for (const m of misses) {
    // a bath beyond the reach of every base shaft of its slot is a Tageslichtbad with a shaft of its own (gen/unit)
    const own = base.shafts.filter((sh) => sh.servesSlotIds.includes(m.slot.id));
    const daylight = own.length > 0 && own.every((sh) => m.bath.every((q) => rectGap(q, sh.rect) > OWN_SHAFT_REACH_MM));
    const r = shaftInBath(m.bath, m.slot, part, sk, [...takenBase(), ...fresh.map((f) => f.rect)], daylight);
    if (r) {
      fresh.push({ rect: r, slotId: m.slot.id });
      // Bürovorgabe 02.11.2026 (geteilte Schächte, Tageslichtbad mit eigenem Schacht): the base shaft that the WC or
      // the kitchen of the unit stands at stays – only the bath moves to a shaft of its own
      const others = m.rooms.filter((x) => x.type === 'WC' || x.type === 'KUECHE' || x.type === 'WOHNKUECHE' || x.tag.split('+').includes('k')).flatMap((x) => x.rects);
      for (const [i, sh] of base.shafts.entries()) {
        if (sh.servesSlotIds.includes(m.slot.id) && others.some((q) => rectGap(q, sh.rect) <= WET_TOUCH_MM)) (used.get(i) ?? used.set(i, new Set()).get(i)!).add(m.slot.id);
      }
    } else for (const [i, sh] of base.shafts.entries()) if (sh.servesSlotIds.includes(m.slot.id)) (used.get(i) ?? used.set(i, new Set()).get(i)!).add(m.slot.id);
  }
  if (!fresh.length) return null;
  // every unit keeps a shaft (a slot left without one would skip C-H8 in gen/unit)
  const servedAfter = new Set([...[...used.keys()].flatMap((i) => (base.shafts[i] as ShaftSlot).servesSlotIds), ...fresh.map((f) => f.slotId)]);
  if (sorted.some((p) => !servedAfter.has(p.slotId))) return null;
  // a kept shaft still serves every slot it reaches (the slot contexts carve it from all of them, C-H8 is measured
  // against the shafts serving the unit)
  const kept = [...used.keys()].sort((a, b) => a - b).map((i) => ({ ...(base.shafts[i] as ShaftSlot) }))
    // a kept base shaft overlapping a fresh one would carve the bath twice
    .filter((sh) => !fresh.some((f) => intersects(f.rect, sh.rect)));
  const shafts: ShaftSlot[] = [
    ...kept.map((sh, i) => ({ ...sh, id: makeId('shaft', sh.kind, i) })),
    ...fresh.map((f, j) => ({
      id: makeId('shaft', 'unit', kept.length + j), rect: { ...f.rect }, kind: 'unit' as const, servesSlotIds: [f.slotId],
      stackKey: `stack:${f.rect.x0}:${f.rect.y0}:${f.rect.x1}:${f.rect.y1}`,
    })),
  ];
  const sig = shafts.map((c) => `${c.kind}:${c.rect.x0},${c.rect.y0}`).sort(cmpStr).join('|');
  return {
    ...base,
    id: makeId('sp', hashHex([part.id, sig, 'wet'])),
    shafts,
    trace: [
      ...base.trace,
      trace('shafts', 'SHAFT_PLAN_WET', `Variante Schacht am Bad: ${fresh.length} Schacht/Schächte in das Bad verlegt (Trennwand vor Kern/Flur vor Innenwand, nie an der Fassade), ${kept.length} beibehalten${keepBase.size ? `, ${keepBase.size} Wohnung(en) ohne Grundriss um den neuen Schacht behalten ihren Schacht` : ''} (D5 Bad am Schacht)`, ['C-H8', 'D-05'], {
        moved: fresh.length, kept: kept.length, keepBase: keepBase.size,
      }),
    ],
  };
}

/** Own shaft of a single Bad/WC: one stack (Fallleitung + Abluft) incl. Vorwand, across × along on the 125-mm grid [ANNAHME BKG-H]. */
export const OWN_SHAFT = Object.freeze({ across: 375, along: 750 });
/** Smallest clear width (mm) beside an own shaft: Bad 1,50 m (Bürovorgabe, hart), WC 1,20 m. */
const OWN_SHAFT_MIN_CLEAR = Object.freeze({ BAD: 1500, WC: 1200 });
/** Smallest net area (mm²) of a Bad beside its own shaft – 3,8 m² (Bürovorgabe). */
const OWN_SHAFT_BATH_MIN_NET = 3_800_000;
/** Distance (mm) an own shaft keeps from the rooms the bath has a door or opening to (one door width). */
const OWN_SHAFT_DOOR_CLEAR = 900;
/** Inner wall (mm) for the net estimate on axis rects [ANNAHME BKG-H, ≈ T.inner]. */
const OWN_SHAFT_WALL = 115;

/** q minus the shaft r flush at one side of q: the full-length main rect plus the rest of the shaft strip (0–1 rects). */
function bathMinusShaft(q: Rect, r: Rect): Rect[] {
  const out: Rect[] = [];
  const alongY = r.y1 - r.y0 > r.x1 - r.x0;
  if (alongY && r.x0 === q.x0) {
    out.push(rect(r.x1, q.y0, q.x1, q.y1));
    if (r.y0 > q.y0) out.push(rect(q.x0, q.y0, r.x1, r.y0)); else if (r.y1 < q.y1) out.push(rect(q.x0, r.y1, r.x1, q.y1));
  } else if (alongY) {
    out.push(rect(q.x0, q.y0, r.x0, q.y1));
    if (r.y0 > q.y0) out.push(rect(r.x0, q.y0, q.x1, r.y0)); else if (r.y1 < q.y1) out.push(rect(r.x0, r.y1, q.x1, q.y1));
  } else if (r.y0 === q.y0) {
    out.push(rect(q.x0, r.y1, q.x1, q.y1));
    if (r.x0 > q.x0) out.push(rect(q.x0, q.y0, r.x0, r.y1)); else if (r.x1 < q.x1) out.push(rect(r.x1, q.y0, q.x1, r.y1));
  } else {
    out.push(rect(q.x0, q.y0, q.x1, r.y0));
    if (r.x0 > q.x0) out.push(rect(q.x0, r.y0, r.x0, q.y1)); else if (r.x1 < q.x1) out.push(rect(r.x1, r.y0, q.x1, q.y1));
  }
  return out;
}

/**
 * Nutzer 03.11.2026 („Bäder können alle ihre eigenen Schächte haben, bestenfalls gekoppelt mit dem Schacht der Küche“):
 * every Bad/WC beyond the reach of the unit's shafts (design.shaftMaxDist.WC), and the first bath of a unit whose Bad/WC
 * shares no wall with any of them, gets a shaft of its own in a corner of the room (shaftInBath: party wall before core/corridor before inner wall, never at the facade, never at the wall to a
 * room the bath has a door or opening to). The layout stays; the bath becomes an L around the shaft – only where it
 * keeps 1,50 m clear width and 3,8 m² (WC 1,20 m) (else the unit keeps the deviation ZIEL-SCHACHT). Single-rect baths only.
 * Returns the extended plan and rooms, or null when nothing changes.
 */
export function addOwnWetShafts(
  part: SlotPartition, sk: Skeleton, sp: ShaftPlan,
  placed: readonly { slotId: Id; roomsLocal: readonly RoomRect[]; derivation: { intents: readonly { a: string; b: string; kind: string }[] } }[],
  reachWC: Mm,
): { shaftPlan: ShaftPlan; roomsBySlot: Map<Id, RoomRect[]> } | null {
  const fresh: ShaftSlot[] = [];
  const roomsBySlot = new Map<Id, RoomRect[]>();
  for (const p of [...placed].sort((a, b) => cmpStr(a.slotId, b.slotId))) {
    const slot = part.slots.find((s) => s.id === p.slotId);
    if (!slot) continue;
    const own = () => [...sp.shafts, ...fresh].filter((sh) => sh.servesSlotIds.includes(p.slotId));
    const gapTo = (r: RoomRect) => Math.min(Number.POSITIVE_INFINITY, ...r.rects.flatMap((q) => own().map((sh) => rectGap(q, sh.rect))));
    const wet = p.roomsLocal.filter((r) => r.type === 'BAD' || r.type === 'WC').sort((a, b) => (a.type === b.type ? cmpStr(a.tag, b.tag) : a.type === 'BAD' ? -1 : 1));
    if (!wet.length) continue;
    // targets: every wet room beyond the reach (C-H8, design.shaftMaxDist.WC); a unit with no Bad/WC at a shaft at all
    // gives its (first) bath one as well
    const targets = wet.filter((r) => gapTo(r) > reachWC);
    if (!wet.some((r) => gapTo(r) <= WET_TOUCH_MM) && wet[0] && !targets.includes(wet[0])) targets.unshift(wet[0]);
    const rooms = [...p.roomsLocal];
    for (const room of targets) {
      const q0 = room.rects.length === 1 ? room.rects[0] : undefined;
      if (!q0) continue;
      const linked = new Set(p.derivation.intents.filter((it) => (it.kind === 'door' || it.kind === 'open') && (it.a === room.tag || it.b === room.tag)).map((it) => (it.a === room.tag ? it.b : it.a)));
      const avoid = rooms.filter((r) => linked.has(r.tag)).flatMap((r) => r.rects);
      const minW = OWN_SHAFT_MIN_CLEAR[room.type === 'BAD' ? 'BAD' : 'WC'] + OWN_SHAFT_WALL;
      const accept = (r: Rect, q: Rect): boolean => {
        const main = bathMinusShaft(q, r)[0];
        if (!main) return false;
        // the shaft takes its own wall (half a wall on its two room sides) – measured: without it baths came out at 3,65–3,78 m²
        const net = (q.x1 - q.x0 - OWN_SHAFT_WALL) * (q.y1 - q.y0 - OWN_SHAFT_WALL) - (r.x1 - r.x0 + OWN_SHAFT_WALL) * (r.y1 - r.y0 + OWN_SHAFT_WALL);
        // the door stays backed by full room depth: the shaft keeps a door width from every room the bath opens to
        // (a shaft in the corner beside the bath door left the door on the shaft, golden doorBacked G4, 03.11.2026)
        if (avoid.some((q) => rectGap(r, q) < OWN_SHAFT_DOOR_CLEAR)) return false;
        return Math.min(main.x1 - main.x0, main.y1 - main.y0) >= minW && (room.type !== 'BAD' || net >= OWN_SHAFT_BATH_MIN_NET);
      };
      const taken = [...sp.shafts.map((sh) => sh.rect), ...fresh.map((f) => f.rect)];
      const r = shaftInBath([q0], slot, part, sk, taken, false, avoid, accept, OWN_SHAFT);
      if (!r) continue;
      fresh.push({
        id: makeId('shaft', 'own', sp.shafts.length + fresh.length), rect: { ...r }, kind: 'unit', servesSlotIds: [p.slotId],
        stackKey: `stack:${r.x0}:${r.y0}:${r.x1}:${r.y1}`,
      });
      // Nutzer 03.11.2026 („Schächte nicht mehr darstellen“, keine Wandstummel): the bath keeps its rectangle, the shaft
      // is a position hint in its corner (no L-shaped bath, no white box in the plan)
    }
    if (rooms.some((x, i) => x !== p.roomsLocal[i])) roomsBySlot.set(p.slotId, rooms);
  }
  if (!fresh.length) return null;
  const shafts = [...sp.shafts, ...fresh];
  const sig = fresh.map((c) => `${c.rect.x0},${c.rect.y0}`).sort(cmpStr).join('|');
  return {
    roomsBySlot,
    shaftPlan: {
      ...sp,
      id: makeId('sp', hashHex([sp.id, sig, 'own'])),
      shafts,
      trace: [
        ...sp.trace,
        trace('shafts', 'SHAFT_OWN_WET', `${fresh.length} eigene(r) Schacht/Schächte im Bad ergänzt (Bad ohne Schacht; Ecke an Trennwand/Kern/Innenwand, nie an Fassade oder Türwand)`, ['C-H8', 'D-05'], { own: fresh.length }),
      ],
    },
  };
}
