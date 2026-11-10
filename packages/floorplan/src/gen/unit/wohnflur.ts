import type {
  CertifiedInstance,
  DoorIntent,
  LibraryCertification,
  Rect,
  RoomRect,
  RoomType,
  SlotContext,
  UnitDerivation,
} from '@/model';
import { fmtM2, makeId, roundScore, trace } from '@/core';
import { sharedSegment } from '@/geom';
import { frameOf } from './engine/frame';
import { passFrameOf, unitPassage } from './engine/passage';
import { retagPiece } from './retag';
import type { UnitParams } from './engine/params';

/**
 * RFC 014 (U3b, Phase E) – Wohnflur / Essdiele variant of a derived layout („Wohnküche als Verteiler“): the part of
 * the Diele that only leads from the entrance to the night corridor is given to the adjacent day room, and the Flur
 * is entered from the day room instead (bedrooms stay leaves, C-H3 with accessGraph.wohnflur). The Diele keeps the
 * piece at the Wohnungstür with WC, Abstellraum and the door to the day room. Applies to every synthesizer (hand
 * patterns PH-4Zi-ECK-*, Z2-4Zi-ENDE-*, GENERIC, zone search) – the access graph must match a certified instance of
 * the template variant 'wohnflur' (option „Vorlagenvarianten“), otherwise nothing is produced.
 *
 * The variant is offered beside the base layout with a tie-break cost (+0,001): the floor score (s_circ, s_circ_waste)
 * decides between them; with equal floors the base layout stays first.
 */

const DAY_ORDER: Partial<Record<RoomType, number>> = { WOHNKUECHE: 0, ESSEN: 1, WOHNEN: 2, KUECHE: 3 };
const TIE = 0.001;

const segLen = (a: Rect, b: Rect): number => {
  const s = sharedSegment(a, b);
  return s ? Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y) : 0;
};
const contact = (as: readonly Rect[], bs: readonly Rect[]): number => {
  let m = 0;
  for (const a of as) for (const b of bs) m = Math.max(m, segLen(a, b));
  return m;
};

function isDayRoom(r: RoomRect): boolean {
  if (DAY_ORDER[r.type] === undefined) return false;
  if (r.type !== 'KUECHE') return true;
  return r.tag.split('+').some((t) => t === 'e' || t === 'w');
}

function edgeKey(a: string, b: string, kind: string): string {
  const x = a === 'EXT' ? 'ext' : a;
  const y = b === 'EXT' ? 'ext' : b;
  return x < y ? `${x}|${y}|${kind}` : `${y}|${x}|${kind}`;
}

/** Access-edge signature of contract intents (doors, openings, entrance; shaft adjacency and Freisitz excluded). */
function intentSig(intents: readonly DoorIntent[]): string {
  return intents
    .filter((i) => i.kind !== 'adjShaft' && i.b !== 'SHAFT' && i.a !== 'f' && i.b !== 'f')
    .map((i) => edgeKey(i.a, String(i.b), i.kind))
    .sort()
    .join(';');
}

function instanceSig(inst: CertifiedInstance): string {
  return inst.accessEdges
    .filter((e) => e.a !== 'f' && e.b !== 'f')
    .map((e) => edgeKey(e.a, e.b, e.kind))
    .sort()
    .join(';');
}

function connected(rs: readonly Rect[], need: number): boolean {
  if (rs.length <= 1) return true;
  const seen = new Set([0]);
  const q = [0];
  while (q.length) {
    const i = q.pop() as number;
    rs.forEach((r, j) => {
      if (!seen.has(j) && segLen(rs[i] as Rect, r) >= need) {
        seen.add(j);
        q.push(j);
      }
    });
  }
  return seen.size === rs.length;
}

function mergeInto(rs: readonly Rect[], p: Rect): Rect[] {
  const out = rs.map((q) => ({ ...q }));
  for (let i = 0; i < out.length; i++) {
    const q = out[i] as Rect;
    if (q.x0 === p.x0 && q.x1 === p.x1 && (q.y1 === p.y0 || q.y0 === p.y1)) {
      out[i] = { x0: q.x0, x1: q.x1, y0: Math.min(q.y0, p.y0), y1: Math.max(q.y1, p.y1) };
      return out;
    }
    if (q.y0 === p.y0 && q.y1 === p.y1 && (q.x1 === p.x0 || q.x0 === p.x1)) {
      out[i] = { y0: q.y0, y1: q.y1, x0: Math.min(q.x0, p.x0), x1: Math.max(q.x1, p.x1) };
      return out;
    }
  }
  out.push({ ...p });
  return out;
}

/**
 * Slice of piece P for an adjacent storage room that shares a full side of P (up to the storage target area, on the
 * 125-mm grid), leaving a rest of at least `keep` depth for the day room. Null when no storage room qualifies.
 */
function storageSlice(
  P: Rect,
  rooms: readonly RoomRect[],
  params: UnitParams,
  zimmer: number,
  keep: number,
): { tag: string; slice: Rect; rest: Rect } | null {
  for (const r of rooms) {
    if (r.type !== 'ABSTELL') continue;
    const need = params.room('ABSTELL', zimmer).targetA - area(r.rects, params.wall);
    if (need <= 0) continue;
    for (const q of r.rects) {
      const s = sharedSegment(q, P);
      if (!s) continue;
      const horiz = s.a.y === s.b.y;
      const len = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
      if (len !== (horiz ? P.x1 - P.x0 : P.y1 - P.y0)) continue;
      const depth = horiz ? P.y1 - P.y0 : P.x1 - P.x0;
      let t = Math.ceil(need / Math.max(1, len - params.wall) / 125) * 125;
      t = Math.min(t, depth - keep);
      if (t < 250) continue;
      if (horiz) {
        const fromLow = s.a.y === P.y0;
        return fromLow
          ? { tag: r.tag, slice: { ...P, y1: P.y0 + t }, rest: { ...P, y0: P.y0 + t } }
          : { tag: r.tag, slice: { ...P, y0: P.y1 - t }, rest: { ...P, y1: P.y1 - t } };
      }
      const fromLow = s.a.x === P.x0;
      return fromLow
        ? { tag: r.tag, slice: { ...P, x1: P.x0 + t }, rest: { ...P, x0: P.x0 + t } }
        : { tag: r.tag, slice: { ...P, x0: P.x1 - t }, rest: { ...P, x1: P.x1 - t } };
    }
  }
  return null;
}

const area = (rs: readonly Rect[], wall: number): number =>
  rs.reduce((a, r) => a + Math.max(0, r.x1 - r.x0 - wall) * Math.max(0, r.y1 - r.y0 - wall), 0);

/**
 * Wohnflur variant of one derivation (canonical frame) or null when the layout does not allow it (no Diele piece
 * between entrance and Flur that borders the day room, contacts lost, no certified wohnflur instance, EV-PASSAGE).
 */
export function wohnflurVariant(
  d: UnitDerivation,
  ctx: SlotContext,
  cert: LibraryCertification,
  params: UnitParams,
): UnitDerivation | null {
  const variants = (cert.instancesByType[ctx.unitType] ?? []).filter((i) => i.variant?.id === 'wohnflur');
  if (!variants.length) return null;
  const f = frameOf(ctx, 'canon');
  if (!f.entry) return null;
  const byTag = new Map(d.rooms.map((r) => [r.tag, r]));
  const dl = d.rooms.find((r) => r.type === 'DIELE');
  const fl = d.rooms.find((r) => r.type === 'FLUR');
  if (!dl || !fl || dl.rects.length < 2) return null;
  const dFl = d.intents.find((i) => (i.a === dl.tag && i.b === fl.tag) || (i.b === dl.tag && i.a === fl.tag));
  if (!dFl) return null;
  const pass = params.passage.clear + params.wall;
  // day room: has an access edge to the Diele and touches the Flur
  const days = d.rooms
    .filter(
      (r) =>
        isDayRoom(r) &&
        d.intents.some(
          (i) =>
            (i.kind === 'door' || i.kind === 'open') &&
            ((i.a === r.tag && i.b === dl.tag) || (i.b === r.tag && i.a === dl.tag)),
        ),
    )
    .sort((a, b) => (DAY_ORDER[a.type] as number) - (DAY_ORDER[b.type] as number) || (a.tag < b.tag ? -1 : 1));
  const e = f.entry;
  const onEntry = (q: Rect): boolean => {
    if (e.side === 'S') return q.y0 === e.c && Math.min(q.x1, e.hi) > Math.max(q.x0, e.lo);
    if (e.side === 'N') return q.y1 === e.c && Math.min(q.x1, e.hi) > Math.max(q.x0, e.lo);
    if (e.side === 'W') return q.x0 === e.c && Math.min(q.y1, e.hi) > Math.max(q.y0, e.lo);
    return q.x1 === e.c && Math.min(q.y1, e.hi) > Math.max(q.y0, e.lo);
  };
  for (const w of days) {
    // the Diele piece to give away: not at the entrance, borders the day room (L-extension) and the Flur
    const pieces = dl.rects
      .map((q, i) => ({ q, i }))
      .filter(({ q }) => !onEntry(q) && contact([q], w.rects) >= pass && contact([q], fl.rects) > 0)
      .sort((a, b) => (b.q.x1 - b.q.x0) * (b.q.y1 - b.q.y0) - (a.q.x1 - a.q.x0) * (a.q.y1 - a.q.y0) || a.i - b.i);
    for (const { q: P, i: pi } of pieces) {
      const rest = dl.rects.filter((_, i) => i !== pi);
      if (!rest.length || !rest.some(onEntry) || !connected(rest, pass)) continue;
      if (area(rest, params.wall) < params.room('DIELE', ctx.rooms).minA) continue;
      // a storage room along a full side of the piece first takes a slice up to its target area (no 37-m² Wohnküche);
      // without the slice when it would cut the day room off the Diele
      const slice = storageSlice(P, d.rooms, params, ctx.rooms, pass);
      for (const split of slice ? [slice, null] : [null]) {
        const wr = mergeInto(w.rects, split ? split.rest : P);
        const next: RoomRect[] = d.rooms.map((r) =>
          r.tag === dl.tag
            ? { ...r, rects: rest }
            : r.tag === w.tag
              ? { ...r, rects: wr }
              : split && r.tag === split.tag
                ? { ...r, rects: mergeInto(r.rects, split.slice) }
                : r,
        );
        // every remaining access edge keeps its contact; the new day room – Flur door fits
        const intents: DoorIntent[] = d.intents.filter((i) => i !== dFl).map((i) => ({ ...i }));
        intents.push({ a: w.tag, b: fl.tag, kind: 'door' });
        const nb = new Map(next.map((r) => [r.tag, r]));
        let ok = true;
        for (const i of intents) {
          if (i.kind !== 'door' && i.kind !== 'open') continue;
          const A = nb.get(i.a);
          const B = nb.get(String(i.b));
          if (!A || !B) continue;
          if (A.tag !== dl.tag && B.tag !== dl.tag && !(i.a === w.tag && i.b === fl.tag)) continue;
          if (contact(A.rects, B.rects) < (i.kind === 'open' ? params.openMin : params.doorInt)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const sig = intentSig(intents);
        const inst = variants.find((v) => instanceSig(v) === sig);
        if (!inst) continue;
        const pr = unitPassage(next, intents, f.entry, params, undefined, passFrameOf(f));
        if (pr && !pr.ok) continue;
        // the guillotine tree follows (rooms = union of the leaves per tag, module-contracts § 4.7.1)
        const t1 = split
          ? retagPiece(d.tree, d.cuts, split.slice, dl.tag, split.tag, 'wfa')
          : { tree: d.tree, cuts: d.cuts };
        const t2 = t1 ? retagPiece(t1.tree, t1.cuts, split ? split.rest : P, dl.tag, w.tag, 'wfb') : null;
        if (!t2) continue;
        const saved = area([P], params.wall) / 1e6;
        return {
          ...d,
          tree: t2.tree,
          cuts: t2.cuts,
          id: makeId('der', ctx.cacheKey, d.patternId, 'wohnflur', d.id),
          instanceId: inst.id,
          rooms: next,
          intents,
          cost: roundScore(d.cost + TIE),
          trace: [
            ...d.trace,
            trace(
              'polish',
              'WOHNFLUR',
              `Wohnflur: ${byTag.get(w.tag)?.type === 'WOHNKUECHE' ? 'Wohnküche' : 'Tagraum'} als Verteiler (Essdiele), Flur von dort erschlossen; ${fmtM2(saved)} Diele ${split ? 'dem Tagraum und dem Abstellraum' : 'dem Tagraum'} zugeschlagen`,
              ['RFC 014 U3', 'C-H3', 'Vorlagenvariante wohnflur'],
              { variant: 'wohnflur', status: inst.variant?.status ?? 'vorlage', savedM2: roundScore(saved) },
            ),
          ],
        };
      }
    }
  }
  return null;
}
