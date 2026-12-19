import { isGalleryRecess } from '@/core';
import { alignCost } from './align';
import { skewJointTerms } from '../skewJoint';
import type {
  CostTerms,
  DeriveResult,
  DoorIntent,
  FurnitureProbe,
  GenBudget,
  Rejection,
  Rect,
  RoomType,
  Segment,
  SlotContext,
  Synthesizer,
  TraceStep,
  UnitDerivation,
  UnitPattern,
} from '@/model';
import { fmtM, fmtNum, fnv1a32, makeId, rejection, roundScore, trace, workCounter, type WorkCounter } from '@/core';
import type { Mm } from '@/model';
import { ANKLEIDE_TAG } from '@/model';
import { areaMm2, bboxOf, innerJogs, intersection, sharedSegment, sharedLength } from '@/geom';
import { furnitureCost, HARD_IN_BF, runProbesP, type ProbeRoom } from '../probes';
import { buildConstraintsT, slack, type FastCon } from './constraints';
import { compilePattern, type CPattern } from './extents';
import { expand, slotGuardEnv, type Part, type XCtx } from './expand';
import { contactLen, facadeContact, rectContact, voidArea, type FCtx, type FLabel } from './frame';
import { addDesignFlags, designFlags, SHAFT_FAR_COST, WET_OFF_SHAFT } from './design';
import { compileGuard } from './guards';
import { evalIntents, OWN_SHAFT, ownShaftBath, shaftContactOf, shaftGapOf, shaftRule } from './intents';
import { Memo } from './memo';
import { passageMessage, passFrameOf, unitPassage } from './passage';
import { unitParams, type UnitParams } from './params';
import { repairFast, type CutInfo } from './repair';
import { freisitzEval, hasCorridorDiele, netDims, roomEval, roomLabel } from './roomCost';
import { NIGHT_TYPES, hasKitchen, isLiving } from './tags';
import { circNetM2, roomStrips, stripTotal } from './strips';
import { DIELE_MAX_M2 } from '@/core';
import { bestDecomposition, carveVoids, decompositions, locksHold, mainDecomposition, cutValues, layoutValid, leafRect, rectsByTag, roomRects, toModelTree, toTopo, type Topo } from './tree';
import type { ProfileView } from '@/model';
import { FAMILY_MIN_ROOMS, SUN_CONTACT_MIN, SUN_FAMILY_COST, SUN_MIN_COST, SUN_MIN_H, VSC_DEPTH_COST, VSC_DEPTH_MAX_MM, VSC_LOW_PCT, WEST_SLEEP_COST } from '@/rules';

/** Pattern as run by the engine (authored pattern or generated GENERIC grammar). */
export interface RunSpec {
  pattern: UnitPattern;
  instanceId: string;
  synthesizer: Synthesizer;
}

/** A repaired, validated candidate (pattern frame) before polish. */
export interface Cand {
  spec: RunSpec;
  cp: CPattern;
  topo: Topo;
  vals: number[];
  fast: FastCon[];
  cost: number;
  terms: CostTerms;
  repair: { movedL1: number; nodes: number };
  key: string;
}

export interface EvalOk {
  ok: true;
  cost: number;
  terms: CostTerms;
  probes: FurnitureProbe[];
}
export interface EvalFail {
  ok: false;
  ruleId: string;
  message_de: string;
  measured: number;
  required: number;
}

export interface RunEnv {
  f: FCtx;
  params: UnitParams;
  P: ProfileView;
  budget: GenBudget;
  work: WorkCounter;
  stats: { expansions: number; memoHits: number; patternsTried: number; repairNodes: number; budgetExhausted: boolean };
  rejections: Rejection[];
}

const PARTS_PER_PATTERN = 6;
/** Fixer round 1: frontage of one kitchen window = smallest rough width (design.window.roughWidths 0,885 m) + piers */
const KITCHEN_WINDOW_MIN_ROUGH = 885;
/** Fixer round 1: a windowless Küche touches the shaft (gap between axis rects ≤ one inner wall) */
const KITCHEN_SHAFT_TOUCH = 250;
/** Zielwert Flur (Nutzer, 02.11.2026): lichte Breite [min, max] in mm, barrierefrei, Toleranz nach oben */
const FLUR_CLEAR: [number, number] = [1100, 1250];
const FLUR_CLEAR_BF: [number, number] = [1200, 1350];
const FLUR_CLEAR_TOL = 100;
/** room types whose main rectangle is the largest piece of the union (habitable rooms) */
const MAIN_BY_AREA: ReadonlySet<RoomType> = new Set<RoomType>(['SCHLAFEN', 'ZIMMER', 'WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE']);
/** L-shaped bedroom: second piece above this area (m²) costs NIGHT_L_COST (Nutzer 02.11.2026) */
const NIGHT_L_MIN_M2 = 1.0;
const NIGHT_L_COST = 2.0;
/** L-shaped bath/WC/storage (second piece > SERVICE_L_MIN_M2) [ANNAHME BKG-H, Nutzer 04.11.2026]. */
export const SERVICE_L_MIN_M2 = 0.5;
export const SERVICE_L_COST = 1.5;
/**
 * Nutzer 05.11.2026 (Skizze G9, „Wohnküchen der Nordwohnungen nicht nur nach Norden“): a Wohnküche/Wohnen whose
 * windows all face north while the unit has a facade facing elsewhere costs LIVING_NORTH_COST – the
 * living room takes the corner (L-shaped, two-sided) and the Freisitz follows it to the gable [ANNAHME BKG-H: Wert].
 */
export const LIVING_NORTH_COST = 0.8;
/** sun hours of a north-facing facade (N 0 h, NE/NW 2 h – gen/floor/util SUN_HOURS) */
const NORTH_SUN_MAX_H = 2;
/** facade contact that counts as a window side of the living room (mm) */
const LIVING_NORTH_MIN_CONTACT = 1000;
/** Aufenthaltsräume für UMW-B6 (Mindestbesonnung) */
const SUN_HABITABLE: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
/** smallest bath window (rough, gen/detail) and the cost of a bath facade strip too short for it */
const BATH_WINDOW_NET = 885;
const BATH_BLIND_COST = 0.4;
/**
 * Nutzer 03.11.2026: „Die Dielennischen und Abstellräume sind viel zu schmal und lang und nehmen wertvolle
 * Fassadenfläche ein.“ Facade frontage of an Abstellraum/HWR or of a Diele/Flur piece costs per metre (as in the zone
 * search, STORE_FACADE_COST there), a narrow long storage or Diele piece (aspect > NICHE_ASPECT_MAX) per aspect unit.
 */
const STORE_FACADE_COST_PER_M = 0.8;
const CIRC_FACADE_COST_PER_M = 0.6;
const NICHE_ASPECT_MAX = 2.5;
const NICHE_ASPECT_COST = 0.5;
/** a step in the walls of a straight corridor (two pieces end to end, not flush) */
const FLUR_STEP_COST = 0.5;
/**
 * Bürovorgabe 02.11.2026: a Tageslichtbad waiting for a shaft of its own costs like an interior bath in the zone search
 * (zones BATH_INTERIOR_COST) – a shared shaft stays the cheaper plan; the layout itself is provisional (OWN_SHAFT)
 */
const OWN_SHAFT_COST = 0.3;
/** Fixer round 1: Diele/Flur above this multiple of the DE target cost strongly (circOver) */
const CIRC_TARGET_FACTOR = 1.5;
/** … at most this cost (below the 0,4 of a bath without shaft contact) */
const CIRC_OVER_MAX = 0.35;
/** smallest clear width of a room piece beside a notch/shaft (ANNAHME BKG-H; the room's main rect has the B2 minimum) */
const MIN_PIECE_NET = 1;

function netArea(r: Rect, wall: number): number {
  return Math.max(0, (r.x1 - r.x0 - wall) * (r.y1 - r.y0 - wall));
}

function connected(rs: readonly Rect[]): boolean {
  if (rs.length <= 1) return true;
  const seen = new Set<number>([0]);
  const q = [0];
  while (q.length) {
    const i = q.pop() as number;
    for (let j = 0; j < rs.length; j++) {
      if (seen.has(j)) continue;
      if (sharedLength(rs[i] as Rect, rs[j] as Rect) >= 250) {
        seen.add(j);
        q.push(j);
      }
    }
  }
  return seen.size === rs.length;
}

/** Door segment for the probes: interior door width at the low end of the shared wall (reveal 115 mm). */
function doorSegOf(a: readonly Rect[], b: readonly Rect[], width: number): Segment | null {
  let best: Segment | null = null;
  let len = 0;
  for (const x of a) for (const y of b) {
    const s = sharedSegment(x, y);
    if (!s) continue;
    const l = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
    if (l > len) {
      len = l;
      best = s;
    }
  }
  if (!best) return null;
  const vertical = best.a.x === best.b.x;
  const lo = vertical ? Math.min(best.a.y, best.b.y) : Math.min(best.a.x, best.b.x);
  const from = lo + 115;
  const to = Math.min(from + width, vertical ? Math.max(best.a.y, best.b.y) : Math.max(best.a.x, best.b.x));
  return vertical ? { a: { x: best.a.x, y: from }, b: { x: best.a.x, y: to } } : { a: { x: from, y: best.a.y }, b: { x: to, y: best.a.y } };
}

/** Rooms whose body is measured with a shaft bite filled in whatever its depth (withShaftBites, Wandfluchten 03.11.2026). */
const WET_BODY: ReadonlySet<RoomType> = new Set<RoomType>(['BAD', 'WC']);
/**
 * RFC 017 § 11 (04.11.2026): a shaft that protrudes at most this far into a room is a wall niche, not a notch – the
 * body of every room is measured with such bites filled in (the slab decomposition otherwise cut a bedroom with the
 * neighbour's bath shaft in its party wall into three strips and charged two of them, `notch` 3,0). gen/detail keeps
 * the bite and measures the inscribed width of the union. Only for SHALLOW_BITE_TYPES. [ANNAHME BKG-H]
 */
const SHALLOW_BITE_MM: Mm = 300;
/**
 * Rooms the niche rule applies to: bedrooms only (the neighbour's bath shaft in the party wall). Not the Abstellraum,
 * Diele, living or kitchen: there the `notch` cost keeps the bath at the shaft – with the Abstellraum in the set G3
 * (Laubengang) lost its clean floors and filled the list with layouts whose baths miss the shaft (measured 04.11.2026).
 */
const SHALLOW_BITE_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['SCHLAFEN', 'ZIMMER']);

/** True if every shaft bite into the bbox of `rects` is shallow (≤ SHALLOW_BITE_MM perpendicular to the wall). */
function shallowBitesOnly(rects: readonly Rect[], shafts: readonly Rect[]): boolean {
  const bb = bboxOf(rects);
  let any = false;
  for (const sh of shafts) {
    const x = intersection(sh, bb);
    if (!x || areaMm2(x) <= 0) continue;
    any = true;
    const w = x.x1 - x.x0;
    const h = x.y1 - x.y0;
    // the bite lies on the bbox boundary: its depth is the extent perpendicular to that boundary
    const onX = x.x0 === bb.x0 || x.x1 === bb.x1;
    const onY = x.y0 === bb.y0 || x.y1 === bb.y1;
    const depth = onX && onY ? Math.min(w, h) : onX ? w : onY ? h : Math.max(w, h);
    if (depth > SHALLOW_BITE_MM) return false;
  }
  return any;
}

/**
 * The room rects plus the shafts that fill a bite of the room's bounding box (shaft inside the box, touching the
 * room); the union is measured instead of the bitten rects. Unchanged when no shaft completes the room to its box.
 */
function withShaftBites(rects: readonly Rect[], shafts: readonly Rect[]): Rect[] {
  const bb = bboxOf(rects);
  const bites = shafts.map((sh) => intersection(sh, bb)).filter((x): x is Rect => x !== null && areaMm2(x) > 0);
  if (!bites.length) return [...rects];
  const filled = [...rects, ...bites];
  return Math.abs(filled.reduce((a, r) => a + areaMm2(r), 0) - areaMm2(bb)) < 1 ? [bb] : [...rects];
}

/** Kostenterm Streifen (Nutzer 17.11.2026, wie zones.ts LIVING_STRIP_COST: Grundkosten, dazu 1 je m²) */
export const STRIP_TERM = 'strip';
const STRIP_COST = 3.0;
/** Kostenterm Diele + Flur über DIELE_MAX_M2 (wie zones.ts dieleMax) */
export const DIELE_MAX_TERM = 'dieleMax';
const DIELE_MAX_COST = 1.0;
const DIELE_MAX_COST_M2 = 0.5;
/** Zielwert des Polish (m²): 0,25 m² unter DIELE_MAX_M2 – die Nettofläche der Ableitung weicht vom Plan um bis zu ≈ 0,3 m² ab */
const DIELE_POLISH_M2 = DIELE_MAX_M2 - 0.25;
/** true während polishVals (der Term dieleMax gilt nur dort) */
let polishing = false;

/** RFC 017: net width from which the arm of a living room beside its loggia counts as a room piece, not a sliver (ANNAHME). */
const LOGGIA_ARM_MIN: Mm = 1500;

/** Exact evaluation of a fixed geometry: room hard checks (on unions), intents, probes (hard in BF/R), full cost. */
/** Kosten je versetztem Querwandpaar (geom innerJogs), in der Größenordnung von ALIGN_NEAR_W */
export const JOG_W = 0.05;

export function evaluate(topo: Topo, vals: readonly number[], f: FCtx, params: UnitParams, zimmer: number, intents: readonly DoorIntent[], nonRoom: ReadonlySet<string>, patternId = ''): EvalOk | EvalFail {
  const rooms = rectsByTag(topo, vals);
  const terms: CostTerms = {};
  let cost = 0;
  const list: { tag: string; type: RoomType; rects: Rect[]; area: number }[] = [];
  // RFC 017: loggia leaves (FREISITZ) – evaluated by B-10, a facade for the rooms they touch, no room of `list`
  const loggia: Rect[] = [];
  const loggiaList: { tag: string; type: RoomType; rects: Rect[]; area: number }[] = [];
  for (const [, e] of rooms) if (e.type === 'FREISITZ') loggia.push(...e.rects);
  for (const [tag, e] of rooms) {
    if (e.type === 'FREISITZ') {
      if (e.rects.length !== 1) return { ok: false, ruleId: 'B-10', message_de: `Freisitz '${tag}' zerfällt in ${e.rects.length} Teile`, measured: e.rects.length, required: 1 };
      const fe = freisitzEval(e.rects[0] as Rect, f, params, { lenient: false });
      if (!fe.ok) return { ok: false, ruleId: fe.ruleId, message_de: fe.message_de, measured: fe.measured, required: fe.required };
      for (const k of Object.keys(fe.terms)) terms[k] = (terms[k] ?? 0) + (fe.terms[k] as number);
      cost += fe.cost;
      loggiaList.push({ tag, type: e.type, rects: e.rects, area: areaMm2(e.rects[0] as Rect) });
      continue;
    }
    // main rectangle of an L-shaped habitable room: its largest piece (Variante A: the Schlafen is measured on its body
    // under the bath, not on its arm); circulation and wet rooms keep their largest leaf (a Diele's long strip is no main)
    const pieces = MAIN_BY_AREA.has(e.type) ? mainDecomposition(e.rects) : e.rects;
    let main = pieces[0] as Rect;
    for (const r of pieces) if (areaMm2(r) > areaMm2(main)) main = r;
    const night = NIGHT_TYPES.has(e.type);
    let extraArea = 0;
    let extraFacade = 0;
    // RFC 017: a living room wrapped around a loggia – its largest piece may lie behind the loggia; the day-facade
    // contact of the other pieces counts for the orientation (C-S9), not only the main rectangle's
    let extraDay = 0;
    if (loggia.length && isLiving(e.type)) {
      for (const r of pieces) {
        if (r === main) continue;
        for (const l of f.facades) if (l.side === f.daySide && !l.gallery) extraDay += contactLen(r, l);
      }
    }
    for (const r of pieces) {
      if (r === main) continue;
      extraArea += netArea(r, params.wall);
      extraFacade += facadeContact(r, f, night);
    }
    if (!connected(e.rects)) return { ok: false, ruleId: 'C-H3', message_de: `Raum '${tag}' zerfällt in getrennte Teile`, measured: 0, required: 1 };
    // pieces of the delivered decomposition (gen/detail measures each net rect): no slivers beside notches/shafts
    const minW = params.room(e.type, zimmer).minW;
    let narrow = 0;
    // a shaft in the corner of a wet room (Bad/WC) belongs to its body: the pieces are measured with the shaft filled in
    // (Wandfluchten 03.11.2026 – a WC moved onto a neighbour line keeps the shaft bite; it is no sliver beside a notch)
    const body = WET_BODY.has(e.type) || (SHALLOW_BITE_TYPES.has(e.type) && shallowBitesOnly(e.rects, f.shafts)) ? withShaftBites(e.rects, f.shafts) : e.rects;
    // RFC 017: the arm of a living room beside its loggia (≥ LOGGIA_ARM_MIN net) is no sliver – the loggia wraps it
    const loggiaArm = (mr: Rect, sw: Mm): boolean => loggia.length > 0 && isLiving(e.type) && sw >= LOGGIA_ARM_MIN && loggia.some((lr) => rectContact(mr, lr) > 0);
    for (const mr of bestDecomposition(body)) {
      const nd = netDims(mr, f, params, loggia);
      const sw = Math.min(nd.w, nd.h);
      if (sw < MIN_PIECE_NET) return { ok: false, ruleId: 'B2-MINWIDTH', message_de: `${roomLabel(e.type)}: Teilfläche ${fmtM(Math.max(0, sw))} breit (Restfläche neben Schacht/Kerbe)`, measured: sw, required: MIN_PIECE_NET };
      if (sw < minW && !loggiaArm(mr, sw)) narrow++;
    }
    // RFC 017: beside a loggia the slab decomposition cuts the day room into strips – the narrow count takes the
    // decomposition with the fewest narrow pieces (no piece below MIN_PIECE_NET)
    if (loggia.length && e.rects.length > 1) {
      for (const dec of decompositions(body)) {
        let n = 0;
        let valid = true;
        for (const mr of dec) {
          const nd = netDims(mr, f, params, loggia);
          const sw = Math.min(nd.w, nd.h);
          if (sw < MIN_PIECE_NET) { valid = false; break; }
          if (sw < minW && !loggiaArm(mr, sw)) n++;
        }
        if (valid && n < narrow) narrow = n;
      }
    }
    if (narrow) {
      // pieces narrower than the B2 minimum are measured as such downstream – strongly disfavoured
      terms['notch'] = (terms['notch'] ?? 0) + 1.5 * narrow;
      cost += 1.5 * narrow;
    }
    const ev = roomEval(e.type, main, f, params, { zimmer, partial: false, lenient: false, extraArea, extraFacade, tag, loggia, ...(extraDay > 0 ? { extraDay } : {}), ...(isGalleryRecess(patternId, tag) ? { galleryRecess: true } : {}) });
    if (!ev.ok) return { ok: false, ruleId: ev.ruleId, message_de: ev.message_de, measured: ev.measured, required: ev.required };
    for (const k of Object.keys(ev.terms)) terms[k] = (terms[k] ?? 0) + (ev.terms[k] as number);
    cost += ev.cost;
    const md = netDims(main, f, params, loggia);
    const area = Math.max(0, md.w * md.h - (f.voids.length ? voidArea(main, f.voids) : 0)) + extraArea;
    list.push({ tag, type: e.type, rects: e.rects, area });
  }
  // Fixer round 1 (Phase C) – unit-level design rules on the union areas:
  {
    const add = (k: string, v: number) => {
      terms[k] = (terms[k] ?? 0) + v;
      cost += v;
    };
    // UMW-B6–B8 (Dok. 49, rules/environment.sun.ts): nur mit Werten der Sonnenrechnung (Label.sunMeasured); mit der
    // Näherung EV-13 bleibt alles wie bisher
    {
      const measured = f.facades.filter((l) => l.sunMeasured && !l.gallery && !l.tags.includes('noWindows'));
      const touches = (r: { rects: readonly Rect[] }, ls: readonly FLabel[]) => r.rects.some((q) => ls.some((l) => contactLen(q, l) >= SUN_CONTACT_MIN));
      // B6: hat die Wohnung eine Fensterfassade mit ≥ 1,5 h am 21.3., soll ein Aufenthaltsraum dort liegen …
      const sunny = measured.filter((l) => l.sunHours >= SUN_MIN_H);
      const hab = list.filter((r) => SUN_HABITABLE.has(r.type));
      if (sunny.length && hab.length && !hab.some((r) => touches(r, sunny))) add('sunMin', SUN_MIN_COST);
      // … in Familienwohnungen (ab 3 Zimmern) der Wohnraum selbst
      const living = list.filter((r) => isLiving(r.type));
      if (zimmer >= FAMILY_MIN_ROOMS && sunny.length && living.length && !living.some((r) => touches(r, sunny))) add('sunFamily', SUN_FAMILY_COST);
      // B7: an stark verbauten Fassaden (VSC < 15 %) flache Aufenthaltsräume (Tiefe senkrecht zur Fassade ≤ 5 m, Achsmaß)
      const dark = measured.filter((l) => typeof l.vscPct === 'number' && l.vscPct < VSC_LOW_PCT && l.side !== null);
      if (dark.length) {
        for (const r of hab) {
          let over = 0;
          for (const q of r.rects) {
            for (const l of dark) {
              if (contactLen(q, l) < SUN_CONTACT_MIN) continue;
              const depth = l.side === 'S' || l.side === 'N' ? q.y1 - q.y0 : q.x1 - q.x0;
              over = Math.max(over, Math.ceil((depth - VSC_DEPTH_MAX_MM) / 1000));
            }
          }
          if (over > 0) add('vscDepth', VSC_DEPTH_COST * over);
        }
      }
      // B8: Schlafraum mit Fenstern ausschließlich nach Westen (sommerliche Überwärmung)
      for (const r of list) {
        if (!NIGHT_TYPES.has(r.type)) continue;
        const ls = measured.filter((l) => touches(r, [l]));
        if (ls.length && ls.every((l) => l.westFacing === true)) add('westSleep', WEST_SLEEP_COST);
      }
    }
    // Nutzer 17.11.2026 („keine schmalen, langen Raumfortsätze in irgendeinem Raum“, Prüfregel STREIFEN): ein Raumteil schmaler als
    // 1,25 m netto (Flur 1,20 m, Nebenräume nur Fortsätze) kostet wie in der Zonen-Suche – die Ableitung schiebt die Schnitte, bis
    // er verschwindet; bleibt er, fällt die Ableitung in der Auswahl je Feld hinter die ohne Streifen (unit/index)
    {
      const strip = stripTotal(roomStrips(list, f, params));
      if (strip > 0) add(STRIP_TERM, STRIP_COST + strip);
    }
    // schiefe Ecke (gen/unit/skewJoint.ts): keine Kette aus Nebenräumen quer zur Lagengrenze, Eckraum mit Reserve
    if (f.skew) {
      const k = params.options.skewRoomMinScale ?? 1;
      const st = skewJointTerms(list.map((r) => ({ tag: r.tag, type: r.type, rects: r.rects, area: r.area, minA: params.room(r.type, zimmer).minA / k })), f.skew);
      for (const [name, v] of Object.entries(st)) add(name, v);
    }
    // Nutzervorgabe „Dielen höchstens 12 m²“ (Diele und Flur zusammen, netto – im Plan ein Raum, EV-DIELE-MAX): Kosten wie in der
    // Zonen-Suche, damit die Schnitte die Fläche den Nebenräumen geben; die Auswahl je Feld zieht Ableitungen darunter vor (unit/index).
    // Nur im Polish (polishVals, Koordinatenabstieg vom gefundenen Optimum): in der Suche selbst verschob der Term auch Grundrisse
    // unter 12 m² in ein schlechteres Optimum (Leipziger 1 B3, Z2-3Zi-TIEF-a 2,06 → 2,65), und das Geschoss wich auf andere Felder aus
    if (polishing) {
      // netto wie im Plan (Wandanteile je Randstrecke) – die Fläche des Hauptrechtecks unterschätzt eine L-förmige Diele
      const circ = circNetM2(list, f, params);
      if (circ > DIELE_POLISH_M2) add(DIELE_MAX_TERM, DIELE_MAX_COST + DIELE_MAX_COST_M2 * (circ - DIELE_POLISH_M2));
    }
    for (const r of list) {
      // KUECHE.windowlessRequires 'mechVent+shaft': a Küche of its own with less frontage than one window (0,885 m +
      // piers) is windowless and must touch a shaft (G1/SN: 1,8 m of south facade without a window, 2 m from the shaft)
      if (r.type === 'KUECHE' && !r.tag.includes('+')) {
        const fac = r.rects.reduce((a, q) => a + facadeContact(q, f, false), 0);
        if (fac < KITCHEN_WINDOW_MIN_ROUGH + 2 * params.pier && (!f.shafts.length || shaftGapOf(r.rects, f) > KITCHEN_SHAFT_TOUCH)) {
          return { ok: false, ruleId: 'LBO-FENSTERLOSE-KUECHE', message_de: `Küche ohne Fenster (Fassade ${fmtM(fac)}) und nicht am Schacht`, measured: fac, required: KITCHEN_WINDOW_MIN_ROUGH + 2 * params.pier };
        }
      }
      // circulation above 1,5 × its DE target (Diele 17,8 m² beside Wohnen 16,2 m² in a 2 Zi of G1): a cost, so a
      // layout that gives the surplus to the rooms wins wherever the grammar has one. Bounded below the bath-at-shaft
      // cost (0,4): a stronger term (1 + 2·excess) moved the bath of G1/BY off the shaft (golden wetAtShaft, measured)
      // Nutzer 02.11.2026: no L-shaped bedroom („spätestens bei der Möblierung fällt auf, dass das nicht funktioniert“) –
      // a night room whose decomposition has a second piece of more than NIGHT_L_MIN_M2 costs like a design defect
      if (r.type === 'SCHLAFEN' || r.type === 'ZIMMER') {
        // a shaft bite in the corner completes the body (as withShaftBites for wet rooms) – measured on the loggia middle
        // unit, where 0,125 m more depth tipped the bite rest over NIGHT_L_MIN_M2
        const ps = mainDecomposition(withShaftBites(r.rects, f.shafts));
        if (ps.length > 1) {
          const big = Math.max(...ps.map((q) => areaMm2(q)));
          const rest = ps.reduce((a, q) => a + areaMm2(q), 0) - big;
          if (rest > NIGHT_L_MIN_M2 * 1e6) add('nightL', NIGHT_L_COST);
        }
      }
      if (r.type === 'WOHNKUECHE' || r.type === 'WOHNEN') {
        const lines = f.facades.filter((l) => !l.gallery);
        if (lines.length) {
          const other = lines.some((l) => l.sunHours > NORTH_SUN_MAX_H);
          const touched = lines.filter((l) => r.rects.some((q) => contactLen(q, l) >= LIVING_NORTH_MIN_CONTACT));
          if (other && touched.length && touched.every((l) => l.sunHours <= NORTH_SUN_MAX_H)) add('livingNorth', LIVING_NORTH_COST);
        }
      }
      // Nutzer 04.11.2026 (G9 Giebelspänner: „L-förmige Räume (Bad bzw. HWR) vermeiden“): an L-shaped bath, WC or
      // storage room costs like an L-shaped night room
      if (r.type === 'BAD' || r.type === 'WC' || r.type === 'ABSTELL') {
        const ps = mainDecomposition(r.rects);
        if (ps.length > 1) {
          const big = Math.max(...ps.map((q) => areaMm2(q)));
          const rest = ps.reduce((a, q) => a + areaMm2(q), 0) - big;
          if (rest > SERVICE_L_MIN_M2 * 1e6) add('serviceL', SERVICE_L_COST);
        }
      }
      // Abstellraum and Diele off the facade, no narrow long strips (STORE_FACADE_COST_PER_M)
      // (die Ankleide, RFC 021, darf ans Fenster – Nutzer 19.12.2026: Ankleide an der Hoffassade neben dem Schlafen)
      if ((r.type === 'ABSTELL' && r.tag !== ANKLEIDE_TAG) || r.type === 'DIELE' || r.type === 'FLUR') {
        const perM = r.type === 'ABSTELL' ? STORE_FACADE_COST_PER_M : CIRC_FACADE_COST_PER_M;
        // the gallery of a Laubengang is the entrance side, no lost frontage
        const fac = r.rects.reduce((a, q) => a + facadeContact(q, f, true), 0);
        if (fac > 0) add('storeFacade', (perM * fac) / 1000);
        if (r.type !== 'FLUR') {
          // a Diele strip only where it is a niche at the facade (a Diele that serves as corridor is long by design)
          for (const q of r.rects) {
            if (r.type === 'DIELE' && facadeContact(q, f, true) <= 0) continue;
            const nd = netDims(q, f, params);
            const sw = Math.min(nd.w, nd.h);
            const asp = sw > 0 ? Math.max(nd.w, nd.h) / sw : 0;
            if (asp > NICHE_ASPECT_MAX) add('nicheAspect', NICHE_ASPECT_COST * Math.min(3, asp - NICHE_ASPECT_MAX));
          }
        }
      }
      // Bürovorgabe 02.11.2026 (Tageslichtbad vor innenliegendem Bad): a Bad on the facade keeps the frontage for a
      // window (gen/detail places one only between two piers) – a shorter strip is a blind facade and a lost daylight bath
      if (r.type === 'BAD') {
        let fac = 0;
        for (const q of r.rects) for (const l of f.facades) if (!l.gallery) fac = Math.max(fac, contactLen(q, l));
        if (fac > 0 && fac - params.wall < BATH_WINDOW_NET + 2 * params.pier) add('bathBlind', BATH_BLIND_COST);
      }
      // Zielwert Flur (Nutzer, 02.11.2026): lichte Breite 1,10–1,25 m (barrierefrei 1,20–1,35 m) – narrower or wider
      // corridor pieces cost (score/deviations measures the upper limit with 0,10 m tolerance)
      if (r.type === 'FLUR') {
        const bf = params.mode !== 'standard';
        const lo = bf ? FLUR_CLEAR_BF[0] : FLUR_CLEAR[0];
        const hi = bf ? FLUR_CLEAR_BF[1] : FLUR_CLEAR[1];
        for (const q of bestDecomposition(r.rects)) {
          const nd = netDims(q, f, params, loggia);
          const along = Math.max(nd.w, nd.h);
          const sw = Math.min(nd.w, nd.h);
          if (along < 2 * sw) continue; // a square piece (corner, end) is no corridor width
          if (sw < lo) add('flurWidth', 0.3 + (0.6 * (lo - sw)) / 100);
          else if (sw > hi + FLUR_CLEAR_TOL) add('flurWidth', (0.3 * (sw - hi - FLUR_CLEAR_TOL)) / 250);
        }
        // a straight corridor runs in one flight: two corridor pieces end to end that are not flush (a step in the
        // walls, e.g. the two Flur pieces of Riegel Variante A beside the bath column) cost
        const ps = r.rects;
        for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
          const a = ps[i] as Rect;
          const b = ps[j] as Rect;
          const endX = (a.x1 === b.x0 || b.x1 === a.x0) && a.y0 < b.y1 && b.y0 < a.y1;
          const endY = (a.y1 === b.y0 || b.y1 === a.y0) && a.x0 < b.x1 && b.x0 < a.x1;
          if (endX && a.x1 - a.x0 > a.y1 - a.y0 && b.x1 - b.x0 > b.y1 - b.y0 && (a.y0 !== b.y0 || a.y1 !== b.y1)) add('flurStep', FLUR_STEP_COST);
          if (endY && a.y1 - a.y0 > a.x1 - a.x0 && b.y1 - b.y0 > b.x1 - b.x0 && (a.x0 !== b.x0 || a.x1 !== b.x1)) add('flurStep', FLUR_STEP_COST);
        }
      }
      if (r.type === 'DIELE' || r.type === 'FLUR') {
        const t = params.room(r.type, zimmer).targetA;
        if (t > 0 && r.area > CIRC_TARGET_FACTOR * t) add('circOver', Math.min(CIRC_OVER_MAX, 0.1 + 0.25 * ((r.area - CIRC_TARGET_FACTOR * t) / t)));
      }
    }
    // hierarchy of the night rooms: the Schlafen is the largest night room; a Zimmer above it costs
    const sl = list.filter((r) => r.type === 'SCHLAFEN').reduce((m, r) => Math.max(m, r.area), 0);
    const zm = list.filter((r) => r.type === 'ZIMMER').reduce((m, r) => Math.max(m, r.area), 0);
    if (sl > 0 && zm > sl) add('nightHierarchy', 0.6 + 2 * Math.min(1, (zm - sl) / sl));
    // Fixer 2 (Phase C): design rules as flags (engine/design.ts) – deriveUnit keeps flagged layouts only when the
    // slot has no layout without the flag
    const dayLines = f.facades.filter((l) => l.side === f.daySide && !l.gallery);
    addDesignFlags(terms, designFlags(list.map((r) => {
      const bx0 = Math.min(...r.rects.map((q) => q.x0));
      const by0 = Math.min(...r.rects.map((q) => q.y0));
      const bx1 = Math.max(...r.rects.map((q) => q.x1));
      const by1 = Math.max(...r.rects.map((q) => q.y1));
      const w = Math.max(1, bx1 - bx0);
      const h = Math.max(1, by1 - by0);
      return {
        tag: r.tag, type: r.type, area: r.area, aspect: Math.max(w, h) / Math.min(w, h), rects: r.rects,
        dayFacade: r.rects.reduce((a, q) => a + dayLines.reduce((b, l) => b + contactLen(q, l), 0), 0),
      };
    }), params, zimmer));
  }
  // C-H8 reach (architektur-generator §10.2 'shaftReach'): WC/Bad ≤ design.shaftMaxDist.WC, Spüle ≤ .sink –
  // measured like score/metrics (gap between axis rects and the nearest shaft of the slot). Nutzer 03.11.2026 („Bäder
  // können eigene Schächte haben … die Regel blockiert viele Lösungen“): a cost, no longer hard – a wet room beyond the
  // reach needs a shaft of its own (the wet-led shaft plan gives the bath one, gen/pipeline)
  // Tageslichtbad beyond the reach: provisional layout with a shaft of its own (intents.ts ownShaftBath)
  const ownShaft = new Set<string>();
  if (f.shafts.length) {
    for (const r of list) {
      const wet = r.type === 'BAD' || r.type === 'WC';
      if (!wet && !hasKitchen(r.tag, r.type)) continue;
      let dist = Number.POSITIVE_INFINITY;
      for (const q of r.rects) for (const s of f.shafts) {
        const dx = Math.max(0, s.x0 - q.x1, q.x0 - s.x1);
        const dy = Math.max(0, s.y0 - q.y1, q.y0 - s.y1);
        dist = Math.min(dist, dx + dy);
      }
      const lim = wet ? params.shaftMaxWC : params.shaftMaxSink;
      if (dist > lim && ownShaftBath(r.type, r.rects, f, params)) {
        ownShaft.add(r.tag);
        terms[OWN_SHAFT] = (terms[OWN_SHAFT] ?? 0) + OWN_SHAFT_COST;
        cost += OWN_SHAFT_COST;
        continue;
      }
      if (dist > lim) {
        terms['shaftFar'] = (terms['shaftFar'] ?? 0) + SHAFT_FAR_COST;
        cost += SHAFT_FAR_COST;
      }
    }
  }
  // C-H8 soft: wet rooms with direct shaft contact (≥ 0,60 m) are preferred
  if (f.shafts.length) {
    let pen = 0;
    for (const it of intents) {
      if (it.kind !== 'adjShaft') continue;
      const r = rooms.get(it.a);
      if (!r || ownShaft.has(it.a)) continue;
      const rule = shaftRule(it.a, r.type, params);
      if (!rule) continue;
      if ((r.type === 'BAD' || r.type === 'WC') && shaftContactOf(r.rects, f) < params.shaftContact) {
        pen += it.a === 'b' ? 0.4 : 0.15;
        // Fixer 2: flag for the lexicographic drop in deriveUnit (bath at the shaft before the design flags)
        if (it.a === 'b') terms[WET_OFF_SHAFT] = 0;
      }
      if (rule.kind === 'dist') {
        const g = shaftGapOf(r.rects, f);
        if (g > rule.max) pen += 0.15 * ((g - rule.max) / 1000);
      }
    }
    if (pen > 0) {
      terms['shaft'] = (terms['shaft'] ?? 0) + pen;
      cost += pen;
    }
  }
  // the loggia leaf takes part in the intents (door room–'f' = French door into the loggia, RFC 017)
  const ints = evalIntents([...list, ...loggiaList], intents, f, params, nonRoom);
  if (!ints.ok) {
    const x = ints.failing[0];
    if (x) return { ok: false, ruleId: x.ruleId, message_de: x.message_de, measured: x.measured, required: x.required };
  }
  // RFC 014 (U3a) EV-PASSAGE: clear passage ≥ 0,90 m (BF/R 1,20 m) on the free circulation area from the entrance to
  // every door – hard (Entwurfsminimum), also in polish (a move that pinches the Diele between WC and Abstell fails)
  const pass = unitPassage(list, intents, f.entry, params, nonRoom, passFrameOf(f));
  if (pass && !pass.ok) return { ok: false, ruleId: 'EV-PASSAGE', message_de: passageMessage(pass, params.passage.clear), measured: 0, required: params.passage.clear };
  // furniture probes
  const byTag = new Map(list.map((r) => [r.tag, r]));
  const probeRooms: ProbeRoom[] = list.map((r) => {
    const doorSegs: Segment[] = [];
    for (const it of intents) {
      if (it.kind !== 'door' || (it.a !== r.tag && it.b !== r.tag)) continue;
      const other = byTag.get(it.a === r.tag ? it.b : it.a);
      if (!other) continue;
      const s = doorSegOf(r.rects, other.rects, params.doorInt);
      if (s) doorSegs.push(s);
    }
    if (f.entry) for (const it of intents) if (it.kind === 'entrance' && it.a === r.tag) {
      for (const rc of r.rects) {
        const c = contactLen(rc, f.entry);
        if (c <= 0) continue;
        const lo = Math.max(f.entry.lo, f.entry.side === 'S' || f.entry.side === 'N' ? rc.x0 : rc.y0);
        const hi = Math.min(lo + params.doorEnt, f.entry.hi);
        doorSegs.push(f.entry.side === 'S' || f.entry.side === 'N' ? { a: { x: lo, y: f.entry.c }, b: { x: hi, y: f.entry.c } } : { a: { x: f.entry.c, y: lo }, b: { x: f.entry.c, y: hi } });
        break;
      }
    }
    const windowSegs: Segment[] = [];
    for (const rc of r.rects) for (const F of f.facades) {
      const c = contactLen(rc, F);
      if (c <= 0 || !F.side) continue;
      const horiz = F.side === 'S' || F.side === 'N';
      const lo = Math.max(F.lo, horiz ? rc.x0 : rc.y0);
      const hi = Math.min(F.hi, horiz ? rc.x1 : rc.y1);
      windowSegs.push(horiz ? { a: { x: lo, y: F.c }, b: { x: hi, y: F.c } } : { a: { x: F.c, y: lo }, b: { x: F.c, y: hi } });
    }
    return { id: `room:${r.tag}`, type: r.type, rects: r.rects, doorSegs, windowSegs };
  });
  const probes = runProbesP(probeRooms, { zimmer, persons: f.persons, mode: f.mode }, params);
  if (f.mode !== 'standard') {
    const bad = probes.find((p) => !p.pass && HARD_IN_BF.has(p.kind));
    if (bad) return { ok: false, ruleId: 'B-06', message_de: `Möblierungsprobe ${bad.kind} (${f.mode}) nicht erfüllt in ${bad.roomId.replace('room:', '')}`, measured: 0, required: 1 };
  }
  const fc = furnitureCost(probes);
  for (const k of Object.keys(fc.terms)) terms[k] = (terms[k] ?? 0) + (fc.terms[k] as number);
  cost += fc.cost;
  // Wandfluchten über Wohnungsgrenzen (align.ts): walls ending at a shared wall near a neighbour line
  if (f.align.length) {
    const ac = alignCost(list.flatMap((r) => r.rects), f.align, f.box);
    if (ac > 0) {
      terms['align'] = ac;
      cost += ac;
    }
  }
  // versetzte Querwände in der Wohnung (Nutzer 11.12.2026: „Immer noch viele Vor- und Rücksprünge“)
  const jogs = innerJogs(list, f.box);
  if (jogs > 0) {
    terms['jog'] = jogs * JOG_W;
    cost += jogs * JOG_W;
  }
  const sorted: CostTerms = {};
  for (const k of Object.keys(terms).sort()) sorted[k] = roundScore(terms[k] as number);
  return { ok: true, cost: roundScore(cost), terms: sorted, probes };
}

function cutInfos(topo: Topo): CutInfo[] {
  return topo.cuts.map((c) => ({ value: c.value, min: c.min, max: c.max, fixed: c.fixed, depth: c.depth, id: c.id }));
}

/** Carve → constraints → integer repair (2 linearisation rounds) → exact evaluation. */
export function finalize(part: Part, spec: RunSpec, cp: CPattern, env: RunEnv): Cand | Rejection {
  const { f, params } = env;
  const p = spec.pattern;
  const node = carveVoids(part.node, f.voids);
  const topo = toTopo(node, f.box, f.voids);
  let vals = cutValues(topo);
  // void leaves (tag '') must lie completely in voids – otherwise the tree would leave unit area unassigned
  for (const l of topo.leaves) {
    const n = topo.nodes[l];
    if (!n || n.tag) continue;
    const r = leafRect(topo, l, vals);
    if (voidArea(r, f.voids) < areaMm2(r)) return rejection('derive', p.id, 'B2-MINAREA', `${p.id} verworfen: Leerstelle ohne Kerbe/Schacht (${fmtM(r.x1 - r.x0)} × ${fmtM(r.y1 - r.y0)})`);
  }
  for (const t of p.contract.tags) {
    if (cp.nonRoomTags.has(t.tag)) continue;
    if (!topo.leaves.some((l) => topo.nodes[l]?.tag === t.tag)) {
      return rejection('derive', p.id, 'C-H9', `${p.id} verworfen: Raum '${t.tag}' nicht erzeugt`);
    }
  }
  const zimmer = f.rooms;
  let moved = 0;
  let nodes = 0;
  const vals0 = vals;
  // contact repair with the pull of every wet room to the slot's shaft (C-H8); only when that fails, a second attempt
  // lets a Tageslichtbad wait for a shaft of its own (provisional layout, intents.ts ownShaftBath)
  const attempt = (own: boolean): Rejection | null => {
    vals = vals0;
    moved = 0;
    for (let round = 0; round < 2; round++) {
      const fast = buildConstraintsT(topo, vals, p.contract.intents, f, params, zimmer, cp.nonRoomTags, own, p.id).fast;
      if (fast.every((c) => slack(c, vals) >= 0)) break;
      const infos = cutInfos(topo).map((c, i) => ({ ...c, value: vals[i] as number }));
      const rep = repairFast(infos, vals, fast, env.budget.maxRepairNodes);
      nodes += rep.nodes;
      env.stats.repairNodes += rep.nodes;
      if (!rep.ok) {
        const b = rep.binding;
        const extra: Partial<Rejection> = {};
        if (b) {
          extra.measured = b.measured;
          extra.required = b.required;
          if (b.paramKey) {
            extra.paramKey = b.paramKey;
            if (env.P.has(b.paramKey)) extra.provenance = env.P.refs([b.paramKey]);
          }
        }
        return rejection('repair', p.id, b?.ruleId ?? 'C-H3', `${p.id} verworfen: ${b?.message_de ?? 'Kontakt-Reparatur erfolglos'}`, extra);
      }
      for (let i = 0; i < vals.length; i++) moved += Math.abs((rep.vals[i] as number) - (vals[i] as number));
      vals = rep.vals;
    }
    return null;
  };
  let ownShaft = false;
  const rej = attempt(false);
  if (rej) {
    if (rej.ruleId !== 'C-H8' || attempt(true)) return rej;
    ownShaft = true;
  }
  if (!layoutValid(topo, vals)) return rejection('repair', p.id, 'B2-MINWIDTH', `${p.id} verworfen: Topologie nach Reparatur ungültig`);
  // the constraints are rebuilt at the repaired geometry (they guard polish moves)
  const fast = buildConstraintsT(topo, vals, p.contract.intents, f, params, zimmer, cp.nonRoomTags, ownShaft, p.id).fast;
  if (!fast.every((c) => slack(c, vals) >= 0)) {
    const worst = [...fast].sort((a, b) => slack(a, vals) - slack(b, vals))[0] as FastCon;
    return rejection('repair', p.id, worst.src.ruleId, `${p.id} verworfen: ${worst.group} nach Linearisierung verletzt (${fmtM(Math.max(0, slack(worst, vals) + worst.src.rhs))} < ${fmtM(worst.src.rhs)})`, {
      measured: slack(worst, vals) + worst.src.rhs,
      required: worst.src.rhs,
    });
  }
  const ev = evaluate(topo, vals, f, params, zimmer, p.contract.intents, cp.nonRoomTags, p.id);
  if (!ev.ok) return rejection('derive', p.id, ev.ruleId, `${p.id} verworfen: ${ev.message_de}`, { measured: ev.measured, required: ev.required });
  const structural = Math.max(0, part.geom - sumLeafCosts(part, f, params, zimmer, cp));
  const terms: CostTerms = { ...ev.terms, prior: roundScore(p.prior), structure: roundScore(structural) };
  return {
    spec,
    cp,
    topo,
    vals,
    fast,
    cost: roundScore(ev.cost + p.prior + structural),
    terms,
    repair: { movedL1: moved, nodes },
    key: part.key,
  };
}

/** Σ of the (lenient) leaf costs contained in a part – the rest of part.geom is structural (flex, priors). */
function sumLeafCosts(part: Part, f: FCtx, params: UnitParams, zimmer: number, cp: CPattern): number {
  let s = 0;
  for (const l of part.leaves) {
    if (!l.type) continue;
    // RFC 017: the loggia leaf carries its own (B-10) cost, not a room cost
    // the same evaluation as expand.ts (tag: a living-room arm keeps its passage width; otherwise the piece fails the
    // width check, drops out of the sum and inflates the structure term – measured on the loggia patterns, RFC 017)
    const e = l.type === 'FREISITZ'
      ? freisitzEval(l.rect, f, params, { lenient: true })
      : roomEval(l.type, l.rect, f, params, { zimmer, partial: (cp.roomTagCount.get(l.tag) ?? 0) > 1, lenient: true, tag: l.tag, corridorDiele: hasCorridorDiele(cp.p.contract.intents), ...(cp.p.freisitz === 'loggia' && cp.p.family === 'LAUBENGANG' ? { deferFacade: true } : {}), ...(isGalleryRecess(cp.p.id, l.tag) ? { galleryRecess: true } : {}) });
    if (e.ok) s += e.cost;
  }
  return s;
}

/** Coordinate descent over the cut variables (±125/±250); a move is kept iff all hard constraints hold and the full cost drops. */
export function polishVals(
  topo: Topo,
  vals0: readonly number[],
  fast: readonly FastCon[],
  f: FCtx,
  params: UnitParams,
  intents: readonly DoorIntent[],
  nonRoom: ReadonlySet<string>,
  maxSweeps: number,
  patternId = '',
): { vals: number[]; cost: number; terms: CostTerms; sweeps: number } | null {
  // Nutzervorgabe „Dielen höchstens 12 m²“: zuerst mit dem Term dieleMax; bleibt die Diele mit Flur darüber, gilt der Polish ohne
  // ihn (unverändert wie bisher) – der Term verschob sonst nur Fläche zwischen Flur, Bad und Abstellraum, ohne die 12 m² zu
  // erreichen (Z2-4Zi-MITTELZONE-a: Diele 12,4 → 12,5 m², Abstellraum 3,3 → 2,7 m²)
  const was = polishing;
  polishing = true;
  let r: ReturnType<typeof polishRun>;
  try {
    r = polishRun(topo, vals0, fast, f, params, intents, nonRoom, maxSweeps, patternId);
  } finally {
    polishing = was;
  }
  if (r && r.terms[DIELE_MAX_TERM] === undefined) return r;
  return polishRun(topo, vals0, fast, f, params, intents, nonRoom, maxSweeps, patternId);
}

function polishRun(
  topo: Topo,
  vals0: readonly number[],
  fast: readonly FastCon[],
  f: FCtx,
  params: UnitParams,
  intents: readonly DoorIntent[],
  nonRoom: ReadonlySet<string>,
  maxSweeps: number,
  patternId: string,
): { vals: number[]; cost: number; terms: CostTerms; sweeps: number } | null {
  const vals = [...vals0];
  const byCut: FastCon[][] = topo.cuts.map(() => []);
  for (const fc of fast) for (const i of fc.idx) (byCut[i] as FastCon[]).push(fc);
  const evalAt = (v: readonly number[]): ReturnType<typeof evaluate> => evaluate(topo, v, f, params, f.rooms, intents, nonRoom, patternId);
  const first = evalAt(vals);
  if (!first.ok) return null;
  let cur = first.cost;
  let curTerms = first.terms;
  let sweeps = 0;
  for (; sweeps < maxSweeps; sweeps++) {
    let improved = false;
    for (let i = 0; i < topo.cuts.length; i++) {
      const cut = topo.cuts[i];
      if (!cut || cut.fixed) continue;
      const v0 = vals[i] as number;
      for (const d of [125, -125, 250, -250]) {
        const v = v0 + d;
        if (v < cut.min || v > cut.max) continue;
        vals[i] = v;
        let ok = true;
        for (const fc of byCut[i] as FastCon[]) if (slack(fc, vals) < 0) {
          ok = false;
          break;
        }
        if (ok && layoutValid(topo, vals) && locksHold(topo, vals)) {
          const e = evalAt(vals);
          if (e.ok && e.cost < cur - 1e-9) {
            cur = e.cost;
            curTerms = e.terms;
            improved = true;
            break;
          }
        }
        vals[i] = v0;
      }
    }
    if (!improved) break;
  }
  return { vals, cost: cur, terms: curTerms, sweeps };
}

export function polishCand(c: Cand, env: Pick<RunEnv, 'f' | 'params' | 'P'>, maxSweeps: number): { vals: number[]; cost: number; terms: CostTerms; sweeps: number } {
  const p = c.spec.pattern;
  const r = polishVals(c.topo, c.vals, c.fast, env.f, paramsForPattern(p, env), p.contract.intents, c.cp.nonRoomTags, maxSweeps, c.cp.p.id);
  if (!r) return { vals: [...c.vals], cost: c.cost, terms: c.terms, sweeps: 0 };
  const structural = c.terms['structure'] ?? 0;
  return { vals: r.vals, cost: roundScore(r.cost + p.prior + structural), terms: { ...r.terms, prior: roundScore(p.prior), structure: structural }, sweeps: r.sweeps };
}

/** Expands one pattern and finalises its best parts. */
/** Kennung der Muster aus bearbeiteten Plänen (Dok. 131; host/planPatterns) */
export const PLAN_PATTERN_PREFIX = 'MU-';
/** Kennung der allgemeinen Muster aus Plänen (vom Admin freigegebene Kopie, Dok. 131 §5) */
export const GENERAL_PATTERN_PREFIX = 'PLOTRA-';
/** Muster aus einem bearbeiteten Plan (Büro MU- oder allgemein PLOTRA-) */
export function isPlanPatternId(id: string): boolean {
  return id.startsWith(PLAN_PATTERN_PREFIX) || id.startsWith(GENERAL_PATTERN_PREFIX);
}
const planParamsCache = new WeakMap<UnitParams, UnitParams>();

/**
 * Parameter für ein Muster: Muster aus Plänen gelten wie gezeichnet – die Stauraum-Vorgabe des Büros vergrößert ihren
 * Abstellraum nicht (Nutzer 17.12.2026: „Muster gilt“; Stauraum darf gestückelt sein, Keller zählt mit, die Bürofläche
 * ist eine Empfehlung, meist reichen 3 m²). Die Stauraumbilanz der Wohnung wird weiter berechnet und angezeigt.
 */
export function paramsForPattern(p: UnitPattern, env: Pick<RunEnv, 'params' | 'P'>): UnitParams {
  const o = env.params.options;
  if (!isPlanPatternId(p.id) || !o.storage.enabled) return env.params;
  let q = planParamsCache.get(env.params);
  if (!q) {
    q = unitParams(env.P, { ...o, storage: { ...o.storage, enabled: false } });
    planParamsCache.set(env.params, q);
  }
  return q;
}

export function runPattern(spec: RunSpec, env: RunEnv): Cand[] {
  const p = spec.pattern;
  let cp: CPattern;
  try {
    cp = compilePattern(p);
  } catch (e) {
    env.rejections.push(rejection('derive', p.id, 'AUTHORING', `Musterfehler ${p.id}: ${(e as Error).message}`));
    return [];
  }
  const x: XCtx = {
    f: env.f,
    params: paramsForPattern(p, env),
    P: env.P,
    cp,
    intents: p.contract.intents,
    work: env.work,
    memo: new Memo(),
    K: 4,
    zimmer: env.f.rooms,
    exhausted: false,
    fails: new Map(),
    planRanges: isPlanPatternId(p.id),
  };
  if (p.requires && !compileGuard(p.requires)(slotGuardEnv(x))) return [];
  env.stats.patternsTried++;
  const parts = expand(x, p.axiom, env.f.box);
  env.stats.memoHits += x.memo.hits;
  if (x.exhausted) env.stats.budgetExhausted = true;
  const out: Cand[] = [];
  const rej: Rejection[] = [];
  for (const part of parts.slice(0, PARTS_PER_PATTERN)) {
    const c = finalize(part, spec, cp, env);
    if ('stage' in c) rej.push(c);
    else out.push(c);
  }
  if (!out.length) {
    if (rej.length) env.rejections.push(...rej);
    else {
      const fails = [...x.fails.values()].sort((a, b) => b.count - a.count || (a.message_de < b.message_de ? -1 : 1)).slice(0, 2);
      for (const fl of fails) env.rejections.push(rejection('derive', p.id, fl.ruleId, `${p.id} verworfen: ${fl.message_de}`, { measured: fl.measured, required: fl.required, count: fl.count }));
      if (!fails.length) env.rejections.push(rejection('derive', p.id, 'B2-MINWIDTH', `${p.id} verworfen: Grammatik ohne Ableitung in ${fmtM(env.f.W)} × ${fmtM(env.f.D)}`));
    }
  }
  return out;
}

/**
 * Trace step of an applied pattern. Data-mined patterns (RFC 012) carry their provenance: `source_de` (cluster, n,
 * sites – P4) and the review status in params ('kandidat' | 'freigegeben'); hand patterns keep the plain step (their
 * traces – and the golden result hashes – are unchanged).
 */
export function patternAppliedStep(p: UnitPattern): TraceStep {
  if (!p.mining) return trace('derive', 'PATTERN_APPLIED', `Muster ${p.id}: ${p.label_de}`, p.refs, { family: p.family });
  const m = p.mining;
  const status_de = m.status === 'freigegeben' ? 'freigegeben' : 'Kandidat, ungeprüft';
  const step = trace('derive', 'PATTERN_APPLIED', `Muster aus Daten (${status_de}) ${p.id}: ${p.label_de}`, p.refs, {
    family: p.family, dataPattern: m.status, cluster: m.cluster, n: m.n, sites: m.sites,
  });
  step.source_de = p.source_de ?? `Muster-Mining, Cluster ${m.cluster}, n = ${m.n}, ${m.sites} Sites`;
  return step;
}

/** Turns a (polished) candidate into a UnitDerivation in the canonical frame. */
export function toDerivation(c: Cand, vals: readonly number[], cost: number, terms: CostTerms, ctx: SlotContext, f: FCtx, index: number, extraTrace: TraceStep[]): UnitDerivation {
  const p = c.spec.pattern;
  const { tree, cuts } = toModelTree(c.topo, vals, f.toCanon);
  const rooms = roomRects(c.topo, vals, f.toCanon);
  const tr: TraceStep[] = [];
  if (c.spec.synthesizer === 'pattern') tr.push(patternAppliedStep(p));
  else tr.push(trace('fallback', c.spec.synthesizer === 'generic' ? 'GENERIC_FALLBACK' : 'SEARCH_FALLBACK', `${c.spec.synthesizer === 'generic' ? 'GENERIC-Zonengrammatik' : 'Such-Fallback'} für Instanz ${c.spec.instanceId}: ${p.label_de}`, p.refs));
  if (c.repair.movedL1 > 0) tr.push(trace('repair', 'CONTACT_REPAIR', `Kontakt-Reparatur: Schnitte um Σ ${fmtM(c.repair.movedL1)} verschoben`, ['C-H1', 'C-H8', 'LBO-FENSTER'], { movedL1: c.repair.movedL1, nodes: c.repair.nodes }));
  tr.push(...extraTrace);
  return {
    id: makeId('der', ctx.cacheKey, p.id, index),
    cacheKey: ctx.cacheKey,
    patternId: p.id,
    instanceId: c.spec.instanceId,
    synthesizer: c.spec.synthesizer,
    rooms,
    tree,
    cuts,
    intents: p.contract.intents.map((i) => ({ ...i })),
    ...(p.furniture?.length ? { furniture: p.furniture.map((x) => ({ ...x })) } : {}),
    cost,
    costTerms: terms,
    repair: c.repair.movedL1 > 0 || c.repair.nodes > 0 ? { movedL1: c.repair.movedL1, nodes: c.repair.nodes } : null,
    trace: tr,
  };
}

/** Selects ≤ n candidates: best per pattern first (diversity), then the rest; polishes and converts them. */
export function selectAndPolish(cands: Cand[], n: number, env: RunEnv, ctx: SlotContext, diversity?: { kindOf: (c: Cand) => string; kinds: readonly string[] }, bias?: (c: Cand) => number): UnitDerivation[] {
  // exact cost ties are broken by the context seed (architektur-generator §7.1), then by pattern id / key
  const tie = (c: Cand): number => fnv1a32(c.key, ctx.seed >>> 0);
  // RFC 017 § 11: a pattern bias (loggia wanted) ranks the candidates, the derivation costs carry it afterwards
  const biased = (c: Cand): number => c.cost + (bias?.(c) ?? 0);
  const sorted = [...cands].sort((a, b) => biased(a) - biased(b) || tie(a) - tie(b) || (a.spec.pattern.id < b.spec.pattern.id ? -1 : a.spec.pattern.id > b.spec.pattern.id ? 1 : 0) || (a.key < b.key ? -1 : 1));
  const chosen: Cand[] = [];
  const used = new Set<string>();
  // kitchen mode 'auto' (RFC 011, D4): the best candidate of each wanted kitchen kind first
  for (const k of diversity?.kinds ?? []) {
    const c = sorted.find((x) => chosen.length < n && !used.has(x.spec.pattern.id) && diversity?.kindOf(x) === k);
    if (c) {
      chosen.push(c);
      used.add(c.spec.pattern.id);
    }
  }
  for (const c of sorted) if (chosen.length < n && !used.has(c.spec.pattern.id)) {
    chosen.push(c);
    used.add(c.spec.pattern.id);
  }
  for (const c of sorted) if (chosen.length < n && !chosen.includes(c)) chosen.push(c);
  // RFC 017 § 11: with a bias (loggia wanted) the best unbiased candidate keeps a place – the kitchen variants of a
  // stem pattern (-kg/-kn, distinct pattern ids) otherwise fill the n places before the loggia pattern
  if (bias && chosen.length >= n && !chosen.some((c) => bias(c) === 0)) {
    const want = sorted.find((c) => bias(c) === 0);
    if (want) chosen[chosen.length - 1] = want;
  }
  const out = chosen.map((c) => {
    // Muster aus einem Plan (Dok. 131): kein Polish – seine Maße sind die gezeichneten; Polish schob die Räume nur auf ihre
    // Mindestmaße zurück (Riegel Whg. 2: Schlafen 4,25 → 3,75 m)
    const pol = polishCand(c, env, isPlanPatternId(c.spec.pattern.id) ? 0 : env.budget.maxPolishSweeps);
    const extra: TraceStep[] = [];
    if (pol.sweeps > 0 && pol.cost < c.cost) extra.push(trace('polish', 'POLISH', `Polish: ${pol.sweeps} Durchläufe, Kosten ${fmtNum(c.cost, 3)} → ${fmtNum(pol.cost, 3)}`, ['B-05', 'B-06', 'B-07'], { sweeps: pol.sweeps }));
    return { c, pol, extra };
  });
  out.sort((a, b) => a.pol.cost + (bias?.(a.c) ?? 0) - (b.pol.cost + (bias?.(b.c) ?? 0)) || tie(a.c) - tie(b.c) || (a.c.spec.pattern.id < b.c.spec.pattern.id ? -1 : a.c.spec.pattern.id > b.c.spec.pattern.id ? 1 : 0) || (a.c.key < b.c.key ? -1 : 1));
  return out.map((o, i) => toDerivation(o.c, o.pol.vals, o.pol.cost, o.pol.terms, ctx, env.f, i, o.extra));
}

export function newRunEnv(f: FCtx, params: UnitParams, P: ProfileView, budget: GenBudget, work?: WorkCounter): RunEnv {
  return {
    f,
    params,
    P,
    budget,
    work: work ?? workCounter(budget.maxExpansionsPerContext),
    stats: { expansions: 0, memoHits: 0, patternsTried: 0, repairNodes: 0, budgetExhausted: false },
    rejections: [],
  };
}

export type { DeriveResult };
