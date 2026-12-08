import { NOISE_QUIET_TERM, hasNightData, nightSleepNoiseCost, patternSleepNoiseCost, quietestOf, sleepClassOf } from '../noise';
import type { BoxSide, ContactGroup, CostTerms, ProfileView, Rect, Rejection, RoomType, RuleId, SlotContext } from '@/model';
import { fmtM, fmtM2, rejection, roundScore, roomHardCap, roomHardPctDe } from '@/core';
import type { Mm } from '@/model';
import { contactLen, facadeContact, frameOf, rectContact, voidArea, type FCtx } from './frame';
import { bestDecomposition, carvePieces, decompositions } from './tree';
import { unitParams, windowNeed, type UnitParams } from './params';
import { NIGHT_TYPES, isLiving } from './tags';

export type RoomCost = { ok: true; cost: number; terms: CostTerms } | { ok: false; rejection: Rejection };

/** Internal (allocation-light) result of a room evaluation. */
export type RoomEval =
  | { ok: true; cost: number; terms: CostTerms }
  | { ok: false; ruleId: RuleId; group: ContactGroup; measured: number; required: number; message_de: string };

export interface RoomEvalOpts {
  zimmer: number;
  /** piece of an L-room (same tag in several leaves): area and facade are checked on the union later */
  partial: boolean;
  /** pre-repair evaluation: small deficits (≤ 250 mm / 15 %) are tolerated, contact repair fixes them */
  lenient: boolean;
  /** Diele and Flur are one open corridor (a Zimmer opens to the Diele): a Diele arm keeps the corridor width */
  corridorDiele?: boolean;
  /** extra area to add (other pieces of the same room) when checking the union */
  extraArea?: number;
  /** extra facade contact from other pieces */
  extraFacade?: number;
  /** room tag: a merged room containing a habitable member ('k+e', 'e+w') is an Aufenthaltsraum (LBO-FENSTER) */
  tag?: string;
  /** RFC 017: loggia leaves of the unit – a room side on a loggia counts as facade (window into the open loggia);
   *  the daylight depth (A-01) of a room lit only through the loggia includes the loggia depth */
  loggia?: readonly Rect[];
  /** RFC 017: day-facade contact of the other pieces of an L-shaped living room (orientation on the union) */
  extraDay?: Mm;
  /** RFC 023: leaf check of a loggia pattern before the loggia exists – a room lit only through the loggia (behind the
   *  loggia band) has no facade yet; its window is checked on the derivation with `loggia` */
  deferFacade?: boolean;
  /** RFC 023 R7: room at the gallery with a Luftraum (Aussparung) in front of its window – the gallery side is a facade */
  galleryRecess?: boolean;
}

/** Aufenthaltsraum: habitable type, or a merged tag with a habitable member (Essen/Wohnen), as rules/checks do. */
export function isHabitableRoom(type: RoomType, tag: string | undefined, params: UnitParams, zimmer: number): boolean {
  if (params.room(type, zimmer).habitable) return true;
  if (!tag || !tag.includes('+')) return false;
  const m = tag.split('+');
  return m.includes('e') || m.includes('w');
}

const LABEL: Partial<Record<RoomType, string>> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', KOCHNISCHE: 'Kochnische', SCHLAFEN: 'Schlafen',
  ZIMMER: 'Zimmer', SCHALTZIMMER: 'Schaltzimmer', DIELE: 'Diele', FLUR: 'Flur', BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstellraum',
};
export const roomLabel = (t: RoomType): string => LABEL[t] ?? t;

/**
 * Geometric cost of a room rectangle (wall-axis coordinates of the working frame f).
 * Hard: minimum width/area per mode (B2), habitable ⇒ facade contact ≥ window need (C-H6/LBO-FENSTER), night rooms
 * not only on a gallery facade (C-H7). Soft: area vs. target, aspect, daylight depth (A-01), C-S9, D-05.
 */
/**
 * Half wall thickness on each side of an axis rect as gen/detail insets it: outer walls 0 (rooms end at their inner
 * face), party/core walls on the slot boundary or a notch half their thickness, inner walls half the inner wall.
 */
export function insets(r: Rect, f: FCtx, params: UnitParams, loggia?: readonly Rect[]): { x: Mm; y: Mm } {
  return { x: sideInset(r, 'W', f, params, loggia) + sideInset(r, 'E', f, params, loggia), y: sideInset(r, 'S', f, params, loggia) + sideInset(r, 'N', f, params, loggia) };
}

/** Shared edge length of side `s` of `r` with the loggia rects (RFC 017: the loggia wall is an outer wall). */
function loggiaContact(r: Rect, s: 'S' | 'N' | 'W' | 'E', loggia: readonly Rect[]): Mm {
  let c = 0;
  for (const l of loggia) {
    if (s === 'S' && l.y1 === r.y0) c += Math.max(0, Math.min(r.x1, l.x1) - Math.max(r.x0, l.x0));
    if (s === 'N' && l.y0 === r.y1) c += Math.max(0, Math.min(r.x1, l.x1) - Math.max(r.x0, l.x0));
    if (s === 'W' && l.x1 === r.x0) c += Math.max(0, Math.min(r.y1, l.y1) - Math.max(r.y0, l.y0));
    if (s === 'E' && l.x0 === r.x1) c += Math.max(0, Math.min(r.y1, l.y1) - Math.max(r.y0, l.y0));
  }
  return c;
}

/** Inset of one side of an axis rect (see `insets`). */
export function sideInset(r: Rect, s: 'S' | 'N' | 'W' | 'E', f: FCtx, params: UnitParams, loggia?: readonly Rect[]): Mm {
  const half = Math.ceil(params.wall / 2);
  const len = s === 'S' || s === 'N' ? r.x1 - r.x0 : r.y1 - r.y0;
  let fac = 0;
  let gal = 0;
  for (const l of f.facades) if (l.side === s) {
    if (l.gallery) gal += contactLen(r, l);
    else fac += contactLen(r, l);
  }
  if (fac * 2 >= len) return 0;
  // the gallery wall lies on the slot boundary (wall axis), gen/detail insets by half its thickness
  if (gal * 2 >= len) return params.halfGallery;
  // RFC 017: the wall to a loggia is an outer wall on the leaf edge (gen/detail walls.ts 'wall:outer:loggia'), the
  // room ends half its thickness inside – with the inner-wall inset the engine measured 3,03 m where the floor check
  // found 2,90 m (B2-MINWIDTH hard, Loggia-Mitte)
  if (loggia && loggiaContact(r, s, loggia) * 2 >= len) return params.halfGallery;
  const onBox = s === 'S' ? r.y0 === f.box.y0 : s === 'N' ? r.y1 === f.box.y1 : s === 'W' ? r.x0 === f.box.x0 : r.x1 === f.box.x1;
  let onVoid = false;
  for (const v of f.voids) {
    if (s === 'S' && v.y1 === r.y0 && v.x0 < r.x1 && v.x1 > r.x0) onVoid = true;
    if (s === 'N' && v.y0 === r.y1 && v.x0 < r.x1 && v.x1 > r.x0) onVoid = true;
    if (s === 'W' && v.x1 === r.x0 && v.y0 < r.y1 && v.y1 > r.y0) onVoid = true;
    if (s === 'E' && v.x0 === r.x1 && v.y0 < r.y1 && v.y1 > r.y0) onVoid = true;
  }
  return onBox || onVoid ? params.halfParty : half;
}

/** Clear width of the arm of an L-shaped merged living room ('e+w' behind the kitchen bay, D4): 1,20 m passage. */
export const LIVING_ARM_MIN_W: Mm = 1200;
/**
 * Clear width of a Diele arm (one of several Diele leaves): the Flur target width 1,10 m (Nutzer, 02.11.2026) – the free
 * rectangle of the Diele (1,40 m) holds for its main piece at the Wohnungstür (evaluate: union), not for the strip
 * that runs on along the Flur band
 */
export const DIELE_ARM_MIN_W: Mm = 1100;

/**
 * Minimum clear width of a leaf that is an arm of a merged room (null: the room's own minimum width). A Diele arm only
 * where Diele and Flur are one open corridor (`corridorDiele`, contracts with a Zimmer at the Diele) – elsewhere the
 * Diele keeps its free rectangle in every piece (measured: G9/Phase E lost variants with it everywhere).
 */
export function armMinW(type: RoomType, tag: string | undefined, partial: boolean, corridorDiele = false): Mm | null {
  if (isLivingArm(type, tag, partial)) return LIVING_ARM_MIN_W;
  if (partial && corridorDiele && type === 'DIELE') return DIELE_ARM_MIN_W;
  return null;
}

/** The contract makes Diele and Flur one open corridor: a Zimmer opens to the Diele (graph/expand templateEdges). */
export function hasCorridorDiele(intents: readonly { a: string; b: string; kind: string }[]): boolean {
  return intents.some((i) => i.kind === 'door' && i.a === 'd' && /^z\d$/.test(i.b));
}

/**
 * true for a piece (one of several leaves) of a merged living room ('e+w'): the arm behind a kitchen bay (D4), and for
 * a piece of an L-shaped Wohnen or Schlafen: the arm up to the Flur beside the Abstellraum / the Tageslichtbad
 * (Riegel-Endwohnung, Büroskizze 02.11.2026). Its minimum width is the passage width and its minimum area is not a minimum length – both hold for
 * the whole room.
 */
export function isLivingArm(type: RoomType, tag: string | undefined, partial: boolean): boolean {
  return partial && (((tag ?? '').includes('+') && isLiving(type)) || type === 'WOHNEN' || type === 'SCHLAFEN');
}

/** Net (clear) width and depth of an axis rect. */
export function netDims(r: Rect, f: FCtx, params: UnitParams, loggia?: readonly Rect[]): { w: Mm; h: Mm } {
  const i = insets(r, f, params, loggia);
  return { w: r.x1 - r.x0 - i.x, h: r.y1 - r.y0 - i.y };
}

export function roomEval(type: RoomType, r: Rect, f: FCtx, params: UnitParams, o: RoomEvalOpts): RoomEval {
  const rp = params.room(type, o.zimmer);
  const nd = netDims(r, f, params, o.loggia);
  const w = nd.w;
  const h = nd.h;
  const short = Math.min(w, h);
  const slackW = o.lenient ? 250 : 0;
  // D4 (kitchen variants): the arm of an L-shaped Wohnen/Essen behind the kitchen bay (Essplatz-/Durchgangszone) is a
  // piece of a merged living room – it keeps a passage width, the room's minimum width holds for its main piece
  const arm = armMinW(type, o.tag, o.partial, o.corridorDiele);
  const minW = arm !== null ? Math.min(rp.minW, arm) : rp.minW;
  if (short < minW - slackW) {
    return { ok: false, ruleId: 'B2-MINWIDTH', group: 'minWidth', measured: short, required: minW, message_de: `${roomLabel(type)}: Breite ${fmtM(Math.max(0, short))} < ${fmtM(minW)}` };
  }
  // a void (notch, shaft) inside the rect: the remaining main piece keeps the minimum width (inscribed width, B2);
  // narrow side pieces only cost (they are measured piece by piece downstream)
  let sliver = 0;
  if (f.voids.length && voidArea(r, f.voids) > 0) {
    const carved = carvePieces(r, f.voids);
    for (const pc of bestDecomposition(carved)) {
      const pd = netDims(pc, f, params, o.loggia);
      if (Math.min(pd.w, pd.h) < rp.minW) sliver += 1.5;
    }
    // inscribed width ≈ the widest piece over the decomposition candidates
    let mainShort = 0;
    for (const dec of decompositions(carved)) for (const pc of dec) {
      const pd = netDims(pc, f, params, o.loggia);
      mainShort = Math.max(mainShort, Math.min(pd.w, pd.h));
    }
    if (!o.partial && carved.length && mainShort < rp.minW - slackW) {
      return { ok: false, ruleId: 'B2-MINWIDTH', group: 'minWidth', measured: mainShort, required: rp.minW, message_de: `${roomLabel(type)}: Breite neben Schacht/Kerbe ${fmtM(Math.max(0, mainShort))} < ${fmtM(rp.minW)}` };
    }
  }
  const va = f.voids.length ? voidArea(r, f.voids) : 0;
  const area = Math.max(0, w * h - va) + (o.extraArea ?? 0);
  if (!o.partial && area < rp.minA * (o.lenient ? 0.85 : 1)) {
    return { ok: false, ruleId: 'B2-MINAREA', group: 'minArea', measured: area, required: rp.minA, message_de: `${roomLabel(type)}: Fläche ${fmtM2(area / 1e6)} < ${fmtM2(rp.minA / 1e6)}` };
  }
  // HARD upper area (RoomSpec.maxArea: WC 3,8 m², D3); checked after the contact repair only (lenient = pre-repair
  // pass), never on merged rooms or pieces of L-rooms
  if (!o.lenient && !o.partial && !(o.tag ?? '').includes('+') && rp.hardMaxA !== null && area > rp.hardMaxA) {
    return { ok: false, ruleId: type === 'WC' ? 'EV-WC-MAX' : 'B2-MAXAREA', group: 'minArea', measured: area, required: rp.hardMaxA, message_de: `${roomLabel(type)}: Fläche ${fmtM2(area / 1e6)} > Höchstmaß ${fmtM2(rp.hardMaxA / 1e6)}` };
  }
  // NUTZER 05.11.2026: an Aufenthaltsraum never more than ROOM_OVER_HARD_FACTOR × the plausibility cap (merged rooms:
  // cap + 8 m² as the zone search) – hard after the repair (B2-MAXAREA-HART in the report, G = 0)
  // Wohnhalle (Nutzer 08.12.2026): the stand-alone Essbereich 'e' is the hall – Essplatz plus the circulation to the rooms –
  // and gets twice the allowance of a merged room (Swiss Dwellings v3: Hallen mit Essplatz 20–30 m²)
  const hall = type === 'ESSEN' && o.tag === 'e';
  const hardCap = roomHardCap(rp.capA + (hall ? 16e6 : (o.tag ?? '').includes('+') ? 8e6 : 0), type);
  if (!o.lenient && !o.partial && area > hardCap) {
    return { ok: false, ruleId: 'B2-MAXAREA', group: 'minArea', measured: area, required: hardCap, message_de: `${roomLabel(type)}: Fläche ${fmtM2(area / 1e6)} > Höchstfläche ${fmtM2(hardCap / 1e6)} (Spanne + ${roomHardPctDe(type)})` };
  }
  const night = NIGHT_TYPES.has(type);
  const terms: CostTerms = {};
  // RFC 017: contact with a loggia leaf (shared edge) is a window into the open loggia – full facade for LBO-FENSTER
  let facLoggia = 0;
  let loggiaDepth = 0;
  let loggiaAxis: 'x' | 'y' = 'y';
  for (const lr of o.loggia ?? []) {
    const c = rectContact(r, lr);
    if (c <= 0) continue;
    facLoggia += c;
    const shareY = r.y1 === lr.y0 || lr.y1 === r.y0;
    const d = shareY ? lr.y1 - lr.y0 : lr.x1 - lr.x0;
    if (d > loggiaDepth) {
      loggiaDepth = d;
      loggiaAxis = shareY ? 'y' : 'x';
    }
  }
  const facDirect = facadeContact(r, f, false) + (o.extraFacade ?? 0);
  const facAll = facDirect + facLoggia;
  const habitable = isHabitableRoom(type, o.tag, params, o.zimmer);
  // Wohnhalle: the hall is always open to the Wohnen (contracts C2/C3_HALLE, open e–w) and is lit through it – one
  // Aufenthaltsraum with the Wohnen in the sense of the LBO, no window of its own
  if (habitable && !o.partial && !o.deferFacade && !hall) {
    const fac = night && !o.galleryRecess ? facadeContact(r, f, true) + (o.extraFacade ?? 0) + facLoggia : facAll;
    if (fac <= 0) {
      if (night && facAll > 0) return { ok: false, ruleId: 'C-H7', group: 'gallery', measured: 0, required: 1, message_de: `${roomLabel(type)}: Fenster nur zum Laubengang möglich` };
      return { ok: false, ruleId: 'LBO-AUFENTHALT-FASSADE', group: 'facadeWindow', measured: 0, required: 1, message_de: `${roomLabel(type)}: kein Fassadenkontakt` };
    }
    const need = windowNeed(params, area);
    if (fac < need - (o.lenient ? 375 : 0)) {
      return { ok: false, ruleId: 'LBO-FENSTER', group: 'facadeWindow', measured: fac, required: need, message_de: `Fensterbedarf ${roomLabel(type)} ${fmtM(need)} > Fassadenanteil ${fmtM(fac)}` };
    }
  }
  // ---------- soft ----------
  const d = (area - rp.targetA) / Math.max(1, rp.targetA);
  const circ = type === 'DIELE' || type === 'FLUR' || type === 'ABSTELL' || type === 'BAD' || type === 'WC';
  // oversize: linear and capped (a large room is a weak defect), undersize: quadratic
  // Integrator round 1 (Phase E, D_KS): bedrooms/kitchens convex above the target (+ 0,12 · d²), the living room stays
  // linear – the surplus of a large slot goes to the living room or is spread, not into one 26-m² Zimmer
  terms['area'] = d > 0 ? (circ ? 0.6 : 0.25) * Math.min(d, 3) + (!circ && !isLiving(type) && habitable ? 0.12 * Math.min(d, 3) ** 2 : 0) : 0.8 * d * d;
  // above the plausibility cap (priors p90 / built-in cap, AP-5): strong linear cost, wet rooms most (D3: compact Bad)
  if (!o.partial && area > rp.capA + (hall ? 16e6 : 0) && !(o.tag ?? '').includes('+')) terms['oversize'] = (circ ? 1.5 : 0.6) * Math.min(3, (area - rp.capA) / rp.capA);
  // NUTZER 05.11.2026: above the hard area (lenient pass, before the repair) a steep cost, so that the candidate
  // ranking and the polish move the cuts away from it; the final pass rejects (above)
  if (!o.partial && area > hardCap) terms['oversize'] = (terms['oversize'] ?? 0) + OVER_HARD_COST_PER_M2 * ((area - hardCap) / 1e6);
  if (rp.maxAspect !== null && short > 0) {
    const asp = Math.max(w, h) / short;
    // Nutzer 02.11.2026 („Längen-Breiten-Verhältnisse grundlegend mitbedenken“): habitable rooms beyond the soft limit
    // cost half as much again (0,4 → 0,6 per unit of aspect; 0,8–1,2 cost G2/G9 variants, measured)
    if (asp > rp.maxAspect) terms['aspect'] = (habitable ? 0.6 : 0.4) * (asp - rp.maxAspect);
  }
  // maxAspectHard (AP-4): dominant cost in the grammar engine – a pattern with a too elongated room is chosen only when
  // nothing else derives; the report shows B2-ASPECT (hard). The zone search enforces it in its tiers 0–2.
  if (rp.maxAspectHard !== null && short > 0 && !o.partial && Math.max(w, h) / short > rp.maxAspectHard + 1e-9) {
    terms['aspectHard'] = 3 + 5 * (Math.max(w, h) / short - rp.maxAspectHard);
  }
  if (habitable) {
    let bestSide: 'x' | 'y' = 'y';
    let bestLen = -1;
    for (const l of f.facades) {
      const c = contactLen(r, l);
      if (c > bestLen) {
        bestLen = c;
        bestSide = l.side === 'S' || l.side === 'N' ? 'y' : 'x';
      }
    }
    let depth = bestSide === 'y' ? h : w;
    // lit only through the loggia: daylight comes from the parapet line (RFC 017 § 0 Nr. 5)
    if (facDirect <= 0 && facLoggia > 0) depth = (loggiaAxis === 'y' ? h : w) + loggiaDepth;
    if (depth > params.daylightDepth) terms['daylight'] = 0.3 * ((depth - params.daylightDepth) / 1000);
  }
  if (isLiving(type)) {
    let day = 0;
    let best = 0;
    for (const l of f.facades) {
      const c = contactLen(r, l);
      if (l.side === f.daySide) day += c;
      if (l.best) best += c;
    }
    day += o.extraDay ?? 0;
    if (day <= 0) terms['orient'] = 0.4;
    else if (best <= 0 && f.facades.some((l) => l.best)) terms['orient'] = 0.1;
  }
  if (night) {
    let ac = 0;
    for (const l of f.acoustic) ac += (contactLen(r, l) / 1000) * 0.05 * l.acoustic;
    // Lärmseite (UMW-L1, Nutzer 14.11.2026): Stufe der lautesten berührten Fassade, in einfacher Stärke (die
    // Verdopplung bei ruhiger Fassade gilt nur in der Zonen-Suche, siehe noise.ts patternSleepNoiseCost)
    if (hasNightData(f.facades)) {
      // UMW-L9 (Lärmkarten, Dok. 49 U1): Nachtstufe über der leisesten Nachtseite der Wohnung, einfache Stärke wie hier üblich
      const usable = f.facades.filter((l) => !l.gallery && !l.tags.includes('noWindows'));
      const nc = nightSleepNoiseCost(type, usable.filter((l) => contactLen(r, l) > 0).map(sleepClassOf), quietestOf(usable.map(sleepClassOf)), 1);
      if (nc > 0) terms[NOISE_QUIET_TERM] = nc;
    } else {
      const quietSide = f.facades.some((l) => !l.gallery && l.noise === 'quiet');
      const nc = patternSleepNoiseCost(type, f.facades.filter((l) => contactLen(r, l) > 0).map((l) => l.noise), quietSide);
      // mit ruhiger Fassade eigener Term (NOISE_QUIET_TERM): er wiegt in dropFlagged gegen „Bad am Schacht“
      if (quietSide && nc > 0) terms[NOISE_QUIET_TERM] = nc;
      else ac += nc;
    }
    if (ac > 0) terms['acoustic'] = ac;
  }
  if (rp.daylight === 'preferred' && !rp.habitable && facAll <= 0) terms['kitchenLight'] = 0.15;
  if (sliver > 0) terms['notch'] = sliver;
  let cost = 0;
  for (const k of Object.keys(terms).sort()) {
    const v = roundScore(terms[k] as number);
    terms[k] = v;
    cost += v;
  }
  return { ok: true, cost: roundScore(cost), terms };
}

const SIDES: readonly BoxSide[] = ['S', 'W', 'N', 'E'];
/** NUTZER 05.11.2026: cost per m² above the hard area of an Aufenthaltsraum in the lenient pass (ANNAHME) */
const OVER_HARD_COST_PER_M2 = 2.0;

/**
 * RFC 017 (B-10): evaluation of a FREISITZ leaf (loggia inside the outline). Hard: at least one open side (facade
 * contact without gallery / noWindows) and a depth ≥ minDepth measured from the longest open side, area ≥ minArea,
 * depth ≤ maxDepth. Soft term `freisitz`: loggia instead of a cantilevered balcony (−0,10), two open sides at a
 * corner = Eckloggia (−0,25), depth below the target +0,20 je m, area below the target +0,05 je m², open side on a
 * noisy facade +0,15 (ANNAHME BKG-H, kalibrierbar).
 */
export function freisitzEval(r: Rect, f: FCtx, params: UnitParams, o: { lenient: boolean }): RoomEval {
  const fp = params.freisitz;
  const open: { side: BoxSide; len: Mm; noisy: boolean }[] = [];
  for (const s of SIDES) {
    let len = 0;
    let noisy = false;
    for (const l of f.facades) {
      if (l.side !== s || l.gallery || l.tags.includes('noWindows')) continue;
      const c = contactLen(r, l);
      if (c <= 0) continue;
      len += c;
      if (l.tags.includes('noisy') || l.tags.includes('street')) noisy = true;
    }
    if (len > 0) open.push({ side: s, len, noisy });
  }
  const slack = o.lenient ? 250 : 0;
  const longest = [...open].sort((a, b) => b.len - a.len || SIDES.indexOf(a.side) - SIDES.indexOf(b.side))[0];
  if (!longest || longest.len < fp.minDepth - slack) {
    return { ok: false, ruleId: 'B-10', group: 'facadeWindow', measured: longest?.len ?? 0, required: fp.minDepth, message_de: `Freisitz (${fmtM(r.x0)}/${fmtM(r.y0)}–${fmtM(r.x1)}/${fmtM(r.y1)}): keine offene Seite zur Fassade` };
  }
  const nd = netDims(r, f, params);
  const alongFacade = longest.side === 'S' || longest.side === 'N';
  const depth = alongFacade ? nd.h : nd.w;
  if (depth < fp.minDepth - slack) {
    return { ok: false, ruleId: 'B-10', group: 'minWidth', measured: depth, required: fp.minDepth, message_de: `Freisitz: Tiefe ${fmtM(depth)} < ${fmtM(fp.minDepth)}` };
  }
  if (depth > fp.maxDepth + slack) {
    return { ok: false, ruleId: 'B-10', group: 'minArea', measured: depth, required: fp.maxDepth, message_de: `Freisitz: Tiefe ${fmtM(depth)} > ${fmtM(fp.maxDepth)}` };
  }
  const area = Math.max(0, nd.w * nd.h - (f.voids.length ? voidArea(r, f.voids) : 0));
  if (area < fp.minArea * (o.lenient ? 0.85 : 1)) {
    return { ok: false, ruleId: 'B-10', group: 'minArea', measured: area, required: fp.minArea, message_de: `Freisitz: Fläche ${fmtM2(area / 1e6)} < ${fmtM2(fp.minArea / 1e6)}` };
  }
  const corner = open.length >= 2 && open.every((s) => s.len >= fp.minDepth);
  let v = corner ? -0.25 : -0.1;
  if (depth < fp.targetDepth) v += 0.2 * ((fp.targetDepth - depth) / 1000);
  if (area < fp.targetArea) v += 0.05 * ((fp.targetArea - area) / 1e6);
  // above the target the loggia eats living area (only 25 % count as Wohnfläche): 0,15 je m² (ANNAHME)
  else if (area > fp.targetArea) v += 0.15 * ((area - fp.targetArea) / 1e6);
  if (open.some((s) => s.noisy)) v += 0.15;
  const terms: CostTerms = { freisitz: roundScore(v) };
  return { ok: true, cost: terms['freisitz'] as number, terms };
}

/** RFC 017: the loggia leaf of a unit has two open sides at a plate corner (Eckloggia). */
export function isCornerLoggia(r: Rect, f: FCtx, minLen: Mm): boolean {
  let n = 0;
  for (const s of SIDES) {
    let len = 0;
    for (const l of f.facades) if (l.side === s && !l.gallery && !l.tags.includes('noWindows')) len += contactLen(r, l);
    if (len >= minLen) n++;
  }
  return n >= 2;
}

/**
 * Public contract (module-contracts §4.7): cost of one room rectangle. `r` is in the canonical frame of ctx
 * (ctx.toCanonical applied); the room is evaluated strictly as a single rectangle.
 */
export function roomGeomCost(type: RoomType, r: Rect, ctx: SlotContext, P: ProfileView): RoomCost {
  const f = frameOf(ctx, 'canon');
  const e = roomEval(type, r, f, unitParams(P), { zimmer: ctx.rooms, partial: false, lenient: false });
  if (e.ok) return e;
  return {
    ok: false,
    rejection: rejection('derive', ctx.cacheKey, e.ruleId, e.message_de, { measured: e.measured, required: e.required }),
  };
}
