import type { BoxSide, Rect, RoomRect, SlotContext, UnitDerivation } from '@/model';
import { GRID_MM } from '@/model';
import { fmtM2, makeId, roundScore, trace } from '@/core';
import { retagPiece } from './retag';
import type { UnitParams } from './engine/params';
import { LOGGIA_DEPTH_MM } from './loggiaTrigger';

/**
 * Loggia-Einschnitt (Nutzer 13.12.2026: „Bei tiefen Baukörpern mit Loggien statt Balkonen arbeiten, um Licht weiter in
 * die Tiefe der Wohnung zu bringen“; „ab 14 oder 15 m Tiefe dürfen auch Loggien direkt über den Generator erscheinen“).
 * In deep slots most layouts come from the fallbacks (GENERIC, zone search), whose layouts carry no loggia; the hand
 * loggia patterns rarely derive there. Every layout without loggia is therefore offered a second time with a loggia cut
 * into the living room at the day facade: the room piece at the facade (LOGGIA_DEPTH_MM deep, the full width of the
 * piece, at most MAX_WIDTH) becomes the loggia leaf 'f' (gen/detail builds the loggia from the FREISITZ room, windows of
 * the room behind open into it). The variant follows its base layout; without the penalty `loggiaWanted` of the base it
 * ranks ahead of it, the floor score decides.
 */

const LOGGIA_TAG = 'f';
const TMP_TAG = '~loggia';
const hull = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
/** widest loggia cut into the living room (mm); wider pieces get a loggia of this width at one end */
const MAX_WIDTH = 4500;
/** narrowest loggia (mm), as the editor (planedit LOGGIA_MIN_WIDTH_M) */
const MIN_WIDTH = 1500;
/** full-width cut: the room behind keeps at least this depth (mm), as the editor (planedit LOGGIA_ROOM_REST_M) */
const REST_DEPTH = 2400;
/**
 * partial cut (L-shaped room): the room keeps this much facade beside the loggia and this depth behind it (mm). Behind the loggia
 * the room stays as deep as behind a full-width cut (Nutzer 13.12.2026: „Die verbleibenden Flächen rund um die Loggia sollten alle
 * noch gut nutzbar und zu möblieren sein“ – a 1 m strip behind the loggia is only a passage), as the editor (planedit
 * LOGGIA_BESIDE_MIN_M, LOGGIA_ROOM_REST_M)
 */
const BESIDE_MIN = 2500;
const BEHIND_MIN = REST_DEPTH;
const LIVING_ORDER = ['WOHNEN', 'WOHNKUECHE'] as const;

const area = (rs: readonly Rect[], wall: number): number =>
  rs.reduce((a, r) => a + Math.max(0, r.x1 - r.x0 - wall) * Math.max(0, r.y1 - r.y0 - wall), 0);

/** the piece of `q` at the day facade `side` (coordinate `edge`), `depth` deep, or null when q does not touch it */
function facadePiece(q: Rect, side: BoxSide, edge: number, depth: number): { piece: Rect; rest: Rect; width: number; lo: number } | null {
  switch (side) {
    case 'S': return q.y0 === edge ? { piece: { ...q, y1: q.y0 + depth }, rest: { ...q, y0: q.y0 + depth }, width: q.x1 - q.x0, lo: q.x0 } : null;
    case 'N': return q.y1 === edge ? { piece: { ...q, y0: q.y1 - depth }, rest: { ...q, y1: q.y1 - depth }, width: q.x1 - q.x0, lo: q.x0 } : null;
    case 'W': return q.x0 === edge ? { piece: { ...q, x1: q.x0 + depth }, rest: { ...q, x0: q.x0 + depth }, width: q.y1 - q.y0, lo: q.y0 } : null;
    case 'E': return q.x1 === edge ? { piece: { ...q, x0: q.x1 - depth }, rest: { ...q, x1: q.x1 - depth }, width: q.y1 - q.y0, lo: q.y0 } : null;
  }
}

/** rects edge-connected (shared edge piece > 0) */
function connected(rs: readonly Rect[]): boolean {
  if (rs.length <= 1) return true;
  const touch = (a: Rect, b: Rect): boolean => {
    const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    return (ox > 0 && oy === 0) || (oy > 0 && ox === 0);
  };
  const seen = new Set<number>([0]);
  const todo = [0];
  while (todo.length) {
    const i = todo.pop()!;
    rs.forEach((b, j) => {
      if (!seen.has(j) && touch(rs[i]!, b)) (seen.add(j), todo.push(j));
    });
  }
  return seen.size === rs.length;
}

/** the room depth perpendicular to the facade */
const depthOf = (q: Rect, side: BoxSide): number => (side === 'S' || side === 'N' ? q.y1 - q.y0 : q.x1 - q.x0);

export function loggiaCutVariant(d: UnitDerivation, ctx: SlotContext, params: UnitParams): UnitDerivation | null {
  if (d.rooms.some((r) => r.type === 'FREISITZ')) return null;
  const depth0 = Math.max(params.freisitz.minDepth, Math.min(LOGGIA_DEPTH_MM, params.freisitz.maxDepth));
  // cuts lie on the 125-mm grid (the slot edge need not: 15,30 m deep strips): the loggia depth is the grid line nearest to
  // depth0 from the facade, within the FREISITZ depth band
  const gridDepth = (edge: number, dir: 1 | -1): number | null => {
    const c = Math.round((edge + dir * depth0) / GRID_MM) * GRID_MM;
    for (const v of [c, c + dir * GRID_MM, c - dir * GRID_MM]) {
      const dd = Math.abs(v - edge);
      if (dd >= params.freisitz.minDepth && dd <= params.freisitz.maxDepth) return dd;
    }
    return null;
  };
  const b = ctx.box;
  const edgeOf = (side: BoxSide): number => (side === 'S' ? b.y0 : side === 'N' ? b.y1 : side === 'W' ? b.x0 : b.x1);
  // the facade stretches of the slot (no gallery facade), day side first
  const facades = ctx.labels
    .filter((l) => l.kind === 'FACADE' && l.side && l.side !== ctx.galleryFacadeSide)
    .sort((a, c) => (a.side === ctx.daySide ? 0 : 1) - (c.side === ctx.daySide ? 0 : 1));
  if (!facades.length) return null;
  for (const type of LIVING_ORDER) {
    for (const r of d.rooms.filter((x) => x.type === type)) {
      for (const lab of facades) {
        const side = lab.side as BoxSide;
        const along = side === 'S' || side === 'N';
        for (let qi = 0; qi < r.rects.length; qi++) {
          const q = r.rects[qi] as Rect;
          const depth = gridDepth(edgeOf(side), side === 'S' || side === 'W' ? 1 : -1);
          if (depth === null) continue;
          const fp = facadePiece(q, side, edgeOf(side), depth);
          if (!fp) continue;
          const lo = Math.max(fp.lo, lab.interval.lo), hi = Math.min(fp.lo + fp.width, lab.interval.hi);
          const D = depthOf(q, side);
          const cands: { piece: Rect; rest: Rect[] }[] = [];
          // full width: the room stays a rectangle behind the loggia
          if (lo === fp.lo && hi === fp.lo + fp.width && fp.width <= MAX_WIDTH && fp.width >= MIN_WIDTH && D - depth >= REST_DEPTH) cands.push({ piece: fp.piece, rest: [fp.rest] });
          // partial: the loggia at one end of the facade piece, the room keeps facade beside it (L)
          const w = Math.min(MAX_WIDTH, hi - lo - BESIDE_MIN);
          if (r.rects.length === 1 && w >= MIN_WIDTH && D - depth >= BEHIND_MIN) {
            for (const end0 of [lo, hi - w]) {
              if (end0 !== fp.lo && end0 + w !== fp.lo + fp.width) continue;
              // the inner cut of the loggia on the grid (the loggia gets narrower, not the room)
              const atLo = end0 === fp.lo;
              const inner = atLo ? Math.floor((end0 + w) / GRID_MM) * GRID_MM : Math.ceil(end0 / GRID_MM) * GRID_MM;
              const end = atLo ? end0 : inner;
              const wg = atLo ? inner - end0 : end0 + w - inner;
              if (wg < MIN_WIDTH) continue;
              const pc = along ? { ...fp.piece, x0: end, x1: end + wg } : { ...fp.piece, y0: end, y1: end + wg };
              const behind = along ? { ...fp.rest, x0: end, x1: end + wg } : { ...fp.rest, y0: end, y1: end + wg };
              const beside = along ? (atLo ? { ...q, x0: end + wg } : { ...q, x1: end }) : atLo ? { ...q, y0: end + wg } : { ...q, y1: end };
              cands.push({ piece: pc, rest: [behind, beside] });
            }
          }
          if (!cands.length) continue;
          for (const cut of cands) {
            const rects = [...r.rects.slice(0, qi), ...cut.rest, ...r.rects.slice(qi + 1)];
            if (area(rects, params.wall) < params.room(type, ctx.rooms).minA) continue;
            // der Raum bleibt zusammenhängend (Punkthaus tief 15.12.2026: L-Wohnküche, der Einschnitt nahm das Verbindungsstück – das
            // zweite Rechteck hing nur noch über Eck, im Plan blieb eine leere Zelle)
            if (!connected(rects)) continue;
            const loggiaArea = area([cut.piece], 0);
            if (loggiaArea < params.freisitz.minArea) continue;
            // partial cut: the column (loggia + room behind) first, then the loggia off the column – one cut per step
            const col = cut.rest.length === 2 ? hull(cut.piece, cut.rest[0] as Rect) : null;
            const t0 = col ? retagPiece(d.tree, d.cuts, col, r.tag, TMP_TAG, 'lk') : null;
            const t1 = t0 ? retagPiece(t0.tree, t0.cuts, cut.piece, TMP_TAG, LOGGIA_TAG, 'lc') : null;
            const t = col ? (t1 ? retagPiece(t1.tree, t1.cuts, cut.rest[0] as Rect, TMP_TAG, r.tag, 'lb') : null) : retagPiece(d.tree, d.cuts, cut.piece, r.tag, LOGGIA_TAG, 'lc');
            if (!t) continue;
            const rooms: RoomRect[] = [...d.rooms.map((x) => (x === r ? { ...x, rects } : x)), { tag: LOGGIA_TAG, type: 'FREISITZ' as const, rects: [cut.piece] }]
              .sort((a, c) => (a.tag < c.tag ? -1 : a.tag > c.tag ? 1 : 0));
            const { loggiaWanted, ...costTerms } = d.costTerms as Record<string, number>;
            return {
              ...d,
              id: makeId('der', ctx.cacheKey, d.patternId, 'loggia', d.id),
              rooms,
              tree: t.tree,
              cuts: t.cuts,
              cost: roundScore(d.cost - (loggiaWanted ?? 0)),
              costTerms,
              trace: [
                ...d.trace,
                trace('polish', 'LOGGIA_CUT', `Loggia ${fmtM2(loggiaArea / 1e6)} in ${type === 'WOHNEN' ? 'den Wohnraum' : 'die Wohnküche'} an der Fassade eingeschnitten (tiefe Wohnung: Licht weiter in die Tiefe)`, ['RFC 017 § 11', 'Nutzer 13.12.2026']),
              ],
            };
          }
        }
      }
    }
  }
  return null;
}
