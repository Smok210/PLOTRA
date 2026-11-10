import type { AnchorTarget, BoxSide, Mm, Rect, SlotContext } from '@/model';
import { touchedSides } from '@/geom';
import { shaftSides } from './constraints';
import type { FlexKid } from './flex';
import { frameOf, voidArea, type FCtx, type FLabel } from './frame';
import type { UnitParams } from './params';

export interface Placement {
  rect: Rect;
  /** side of r the anchor touches (canonical remainder order, module-contracts §4.7.4) */
  side: BoxSide;
  contact: Mm;
}

const G = 125;

/** Snaps the free edges of an anchor rect (not on r's boundary, not on the target line) to the 125 grid of the frame. */
function snapAnchor(q: Rect, r: Rect, T: FLabel, f: FCtx, vertical: boolean): Rect | null {
  const snap = (v: number, ph: number): number => ph + Math.round((v - ph) / G) * G;
  const fixedX = (v: number) => v === r.x0 || v === r.x1 || (vertical && v === T.c);
  const fixedY = (v: number) => v === r.y0 || v === r.y1 || (!vertical && v === T.c);
  const out: Rect = {
    x0: fixedX(q.x0) ? q.x0 : snap(q.x0, f.phase.x),
    x1: fixedX(q.x1) ? q.x1 : snap(q.x1, f.phase.x),
    y0: fixedY(q.y0) ? q.y0 : snap(q.y0, f.phase.y),
    y1: fixedY(q.y1) ? q.y1 : snap(q.y1, f.phase.y),
  };
  if (out.x0 < r.x0) out.x0 = r.x0;
  if (out.y0 < r.y0) out.y0 = r.y0;
  if (out.x1 > r.x1) out.x1 = r.x1;
  if (out.y1 > r.y1) out.y1 = r.y1;
  return out.x1 > out.x0 && out.y1 > out.y0 ? out : null;
}

/** Line pieces an anchor may touch. */
export function anchorTargets(to: AnchorTarget, f: FCtx): FLabel[] {
  switch (to) {
    case 'entry':
      return f.entry && f.entry.side ? [f.entry] : [];
    case 'shaft':
      return f.shafts.flatMap(shaftSides);
    case 'core':
      return f.labels.filter((l) => l.side !== null && (l.kind === 'CORE_STAIR' || l.kind === 'CORE_LIFT' || l.kind === 'LANDING'));
    case 'party':
      return f.labels.filter((l) => l.side !== null && l.kind === 'PARTY');
    case 'facadeDay': {
      const a = f.facades.filter((l) => l.side === f.daySide && !l.gallery);
      return a.length ? a : f.facades.filter((l) => l.side === f.daySide);
    }
    case 'facadeNight': {
      const n = f.facades.filter((l) => l.side === f.nightSide && f.nightSide !== f.daySide && !l.gallery);
      if (n.length) return n;
      const o = f.facades.filter((l) => l.side !== f.daySide && !l.gallery);
      return o.length ? o : f.facades.filter((l) => !l.gallery);
    }
  }
}

export type ContactParams = Pick<UnitParams, 'doorEnt' | 'shaftContact'>;

export function minContactFor(to: AnchorTarget, params: ContactParams): Mm {
  switch (to) {
    case 'entry':
      return params.doorEnt;
    case 'shaft':
      return params.shaftContact;
    case 'facadeDay':
    case 'facadeNight':
      return 1000;
    default:
      return 500;
  }
}

/** Candidate sizes: pref (clamped), a larger alternative (+375 mm, within max) and the minimum – the subtree may need more or less room. */
function sizes(k: FlexKid, avail: Mm): Mm[] {
  if (k.rest) return [avail];
  if (k.min > avail) return [];
  const hi = Math.min(k.max ?? avail, avail);
  const a = Math.min(Math.max(k.pref, k.min), hi);
  const b = Math.min(a + 375, hi);
  const out = b > a ? [a, b] : [a];
  if (k.min < a && k.min > 0) out.push(k.min);
  return out;
}

/**
 * ≤ 4 placements of a w×h anchor (w = x extent, h = y extent of the working frame) inside r touching the target
 * with at least the minimum contact. Positions: flush with r's corners, aligned to the target ends, or stretched
 * (within min/max) from a corner until the contact suffices.
 */
export function placementsF(to: AnchorTarget, r: Rect, f: FCtx, params: ContactParams, w: FlexKid, h: FlexKid): Placement[] {
  const minC = minContactFor(to, params);
  const out: (Placement & { dev: number })[] = [];
  const seen = new Set<string>();
  for (const T of anchorTargets(to, f)) {
    if (!T.side) continue;
    const vertical = T.side === 'W' || T.side === 'E';
    // perpendicular kid / along-line kid
    const perpK = vertical ? w : h;
    const alongK = vertical ? h : w;
    const rPerpLo = vertical ? r.x0 : r.y0;
    const rPerpHi = vertical ? r.x1 : r.y1;
    const rAlongLo = vertical ? r.y0 : r.x0;
    const rAlongHi = vertical ? r.y1 : r.x1;
    if (T.c < rPerpLo || T.c > rPerpHi) continue;
    // anchor occupies [c, c + d] (side W/S: room lies on the + side) or [c − d, c]
    const plus = T.side === 'W' || T.side === 'S';
    const availPerp = plus ? rPerpHi - T.c : T.c - rPerpLo;
    if (availPerp <= 0) continue;
    const availAlong = rAlongHi - rAlongLo;
    // perpendicular sizes: pref (+ larger alternative) and sizes whose free edge lands on a nearby void edge
    const perpSizes = sizes(perpK, availPerp);
    if (!perpK.rest) {
      for (const v of f.voids) {
        const crosses = vertical ? v.y0 < rAlongHi && v.y1 > rAlongLo : v.x0 < rAlongHi && v.x1 > rAlongLo;
        if (!crosses) continue;
        for (const e of vertical ? [v.x0, v.x1] : [v.y0, v.y1]) {
          const dd = plus ? e - T.c : T.c - e;
          if (dd < perpK.min || dd > Math.min(perpK.max ?? availPerp, availPerp) || dd >= availPerp) continue;
          if (perpSizes.some((x) => Math.abs(x - dd) <= 750) && !perpSizes.includes(dd)) perpSizes.push(dd);
        }
      }
    }
    for (const d of perpSizes) {
      const baseA = sizes(alongK, availAlong);
      for (const a0 of baseA) {
        const cands: [Mm, Mm][] = [
          [rAlongLo, a0],
          [rAlongHi - a0, a0],
          [Math.max(rAlongLo, Math.min(T.lo, rAlongHi - a0)), a0],
          [Math.max(rAlongLo, Math.min(T.hi - a0, rAlongHi - a0)), a0],
        ];
        // Phase C (4 Zi): minimum overlap with the target (contact = minC) on either side – the neighbouring remainder
        // gets the rest of the length (the night band of a deep end unit needs ≈ 4 m beside a 1,5-m entry interval)
        if (to === 'entry' && !alongK.rest) {
          const ph = vertical ? f.phase.y : f.phase.x;
          const end = ph + Math.ceil((T.lo + minC - ph) / G) * G;
          const start = ph + Math.floor((T.hi - minC - ph) / G) * G;
          cands.push([end - a0, a0], [start, a0]);
        }
        if (!alongK.rest) {
          const maxA = Math.min(alongK.max ?? availAlong, availAlong);
          const s1 = T.lo + minC - rAlongLo; // stretch from the low corner
          if (s1 > a0 && s1 <= maxA) cands.push([rAlongLo, Math.ceil(s1 / 125) * 125 <= maxA ? Math.ceil(s1 / 125) * 125 : s1]);
          const s2 = rAlongHi - (T.hi - minC); // stretch from the high corner
          if (s2 > a0 && s2 <= maxA) {
            const s2g = Math.ceil(s2 / 125) * 125 <= maxA ? Math.ceil(s2 / 125) * 125 : s2;
            cands.push([rAlongHi - s2g, s2g]);
          }
        }
        for (const [pos, a] of cands) {
          if (pos < rAlongLo || pos + a > rAlongHi || a <= 0) continue;
          const cLo = Math.max(pos, T.lo);
          const cHi = Math.min(pos + a, T.hi);
          const contact = Math.max(0, cHi - cLo);
          if (contact < minC) continue;
          // the anchor starts on the target line, or – if the strip between r's edge and the line is void over the
          // contact range (notch in front of the entry) – at r's edge (the void is carved out later)
          const ext = plus ? T.c - rPerpLo : rPerpHi - T.c;
          const variants: Mm[] = [0];
          if (ext > 0) {
            const strip: Rect = vertical
              ? plus ? { x0: rPerpLo, y0: cLo, x1: T.c, y1: cHi } : { x0: T.c, y0: cLo, x1: rPerpHi, y1: cHi }
              : plus ? { x0: cLo, y0: rPerpLo, x1: cHi, y1: T.c } : { x0: cLo, y0: T.c, x1: cHi, y1: rPerpHi };
            if (voidArea(strip, f.voids) >= (strip.x1 - strip.x0) * (strip.y1 - strip.y0)) variants.push(ext);
          }
          for (const e of variants) {
          const dd = d + e;
          const p0 = plus ? T.c - e : T.c - d;
          const raw: Rect = vertical ? { x0: p0, y0: pos, x1: p0 + dd, y1: pos + a } : { x0: pos, y0: p0, x1: pos + a, y1: p0 + dd };
          const rect = snapAnchor(raw, r, T, f, vertical);
          if (!rect) continue;
          const cc = Math.max(0, Math.min(vertical ? rect.y1 : rect.x1, T.hi) - Math.max(vertical ? rect.y0 : rect.x0, T.lo));
          if (cc < minC) continue;
          if (rect.x0 < r.x0 || rect.y0 < r.y0 || rect.x1 > r.x1 || rect.y1 > r.y1) continue;
          if (rect.x0 === r.x0 && rect.y0 === r.y0 && rect.x1 === r.x1 && rect.y1 === r.y1) continue;
          const touched = touchedSides(rect, r);
          if (!touched.length) continue;
          const side = touched.includes(T.side) ? T.side : (touched[0] as BoxSide);
          const key = `${rect.x0},${rect.y0},${rect.x1},${rect.y1}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ rect, side, contact, dev: Math.abs(a - alongK.pref) + Math.abs(d - perpK.pref) });
          }
        }
      }
    }
  }
  out.sort(
    (p, q) =>
      Math.min(q.contact, 2 * minC) - Math.min(p.contact, 2 * minC) ||
      p.dev - q.dev ||
      p.rect.y0 - q.rect.y0 ||
      p.rect.x0 - q.rect.x0 ||
      p.rect.y1 - q.rect.y1 ||
      p.rect.x1 - q.rect.x1,
  );
  // the best 4 by contact, plus up to 2 minimum-overlap entry placements (they always rank last on contact)
  const top = out.slice(0, 4);
  if (to === 'entry') {
    const extra = out.slice(4).filter((p) => p.contact < minC + 250).slice(0, 2);
    top.push(...extra);
  }
  return top.map(({ rect, side, contact }) => ({ rect, side, contact }));
}

/** Default minimum contacts when no profile is at hand: entrance 0,90 + 2 · 0,10 m (design.doorClear), shaft 0,60 m (C-H8). */
const DEFAULT_CONTACT: ContactParams = { doorEnt: 1100, shaftContact: 600 };

/**
 * Public contract: ≤ 4 anchor placements (canonical frame of ctx). The contract signature carries no profile; pass
 * `params` (gen/unit's resolved profile values) for profile-exact contact minima.
 */
export function anchorPlacements(to: AnchorTarget, r: Rect, ctx: SlotContext, w: FlexKid, h: FlexKid, params?: ContactParams): Rect[] {
  // the contract keeps ≤ 4 (the engine may add 2 minimum-overlap entry placements internally, Phase C round 1)
  return placementsF(to, r, frameOf(ctx, 'canon'), params ?? DEFAULT_CONTACT, w, h).slice(0, 4).map((p) => p.rect);
}
