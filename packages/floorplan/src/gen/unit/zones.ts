/**
 * Zonen-Suche (Such-Fallback, architektur-generator §4.12 Nr. 2, synthesizer 'search'). Owner: A5 (Integration).
 *
 * Deterministic enumeration of band layouts for slots the pattern library and the GENERIC grammar cannot solve
 * (L-slots with core notches, corner units, narrow durchgesteckte units). In each of the 8 D4 work orientations the
 * slot is cut across the depth into bands
 *
 *   FRONT (at the work S side)  |  CORR (Diele/Flur + small rooms at its ends)  |  BACK (optional)
 *
 * and every band is cut along x into rooms. A Diele "stub" (second rectangle of the Diele) crosses FRONT or BACK
 * when the entry lies there. Rooms of a certified instance are assigned to bands (day chain in FRONT, night rooms
 * split between FRONT and BACK, wet/storage rooms at band ends), widths are allocated from B2 minima and target
 * areas on the 125 mm grid, and every layout is checked exactly: B2 width/area on the net region, facade contact ≥
 * window need for Aufenthaltsräume (LBO-FENSTER, C-H7 on galleries), every contract edge realised by a shared wall
 * (door/open), entrance contact (C-H1), wet rooms within the shaft reach (C-H8, design.shaftMaxDist).
 * Doors are only placed on contract intents downstream ⇒ the realised access graph equals the certified instance.
 *
 * RFC 017 § 11 Loggiaband (ES-TD07 „Loggiaschicht in der Gebäudetiefe“): where the loggia is wanted for the slot
 * (loggiaTrigger.ts – deep unit, area above the office target, option), every band layout is offered a second time
 * with a loggia band (depth LOGGIA_DEPTH_MM) on the facade side of the living-room column; the living room keeps the
 * rest of its column (wide columns: plus an arm at the facade beside the band). The leaf is tag 'f' (FREISITZ) of the
 * derivation – gen/detail builds the loggia, its walls and the French door from it as for the loggia patterns.
 *
 * TODO(architektur-generator §4.12 Nr. 2): simulated annealing over Polish expressions instead of the bounded
 * enumeration; L-shaped rooms other than the Diele.
 */
import { mapSkew, SKEW_CHAIN_COST, SKEW_CHAIN_TERM, skewJointTerms, type SkewFrame } from './skewJoint';
import { NOISE_QUIET_TERM, hasNightData, l10UnitCost, loudestOf, nightSleepNoiseCost, quietestOf, sleepClassOf, sleepNoiseCost } from './noise';
import {
  FAMILY_MIN_ROOMS, SUN_CONTACT_MIN, SUN_FAMILY_COST, SUN_MIN_COST, SUN_MIN_H, VSC_DEPTH_COST, VSC_DEPTH_MAX_MM, VSC_LOW_PCT, WEST_SLEEP_COST,
} from '@/rules';
import type {
  BoxSide, CertifiedInstance, CostTerms, D4, DoorIntent, GTreeNode, GenBudget, GuillotineTree, CutVar, KitchenMode, LibraryCertification,
  NoiseClass, ProfileView, ProjectOptions, Rect, Rejection, RoomRect, RoomType, SlotContext, Transform2, UnitDerivation, Vec2,
} from '@/model';
import { GRID_MM, HWR_TAG } from '@/model';
import { DIELE_MAX_M2, FLUR_STREIFEN_MIN_MM, fmtM, fmtM2, makeId, netStripArea, rejection, STREIFEN_MIN_AREA_M2, STREIFEN_MIN_MM, STREIFEN_SERVICE_TYPES, ABSTELL_NISCHE_MAX_M2, STREIFEN_TYPES, type StripInset, HARD_CAP_TYPES, ROOM_OVER_HARD_FACTOR, roomHardCap, roomHardPctDe, hardCapApplies, roundScore, shaftSeated, STORAGE_NICHE_MAX_AREA_M2, STORAGE_NICHE_MAX_DEPTH_MM, trace } from '@/core';
import { applyD4Point, applyD4Rect, applyD4Side, d4ToOrigin, intersection, invertT, sharedLength } from '@/geom';
import { addDesignFlags, designFlags, dropFlagged, FX2, SHAFT_FAR_COST, WET_OFF_COST } from './engine/design';
import { frameOf } from './engine/frame';
import { passageMessage, unitPassage, type PassFrame } from './engine/passage';
import { unitParams, type RoomP, type UnitParams } from './engine/params';
import { CIRC_TYPES, DAY_TYPES, NIGHT_TYPES, NON_LEAF_TYPES, isLiving } from './engine/tags';
import { instanceIntents } from './generic';
import { AUTO_KINDS, diverseByKind, kitchenAccepts, kitchenKindOf, kitchenRank, kochnischeBelow, type KitchenKind } from './kitchen';
import { LOGGIA_DEPTH_MM, loggiaSituation, type LoggiaSituation } from './loggiaTrigger';

const G = GRID_MM;
/** wall allowance per room along a band (two half inner/party walls), only for the allocation estimate */
const WALL_EST = 250;
const HALF_INNER = 50;
const HALF_PARTY = 125;
const HALF_GALLERY = 175;
/** evaluation cap per context (bounded search) */
const EVAL_CAP = 6000;
/** strict pass (room caps): smaller enumeration – it either finds a layout early or the relaxed pass takes over */
const STRICT_EVAL_CAP = 600;
/** firm tier: as small as the strict one – it either finds a layout early or the soft tier takes over */
const FIRM_EVAL_CAP = 600;
/** cap of band allocations tried per context (cheap; most fail on the B2 minima) – ≤ 3 Zi */
const BUILD_CAP = 60000;
const STRICT_BUILD_CAP = 4000;
const FIRM_BUILD_CAP = 4000;
const MAX_INSTANCES = 6;
/** D1 fallback (storage option on, no layout with a storage room): share of the search budget for the instances without one */
const STORELESS_SHARE = 0.5;
/** Phase C: the same for units with ≥ 4 rooms – one budget split between the passes with and without a storage room */
const STORE_SHARE_4 = 0.6;
const STORELESS_SHARE_4 = 0.4;
/**
 * Band depths of two-sided (dual) units in Swiss practice, p50 over 4 995 plans: DAY 5,00 m, MID 2,55 m, NIGHT 4,16 m
 * (research/derived/priors.json zones.dual.bandDepthM, SD v3.0.0, CC BY 4.0 – AP-5). The zone priors are not part of
 * ResolvedProfileData (rooms only), so they seed the band structures as constants; the enumeration keeps its other
 * structures. [FAKT Messung / ANNAHME Übertragung]
 */
const ZONE_DAY = 5000;
const ZONE_MID = 2500;
const ZONE_NIGHT = 4125;
/** soft tier with hard wet rooms (tier 2): bounded like the soft tier, but smaller – tier 3 is the fallback */
const WET_EVAL_CAP = 3000;
const WET_BUILD_CAP = 30000;
/** a wet-room stack leaves at least this much band depth (axis) for the neighbour's extension */
const STACK_REST = 1500;
/** design.window.cornerMin (0,49 m) – pier at a facade corner, window placement in gen/detail */
const CORNER_MIN = 490;
/** a door leaf needs this much room depth on both sides of the wall (swing zone, review round 1) */
const DOOR_DEPTH = 900;
/** Abstellraum/HWR springt über das Dielenband hinaus (Nutzer 28.11.2026): Grundkosten und je Meter Überstand */
const STORE_STEP_COST = 1;
/**
 * relaxed tiers: a door never lands on a sliver thinner than this on either side (a 75-mm Flur strip took the d–fl door
 * in wet-led G4 plans, round 2). 400 mm (the doorBacked sample) removed every Dreispänner end unit of G2/BY – those
 * layouts still need a pattern (TODO M4); 200 mm only rules out the true slivers.
 */
const DOOR_MIN_DEPTH = 200;
/** the same for doors to storage rooms / HWR (golden doorBacked probe depth, Fixer round 1) and Bad/WC (03.11.2026) */
const DOOR_MIN_DEPTH_STORE = 400;
/** room pieces thinner than this are slivers (no usable floor, no door backing) */
const SLIVER = 600;
/** Diele mit Flur über DIELE_MAX_M2 (EV-DIELE-MAX): Grundkosten und Kosten je m² darüber */
const DIELE_MAX_COST = 1.0;
const DIELE_MAX_COST_M2 = 0.5;
/**
 * Diele mit Flur ab dieser Fläche (m²) wird bis Stufe 2 zurückgestellt wie ein Streifen (Mickten B1 k3: 15,1 m² als langer Gang);
 * zwischen DIELE_MAX_M2 und hier nur Kosten – die Rückstellung brachte dort andere Grundrisse mit Schlauch (Bench zeilen g1 b2:
 * 12,7 → 13,1 m² und Wohnküchen-Schlauch, gemessen 17.11.2026)
 */
const DIELE_DEFER_M2 = 13.5;
/** Nebenflächenanteil (Diele, Flur, Bad, WC, Abstell an der Nettofläche), ab dem Kosten anfallen, und Kosten je Anteil darüber */
const SIDE_SHARE_GOOD = 0.28;
const SIDE_SHARE_COST = 12;
const SIDE_TYPES: ReadonlySet<RoomType> = new Set(['DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL'] as RoomType[]);
/** Schlauch eines Aufenthaltsraums (EV-AUFENTHALT-STREIFEN): Grundkosten, dazu 1 je m² */
const LIVING_STRIP_COST = 3.0;
const STREIFEN_RULE = 'EV-AUFENTHALT-STREIFEN';
/** ein bis Stufe 2 wegen eines Schlauchs zurückgestellter Grundriss (search → zoneDeriveOver) */
interface Deferred { it: Inst; wf: WF; lay: Layout; ev: Eval; tier: Tier }
/**
 * Streifen-Regel mild (Pipeline-Rückfall, Prüfung 16.11.2026): ein Geschoss, das mit der strengen Schlauch-Regel
 * (Grundrisse mit Schlauch bis Stufe 2 zurückgestellt, Grundriss ohne Schlauch vor) keine Belegung findet, wird noch einmal
 * wie bei 00ba8b5 abgeleitet – Schlauch nur als Kosten, ohne Vorrang und ohne dieleMax (gen/pipeline). Blockrand 70 B0:
 * sonst gewann eine andere Skelettvariante mit Diele + Flur 14,6 m² und Wohnungen ohne Abstellraum. Der Schlauch steht
 * dann als Befund im Bericht.
 */
let streifenMildOn = false;
/** f mit der milden Schlauch-Regel ausführen (synchron; der Zustand gilt nur während f) */
export function withStreifenMild<T>(f: () => T): T {
  const was = streifenMildOn;
  streifenMildOn = true;
  try {
    return f();
  } finally {
    streifenMildOn = was;
  }
}
/** läuft gerade die milde Ableitung (Pipeline-Rückfall)? */
export function streifenMild(): boolean {
  return streifenMildOn;
}
/** Zusatz zum Ableitungs-Memo-Schlüssel: die milde Ableitung ist eine andere als die strenge */
export function streifenMemoTag(): string {
  return streifenMildOn ? '|streifenMild' : '';
}
let skewStrictOn = false;
/**
 * f mit der Zonen-Suche „ohne harte Kette“ ausführen (schiefe Ecke, gen/unit/skewJoint.ts): Zuteilungen mit einer Kette aus Bad,
 * WC oder Abstell quer zur Lagengrenze werden vor der Bewertung übergangen (zählen nicht gegen das Bewertungsbudget). Nur für die
 * Zusatzsuche in unit/index.ts – deren Ergebnis ergänzt die übrigen Grundrisse, ersetzt keinen.
 */
export function withSkewStrict<T>(f: () => T): T {
  const was = skewStrictOn;
  skewStrictOn = true;
  try {
    return f();
  } finally {
    skewStrictOn = was;
  }
}
/** distance (axis rects) up to which a wet room counts as "at the shaft" – one wall in between */
const SHAFT_TOUCH = 250;
/** rules.json dimensions.circulationPathWidth (0,90 m): Diele/Flur pieces narrower than this are no walkway (EV-04) */
const PATH_W = 900;
/** circulation share (Diele + Flur / net area) above which a layout is rejected in tiers 0/1 (C-S5, s_circ 0,18) */
const CIRC_MAX = 0.2;
/** wet and storage rooms: no surplus area, capped by roomAreaCap / maxAspect in every tier (review round 2) */
const NO_GROW: ReadonlySet<RoomType> = new Set(['BAD', 'WC', 'ABSTELL']);
/**
 * Bürovorgaben 02.11.2026 (CLAUDE.md) [ANNAHME BKG-H, calibrated on G1–G5]: circulation cost per share and the steep part
 * above CIRC_GOOD (was 1,0 · c + 3 · (c − 0,18)); an interior Bad; a storage room per metre of facade.
 */
const CIRC_COST = 3.0;
const CIRC_STEEP = 8.0;
const CIRC_GOOD = 0.12;
const BATH_INTERIOR_COST = 0.3;
/** Bad an der Fassade zwischen zwei Aufenthaltsräumen (Nutzer 13.11.2026) */
const BATH_BETWEEN_COST = 0.8;
// Nutzer 03.11.2026 („Dielennischen und Abstellräume viel zu schmal und lang, nehmen wertvolle Fassadenfläche ein“):
// 0,8 → 1,5 per metre of facade, and a narrow long storage room / open niche costs per aspect unit above 2,5
const STORE_FACADE_COST = 1.5;
const STORE_ASPECT_MAX = 2.5;
const STORE_ASPECT_COST = 0.6;
/** minimum width of every piece of an L-shaped night room (mm, net; ZIMMER minWidth 2,40 m) – Fixer round 1 */
const NIGHT_LEG_MIN = 2400;
/** Phase C: a night-room leg at the facade (window alcove) needs only this clear width (mm) */
const NIGHT_ALCOVE_MIN = 1600;
/** Phase C: bedroom area cap = this factor × the DE target of the priors (task SLOTS+4Zi+PERF, ≈ 1,4) [ANNAHME BKG-H] */
const NIGHT_CAP_FACTOR = 1.4;
/** share of the living room's minimum area the band allocation must reserve (the rest may come as an L-extension) */
const LIVING_ALLOC_SHARE = 0.8;
/** depth of a Flur-only corridor band (mm, axis): Flur 1,00 m clear + one inner wall + grid margin */
const FLUR_BAND = 1125;
/**
 * RFC 017 § 11 / ES-TD07 Loggiaband (zone search): the loggia band lies on the facade side of the band that holds the
 * living room, in front of the living column, common depth LOGGIA_DEPTH_MM (2,25 m, as the loggia patterns). Up to
 * LOGGIA_FULL_MAX_W the band takes the whole column; wider columns keep an arm ≥ LOGGIA_ARM_MIN of the living room at
 * the facade beside a LOGGIA_PREF_W band (ANNAHME BKG-H; SD v3 loggia length p50 3,75 m, RFC 017 § 10).
 */
const LOGGIA_FULL_MAX_W = 4500;
const LOGGIA_PREF_W = 3750;
/** Nutzer 13.12.2026: „Die verbleibenden Flächen rund um die Loggia sollten alle noch gut nutzbar und zu möblieren sein“ – the arm
 *  beside the band is furnishable (as loggiaCut BESIDE_MIN and the editor LOGGIA_BESIDE_MIN_M); before: 1,50 m */
const LOGGIA_ARM_MIN = 2500;
/** tag of the loggia leaf (rules.json FREISITZ node 'f', as in the loggia patterns) */
const LOGGIA_TAG = 'f';
/** RFC 017: plausibility cap of the loggia band (m², as engine/params FREISITZ_CAP_M2) */
const LOGGIA_CAP_M2 = 12;
/** share of a tier's search budget for the loggia pass of an instance (ANNAHME, run time) */
const LOGGIA_PASS_SHARE = 0.5;
/** net / axis area of a room for the storage-cap estimate of trimmed corridor ends [ANNAHME BKG-H] */
const NET_PER_AXIS_EST = 0.85;
/** Phase C: work budget per tier and zone search (units; allocation 1, evaluation EVAL_WORK) [Kalibrierung Phase C] */
/** the same for units with ≥ 4 rooms (no strict tiers; their wet-led re-derivation needs the deeper soft search) */
const TIER_WORK_4: Readonly<Record<Tier, number>> = { 0: 0, 1: 0, 2: 12000, 3: 18000 };
const EVAL_WORK = 4;
/** service plans tried in round 0 of a structure (the rest in round 1) */
const ROUND0_PLANS = 4;
/** minimum width of every piece of an L-shaped storage room (mm, net; core STORAGE_ROOM_MIN_WIDTH_MM) – Fixer round 2 */
const STORE_LEG_MIN = 1100;
/** last resort (tier 3): wet and storage rooms stay below this multiple of their area cap (round 2) */
const NO_GROW_SOFT_MAX = 1.5;
/** Diele/Flur in tier 2 (soft tier with hard wet rooms): at most this multiple of the cap (Fixer round 2) */
const CIRC_WET_MAX = 1.25;
/** Bad/WC in the last-resort tier 3: at most this multiple of the cap (Fixer round 2; 1,0 in tiers 0–2) */
const BATH_SOFT_MAX = 1.25;
/** Diele/Flur: at most this much facade (non-gallery) frontage – one door/wall width, no windowless corridor end (mm) */
const CIRC_FACADE_MAX = 1200;
/** Nutzer 14.11.2026: corridor bars from this length should end at an Aufenthaltsraum (term corridorEnd) */
const CORRIDOR_END_MIN_LEN = 4000;
/** Nutzer 14.11.2026: Diele + Flur zusammen höchstens dieser Anteil der Wohnfläche, aber mindestens CIRC_UNIT_FLOOR_M2 */
const CIRC_UNIT_MAX = 0.18;
const CIRC_UNIT_FLOOR_M2 = 9;
const CORRIDOR_END_COST = 0.3;
/** rules.json orientation.northSector (outward azimuth, degrees) */
const NORTH_SECTOR: readonly [number, number] = [315, 45];
/**
 * Fixer round 1 (Phase C): facade frontage a Küche needs for one window – the smallest rough width of
 * design.window.roughWidths (0,885 m) plus a pier on each side (gen/detail windows: piers ≥ design.windowPier). Less
 * frontage is a windowless kitchen (KUECHE.windowlessRequires 'mechVent+shaft': it must then touch a shaft).
 */
const KITCHEN_WINDOW_MIN_ROUGH = 885;
/** Fixer round 1: a Zimmer above the largest Schlafen (hierarchy: the main bedroom is the largest night room) */
const NIGHT_HIERARCHY_COST = 0.6;

/**
 * Search tiers (review round 2):
 *  0 strict – room caps, proportions, wet room at the own shaft, no slivers, EV-18, door depth, circulation share
 *             all hard; only when the slot can be absorbed by the room caps;
 *  1 firm   – as 0, but habitable/circulation rooms may reach 1,5 × their area cap (oversized slots);
 *  2 soft/wet – as 3, but the wet rooms stay hard (AP-5, D3/D5): the bath shares a wall with a shaft of the slot,
 *             wet and storage rooms keep their area caps (no surplus). Most slots of the golden floors end in the soft
 *             tiers; without this tier their baths were 6–8 m² and only ≈ 20 % at the shaft (baseline AP-10);
 *  3 soft   – last resort (the former relaxed pass): everything except B2 minima, facade/window, contract edges,
 *             shaft reach and the HARD limits (RoomSpec.maxArea, maxAspectHard) is a cost, and wet/storage rooms may
 *             take a small share of the surplus (without it many L-slots of G4 have no layout at all).
 *  Tiers 2/3 are flagged SEARCH_RELAXED; the report shows the EV-17/EV-18/EV-04/B2-* warnings and the score
 *  penalises them (score.ts DESIGN_PENALTY), so such plans cannot rank first.
 */
type Tier = 0 | 1 | 2 | 3;

/**
 * Plausible upper area of a room (mm², net) – review round 1: the search must not dump the surplus of an oversized
 * slot into single rooms (58 m² Bad, 89 m² Wohnküche). Strict pass: hard limit (allocation and evaluation); relaxed
 * pass (only when the strict pass finds nothing): dominant cost. [ANNAHME BKG-H, Kalibrierung M4]
 */
export function roomAreaCap(rp: RoomP, tag: string): number {
  // merged rooms ('k+e', 'e+w', 'k+e+w') hold two programme parts: +8 m² (review round 1); never above the hard cap
  const cap = rp.capA + (tag.includes('+') ? 8e6 : 0);
  return rp.hardMaxA !== null ? Math.min(cap, Math.max(rp.hardMaxA, rp.minA)) : cap;
}

/** Bounding-box aspect of a room's pieces (≥ 1). */
function bboxAspect(ps: readonly Rect[]): number {
  const x0 = Math.min(...ps.map((q) => q.x0));
  const x1 = Math.max(...ps.map((q) => q.x1));
  const y0 = Math.min(...ps.map((q) => q.y0));
  const y1 = Math.max(...ps.map((q) => q.y1));
  return Math.max(x1 - x0, y1 - y0) / Math.max(1, Math.min(x1 - x0, y1 - y0));
}

/**
 * Longest wall stretch shared by pieces of a and b where BOTH pieces are at least `depth` deep perpendicular to the
 * shared edge – a door needs room on both sides (no door onto a 50-mm Diele sliver, review round 1).
 */
function sharedWithDepth(a: readonly Rect[], b: readonly Rect[], depth: number): number {
  let m = 0;
  for (const x of a) for (const y of b) {
    const l = sharedLength(x, y);
    if (!l) continue;
    const vertical = x.x1 === y.x0 || x.x0 === y.x1;
    const dx = vertical ? x.x1 - x.x0 : x.y1 - x.y0;
    const dy = vertical ? y.x1 - y.x0 : y.y1 - y.y0;
    if (dx >= depth && dy >= depth) m = Math.max(m, l);
  }
  return m;
}

/** Depth of a room (its pieces as one area) at point t of a wall line, going away from the wall in direction dir. */
function depthFrom(ps: readonly Rect[], h: boolean, line: number, t: number, dir: 1 | -1): number {
  let pos = line;
  for (let guard = 0; guard < 16; guard++) {
    const probe = pos + dir;
    const r = ps.find((q) => (h ? t > q.x0 && t < q.x1 && probe > q.y0 && probe < q.y1 : t > q.y0 && t < q.y1 && probe > q.x0 && probe < q.x1));
    if (!r) break;
    pos = h ? (dir > 0 ? r.y1 : r.y0) : (dir > 0 ? r.x1 : r.x0);
  }
  return Math.abs(pos - line);
}

/**
 * Longest stretch of the walls shared by a and b where room a – all its pieces together, not the touching piece alone – is
 * at least `depthA` deep behind the wall (sampled every GRID_MM, like gen/detail longestBackedShared). Leipziger 1
 * (27.11.2026): in the soft tiers a Wohnküche reached the Diele only through a 0,20-m strip between the neighbour's notch
 * and the Diele band; the strip passed DOOR_MIN_DEPTH, its door led into the wall and the Wohnküche had no access.
 */
function sharedBackedInto(a: readonly Rect[], b: readonly Rect[], depthA: number): number {
  const lines = new Map<string, { h: boolean; line: number; dirA: 1 | -1; iv: [number, number][] }>();
  for (const x of a) for (const y of b) {
    if (!sharedLength(x, y)) continue;
    const h = x.y1 === y.y0 || x.y0 === y.y1;
    const line = h ? (x.y1 === y.y0 ? x.y1 : x.y0) : (x.x1 === y.x0 ? x.x1 : x.x0);
    const lo = h ? Math.max(x.x0, y.x0) : Math.max(x.y0, y.y0);
    const hi = h ? Math.min(x.x1, y.x1) : Math.min(x.y1, y.y1);
    const dirA: 1 | -1 = (h ? x.y0 : x.x0) >= line ? 1 : -1;
    const key = `${h ? 'h' : 'v'}|${line}|${dirA}`;
    const e = lines.get(key) ?? { h, line, dirA, iv: [] };
    e.iv.push([lo, hi]);
    lines.set(key, e);
  }
  let best = 0;
  for (const { h, line, dirA, iv } of lines.values()) {
    iv.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const merged: [number, number][] = [];
    for (const x of iv) {
      const last = merged[merged.length - 1];
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
      else merged.push([x[0], x[1]]);
    }
    for (const [lo, hi] of merged) {
      let run: number | null = null;
      for (let t = lo; t < hi; t += GRID_MM) {
        const m = Math.min(t + GRID_MM / 2, (t + hi) / 2);
        const ok = depthFrom(a, h, line, m, dirA) >= depthA;
        if (ok && run === null) run = t;
        if (!ok && run !== null) {
          best = Math.max(best, t - run);
          run = null;
        }
      }
      if (run !== null) best = Math.max(best, hi - run);
    }
  }
  return best;
}


interface Line { side: BoxSide; c: number; lo: number; hi: number; gallery: boolean; noisy: boolean; /** Lärmklasse (UMW-L1), null ohne Lärmangabe */ noise: NoiseClass | null; /** Nachtstufe (UMW-L9, nur mit Lnight der Lärmkarte) */ noiseNight?: NoiseClass; /** north sector (rules.json orientation.northSector, outward azimuth 315°–45°) */ north: boolean; /** facade tag noWindows (Brandwand): no open side of a loggia (RFC 017) */ noWin: boolean; /** Werte der Sonnenrechnung (UMW-B5–B8), nur wenn gemessen */ sun?: SunLine }
/** Sonnenstunden 21.3. (DIN 5034-1), VSC in % und Außennormale (Grad ab Nord) einer gemessenen Fassade */
interface SunLine { h: number; vsc: number | null; west: boolean }

interface WF {
  d4: D4;
  t: Transform2;
  inv: Transform2;
  W: number;
  D: number;
  voids: Rect[];
  shafts: Rect[];
  /** neighbours' shafts behind a party wall (HWR reach only) */
  nearShafts: Rect[];
  fac: Line[];
  entry: Line;
  day: BoxSide;
  px: number;
  py: number;
  /** schiefes Eckgelenk im Arbeitsrahmen (gen/unit/skewJoint.ts) */
  skew?: SkewFrame;
  /** Planungshinweis Tagzone im Arbeitsrahmen (SlotContext.dayZone) */
  dayZone?: Rect;
  /** Reserve des Wohnraums über der Tagzone (mm²) */
  dayZoneLossMm2?: number;
  /** Zuwachs der Raumtiefe an den Fassaden beim Setzen (mm) */
  facadeGrowthMm?: number;
  /** Ecke dem Nachtraum (SlotContext.cornerNight, Dok. 69 §22) */
  cornerNight?: boolean;
  /** echter Umriss der Wohnung im Arbeitsrahmen (SlotContext.realOutline) */
  realOutline?: Vec2[];
  /** Kanten der Wohnung am Treppenhauskern (LANDING/CORE_STAIR/CORE_LIFT) im Arbeitsrahmen – Bad bündig an der Kernkante (coreFlush) */
  core?: { side: BoxSide; c: number; lo: number; hi: number }[];
}

type ElKind = 'room' | 'stub' | 'void';
/** Wohnraum-Fortsatz im Rückband an schiefen Ecken (gen/unit/skewJoint.ts): Platzhalter-Tag und Breiten (Achsmaß) */
const LIVING_EXT = '~w';
const LIVING_EXT_MIN = 1625;
const LIVING_EXT_PREF = 2000;
const LIVING_EXT_MAX = 3000;
/** Fortsatz der Wohnküche am Ende des Flurbands einer Eckwohnung (Nutzer 24.11.2026): breiter, wächst vor der Diele */
const LIVING_EXT_C = '~wc';
const LIVING_EXT_C_PREF = 2000;
const LIVING_EXT_C_MAX = 3500;
/** Fortsatz der Wohnküche im Flurband über dem Kernkopf (Staffelgeschoss, Nutzer 13.12.2026): nimmt den Streifen bis zur Diele,
 * der Abstellraum bleibt klein und innen */
const LIVING_EXT_K = '~wk';
const LIVING_EXT_K_PREF = 2500;
const LIVING_EXT_K_MAX = 3500;
/** Achsfläche des kleinen Abstellraums/HWR am Kernkopf (Staffelgeschoss, Nutzer 13.12.2026: „kann gerne … kleiner sein“) */
const STAFFEL_STORE_M2 = 3.2;
interface El { tag: string; kind: ElKind; fixed?: [number, number]; minW: number; prefW: number; grow: number; maxW?: number; softMax?: boolean; hardMaxW?: number }
interface Placed { tag: string; rect: Rect }

interface RoomInfo { tag: string; type: RoomType; habitable: boolean; night: boolean; day: boolean; living: boolean; kitchen: boolean }

const mod = (a: number, m: number): number => ((a % m) + m) % m;

function mapLine(t: Transform2, l: { side: BoxSide; c: number; lo: number; hi: number }): { side: BoxSide; c: number; lo: number; hi: number } {
  const h = l.side === 'S' || l.side === 'N';
  const a = applyD4Point(t, h ? { x: l.lo, y: l.c } : { x: l.c, y: l.lo });
  const b = applyD4Point(t, h ? { x: l.hi, y: l.c } : { x: l.c, y: l.hi });
  const side = applyD4Side(t.d4, l.side);
  if (side === 'S' || side === 'N') return { side, c: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) };
  return { side, c: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
}

/** Outward azimuth in the north sector (rules.json orientation.northSector [315, 45]); without azimuth the sector. */
function isNorthLabel(l: SlotContext['labels'][number]): boolean {
  if (typeof l.azimuth === 'number') {
    const a = ((l.azimuth % 360) + 360) % 360;
    return a >= NORTH_SECTOR[0] || a <= NORTH_SECTOR[1];
  }
  return l.sector === 'N' || l.sector === 'NE' || l.sector === 'NW';
}

function workFrames(ctx: SlotContext): WF[] {
  const f = frameOf(ctx, 'canon');
  const northOf = new Map(ctx.labels.filter((l) => l.kind === 'FACADE').map((l) => [l.id, isNorthLabel(l)]));
  const out: WF[] = [];
  for (let k = 0; k < 8; k++) {
    const d4 = k as D4;
    const t = d4ToOrigin(f.box, d4);
    const box = applyD4Rect(t, f.box);
    const o = applyD4Point(t, { x: 0, y: 0 });
    const fac: Line[] = f.facades.filter((l) => l.side !== null).map((l) => ({
      ...mapLine(t, { side: l.side as BoxSide, c: l.c, lo: l.lo, hi: l.hi }),
      gallery: l.gallery,
      noisy: l.tags.includes('noisy'),
      noise: l.noise,
      ...(l.noiseNight ? { noiseNight: l.noiseNight } : {}),
      north: northOf.get(l.id) ?? false,
      noWin: l.tags.includes('noWindows'),
      ...(l.sunMeasured ? { sun: { h: l.sunHours, vsc: l.vscPct ?? null, west: l.westFacing === true } } : {}),
    }));
    if (!f.entry || f.entry.side === null) continue;
    const e = mapLine(t, { side: f.entry.side, c: f.entry.c, lo: f.entry.lo, hi: f.entry.hi });
    out.push({
      d4, t, inv: invertT(t), W: box.x1 - box.x0, D: box.y1 - box.y0,
      voids: f.voids.map((v) => applyD4Rect(t, v)),
      shafts: f.shafts.map((v) => applyD4Rect(t, v)),
      nearShafts: f.nearShafts.map((v) => applyD4Rect(t, v)),
      fac, entry: { ...e, gallery: false, noisy: false, noise: null, north: false, noWin: false }, day: applyD4Side(d4, f.daySide),
      core: f.labels.filter((l) => (l.kind === 'LANDING' || l.kind === 'CORE_STAIR' || l.kind === 'CORE_LIFT') && l.side !== null).map((l) => mapLine(t, { side: l.side as BoxSide, c: l.c, lo: l.lo, hi: l.hi })),
      px: mod(o.x, G), py: mod(o.y, G),
      ...(f.skew ? { skew: mapSkew(t, f.skew) } : {}),
      ...(f.dayZone ? { dayZone: applyD4Rect(t, f.dayZone), ...(f.dayZoneLossMm2 ? { dayZoneLossMm2: f.dayZoneLossMm2 } : {}), ...(f.facadeGrowthMm ? { facadeGrowthMm: f.facadeGrowthMm } : {}), ...(f.cornerNight ? { cornerNight: true } : {}), ...(f.realOutline ? { realOutline: f.realOutline.map((v) => applyD4Point(t, v)) } : {}) } : {}),
    });
  }
  return out;
}

const snapTo = (v: number, phase: number): number => phase + Math.round((v - phase) / G) * G;

// ---------------------------------------------------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------------------------------------------------

/** r minus the voids as maximal row rects (merged vertically). */
function carve(r: Rect, voids: readonly Rect[]): Rect[] {
  const vs = voids.filter((v) => v.x0 < r.x1 && v.x1 > r.x0 && v.y0 < r.y1 && v.y1 > r.y0);
  if (!vs.length) return [r];
  const xs = [...new Set([r.x0, r.x1, ...vs.flatMap((v) => [v.x0, v.x1]).filter((x) => x > r.x0 && x < r.x1)])].sort((a, b) => a - b);
  const ys = [...new Set([r.y0, r.y1, ...vs.flatMap((v) => [v.y0, v.y1]).filter((y) => y > r.y0 && y < r.y1)])].sort((a, b) => a - b);
  const rows: Rect[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    let start: number | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const free = !vs.some((v) => cx > v.x0 && cx < v.x1 && cy > v.y0 && cy < v.y1);
      if (free && start === null) start = xs[i] as number;
      if (!free && start !== null) {
        rows.push({ x0: start, y0: ys[j] as number, x1: xs[i] as number, y1: ys[j + 1] as number });
        start = null;
      }
    }
    if (start !== null) rows.push({ x0: start, y0: ys[j] as number, x1: xs[xs.length - 1] as number, y1: ys[j + 1] as number });
  }
  const merged: Rect[] = [];
  for (const q of rows) {
    const m = merged.find((p) => p.x0 === q.x0 && p.x1 === q.x1 && p.y1 === q.y0);
    if (m) m.y1 = q.y1;
    else merged.push({ ...q });
  }
  return merged;
}

/** Largest w such that an axis rectangle with both sides ≥ w fits into the union of rs. */
export function inscribed(rs: readonly Rect[]): number {
  if (!rs.length) return 0;
  if (rs.length === 1) {
    const r = rs[0] as Rect;
    return Math.min(r.x1 - r.x0, r.y1 - r.y0);
  }
  const xs = [...new Set(rs.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const ys = [...new Set(rs.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const cov: boolean[][] = [];
  for (let i = 0; i < nx; i++) {
    const row: boolean[] = [];
    const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
    for (let j = 0; j < ny; j++) {
      const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
      row.push(rs.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1));
    }
    cov.push(row);
  }
  let best = 0;
  for (let i0 = 0; i0 < nx; i0++) for (let j0 = 0; j0 < ny; j0++) {
    if (!cov[i0]?.[j0]) continue;
    // grow to the right, keeping the max y extent of full columns
    let jmax = ny;
    for (let i1 = i0; i1 < nx; i1++) {
      let j = j0;
      while (j < jmax && cov[i1]?.[j]) j++;
      jmax = j;
      if (jmax <= j0) break;
      const w = (xs[i1 + 1] as number) - (xs[i0] as number);
      const h = (ys[jmax] as number) - (ys[j0] as number);
      best = Math.max(best, Math.min(w, h));
    }
  }
  return best;
}

function rectDist(a: Rect, b: Rect): number {
  return Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
}

/** Length of r's side lying on line l (unit edge facing l.side at coordinate l.c). */
function onLine(r: Rect, l: { side: BoxSide; c: number; lo: number; hi: number }): number {
  const ov = (a: number, b: number) => Math.max(0, Math.min(b, l.hi) - Math.max(a, l.lo));
  switch (l.side) {
    case 'S': return r.y0 === l.c ? ov(r.x0, r.x1) : 0;
    case 'N': return r.y1 === l.c ? ov(r.x0, r.x1) : 0;
    case 'W': return r.x0 === l.c ? ov(r.y0, r.y1) : 0;
    case 'E': return r.x1 === l.c ? ov(r.y0, r.y1) : 0;
  }
}

/** Fully void x-intervals of a band [ya, yb] (no unit area at any y of the band). */
/** Phase C (run time): per-frame memo of the pure band helpers (voidColumns, bandProfile) – same results, computed once */
const BAND_MEMO = new WeakMap<WF, Map<string, unknown>>();
/** Integrator round 1: convex share of the oversize cost of habitable non-living rooms (zone search and engine). */
export const OVERSIZE_CONVEX = 0.12;

/** PassFrame of the zone-search frame (box 0..W × 0..D, notches/shafts, facade lines with gallery flag). */
const PASS_FRAME = new WeakMap<WF, PassFrame>();
function passFrameOf(wf: WF): PassFrame {
  let fr = PASS_FRAME.get(wf);
  if (!fr) PASS_FRAME.set(wf, (fr = { box: { x0: 0, y0: 0, x1: wf.W, y1: wf.D }, voids: wf.voids, facades: wf.fac }));
  return fr;
}

function bandMemo<T>(wf: WF, key: string, f: () => T): T {
  let m = BAND_MEMO.get(wf);
  if (!m) BAND_MEMO.set(wf, (m = new Map()));
  if (m.has(key)) return m.get(key) as T;
  const v = f();
  m.set(key, v);
  return v;
}

function voidColumns(wf: WF, ya: number, yb: number): [number, number][] {
  return bandMemo(wf, `V${ya}|${yb}`, () => voidColumnsRaw(wf, ya, yb));
}

function voidColumnsRaw(wf: WF, ya: number, yb: number): [number, number][] {
  const vs = wf.voids.filter((v) => v.y0 < yb && v.y1 > ya);
  if (!vs.length) return [];
  const xs = [...new Set([0, wf.W, ...vs.flatMap((v) => [v.x0, v.x1])])].filter((x) => x >= 0 && x <= wf.W).sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i] as number;
    const b = xs[i + 1] as number;
    const cx = (a + b) / 2;
    const ivs = vs.filter((v) => v.x0 < cx && v.x1 > cx).map((v) => [Math.max(ya, v.y0), Math.min(yb, v.y1)] as [number, number]).sort((p, q) => p[0] - q[0]);
    let reach = ya;
    for (const [lo, hi] of ivs) if (lo <= reach) reach = Math.max(reach, hi);
    if (reach >= yb) {
      const last = out[out.length - 1];
      if (last && last[1] === a) last[1] = b;
      else out.push([a, b]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// allocation along a band
// ---------------------------------------------------------------------------------------------------------------------

/** Depth profile of a band: piecewise constant free depth (band height minus partial voids) between breakpoints. */
interface Profile { xs: number[]; d: number[]; h: number }

function bandProfile(wf: WF, ya: number, yb: number): Profile {
  return bandMemo(wf, `P${ya}|${yb}`, () => bandProfileRaw(wf, ya, yb));
}

function bandProfileRaw(wf: WF, ya: number, yb: number): Profile {
  const h = yb - ya;
  const vs = wf.voids.filter((v) => v.y0 < yb && v.y1 > ya);
  const xs = [...new Set([0, wf.W, ...vs.flatMap((v) => [v.x0, v.x1]).filter((x) => x > 0 && x < wf.W)])].sort((a, b) => a - b);
  const d: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
    const ivs = vs.filter((v) => v.x0 < cx && v.x1 > cx).map((v) => [Math.max(ya, v.y0), Math.min(yb, v.y1)] as [number, number]).sort((p, q) => p[0] - q[0]);
    let cov = 0;
    let reach = ya;
    for (const [lo, hi] of ivs) {
      const a = Math.max(lo, reach);
      if (hi > a) cov += hi - a;
      reach = Math.max(reach, hi);
    }
    d.push(Math.max(0, h - cov));
  }
  return { xs, d, h };
}

/** Effective (full-depth equivalent) width between a and x. */
function effU(p: Profile, a: number, x: number): number {
  let u = 0;
  for (let i = 0; i + 1 < p.xs.length; i++) {
    const lo = Math.max(a, p.xs[i] as number);
    const hi = Math.min(x, p.xs[i + 1] as number);
    if (hi > lo) u += ((hi - lo) * (p.d[i] as number)) / p.h;
  }
  return u;
}

/** Inverse of effU (smallest x with effU(a, x) ≥ u). */
function effX(p: Profile, a: number, u: number, b: number): number {
  let acc = 0;
  for (let i = 0; i + 1 < p.xs.length; i++) {
    const lo = Math.max(a, p.xs[i] as number);
    const hi = Math.min(b, p.xs[i + 1] as number);
    if (hi <= lo) continue;
    const k = (p.d[i] as number) / p.h;
    const seg = (hi - lo) * k;
    if (acc + seg >= u && k > 0) return lo + (u - acc) / k;
    acc += seg;
  }
  return b;
}

/** Distributes free elements over [a, b] (min, then pref, then grow) in effective width (partial voids count less), interior cuts snapped to the grid. */
function fillSegment(els: readonly El[], a: number, b: number, px: number, prof: Profile | null): [number, number][] | null {
  const n = els.length;
  if (n === 0) return b - a <= 0 ? [] : null;
  const L = prof ? effU(prof, a, b) : b - a;
  const mins = els.map((e) => e.minW);
  const sumMin = mins.reduce((s, x) => s + x, 0);
  if (sumMin > L) return null;
  const w = [...mins];
  let rest = L - sumMin;
  const wantPref = els.map((e, i) => Math.max(0, e.prefW - (mins[i] as number)));
  const sumPref = wantPref.reduce((s, x) => s + x, 0);
  if (sumPref > 0) {
    const k = Math.min(1, rest / sumPref);
    for (let i = 0; i < n; i++) w[i] = (w[i] as number) + (wantPref[i] as number) * k;
    rest -= sumPref * k;
  }
  if (rest > 0 && els.some((e) => e.maxW !== undefined)) {
    // water filling: the surplus goes to the growing elements up to their maxW (strict pass of the zone search)
    for (let guard = 0; guard < 2 * n + 2 && rest > 1; guard++) {
      // wet and storage rooms (grow 0 in tiers 0/1) take no surplus (review round 2)
      const act = els.map((e, i) => i).filter((i) => (els[i] as El).grow > 0 && (w[i] as number) < ((els[i] as El).maxW ?? Number.POSITIVE_INFINITY) - 1);
      if (!act.length) break;
      const gs = act.reduce((s, i) => s + (els[i] as El).grow, 0);
      let used = 0;
      for (const i of act) {
        const e = els[i] as El;
        const add = Math.min(rest * e.grow / gs, (e.maxW ?? Number.POSITIVE_INFINITY) - (w[i] as number));
        w[i] = (w[i] as number) + add;
        used += add;
      }
      rest -= used;
    }
    const soft = els.map((e, i) => i).filter((i) => (els[i] as El).softMax);
    if (rest > 1 && soft.length) {
      // soft tier: the remaining surplus is spread over the rooms in proportion to their size (never dumped into a
      // single room)
      // (never beyond the HARD proportion of a room, El.hardMaxW – B2-ASPECT would reject the plan)
      for (let guard = 0; guard < soft.length + 1 && rest > 1; guard++) {
        const open = soft.filter((i) => (w[i] as number) < ((els[i] as El).hardMaxW ?? Number.POSITIVE_INFINITY) - 1);
        if (!open.length) break;
        const tot = open.reduce((a, i) => a + (w[i] as number), 0) || 1;
        let used = 0;
        for (const i of open) {
          const add = Math.min(rest * ((w[i] as number) / tot), ((els[i] as El).hardMaxW ?? Number.POSITIVE_INFINITY) - (w[i] as number));
          w[i] = (w[i] as number) + add;
          used += add;
        }
        rest -= used;
      }
    }
    if (rest > 1) return null; // strict: the surplus does not fit any room sensibly
  } else if (rest > 0) {
    const gs = els.reduce((s, e) => s + e.grow, 0) || n;
    for (let i = 0; i < n; i++) w[i] = (w[i] as number) + rest * ((els[i] as El).grow || (gs === n ? 1 : 0)) / gs;
  }
  const out: [number, number][] = [];
  let p = a;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += w[i] as number;
    const raw = prof ? effX(prof, a, acc, b) : a + acc;
    let q = i === n - 1 ? b : snapTo(raw, px);
    if (i < n - 1 && prof) {
      // a cut just beside a void / shaft edge would leave a sliver piece: move it onto the edge
      for (const e of prof.xs) if (e > p && e < b && e !== q && Math.abs(e - q) < SLIVER && e - p >= (els[i] as El).minW - 1) { q = e; break; }
    }
    if (q - p < (els[i] as El).minW - 1 || q > b) return null;
    out.push([p, q]);
    p = q;
  }
  if ((out[n - 1] as [number, number])[1] !== b) return null;
  return out;
}

/** Places a band: fixed elements at their ranges, the free rooms (in order) split over the free segments. */
function placeBand(free: readonly El[], fixed: readonly El[], W: number, px: number, splits: number[] | null, prof: Profile | null = null): { tag: string; kind: ElKind; x: [number, number] }[] | null {
  const fx = [...fixed].sort((p, q) => (p.fixed as [number, number])[0] - (q.fixed as [number, number])[0]);
  const segs: [number, number][] = [];
  let cur = 0;
  for (const e of fx) {
    const [a, b] = e.fixed as [number, number];
    if (a < cur) return null;
    if (a > cur) segs.push([cur, a]);
    cur = b;
  }
  if (cur < W) segs.push([cur, W]);
  // distribution of the ordered free elements over the segments
  const counts = splits ?? defaultSplit(free, segs);
  if (!counts || counts.length !== segs.length) return null;
  const out: { tag: string; kind: ElKind; x: [number, number] }[] = fx.map((e) => ({ tag: e.tag, kind: e.kind, x: e.fixed as [number, number] }));
  let k = 0;
  for (let s = 0; s < segs.length; s++) {
    const [a, b] = segs[s] as [number, number];
    const c = counts[s] as number;
    const part = free.slice(k, k + c);
    k += c;
    if (!part.length) {
      if (b - a > 0) return null;
      continue;
    }
    const xs = fillSegment(part, a, b, px, prof);
    if (!xs) return null;
    part.forEach((e, i) => out.push({ tag: e.tag, kind: e.kind, x: xs[i] as [number, number] }));
  }
  if (k !== free.length) return null;
  return out.sort((p, q) => p.x[0] - q.x[0]);
}

/** Splits the ordered free elements over segments proportionally to the segment lengths (each segment ≥ 1). */
function defaultSplit(free: readonly El[], segs: readonly [number, number][]): number[] | null {
  if (segs.length === 0) return free.length ? null : [];
  if (segs.length === 1) return [free.length];
  if (free.length < segs.length) return null;
  const counts = segs.map(() => 1);
  let left = free.length - segs.length;
  // greedily give elements to the segment with the largest remaining length per element
  let k = segs.length;
  while (left > 0) {
    let best = 0;
    let bestV = -1;
    for (let s = 0; s < segs.length; s++) {
      const len = (segs[s] as [number, number])[1] - (segs[s] as [number, number])[0];
      const v = len / ((counts[s] as number) + 1);
      if (v > bestV) {
        bestV = v;
        best = s;
      }
    }
    counts[best] = (counts[best] as number) + 1;
    left--;
    k++;
  }
  void k;
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------------
// instance handling
// ---------------------------------------------------------------------------------------------------------------------

interface Inst {
  inst: CertifiedInstance;
  rooms: RoomInfo[];
  intents: DoorIntent[];
  /** day chain (open edges, and the door of a closed kitchen to Essen/Wohnen) in order, living last */
  dayChain: string[];
  /** kitchen kind of the instance (RFC 011, D4: closed kitchen, separable bay, Essküche, Wohnküche) */
  kitchenKind: KitchenKind;
  night: string[];
  service: string[];
  hasFl: boolean;
  /** room parameters per tag (storage target shared by 'a' and 'hwr', D1) */
  rp: Map<string, RoomP>;
}

function habitableTag(tag: string, type: RoomType, params: UnitParams, zimmer: number): boolean {
  if (params.room(type, zimmer).habitable) return true;
  const m = tag.split('+');
  return m.includes('w') || m.includes('e');
}

function prepInstance(inst: CertifiedInstance, params: UnitParams, zimmer: number): Inst | null {
  const rooms: RoomInfo[] = [];
  for (const n of inst.nodes) {
    if (n.type === 'EXT') continue;
    const type = n.type as RoomType;
    if (NON_LEAF_TYPES.has(type)) continue;
    const kitchen = type === 'KUECHE' || type === 'WOHNKUECHE' || type === 'KOCHNISCHE' || n.id.split('+').includes('k');
    rooms.push({
      tag: n.id, type, habitable: habitableTag(n.id, type, params, zimmer), night: NIGHT_TYPES.has(type),
      day: DAY_TYPES.has(type) || isLiving(type), living: isLiving(type), kitchen,
    });
  }
  const byTag = new Map(rooms.map((r) => [r.tag, r]));
  const circ = new Set(rooms.filter((r) => CIRC_TYPES.has(r.type)).map((r) => r.tag));
  if (!rooms.some((r) => r.type === 'DIELE')) return null;
  const nonRoom = new Set(inst.nodes.filter((n) => n.type === 'EXT' || NON_LEAF_TYPES.has(n.type as RoomType)).map((n) => n.id));
  // compatible: every edge between two rooms is circulation–room or an open edge inside the day chain; a closed
  // kitchen (D4) joins the day chain through its door to Essen/Wohnen (the rooms must share a wall as well)
  const dayAdj = new Map<string, string[]>();
  for (const e of inst.accessEdges) {
    if (nonRoom.has(e.a) || nonRoom.has(e.b)) continue;
    const A = byTag.get(e.a);
    const B = byTag.get(e.b);
    if (!A || !B) return null;
    if (circ.has(e.a) || circ.has(e.b)) continue;
    if (A.day && B.day && (e.kind === 'open' || (e.kind === 'door' && (A.kitchen || B.kitchen)))) {
      dayAdj.set(e.a, [...(dayAdj.get(e.a) ?? []), e.b]);
      dayAdj.set(e.b, [...(dayAdj.get(e.b) ?? []), e.a]);
      continue;
    }
    return null;
  }
  // day chain: path through the open edges, living room at one end (preferably last)
  const day = rooms.filter((r) => r.day);
  for (const r of day) if ((dayAdj.get(r.tag)?.length ?? 0) > 2) return null;
  const ends = day.filter((r) => (dayAdj.get(r.tag)?.length ?? 0) <= 1).sort((a, b) => Number(a.living) - Number(b.living) || (a.tag < b.tag ? -1 : 1));
  const chain: string[] = [];
  const seen = new Set<string>();
  let cur = ends[0];
  while (cur && !seen.has(cur.tag)) {
    chain.push(cur.tag);
    seen.add(cur.tag);
    const nx = (dayAdj.get(cur.tag) ?? []).filter((t) => !seen.has(t)).sort()[0];
    cur = nx ? byTag.get(nx) : undefined;
  }
  if (chain.length !== day.length) return null;
  const night = rooms.filter((r) => r.night).map((r) => r.tag).sort((a, b) => (byTag.get(a)?.type === 'SCHLAFEN' ? -1 : byTag.get(b)?.type === 'SCHLAFEN' ? 1 : a < b ? -1 : 1));
  const service = rooms.filter((r) => !r.day && !r.night && !CIRC_TYPES.has(r.type)).map((r) => r.tag).sort((a, b) => {
    // Bad, WC, HWR (washing machine at the shaft, D1), then storage
    const rank = (t: string) => { const ty = byTag.get(t)?.type; return ty === 'BAD' ? 0 : ty === 'WC' ? 1 : t === HWR_TAG ? 2 : 3; };
    return rank(a) - rank(b) || (a < b ? -1 : 1);
  });
  const tags = rooms.map((r) => r.tag);
  const rp = new Map(rooms.map((r) => [r.tag, params.roomOf(r.tag, r.type, zimmer, tags)]));
  const kitchenKind = kitchenKindOf(inst.nodes, inst.accessEdges);
  return { inst, rooms, intents: instanceIntents(inst), dayChain: chain, kitchenKind, night, service, hasFl: rooms.some((r) => r.type === 'FLUR'), rp };
}

// ---------------------------------------------------------------------------------------------------------------------
// evaluation
// ---------------------------------------------------------------------------------------------------------------------

interface Eval { cost: number; terms: CostTerms; pieces: Map<string, Rect[]>; /** Phase C: the layout also passes the tier-2 checks (soft tier with hard wet rooms) */ wetTier?: boolean }
interface Fail { ruleId: string; message_de: string }

function netPieces(tag: string, pieces: readonly Rect[], wf: WF, extra: readonly Line[] = []): { net: Rect[]; facLen: number; facNoGallery: number; facWin: number; facDay: number; facSun: number; noisy: boolean; noise: NoiseClass | null; noiseNight: NoiseClass | null; quietTouch: boolean } {
  const net: Rect[] = [];
  // RFC 017: `extra` = the room-facing sides of the loggia band (a window into the open loggia counts as facade)
  const lines = extra.length ? [...wf.fac, ...extra] : wf.fac;
  let facLen = 0;
  let facNoGallery = 0;
  /** Fassade, an der Fenster möglich sind (ohne Galerie, ohne fensterlose Wand noWindows) */
  let facWin = 0;
  let facDay = 0;
  /** non-gallery frontage outside the north sector */
  let facSun = 0;
  let noisy = false;
  const touched: (NoiseClass | null)[] = [];
  /** UMW-L9/L10: Schlafraum-Stufen (Nacht, sonst Tag) und Kontakt zu einer ruhigen Fassade, ohne Galerie */
  const touchedNight: (NoiseClass | null)[] = [];
  let quietTouch = false;
  for (const p of pieces) {
    const ins: Record<BoxSide, number> = { S: 0, N: 0, W: 0, E: 0 };
    for (const s of ['S', 'N', 'W', 'E'] as BoxSide[]) {
      const len = s === 'S' || s === 'N' ? p.x1 - p.x0 : p.y1 - p.y0;
      const c = s === 'S' ? p.y0 : s === 'N' ? p.y1 : s === 'W' ? p.x0 : p.x1;
      let fac = 0;
      let gal = 0;
      for (const l of lines) {
        if (l.side !== s) continue;
        const v = onLine(p, l);
        if (l.gallery) gal += v;
        else fac += v;
        if (v > 0) {
          facLen += v;
          if (!l.gallery) facNoGallery += v;
          if (!l.gallery && !l.noWin) facWin += v;
          // Planungshinweis Tagzone: fensterlose Plattenränder (noWindows: Kerbe, Wohnungstrennwand) bringen keine Sonne (C-S9)
          if (!l.gallery && !l.north && !(wf.dayZone && l.noWin)) facSun += v;
          if (s === wf.day) facDay += v;
          if (l.noisy) noisy = true;
          touched.push(l.noise);
          if (!l.gallery) touchedNight.push(sleepClassOf(l));
          if (!l.gallery && l.noise === 'quiet') quietTouch = true;
        }
      }
      let own = 0;
      for (const q of pieces) if (q !== p) own += sharedLength(p, q) > 0 && ((s === 'S' && q.y1 === p.y0) || (s === 'N' && q.y0 === p.y1) || (s === 'W' && q.x1 === p.x0) || (s === 'E' && q.x0 === p.x1)) ? sharedLength(p, q) : 0;
      const onBox = (s === 'S' && c === 0) || (s === 'N' && c === wf.D) || (s === 'W' && c === 0) || (s === 'E' && c === wf.W);
      const onVoid = wf.voids.some((v) => (s === 'S' && v.y1 === c) || (s === 'N' && v.y0 === c) ? v.x0 < p.x1 && v.x1 > p.x0 : (s === 'W' && v.x1 === c) || (s === 'E' && v.x0 === c) ? v.y0 < p.y1 && v.y1 > p.y0 : false);
      ins[s] = fac * 2 >= len || own * 2 >= len ? 0 : gal * 2 >= len ? HALF_GALLERY : onBox || onVoid ? HALF_PARTY : HALF_INNER;
    }
    const r = { x0: p.x0 + ins.W, y0: p.y0 + ins.S, x1: p.x1 - ins.E, y1: p.y1 - ins.N };
    if (r.x1 > r.x0 && r.y1 > r.y0) net.push(r);
  }
  void tag;
  return { net, facLen, facNoGallery, facWin, facDay, facSun, noisy, noise: loudestOf(touched), noiseNight: loudestOf(touchedNight), quietTouch };
}

/**
 * Wandanteil einer Randstrecke (netStripArea) wie netPieces: an der Fassade 0 (die Außenwand liegt außerhalb des Felds), an der
 * Galerie die halbe Galeriewand, am Feldrand und an Kerbe/Schacht die halbe Trennwand, sonst die halbe Innenwand
 */
function stripInset(wf: WF, extra: readonly Line[]): StripInset {
  const lines = extra.length ? [...wf.fac, ...extra] : wf.fac;
  return (s, c, lo, hi) => {
    let fac = 0;
    let gal = 0;
    for (const l of lines) {
      if (l.side !== s || l.c !== c) continue;
      const v = Math.max(0, Math.min(hi, l.hi) - Math.max(lo, l.lo));
      if (l.gallery) gal += v;
      else fac += v;
    }
    const len = hi - lo;
    if (fac * 2 >= len) return 0;
    if (gal * 2 >= len) return HALF_GALLERY;
    const onBox = (s === 'S' && c === 0) || (s === 'N' && c === wf.D) || (s === 'W' && c === 0) || (s === 'E' && c === wf.W);
    const onVoid = wf.voids.some((v) => (s === 'S' && v.y1 === c) || (s === 'N' && v.y0 === c) ? v.x0 < hi && v.x1 > lo : (s === 'W' && v.x1 === c) || (s === 'E' && v.x0 === c) ? v.y0 < hi && v.y1 > lo : false);
    return onBox || onVoid ? HALF_PARTY : HALF_INNER;
  };
}

/**
 * Netto-Streifen eines Raums (m²) wie die Prüfregel STREIFEN auf dem ausgelieferten Plan (host/dtoChecks): Aufenthaltsräume,
 * Küche und Diele jeder Teil schmaler als 1,25 m netto (auch der ganze Raum), reiner Flur 1,20 m, Bad/WC/Abstell/HWR nur
 * Fortsätze eines breiteren Kerns; Flächen unter STREIFEN_MIN_AREA_M2 zählen nicht
 */
const STORE_TYPES: ReadonlySet<string> = new Set(['ABSTELL', 'HWR']);
function roomStripM2(type: RoomType, ps: readonly Rect[], ins: StripInset): number {
  const r = netStripArea(ps, ins, type === 'FLUR' ? FLUR_STREIFEN_MIN_MM : STREIFEN_MIN_MM);
  // Nebenräume: nur Fortsätze – ein Abstellraum ab ABSTELL_NISCHE_MAX_M2 aber auch als Ganzes (kein langer Schlauch)
  if (STREIFEN_SERVICE_TYPES.has(type) && r.core === 0 && !(STORE_TYPES.has(type) && r.thin / 1e6 >= ABSTELL_NISCHE_MAX_M2)) return 0;
  const a = r.thin / 1e6;
  return a > STREIFEN_MIN_AREA_M2 ? a : 0;
}

function maxShared(a: readonly Rect[], b: readonly Rect[]): number {
  let m = 0;
  for (const x of a) for (const y of b) m = Math.max(m, sharedLength(x, y));
  return m;
}

function connectedPieces(rs: readonly Rect[]): boolean {
  if (rs.length <= 1) return true;
  const seen = new Set<number>([0]);
  const q = [0];
  while (q.length) {
    const i = q.pop() as number;
    for (let j = 0; j < rs.length; j++) if (!seen.has(j) && sharedLength(rs[i] as Rect, rs[j] as Rect) >= 250) {
      seen.add(j);
      q.push(j);
    }
  }
  return seen.size === rs.length;
}

/**
 * `stripSoft`: der Schlauch eines Aufenthaltsraums (EV-AUFENTHALT-STREIFEN) ist auch in den Stufen 0–2 nur Kosten – für die
 * zurückgestellten Grundrisse (search, `deferred`) und die Prüfung „Bad am Schacht“ (wetTier) der Stufe 3
 */
// ---------------------------------------------------------------------------------------------------------------------
// Planungshinweis Tagzone (AnchoredField.dayZone; Dok. 69 §16 R3/R4/R6): die Polygonecke einer Kreuzteilung gehört dem Wohnraum,
// Schlafräume und Nebenräume liegen an den geraden Halbseiten. Eine Entwurfsvorgabe der Teilung, kein Umweltdatum – die Terme
// ändern weder Besonnung noch Lärm noch Tag-/Nachtseite und erscheinen in keinem Befund (nur in den Kosten der Ableitung)
// ---------------------------------------------------------------------------------------------------------------------
/** Kosten: Schlaf- oder Nebenraum mit Fassade in der Tagzone (lexikografisch: fällt weg, wenn ein Grundriss ohne bleibt) */
export const ZONE_NIGHT_TERM = 'zoneNight';
/** Kosten: Wohnraum deckt weniger als ZONE_LIVING_SHARE der Zonenfassade */
export const ZONE_LIVING_TERM = 'zoneLiving';
/** Kosten: eigene Küche (Küche/Kochnische, Essküche) mit Fassade in der Tagzone – die Küche gehört an die Kernseite (R6) */
export const ZONE_KITCHEN_TERM = 'zoneKitchen';
/** Kosten (Stufe 3): Wohnraum an der Tagzone ohne Reserve für die beim Setzen entfallende Ecke */
export const ZONE_RESERVE_TERM = 'zoneReserve';
/** geduldete Fassade eines Schlaf-/Nebenraums in der Tagzone (Wandanschluss, Raster), mm */
const ZONE_TOL = 625;
/** Reserve des Fensterbedarfs (Fläche × Faktor) in Feldern mit Tagzone: Raumwachstum beim Setzen */
const ZONE_WINDOW_RESERVE = 1.12;
/** Zuschlag zur Fassadenlänge für das Fenster eines Schlafraums in Feldern mit Tagzone (Fensterraster), mm */
const ZONE_WINDOW_SLACK = 500;
const ZONE_NIGHT_COST = 1.5;
const ZONE_NIGHT_COST_M = 0.5;
const ZONE_LIVING_SHARE = 0.5;
const ZONE_LIVING_COST = 1.0;
const ZONE_KITCHEN_COST = 0.5;
const ZONE_COVER: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'WOHNKUECHE', 'ESSEN']);
const ZONE_AVOID: ReadonlySet<RoomType> = new Set<RoomType>(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'BAD', 'WC', 'ABSTELL']);

/** Fassadenlänge der Stücke innerhalb der Tagzone (mm; ohne Galerie und Brandwand) */
function zoneFacade(ps: readonly Rect[], wf: WF): number {
  const z = wf.dayZone;
  if (!z) return 0;
  let s = 0;
  for (const p of ps) {
    const q = intersection(p, z);
    if (!q) continue;
    for (const l of wf.fac) if (!l.gallery && !l.noWin) s += onLine(q, l);
  }
  return s;
}

/** Dicke der Außenwand beim Setzen auf den echten Umriss (host/windmill WALL), mm */
const SET_WALL = 350;
/** Rand der Platte, ab dem ein Raumstück als an der Fassade liegend gilt (Außenwand + Toleranz), mm */
const SET_EDGE = 600;

/**
 * Fläche von Raumstücken nach dem Setzen auf den echten Umriss (Dok. 69 §22): ein Stück an einer Fassadenseite der Platte reicht bis an
 * die echte Fassade (dort, wo die Wohnung über die Platte hinausgeht, wächst es; wo die Polygonecke die Platte abschneidet, schrumpft es);
 * geschnitten mit den Fassadenkanten des Umrisses, je um die Außenwand nach innen versetzt. Näherung der Randabbildung des Hosts.
 */
function setArea(pieces: readonly Rect[], wf: WF): number {
  const ring = wf.realOutline as Vec2[];
  const n = ring.length;
  const c = { x: wf.W / 2, y: wf.D / 2 };
  const sides = new Set(wf.fac.filter((l) => !l.gallery && !l.noWin).map((l) => l.side));
  // jenseits der Platte auf einer Fensterseite (die Wohnung reicht dort über die Platte hinaus)
  const beyond = (v: Vec2) => (sides.has('S') && v.y < -300) || (sides.has('N') && v.y > wf.D + 300) || (sides.has('W') && v.x < -300) || (sides.has('E') && v.x > wf.W + 300);
  // Fassadenkanten (schräg, oder achsparallel jenseits der Platte auf einer Fensterseite) als Halbebenen n·p ≥ d, um SET_WALL nach innen;
  // Trennwände und Kerbe (achsparallel am Plattenrand bzw. innen) begrenzen die Raumstücke ohnehin
  const hs: { nx: number; ny: number; d: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const axis = Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1;
    if (axis && !beyond({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) continue;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1) continue;
    let nx = -(b.y - a.y) / L;
    let ny = (b.x - a.x) / L;
    if (nx * (c.x - a.x) + ny * (c.y - a.y) < 0) { nx = -nx; ny = -ny; }
    hs.push({ nx, ny, d: nx * a.x + ny * a.y + SET_WALL });
  }
  const BIG = 6000;
  let total = 0;
  for (const q of pieces) {
    const r = {
      x0: q.x0 <= SET_EDGE && sides.has('W') ? q.x0 - BIG : q.x0,
      x1: q.x1 >= wf.W - SET_EDGE && sides.has('E') ? q.x1 + BIG : q.x1,
      y0: q.y0 <= SET_EDGE && sides.has('S') ? q.y0 - BIG : q.y0,
      y1: q.y1 >= wf.D - SET_EDGE && sides.has('N') ? q.y1 + BIG : q.y1,
    };
    let poly: Vec2[] = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
    for (const h of hs) {
      const out: Vec2[] = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i]!;
        const q2 = poly[(i + 1) % poly.length]!;
        const fp = h.nx * p.x + h.ny * p.y - h.d;
        const fq = h.nx * q2.x + h.ny * q2.y - h.d;
        if (fp >= 0) out.push(p);
        if ((fp >= 0) !== (fq >= 0)) {
          const t = fp / (fp - fq);
          out.push({ x: p.x + (q2.x - p.x) * t, y: p.y + (q2.y - p.y) * t });
        }
      }
      poly = out;
      if (poly.length < 3) break;
    }
    if (poly.length >= 3) total += Math.abs(poly.reduce((s2, p, i) => s2 + p.x * poly[(i + 1) % poly.length]!.y - poly[(i + 1) % poly.length]!.x * p.y, 0)) / 2;
  }
  return total;
}

/** Kostenterme der Tagzone (leer ohne Hinweis) */
function zoneTerms(rooms: readonly RoomInfo[], pieces: ReadonlyMap<string, Rect[]>, wf: WF): CostTerms {
  const z = wf.dayZone;
  // Ecke dem Nachtraum (Dok. 69 §22): die Zone ist hier kein Wohnraum-Gebot
  if (!z || wf.cornerNight) return {};
  const total = zoneFacade([z], wf);
  if (total <= 0) return {};
  const out: CostTerms = {};
  let cover = 0;
  for (const r of rooms) {
    const c = zoneFacade(pieces.get(r.tag) ?? [], wf);
    if (c <= 0) continue;
    if (ZONE_COVER.has(r.type)) cover += c;
    else if (ZONE_AVOID.has(r.type) && c > ZONE_TOL) out[ZONE_NIGHT_TERM] = (out[ZONE_NIGHT_TERM] ?? 0) + ZONE_NIGHT_COST + ZONE_NIGHT_COST_M * (c / 1000);
    else if ((r.type === 'KUECHE' || r.type === 'KOCHNISCHE') && c > ZONE_TOL) out[ZONE_KITCHEN_TERM] = (out[ZONE_KITCHEN_TERM] ?? 0) + ZONE_KITCHEN_COST;
  }
  const share = cover / total;
  if (share < ZONE_LIVING_SHARE) out[ZONE_LIVING_TERM] = ZONE_LIVING_COST + 2 * (ZONE_LIVING_SHARE - share);
  return out;
}

function evaluate(placed: readonly Placed[], it: Inst, wf: WF, params: UnitParams, zimmer: number, tier: Tier, stripSoft = false): Eval | Fail {
  const strict = tier === 0;
  const firm = tier <= 1;
  /** wet rooms hard (bath at the shaft, wet/storage caps) in all tiers but the last (AP-5) */
  const wetHard = tier <= 2;
  /** UMW-L1: die Wohnung hat eine ruhige Fassade (lärmabgewandte Seite) – Schlafräume am Lärm sind vermeidbar */
  const quietSide = wf.fac.some((l) => !l.gallery && l.noise === 'quiet');
  /** UMW-L9/L10 (Lärmkarten, Dok. 49 U1): nur mit Nachtwerten; leiseste Nachtseite der Wohnung (Fassaden mit Fenstern) */
  const nightData = hasNightData(wf.fac);
  const quietestNight = nightData ? quietestOf(wf.fac.filter((l) => !l.gallery && !l.noWin).map(sleepClassOf)) : null;
  const sleepAtQuiet: boolean[] = [];
  const pieces = new Map<string, Rect[]>();
  for (const p of placed) {
    if (!p.tag) continue;
    const cs = carve(p.rect, wf.voids);
    pieces.set(p.tag, [...(pieces.get(p.tag) ?? []), ...cs]);
  }
  const terms: CostTerms = {};
  const add = (k: string, v: number) => { terms[k] = (terms[k] ?? 0) + v; };
  // RFC 017 § 11 Loggiaband: the loggia leaf (tag 'f') – B-10 as in engine/roomCost freisitzEval (open side ≥ minDepth,
  // depth within [minDepth, maxDepth], area ≥ minArea and ≤ cap; soft term `freisitz`), and its room-facing sides as
  // facade lines (`extra`) of the rooms behind and beside it
  const extra: Line[] = [];
  let loggiaDepth = 0;
  const lgPieces = pieces.get(LOGGIA_TAG) ?? [];
  if (lgPieces.length) {
    if (lgPieces.length !== 1) return { ruleId: 'B-10', message_de: 'Loggia zerfällt in Teile' };
    const lg = lgPieces[0] as Rect;
    const fp = params.freisitz;
    const open: { side: BoxSide; len: number; noisy: boolean; noise: NoiseClass | null; north: boolean; sun?: SunLine }[] = [];
    for (const s of ['S', 'N', 'W', 'E'] as BoxSide[]) {
      let len = 0;
      let noisy = false;
      const noises: (NoiseClass | null)[] = [];
      let north = true;
      let sun: SunLine | undefined;
      for (const l of wf.fac) {
        if (l.side !== s || l.gallery || l.noWin) continue;
        const v = onLine(lg, l);
        if (v <= 0) continue;
        len += v;
        if (l.noisy) noisy = true;
        noises.push(l.noise);
        if (!l.north) north = false;
        if (l.sun && (!sun || l.sun.h > sun.h)) sun = l.sun;
      }
      if (len > 0) open.push({ side: s, len, noisy, noise: loudestOf(noises), north, ...(sun ? { sun } : {}) });
    }
    const longest = [...open].sort((p, q) => q.len - p.len)[0];
    if (!longest || longest.len < fp.minDepth) return { ruleId: 'B-10', message_de: 'Loggia ohne offene Seite zur Fassade' };
    const isOpen = (s: BoxSide) => open.some((o) => o.side === s);
    // net ≈ axis minus half an inner wall on the room-facing sides (zone estimate; the walls are detailed downstream)
    const netW = lg.x1 - lg.x0 - (isOpen('W') ? 0 : HALF_INNER) - (isOpen('E') ? 0 : HALF_INNER);
    const netH = lg.y1 - lg.y0 - (isOpen('S') ? 0 : HALF_INNER) - (isOpen('N') ? 0 : HALF_INNER);
    const depth = longest.side === 'S' || longest.side === 'N' ? netH : netW;
    if (depth < fp.minDepth) return { ruleId: 'B-10', message_de: `Loggia: Tiefe ${fmtM(depth)} < ${fmtM(fp.minDepth)}` };
    if (depth > fp.maxDepth) return { ruleId: 'B-10', message_de: `Loggia: Tiefe ${fmtM(depth)} > ${fmtM(fp.maxDepth)}` };
    const area = netW * netH;
    if (area < fp.minArea) return { ruleId: 'B-10', message_de: `Loggia: Fläche ${(area / 1e6).toFixed(1)} m² < ${(fp.minArea / 1e6).toFixed(1)} m²` };
    if (area > LOGGIA_CAP_M2 * 1e6) return { ruleId: 'B-10', message_de: `Loggia: Fläche ${(area / 1e6).toFixed(1)} m² > ${LOGGIA_CAP_M2} m²` };
    const corner = open.length >= 2 && open.every((o) => o.len >= fp.minDepth);
    let v = corner ? -0.25 : -0.1;
    if (depth < fp.targetDepth) v += 0.2 * ((fp.targetDepth - depth) / 1000);
    if (area < fp.targetArea) v += 0.05 * ((fp.targetArea - area) / 1e6);
    else if (area > fp.targetArea) v += 0.15 * ((area - fp.targetArea) / 1e6);
    if (open.some((o) => o.noisy)) v += 0.15;
    add('freisitz', v);
    loggiaDepth = lg.y1 - lg.y0;
    const base = { gallery: false, noisy: longest.noisy, noise: longest.noise, north: longest.north, noWin: false, ...(longest.sun ? { sun: longest.sun } : {}) };
    if (!isOpen('N')) extra.push({ ...base, side: 'S', c: lg.y1, lo: lg.x0, hi: lg.x1 });
    if (!isOpen('S')) extra.push({ ...base, side: 'N', c: lg.y0, lo: lg.x0, hi: lg.x1 });
    if (!isOpen('W')) extra.push({ ...base, side: 'E', c: lg.x0, lo: lg.y0, hi: lg.y1 });
    if (!isOpen('E')) extra.push({ ...base, side: 'W', c: lg.x1, lo: lg.y0, hi: lg.y1 });
  }
  let total = 0;
  let circArea = 0;
  /** Nebenflächen: Diele, Flur, Bad, WC, Abstellraum/HWR */
  let sideArea = 0;
  const areaOf = new Map<string, number>();
  /** non-north non-gallery frontage per room tag (orientation check after the loop) */
  const sunOf = new Map<string, number>();
  /** day-facade frontage per room tag (Fixer 2 design flags) */
  const dayOf = new Map<string, number>();
  const facOf = new Map<string, number>();
  const stripIns = stripInset(wf, extra);
  for (const r of it.rooms) {
    const ps = pieces.get(r.tag);
    if (!ps || !ps.length) return { ruleId: 'C-H9', message_de: `Raum '${r.tag}' ohne Fläche` };
    if (!connectedPieces(ps)) return { ruleId: 'C-H3', message_de: `Raum '${r.tag}' zerfällt in getrennte Teile` };
    // connected only through a sliver (e.g. a 75-mm Diele strip to the entrance stub) is not connected
    const thick = ps.filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) >= SLIVER);
    if (!thick.length || !connectedPieces(thick)) return { ruleId: 'C-H3', message_de: `Raum '${r.tag}' nur über einen schmalen Streifen verbunden` };
    // EV-04 (review round 2): Diele/Flur pieces are walkways ≥ 0,90 m (axis 0,90 m + one inner wall)
    if (CIRC_TYPES.has(r.type)) {
      const narrow = ps.filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) < PATH_W + 2 * HALF_INNER).length;
      if (narrow) {
        if (firm) return { ruleId: 'EV-04', message_de: `${r.tag}: Gang schmaler als ${fmtM(PATH_W)}` };
        add('narrowCirc', 0.6 * narrow);
      }
    }
    const rp = it.rp.get(r.tag) ?? params.room(r.type, zimmer);
    const n = netPieces(r.tag, ps, wf, extra);
    // Ecke dem Nachtraum (Dok. 69 §22): Mindest- und Höchstfläche gelten für die Fläche nach dem Setzen auf den echten Umriss
    const area = wf.cornerNight && wf.realOutline ? setArea(n.net, wf) : n.net.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
    const wid = inscribed(n.net);
    if (wid + 10 < rp.minW) return { ruleId: 'B2-MINWIDTH', message_de: `${r.tag}: lichte Breite ${fmtM(wid)} < ${fmtM(rp.minW)}` };
    if (area < rp.minA)
      return {
        ruleId: 'B2-MINAREA',
        message_de: `${r.tag}: Fläche zu klein`,
      };
    // slivers (e.g. a 50-mm Diele strip beside a core notch): no floor, no door backing
    const thin = ps.filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) < SLIVER).length;
    if (thin) {
      if (firm) return { ruleId: 'B2-MINWIDTH', message_de: `${r.tag}: Raumstreifen schmaler als ${fmtM(SLIVER)}` };
      add('sliver', 1.0 * thin);
    }
    // Nutzer 16.11.2026 (Bild 2, „wegen der festen Dielenbreite ein sehr schmaler Streifen WK“) und 17.11.2026 („keine schmalen,
    // langen Raumfortsätze in irgendeinem Raum“): kein Raum hat einen Streifen schmaler als STREIFEN_MIN_MM netto (Flur 1,20 m,
    // Nebenräume nur Fortsätze), gemessen wie die Prüfregel STREIFEN am ausgelieferten Plan (roomStripM2: lichte Maße, nicht
    // Achsmaß – ein Dielenarm von 1,25 m Achse ist 1,15 m licht). Diele und Flur zusammen nach der Schleife (ein Raum im Plan).
    // Bis Stufe 2 zurückgestellt (search: `deferred`; die Bandstrukturen mit der Gangkante auf der Kerbkante bzw. breiterem
    // Gang der nächsten Stufe rücken nach), danach Kosten; findet keine Stufe einen Grundriss ohne Streifen, der nach Kosten
    // nicht schlechter ist, gelten die zurückgestellten (zoneDeriveOver)
    if (!CIRC_TYPES.has(r.type) && r.tag !== LOGGIA_TAG) {
      const strip = roomStripM2(r.type, ps, stripIns);
      if (strip > 0) {
        if (wetHard && !stripSoft && !streifenMildOn) return { ruleId: STREIFEN_RULE, message_de: `${r.tag}: ${fmtM2(strip)} schmaler als ${fmtM(STREIFEN_MIN_MM)} (Streifen)` };
        add(STREIFEN_TYPES.has(r.type) ? 'livingStrip' : 'roomStrip', LIVING_STRIP_COST + strip);
      }
    }
    // Nutzer 14.11.2026 („seltsame Restflächen“): Bad, WC, Abstellraum und HWR sind ein Rechteck – kein L um eine Kernecke oder
    // einen Vorsprung (ein Streifen neben dem Kern ist unbrauchbar). Hart bis Stufe 2, danach Kosten
    if (r.type === 'BAD' || r.type === 'WC' || r.type === 'ABSTELL') {
      const bx0 = Math.min(...ps.map((q) => q.x0));
      const by0 = Math.min(...ps.map((q) => q.y0));
      const bx1 = Math.max(...ps.map((q) => q.x1));
      const by1 = Math.max(...ps.map((q) => q.y1));
      const axisArea = ps.reduce((t, q) => t + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
      if (axisArea < 0.97 * (bx1 - bx0) * (by1 - by0)) {
        if (wetHard) return { ruleId: 'B2-FORM', message_de: `${r.tag}: kein Rechteck (L-Form um eine Ecke)` };
        add('serviceShape', 1.0);
      }
    }
    // HARD upper area (RoomSpec.maxArea: WC 3,8 m², D3) – every tier
    if (rp.hardMaxA !== null && area > rp.hardMaxA && !r.tag.includes('+')) {
      return { ruleId: r.type === 'WC' ? 'EV-WC-MAX' : 'B2-MAXAREA', message_de: `${r.tag}: Fläche über dem Höchstmaß ${fmtM(Math.round(rp.hardMaxA / 1000))}` };
    }
    // upper area bound (no surplus dumping)
    const cap = roomAreaCap(rp, r.tag);
    // NUTZER 05.11.2026: an Aufenthaltsraum never more than ROOM_OVER_HARD_FACTOR × the plausibility cap – hard in
    // EVERY tier (the soft tier spread 60–110 m² Wohnküchen over oversized slots; B2-MAXAREA-HART in the report)
    if (area > roomHardCap(cap, r.type)) return { ruleId: 'B2-MAXAREA', message_de: `${r.tag}: Fläche über der Höchstfläche ${fmtM(Math.round(roomHardCap(cap, r.type) / 1000))} (Spanne + ${roomHardPctDe(r.type)})` };
    if (area > cap) {
      // tier 2: wet/storage rooms up to 1,25 × their cap (the prior cap is ≈ p90 – a little above is no defect)
      // tier 3: wet/storage rooms never above 1,5 × cap (a 13-m² Bad / 31-m² Bad took the surplus of 100-m² slots in
      // wet-led G5 plans, round 2 – D3 Bad cap from the priors)
      // Fixer round 1: Bad/WC at most 1,25 × the prior cap in every tier (D3: Bäder 5,9–6,0 m² against the DE target
      // 3,9). An oversized Diele/Flur (17–24 m² in G4/G5, rooms rather than hallways) costs as much as an oversized wet
      // room; a hard cap (1,5 × cap) in tiers 2/3 was tried and dropped: in G5 it removed every layout with the bath at
      // the shaft (golden wetAtShaft) – the core position forces long Dielen there
      // Fixer round 2 (D3 „Bad kompakt“, review): Bad/WC at most 1,0 × the prior cap in tiers 0–2 – the same bound as
      // B2-MAXAREA (generator and report agree; the shaft is a void, so an in-bath shaft is not part of the area) – and
      // 1,25 × in the last-resort tier 3 (at 1,0 there G4/BY lost every variant, also with storage off; measured).
      // Diele/Flur: hard at the cap in tiers 0–1, at CIRC_WET_MAX × cap in tier 2 and NO_GROW_SOFT_MAX × cap in tier 3
      // (Dielen of 17–31 m² ranked first in G4/G5); the surplus goes to the rooms beside the corridor (trimCorridor:
      // storage first). 1,0 × in tier 2 lost the bath at the shaft in G5/SN (10 of 12, measured Fixer round 2).
      const hard = strict || (firm && (NO_GROW.has(r.type) || area > 1.5 * cap)) || (wetHard && NO_GROW.has(r.type) && area > 1.25 * cap)
        || (NO_GROW.has(r.type) && area > NO_GROW_SOFT_MAX * cap)
        || ((r.type === 'BAD' || r.type === 'WC') && area > (wetHard ? 1 : BATH_SOFT_MAX) * cap)
        || (CIRC_TYPES.has(r.type) && (firm || area > (tier === 2 ? CIRC_WET_MAX : NO_GROW_SOFT_MAX) * cap));
      if (hard) return { ruleId: 'B2-MAXAREA', message_de: `${r.tag}: Fläche über der Plausibilitätsgrenze ${fmtM(Math.round(cap / 1000))}` };
      add('oversize', (NO_GROW.has(r.type) || CIRC_TYPES.has(r.type) ? 3 : 1.5) * Math.min(3, (area - cap) / cap));
      // Phase C (caps, hard where an alternative exists): storage room / HWR (rules.json storage.roomCapM2 6 m²,
      // hwr.capM2 8 m²) and Diele (prior cap) above their cap – zoneDeriveOver drops such layouts whenever the slot
      // has one without (lexicographic, after the bath at the shaft)
      if (r.type === 'ABSTELL' || r.type === 'DIELE') add('capOver', 0);
    }
    // Phase C: bedrooms above NIGHT_CAP_FACTOR × their DE target (priors) – capOver (dropped where an alternative exists)
    if (r.night && rp.targetA > 0 && area > NIGHT_CAP_FACTOR * rp.targetA) add('capOver', 0);
    // Phase E (review r0-3, user 02.11.2026): a storage room without a door is a niche (≤ 1,5 m² or ≤ 0,80 m deep, core
    // storage limits); a larger open alcove is corridor („Dielennische (offen)“) – the instance with a door (closed
    // Abstellraum, counts towards the storage target) wins whenever the slot has one (capOver, after the bath at the shaft)
    if (r.type === 'ABSTELL' && area > STORAGE_NICHE_MAX_AREA_M2 * 1e6 && wid > STORAGE_NICHE_MAX_DEPTH_MM
      && !it.intents.some((i) => i.kind === 'door' && (i.a === r.tag || i.b === r.tag))) {
      add('capOver', 0);
      add('openBay', 0.5 * (area / 1e6 - STORAGE_NICHE_MAX_AREA_M2));
      // Nutzer 03.11.2026 (Zweispänner rechts wie links, Dielennischen nehmen Fassadenfläche): an open alcove on the facade
      // is excluded where a tier with alternatives runs, else it costs per metre of frontage
      if (n.facLen > 0) {
        if (wetHard) return { ruleId: 'B-09', message_de: `${r.tag}: offene Dielennische an ${fmtM(n.facLen)} Fassade` };
        add('openBayFacade', 1.5 * (n.facLen / 1000));
      }
    }
    // proportion (rules.json maxAspect, measured on the bounding box of all pieces)
    if (rp.maxAspectHard !== null && ps.length === 1 && bboxAspect(ps) > rp.maxAspectHard + 1e-9) {
      // HARD proportion (AP-4, rules.json maxAspectHard) in EVERY tier: the report rejects it as design-hard (G = 0), so a
      // plan with it is no usable variant (integration round 1); maxAspect below is the soft limit
      return { ruleId: 'B2-ASPECT', message_de: `${r.tag}: Seitenverhältnis ${bboxAspect(ps).toFixed(2)} > ${rp.maxAspectHard.toFixed(2)}` };
    }
    if (rp.maxAspect !== null) {
      const a = bboxAspect(ps);
      // Fixer round 1: night rooms keep the firm proportion limit in tier 2 as well (Zimmer 3,3 × 6,5 m in G2)
      if ((firm || (wetHard && r.night)) && a > rp.maxAspect * 1.1) return { ruleId: 'B2-ASPECT', message_de: `${r.tag}: Seitenverhältnis ${a.toFixed(2)} > ${(rp.maxAspect * 1.1).toFixed(2)}` };
      if (a > rp.maxAspect) add('aspect', (strict ? 0.3 : 0.8) * (a - rp.maxAspect));
    }
    sunOf.set(r.tag, n.facSun);
    dayOf.set(r.tag, n.facDay);
    facOf.set(r.tag, n.facLen);
    // wet and storage rooms take no facade frontage (windowless strips on the facade, review round 1)
    // Bürovorgabe (02.11.2026): a daylight bath is preferred to an interior one – a Bad/WC on a night/side facade costs
    // nothing, an interior Bad a little (interior baths stay fine where geometry and mix force them); a storage room on
    // the facade is clearly unwanted (it can take the place of the interior bath)
    if ((r.type === 'BAD' || r.type === 'WC') && n.facLen > 0 && n.facDay > 0) add('wetFacade', 0.35 * (n.facDay / 1000));
    if (r.type === 'BAD' && n.facLen <= 0) add('bathInterior', BATH_INTERIOR_COST);
    if (r.type === 'ABSTELL' && n.facLen > 0) add('storeFacade', STORE_FACADE_COST * (n.facLen / 1000));
    if (r.type === 'ABSTELL') {
      const a = bboxAspect(ps);
      if (a > STORE_ASPECT_MAX) add('storeAspect', STORE_ASPECT_COST * Math.min(4, a - STORE_ASPECT_MAX));
      // Nutzer 28.11.2026 (Leipziger 1, B1U1): ein Abstellraum/HWR neben der Diele ist so tief wie die Diele – ein Überstand
      // über das Dielenband hinaus springt in den Nachbarraum (Versprung zur Wohnküche)
      let step = 0;
      for (const q of ps) for (const d of pieces.get('d') ?? []) {
        const side = Math.abs(q.x1 - d.x0) <= 260 || Math.abs(q.x0 - d.x1) <= 260;
        const front = Math.abs(q.y1 - d.y0) <= 260 || Math.abs(q.y0 - d.y1) <= 260;
        if (side && Math.min(q.y1, d.y1) - Math.max(q.y0, d.y0) >= 600) step = Math.max(step, Math.max(0, d.y0 - q.y0) + Math.max(0, q.y1 - d.y1));
        if (front && Math.min(q.x1, d.x1) - Math.max(q.x0, d.x0) >= 600) step = Math.max(step, Math.max(0, d.x0 - q.x0) + Math.max(0, q.x1 - d.x1));
      }
      if (step > 150) add('storeStep', STORE_STEP_COST + STORE_STEP_COST * (step / 1000));
    }
    // Fixer round 1 (Phase C): least of all on the day facade (a 1,3-m HWR strip on the south front of G2)
    if ((r.type === 'BAD' || r.type === 'WC' || r.type === 'ABSTELL') && n.facDay > 0) add('wetDayFacade', 0.6 * (n.facDay / 1000));
    // Fixer round 2: no Diele/Flur running out to the facade (a windowless corridor end on 2,5 m of frontage, G5) –
    // more than CIRC_FACADE_MAX of non-gallery facade is hard in tiers 0–2 and a cost in tier 3 (gallery = entrance side)
    // Planungshinweis Tagzone (Kreuzteilung, Dok. 69 §16 R5): Kerbkanten und Wohnungstrennwände sind dort fensterlose Plattenränder
    // (noWindows), keine Fassadenfront – die Diele am Kern verliert keine Fensterfläche; gezählt wird nur Fassade, an der Fenster möglich sind
    const circFac = wf.dayZone ? n.facWin : n.facNoGallery;
    if (CIRC_TYPES.has(r.type) && circFac > CIRC_FACADE_MAX) {
      if (wetHard) return { ruleId: 'EV-CIRC-FASSADE', message_de: `${r.tag}: Verkehrsfläche an ${fmtM(circFac)} Fassade ohne Fenster` };
      add('circFacade', 0.5 * (circFac / 1000));
    }
    total += area;
    areaOf.set(r.tag, area);
    if (CIRC_TYPES.has(r.type)) circArea += area;
    if (SIDE_TYPES.has(r.type)) sideArea += area;
    // Fixer round 1: no narrow legs in night rooms (an L-shaped Zimmer with a 1,2-m corridor leg to its door)
    // (placements, not carved pieces: a piece beside a shaft notch is no leg)
    // Fixer round 2 (D1): the same for storage rooms / HWR – every leg of an L-shaped ABSTELL is a usable storage
    // room (≥ 1,10 m, HWR ≥ storage.hwr.minWidth), never a 0,3-m leftover arm along the bath
    const own = r.night || r.type === 'ABSTELL' ? placed.filter((p) => p.tag === r.tag) : [];
    if (own.length > 1) {
      const legW = (r.type === 'ABSTELL' ? (r.tag === HWR_TAG ? params.hwrMinW : STORE_LEG_MIN) : Math.min(rp.minW, NIGHT_LEG_MIN)) + 2 * HALF_INNER;
      // Phase C: a leg at the facade (window alcove beside a stacked bath, G5 corner 4 Zi) needs NIGHT_ALCOVE_MIN only
      const atFacade = (q: Rect) => wf.fac.some((l) => !l.gallery && onLine(q, l) > 0);
      const legs = own.filter((p) => Math.min(p.rect.x1 - p.rect.x0, p.rect.y1 - p.rect.y0) < (r.night && atFacade(p.rect) ? Math.min(legW, NIGHT_ALCOVE_MIN + 2 * HALF_INNER) : legW)).length;
      if (legs) {
        if (wetHard) return { ruleId: 'B2-MINWIDTH', message_de: `${r.tag}: Raumteil schmaler als ${fmtM(legW - 2 * HALF_INNER)}` };
        add('narrowLeg', 0.8 * legs);
      }
    }
    if (r.habitable) {
      const fac = r.night ? n.facNoGallery : n.facLen;
      if (fac <= 0) return { ruleId: r.night && n.facLen > 0 ? 'C-H7' : 'LBO-AUFENTHALT-FASSADE', message_de: `${r.tag}: kein Fassadenkontakt` };
      // window need incl. piers between okta windows (≤ 2,01 m each) and a margin for the axis grid
      // Planungshinweis Tagzone (Kreuzteilung): die Räume wachsen beim Setzen auf den echten Umriss (Platte kleiner als die Wohnung), die
      // Fenster nicht – Fensterbedarf mit Reserve (strenger, nie lockerer als die Regel)
      const wArea = wf.dayZone ? Math.max(area * ZONE_WINDOW_RESERVE, area + (wf.facadeGrowthMm ?? 0) * n.facWin) : area;
      const wNeed = Math.ceil((wArea * params.windowRatio) / params.windowH);
      const nWin = Math.max(1, Math.ceil(wNeed / 2010));
      // Tagzone: zusätzlich ZONE_WINDOW_SLACK für Fensterraster und Achsen (die Fenster wachsen beim Setzen nicht mit)
      const need = wNeed + 2 * Math.max(params.pier, CORNER_MIN) + (nWin - 1) * params.pier + 250 + (wf.dayZone && r.night ? ZONE_WINDOW_SLACK : 0);
      if (fac < need) return { ruleId: 'LBO-FENSTER', message_de: `${r.tag}: Fassade ${fmtM(fac)} < Fensterbedarf ${fmtM(need)}` };
      if (r.living && n.facLen - n.facNoGallery >= n.facLen) return { ruleId: 'LBO-FENSTER', message_de: `${r.tag}: Wohnen nur zur Galerie` };
      // Lärmseite (Nutzer 14.11.2026): Schlafen gehört zur ruhigen Seite, Zimmer möglichst auch (vorher 0,15 – zu schwach,
      // in Leipziger 1 lagen 20 von 37 Schlafräumen zur Straße)
      // UMW-L1: Stärke je Lärmstufe, doppelt, wenn die Wohnung eine ruhige Fassade hat (rules/environment.ts)
      if (r.night && nightData) {
        // UMW-L9: Nachtstufe über der leisesten Nachtseite der Wohnung (gen/unit/noise.ts nightSleepNoiseCost)
        const nc = nightSleepNoiseCost(r.type, [n.noiseNight], quietestNight);
        if (nc > 0) add(NOISE_QUIET_TERM, nc);
        sleepAtQuiet.push(n.quietTouch);
      } else if (r.night) {
        const nc = sleepNoiseCost(r.type, [n.noise], quietSide);
        // mit ruhiger Fassade eigener Term (NOISE_QUIET_TERM): er wiegt in dropFlagged gegen „Bad am Schacht“
        if (nc > 0) add(quietSide ? NOISE_QUIET_TERM : 'acoustic', nc);
      }
      if (r.living && n.facDay <= 0) add('orient', 0.4);
      // daylight depth
      const depth = Math.min(...ps.map((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0)));
      void depth;
    } else if (r.kitchen && (n.facLen <= 0 || (r.type === 'KUECHE' && n.facLen < KITCHEN_WINDOW_MIN_ROUGH + 2 * params.pier))) {
      // D4: a closed kitchen needs daylight (kitchenModes.closed.needsDaylight, EV-KUECHE-GESCHLOSSEN) – hard in
      // tiers 0–2; the separable bay prefers its own window (kitchenModes.bay.ownWindow 'preferred')
      // Fixer round 1 (Phase C): a Küche with less frontage than one window needs (0,885 m + piers) is windowless
      // (gen/detail places no window there: G1/SN, 1,8 m of south facade without a window)
      if (it.kitchenKind === 'closed' && r.tag === 'k' && wetHard) return { ruleId: 'EV-KUECHE-GESCHLOSSEN', message_de: `k: geschlossene Küche ohne Fenster (Fassade ${fmtM(n.facLen)})` };
      // KUECHE.windowlessRequires 'mechVent+shaft': a windowless Küche of its own touches a shaft of the slot
      if (r.type === 'KUECHE' && !r.tag.includes('+') && wf.shafts.length && !ps.some((q) => wf.shafts.some((sh) => rectDist(q, sh) <= SHAFT_TOUCH))) {
        if (wetHard) return { ruleId: 'LBO-FENSTERLOSE-KUECHE', message_de: `${r.tag}: Küche ohne Fenster und nicht am Schacht (Lüftung über Schacht)` };
        add('kitchenNoVent', 1.5);
      }
      add('kitchenLight', it.kitchenKind === 'closed' && r.tag === 'k' ? 1.5 : it.kitchenKind === 'bay' && r.tag === 'k' ? 0.6 : 0.3);
    }
    const tgt = rp.targetA;
    const d = (area - tgt) / Math.max(1, tgt);
    // Integrator round 1 (Phase E, D_KS): oversize of a bedroom / kitchen is convex (+ OVERSIZE_CONVEX · d²) – the surplus
    // of a large slot is spread over the rooms (and the living room, linear only, takes most of it) instead of one 26-m²
    // Zimmer next to a 14-m² one
    const lin = CIRC_TYPES.has(r.type) || r.type === 'BAD' || r.type === 'ABSTELL' ? 0.5 : 0.15;
    add('area', d > 0 ? lin * Math.min(d, 3) + (r.habitable && !r.living ? OVERSIZE_CONVEX * Math.min(d, 3) ** 2 : 0) : 0.8 * d * d);
    if (r.habitable) {
      // A-01: depth from the facade side
      let main = ps[0] as Rect;
      for (const q of ps) if ((q.x1 - q.x0) * (q.y1 - q.y0) > (main.x1 - main.x0) * (main.y1 - main.y0)) main = q;
      const onSN = wf.fac.some((l) => (l.side === 'S' || l.side === 'N') && onLine(main, l) > 0);
      // RFC 017: a room lit only through the loggia band – daylight comes from the parapet line (loggia depth added)
      const direct = wf.fac.some((l) => !l.gallery && ps.some((q) => onLine(q, l) > 0));
      const onSNLoggia = !direct && extra.some((l) => (l.side === 'S' || l.side === 'N') && onLine(main, l) > 0);
      const depth = (onSN || onSNLoggia ? main.y1 - main.y0 : main.x1 - main.x0) + (direct ? 0 : loggiaDepth);
      if (depth > params.daylightDepth) add('daylight', 0.3 * ((depth - params.daylightDepth) / 1000));
    }
    // C-H8: wet rooms / kitchens within reach of a shaft of the slot
    if (wf.shafts.length && (r.type === 'BAD' || r.type === 'WC' || r.kitchen)) {
      let dist = Number.POSITIVE_INFINITY;
      for (const q of ps) for (const s of wf.shafts) dist = Math.min(dist, rectDist(q, s));
      const lim = r.type === 'BAD' || r.type === 'WC' ? params.shaftMaxWC : params.shaftMaxSink;
      // Nutzer 03.11.2026: beyond the reach a cost (the room needs a shaft of its own), no longer hard
      if (dist > lim) add('shaftFar', SHAFT_FAR_COST);
      if (r.type === 'BAD' && dist > SHAFT_TOUCH) add('shaft', 0.2);
      add('shaftDist', 0.02 * (dist / 1000));
    }
  }
  // C-H8 / EV-17: the (main) bath shares a wall with a shaft of the slot – a cost in every tier since 03.11.2026 (Nutzer:
  // „Bäder können eigene Schächte haben, bestenfalls mit der Küche gekoppelt … die Regel blockiert viele Lösungen“;
  // was hard in tiers 0–2, AP-5 / D5 ≥ 65 %); without a bath any wet room counts
  const baths = it.rooms.filter((r) => r.type === 'BAD');
  // Nutzer 13.11.2026 (2 Zi in der Innenecke: Wohnküche | Bad | Schlafen an der Fassade, Bad fern von Eingang und Schacht):
  // ein Bad an der Fassade zwischen zwei Aufenthaltsräumen (auf gegenüberliegenden Seiten) zerschneidet die Fassade – es gehört
  // an das Ende der Raumfolge, an Eingang/Schacht oder neben die Küche
  for (const b of baths) {
    if (!((facOf.get(b.tag) ?? 0) > 0)) continue;
    const bq = pieces.get(b.tag) ?? [];
    const sides = new Set<string>();
    for (const o of it.rooms) {
      if (o.tag === b.tag || !o.habitable) continue;
      for (const q of pieces.get(o.tag) ?? []) for (const r of bq) {
        const ox = Math.min(q.x1, r.x1) - Math.max(q.x0, r.x0);
        const oy = Math.min(q.y1, r.y1) - Math.max(q.y0, r.y0);
        if (oy >= 1000 && Math.abs(q.x1 - r.x0) <= 260) sides.add('W');
        if (oy >= 1000 && Math.abs(q.x0 - r.x1) <= 260) sides.add('E');
        if (ox >= 1000 && Math.abs(q.y1 - r.y0) <= 260) sides.add('S');
        if (ox >= 1000 && Math.abs(q.y0 - r.y1) <= 260) sides.add('N');
      }
    }
    if ((sides.has('W') && sides.has('E')) || (sides.has('S') && sides.has('N'))) add('bathBetween', BATH_BETWEEN_COST);
  }
  const wet = baths.length ? baths : it.rooms.filter((r) => r.type === 'WC');
  if (wf.shafts.length && wet.length) {
    // Fixer round 1: the shaft must not stand in the Diele (core.shaftSeated 'touch': no other room wraps it, wet
    // contact ≥ its short side) – a bath touching a shaft that stands free in the Diele is not "am Schacht" (G2/G5
    // wet-led plans, 0,275-m passage); moved shafts must be flush ('flush', gen/pipeline)
    let roomsAt: { type: string; tag: string; rects: Rect[] }[] | null = null;
    const seated = new Map<Rect, boolean>();
    const isSeated = (sh: Rect) => {
      let v = seated.get(sh);
      if (v === undefined) {
        roomsAt ??= it.rooms.map((x) => ({ type: x.type, tag: x.tag, rects: pieces.get(x.tag) ?? [] }));
        seated.set(sh, (v = shaftSeated(sh, roomsAt, 'touch')));
      }
      return v;
    };
    const touch = (tag: string) => (pieces.get(tag) ?? []).some((q) => wf.shafts.some((sh) => rectDist(q, sh) <= SHAFT_TOUCH && isSeated(sh)));
    if (!wet.some((r) => touch(r.tag))) {
      // ≥ 4 Zi with the WC at the shaft: the wet-led shaft plan gives the bath a shaft of its own
      const wcAt = zimmer >= 4 && baths.length > 0 && it.rooms.some((r) => r.type === 'WC' && touch(r.tag));
      add('wetNotAtShaft', wcAt ? WET_OFF_COST / 2 : WET_OFF_COST);
    }
  }
  // Fixer round 1: a bedroom larger than the living room (Schlafen 29 m² beside Wohnen/Essen 20 m², G1) – the surplus
  // belongs to the day rooms; a cost proportional to the excess
  {
    const living = it.rooms.filter((r) => r.living).reduce((m, r) => Math.max(m, areaOf.get(r.tag) ?? 0), 0);
    if (living > 0) {
      for (const r of it.rooms) {
        if (!r.night) continue;
        const a = areaOf.get(r.tag) ?? 0;
        if (a > living) add('nightOverLiving', 1.0 * Math.min(2, (a - living) / living) + 0.2);
      }
    }
  }
  // schiefe Ecke (gen/unit/skewJoint.ts): keine Kette aus Nebenräumen quer zur Lagengrenze, Eckraum mit Reserve
  if (wf.skew) {
    const k = params.options.skewRoomMinScale ?? 1;
    const st = skewJointTerms(it.rooms.map((r) => ({ tag: r.tag, type: r.type, rects: pieces.get(r.tag) ?? [], area: areaOf.get(r.tag) ?? 0, minA: params.room(r.type, zimmer).minA / k })), wf.skew);
    for (const [name, v] of Object.entries(st)) add(name, v);
  }
  // UMW-L10 (Lärmkarten, Dok. 49 U1): Wohnung an einer Fassade über 65 dB La mit ruhiger Seite, aber ohne Schlafraum dort
  if (nightData) {
    const l10 = l10UnitCost(wf.fac.filter((l) => !l.gallery && !l.noWin).map((l) => l.noise), sleepAtQuiet);
    if (l10 > 0) add(NOISE_QUIET_TERM, l10);
  }
  // Fixer round 1 (Phase C): hierarchy of the night rooms – the Schlafen (main bedroom) is the largest night room; a
  // Zimmer above it (18–21 m² Zimmer beside 14–17 m² Schlafen in G4) costs, the surplus goes to Schlafen / Wohnen
  {
    const sl = it.rooms.filter((r) => r.type === 'SCHLAFEN').reduce((m, r) => Math.max(m, areaOf.get(r.tag) ?? 0), 0);
    const zm = it.rooms.filter((r) => r.type === 'ZIMMER').reduce((m, r) => Math.max(m, areaOf.get(r.tag) ?? 0), 0);
    if (sl > 0 && zm > sl) add('nightHierarchy', NIGHT_HIERARCHY_COST + 2 * Math.min(1, (zm - sl) / sl));
  }
  // Planungshinweis Tagzone (Dok. 69 §16): Wohnraum über die Ecke, Schlaf- und Nebenräume an die Halbseiten
  if (wf.dayZone) {
    for (const [k, v] of Object.entries(zoneTerms(it.rooms, pieces, wf))) add(k, v);
    // Reserve für die Polygonecke: der Wohnraum an der Zone verliert beim Setzen auf den echten Umriss bis zu dayZoneLossMm2 – seine
    // Mindestfläche gilt danach (B2); hart bis Stufe 2, danach Kosten
    const loss = wf.dayZoneLossMm2 ?? 0;
    if (loss > 0) {
      for (const r of it.rooms) {
        if (wf.cornerNight || !ZONE_COVER.has(r.type) || zoneFacade(pieces.get(r.tag) ?? [], wf) <= 0) continue;
        const minA = (it.rp.get(r.tag) ?? params.room(r.type, zimmer)).minA;
        const a = areaOf.get(r.tag) ?? 0;
        if (a - loss < minA) {
          if (wetHard) return { ruleId: 'B2-MINAREA', message_de: `${r.tag}: Fläche ohne Reserve für die Polygonecke (${fmtM2((a - loss) / 1e6)})` };
          add(ZONE_RESERVE_TERM, 2 + (minA - (a - loss)) / 1e6);
        }
      }
    }
  }
  // Fixer 2 (Phase C): design rules as flags (engine/design.ts: Diele vs Wohnen, room hierarchy, wet rooms on the day
  // facade, HWR size/proportion) – dropped below whenever the slot has a layout without them
  addDesignFlags(terms, designFlags(it.rooms.map((r) => ({
    tag: r.tag, type: r.type, area: areaOf.get(r.tag) ?? 0, dayFacade: dayOf.get(r.tag) ?? 0, aspect: bboxAspect(pieces.get(r.tag) ?? []), rects: pieces.get(r.tag) ?? [],
  })), params, zimmer));
  // Fixer round 1 (Phase C, A-10 / rules.json orientation): a unit with a facade outside the north sector does not put
  // its living room (and with it the Freisitz) only to the north while a bedroom or the Bad takes the sunny side
  // (G2/SN: Wohnküche and Freisitz north, Schlafen and Bad south) – hard in tiers 0–2, a strong cost in tier 3
  {
    const living = it.rooms.filter((r) => r.living);
    const sunAvailable = wf.fac.some((l) => !l.gallery && !l.north && !(wf.dayZone && l.noWin));
    if (sunAvailable && living.length && living.every((r) => (sunOf.get(r.tag) ?? 0) <= 0)) {
      const taker = it.rooms.find((r) => (r.night || r.type === 'BAD' || r.type === 'WC' || r.type === 'ABSTELL') && (sunOf.get(r.tag) ?? 0) > 0);
      if (taker) {
        if (wetHard) return { ruleId: 'C-S9', message_de: `Wohnen nur nach Norden, ${taker.tag} zur Sonnenseite` };
        add('orientSwap', 2);
      }
    }
  }
  // UMW-B6–B8 (Dok. 49, rules/environment.sun.ts; wie engine/derive.ts): nur mit Werten der Sonnenrechnung
  {
    const meas = [...wf.fac, ...extra].filter((l) => l.sun && !l.gallery && !l.noWin);
    if (meas.length) {
      const touches = (tag: string, ls: readonly Line[]) => (pieces.get(tag) ?? []).some((q) => ls.some((l) => onLine(q, l) >= SUN_CONTACT_MIN));
      // B6: ein Aufenthaltsraum an einer Fassade mit ≥ 1,5 h, in Familienwohnungen (ab 3 Zimmern) der Wohnraum
      const sunny = meas.filter((l) => (l.sun as SunLine).h >= SUN_MIN_H);
      const hab = it.rooms.filter((r) => r.habitable);
      if (sunny.length && hab.length && !hab.some((r) => touches(r.tag, sunny))) add('sunMin', SUN_MIN_COST);
      const living = it.rooms.filter((r) => r.living);
      if (zimmer >= FAMILY_MIN_ROOMS && sunny.length && living.length && !living.some((r) => touches(r.tag, sunny))) add('sunFamily', SUN_FAMILY_COST);
      // B7: an Fassaden mit VSC < 15 % höchstens 5 m tiefe Aufenthaltsräume (Achsmaß senkrecht zur Fassade)
      const dark = meas.filter((l) => { const v = (l.sun as SunLine).vsc; return v !== null && v < VSC_LOW_PCT; });
      if (dark.length) {
        for (const r of hab) {
          let over = 0;
          for (const q of pieces.get(r.tag) ?? []) {
            for (const l of dark) {
              if (onLine(q, l) < SUN_CONTACT_MIN) continue;
              over = Math.max(over, Math.ceil(((l.side === 'S' || l.side === 'N' ? q.y1 - q.y0 : q.x1 - q.x0) - VSC_DEPTH_MAX_MM) / 1000));
            }
          }
          if (over > 0) add('vscDepth', VSC_DEPTH_COST * over);
        }
      }
      // B8: Schlafraum mit Fenstern ausschließlich nach Westen
      for (const r of it.rooms) {
        if (!r.night) continue;
        const ls = meas.filter((l) => touches(r.tag, [l]));
        if (ls.length && ls.every((l) => (l.sun as SunLine).west)) add('westSleep', WEST_SLEEP_COST);
      }
    }
  }
  // D5 base rate (integration round 1): bedrooms beside a shaft (noise of the stack; SD v3 base rate SCHLAFEN/ZIMMER
  // at a shaft 20 %, target ≤ 25 %) – a cost per night room, so the bath takes the shaft wall where both could
  if (wf.shafts.length) {
    for (const r of it.rooms) {
      if (!r.night) continue;
      // 0,5 m net (the AP-10 measure) ≈ 0,6 m between axis rects
      if ((pieces.get(r.tag) ?? []).some((q) => wf.shafts.some((sh) => rectDist(q, sh) <= 600))) add('nightAtShaft', 1.0);
    }
  }
  // D1: the HWR (washing machine, water) within reach of a shaft of the slot (rules.json storage.hwr.shaftMaxDist)
  const hwr = it.rooms.find((r) => r.tag === HWR_TAG);
  if (hwr && wf.shafts.length) {
    let dist = Number.POSITIVE_INFINITY;
    // Nutzer 18.12.2026 (Neustadt Abschnitt 2: „Aber die Nachbarwohnung hat doch genau an der Stelle ein Bad mit Schacht“): the
    // shaft of the neighbour behind the party wall serves the HWR too
    for (const q of pieces.get(hwr.tag) ?? [])
      for (const sh of [...wf.shafts, ...wf.nearShafts]) dist = Math.min(dist, rectDist(q, sh));
    if (dist > params.hwrShaftMax) {
      if (wetHard) return { ruleId: 'EV-HWR', message_de: `HWR: Schachtabstand ${fmtM(dist)} > ${fmtM(params.hwrShaftMax)}` };
      add('hwrShaft', 0.5);
    }
  }
  // EV-18 / REF-08: free rect 1,40 × 1,70 m in the Diele at the entrance
  {
    const fr = params.dieleFree;
    const entryPieces = (pieces.get('d') ?? []).filter((q) => onLine(q, wf.entry) > 0);
    const net = netPieces('d', entryPieces, wf).net;
    const ok = net.some((q) => {
      const w = q.x1 - q.x0;
      const h = q.y1 - q.y0;
      return (w >= fr[0] && h >= fr[1]) || (w >= fr[1] && h >= fr[0]);
    });
    if (!ok && entryPieces.length) {
      if (firm) return { ruleId: 'EV-18', message_de: `Diele: keine Freifläche ${fmtM(fr[0])} × ${fmtM(fr[1])} an der Wohnungstür` };
      add('dieleFree', 0.5);
    }
  }
  // contract edges
  const rect = (t: string) => pieces.get(t) ?? [];
  for (const i of it.intents) {
    if (i.kind === 'adjShaft') continue;
    if (i.kind === 'entrance') {
      let c = 0;
      // the entrance door lands on a piece ≥ 0,90 m deep (no arrival on a 0,3-m alignment strip, review round 2)
      for (const q of rect(i.a)) if (tier >= 2 || Math.min(q.x1 - q.x0, q.y1 - q.y0) >= DOOR_DEPTH) c += onLine(q, wf.entry);
      if (c < params.doorEnt) return { ruleId: 'C-H1', message_de: `Wohnungstür nicht erfüllbar (${i.a}): ${fmtM(c)}` };
      continue;
    }
    if (!pieces.has(i.a) || !pieces.has(String(i.b))) continue; // FREISITZ etc. (detailing)
    const need = i.kind === 'open' ? params.openMin : params.doorInt;
    // doors need room depth on both sides (≥ 0,90 m); open passages a shared wall (and depth into Aufenthaltsräume, below)
    let s = i.kind === 'open' ? maxShared(rect(i.a), rect(String(i.b))) : sharedWithDepth(rect(i.a), rect(String(i.b)), DOOR_DEPTH);
    if (tier >= 2 && s < need + 100 && i.kind !== 'open') {
      // relaxed pass: a door without full swing depth is still realisable, but costly – yet never onto a sliver: both
      // pieces stay ≥ DOOR_MIN_DEPTH deep
      // Fixer round 1: a door to a storage room / HWR needs the golden probe depth (0,40 m) – the relaxed door of a
      // G1 HWR opened onto a 0,275-m Diele strip (golden doorBacked)
      // 03.11.2026: doors to Bad/WC too (a G4 bath door on a 0,275-m Diele strip, golden doorBacked)
      const storeDoor = [i.a, String(i.b)].some((t) => { const ty = it.rooms.find((x) => x.tag === t)?.type; return ty === 'ABSTELL' || ty === 'BAD' || ty === 'WC'; });
      s = sharedWithDepth(rect(i.a), rect(String(i.b)), storeDoor ? DOOR_MIN_DEPTH_STORE : DOOR_MIN_DEPTH);
      add('doorDepth', 0.8);
    }
    // 27.11.2026 (Leipziger 1, Wohnküche ohne Zugang): a door or open passage into an Aufenthaltsraum leads into the room – the
    // room (its pieces together) is a full door swing deep behind the stretch, never only a thin strip of it. The Diele was
    // „open“ to a 0,20-m strip of the Wohnküche between the neighbour's notch and the Diele band; maxShared counted the strip
    // and gen/detail put the door into the wall. Doors in tiers 0/1 already meet this (sharedWithDepth per piece).
    for (const [x, y] of [[i.a, String(i.b)], [String(i.b), i.a]] as const) {
      const ty = it.rooms.find((q) => q.tag === x)?.type;
      // (a Kochnische is a kitchen run open to its room, ~0,60 m deep – not an Aufenthaltsraum of its own)
      if (ty && ty !== 'KOCHNISCHE' && (DAY_TYPES.has(ty) || NIGHT_TYPES.has(ty))) s = Math.min(s, sharedBackedInto(rect(x), rect(y), DOOR_DEPTH));
      // Nutzer 18.12.2026 (Neustadt Abschnitt 5 oben, „Durchgangsbreite prüfen“): auch die Diele/der Flur ist an der Tür bzw. Öffnung
      // begehbar tief (Gang ≥ 0,90 m licht) – die Wohnküche hing über einen 0,65-m-Dielenstreifen neben der Kernkerbe an der Diele,
      // erreichbar nur durch einen 0,78-m-Spalt zwischen Badecke und Kernwand
      if (ty && CIRC_TYPES.has(ty)) s = Math.min(s, sharedBackedInto(rect(x), rect(y), PATH_W + 2 * HALF_INNER));
    }
    if (s < need + 100) return { ruleId: i.kind === 'open' ? 'D-07' : 'C-H3', message_de: `${i.kind === 'open' ? 'Öffnung' : 'Tür'} nicht erfüllbar (${i.a}–${i.b}): ${fmtM(s)}` };
  }
  // RFC 014 (U3a) EV-PASSAGE: clear passage ≥ 0,90 m (BF/R 1,20 m) on the free circulation area from the entrance to
  // every door – hard in every tier (Entwurfsminimum; WC and Abstellraum must not pinch the Diele). Measured with half
  // an inner wall on every side (the report measures the real party/core walls – see engine/passage.ts PassFrame)
  // Integrator round 1 (Phase E): measured with the real party/core/gallery walls of the slot (PassFrame) like the
  // report – a Diele band beside a core notch keeps the clear width at the Wohnungstür (G4/BY slot 6: 0,83 m)
  const pass = unitPassage(it.rooms.map((r) => ({ tag: r.tag, type: r.type, rects: pieces.get(r.tag) ?? [] })), it.intents, wf.entry, params, undefined, passFrameOf(wf));
  if (pass && !pass.ok) return { ruleId: 'EV-PASSAGE', message_de: passageMessage(pass, params.passage.clear) };
  // Streifen in Diele und Flur (Nutzer 17.11.2026, Regel STREIFEN): beide gehen im ausgelieferten Plan ohne Wand ineinander über und
  // sind dort ein Raum „Diele“ (host/dto mergeCirculation) – gemessen wird die Vereinigung je zusammenhängender Gruppe; ein Flur ohne
  // Diele (reiner Gang) mit 1,20 m, sonst 1,25 m netto (Dielenarm zur Schlafzimmertür, Gang neben der Kerbe)
  {
    const circ = it.rooms.filter((r) => CIRC_TYPES.has(r.type)).map((r) => ({ type: r.type, ps: pieces.get(r.tag) ?? [] }));
    const groups: { types: Set<RoomType>; ps: Rect[] }[] = [];
    for (const c of circ) {
      const hit = groups.filter((g) => g.ps.some((q) => c.ps.some((p) => sharedLength(p, q) > 0)));
      const g = { types: new Set<RoomType>([c.type, ...hit.flatMap((h) => [...h.types])]), ps: [...c.ps, ...hit.flatMap((h) => h.ps)] };
      for (const h of hit) groups.splice(groups.indexOf(h), 1);
      groups.push(g);
    }
    for (const g of groups) {
      const strip = roomStripM2(g.types.has('DIELE') ? 'DIELE' : 'FLUR', g.ps, stripIns);
      if (strip <= 0) continue;
      if (wetHard && !stripSoft && !streifenMildOn) return { ruleId: STREIFEN_RULE, message_de: `Diele/Flur: ${fmtM2(strip)} schmaler als ${fmtM(STREIFEN_MIN_MM)} (Streifen)` };
      add('roomStrip', LIVING_STRIP_COST + strip);
    }
  }
  // Nutzer 14.11.2026 („zu lange Flure statt Zimmer am Ende des Flurs“): a long corridor bar (≥ 4 m, aspect ≥ 3) should
  // end at an Aufenthaltsraum; ending at a Bad/Abstell/HWR or a wall it runs on as a passage past the rooms – a cost
  // Diele and Flur are separate leaves of the zone tree (merged in the DTO) – measured together as one walkway
  {
    const circTags = new Set(it.rooms.filter((r) => CIRC_TYPES.has(r.type)).map((r) => r.tag));
    const ps = [...circTags].flatMap((t) => pieces.get(t) ?? []).filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) >= SLIVER);
    const q: Rect = ps.length ? { x0: Math.min(...ps.map((p) => p.x0)), y0: Math.min(...ps.map((p) => p.y0)), x1: Math.max(...ps.map((p) => p.x1)), y1: Math.max(...ps.map((p) => p.y1)) } : { x0: 0, y0: 0, x1: 0, y1: 0 };
    const w = q.x1 - q.x0;
    const h = q.y1 - q.y0;
    const long = Math.max(w, h);
    const covered = ps.reduce((s, p) => s + (p.x1 - p.x0) * (p.y1 - p.y0), 0) >= 0.9 * w * h;
    const bar = ps.length > 0 && covered && long >= CORRIDOR_END_MIN_LEN && long >= 3 * Math.min(w, h);
    const e = wf.entry;
    const em = (e.lo + e.hi) / 2;
    const ex = e.side === 'W' || e.side === 'E' ? e.c : em;
    const ey = e.side === 'W' || e.side === 'E' ? em : e.c;
    let slab: Rect;
    if (w >= h) slab = Math.abs(q.x0 - ex) > Math.abs(q.x1 - ex) ? { x0: q.x0, x1: q.x0 + 1, y0: q.y0, y1: q.y1 } : { x0: q.x1 - 1, x1: q.x1, y0: q.y0, y1: q.y1 };
    else slab = Math.abs(q.y0 - ey) > Math.abs(q.y1 - ey) ? { x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y0 + 1 } : { x0: q.x0, x1: q.x1, y0: q.y1 - 1, y1: q.y1 };
    const endsAtRoom = !bar || it.rooms.some((o) => !circTags.has(o.tag) && !['BAD', 'WC', 'ABSTELL', 'HWR'].includes(o.type)
      && maxShared([slab], pieces.get(o.tag) ?? []) >= 700);
    if (!endsAtRoom) add('corridorEnd', CORRIDOR_END_COST * Math.min(2, long / CORRIDOR_END_MIN_LEN));
  }
  const circShare = total > 0 ? circArea / total : 0;
  // Nutzer 14.11.2026 (Dielen von 16–21 m² als L um Räume und Kern): Diele und Flur zusammen höchstens CIRC_UNIT_MAX der
  // Wohnfläche (mindestens CIRC_UNIT_FLOOR) – hart bis Stufe 2, danach steile Kosten
  {
    const lim = Math.max(CIRC_UNIT_FLOOR_M2 * 1e6, CIRC_UNIT_MAX * total);
    if (circArea > lim) {
      if (wetHard) return { ruleId: 'C-S5', message_de: `Diele und Flur zusammen ${(circArea / 1e6).toFixed(1)} m² > ${(lim / 1e6).toFixed(1)} m²` };
      add('circUnit', 2 + 4 * ((circArea - lim) / lim));
    }
  }
  // Nutzervorgabe „keine Dielen über 12 m²“ (Diele und Flur zusammen, netto – im Plan ein Raum, EV-DIELE-MAX): Kosten, damit
  // die Suche Grundrisse darunter bevorzugt
  // Koordinator 17.11.2026 (Mickten B1 k3: Diele 15,1 m² als langer Gang): ab DIELE_DEFER_M2 bis Stufe 2 zurückgestellt wie ein
  // Streifen – ein Grundriss darunter geht vor, wenn er nach Kosten nicht schlechter ist (zoneDeriveOver); sonst nur Kosten
  if (!streifenMildOn && circArea > DIELE_MAX_M2 * 1e6) {
    if (wetHard && !stripSoft && circArea > DIELE_DEFER_M2 * 1e6) return { ruleId: STREIFEN_RULE, message_de: `Diele und Flur ${(circArea / 1e6).toFixed(1)} m² > ${DIELE_MAX_M2} m²` };
    add('dieleMax', DIELE_MAX_COST + DIELE_MAX_COST_M2 * ((circArea - DIELE_MAX_M2 * 1e6) / 1e6));
  }
  // Koordinator 17.11.2026: Nebenflächen (Diele, Flur, Bad, WC, Abstellraum) im Verhältnis zur Wohnung – über SIDE_SHARE_GOOD steil
  {
    const share = total > 0 ? sideArea / total : 0;
    if (share > SIDE_SHARE_GOOD) add('sideShare', SIDE_SHARE_COST * (share - SIDE_SHARE_GOOD));
  }
  // circulation share (C-S5 / s_circ, review round 2: no 14-m² Diele in a 38-m² 1Zi)
  if (firm && circShare > CIRC_MAX) return { ruleId: 'C-S5', message_de: `Verkehrsfläche ${Math.round(circShare * 100)} % > ${Math.round(CIRC_MAX * 100)} %` };
  // Bürovorgabe (02.11.2026): low circulation is one of the most important rules – steep above CIRC_GOOD
  add('circ', CIRC_COST * circShare + CIRC_STEEP * Math.max(0, circShare - CIRC_GOOD));
  let cost = 0;
  for (const k of Object.keys(terms).sort()) {
    terms[k] = roundScore(terms[k] as number);
    cost += terms[k] as number;
  }
  return { cost: roundScore(cost), terms, pieces };
}

// ---------------------------------------------------------------------------------------------------------------------
// enumeration
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Wet-room stack (AP-5, D3 "Bad kompakt"): a Bad/WC in a FRONT/BACK band deeper than its plausible area allows is
 * sized by width only; buildLayout then cuts the column across the band – the wet room at the corridor side (door to
 * the Diele/Flur, next to a middle-zone shaft), the facade-side rest added to a neighbouring room as an L-extension.
 * Swiss/German Zweispänner practice: compact bath in the middle zone, never a 5-m-deep windowless strip.
 */
function stackable(type: RoomType, rp: RoomP, h: number): boolean {
  if (type !== 'BAD' && type !== 'WC') return false;
  const hn = h - 2 * HALF_INNER;
  return hn * rp.minW > Math.min(rp.capA, rp.hardMaxA ?? Number.POSITIVE_INFINITY) && hn - stackDepth(rp, rp.minW) >= STACK_REST;
}

/** Axis depth of a stacked wet room of net width wNet: target area / width, at least the minimum width and area. */
function stackDepth(rp: RoomP, wNet: number, margin = 0): number {
  const dNet = Math.max(rp.minW, Math.ceil(rp.minA / Math.max(1, wNet)), Math.ceil(rp.targetA / Math.max(1, wNet)));
  const cap = rp.hardMaxA !== null ? Math.min(rp.capA, rp.hardMaxA) : rp.capA;
  const dMax = Math.floor(cap / Math.max(1, wNet));
  // Phase C: `margin` (one grid step for ≥ 4 Zi) – a party wall (half 125 mm) on the long side or a shaft notch eats
  // into the net area (G5: bath at the shaft in the front band 3,7 m² < 3,8 m² without it)
  return Math.ceil((Math.max(rp.minW, Math.min(dNet, dMax)) + 2 * HALF_INNER + margin) / G) * G;
}

/**
 * Kitchen bay (RFC 011, D4; Swiss reference SD v3: closed kitchens p50 ≈ 3,1–3,9 × 2,1–2,5 m, open bays ≈ 3,3–3,6 ×
 * 2,2–2,4 m): a kitchen of its own ('k') in a FRONT/BACK band deeper than its plausible area allows is sized by width
 * only; buildLayout cuts the column across the band – the kitchen at the FACADE side (window, kitchen run), the
 * corridor-side rest added to the Wohnen/Essen beside it (Essplatz-/Durchgangszone in front of the kitchen).
 */
const KITCHEN_DEPTH_MIN = 2750;
const KITCHEN_DEPTH_MAX = 4250;
/** the Essplatz-/Durchgangszone behind the kitchen bay: 1,20 m clear (+ one inner wall, + half of the next) */
const KITCHEN_REST = 1375;
function kitchenStackable(tag: string, type: RoomType, rp: RoomP, h: number): boolean {
  if (tag !== 'k' || type !== 'KUECHE') return false;
  const hn = h - 2 * HALF_INNER;
  const w = Math.max(rp.minW, rp.prefW ?? rp.minW);
  return hn * w > 1.2 * rp.targetA && kitchenDepth(rp, w, h) !== null;
}

/**
 * Axis depth of a kitchen bay of net width wNet in a band of depth h: target area / width within
 * KITCHEN_DEPTH_MIN … _MAX, shortened to leave KITCHEN_REST; null if the bay would miss KUECHE.minArea or the minimum.
 */
function kitchenDepth(rp: RoomP, wNet: number, h: number): number | null {
  const d = Math.ceil(rp.targetA / Math.max(1, wNet)) + 2 * HALF_INNER;
  const want = Math.ceil(Math.min(KITCHEN_DEPTH_MAX, Math.max(KITCHEN_DEPTH_MIN, d)) / G) * G;
  const dK = Math.min(want, Math.floor((h - KITCHEN_REST) / G) * G);
  if (dK < KITCHEN_DEPTH_MIN || (dK - 2 * HALF_INNER) * wNet < rp.minA) return null;
  return dK;
}

/**
 * Eckwohnung (Nutzer 24.11.2026: „Ein Zimmer in den Eckwohnungen kleiner, dafür WK größer und besser möbliert“): das Kinderzimmer
 * bleibt bei seiner bevorzugten Breite (kein Zuwachs), der Wohnraum bekommt doppeltes Gewicht beim Verteilen des Überschusses
 */
function cornerBias(a: { corner?: boolean }, type: RoomType, living: boolean, el: El | null): El | null {
  if (!el || !a.corner) return el;
  if (type === 'ZIMMER') return { ...el, prefW: el.minW, grow: 0.2 };
  if (living) return { ...el, grow: el.grow * 2 };
  return el;
}

function sizeEl(tag: string, type: RoomType, h: number, params: UnitParams, zimmer: number, living: boolean, tier: Tier | null = null, rpIn?: RoomP, stack = false): El | null {
  const rp = rpIn ?? params.room(type, zimmer);
  if (stack && kitchenStackable(tag, type, rp, h)) {
    // D4 kitchen bay: the measured kitchen width (priors), never the full band depth
    const w = Math.ceil((rp.minW + WALL_EST) / G) * G;
    const pw = Math.max(w, Math.ceil((Math.max(rp.minW, rp.prefW ?? rp.minW) + WALL_EST) / G) * G);
    return { tag, kind: 'room', minW: w, prefW: pw, grow: 0, maxW: pw + 2 * G };
  }
  if (stack && stackable(type, rp, h)) {
    // width only: minimum width (or the preferred width of the priors, ≤ +0,25 m), never wider than needed
    // one grid step of margin: a party wall (half 125 mm) or a shaft beside the wet room eats into the clear width
    const w = Math.ceil((rp.minW + WALL_EST + G) / G) * G;
    const pw = Math.max(w, Math.ceil((Math.min(Math.max(rp.minW, rp.prefW ?? 0), rp.minW + 250) + WALL_EST) / G) * G);
    return { tag, kind: 'room', minW: w, prefW: pw, grow: 0, maxW: pw + G };
  }
  const hn = h - 2 * HALF_INNER;
  if (hn + 10 < rp.minW) return null;
  // Phase C: the living room may be allocated below its area minimum (LIVING_ALLOC_SHARE) – the facade-side rest of a
  // wet-room / kitchen stack and trimmed corridor ends join it as L-extensions; evaluate checks the final area
  const byArea = hn > 0 ? Math.ceil(((living && zimmer >= 4 ? LIVING_ALLOC_SHARE : 1) * rp.minA) / hn) : Number.POSITIVE_INFINITY;
  // HARD proportion (rules.json maxAspectHard, B2-ASPECT on the axis bounding box): a room across a deep band must be
  // at least depth / maxAspectHard wide (axis), otherwise it is a "Schlauch" the report rejects (G = 0) – every tier
  const byHardAspect = rp.maxAspectHard !== null && rp.maxAspectHard > 0 ? Math.ceil(h / rp.maxAspectHard) - WALL_EST : 0;
  const minW = Math.max(rp.minW, byArea, byHardAspect) + WALL_EST;
  if (!Number.isFinite(minW)) return null;
  const prefW = Math.max(minW, Math.ceil(rp.targetA / Math.max(1, hn)) + WALL_EST);
  const wet = NO_GROW.has(type);
  /** Bad/WC: 1,0 × cap in tiers 0–2, BATH_SOFT_MAX × cap in tier 3 (Fixer round 2, D3) */
  const bathLike = type === 'BAD' || type === 'WC';
  const grow = wet ? (tier === 3 && !bathLike ? 0.1 : 0) : living ? 3 : NIGHT_TYPES.has(type) ? 1.5 : DAY_TYPES.has(type) ? 1 : CIRC_TYPES.has(type) ? 0.3 : 0.1;
  const el: El = { tag, kind: 'room', minW: Math.ceil(minW / G) * G, prefW: Math.ceil(prefW / G) * G, grow };
  if (tier !== null && hn > 0) {
    // area cap and proportion cap (maxAspect × 1,1 against the band depth) as maximum width. Wet/storage rooms keep
    // their caps in every tier; habitable rooms may reach 1,5 × the area cap in tiers 1/2 and 1,5 × the proportion
    // cap in tier 2, where the rest is spread over the soft rooms (fillSegment)
    const capped = wet && (tier !== 3 || bathLike);
    // NUTZER 05.11.2026: Aufenthaltsräume up to ROOM_OVER_HARD_FACTOR × cap at most (was 1,5 in tiers 1–3)
    const kA = bathLike ? (tier === 3 ? BATH_SOFT_MAX : 1) : tier === 2 && wet ? 1.25 : capped || tier === 0 ? 1 : HARD_CAP_TYPES.has(type) ? ROOM_OVER_HARD_FACTOR : 1.5;
    const kP = capped || tier <= 1 ? 1 : 1.5;
    let byCap = Math.floor((kA * roomAreaCap(rp, tag)) / hn) + WALL_EST;
    if (rp.hardMaxA !== null && !tag.includes('+')) byCap = Math.min(byCap, Math.floor(rp.hardMaxA / hn) + WALL_EST);
    let byAspect = rp.maxAspect !== null ? Math.floor(hn * rp.maxAspect * 1.1 * kP) + 2 * HALF_INNER : Number.POSITIVE_INFINITY;
    if (rp.maxAspectHard !== null) {
      // HARD proportion in every tier (B2-ASPECT is design-hard: G = 0); the soft tier may not spread beyond it either
      const hardW = Math.floor(hn * rp.maxAspectHard) + 2 * HALF_INNER;
      byAspect = Math.min(byAspect, hardW);
      el.hardMaxW = Math.max(el.minW, Math.floor(hardW / G) * G);
    }
    // NUTZER 05.11.2026: the soft tier spreads the surplus only up to the hard area (ROOM_OVER_HARD_FACTOR × cap)
    if (hardCapApplies(type)) {
      const hardAreaW = Math.max(el.minW, Math.floor((Math.floor(roomHardCap(roomAreaCap(rp, tag), type) / hn) + WALL_EST) / G) * G);
      el.hardMaxW = Math.min(el.hardMaxW ?? Number.POSITIVE_INFINITY, hardAreaW);
    }
    el.maxW = Math.max(el.minW, Math.floor(Math.min(byCap, byAspect) / G) * G);
    // the soft tier spreads the surplus over the rooms – never over rooms with a hard area limit (WC, storage)
    if (tier >= 2 && !(wet && (tier === 2 || bathLike || rp.hardMaxA !== null))) el.softMax = true;
  }
  return el;
}

/** Band element of a layout; `sub` = part of the column [x] × sub.y given to another room (wet-room stack, AP-5);
 *  with `sub.x` (RFC 017 Loggiaband) only [sub.x] × sub.y, the rest of the column stays with the element. */
interface LayEl { tag: string; x: [number, number]; sub?: { tag: string; y: [number, number]; x?: [number, number] }; stack?: { tag: string; y: [number, number] }[] }
interface Layout {
  placed: Placed[];
  key: string;
  bands: { y: [number, number]; els: LayEl[] }[];
  /** Raumparameter nur für diesen Grundriss (flache Staffelwohnung, Nutzer 18.12.2026) */
  rp?: Map<string, RoomP>;
}

/**
 * Bad bündig an der Kernkante (Nutzer 17.12.2026, Eckwohnung neben dem Treppenhaus: „Bad näher an den Eingang schieben, in die
 * Flucht der Treppenhauswand“): liegt im Band an der Eingangsseite die Diele an der Wohnungstür und gleich daneben das Bad, endet die
 * Diele in dieser Variante genau an der Kernkante – das Bad rückt um den Versatz heran, der Raum dahinter (Wohnraum-Fortsatz, Zimmer)
 * gibt die Länge ab oder nimmt sie auf. Die Variante wird wie jede andere bewertet (Türen, Mindestmaße); nur Eingänge auf N/S.
 */
const CORE_FLUSH_MAX = 3000;
function coreFlushLayouts(l: Layout, wf: WF, typeOf: Map<string, RoomType>): Layout[] {
  const e = wf.entry;
  if (!wf.core?.length || (e.side !== 'N' && e.side !== 'S')) return [];
  // Kernkante: zusammenhängende Kernstrecke auf der Eingangsseite, die den Eingang enthält
  const segs = wf.core.filter((c) => c.side === e.side && Math.abs(c.c - e.c) <= 1).map((c) => [c.lo, c.hi] as [number, number]).sort((a, b) => a[0] - b[0]);
  let lo = e.lo;
  let hi = e.hi;
  for (let grew = true; grew;) {
    grew = false;
    for (const [a, b] of segs) if (a <= hi + 1 && b >= lo - 1 && (a < lo || b > hi)) { lo = Math.min(lo, a); hi = Math.max(hi, b); grew = true; }
  }
  const out: Layout[] = [];
  const onEntry = (r: Rect) => (e.side === 'N' ? r.y1 === e.c : r.y0 === e.c);
  for (const d of l.placed) {
    const dt = typeOf.get(d.tag);
    if (!(dt === 'DIELE' || dt === 'FLUR') || !onEntry(d.rect)) continue;
    if (Math.min(d.rect.x1, e.hi) - Math.max(d.rect.x0, e.lo) < 1000) continue;
    for (const dir of [1, -1] as const) {
      const dEdge = dir === 1 ? d.rect.x1 : d.rect.x0;
      const target = dir === 1 ? hi : lo;
      const delta = target - dEdge;
      if (delta === 0 || Math.abs(delta) > CORE_FLUSH_MAX) continue;
      const b = l.placed.find((q) => typeOf.get(q.tag) === 'BAD' && q.rect.y0 === d.rect.y0 && q.rect.y1 === d.rect.y1 && (dir === 1 ? q.rect.x0 === dEdge : q.rect.x1 === dEdge));
      if (!b) continue;
      const bEdge = dir === 1 ? b.rect.x1 : b.rect.x0;
      const n = l.placed.find((q) => q !== b && q.rect.y0 === d.rect.y0 && q.rect.y1 === d.rect.y1 && (dir === 1 ? q.rect.x0 === bEdge : q.rect.x1 === bEdge));
      if (!n || typeOf.get(n.tag) === 'BAD' || typeOf.get(n.tag) === 'WC') continue;
      const nd = dir === 1 ? { ...d.rect, x1: d.rect.x1 + delta } : { ...d.rect, x0: d.rect.x0 + delta };
      const nb = { ...b.rect, x0: b.rect.x0 + delta, x1: b.rect.x1 + delta };
      const nn = dir === 1 ? { ...n.rect, x0: n.rect.x0 + delta } : { ...n.rect, x1: n.rect.x1 + delta };
      if (nd.x1 - nd.x0 < 1500 || nn.x1 - nn.x0 < 1000) continue;
      const moved = new Map<Placed, Rect>([[d, nd], [b, nb], [n, nn]]);
      const placed = l.placed.map((q) => (moved.has(q) ? { tag: q.tag, rect: moved.get(q) as Rect } : q));
      const shift = (x: [number, number], r: Rect, to: Rect): [number, number] => (x[0] === r.x0 && x[1] === r.x1 ? [to.x0, to.x1] : x);
      const bands = l.bands.map((bd) => (bd.y[0] === d.rect.y0 && bd.y[1] === d.rect.y1
        ? { y: bd.y, els: bd.els.map((el) => ({ ...el, x: el.tag === d.tag ? shift(el.x, d.rect, nd) : el.tag === b.tag ? shift(el.x, b.rect, nb) : el.tag === n.tag ? shift(el.x, n.rect, nn) : el.x })) }
        : bd));
      out.push({ placed, key: `${l.key}|kern${dir}`, bands });
    }
  }
  return out;
}

/** k-element subsets of xs in list order (lexicographic by index) */
function* combinations<T>(xs: readonly T[], k: number, from = 0): Generator<T[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = from; i <= xs.length - k; i++) for (const rest of combinations(xs, k - 1, i + 1)) yield [xs[i] as T, ...rest];
}

function* permutations<T>(xs: readonly T[], cap: number): Generator<T[]> {
  if (xs.length <= 1) {
    yield [...xs];
    return;
  }
  let n = 0;
  const rec = function* (rest: T[], acc: T[]): Generator<T[]> {
    if (n >= cap) return;
    if (!rest.length) {
      n++;
      yield acc;
      return;
    }
    for (let i = 0; i < rest.length; i++) yield* rec([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, rest[i] as T]);
  };
  yield* rec([...xs], []);
}

/** Inserts the service rooms planned as '<band>@k' at index k of the band sequence (null if k is out of range). */
function insertAt(seq: string[], plan: Record<string, string>, band: 'F' | 'B'): string[] | null {
  const out = [...seq];
  for (const t of Object.keys(plan).sort()) {
    const v = plan[t] as string;
    if (!v.startsWith(`${band}@`)) continue;
    const k = Number(v.slice(2));
    if (!Number.isFinite(k)) return null;
    if (k > out.length - 1 || k < 1) return null;
    out.splice(k, 0, t);
  }
  return out;
}

/** A service plan resolved per position (Phase C, run time: filtered once, not per band structure). */
interface PlanSet { raw: Record<string, string>; F1: string[]; B0: string[]; B1: string[]; CL: string[]; CR: string[]; FS: string[]; BS: string[] }
function planSet(svc: readonly string[], raw: Record<string, string>): PlanSet {
  const at = (p: string) => svc.filter((t) => raw[t] === p);
  return { raw, F1: at('F1'), B0: at('B0'), B1: at('B1'), CL: at('CL'), CR: at('CR'), FS: at('FS'), BS: at('BS') };
}

/** HWR ans Flurende (Nutzer 18.12.2026): a layout with a HWR stacked into a night-room column, moved to the end of the
 *  Diele at the same slot end – the night room gets its whole column back ('|hf'), or keeps its width and moves into the
 *  column while the room beside it grows by the freed width ('|hs'). */
function hwrToCorridorEnd(l: Layout, typeOf: ReadonlyMap<string, RoomType>): Layout[] {
  const night = (t: string) => typeOf.get(t) === 'SCHLAFEN' || typeOf.get(t) === 'ZIMMER';
  const xMin = Math.min(...l.bands.flatMap((b) => b.els.map((e) => e.x[0])));
  const xMax = Math.max(...l.bands.flatMap((b) => b.els.map((e) => e.x[1])));
  const plain = (q: LayEl | undefined): q is LayEl => !!q && !q.sub && !q.stack;
  const out: Layout[] = [];
  for (const [bi, b] of l.bands.entries()) {
    for (const [ei, e] of b.els.entries()) {
      if (e.tag !== HWR_TAG || !e.sub || e.sub.x || !night(e.sub.tag)) continue;
      const right = e.x[1] >= xMax;
      if (!right && e.x[0] > xMin) continue;
      const host = e.sub.tag;
      const hi = right ? ei - 1 : ei + 1;
      const h = b.els[hi];
      if (!plain(h) || h.tag !== host) continue;
      const db = l.bands.find(
        (o, oi) =>
          oi !== bi &&
          o.els.some(
            (d) =>
              d.tag === 'd' &&
              plain(d) &&
              (right ? d.x[1] >= e.x[1] && d.x[0] < e.x[0] - 1500 : d.x[0] <= e.x[0] && d.x[1] > e.x[1] + 1500),
          ),
      );
      if (!db) continue;
      const d = db.els.find((q) => q.tag === 'd' && plain(q) && (right ? q.x[1] >= e.x[1] : q.x[0] <= e.x[0])) as LayEl;
      const cut = right ? e.x[0] : e.x[1];
      const w = e.x[1] - e.x[0];
      const cell = (x0: number, x1: number): Rect => ({ x0, y0: b.y[0], x1, y1: b.y[1] });
      const inBand = (r: Rect) => r.y0 >= b.y[0] && r.y1 <= b.y[1];
      const dRect = l.placed.find(
        (p) => p.tag === 'd' && p.rect.y0 >= db.y[0] && p.rect.y1 <= db.y[1] && p.rect.x0 < cut && p.rect.x1 > cut,
      );
      const hRect = l.placed.find(
        (p) => p.tag === host && inBand(p.rect) && p.rect.x0 === h.x[0] && p.rect.x1 === h.x[1],
      );
      if (!dRect || !hRect) continue;
      const inCol = (r: Rect) => r.x0 >= e.x[0] && r.x1 <= e.x[1] && inBand(r);
      const dEls: LayEl[] = db.els.flatMap((q): LayEl[] =>
        q !== d
          ? [q]
          : right
            ? [
                { tag: 'd', x: [d.x[0], cut] },
                { tag: HWR_TAG, x: [cut, d.x[1]] },
              ]
            : [
                { tag: HWR_TAG, x: [d.x[0], cut] },
                { tag: 'd', x: [cut, d.x[1]] },
              ],
      );
      const dPl: Placed[] = [
        { tag: 'd', rect: right ? { ...dRect.rect, x1: cut } : { ...dRect.rect, x0: cut } },
        { tag: HWR_TAG, rect: right ? { ...dRect.rect, x0: cut } : { ...dRect.rect, x1: cut } },
      ];
      const rest = l.placed.filter(
        (p) => p !== dRect && p !== hRect && !((p.tag === HWR_TAG || p.tag === host) && inCol(p.rect)),
      );
      const span: [number, number] = right ? [h.x[0], e.x[1]] : [e.x[0], h.x[1]];
      const withD = (els: LayEl[]) =>
        l.bands.map((o, oi) => (oi === bi ? { ...o, els } : o === db ? { ...o, els: dEls } : o));
      // (a) the whole column to the night room
      out.push({
        key: `${l.key}|hf`,
        placed: [...rest, { tag: host, rect: cell(span[0], span[1]) }, ...dPl],
        bands: withD(b.els.flatMap((q, qi): LayEl[] => (qi === ei ? [] : qi === hi ? [{ tag: host, x: span }] : [q]))),
      });
      // (b) the night room keeps its width, the room on its other side takes the freed width
      const ni = right ? hi - 1 : hi + 1;
      const n = b.els[ni];
      const nRect = plain(n)
        ? l.placed.find((p) => p.tag === n.tag && inBand(p.rect) && p.rect.x0 === n.x[0] && p.rect.x1 === n.x[1])
        : undefined;
      if (plain(n) && n.tag && !night(n.tag) && nRect) {
        const nx: [number, number] = right ? [n.x[0], n.x[1] + w] : [n.x[0] - w, n.x[1]];
        const hx: [number, number] = right ? [h.x[0] + w, e.x[1]] : [e.x[0], h.x[1] - w];
        out.push({
          key: `${l.key}|hs`,
          placed: [
            ...rest.filter((p) => p !== nRect),
            { tag: n.tag, rect: cell(nx[0], nx[1]) },
            { tag: host, rect: cell(hx[0], hx[1]) },
            ...dPl,
          ],
          bands: withD(
            b.els.flatMap((q, qi): LayEl[] =>
              qi === ei ? [] : qi === hi ? [{ tag: host, x: hx }] : qi === ni ? [{ ...n, x: nx }] : [q],
            ),
          ),
        });
      }
    }
  }
  return out;
}

/** Main search; returns candidate layouts (work frame + evaluation), best first. */
/** Service room placements (tag → 'CL' | 'CR' | 'B0' | 'B1' | 'F1'), most promising first. */
function servicePlans(svc: readonly string[], hasBack: boolean, level: number, split = false): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const add = (f: (t: string, i: number) => string) => out.push(Object.fromEntries(svc.map((t, i) => [t, f(t, i)])));
  // wet rooms (Bad, WC) next to the shaft in FRONT/BACK ('FS'/'BS' resolved per band), storage at a corridor end
  // the HWR goes to the shaft like the wet rooms (washing machine, D1)
  const wet = (t: string) => t === 'b' || t === 'wc' || t === 'b2' || t === HWR_TAG;
  if (hasBack) {
    add((t) => (wet(t) ? 'BS' : 'CL'));
    add((t) => (wet(t) ? 'BS' : 'CR'));
  }
  add((t) => (wet(t) ? 'FS' : 'CL'));
  add((t) => (wet(t) ? 'FS' : 'CR'));
  // Bad am Schacht, HWR am Flurende (Nutzer 18.12.2026, Neustadt Abschnitt 2: „HWR am rechten Flurende statt im Schlafen“)
  if (svc.includes(HWR_TAG) && svc.some((t) => t !== HWR_TAG && wet(t))) {
    for (const band of hasBack ? ['BS', 'FS'] : ['FS']) {
      add((t) => (t === HWR_TAG ? 'CR' : wet(t) ? band : 'CL'));
      add((t) => (t === HWR_TAG ? 'CL' : wet(t) ? band : 'CR'));
    }
    // … the corridor in the back band (no corridor band): the HWR at the far end of the back band
    if (hasBack) {
      add((t) => (t === HWR_TAG ? 'B1' : wet(t) ? 'BS' : 'CL'));
      add((t) => (t === HWR_TAG ? 'B0' : wet(t) ? 'BS' : 'CR'));
      add((t) => (t === HWR_TAG ? 'B1' : wet(t) ? 'B0' : 'CL'));
      add((t) => (t === HWR_TAG ? 'B0' : wet(t) ? 'B1' : 'CR'));
    }
  }
  add(() => 'CL');
  add(() => 'CR');
  if (svc.length > 1) {
    add((_, i) => (i === 0 ? 'CL' : 'CR'));
    add((_, i) => (i === 0 ? 'CR' : 'CL'));
  }
  if (hasBack) {
    add(() => 'B1');
    add(() => 'B0');
    if (svc.length > 1) {
      add((_, i) => (i === 0 ? 'B0' : 'CR'));
      add((_, i) => (i === 0 ? 'B1' : 'CL'));
    }
  }
  if (split && hasBack && svc.length > 1) {
    // Phase C (4/5 Zi): the bath at the shaft in one band, the WC (and storage) beside the day rooms in the other – the
    // bath opens to the Flur, the WC to the Diele (night band at the front, day rooms at the back or vice versa)
    add((_, i) => (i === 0 ? 'FS' : 'B1'));
    add((_, i) => (i === 0 ? 'FS' : 'B0'));
    add((_, i) => (i === 0 ? 'BS' : 'F1'));
  }
  if (level > 0) {
    add((_, i) => (i === 0 ? 'F1' : 'CR'));
    add((_, i) => (i === 0 ? 'F1' : 'CL'));
    add(() => 'F1');
    if (hasBack && svc.length > 1) {
      add((_, i) => (i === 0 ? 'B0' : 'B1'));
      add((_, i) => (i === 0 ? 'B0' : 'CL'));
      add((_, i) => (i === 0 ? 'B1' : 'CR'));
      add((_, i) => (i === svc.length - 1 ? 'B1' : 'CL'));
      add((_, i) => (i === svc.length - 1 ? 'B0' : 'CR'));
    }
    // the bath anywhere inside FRONT/BACK (next to a shaft in the middle of a band), the rest at the corridor ends
    for (let k = 1; k <= 4; k++) {
      add((_, i) => (i === 0 ? `F@${k}` : 'CR'));
      if (hasBack) add((_, i) => (i === 0 ? `B@${k}` : 'CL'));
      if (hasBack) add((_, i) => (i === 0 ? `B@${k}` : 'CR'));
    }
    if (svc.length === 3) {
      add((_, i) => (['CL', 'CR', 'CR'][i] as string));
      add((_, i) => (['CR', 'CL', 'CL'][i] as string));
      add((_, i) => (['CL', 'CL', 'CR'][i] as string));
      add((_, i) => (['CR', 'CR', 'CL'][i] as string));
    }
  }
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = JSON.stringify(p);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Main search; returns candidate layouts (work frame + evaluation), best first. */
/** Orientation prior of the work frame (day side not S: +0,3) and – RFC 017 § 11 – the penalty of a layout without a loggia band where the loggia is wanted (term `loggiaWanted`, as the pattern derivation). */
function applyPriors(ev: Eval, wf: WF, lo: LoggiaSituation | undefined): void {
  const prior = wf.day === 'S' ? 0 : 0.3;
  if (prior) ev.terms['orientPrior'] = prior;
  const want = lo?.wanted && !ev.pieces.has(LOGGIA_TAG) ? lo.penalty : 0;
  if (want) ev.terms['loggiaWanted'] = roundScore(want);
  ev.cost = roundScore(ev.cost + prior + want);
}

// ---------------------------------------------------------------------------------------------------------------------
// Eck-Bandstruktur (Planungshinweis Tagzone, Dok. 69 §16 R3–R6; Referenz Am Tegeler Hafen 16 A): L-Feld mit zwei Fassaden über Eck und
// der Kerbe in der Gegenecke. Im Arbeitsrahmen liegen die Fassaden auf S (y = 0) und E (x = W), die Tagzone an der Ecke (W, 0), die
// Kerbe oben links. Drei Bänder:
//   vorn  (y ∈ [0, y1]):        Nachtraum A an der Halbseite an der Trennwand x = 0 | Küche … | Wohnraum über der Ecke
//   Mitte (y ∈ [y1, D − ny]):   Diele (unter der Kerbe, von der Trennwand bis zur Tür von Nachtraum B) | Fortsatz des Wohnraums an der Fassade E
//   hinten (Kerbenreihe):       Kerbe | (Dielenstich) | Bad (über der Diele) | Nachtraum B an der Halbseite an der Trennwand y = D
// Die Diele deckt die Wohnungstür an der Kerbe (Unterkante oder Seitenkante), der Gang endet an der Kernseite (kein Gangende an der
// Fassade), Schlafräume sind Rechtecke mit Wänden quer zur Fassade. Bewertet wird wie jede Zonen-Suche (evaluate: alle Regeln)
// ---------------------------------------------------------------------------------------------------------------------
/** Tiefen des Mittelbands (Diele + Fortsatz des Wohnraums), mm */
const ECK_MID = [1500, 1750, 2000] as const;
/** Breiten des Nachtraums an der vorderen Halbseite (Achsmaß), mm */
const ECK_NIGHT_A = [2875, 3125, 3375, 3625, 4000, 4375] as const;
/** Breiten von Küche/Essen in der Tageskette (Achsmaß), mm */
const ECK_DAY_W = [2500, 3000] as const;
/** Breiten des Bads in der Kerbenreihe und Tiefe, wenn es nur einen Teil der Reihe nimmt (Rest Diele), mm */
const ECK_BATH_W = [1875, 2250] as const;
const ECK_BATH_D = 2625;
/** Breite eines Dielenstichs an der Seitenkante der Kerbe, mm – einheitlich 1,75 m (lichte Breite rund 1,57 m) in allen Wohnungen
 *  (Nutzer 23.11.2026: „Flure einheitlich breit“; vorher 1,125–2,00 m, im Zwölfeck 1,57 und 1,82 m nebeneinander) */
const ECK_STUB_W = [1750] as const;
/** Länge der Diele über die Tür von Nachtraum B hinaus (Tür + Wände), mm */
const ECK_DOOR_REACH = 1250;
/** Tiefe des Wohnraum-Streifens, den Nachtraum B in einer tiefen Kerbenreihe abgibt, mm (1,00 m: B bleibt gedrungen, wenn die
 *  schmalere Diele ihn breiter macht) */
const ECK_LIVING_SUB = [1000, 1250, 1500] as const;

/** Arbeitsrahmen der Eck-Bandstruktur: Fenster nur auf S und E, Tagzone an (W, 0), genau eine Kerbe oben links */
function eckFrame(wf: WF): { nx: number; ny: number } | null {
  const z = wf.dayZone;
  if (!z || z.x1 !== wf.W || z.y0 !== 0) return null;
  const win = wf.fac.filter((l) => !l.gallery && !l.noWin);
  if (!win.some((l) => l.side === 'S') || !win.some((l) => l.side === 'E') || win.some((l) => l.side === 'N' || l.side === 'W')) return null;
  if (wf.voids.length !== 1) return null;
  const v = wf.voids[0] as Rect;
  if (v.x0 !== 0 || v.y1 !== wf.D || v.x1 >= wf.W - 2500 || v.y0 <= 3000) return null;
  return { nx: v.x1, ny: wf.D - v.y0 };
}

/** Diele berührt die Wohnungstür (Eingangslinie) auf mindestens doorEnt */
function eckEntryOk(placed: readonly Placed[], wf: WF, dTag: string, doorEnt: number): boolean {
  const e = wf.entry;
  let best = 0;
  for (const p of placed) {
    if (p.tag !== dTag) continue;
    const q = p.rect;
    const ov = (a: number, b: number) => Math.max(0, Math.min(b, e.hi) - Math.max(a, e.lo));
    const v = e.side === 'N' ? (q.y1 === e.c ? ov(q.x0, q.x1) : 0)
      : e.side === 'S' ? (q.y0 === e.c ? ov(q.x0, q.x1) : 0)
        : e.side === 'W' ? (q.x0 === e.c ? ov(q.y0, q.y1) : 0)
          : (q.x1 === e.c ? ov(q.y0, q.y1) : 0);
    best = Math.max(best, v);
  }
  return best >= doorEnt;
}

/** Grundrisse der Eck-Bandstruktur in einem Arbeitsrahmen (leer, wenn Rahmen oder Instanz nicht passen) */
function eckLayouts(wf: WF, it: Inst, params: UnitParams): Layout[] {
  const fr = eckFrame(wf);
  if (!fr) return [];
  const dTag = it.rooms.find((r) => r.type === 'DIELE')?.tag;
  if (!dTag || it.hasFl) return [];
  if (wf.cornerNight) return eckSwapLayouts(wf, it, params, fr, dTag);
  // dienender Ring: nur das Bad (Abstellraum/HWR/WC nicht in dieser Struktur – die Ecke bleibt dem Wohnraum)
  const bTag = it.service.length === 1 && it.rooms.find((r) => r.tag === it.service[0])?.type === 'BAD' ? it.service[0] as string : null;
  if (!bTag) return [];
  const living = it.dayChain[it.dayChain.length - 1];
  if (!living || !it.rooms.find((r) => r.tag === living)?.living || it.night.length < 1 || it.night.length > 2 || it.dayChain.length > 3) return [];
  const { W, D } = wf;
  const { nx, ny } = fr;
  const yB = D - ny;
  const sx = (v: number) => snapTo(v, wf.px);
  const others = it.dayChain.slice(0, -1);
  // Breiten der übrigen Tagesräume (Küche, Essen): kartesisch
  let dayWs: number[][] = [[]];
  for (let i = 0; i < others.length; i++) dayWs = dayWs.flatMap((ws) => ECK_DAY_W.map((w) => [...ws, w]));
  // Zuordnung der Nachträume: [vorn, hinten]; 1 Nachtraum: hinten (Wohnraum über die ganze vordere Seite) oder vorn (Wohnraum hinten bis an die Trennwand)
  const assigns: [string | null, string | null][] = it.night.length === 2
    ? [[it.night[0] as string, it.night[1] as string], [it.night[1] as string, it.night[0] as string]]
    : [[null, it.night[0] as string], [it.night[0] as string, null]];
  const out: Layout[] = [];
  const seen = new Set<string>();
  for (const hc of ECK_MID) {
    const y1 = snapTo(yB - hc, wf.py);
    if (y1 < 3000 || yB - y1 < 1375) continue;
    for (const [nA, nB] of assigns) for (const xa0 of nA ? ECK_NIGHT_A : [0]) for (const ws of dayWs) {
      const xa = nA ? sx(xa0) : 0;
      // vorderes Band: Nachtraum A | Tageskette (Wohnraum an der Ecke)
      const front: LayEl[] = [];
      if (nA) front.push({ tag: nA, x: [0, xa] });
      let x = xa;
      let ok = true;
      for (let i = 0; i < others.length; i++) {
        const nxp = sx(x + (ws[i] as number));
        front.push({ tag: others[i] as string, x: [x, nxp] });
        x = nxp;
      }
      if (W - x < 3500) ok = false;
      front.push({ tag: living, x: [x, W] });
      if (!ok) continue;
      // hinteres Band (Kerbenreihe): Kerbe | Dielenstich? | Bad (ggf. über der Diele) | Nachtraum B bzw. Wohnraum-Fortsatz
      // Bad im Mittelband unter der Kerbe (innenliegend am Kern, -1) oder in der Kerbenreihe neben Kerbe bzw. Dielenstich (Breite bw)
      for (const stub of [0, ...ECK_STUB_W]) for (const bw of [-1, ...ECK_BATH_W]) {
        // Flure einheitlich breit (Nutzer 23.11.2026): der Dielenstich ist so breit wie das Mittelband tief (die Diele als L mit gleichen Schenkeln)
        if (stub && stub !== hc) continue;
        const midBath = bw < 0;
        if (midBath && !stub) continue;
        const xs = stub ? sx(nx + stub) : nx;
        const xb = midBath ? xs : sx(xs + bw);
        if (W - xb < (nB ? 2875 : 2000)) continue;
        const back: LayEl[] = [{ tag: '', x: [0, nx] }];
        if (stub) back.push({ tag: dTag, x: [nx, xs] });
        if (!midBath) {
          const bathSub = ny > ECK_BATH_D + 250 ? { tag: dTag, y: [yB, snapTo(D - ECK_BATH_D, wf.py)] as [number, number] } : undefined;
          back.push(bathSub ? { tag: bTag, x: [xs, xb], sub: bathSub } : { tag: bTag, x: [xs, xb] });
        }
        // Nachtraum B an der Halbseite; in tiefen Kerbenreihen gibt er den Streifen am Mittelband dem Wohnraum (Fortsatz an der Fassade E)
        const backEnds: (LayEl | null)[] = [{ tag: nB ?? living, x: [xb, W] }];
        if (nB) for (const h of ECK_LIVING_SUB) if (ny - h >= 2875) backEnds.push({ tag: nB, x: [xb, W], sub: { tag: living, y: [yB, snapTo(yB + h, wf.py)] } });
        for (const be of backEnds) {
        const back1 = [...back, be as LayEl];
        // Mittelband: (Bad unter der Kerbe |) Diele bis über die Tür von B hinaus | Fortsatz des Wohnraums an der Fassade E
        // Gibt Nachtraum B den Streifen am Mittelband dem Wohnraum ab, grenzt er nicht mehr an das Mittelband: die Diele dort über das Bad
        // hinaus zu verlängern (Türlänge zu B) ergab nur eine Aufweitung, die vom Wohnraum umschlossen war (Zwölfeck, Nutzer 23.11.2026).
        // Die Diele endet dann bündig mit dem Dielenstich; B erreicht man über den Stich.
        // ebenso, wenn B direkt am Dielenstich liegt (Bad unter der Kerbe): die Tür von B liegt am Stich
        const flush = !!(be as LayEl).sub || (!!stub && midBath && !!nB);
        if (flush && !stub) continue;
        const xms = flush ? [xs] : nB ? [sx(xb + ECK_DOOR_REACH), sx(xb + ECK_DOOR_REACH + 250)] : [sx(xb), sx(xb + ECK_DOOR_REACH)];
        for (const xm of [...new Set(xms)]) {
          if (W - xm < 1500 || (flush ? xm < Math.max(nx, xs) : xm <= Math.max(nx, xs))) continue;
          const mid: LayEl[] = midBath
            ? [{ tag: bTag, x: [0, nx] }, { tag: dTag, x: [nx, xm] }, { tag: living, x: [xm, W] }]
            : [{ tag: dTag, x: [0, xm] }, { tag: living, x: [xm, W] }];
          const bands: Layout['bands'] = [{ y: [0, y1], els: front }, { y: [y1, yB], els: mid }, { y: [yB, D], els: back1 }];
          const placed: Placed[] = [];
          for (const b of bands) for (const e of b.els) {
            if (e.sub) {
              const main: [number, number] = e.sub.y[0] === b.y[0] ? [e.sub.y[1], b.y[1]] : [b.y[0], e.sub.y[0]];
              placed.push({ tag: e.tag, rect: { x0: e.x[0], y0: main[0], x1: e.x[1], y1: main[1] } });
              placed.push({ tag: e.sub.tag, rect: { x0: e.x[0], y0: e.sub.y[0], x1: e.x[1], y1: e.sub.y[1] } });
            } else placed.push({ tag: e.tag, rect: { x0: e.x[0], y0: b.y[0], x1: e.x[1], y1: b.y[1] } });
          }
          if (!eckEntryOk(placed, wf, dTag, params.doorEnt)) continue;
          const key = `${wf.d4}|ECK|${bands.map((b) => `${b.y.join('-')}:${b.els.map((e) => `${e.tag}@${e.x.join('-')}${e.sub ? `^${e.sub.tag}@${e.sub.y.join('-')}` : ''}`).join(',')}`).join('/')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ placed, key, bands });
        }
        }
      }
    }
  }
  return out;
}

/**
 * Eck-Bandstruktur, Ecke dem Nachtraum (Dok. 69 §22, Nutzer 23.11.2026: „Wohnküche mit dem Zimmer tauschen“ – Zimmer in die flache
 * Polygonecke, Wohnküche an die Halbseite neben dem Bad, Küche am Badschacht):
 *   vorn  (y ∈ [0, y1]):        Wohnraum (an der Trennwand x = 0, über dem Bad) | Nachtraum A (Spalte an der Ecke)
 *   Mitte (y ∈ [y1, yB]):       Bad unter der Kerbe | Diele bis an Nachtraum A | Nachtraum A
 *   hinten (Kerbenreihe):       Kerbe | Dielenstich (so breit wie das Mittelband tief) | Nachtraum B an der Halbseite
 * Nachtraum A ist ein Rechteck über Vorder- und Mittelband an der Fassade E; die Diele erschließt Wohnraum, Bad, A und (über den Stich) B.
 */
/** Länge der Diele im Mittelband über den Dielenstich hinaus (Achsmaß), mm – Ecke dem Nachtraum (Dok. 69 §22) */
const ECK_SWAP_DIELE_EXT = [0, 500, 1000, 1250, 1500, 1750, 2000, 2250] as const;
/** Breiten des Abstellraums am Dielenende (Achsmaß), mm */
const ECK_SWAP_AB_W = [1375, 1500, 1750, 2000] as const;
/** Türstück eines Raums an der Diele (Achsmaß), mm */
const ECK_SWAP_DOOR = 1250;

/**
 * Eck-Bandstruktur, Ecke dem Nachtraum (Dok. 69 §22, Nutzerskizze Zwölfeck 23.11.2026: „Wohnküche direkt am Eingang und kleiner
 * Abstellraum“; Zimmer klein in der flachen Polygonecke, Schlafen über dem Bad, Bäder und Schlafräume Rücken an Rücken):
 *   hinten (Kerbenreihe y ∈ [yB, D]): Kerbe | Dielenstich (Wohnungstür) | Wohnküche an der Halbseite (Fassade E)
 *   Mitte  (y ∈ [y1, yB]):           Bad unter der Kerbe | Diele | Abstellraum | Wohnküche
 *   vorn   (y ∈ [0, y1]):            Nachtraum A an der Trennwand x = 0 (unter dem Bad) | Nachtraum B in der Ecke
 * Die Diele erschließt die Wohnküche am Stich, Bad, Abstellraum und beide Nachträume (Grenze A | B unter der Diele).
 */
function eckSwapLayouts(wf: WF, it: Inst, params: UnitParams, fr: { nx: number; ny: number }, dTag: string): Layout[] {
  const living = it.dayChain[it.dayChain.length - 1];
  if (!living || it.dayChain.length !== 1 || it.night.length !== 2) return [];
  const typeOf = (t: string) => it.rooms.find((r) => r.tag === t)?.type;
  const bTag = it.service.find((t) => typeOf(t) === 'BAD');
  const abTag = it.service.find((t) => typeOf(t) === 'ABSTELL');
  if (!bTag || it.service.some((t) => t !== bTag && t !== abTag)) return [];
  const { W, D } = wf;
  const { nx, ny } = fr;
  const yB = D - ny;
  const sx = (v: number) => snapTo(v, wf.px);
  const out: Layout[] = [];
  const seen = new Set<string>();
  for (const hc of ECK_MID) {
    const y1 = snapTo(yB - hc, wf.py);
    if (y1 < 3000 || yB - y1 < 1375) continue;
    for (const stub of ECK_STUB_W) {
      if (stub !== hc) continue;
      const xs = sx(nx + stub);
      for (const ext of ECK_SWAP_DIELE_EXT) {
        const xd = sx(xs + ext);
        for (const abw of abTag ? ECK_SWAP_AB_W : [0]) {
          const xab = sx(xd + abw);
          if (W - xab < 2000) continue;
          for (let xz = sx(nx + ECK_SWAP_DOOR); xz <= xd - ECK_SWAP_DOOR; xz += G) {
            for (const [nA, nB] of [[it.night[0] as string, it.night[1] as string], [it.night[1] as string, it.night[0] as string]] as const) {
              const mid: LayEl[] = [{ tag: bTag, x: [0, nx] }, { tag: dTag, x: [nx, xd] }];
              if (abTag) mid.push({ tag: abTag, x: [xd, xab] });
              mid.push({ tag: living, x: [xab, W] });
              const bands: Layout['bands'] = [
                { y: [0, y1], els: [{ tag: nA, x: [0, xz] }, { tag: nB, x: [xz, W] }] },
                { y: [y1, yB], els: mid },
                { y: [yB, D], els: [{ tag: '', x: [0, nx] }, { tag: dTag, x: [nx, xs] }, { tag: living, x: [xs, W] }] },
              ];
              const placed: Placed[] = [];
              for (const b of bands) for (const e of b.els) placed.push({ tag: e.tag, rect: { x0: e.x[0], y0: b.y[0], x1: e.x[1], y1: b.y[1] } });
              if (!eckEntryOk(placed, wf, dTag, params.doorEnt)) continue;
              const key = `${wf.d4}|ECKN|${bands.map((b) => `${b.y.join('-')}:${b.els.map((e) => `${e.tag}@${e.x.join('-')}`).join(',')}`).join('/')}`;
              if (seen.has(key)) continue;
              seen.add(key);
              out.push({ placed, key, bands });
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * Kerbe an der Rückfassade (Nutzer 05.12.2026, Projekt Neustadt: „Abschnitt ohne Grundriss“ – die Teilung legt eine durchgesteckte
 * Wohnung als L um einen Längskern an der Nordfassade; vorn die ganze Breite an der Tagfassade, dahinter ein Streifen neben dem Kern
 * bis an die Rückfassade, die Giebel ohne Fenster). Die Bandsuche scheiterte dort an der Zuteilung (Vorder-/Rückzone zu kurz).
 * Arbeitsrahmen: Tagfassade S, Kerbe hinten links (x ∈ [0, nx], y ∈ [vy, D]), Fenster im Streifen an der Rückfassade N.
 *   vorn  (y ∈ [0, vy]):            Nachtraum A an der Trennwand x = 0 (reicht ein Türstück über die Kerbe hinaus) | Wohnraum
 *   Streifen (x ∈ [nx, W], y > vy): Diele an der Kernwand (Wohnungstür) | Küche bzw. Wohnraum-Fortsatz, Bad, Abstellraum
 *   hinten (y ∈ [yb, D]):           Nachtraum B über die ganze Streifenbreite an der Rückfassade
 * Die Diele erschließt A (oben über die Kerbe hinaus), Wohnraum bzw. Küche, Bad, Abstellraum und B.
 */
/** lichte Mindestbreite des Streifens neben der Kerbe (Achsmaß), mm: Diele und Bad nebeneinander */
const KRB_STRIP_MIN = 3500;
/** Breite der Diele an der Kernwand (Achsmaß), mm */
const KRB_DIELE_W = [1375, 1500, 1750] as const;
/** Türstück von Nachtraum A über die Kerbe hinaus (Achsmaß), mm */
const KRB_A_OVER = [1000, 1125, 1250, 1500] as const;
/** Tiefe von Küche bzw. Wohnraum-Fortsatz im Streifen hinter dem Vorderband (Achsmaß), mm */
const KRB_DAY_D = [1500, 2000, 2500, 3000] as const;
/** Tiefe des Bads im Streifen (Achsmaß), mm */
const KRB_BATH_D = [2000, 2250, 2625] as const;
/** Tiefe des Abstellraums unter dem Bad (Achsmaß), mm */
const KRB_AB_D = [1250, 1500, 1750] as const;

/** Arbeitsrahmen der Kerbe an der Rückfassade: genau eine Kerbe hinten links bis an die Rückfassade, Fenster an S und im Streifen an N */
function kerbFrame(wf: WF): { nx: number; vy: number } | null {
  if (wf.voids.length !== 1) return null;
  const v = wf.voids[0] as Rect;
  if (v.x0 !== 0 || v.y1 !== wf.D || wf.W - v.x1 < KRB_STRIP_MIN || v.y0 < 3000) return null;
  const win = wf.fac.filter((l) => !l.gallery && !l.noWin);
  if (!win.some((l) => l.side === 'S' && l.hi - l.lo >= wf.W - 1)) return null;
  if (!win.some((l) => l.side === 'N' && l.lo <= v.x1 + 1 && l.hi >= wf.W - 1)) return null;
  return { nx: v.x1, vy: v.y0 };
}

function kerbLayouts(wf: WF, it: Inst, params: UnitParams): Layout[] {
  const fr = kerbFrame(wf);
  if (!fr) return [];
  const dTag = it.rooms.find((r) => r.type === 'DIELE')?.tag;
  if (!dTag || it.hasFl) return [];
  const typeOf = (t: string) => it.rooms.find((r) => r.tag === t)?.type;
  const bTag = it.service.find((t) => typeOf(t) === 'BAD');
  const abTag = it.service.find((t) => typeOf(t) === 'ABSTELL');
  if (!bTag || it.service.some((t) => t !== bTag && t !== abTag)) return [];
  const living = it.dayChain[it.dayChain.length - 1];
  if (!living || !it.rooms.find((r) => r.tag === living)?.living || it.dayChain.length > 2 || it.night.length < 1 || it.night.length > 2) return [];
  const kTag = it.dayChain.length === 2 ? (it.dayChain[0] as string) : null;
  const { W, D } = wf;
  const { nx, vy } = fr;
  const sx = (v: number) => snapTo(v, wf.px);
  const sy = (v: number) => snapTo(v, wf.py);
  const assigns: [string | null, string][] = it.night.length === 2
    ? [[it.night[0] as string, it.night[1] as string], [it.night[1] as string, it.night[0] as string]]
    : [[null, it.night[0] as string]];
  const out: Layout[] = [];
  const seen = new Set<string>();
  for (const [nA, nB] of assigns) for (const over of nA ? KRB_A_OVER : [0]) for (const dw of KRB_DIELE_W) {
    const xa = nA ? sx(nx + over) : 0;
    const xd = sx(nx + dw);
    if (nA && (xa >= xd || W - xa < 3000)) continue;
    if (W - xd < 1875) continue;
    for (const kd of KRB_DAY_D) for (const bd of KRB_BATH_D) for (const abd of abTag ? KRB_AB_D : [0]) {
      const yk = sy(vy + kd);
      const yBath = sy(yk + bd);
      const yb = sy(yBath + abd);
      if (D - yb < 2875) continue;
      const placed: Placed[] = [];
      if (nA) placed.push({ tag: nA, rect: { x0: 0, y0: 0, x1: xa, y1: vy } });
      placed.push({ tag: living, rect: { x0: xa, y0: 0, x1: W, y1: vy } });
      // Küche (bzw. Wohnraum-Fortsatz) im Streifen hinter dem Wohnraum, neben der Diele
      placed.push({ tag: kTag ?? living, rect: { x0: xd, y0: vy, x1: W, y1: yk } });
      placed.push({ tag: dTag, rect: { x0: nx, y0: vy, x1: xd, y1: yb } });
      placed.push({ tag: bTag, rect: { x0: xd, y0: yk, x1: W, y1: yBath } });
      if (abTag) placed.push({ tag: abTag, rect: { x0: xd, y0: yBath, x1: W, y1: yb } });
      placed.push({ tag: nB, rect: { x0: nx, y0: yb, x1: W, y1: D } });
      if (!eckEntryOk(placed, wf, dTag, params.doorEnt)) continue;
      const key = `${wf.d4}|KRB|${placed.map((p) => `${p.tag}@${p.rect.x0},${p.rect.y0},${p.rect.x1},${p.rect.y1}`).join('/')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const stack: { tag: string; y: [number, number] }[] = [{ tag: kTag ?? living, y: [vy, yk] }, { tag: bTag, y: [yk, yBath] }];
      if (abTag) stack.push({ tag: abTag, y: [yBath, yb] });
      const front: LayEl[] = nA ? [{ tag: nA, x: [0, xa] }, { tag: living, x: [xa, W] }] : [{ tag: living, x: [0, W] }];
      out.push({ placed, key, bands: [
        { y: [0, vy], els: front },
        { y: [vy, yb], els: [{ tag: '', x: [0, nx] }, { tag: dTag, x: [nx, xd] }, { tag: kTag ?? living, x: [xd, W], stack }] },
        { y: [yb, D], els: [{ tag: '', x: [0, nx] }, { tag: nB, x: [nx, W] }] },
      ] });
    }
  }
  return out;
}

/**
 * Schenkel zur schmalen Fassade (Nutzer 05.12.2026, L-Block B0): die Wohnung umgreift den Nachbarn als L; der breite Teil liegt
 * an der vollen Fassade S, der schmale Schenkel (2,6–3,6 m) läuft zur kurzen Fassade N. Wohnküche (ggf. mit Küche) im breiten
 * Teil an S, dahinter Bad (mit Abstellraum) und Diele, die als Flur in den Schenkel führt; der Nachtraum liegt am Schenkelende.
 */
const SKL_LIVING_D = [3500, 3750, 4000, 4500, 5000] as const;
const SKL_CORR_D = [1250, 1500, 1750, 2000, 2250] as const;
const SKL_BATH_W = [1500, 1625, 1750, 1875, 2000] as const;
const SKL_AB_D = [1000, 1250, 1500] as const;
const SKL_KITCHEN_W = [2500, 2750, 3000] as const;

function schenkelFrame(wf: WF): { sw: number; yv: number } | null {
  if (wf.voids.length !== 1) return null;
  const v = wf.voids[0] as Rect;
  if (v.x1 !== wf.W || v.y1 !== wf.D || v.x0 < 2600 || v.x0 > 3600 || v.y0 < 4000 || wf.D - v.y0 < 3000) return null;
  const win = wf.fac.filter((l) => !l.gallery && !l.noWin);
  if (!win.some((l) => l.side === 'S' && l.lo <= 1 && l.hi >= wf.W - 1)) return null;
  if (!win.some((l) => l.side === 'N' && l.lo <= 1 && l.hi >= v.x0 - 1)) return null;
  return { sw: v.x0, yv: v.y0 };
}

function schenkelLayouts(wf: WF, it: Inst, params: UnitParams): Layout[] {
  const fr = schenkelFrame(wf);
  if (!fr) return [];
  const dTag = it.rooms.find((r) => r.type === 'DIELE')?.tag;
  if (!dTag || it.hasFl || it.night.length !== 1) return [];
  const typeOf = (t: string) => it.rooms.find((r) => r.tag === t)?.type;
  const bTag = it.service.find((t) => typeOf(t) === 'BAD');
  const abTag = it.service.find((t) => t !== bTag);
  if (!bTag || it.service.length > 2) return [];
  const living = it.dayChain[it.dayChain.length - 1];
  if (!living || !it.rooms.find((r) => r.tag === living)?.living || it.dayChain.length > 2) return [];
  const kTag = it.dayChain.length === 2 ? (it.dayChain[0] as string) : null;
  const nTag = it.night[0] as string;
  const { W, D } = wf;
  const { sw, yv } = fr;
  const sx = (v: number) => snapTo(v, wf.px);
  const sy = (v: number) => snapTo(v, wf.py);
  const out: Layout[] = [];
  const seen = new Set<string>();
  for (const ld of SKL_LIVING_D) for (const cd of SKL_CORR_D) for (const bw of SKL_BATH_W) for (const kw of kTag ? SKL_KITCHEN_W : [0]) for (const abd of abTag ? SKL_AB_D : [0]) {
    const yl = sy(ld);
    const yc = sy(yv + cd);
    const xb = sx(bw);
    const xk = kTag ? sx(W - kw) : W;
    if (yv - yl < 1250 || D - yc < 3000 || sw - xb < 1125 || (kTag && xk < 3500)) continue;
    const ym = abTag ? sy(yc - abd) : yc;
    if (ym - yl < 2000) continue;
    const front: LayEl[] = kTag ? [{ tag: living, x: [0, xk] }, { tag: kTag, x: [xk, W] }] : [{ tag: living, x: [0, W] }];
    const bathEl: LayEl = abTag ? { tag: bTag, x: [0, xb], sub: { tag: abTag, y: [ym, yc] } } : { tag: bTag, x: [0, xb] };
    const bands: Layout['bands'] = [
      { y: [0, yl], els: front },
      { y: [yl, yc], els: [bathEl, { tag: dTag, x: [xb, W] }] },
      { y: [yc, D], els: [{ tag: nTag, x: [0, sw] }, { tag: '', x: [sw, W] }] },
    ];
    const placed: Placed[] = [];
    for (const e of front) placed.push({ tag: e.tag, rect: { x0: e.x[0], y0: 0, x1: e.x[1], y1: yl } });
    placed.push({ tag: bTag, rect: { x0: 0, y0: yl, x1: xb, y1: ym } });
    if (abTag) placed.push({ tag: abTag, rect: { x0: 0, y0: ym, x1: xb, y1: yc } });
    placed.push({ tag: dTag, rect: { x0: xb, y0: yl, x1: W, y1: yv } });
    placed.push({ tag: dTag, rect: { x0: xb, y0: yv, x1: sw, y1: yc } });
    placed.push({ tag: nTag, rect: { x0: 0, y0: yc, x1: sw, y1: D } });
    if (!eckEntryOk(placed, wf, dTag, params.doorEnt)) continue;
    const key = `${wf.d4}|SKL|${placed.map((p) => `${p.tag}@${p.rect.x0},${p.rect.y0},${p.rect.x1},${p.rect.y1}`).join('/')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ placed, key, bands });
  }
  return out;
}

/**
 * Flache Staffelwohnung (Nutzer 18.12.2026, Abschnitt 2: „Passe jetzt die schmale Wohnung an und mach sie kürzer (gleiche Teilung
 * wie im RG)“): das Staffelgeschoss behält die Wohnungsgrenzen des Regelgeschosses, die Wohnung wird um den Rücksprung flacher
 * (≈ 5 m). Für Vorderband (Wohnküche, Schlafen) und Rückband mit Bad ist sie zu flach: das Bad steht als Spalte über dem Bad
 * darunter (Schacht am Rand der Rückseite) und greift in das Vorderband, die Diele läuft als Streifen an der Rückseite vom
 * Eingang am Kern bis zum Bad, davor Wohnküche (um die Badecke) und Schlafen an der Fassade.
 */
const FLT_BATH_W = [2000, 2250, 2500, 2750, 3000, 3250] as const;
const FLT_BATH_D = [1625, 1750, 1875, 2000, 2250, 2500] as const;
const FLT_CORR_D = [1625, 1750, 1875] as const;
const FLT_NIGHT_W = [3375, 3625, 3875, 4125, 4375, 4625, 4875, 5125] as const;
const FLT_AB_W = [1375, 1625, 1875, 2125, 2375, 2625] as const;
/** Schlafen ab 12 m² – nur in der flachen Staffelwohnung (Nutzer 18.12.2026); die Diele behält ihre Mindestbreite */
const FLT_NIGHT_MIN_A = 12e6;

function flatLayouts(wf: WF, it: Inst, params: UnitParams): Layout[] {
  const { W, D } = wf;
  if (D > 5600 || wf.entry.side !== 'N' || wf.voids.length) return [];
  const dTag = it.rooms.find((r) => r.type === 'DIELE')?.tag;
  if (!dTag || it.hasFl || it.night.length !== 1 || it.dayChain.length !== 1) return [];
  const living = it.dayChain[0] as string;
  if (!it.rooms.find((r) => r.tag === living)?.living) return [];
  const typeOf = (t: string) => it.rooms.find((r) => r.tag === t)?.type;
  const bTag = it.service.find((t) => typeOf(t) === 'BAD');
  const abTag = it.service.find((t) => typeOf(t) === 'ABSTELL');
  if (!bTag || it.service.some((t) => t !== bTag && t !== abTag)) return [];
  // Schacht von unten an der Rückseite links (die Spiegelung deckt rechts ab)
  const sh = wf.shafts.find((s) => s.x0 <= 650 && s.y1 >= D - 50);
  if (!sh) return [];
  const nTag = it.night[0] as string;
  // Nutzer 18.12.2026 (auf die Frage, wie die flache Wohnung Platz bekommt: „Ja so umsetzen“ – Schlafen ab 12 m², Diele ab
  // 1,20 m lichter Breite, nur in dieser Wohnung). Die Diele bleibt bei ihrer Mindestbreite: mit 12 m² Schlafen reicht die
  // Fläche, und die Planprüfung kennt keine Ausnahme je Wohnung
  const rp = new Map(it.rp);
  const nRp = it.rp.get(nTag) ?? params.room('SCHLAFEN', 2);
  rp.set(nTag, { ...nRp, minA: Math.min(nRp.minA, FLT_NIGHT_MIN_A) });
  const sx = (v: number) => snapTo(v, wf.px);
  const sy = (v: number) => snapTo(v, wf.py);
  const out: Layout[] = [];
  const seen = new Set<string>();
  for (const bw0 of FLT_BATH_W)
    for (const bd of FLT_BATH_D)
      for (const cd of FLT_CORR_D)
        for (const nw of FLT_NIGHT_W)
          for (const aw of abTag ? FLT_AB_W : [0]) {
            const bw = sx(bw0);
            const yB = sy(D - bd);
            const yC = sy(D - cd);
            const xs = sx(W - nw);
            const xe = abTag ? sx(W - aw) : W;
            if (bw < sh.x1 || yB > sh.y0 || yB > yC || yC < 3250 || yB < 3000 || xs - bw < 1000 || xe - bw < 1500)
              continue;
            // Bad nur im Rückband (yB = yC) oder als Spalte, die in die Wohnküche greift
            const placed: Placed[] =
              yB === yC
                ? [{ tag: living, rect: { x0: 0, y0: 0, x1: xs, y1: yC } }]
                : [
                    { tag: living, rect: { x0: 0, y0: 0, x1: bw, y1: yB } },
                    { tag: living, rect: { x0: bw, y0: 0, x1: xs, y1: yC } },
                  ];
            placed.push(
              { tag: nTag, rect: { x0: xs, y0: 0, x1: W, y1: yC } },
              { tag: bTag, rect: { x0: 0, y0: yB, x1: bw, y1: D } },
              { tag: dTag, rect: { x0: bw, y0: yC, x1: xe, y1: D } },
            );
            if (abTag) placed.push({ tag: abTag, rect: { x0: xe, y0: yC, x1: W, y1: D } });
            if (!eckEntryOk(placed, wf, dTag, params.doorEnt)) continue;
            const key = `${wf.d4}|FLT|${placed.map((p) => `${p.tag}@${p.rect.x0},${p.rect.y0},${p.rect.x1},${p.rect.y1}`).join('/')}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const back: LayEl[] = [
              { tag: bTag, x: [0, bw] },
              { tag: dTag, x: [bw, xe] },
            ];
            if (abTag) back.push({ tag: abTag, x: [xe, W] });
            const bands: Layout['bands'] = [
              {
                y: [0, yB],
                els: [
                  { tag: living, x: [0, xs] },
                  { tag: nTag, x: [xs, W] },
                ],
              },
            ];
            if (yB < yC)
              bands.push({
                y: [yB, yC],
                els: [
                  { tag: bTag, x: [0, bw] },
                  { tag: living, x: [bw, xs] },
                  { tag: nTag, x: [xs, W] },
                ],
              });
            bands.push({ y: [yC, D], els: back });
            out.push({ placed, key, bands, rp });
          }
  return out;
}

function search(ctx: SlotContext, it: Inst, params: UnitParams, budget: GenBudget, fails: Map<string, number>, level: number, state: { evals: number; builds: number; cap: number; share?: number; deferred?: Deferred[] }, tier: Tier = 2, round: 0 | 1 | 2 = 2, hint?: ZoneSearchHint, lo?: LoggiaSituation, loggiaOnly = false): { wf: WF; lay: Layout; ev: Eval }[] {
  const zimmer = ctx.rooms;
  // RFC 017 § 11 Loggiaband: a pass of its own (`loggiaOnly`, zoneDeriveOver) builds only layouts with the loggia band
  // in front of the living room; the day band gets the loggia depth on top of its usual depths, so that the living
  // room keeps its depth behind the band. (A pass of its own: the plain pass stops at `want` layouts, long before the
  // deeper structures the band needs – measured on the 7,4 × 15,3 m slot, 04.11.2026.)
  const loggia = lo?.wanted === true && loggiaOnly;
  const LD = loggia ? LOGGIA_DEPTH_MM : 0;
  // the day band must hold the band and the living room's minimum depth behind it – shallower structures are skipped
  // before any allocation (they exhausted the build budget of the pass with 20 000+ allocation failures, measured G9)
  const livingMin = loggia ? Math.min(...it.rooms.filter((r) => r.living).map((r) => (it.rp.get(r.tag) ?? params.room(r.type, zimmer)).minW)) : 0;
  const needDay = LD + livingMin + 2 * HALF_INNER;
  const skip = (k: string): void => { fails.set(k, (fails.get(k) ?? 0) + 1); };
  const found: { wf: WF; lay: Layout; ev: Eval }[] = [];
  const typeOf = new Map(it.rooms.map((r) => [r.tag, r.type]));
  const info = new Map(it.rooms.map((r) => [r.tag, r]));
  const dieleMin = params.room('DIELE', zimmer).minW + 2 * HALF_INNER;
  // a Diele stub usually runs along a party/core wall: clear width + half party wall + half inner wall
  const stubMin = Math.ceil((params.room('DIELE', zimmer).minW + HALF_PARTY + HALF_INNER) / G) * G;
  const want = Math.max(4, budget.derivationsPerContext * 2);
  /** least depth (axis) of a back band beside a notch: the narrowest night room of the instance (clear width + party and inner half wall) */
  const nightMinW = Math.min(...it.night.map((t) => (it.rp.get(t) ?? params.room(typeOf.get(t) as RoomType, zimmer)).minW));
  const notchBackMin = Number.isFinite(nightMinW) ? Math.min(2900, Math.ceil((nightMinW + HALF_PARTY + HALF_INNER) / G) * G) : 2900;
  const memo = new Map<string, BandPlacement>();
  // Phase C (run time): one deterministic work budget per tier (allocation = 1 unit, evaluation = EVAL_WORK units),
  // shared by the levels, rounds and instance groups of the tier
  // ≤ 3 Zi keep the caps of Phase B (allocations / evaluations per tier, one pass in the old order); ≥ 4 Zi (Phase C)
  // use the work budget TIER_WORK_4 in two rounds, prechecked structures counted as work
  const big = zimmer >= 4;
  const buildCap = (tier === 0 ? STRICT_BUILD_CAP : tier === 1 ? FIRM_BUILD_CAP : tier === 2 ? WET_BUILD_CAP : BUILD_CAP) * (state.share ?? 1);
  const workCap = TIER_WORK_4[tier] * (state.share ?? 1);
  const skipWork = big ? 1 : 0;
  // D5: in the soft tier a layout with the bath off the shaft does not count towards `want` (up to 3 × want), so the
  // enumeration goes on to the structures with the bath at the shaft (they win lexicographically, zoneDerive)
  const atShaft = () => found.reduce((n, f) => n + (f.ev.terms['wetNotAtShaft'] === undefined ? 1 : 0), 0);
  // schiefe Ecke (gen/unit/skewJoint.ts): Grundrisse mit einer Kette aus Bad/WC/Abstell quer zur Lagengrenze zählen nicht zu `want`
  // (bis 3 × want) – die Suche geht weiter zu Strukturen, in denen am Gelenk ein Aufenthaltsraum oder die Diele liegt
  const skewOk = () => (ctx.skew ? found.reduce((n, f) => n + ((f.ev.terms[SKEW_CHAIN_TERM] ?? 0) > SKEW_CHAIN_COST + 1e-9 ? 0 : 1), 0) : found.length);
  // Planungshinweis Tagzone: ebenso, bis ein Grundriss ohne Schlaf-/Nebenraum an der Zonenfassade gefunden ist (bis 3 × want)
  const zoneClean = (t: CostTerms) => t[ZONE_NIGHT_TERM] === undefined && t['capOver'] === undefined && !Object.keys(t).some((k) => k.startsWith('fx2:'));
  const zoneOk = () => (ctx.dayZone ? found.reduce((n, f) => n + (zoneClean(f.ev.terms) ? 1 : 0), 0) : found.length);
  const done = () => state.evals >= state.cap || (big ? state.builds + EVAL_WORK * state.evals >= workCap : state.builds >= buildCap) || (found.length >= 3 * want && (!ctx.dayZone || zoneOk() >= 1)) || (found.length >= want && atShaft() >= Math.min(want, found.length) && skewOk() >= Math.min(1, found.length) && zoneOk() >= Math.min(1, found.length));
  const frames = workFrames(ctx).sort((a, b) => Number(a.day !== 'S') - Number(b.day !== 'S') || a.d4 - b.d4)
    // loggia pass: the band lies on the day facade – only frames whose day side is S (FRONT) or N (swapped BACK)
    .filter((f) => !loggia || f.day === 'S' || f.day === 'N');
  // corridor band depths: 1,50/2,00 m (Diele) and the measured middle zone (≈ 2,55 m: bath, storage, Diele side by side)
  // Phase C (4/5 Zi): a Flur-only corridor band (the Diele is the entrance stub) needs only the Flur width – 1,125 m
  // (Flur 1,00 m clear + walls); deeper bands made the Flur of corner units a 15-m² room (G5)
  const hcs = [...(level === 0 ? [1500, 2000, ZONE_MID] : [1750, 2500, 1500, 2000, 3000]), ...(it.hasFl ? [FLUR_BAND] : [])];
  // Phase C (run time): service plans, day orders and permutations once per search, not per band structure
  const plansBy = new Map<boolean, PlanSet[]>([true, false].map((hb) => [hb, servicePlans(it.service, hb, level, it.hasFl).map((raw) => planSet(it.service, raw))]));
  // swapped structures (night band at the front, day rooms at the back): the split plans first – bath at the shaft in
  // one band, WC / storage beside the day rooms in the other
  const isSplit = (q: PlanSet) => (q.FS.length > 0 && q.B0.length + q.B1.length > 0) || (q.BS.length > 0 && q.F1.length > 0);
  const swapPlans = (plansBy.get(true) as PlanSet[]).filter(isSplit).concat((plansBy.get(true) as PlanSet[]).filter((q) => !isSplit(q)));
  const dayOrders = it.dayChain.length > 1 ? [it.dayChain, [...it.dayChain].reverse()] : [it.dayChain];
  const permMemo = new Map<string, string[][]>();
  const permsOf = (xs: readonly string[], cap: number): string[][] => {
    const k = `${xs.join(',')}|${cap}`;
    let v = permMemo.get(k);
    if (!v) permMemo.set(k, (v = [...permutations(xs, cap)]));
    return v;
  };
  for (const wf of frames) {
    if (done()) break;
    // Eck-Bandstruktur (Planungshinweis Tagzone): zuerst, dann die übrigen Bandstrukturen
    if (ctx.dayZone && !loggia) {
      for (const l of eckLayouts(wf, it, params)) {
        state.builds++;
        state.evals++;
        const ev = evaluate(l.placed, it, wf, params, zimmer, tier);
        if ('ruleId' in ev) {
          const k = `${ev.ruleId}|${ev.message_de.replace(/[\d,.]+ m/g, '…')}`;
          fails.set(k, (fails.get(k) ?? 0) + 1);
          continue;
        }
        applyPriors(ev, wf, lo);
        if (tier === 3) ev.wetTier = !('ruleId' in evaluate(l.placed, it, wf, params, zimmer, 2, true));
        if (hint && !hint.accept(toDerivation(ctx, it, wf, l, ev, 0))) continue;
        found.push({ wf, lay: l, ev });
      }
      if (done()) break;
    }
    // Kerbe an der Rückfassade (durchgesteckte Wohnung als L um einen Längskern): eigene Struktur vor den Bandstrukturen
    if (!loggia) {
      for (const l of [
        ...kerbLayouts(wf, it, params),
        ...schenkelLayouts(wf, it, params),
        ...(ctx.staffel ? flatLayouts(wf, it, params) : []),
      ]) {
        state.builds++;
        state.evals++;
        const iu = l.rp ? { ...it, rp: l.rp } : it;
        const ev = evaluate(l.placed, iu, wf, params, zimmer, tier);
        if ('ruleId' in ev) {
          const k = `${ev.ruleId}|${ev.message_de.replace(/[\d,.]+ m/g, '…')}`;
          fails.set(k, (fails.get(k) ?? 0) + 1);
          continue;
        }
        applyPriors(ev, wf, lo);
        if (tier === 3) ev.wetTier = !('ruleId' in evaluate(l.placed, iu, wf, params, zimmer, 2, true));
        if (hint && !hint.accept(toDerivation(ctx, it, wf, l, ev, 0))) continue;
        found.push({ wf, lay: l, ev });
      }
      if (done()) break;
    }
    const sFac = wf.fac.filter((l) => l.side === 'S' && !l.gallery).reduce((s, l) => s + (l.hi - l.lo), 0);
    if (sFac < 2500) {
      skip('SKIP|keine Tagfassade'); state.builds += skipWork; // Phase C (≥ 4 Zi): a rejected structure counts as work
      continue;
    }
    // band structures: [y1, y2]; y2 === D ⇒ no BACK band
    const structs: [number, number][] = [];
    for (const hc of hcs) {
      if (hc < dieleMin && hc !== FLUR_BAND) continue;
      // corridor centred on a side entry
      if (wf.entry.side === 'W' || wf.entry.side === 'E') {
        const m = (wf.entry.lo + wf.entry.hi) / 2;
        const y1 = snapTo(m - hc / 2, wf.py);
        const y2 = snapTo(y1 + hc, wf.py);
        if (y1 >= 3000 && (wf.D - y2 >= 2900 || y2 === wf.D)) structs.push([y1, y2]);
      }
      // two bands (corridor at the back)
      const y1b = snapTo(wf.D - hc, wf.py);
      if (y1b >= 3000) structs.push([y1b, wf.D]);
      // band edges on notch edges (no slivers beside a core notch)
      // Kompaktes L-Feld (Kreuzteilung Dok. 69 §15): das Band neben der Kerbe ist nur so tief wie die Kerbe (2,75 m Achsmaß) – es trägt
      // den kleinsten Nachtraum (Zimmer, B2 2,40 m lichte Breite + Wände), nicht erst ab 2,90 m (Maß für das Schlafen)
      for (const v of wf.voids) {
        // also thin shafts at the party wall (250 × 1250): band edges on their edges avoid sub-600 slivers
        if (Math.max(v.x1 - v.x0, v.y1 - v.y0) < 600 || Math.min(v.x1 - v.x0, v.y1 - v.y0) < 150) continue;
        for (const yv of [v.y0, v.y1]) {
          if (yv <= 0 || yv >= wf.D) continue;
          for (const [a, b] of [[snapTo(yv - hc, wf.py), yv], [yv, snapTo(yv + hc, wf.py)]] as [number, number][]) {
            // the shallow back band only where it is the notch row itself (the notch fills the band to the slot edge)
            const notchRow = b === v.y0 && v.y1 === wf.D;
            if (a >= 3000 && (wf.D - b >= (notchRow ? notchBackMin : 2900) || b === wf.D)) structs.push([a, b]);
          }
          if (yv >= 3000 && wf.D - yv >= hc) structs.push([yv, snapTo(yv + hc, wf.py)]);
        }
      }
      const balanced = (wf.D - hc) / 2;
      // front band depths: balanced, the measured day band and the band left over by the measured night band
      const fds0 = level === 0 ? [balanced, ZONE_DAY, wf.D - ZONE_NIGHT - hc] : [4000, 4500, 5500, 6000, 6500, 7000, balanced + 500, balanced - 500];
      const fds = LD ? [...fds0, ...fds0.map((fd) => fd + LD)] : fds0;
      for (const fd of fds) {
        const y1 = snapTo(fd, wf.py);
        const y2 = snapTo(y1 + hc, wf.py);
        if (wf.D - y2 >= 2900 && y1 >= 3000) structs.push([y1, y2]);
      }
    }
    if (!it.hasFl && it.night.length <= 1) {
      // compact layout without a corridor band (1–2 Zi): FRONT | BACK, the Diele is the stub at the entrance
      const cds0 = level === 0 ? [(wf.D) / 2, wf.D - 2500, wf.D - 3000] : [4000, 4500, 5000, 5500, 6000, wf.D - 2250, wf.D - 2750, wf.D - 3250];
      for (const fd of LD ? [...cds0, ...cds0.map((v) => v + LD)] : cds0) {
        const y = snapTo(fd, wf.py);
        if (y >= 3000 && wf.D - y >= 1875) structs.push([y, y]);
      }
      // band edge at a shaft (AP-5): the service band reaches the shaft, so the bath can share its wall
      for (const sh of wf.shafts) for (const yv of [sh.y0, sh.y1, sh.y0 + 500, sh.y1 - 500]) {
        const y = snapTo(yv, wf.py);
        if (y >= 3000 && wf.D - y >= 1875) structs.push([y, y]);
      }
    }
    const uniq = [...new Map(structs.map((s) => [s.join(','), s])).values()];
    // stub variants (AP-5): 0 = the entry interval as is; 1–3 = a narrow Diele stub at the low end, the high end or
    // centred on a WIDE entry interval (gallery units: the whole gallery facade is the entry line, a full-width stub
    // leaves no room for bath and storage beside the Diele)
    // schiefe Ecke (gen/unit/skewJoint.ts): zusätzlich die Diele vom Eingang bis an ein Bandende (sv 4 = unteres, 5 = oberes Ende) –
    // am Gelenk zur anderen Lage liegt dann die Diele (Stufe 2: Trapez) statt Bad oder Abstell
    // sv 6/7: die Diele bis auf die Breite eines Wohnraum-Fortsatzes an das untere/obere Bandende (Fortsatz LIVING_EXT davor)
    const svs = wf.skew ? [6, 7, 0, 4, 5, 1, 2, 3] : [0, 1, 2, 3];
    for (const [y1, y2, sv] of uniq.flatMap((st) => svs.map((v) => [st[0], st[1], v] as const))) {
      if (done()) break;
      const hasBack = y2 < wf.D;
      const bands: { y: [number, number]; id: 'F' | 'C' | 'B' }[] = [{ y: [0, y1], id: 'F' }, { y: [y1, y2], id: 'C' }];
      if (hasBack) bands.push({ y: [y2, wf.D], id: 'B' });
      // entry: which band, stub?
      const e = wf.entry;
      let stub: { band: 'F' | 'B'; x: [number, number] } | null = null;
      let corrEnd: 'W' | 'E' | null = null;
      let entryCorr = false;
      // side entries (W/E): sv 1/2 = a wider Diele stub (+0,25 / +0,50 m) – Phase C: the stub must still meet the
      // corridor walkway when a wet room at the shaft takes the corridor end beside the entry (G5 corners)
      if ((sv > 2 || (sv > 0 && !it.hasFl)) && !(e.side === 'S' || e.side === 'N')) continue;
      if (e.side === 'S' || e.side === 'N') {
        const yIn = e.side === 'S' ? e.c + 1 : e.c - 1;
        const b = bands.find((x) => yIn > x.y[0] && yIn < x.y[1]);
        if (!b) {
          skip('SKIP|Eingang außerhalb'); state.builds += skipWork; // Phase C (≥ 4 Zi): a rejected structure counts as work
          continue;
        }
        if (b.id === 'C') {
          if (sv > 0) continue;
          entryCorr = true;
        } else {
          let a = Math.floor((e.lo - wf.px) / G) * G + wf.px;
          let z = Math.ceil((e.hi - wf.px) / G) * G + wf.px;
          a = Math.max(a, 0);
          z = Math.min(z, wf.W);
          const minStub = Math.max(stubMin, params.doorEnt + 200);
          if (z - a < minStub) {
            const need = minStub - (z - a);
            if (a - need >= 0) a = snapTo(a - need, wf.px);
            else z = Math.min(wf.W, z + Math.ceil(need / G) * G);
          }
          if (a < 0 || z > wf.W || z - a < minStub - G) continue;
          if (sv >= 6) {
            const w = snapTo(LIVING_EXT_PREF, wf.px);
            if (sv === 6) {
              if (a <= w) continue;
              a = w;
            } else {
              const wz = snapTo(wf.W - LIVING_EXT_PREF, wf.px);
              if (z >= wz) continue;
              z = wz;
            }
          } else if (sv >= 4) {
            // Diele bis an das Bandende (nur im Eckgelenk); ohne Änderung (Eingang schon am Ende) kein eigener Versuch
            if (sv === 4) {
              if (a <= 0) continue;
              a = 0;
            } else {
              if (z >= wf.W) continue;
              z = wf.W;
            }
          } else if (sv > 0) {
            const w = Math.ceil(Math.max(minStub, 2000) / G) * G;
            if (z - a < w + 2 * minStub) continue;
            if (sv === 1) z = snapTo(a + w, wf.px);
            else if (sv === 2) a = snapTo(z - w, wf.px);
            else {
              a = snapTo((a + z - w) / 2, wf.px);
              z = snapTo(a + w, wf.px);
            }
          }
          // snap stub to box edge if very close
          if (a > 0 && a < 600) a = 0;
          if (z < wf.W && wf.W - z < 600) z = wf.W;
          stub = { band: b.id, x: [a, z] };
        }
      } else {
        const ov = (b: { y: [number, number] }) => Math.max(0, Math.min(b.y[1], e.hi) - Math.max(b.y[0], e.lo));
        const b = [...bands].sort((p, q) => ov(q) - ov(p))[0];
        if (!b || ov(b) < params.doorEnt) continue;
        if (b.id === 'C') {
          if (sv > 0) continue;
          corrEnd = e.side as 'W' | 'E';
        } else {
          const sw = stubMin + (sv === 1 ? 2 * G : sv === 2 ? 4 * G : 0);
          const a = e.side === 'W' ? e.c : snapTo(e.c - sw, wf.px);
          const z = e.side === 'W' ? snapTo(e.c + sw, wf.px) : e.c;
          stub = { band: b.id, x: [a, z] };
        }
      }
      const hF = y1;
      const hC = y2 - y1;
      const hB = wf.D - y2;
      // night room splits: k night rooms to FRONT (from the end of the list), rest BACK
      const nN = it.night.length;
      // Phase C (4/5 Zi): `swap` = night rooms at the FRONT facade, the day chain in the BACK band (Nachtband an der
      // Tagfassade, Wohnen an der Rück-/Seitenfassade). Corner and end units whose entry and shaft lie on the party
      // side need it: their Flur must reach the bath at the shaft and every bedroom, the Diele only the living room,
      // the WC and the entrance (one-dimensional corridor, d | fl). Only with a back band and ≥ 2 night rooms.
      // (≥ 3 night rooms: the swapped structure first – it is the one corner and end units need)
      for (const swap of hasBack && nN >= 3 ? [true, false] : [false])
      for (let kFront = swap ? nN : hasBack ? 0 : nN; (swap ? kFront >= 1 : kFront <= nN) && !done(); kFront += swap ? -1 : 1) {
        // loggia pass: the day chain's band (FRONT, swapped BACK) on the day facade, deep enough for band + living room
        if (loggia && ((swap ? wf.day !== 'N' : wf.day !== 'S') || (swap ? wf.D - y2 : y1) < needDay)) continue;
        // capacity pre-check (B2 minima of the habitable rooms against the usable band length)
        const usable = (ya: number, yb: number) => wf.W - voidColumns(wf, ya, yb).reduce((sum, [x0, x1]) => sum + x1 - x0, 0) - (stub && ((stub.band === 'F' && ya === 0) || (stub.band === 'B' && yb === wf.D)) ? stub.x[1] - stub.x[0] : 0);
        const minSum = (tags: readonly string[], h: number): number => {
          let sum = 0;
          for (const t of tags) {
            const e = sizeEl(t, typeOf.get(t) as RoomType, h, params, zimmer, false, null, it.rp.get(t));
            if (!e) return Number.POSITIVE_INFINITY;
            sum += e.minW;
          }
          return sum;
        };
        const precheck = (nf: readonly string[], nb: readonly string[]): string | null => {
          if (minSum(swap ? nf : [...it.dayChain, ...nf], hF) > usable(0, y1)) return 'SKIP|Vorderzone zu kurz';
          if (hasBack && minSum(swap ? [...it.dayChain, ...nb] : nb, hB) > usable(y2, wf.D)) return 'SKIP|Rückzone zu kurz';
          return null;
        };
        // night rooms to FRONT: the last kFront of the list (the Schlafen leads the list, so it takes the BACK band first).
        // Kompaktes L-Feld (Kerbe am Kern, Kreuzteilung Dok. 69 §15): ist das Rückband nur so tief wie die Kerbe (≈ 2,75 m),
        // passt dort das Zimmer (B2 2,40 m), nicht das Schlafen (2,75 m lichte Breite) – scheitert die Standardteilung an der
        // Kapazität, tauschen die Nachträume die Bänder (jede andere Aufteilung mit kFront Räumen vorn, erste passende)
        let nightFront = it.night.slice(nN - kFront);
        let nightBack = it.night.slice(0, nN - kFront);
        if (!hasBack && nightBack.length) continue;
        let pre = precheck(nightFront, nightBack);
        // only where the back band is a notch row (a notch reaches from the band edge to the slot edge) – elsewhere the order stays
        const notchBack = hasBack && wf.voids.some((v) => v.y0 <= y2 && v.y1 === wf.D && v.x1 - v.x0 >= 1000);
        if (pre && notchBack && !it.hasFl && !swap && kFront > 0 && kFront < nN) {
          for (const nf of combinations(it.night, kFront)) {
            const nb = it.night.filter((t) => !nf.includes(t));
            if (nf.join() === nightFront.join() || precheck(nf, nb)) continue;
            nightFront = nf;
            nightBack = nb;
            pre = null;
            break;
          }
        }
        if (pre) {
          skip(pre); state.builds += skipWork; // Phase C (≥ 4 Zi): a rejected structure counts as work
          continue;
        }
        // rounds (Phase C, run time): round 0 tries the first ROUND0_PLANS service plans with the first order of every
        // room group over ALL frames and band structures; round 1 the remaining combinations – a feasible structure
        // in a later frame is no longer starved by the fan-out of the first one
        const plans = swap ? swapPlans : (plansBy.get(hasBack) as PlanSet[]);
        const nfPerms = permsOf(nightFront, level === 0 ? 1 : 2);
        const nbPerms = permsOf(nightBack, level === 0 ? 2 : 6);
        for (let pi = 0; pi < plans.length; pi++) {
          if (done()) break;
          if (round === 0 && pi >= ROUND0_PLANS) break;
          const plan = plans[pi] as PlanSet;
          if (corrEnd === 'W' && plan.CL.length) continue;
          if (corrEnd === 'E' && plan.CR.length) continue;
          const svc = (p: 'F1' | 'B0' | 'B1'): string[] => plan[p];
          for (let di = 0; di < dayOrders.length; di++) {
            if (round === 0 && di > 0) break;
            const dayOrder = dayOrders[di] as string[];
            for (let ni = 0; ni < nfPerms.length; ni++) for (const frontFirstNight of [false, true]) {
              if (round === 0 && (ni > 0 || frontFirstNight)) continue;
              const nfOrder = nfPerms[ni] as string[];
              if (!(swap ? nightBack.length : nightFront.length) && frontFirstNight) continue;
              for (let bi = 0; bi < nbPerms.length; bi++) {
                if (done()) break;
                if (round === 0 && bi > 0) break;
                if (round === 1 && pi < ROUND0_PLANS && di === 0 && ni === 0 && !frontFirstNight && bi === 0) continue;
                const nbOrder = nbPerms[bi] as string[];
                // swap: frontFirstNight = the remaining night rooms before the day chain in the back band
                const front0 = swap ? [...nfOrder, ...svc('F1')] : frontFirstNight ? [...nfOrder, ...dayOrder, ...svc('F1')] : [...dayOrder, ...nfOrder, ...svc('F1')];
                const livingAt = front0.some((t) => info.get(t)?.living === true) ? 'F' : null;
                const back0 = swap
                  ? [...svc('B0'), ...(frontFirstNight ? [...nbOrder, ...dayOrder] : [...dayOrder, ...nbOrder]), ...svc('B1')]
                  : [...svc('B0'), ...nbOrder, ...svc('B1')];
                // wet rooms next to the shaft: insertion index from a trial allocation of the band
                const near = (seq: string[], ya: number, yb: number, bandId: 'F' | 'B'): number[] => {
                  let best: { x: number; g: number } | null = null;
                  for (const sh of wf.shafts) {
                    const g = Math.max(0, sh.y0 - yb, ya - sh.y1);
                    if (!best || g < best.g) best = { x: (sh.x0 + sh.x1) / 2, g };
                  }
                  if (!best || best.g > params.shaftMaxWC) return [];
                  const els = seq.map((t) => sizeEl(t, typeOf.get(t) as RoomType, yb - ya, params, zimmer, false, null, it.rp.get(t), true));
                  if (els.some((e) => !e)) return [];
                  const fixed = [...voidColumns(wf, ya, yb).map(([x0, x1]) => ({ tag: '', kind: 'void' as ElKind, fixed: [x0, x1] as [number, number], minW: 0, prefW: 0, grow: 0 })), ...(stub && stub.band === bandId ? [{ tag: 'd', kind: 'stub' as ElKind, fixed: stub.x, minW: 0, prefW: 0, grow: 0 }] : [])];
                  const pl = placeBand(els as El[], fixed, wf.W, wf.px, null, bandProfile(wf, ya, yb));
                  if (!pl) return [];
                  const rooms = pl.filter((e) => e.kind === 'room');
                  const i = rooms.findIndex((e) => e.x[0] <= best!.x && best!.x <= e.x[1]);
                  const k = i < 0 ? (best.x < (rooms[0]?.x[0] ?? 0) ? 0 : rooms.length) : i;
                  return [...new Set([k, k + 1, k - 1].filter((v) => v >= 0 && v <= seq.length))];
                };
                const resolve = (seq: string[], tok: 'FS' | 'BS', ya: number, yb: number, bandId: 'F' | 'B'): string[][] => {
                  const tags = plan[tok];
                  if (!tags.length) return [seq];
                  return near(seq, ya, yb, bandId).map((k) => [...seq.slice(0, k), ...tags, ...seq.slice(k)]);
                };
                const fronts = resolve(front0, 'FS', 0, y1, 'F').map((q) => insertAt(q, plan.raw, 'F')).filter((q): q is string[] => q !== null);
                const backs0 = resolve(back0, 'BS', y2, wf.D, 'B').map((q) => insertAt(q, plan.raw, 'B')).filter((q): q is string[] => q !== null);
                // schiefe Ecke (gen/unit/skewJoint.ts): der Wohnraum greift mit einem Fortsatz an einem Ende ins Rückband – am Gelenk
                // zur anderen Lage (Kern, Nachbarschenkel) liegt dann ein Aufenthaltsraum statt Bad oder Abstell
                // Nutzer 24.11.2026 („Die Eckwohnungen sollten größere Wohnküchen bekommen“): auch in der Eckwohnung (zwei Fassaden an einer
                // Ecke) greift der Wohnraum mit dem Fortsatz ins Rückband – die Diele endet davor statt über die ganze Breite zu laufen
                const backs = (wf.skew || ctx.kind === 'corner') && !swap && hasBack && livingAt === 'F' ? backs0.flatMap((q) => [q, [LIVING_EXT, ...q], [...q, LIVING_EXT]]) : backs0;
                // ohne Rückband (Eckwohnung mit Diele im Flurband): der Fortsatz am Ende des Flurbands neben dem Wohnraum
                const cornerCorr = ctx.kind === 'corner' && !wf.skew && !swap && !hasBack && livingAt === 'F' && hC > 0;
                // Staffelgeschoss am Kernkopf (Nutzer 13.12.2026: „kann gerne der Abstellraum innenliegend und kleiner sein und dafür
                // die Wohnküche vergrößert werden“): liegt hinter einem Ende des Flurbands der Kern (Kerbe im Rückband bis an den
                // Slotrand), greift die Wohnküche dort mit dem Fortsatz ins Flurband – statt eines Abstellraums am Fassadenstreifen
                const storeAt = (ts: readonly string[]): boolean => ts.some((t) => typeOf.get(t) === 'ABSTELL');
                const headL = !!ctx.staffel && storeAt(plan.CL) && !wf.skew && !swap && hasBack && livingAt === 'F' && hC > 0 && wf.voids.some((v) => v.x0 <= HALF_INNER && v.y0 <= y2 + HALF_INNER && v.y1 >= wf.D - HALF_INNER);
                const headR = !!ctx.staffel && storeAt(plan.CR) && !wf.skew && !swap && hasBack && livingAt === 'F' && hC > 0 && wf.voids.some((v) => v.x1 >= wf.W - HALF_INNER && v.y0 <= y2 + HALF_INNER && v.y1 >= wf.D - HALF_INNER);
                const corrs: [string[], string[]][] = cornerCorr
                  ? [[plan.CL, plan.CR], [[LIVING_EXT_C, ...plan.CL], plan.CR], [plan.CL, [...plan.CR, LIVING_EXT_C]]]
                  : headL || headR
                    ? [[plan.CL, plan.CR], ...(headL ? [[[LIVING_EXT_K, ...plan.CL], plan.CR] as [string[], string[]]] : []), ...(headR ? [[plan.CL, [...plan.CR, LIVING_EXT_K]] as [string[], string[]]] : [])]
                    : [[plan.CL, plan.CR]];
                for (const [corrL, corrR] of corrs) for (const front of fronts) for (const back of backs) {
                if (hasBack && !back.length && stub?.band !== 'B') continue;
                state.builds++;
                const bArgs: BuildArgs = { y1, y2, hF, hC, hB, front, back, corrL, corrR, stub, entryCorr, loggiaBand: null, ...(ctx.kind === 'corner' ? { corner: true } : {}) };
                // RFC 017 § 11 Loggiaband (loggia pass): the structure with the loggia band in front of the living room
                // on the day facade (the day chain's band: FRONT, swapped structures BACK) – only where that facade is
                // the day side of the frame (the other frames pay orientPrior anyway; run time)
                const loBand: 'F' | 'B' | null = loggia && (swap ? wf.day === 'N' && hasBack : wf.day === 'S') ? (swap ? 'B' : 'F') : null;
                if (loggia && !loBand) continue;
                const lay0 = loggia ? null : buildLayout(wf, params, zimmer, it, typeOf, info, bArgs, memo, tier);
                const layLo = loBand ? buildLayout(wf, params, zimmer, it, typeOf, info, { ...bArgs, loggiaBand: loBand }, memo, tier) ?? [] : [];
                if (!lay0 && !layLo.length) {
                  skip(loggia ? 'SKIP|Loggiaband' : 'SKIP|Zuteilung');
                  continue;
                }
                // D5: the same allocation with the wet rooms pulled onto a nearby shaft (snapWet), evaluated after the
                // plain one – only when the slot has a shaft and a wet room of the instance needs one
                const lay = [
                  ...(lay0 ?? []),
                  ...(lay0 && wf.shafts.length && it.service.some((t) => t === 'b' || t === 'wc' || t === 'b2' || t === HWR_TAG) ? buildLayout(wf, params, zimmer, it, typeOf, info, bArgs, memo, tier, true) ?? [] : []),
                  ...layLo,
                ];
                // Bad und HWR tauschen (Nutzer 18.12.2026, Abschnitt 2 Mitte: „Sie sollte das Bad nicht im Schlafzimmer haben
                // sondern an der Stelle des HWR“): without a shaft (the unit is planned again so that the shaft follows the
                // bath, gen/pipeline 'badfrei') every allocation is also tried with the Bad on the HWR place and the HWR on
                // the Bad place (with a shaft: only where the HWR sits at it and the Bad does not); the design flag badKerbe then decides between them
                if (it.service.includes('b') && it.service.includes(HWR_TAG)) {
                  const swapT = (t: string): string => (t === 'b' ? HWR_TAG : t === HWR_TAG ? 'b' : t);
                  const atShaft = (tag: string, l0: Layout) =>
                    l0.placed.some(
                      (q) => q.tag === tag && wf.shafts.some((sh) => rectDist(q.rect, sh) <= SHAFT_TOUCH),
                    );
                  // with a shaft only where the HWR touches it and the Bad does not (the shaft placed into the free bath)
                  for (const l0 of [...lay].filter(
                    (x) => !wf.shafts.length || (atShaft(HWR_TAG, x) && !atShaft('b', x)),
                  )) {
                    lay.push({
                      ...l0,
                      key: `${l0.key}|bh`,
                      placed: l0.placed.map((q) => ({ ...q, tag: swapT(q.tag) })),
                      bands: l0.bands.map((b) => ({
                        ...b,
                        els: b.els.map((e) => ({
                          ...e,
                          tag: swapT(e.tag),
                          ...(e.sub ? { sub: { ...e.sub, tag: swapT(e.sub.tag) } } : {}),
                          ...(e.stack ? { stack: e.stack.map((x) => ({ ...x, tag: swapT(x.tag) })) } : {}),
                        })),
                      })),
                    });
                  }
                }
                // HWR ans Flurende (Nutzer 18.12.2026, Neustadt Abschnitt 2: „HWR am rechten Flurende statt im Schlafen“): a HWR
                // stacked into the column of a night room gives the column back to the room and takes the end of the Diele
                // (corridor or back band) at the same slot end instead
                if (it.service.includes(HWR_TAG)) {
                  for (const l0 of [...lay]) {
                    lay.push(...hwrToCorridorEnd(l0, typeOf));
                  }
                }
                lay.push(...lay.flatMap((l) => coreFlushLayouts(l, wf, typeOf)));
                for (const l of lay) {
                  if (skewStrictOn && wf.skew && strictChainOf(l.placed, typeOf, wf)) {
                    skip('SKIP|Kette am Gelenk');
                    continue;
                  }
                  state.evals++;
                  const ev = evaluate(l.placed, it, wf, params, zimmer, tier);
                  // EV-AUFENTHALT-STREIFEN bis Stufe 2: zurückgestellt statt verworfen (zoneDeriveOver)
                  if ('ruleId' in ev && ev.ruleId === STREIFEN_RULE && state.deferred) {
                    const evS = evaluate(l.placed, it, wf, params, zimmer, tier, true);
                    if (!('ruleId' in evS)) {
                      applyPriors(evS, wf, lo);
                      if (!hint || hint.accept(toDerivation(ctx, it, wf, l, evS, 0))) state.deferred.push({ it, wf, lay: l, ev: evS, tier });
                    }
                  }
                  if ('ruleId' in ev) {
                    const k = `${ev.ruleId}|${ev.message_de.replace(/[\d,.]+ m/g, '…')}`;
                    if (!fails.has(k)) fails.set(`EX|${ev.message_de}|${l.key}`, 0);
                    fails.set(k, (fails.get(k) ?? 0) + 1);
                    continue;
                  }
                  applyPriors(ev, wf, lo);
                  // Phase C (run time): tier 2 is folded into tier 3 – each tier-3 layout is checked against the tier-2 rules
                  // as well (bath at the shaft, wet/storage caps hard); those that pass rank first (zoneDeriveOver)
                  if (tier === 3) ev.wetTier = !('ruleId' in evaluate(l.placed, it, wf, params, zimmer, 2, true));
                  // RFC 015: a strategy's zone hint – the layout must realise the strategy (counts towards the caps)
                  if (hint && !hint.accept(toDerivation(ctx, it, wf, l, ev, 0))) {
                    fails.set('STRATEGIE|Zonen-Hinweis nicht erfüllt', (fails.get('STRATEGIE|Zonen-Hinweis nicht erfüllt') ?? 0) + 1);
                    continue;
                  }
                  found.push({ wf, lay: l, ev });
                }
                }
              }
            }
          }
        }
      }
    }
  }
  return found;
}

/** Vorfilter der Zusatzsuche an schiefen Ecken: hat die Zuteilung eine Kette aus Bad/WC/Abstell quer zur Lagengrenze? */
function strictChainOf(placed: readonly Placed[], typeOf: ReadonlyMap<string, RoomType>, wf: WF): boolean {
  const by = new Map<string, Rect[]>();
  for (const p of placed) if (p.tag) by.set(p.tag, [...(by.get(p.tag) ?? []), p.rect]);
  const rooms = [...by.entries()].map(([tag, rects]) => ({ tag, type: typeOf.get(tag) as RoomType, rects, area: 0, minA: 0 }));
  return (skewJointTerms(rooms, wf.skew as SkewFrame)[SKEW_CHAIN_TERM] ?? 0) > SKEW_CHAIN_COST + 1e-9;
}

interface BuildArgs {
  y1: number; y2: number; hF: number; hC: number; hB: number;
  front: string[]; back: string[]; corrL: string[]; corrR: string[];
  stub: { band: 'F' | 'B'; x: [number, number] } | null;
  entryCorr: boolean;
  /** Eckwohnung (Nutzer 24.11.2026): Kinderzimmer bei der bevorzugten Breite ohne Zuwachs, Wohnraum mit doppeltem Gewicht */
  corner?: boolean;
  /** RFC 017 § 11 Loggiaband (ES-TD07): the band whose living-room column gets the loggia band on its facade side; the
   *  living room is sized for the depth behind the band. null = no band (the plain layouts) */
  loggiaBand: 'F' | 'B' | null;
}

type BandPlacement = { tag: string; kind: ElKind; x: [number, number] }[] | null;

/** a wet room up to this far (axis gap) beside a shaft of its band is pulled onto the shaft (snapWet) */
const SHAFT_SNAP_MAX = 1000;
/** minimum overlap of the Diele stub with the circulation of the corridor band: walkway 0,90 m + two half inner walls */
const STUB_JOIN = PATH_W + 2 * HALF_INNER;
/** Diele/Flur splits of one corridor band (splitCorridor), each also trimmed */
const SPLIT_MAX = 6;

function buildLayout(wf: WF, params: UnitParams, zimmer: number, it: Inst, typeOf: Map<string, RoomType>, info: Map<string, RoomInfo>, a: BuildArgs, memo?: Map<string, BandPlacement>, tier: Tier = 2, snap = false): Layout[] | null {
  const cached = (key: string, f: () => BandPlacement): BandPlacement => {
    if (!memo) return f();
    const k = `${wf.d4}|${key}`;
    if (memo.has(k)) return memo.get(k) as BandPlacement;
    const v = f();
    memo.set(k, v);
    return v;
  };
  const stubKey = a.stub ? `${a.stub.band}${a.stub.x.join('-')}` : '-';
  const mk = (tag: string, h: number, stack = false): El | null => tag === LIVING_EXT
    ? { tag, kind: 'room', minW: LIVING_EXT_MIN, prefW: LIVING_EXT_PREF, grow: 0.5, maxW: LIVING_EXT_MAX }
    : tag === LIVING_EXT_C
      ? { tag, kind: 'room', minW: LIVING_EXT_MIN, prefW: LIVING_EXT_C_PREF, grow: 1, maxW: LIVING_EXT_C_MAX }
      : tag === LIVING_EXT_K
        ? { tag, kind: 'room', minW: LIVING_EXT_MIN, prefW: LIVING_EXT_K_PREF, grow: 1, maxW: LIVING_EXT_K_MAX }
      : cornerBias(a, typeOf.get(tag) as RoomType, info.get(tag)?.living === true, sizeEl(tag, typeOf.get(tag) as RoomType, h, params, zimmer, info.get(tag)?.living === true, tier, it.rp.get(tag), stack));
  /** Wohnraum-Fortsatz im Rückband (schiefe Ecke): Teil des Wohnraums, als dessen Tag ausgegeben */
  const livingOf = it.rooms.find((r) => r.living)?.tag ?? LIVING_EXT;
  const outTag = (t: string): string => (t === LIVING_EXT || t === LIVING_EXT_C || t === LIVING_EXT_K ? livingOf : t);
  // RFC 017 § 11 Loggiaband: the living-room column of the band `a.loggiaBand` is sized for the depth behind the band
  const LD = a.loggiaBand ? LOGGIA_DEPTH_MM : 0;
  const livingTag = a.loggiaBand ? (a.loggiaBand === 'F' ? a.front : a.back).find((t) => info.get(t)?.living === true) : undefined;
  if (a.loggiaBand && !livingTag) return null;
  const bandEls = (tags: string[], h: number, stack = false, band: 'F' | 'B' | null = null): El[] | null => {
    const out: El[] = [];
    for (const t of tags) {
      const e = mk(t, band !== null && band === a.loggiaBand && t === livingTag ? h - LD : h, stack);
      if (!e) return null;
      out.push(e);
    }
    return out;
  };
  const loKey = a.loggiaBand ? `|lo${a.loggiaBand}` : '';
  const voidEls = (ya: number, yb: number): El[] => voidColumns(wf, ya, yb).map(([x0, x1]) => ({ tag: '', kind: 'void' as ElKind, fixed: [x0, x1] as [number, number], minW: 0, prefW: 0, grow: 0 }));
  const fEls = bandEls(a.front, a.hF, true, 'F');
  const bEls = a.hB > 0 ? bandEls(a.back, a.hB, true, 'B') : [];
  const lEls = bandEls(a.corrL, a.hC);
  const rEls = bandEls(a.corrR, a.hC);
  if (!fEls || !bEls || !lEls || !rEls) return null;
  const stubEl = (x: [number, number]): El => ({ tag: 'd', kind: 'stub', fixed: x, minW: 0, prefW: 0, grow: 0 });
  const fFixed = [...voidEls(0, a.y1), ...(a.stub?.band === 'F' ? [stubEl(a.stub.x)] : [])];
  const bFixed = a.hB > 0 ? [...voidEls(a.y2, wf.D), ...(a.stub?.band === 'B' ? [stubEl(a.stub.x)] : [])] : [];
  // overlapping fixed elements (stub inside a void column) ⇒ invalid
  const overlap = (xs: El[]) => xs.some((p, i) => xs.some((q, j) => i < j && (p.fixed as [number, number])[0] < (q.fixed as [number, number])[1] && (q.fixed as [number, number])[0] < (p.fixed as [number, number])[1]));
  if (overlap(fFixed) || overlap(bFixed)) return null;
  // RFC 017 Loggiaband: the band with the living room sized for the depth behind the band; where that does not
  // allocate (narrow slots: the living room's minimum area asks for the whole band width), the plain allocation
  // with the band carved out of the living column – the evaluation decides (B2-MINAREA, area term)
  const plainF = (): BandPlacement => cached(`F|${a.y1}|${a.front.join(',')}|${stubKey}`, () => placeBand(bandEls(a.front, a.hF, true) ?? [], fFixed, wf.W, wf.px, null, bandProfile(wf, 0, a.y1)));
  const plainB = (): BandPlacement => cached(`B|${a.y2}|${a.back.join(',')}|${stubKey}`, () => placeBand(bandEls(a.back, a.hB, true) ?? [], bFixed, wf.W, wf.px, null, bandProfile(wf, a.y2, wf.D)));
  const F0 = a.loggiaBand === 'F'
    ? cached(`F|${a.y1}|${a.front.join(',')}|${stubKey}${loKey}`, () => placeBand(fEls, fFixed, wf.W, wf.px, null, bandProfile(wf, 0, a.y1))) ?? plainF()
    : plainF();
  if (!F0) return null;
  const B0 = a.hB > 0
    ? (a.loggiaBand === 'B' ? cached(`B|${a.y2}|${a.back.join(',')}|${stubKey}${loKey}`, () => placeBand(bEls, bFixed, wf.W, wf.px, null, bandProfile(wf, a.y2, wf.D))) ?? plainB() : plainB())
    : [];
  if (!B0) return null;
  /**
   * D5 "Bad am Schacht" (integration round 1): the band allocation places a wet room by its width only, so a bath
   * beside a shaft often ends 0,1–1,0 m short of it (e.g. the shaft on the notch edge of an L-slot). snapWet moves
   * the cut between the wet room and its neighbour on the shaft side onto the shaft edge; the neighbour keeps its
   * minimum width, the evaluation then checks the caps as usual. null = nothing to move.
   */
  const snapWet = (pl: NonNullable<BandPlacement>, ya: number, yb: number): NonNullable<BandPlacement> | null => {
    const out = pl.map((e) => ({ ...e, x: [e.x[0], e.x[1]] as [number, number] }));
    let changed = false;
    for (let i = 0; i < out.length; i++) {
      const e = out[i] as (typeof out)[number];
      if (e.kind !== 'room') continue;
      const ty = typeOf.get(e.tag);
      if (!(ty === 'BAD' || ty === 'WC' || e.tag === HWR_TAG)) continue;
      let best: { g: number; side: -1 | 1; edge: number } | null = null;
      let touching = false;
      for (const sh of wf.shafts) {
        if (sh.y1 < ya - SHAFT_TOUCH || sh.y0 > yb + SHAFT_TOUCH) continue;
        const gl = e.x[0] - sh.x1;
        const gr = sh.x0 - e.x[1];
        if (gl <= SHAFT_TOUCH && gr <= SHAFT_TOUCH) touching = true;
        if (gl > SHAFT_TOUCH && gl <= SHAFT_SNAP_MAX && (!best || gl < best.g)) best = { g: gl, side: -1, edge: sh.x1 };
        if (gr > SHAFT_TOUCH && gr <= SHAFT_SNAP_MAX && (!best || gr < best.g)) best = { g: gr, side: 1, edge: sh.x0 };
      }
      if (touching || !best) continue;
      const n = best.side < 0 ? out.find((q) => q.x[1] === e.x[0]) : out.find((q) => q.x[0] === e.x[1]);
      if (!n || n.kind !== 'room') continue;
      const nt = typeOf.get(n.tag);
      if (nt === 'BAD' || nt === 'WC') continue;
      const nEl = mk(n.tag, yb - ya, true);
      if (!nEl) continue;
      if (best.side < 0) {
        if (best.edge - n.x[0] < nEl.minW) continue;
        n.x[1] = best.edge;
        e.x[0] = best.edge;
      } else {
        if (n.x[1] - best.edge < nEl.minW) continue;
        n.x[0] = best.edge;
        e.x[1] = best.edge;
      }
      changed = true;
    }
    return changed ? out : null;
  };
  let F = F0;
  let B = B0;
  let snapped = false;
  if (snap) {
    const fs = snapWet(F0, 0, a.y1);
    const bs = a.hB > 0 ? snapWet(B0, a.y2, wf.D) : null;
    snapped = !!fs || !!bs;
    F = fs ?? F0;
    B = bs ?? B0;
  }
  // wet-room stacks in FRONT / BACK (see stackable): wet room at the corridor side, the rest to a neighbour
  const subs = new Map<string, { tag: string; y: [number, number]; main: [number, number] }>();
  // neighbour taking the facade-side rest of a wet-room stack: night room > other habitable > living > kitchen >
  // storage room (L-shaped Abstellraum) > the Diele stub; never another wet room
  const NEIGH_RANK = (t: string, kind: ElKind): number => {
    if (kind === 'stub') return 0.1;
    // RFC 017 Loggiaband: the facade-side rest of a stack cannot reach the living room behind its loggia band
    if (t === livingTag) return -1;
    const r = info.get(t);
    if (!r || r.type === 'BAD' || r.type === 'WC' || CIRC_TYPES.has(r.type)) return -1;
    if (r.type === 'ABSTELL') return 0.5;
    return r.night ? 3 : r.living ? 1 : r.habitable ? 2 : 0.8;
  };
  const stackBand = (pl: NonNullable<BandPlacement>, ya: number, yb: number, innerAtTop: boolean) => {
    for (const e of pl) {
      if (e.kind !== 'room' || e.tag === LIVING_EXT) continue;
      const ty = typeOf.get(e.tag) as RoomType;
      const rp = it.rp.get(e.tag) ?? params.room(ty, zimmer);
      if (kitchenStackable(e.tag, ty, rp, yb - ya)) {
        // D4 kitchen bay at the facade; the rest goes to its Essen/Wohnen partner beside it (the edge k–e/e+w)
        const dK = kitchenDepth(rp, e.x[1] - e.x[0] - 2 * HALF_INNER, yb - ya);
        if (dK === null) continue;
        const cut = innerAtTop ? snapTo(ya + dK, wf.py) : snapTo(yb - dK, wf.py);
        if ((innerAtTop ? yb - cut : cut - ya) < KITCHEN_REST - G) continue;
        const partners = new Set(it.intents.filter((i) => (i.a === e.tag || i.b === e.tag) && (i.kind === 'open' || i.kind === 'door')).map((i) => (i.a === e.tag ? String(i.b) : i.a)));
        const n = [pl.find((q) => q.x[1] === e.x[0]), pl.find((q) => q.x[0] === e.x[1])]
          .filter((q): q is NonNullable<typeof q> => !!q && q.kind === 'room' && partners.has(q.tag) && q.tag !== livingTag && info.get(q.tag)?.day === true && ![...subs.values()].some((v) => v.tag === q.tag))
          .sort((p, q) => (q.x[1] - q.x[0]) - (p.x[1] - p.x[0]))[0];
        if (!n) continue;
        subs.set(e.tag, innerAtTop ? { tag: n.tag, y: [cut, yb], main: [ya, cut] } : { tag: n.tag, y: [ya, cut], main: [cut, yb] });
        continue;
      }
      if (!stackable(ty, rp, yb - ya)) continue;
      const dB = stackDepth(rp, e.x[1] - e.x[0] - 2 * HALF_INNER, zimmer >= 4 ? G : 0);
      let cut = innerAtTop ? snapTo(yb - dB, wf.py) : snapTo(ya + dB, wf.py);
      if (snap && (ty === 'BAD' || ty === 'WC' || e.tag === HWR_TAG)) {
        // D5 (snapWet): a shaft inside the band beside the stack – deepen the wet room up to the shaft edge
        for (const sh of wf.shafts) {
          if (sh.x1 < e.x[0] - SHAFT_TOUCH || sh.x0 > e.x[1] + SHAFT_TOUCH || sh.y1 <= ya || sh.y0 >= yb) continue;
          if (innerAtTop && sh.y1 < cut - SHAFT_TOUCH && cut - sh.y1 <= SHAFT_SNAP_MAX) {
            cut = sh.y1;
            snapped = true;
          } else if (!innerAtTop && sh.y0 > cut + SHAFT_TOUCH && sh.y0 - cut <= SHAFT_SNAP_MAX) {
            cut = sh.y0;
            snapped = true;
          }
        }
      }
      if (cut - ya < STACK_REST && innerAtTop) continue;
      if (yb - cut < STACK_REST && !innerAtTop) continue;
      const left = pl.find((q) => q.x[1] === e.x[0]);
      const right = pl.find((q) => q.x[0] === e.x[1]);
      const cand = [left, right].filter((q): q is NonNullable<typeof q> => !!q && (q.kind === 'room' || q.kind === 'stub') && NEIGH_RANK(q.tag, q.kind) >= 0 && ![...subs.values()].some((v) => v.tag === q.tag));
      cand.sort((p, q) => NEIGH_RANK(q.tag, q.kind) - NEIGH_RANK(p.tag, p.kind) || (q.x[1] - q.x[0]) - (p.x[1] - p.x[0]));
      const n = cand[0];
      if (!n) continue;
      const nt = n.kind === 'stub' ? 'd' : n.tag;
      subs.set(e.tag, innerAtTop ? { tag: nt, y: [ya, cut], main: [cut, yb] } : { tag: nt, y: [cut, yb], main: [ya, cut] });
    }
  };
  stackBand(F, 0, a.y1, true);
  if (a.hB > 0) stackBand(B, a.y2, wf.D, false);
  if (snap && !snapped) return null;
  /**
   * RFC 017 § 11 Loggiaband (ES-TD07): the loggia band (depth LOGGIA_DEPTH_MM) on the facade side of the band
   * `a.loggiaBand`, in front of the living-room column (sized above for the depth behind the band). Up to
   * LOGGIA_FULL_MAX_W the band takes the whole column, wider columns keep an arm ≥ LOGGIA_ARM_MIN of the living room at
   * the facade (band at the low or the high end – both are offered, the Eckloggia bonus of B-10 and the neighbours'
   * light decide). The band needs a usable facade over its whole length (no gallery, no Brandwand) and no void inside.
   * The evaluation (B-10 terms) and the cost term `loggiaWanted` of the layouts without a band rank them.
   */
  const loggias: ({ tag: string; x: [number, number]; y: [number, number] } | null)[] = [null];
  if (a.loggiaBand) {
    loggias.length = 0;
    const band = a.loggiaBand;
    const [pl, ya, yb] = band === 'F' ? [F, 0, a.y1] as const : [B, a.y2, wf.D] as const;
    const side: BoxSide = band === 'F' ? 'S' : 'N';
    const c = band === 'F' ? ya : yb;
    const y: [number, number] = band === 'F' ? [ya, snapTo(ya + LD, wf.py)] : [snapTo(yb - LD, wf.py), yb];
    const e = pl.find((q) => q.kind === 'room' && q.tag === livingTag);
    if (!e) return null;
    const colW = e.x[1] - e.x[0];
    const xs: [number, number][] = [];
    if (colW <= LOGGIA_FULL_MAX_W) xs.push(e.x);
    else {
      const wL = Math.min(LOGGIA_PREF_W, colW - LOGGIA_ARM_MIN);
      xs.push([e.x[0], e.x[0] + wL], [e.x[1] - wL, e.x[1]]);
    }
    for (const x of xs) {
      const cov = wf.fac.filter((l) => l.side === side && l.c === c && !l.gallery && !l.noWin).reduce((sum, l) => sum + Math.max(0, Math.min(x[1], l.hi) - Math.max(x[0], l.lo)), 0);
      if (cov + G < x[1] - x[0]) continue;
      if (wf.voids.some((v) => v.x0 < x[1] && v.x1 > x[0] && v.y0 < y[1] && v.y1 > y[0])) continue;
      loggias.push({ tag: e.tag, x, y });
    }
    if (!loggias.length) return null;
  }
  // no corridor band (compact small units): the Diele is the stub alone, its neighbours touch it directly
  const variants: { d: [number, number] | null; fl: [number, number] | null; ext?: { tag: string; x: [number, number] }[] }[] = [];
  /**
   * D5 / Diele size (integration round 1): the corridor band spans the whole slot, so a Diele without rooms at its
   * ends runs from party wall to facade (G5: 18–23 m², AP-10 Diele D_KS 0,56). trimCorridor keeps the Diele only as
   * long as the doors of the rooms along it need (door + 0,10 m + walls per room, the entrance or stub inside) and
   * gives each cut-off end to the FRONT/BACK room above or below it (storage first – "Flurende als Abstellfläche",
   * D1 –, then living, kitchen, Zimmer, Schlafen; never a wet room). Returned as an additional variant; the
   * evaluation decides by cost (circulation share vs. oversize).
   */
  const flTag = it.rooms.find((r) => r.type === 'FLUR')?.tag ?? 'fl';
  const trimCorridor = (ca: number, cb: number): { d: [number, number]; fl: null; ext: { tag: string; x: [number, number] }[] } | null => {
    const t = trimSpan(ca, cb, ['d']);
    return t ? { d: [t.nlo, t.nhi], fl: null, ext: t.ext } : null;
  };
  /**
   * Span [nlo, nhi] of the circulation (tags 'd' and – Phase C – the Flur) that the doors of the FRONT/BACK rooms,
   * the stub and the entrance need, and the owners of the cut-off ends (null = nothing to trim / not trimmable).
   */
  const trimSpan = (ca: number, cb: number, circTags: readonly string[]): { nlo: number; nhi: number; ext: { tag: string; x: [number, number] }[] } | null => {
    if (a.hC < 2 * HALF_INNER + 900) return null;
    const freeLo = !C.some((e) => e.kind === 'room' && e.tag !== '#C' && e.x[1] <= ca);
    const freeHi = !C.some((e) => e.kind === 'room' && e.tag !== '#C' && e.x[0] >= cb);
    if (!freeLo && !freeHi) return null;
    const need = params.doorInt + 100 + 2 * HALF_INNER + G;
    let lo = cb;
    let hi = ca;
    const cols = new Map<string, [number, number]>();
    for (const e of [...F, ...B]) if (e.kind === 'room') cols.set(e.tag, e.x);
    for (const i of it.intents) {
      if (i.kind !== 'door' && i.kind !== 'open') continue;
      const t = circTags.includes(i.a) ? String(i.b) : circTags.includes(String(i.b)) ? i.a : null;
      if (t === null) continue;
      const x = cols.get(t);
      if (!x) continue; // corridor-band rooms sit at the ends anyway
      const w = Math.min(need, x[1] - x[0]);
      hi = Math.max(hi, Math.max(ca, x[0]) + w);
      lo = Math.min(lo, Math.min(cb, x[1]) - w);
    }
    if (a.stub) {
      lo = Math.min(lo, a.stub.x[0]);
      hi = Math.max(hi, a.stub.x[1]);
    }
    let keepLo = !freeLo;
    let keepHi = !freeHi;
    if (a.entryCorr) {
      if (wf.entry.side === 'W') keepLo = true;
      if (wf.entry.side === 'E') keepHi = true;
    } else if (!a.stub) {
      if (wf.entry.side === 'S' || wf.entry.side === 'N') {
        lo = Math.min(lo, wf.entry.lo);
        hi = Math.max(hi, wf.entry.hi);
      } else if (wf.entry.side === 'W') keepLo = true;
      else keepHi = true;
    }
    // cuts on the 125-mm grid of the slot (phase wf.px), rounded outwards
    let nlo = keepLo ? ca : Math.max(ca, wf.px + Math.floor((lo - wf.px) / G) * G);
    let nhi = keepHi ? cb : Math.min(cb, wf.px + Math.ceil((hi - wf.px) / G) * G);
    // Phase C (units with a Flur): an end shorter than a sliver stays with the corridor (was: no trimmed variant)
    if (it.hasFl && nlo - ca < SLIVER) nlo = ca;
    if (it.hasFl && cb - nhi < SLIVER) nhi = cb;
    const dMin = Math.max(params.room('DIELE', zimmer).minW + 2 * HALF_INNER, 1500);
    if (nhi - nlo < dMin) return null;
    const RANK = (t: string): number => {
      const r = info.get(t);
      if (!r || r.type === 'BAD' || r.type === 'WC' || CIRC_TYPES.has(r.type)) return -1;
      if (r.type === 'ABSTELL') return 5;
      if (r.living) return 4;
      if (r.kitchen) return 3;
      return r.night ? (r.type === 'ZIMMER' ? 2 : 1) : 2;
    };
    const ext: { tag: string; x: [number, number] }[] = [];
    for (const [x0, x1] of [[ca, nlo], [nhi, cb]] as [number, number][]) {
      if (x1 - x0 <= 0) continue;
      if (x1 - x0 < SLIVER) return null;
      // Phase C (storage caps): a storage room / HWR takes the corridor end only while it stays within its cap
      // (axis estimate); otherwise the end goes to the living room or the next room
      const bandH = (e: { x: [number, number] }) => (F.includes(e as (typeof F)[number]) ? a.hF : a.hB);
      const rankOf = (e: { tag: string; x: [number, number] }): number => {
        const r = RANK(e.tag);
        if (r !== 5 || !it.hasFl) return r;
        const rp = it.rp.get(e.tag);
        const after = (e.x[1] - e.x[0]) * bandH(e) + (x1 - x0) * a.hC;
        return rp && after * NET_PER_AXIS_EST > roomAreaCap(rp, e.tag) ? 0.5 : r;
      };
      const owner = [...F, ...B]
        .filter((e) => e.kind === 'room' && e.x[0] <= x0 && e.x[1] >= x1 && RANK(e.tag) >= 0)
        .sort((p, q) => rankOf(q) - rankOf(p) || (p.x[0] - q.x[0]))[0];
      if (!owner) return null;
      ext.push({ tag: owner.tag, x: [x0, x1] });
    }
    return ext.length ? { nlo, nhi, ext } : null;
  };
  /**
   * Phase C (4/5 Zi): Diele / Flur split of the corridor band from the door needs of the rooms along it (contract
   * intents: which room opens to the Diele, which to the Flur), the corridor-end rooms, the stub and the entrance –
   * instead of fixed fractions only. Each feasible split also comes trimmed (ends beyond the doors to the rooms
   * beside them, like trimCorridor). Falls back to the fractions when no split meets the needs.
   */
  const splitCorridor = (ca: number, cb: number): { d: [number, number] | null; fl: [number, number] | null; ext?: { tag: string; x: [number, number] }[] }[] => {
    const need = params.doorInt + 100 + 2 * HALF_INNER + G;
    const cols = new Map<string, [number, number]>();
    const bandOf = new Map<string, 'F' | 'B'>();
    for (const e of F) if (e.kind === 'room') { cols.set(e.tag, e.x); bandOf.set(e.tag, 'F'); }
    for (const e of B) if (e.kind === 'room') { cols.set(e.tag, e.x); bandOf.set(e.tag, 'B'); }
    const wants = new Map<string, Set<string>>();
    for (const i of it.intents) {
      if (i.kind !== 'door' && i.kind !== 'open') continue;
      for (const [p, q] of [[i.a, String(i.b)], [String(i.b), i.a]] as [string, string][]) {
        if ((p === 'd' || p === flTag) && q !== 'd' && q !== flTag) wants.set(q, new Set([...(wants.get(q) ?? []), p]));
      }
    }
    const adjLo = C.find((e) => e.kind === 'room' && e.tag !== '#C' && e.x[1] === ca)?.tag;
    const adjHi = C.find((e) => e.kind === 'room' && e.tag !== '#C' && e.x[0] === cb)?.tag;
    const ov = (x: readonly [number, number], iv: readonly [number, number]) => Math.min(x[1], iv[1]) - Math.max(x[0], iv[0]);
    const ok = (dIv: [number, number] | null, fIv: [number, number]): boolean => {
      for (const [t, w] of [...wants].sort((p, q) => (p[0] < q[0] ? -1 : 1))) {
        const x = cols.get(t);
        for (const tag of [...w].sort()) {
          const iv = tag === 'd' ? dIv : fIv;
          if (x) {
            // a room beside the stub may open to the stub (the Diele) instead
            // (also through the facade-side rest of a wet-room / kitchen stack it received, `subs`)
            const own = [x, ...[...subs].filter(([k, v]) => v.tag === t && bandOf.get(k) === bandOf.get(t)).map(([k]) => cols.get(k) as [number, number])];
            const besideStub = tag === 'd' && a.stub && bandOf.get(t) === a.stub.band && own.some((q) => q[1] === a.stub!.x[0] || q[0] === a.stub!.x[1]);
            if (besideStub) continue;
            if (!iv || ov(x, iv) < Math.min(need, x[1] - x[0])) return false;
          } else if (t === adjLo || t === adjHi) {
            const at = t === adjLo ? ca : cb;
            if (!iv || !(iv[0] === at || iv[1] === at)) return false;
          }
        }
      }
      if (a.stub && dIv && ov(a.stub.x, dIv) < Math.min(a.stub.x[1] - a.stub.x[0], STUB_JOIN)) return false;
      if (a.stub && !dIv && ov(a.stub.x, fIv) < Math.min(a.stub.x[1] - a.stub.x[0], STUB_JOIN)) return false;
      if (a.entryCorr) {
        if (!dIv) return false;
        if ((wf.entry.side === 'S' || wf.entry.side === 'N') && ov([wf.entry.lo, wf.entry.hi], dIv) < params.doorEnt) return false;
        if (wf.entry.side === 'W' && dIv[0] !== ca) return false;
        if (wf.entry.side === 'E' && dIv[1] !== cb) return false;
      }
      return true;
    };
    const out: { d: [number, number] | null; fl: [number, number] | null; ext?: { tag: string; x: [number, number] }[] }[] = [];
    const span = trimSpan(ca, cb, ['d', flTag]);
    const withTrim = (v: { d: [number, number] | null; fl: [number, number] }): void => {
      out.push(v);
      if (!span) return;
      const clip = (iv: [number, number]): [number, number] => [Math.max(iv[0], span.nlo), Math.min(iv[1], span.nhi)];
      const d = v.d ? clip(v.d) : null;
      const fl = clip(v.fl);
      if ((d && d[1] - d[0] < 1500) || fl[1] - fl[0] < 1250) return;
      if (d && !ok(d, fl)) return;
      if (!d && !ok(null, fl)) return;
      out.push({ d, fl, ext: span.ext });
    };
    if (a.stub && ok(null, [ca, cb])) withTrim({ d: null, fl: [ca, cb] });
    const ms = new Set<number>();
    for (const x of [...cols.values()]) for (const v of [x[0], x[1], x[0] + need, x[1] - need]) ms.add(v);
    if (a.stub) for (const v of [a.stub.x[0], a.stub.x[1], a.stub.x[0] + STUB_JOIN, a.stub.x[1] - STUB_JOIN]) ms.add(v);
    if (a.entryCorr) for (const v of [wf.entry.lo, wf.entry.hi]) ms.add(v);
    const cands = [...new Set([...ms].map((m) => snapTo(m, wf.px)))].filter((m) => m - ca >= 1250 && cb - m >= 1250).sort((p, q) => p - q);
    for (const dLo of [true, false]) for (const m of cands) {
      if (out.length >= SPLIT_MAX) break;
      const dIv: [number, number] = dLo ? [ca, m] : [m, cb];
      const fIv: [number, number] = dLo ? [m, cb] : [ca, m];
      if (dIv[1] - dIv[0] < 1500) continue;
      if (ok(dIv, fIv)) withTrim({ d: dIv, fl: fIv });
    }
    return out;
  };
  let C: NonNullable<BandPlacement> = [];
  if (a.hC === 0) {
    if (!a.stub || it.hasFl || a.corrL.length || a.corrR.length) return null;
    variants.push({ d: null, fl: null });
  } else {
  // corridor band: L rooms | circulation | R rooms (void columns inside the band are fixed)
  const cFixed = voidEls(a.y1, a.y2);
  const circ: El = { tag: '#C', kind: 'room', minW: Math.max(params.room('DIELE', zimmer).minW + 2 * HALF_INNER, 1500), prefW: 1500, grow: 100 };
  if (a.hC > 2 * HALF_INNER) {
    // Diele (+ Flur) along the corridor band: bounded like the rooms (no 34-m² Diele)
    // Fixer round 2: at the cap in tiers 0–1 (B2-MAXAREA), CIRC_WET_MAX × in tier 2, 1,5 × in tier 3 – the surplus
    // goes to the rooms beside it
    const capA = (tier <= 1 ? 1 : tier === 2 ? CIRC_WET_MAX : NO_GROW_SOFT_MAX) * (roomAreaCap(params.room('DIELE', zimmer), 'd') + (it.hasFl ? 12e6 : 0));
    circ.maxW = Math.max(circ.minW, Math.floor((capA / (a.hC - 2 * HALF_INNER) + WALL_EST) / G) * G);
  }
  const C0 = cached(`C|${a.y1}|${a.y2}|${a.corrL.join(',')}|${a.corrR.join(',')}`, () => placeBand([...lEls, circ, ...rEls], cFixed, wf.W, wf.px, null, bandProfile(wf, a.y1, a.y2)));
  if (!C0) return null;
  C = C0;
  const cc = C.find((x) => x.tag === '#C');
  if (!cc) return null;
  const [ca, cb] = cc.x;
  // the Diele stub must meet the circulation of the corridor band over its full width
  // the Diele stub meets the circulation of the corridor band over its full width; Phase C (units with a Flur): over a
  // walkway (≥ 0,90 m + walls) – it may overhang a service room at the corridor end (entry beside a core notch next to
  // the bath at the shaft, G5)
  if (a.stub && (it.hasFl
    ? Math.min(a.stub.x[1], cb) - Math.max(a.stub.x[0], ca) < Math.min(a.stub.x[1] - a.stub.x[0], STUB_JOIN)
    : a.stub.x[0] < ca || a.stub.x[1] > cb)) return null;
  // circulation split into Diele / Flur
  if (!it.hasFl) {
    variants.push({ d: [ca, cb], fl: null });
    const tr = trimCorridor(ca, cb);
    if (tr) variants.push(tr);
  } else {
    const sv = splitCorridor(ca, cb);
    variants.push(...sv);
  }
  if (it.hasFl && !variants.length) {
    const L = cb - ca;
    let anchorX: number;
    if (a.stub) anchorX = (a.stub.x[0] + a.stub.x[1]) / 2;
    else if (a.entryCorr) anchorX = (wf.entry.lo + wf.entry.hi) / 2;
    else anchorX = wf.entry.side === 'W' ? ca : wf.entry.side === 'E' ? cb : (ca + cb) / 2;
    const nearLo = anchorX - ca <= cb - anchorX;
    if (a.stub) variants.push({ d: null, fl: [ca, cb] });
    for (const frac of [0.2, 0.35, 0.5, 0.65]) {
      if (nearLo) {
        let m = snapTo(ca + L * frac, wf.px);
        if (a.stub) m = Math.max(m, snapTo(a.stub.x[1] + 250, wf.px));
        if (a.entryCorr) m = Math.max(m, snapTo(wf.entry.hi + 250, wf.px));
        if (m - ca >= 1500 && cb - m >= 1250) variants.push({ d: [ca, m], fl: [m, cb] });
      } else {
        let m = snapTo(cb - L * frac, wf.px);
        if (a.stub) m = Math.min(m, snapTo(a.stub.x[0] - 250, wf.px));
        if (a.entryCorr) m = Math.min(m, snapTo(wf.entry.lo - 250, wf.px));
        if (cb - m >= 1500 && m - ca >= 1250) variants.push({ d: [m, cb], fl: [ca, m] });
      }
    }
  }
  }
  const out: Layout[] = [];
  for (const v of variants) for (const lg of loggias) {
    const placed: Placed[] = [];
    const bandsOut: Layout['bands'] = [];
    const push = (tag: string, x: [number, number], y: [number, number]) => {
      if (x[1] <= x[0] || y[1] <= y[0]) return;
      placed.push({ tag: outTag(tag), rect: { x0: x[0], y0: y[0], x1: x[1], y1: y[1] } });
    };
    const fy: [number, number] = [0, a.y1];
    const cy: [number, number] = [a.y1, a.y2];
    const by: [number, number] = [a.y2, wf.D];
    const lay = (e: { tag: string; kind: ElKind; x: [number, number] }, band: 'F' | 'B'): LayEl => {
      if (lg && a.loggiaBand === band && e.kind === 'room' && e.tag === lg.tag) return { tag: e.tag, x: e.x, sub: { tag: LOGGIA_TAG, y: lg.y, x: lg.x } };
      const sb = e.kind === 'room' ? subs.get(e.tag) : undefined;
      return sb ? { tag: e.tag, x: e.x, sub: { tag: sb.tag, y: sb.y } } : { tag: e.kind === 'stub' ? 'd' : outTag(e.tag), x: e.x };
    };
    const pushEl = (e: { tag: string; kind: ElKind; x: [number, number] }, y: [number, number], band: 'F' | 'B') => {
      if (lg && a.loggiaBand === band && e.kind === 'room' && e.tag === lg.tag) {
        // loggia band in front of the living column; the living room keeps the rest (and the arms beside the band)
        push(LOGGIA_TAG, lg.x, lg.y);
        push(e.tag, e.x, band === 'F' ? [lg.y[1], y[1]] : [y[0], lg.y[0]]);
        push(e.tag, [e.x[0], lg.x[0]], lg.y);
        push(e.tag, [lg.x[1], e.x[1]], lg.y);
        return;
      }
      const sb = e.kind === 'room' ? subs.get(e.tag) : undefined;
      if (sb) {
        push(e.tag, e.x, sb.main);
        push(sb.tag, e.x, sb.y);
      } else push(e.kind === 'void' ? '' : e.kind === 'stub' ? 'd' : e.tag, e.x, y);
    };
    bandsOut.push({ y: fy, els: F.map((e) => lay(e, 'F')) });
    for (const e of F) pushEl(e, fy, 'F');
    const cEls: { tag: string; x: [number, number] }[] = [];
    for (const e of C) {
      if (e.tag !== '#C') {
        push(e.kind === 'void' ? '' : e.tag, e.x, cy);
        cEls.push({ tag: e.tag, x: e.x });
        continue;
      }
      if (v.d) { push('d', v.d, cy); cEls.push({ tag: 'd', x: v.d }); }
      for (const x of v.ext ?? []) { push(x.tag, x.x, cy); cEls.push({ tag: x.tag, x: x.x }); }
      if (v.fl) {
        const flTag = it.rooms.find((r) => r.type === 'FLUR')?.tag ?? 'fl';
        push(flTag, v.fl, cy);
        cEls.push({ tag: flTag, x: v.fl });
      }
    }
    if (cy[1] > cy[0]) bandsOut.push({ y: cy, els: cEls.sort((p, q) => p.x[0] - q.x[0]) });
    if (a.hB > 0) {
      bandsOut.push({ y: by, els: B.map((e) => lay(e, 'B')) });
      for (const e of B) pushEl(e, by, 'B');
    }
    const key = `${wf.d4}|${bandsOut.map((b) => `${b.y.join('-')}:${b.els.map((e) => `${e.tag}@${e.x.join('-')}${e.sub ? `^${e.sub.tag}@${e.sub.y.join('-')}${e.sub.x ? `@${e.sub.x.join('-')}` : ''}` : ''}`).join(',')}`).join('/')}`;
    out.push({ placed, key, bands: bandsOut });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// output
// ---------------------------------------------------------------------------------------------------------------------

function toCanonTree(lay: Layout, wf: WF): { tree: GuillotineTree; cuts: CutVar[] } {
  const nodes: Record<string, GTreeNode> = {};
  const cuts: CutVar[] = [];
  let n = 0;
  const mapR = (r: Rect) => applyD4Rect(wf.inv, r);
  const cutAxis = (axisWork: 'x' | 'y', v: number): { axis: 'x' | 'y'; value: number } => {
    const p = applyD4Point(wf.inv, axisWork === 'x' ? { x: v, y: 0 } : { x: 0, y: v });
    const q = applyD4Point(wf.inv, axisWork === 'x' ? { x: v, y: 1 } : { x: 1, y: v });
    return p.x === q.x ? { axis: 'x', value: p.x } : { axis: 'y', value: p.y };
  };
  /** chain of cuts over consecutive rects along axis */
  const chain = (rs: { rect: Rect; build: () => string }[], axisWork: 'x' | 'y', depth: number): string => {
    if (rs.length === 1) return (rs[0] as { build: () => string }).build();
    const first = rs[0] as { rect: Rect; build: () => string };
    const restRects = rs.slice(1);
    const v = axisWork === 'x' ? first.rect.x1 : first.rect.y1;
    const all = rs.reduce((acc, r) => ({ x0: Math.min(acc.x0, r.rect.x0), y0: Math.min(acc.y0, r.rect.y0), x1: Math.max(acc.x1, r.rect.x1), y1: Math.max(acc.y1, r.rect.y1) }), { ...first.rect });
    const id = `n${n++}`;
    const ca = cutAxis(axisWork, v);
    const cv: CutVar = { id: `cut:${id}`, axis: ca.axis, value: ca.value, lo: ca.value, hi: ca.value, depth };
    cuts.push(cv);
    const a = first.build();
    const b = chain(restRects, axisWork, depth + 1);
    // children in canonical order: the low side of the cut first (a mirrored work frame flips the order)
    const fa = mapR(first.rect);
    const lowFirst = ca.axis === 'x' ? fa.x1 === ca.value : fa.y1 === ca.value;
    nodes[id] = { id, kind: 'cut', rect: mapR(all), axis: ca.axis, cutVarId: cv.id, children: lowFirst ? [a, b] : [b, a], ruleId: 'ZONES' };
    return id;
  };
  const plainLeaf = (tag: string, r: Rect): string => {
    const id = `n${n++}`;
    nodes[id] = { id, kind: 'leaf', rect: mapR(r), tag, ruleId: 'ZONES' };
    return id;
  };
  /** element rect as a leaf, or – where it meets voids – as a row/column grid of room and void cells */
  const leaf = (tag: string, r: Rect) => (): string => {
    const vs = wf.voids.filter((v) => v.x0 < r.x1 && v.x1 > r.x0 && v.y0 < r.y1 && v.y1 > r.y0);
    if (!vs.length) return plainLeaf(tag, r);
    const xs = [...new Set([r.x0, r.x1, ...vs.flatMap((v) => [v.x0, v.x1]).filter((x) => x > r.x0 && x < r.x1)])].sort((a, b) => a - b);
    const ys = [...new Set([r.y0, r.y1, ...vs.flatMap((v) => [v.y0, v.y1]).filter((y) => y > r.y0 && y < r.y1)])].sort((a, b) => a - b);
    const rows: { rect: Rect; build: () => string }[] = [];
    for (let j = 0; j + 1 < ys.length; j++) {
      const ry: Rect = { x0: r.x0, y0: ys[j] as number, x1: r.x1, y1: ys[j + 1] as number };
      const cells: { rect: Rect; build: () => string }[] = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const c: Rect = { x0: xs[i] as number, y0: ry.y0, x1: xs[i + 1] as number, y1: ry.y1 };
        const cx = (c.x0 + c.x1) / 2;
        const cy = (c.y0 + c.y1) / 2;
        const isVoid = vs.some((v) => cx > v.x0 && cx < v.x1 && cy > v.y0 && cy < v.y1);
        cells.push({ rect: c, build: () => plainLeaf(isVoid ? '' : tag, c) });
      }
      rows.push({ rect: ry, build: () => chain(cells, 'x', 9) });
    }
    return chain(rows, 'y', 8);
  };
  const column = (e: LayEl, b: { y: [number, number] }): (() => string) => {
    const full: Rect = { x0: e.x[0], y0: b.y[0], x1: e.x[1], y1: b.y[1] };
    if (e.stack) {
      // Kerbe an der Rückfassade: Küche, Bad und Abstellraum übereinander in einer Spalte neben der Diele
      const cells = e.stack.map((c) => { const r: Rect = { x0: e.x[0], y0: c.y[0], x1: e.x[1], y1: c.y[1] }; return { rect: r, build: leaf(c.tag, r) }; });
      return () => chain(cells, 'y', 7);
    }
    if (!e.sub) return leaf(e.tag === '#C' ? '' : e.tag, full);
    const sub = e.sub;
    if (sub.x && (sub.x[0] > e.x[0] || sub.x[1] < e.x[1])) {
      // RFC 017 Loggiaband over part of the column: arm | band over the living room | arm along x, the band column cut
      // across (loggia at the facade, living room behind)
      const sx = sub.x;
      const parts: { rect: Rect; build: () => string }[] = [];
      if (sx[0] > e.x[0]) {
        const r: Rect = { x0: e.x[0], y0: b.y[0], x1: sx[0], y1: b.y[1] };
        parts.push({ rect: r, build: leaf(e.tag, r) });
      }
      const subR: Rect = { x0: sx[0], y0: sub.y[0], x1: sx[1], y1: sub.y[1] };
      const mainR: Rect = sub.y[0] === b.y[0] ? { x0: sx[0], y0: sub.y[1], x1: sx[1], y1: b.y[1] } : { x0: sx[0], y0: b.y[0], x1: sx[1], y1: sub.y[0] };
      const cells = [{ rect: subR, build: leaf(sub.tag, subR) }, { rect: mainR, build: leaf(e.tag, mainR) }].sort((p, q) => p.rect.y0 - q.rect.y0);
      parts.push({ rect: { x0: sx[0], y0: b.y[0], x1: sx[1], y1: b.y[1] }, build: () => chain(cells, 'y', 7) });
      if (sx[1] < e.x[1]) {
        const r: Rect = { x0: sx[1], y0: b.y[0], x1: e.x[1], y1: b.y[1] };
        parts.push({ rect: r, build: leaf(e.tag, r) });
      }
      return () => chain(parts, 'x', 6);
    }
    // wet-room stack (or a full-width loggia band): two cells across the band, low y first
    const subR: Rect = { x0: e.x[0], y0: sub.y[0], x1: e.x[1], y1: sub.y[1] };
    const mainR: Rect = sub.y[0] === b.y[0] ? { ...full, y0: sub.y[1] } : { ...full, y1: sub.y[0] };
    const cells = [{ rect: subR, build: leaf(sub.tag, subR) }, { rect: mainR, build: leaf(e.tag, mainR) }].sort((p, q) => p.rect.y0 - q.rect.y0);
    return () => chain(cells, 'y', 7);
  };
  const bandNodes = lay.bands.map((b) => ({
    rect: { x0: 0, y0: b.y[0], x1: wf.W, y1: b.y[1] },
    build: () => chain(b.els.map((e) => ({ rect: { x0: e.x[0], y0: b.y[0], x1: e.x[1], y1: b.y[1] }, build: column(e, b) })), 'x', 1),
  }));
  const rootId = chain(bandNodes, 'y', 0);
  return { tree: { rootId, nodes }, cuts };
}

function toDerivation(ctx: SlotContext, it: Inst, wf: WF, lay: Layout, ev: Eval, index: number): UnitDerivation {
  const rooms: RoomRect[] = [];
  for (const r of it.rooms) {
    const ps = (ev.pieces.get(r.tag) ?? []).map((q) => applyD4Rect(wf.inv, q)).sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
    const rr: RoomRect = { tag: r.tag, type: r.type, rects: ps };
    if (r.tag.includes('+')) rr.mergedTags = r.tag.split('+');
    // flache Staffelwohnung (Nutzer 18.12.2026): die gesenkte Mindestfläche geht mit in die Planprüfung (B2-MINAREA)
    const own = lay.rp?.get(r.tag);
    const base = it.rp.get(r.tag);
    if (own && own.minA < (base?.minA ?? Number.POSITIVE_INFINITY)) rr.minAreaM2 = own.minA / 1e6;
    rooms.push(rr);
  }
  // RFC 017 Loggiaband: the loggia leaf of the layout (gen/detail builds the loggia from the FREISITZ room rect)
  const lgPieces = ev.pieces.get(LOGGIA_TAG);
  if (lgPieces?.length) rooms.push({ tag: LOGGIA_TAG, type: 'FREISITZ', rects: lgPieces.map((q) => applyD4Rect(wf.inv, q)) });
  rooms.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const { tree, cuts } = toCanonTree(lay, wf);
  const patternId = `ZONES:${it.inst.id}`;
  return {
    id: makeId('der', ctx.cacheKey, patternId, index),
    cacheKey: ctx.cacheKey,
    patternId,
    instanceId: it.inst.id,
    synthesizer: 'search',
    rooms,
    tree,
    cuts,
    intents: it.intents.map((i) => ({ ...i })),
    cost: ev.cost,
    costTerms: ev.terms,
    repair: null,
    trace: [
      trace('fallback', 'SEARCH_FALLBACK', `Zonen-Suche für Instanz ${it.inst.id}: Vorderzone, Erschließungszone${lay.bands.length > 2 ? ', Rückzone' : ''} (Orientierung ${wf.d4})`, ['architektur-generator §4.12']),
    ],
  };
}

/** Graph signature with the kind of the kitchen's edges to Essen/Wohnen blanked (bay and closed kitchen twins). */
const TWIN_KEYS = new WeakMap<CertifiedInstance, string>();
function kitchenTwinKey(it: Inst): string {
  const hit = TWIN_KEYS.get(it.inst);
  if (hit !== undefined) return hit;
  const day = new Set(it.rooms.filter((r) => r.day).map((r) => r.tag));
  const key = it.inst.accessEdges
    .map((e) => {
      const kEdge = (e.a === 'k' && day.has(e.b)) || (e.b === 'k' && day.has(e.a));
      return `${e.a < e.b ? e.a : e.b}-${e.a < e.b ? e.b : e.a}:${kEdge ? '*' : e.kind}`;
    })
    .sort()
    .join(',') + `|${it.inst.nodes.map((n) => n.id).sort().join(',')}`;
  TWIN_KEYS.set(it.inst, key);
  return key;
}

function instRank(it: Inst, params: UnitParams, zimmer: number, below: number, kitchen = true): number {
  let r = it.rooms.length * 10;
  // D4 'auto': closed kitchen and separable bay before the Essküche and the Wohnküche without bay geometry (one more
  // room than k+e+w must not push the kitchen of its own behind the merged one)
  if (kitchen) r += 12 * kitchenRank(params.options.kitchenMode, it.kitchenKind, zimmer, below);
  // D1 storage option: instances with a separate storage room / HWR first when it is on, last when it is off
  const st = params.options.storage;
  const hasStore = it.rooms.some((x) => x.type === 'ABSTELL');
  const hasHwr = it.rooms.some((x) => x.tag === HWR_TAG);
  // (rules.json 1.1.1: the ABSTELL node is optional ⇒ instances without it exist; with the option on they are only
  // the fallback of zoneDerive, see `storeless` there; with it off they come first)
  if (st.enabled) r += hasStore ? -15 : 100;
  else r += hasStore ? 100 : 0;
  // Fixer round 1 (D1): with the option on, a storage room with a door (separate room) before the open alcove
  // (template edge d–a 'open' = niche, counted as niche by gen/detail/storage)
  if (st.enabled && hasStore) {
    const storeTags = new Set(it.rooms.filter((x) => x.type === 'ABSTELL').map((x) => x.tag));
    if (it.inst.accessEdges.some((e) => e.kind === 'open' && (storeTags.has(e.a) || storeTags.has(e.b)))) r += 8;
  }
  if (hasHwr) r += st.hwr === 'prefer' ? -10 : 5;
  if (it.hasFl) {
    const fl = it.rooms.find((x) => x.type === 'FLUR')?.tag;
    for (const e of it.intents) {
      if (e.kind === 'entrance' || e.kind === 'adjShaft') continue;
      const other = e.a === 'd' ? e.b : e.b === 'd' ? e.a : null;
      if (other && other !== fl && it.service.includes(String(other)) && String(other) === 'a') r += 2;
    }
  }
  return r;
}

/**
 * RFC 015 (strategie-engine §6.2 Nr. 2, „Zonensuche mit Hinweis“): a strategy's zone hint. The search keeps only the
 * layouts `accept` returns true for (checked on the derivation in the canonical frame of the context); tiers and levels
 * go on while none is accepted. Without a hint the search is unchanged.
 */
export interface ZoneSearchHint {
  accept(d: UnitDerivation): boolean;
}

/**
 * Zone search over the certified instances of the unit type (compatible instances, best graphSoft first).
 * Returns ≤ budget.derivationsPerContext derivations (canonical frame of ctx) or the aggregated reasons.
 */
export function zoneDerive(
  ctx: SlotContext, cert: LibraryCertification, P: ProfileView, budget: GenBudget, debug?: Map<string, number>, options?: ProjectOptions,
  /** skip the instances this kitchen mode accepts (they were searched already – D4 fallback to 'auto', Fixer round 1) */
  skipKitchenMode?: KitchenMode,
  /** share of the search budget (evaluation and build caps) – fallbacks search with less (Fixer round 2, run time) */
  share = 1,
  /** RFC 015 (strategy engine): zone hint – only layouts the hint accepts are kept (the tiers go on until one is found) */
  hint?: ZoneSearchHint,
  /** RFC 017 § 11: only the loggia pass (layouts with a Loggiaband) – the search beside pattern layouts without loggia */
  loggiaOnly = false,
): { derivations: UnitDerivation[]; rejections: Rejection[] } {
  const params = unitParams(P, options);
  // D1 (RFC 011 §2.4 storageNode): option off ⇒ all instances, those without storage room first (instRank); option
  // on ⇒ the instances with a storage room first. Fixer round 2: when none of them fits the slot, the instances
  // without one are searched as the „nachrangiger Rückfall“ of the RFC with half the search budget (D1 asks for a
  // separate room only „when feasible“; without the fallback the default option removed every G4/BY variant).
  // EV-STORAGE reports the missing room, s_storage and factor Q rank such units behind those with a storage room.
  if (!params.options.storage.enabled) return zoneDeriveOver(ctx, cert, P, budget, debug, params, 'all', skipKitchenMode, share, hint, loggiaOnly);
  // Phase C (run time): units with a Flur (≥ 4 Zi) split ONE search budget between the two passes (STORE_SHARE_4 /
  // STORELESS_SHARE_4) – their instance without a storage room is the one that fits most often, and a slot without any
  // layout no longer pays 1,5 searches
  const big = ctx.rooms >= 4;
  const z = zoneDeriveOver(ctx, cert, P, budget, debug, params, 'store', skipKitchenMode, share * (big ? STORE_SHARE_4 : 1), hint, loggiaOnly);
  if (z.derivations.length) return z;
  const fb = zoneDeriveOver(ctx, cert, P, budget, debug, params, 'storeless', skipKitchenMode, share * (big ? STORELESS_SHARE_4 : STORELESS_SHARE), hint, loggiaOnly);
  if (!fb.derivations.length) return z;
  for (const d of fb.derivations) {
    d.trace.unshift(trace('fallback', 'STORAGE_FALLBACK', 'Kein Grundriss mit separatem Abstellraum/HWR in diesem Wohnungsfeld – Grundriss ohne Abstellraum (Abstellfläche über Nischen oder Keller nachweisen)', ['RFC 011 D1', 'EV-STORAGE']));
  }
  return { derivations: fb.derivations, rejections: [...z.rejections, ...fb.rejections] };
}

function zoneDeriveOver(ctx: SlotContext, cert: LibraryCertification, P: ProfileView, budget: GenBudget, debug: Map<string, number> | undefined, params: UnitParams, which: 'all' | 'store' | 'storeless', skipKitchenMode?: KitchenMode, budgetShare = 1, hint?: ZoneSearchHint, loggiaOnly = false): { derivations: UnitDerivation[]; rejections: Rejection[] } {
  const kMode = params.options.kitchenMode;
  const below = kochnischeBelow(P);
  // RFC 017 § 11: is a loggia wanted for the slot (deep unit, area above the office target, option) – then every
  // band layout is offered with a Loggiaband as well (search / buildLayout), the layouts without one carry `loggiaWanted`
  const loS = loggiaSituation(ctx, frameOf(ctx, 'pattern').D, params.options);
  const lo = loS.wanted ? loS : undefined;
  if (loggiaOnly && !lo) return { derivations: [], rejections: [] };
  const ranked = [...(cert.instancesByType[ctx.unitType] ?? [])]
    .sort((a, b) => b.graphSoft - a.graphSoft || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((i) => prepInstance(i, params, ctx.rooms))
    .filter((x): x is Inst => x !== null)
    // D1: 'never' – no HWR label (instances with the HWR node are skipped)
    .filter((x) => params.options.storage.hwr !== 'never' || !x.rooms.some((r) => r.tag === HWR_TAG))
    // D1: storage room instances first, the others only as fallback (zoneDerive)
    .filter((x) => which === 'all' || (which === 'store') === x.rooms.some((r) => r.type === 'ABSTELL'))
    // D4: kitchen mode (hard filter like graph/expand ExpandOptions.kitchenMode)
    .filter((x) => kitchenAccepts(kMode, x.kitchenKind, ctx.rooms, below))
    .filter((x) => skipKitchenMode === undefined || !kitchenAccepts(skipKitchenMode, x.kitchenKind, ctx.rooms, below))
    // simpler instances first: fewer rooms; with a Flur, storage/wet rooms served by the Flur (the Diele stays short
    // at the entrance); then graphSoft
    .sort((a, b) => instRank(a, params, ctx.rooms, below) - instRank(b, params, ctx.rooms, below) || b.inst.graphSoft - a.inst.graphSoft || (a.inst.id < b.inst.id ? -1 : 1));
  // D4 'auto': two instance groups per tier – the instances in the order before D4 (Essküche / Wohnküche: fewest
  // rooms first, they fit the tightest slots) with the full budget of the tier, and – only when that group found a
  // layout in the tier – the instances with a kitchen of its own (separable bay and closed kitchen, one more room or
  // the same number), also with the full budget (Fixer round 2). A tier in which the merged kitchen does not fit is
  // not searched again for the kitchen of its own (run time); a better tier beats the kitchen form; the selection
  // below keeps both kinds and the variant ranking (EV-KUECHE-ZONE 0,12) prefers the separable kitchen.
  const auto = kMode === 'auto' && ctx.rooms >= below;
  const autoKinds = auto ? AUTO_KINDS.filter((k) => ranked.some((x) => x.kitchenKind === k)) : [];
  // separable bay and closed kitchen of the same graph (only the kitchen edge kind differs) share their geometry: one
  // of them is searched, the other one re-evaluated on the layouts found (twin – half the search work)
  const ownAll = ranked.filter((x) => autoKinds.includes(x.kitchenKind));
  // Tür-Zwilling (Nutzer 28.11.2026, Leipziger 1 B1U1 „keine Dielennische, sondern ein Hauswirtschaftsraum“): zur Instanz mit
  // offener Kante Diele–Abstellraum ('a', Kante d–a 'open') die zertifizierte Instanz mit demselben Graphen, deren Abstellraum
  // ein HWR mit Tür ist ('hwr', Kante d–hwr 'door'). Die Bibliothek führt die Tür-Fassung unter dem HWR-Knoten; sie wird auf der
  // gefundenen Geometrie bewertet (Raum 'a' → 'hwr'), die Suche selbst erreicht diese Zuteilung oft nicht im Budget
  const graphKey = (x: Inst, swap: boolean) => {
    const tag = (t: string) => (swap && t === 'a' ? 'hwr' : t);
    const kind = (e: { a: string; b: string; kind: string }) => (swap && (e.a === 'a' || e.b === 'a') ? 'door' : e.kind);
    return `${x.kitchenKind}|${x.inst.nodes.map((n) => tag(n.id)).sort().join(',')}|${x.inst.accessEdges.map((e) => `${tag(e.a)}-${tag(e.b)}:${kind(e)}`).sort().join(',')}`;
  };
  const doorTwins = new Map<Inst, Inst | null>();
  const doorTwin = (x: Inst): Inst | null => {
    if (doorTwins.has(x)) return doorTwins.get(x)!;
    let t: Inst | null = null;
    const open = x.inst.accessEdges.some((e) => (e.a === 'a' || e.b === 'a') && e.kind === 'open') && !x.inst.nodes.some((n) => n.id === 'hwr');
    if (open) {
      const k = graphKey(x, true);
      t = ranked.find((y) => graphKey(y, false) === k) ?? null;
    }
    doorTwins.set(x, t);
    return t;
  };
  const asHwr = (placed: readonly Placed[]): Placed[] => placed.map((p) => (p.tag === 'a' ? { ...p, tag: 'hwr' } : p));
  // Nutzer 28.11.2026 (Leipziger 1, B1U1: HWR „genau so breit wie die Diele, ohne Versprung“): liegt die Diele neben dem HWR
  // tiefer als das gemeinsame Band (die Nachbarwohnung schneidet das Band, die Diele beginnt erst an ihrer Grenze), rückt die
  // Grenze HWR/Tagesraum auf die Dielenkante; der Streifen davor (und das abgeschnittene Dielenstück) gehören dem Tagesraum
  // Staffelgeschoss am Kernkopf (Nutzer 13.12.2026): liegt der Abstellraum/HWR im Flurband über dem Kern neben dem Fortsatz der
  // Wohnküche, zwei Fassungen auf derselben Geometrie – A: Abstellraum/HWR klein (STAFFEL_STORE_M2), der Rest geht an die
  // Küchennische; B (Skizze des Nutzers): die Wohnküche nimmt den ganzen Streifen, der Abstellraum liegt klein am Ende des Dielenarms
  // … und C (Nutzer 13.12.2026 zu A: „Auch Variante 2 sollte das Flurende nutzen indem die Zimmertür nach oben verschoben wird“ –
  // „Unten HWR und der HWR wird WC“): auf A der kleine Raum neben der Küchennische als WC, der Abstellraum/HWR am Ende des Dielenarms
  // (Instanz desselben Graphen mit WC an der Diele: wcTwin); C ersetzt A, wenn es regelgerecht ist
  const wcTwins = new Map<Inst, Inst | null>();
  const wcTwin = (x: Inst): Inst | null => {
    if (wcTwins.has(x)) return wcTwins.get(x)!;
    const ids = (z: Inst) => z.inst.nodes.map((n) => n.id).sort().join(',');
    const want = [...x.inst.nodes.map((n) => n.id), 'wc'].sort().join(',');
    const edge = (e: { a: string; b: string; kind: string }) => `${[e.a, e.b].sort().join('-')}:${e.kind}`;
    const own = new Set(x.inst.accessEdges.map(edge));
    const pool = [...ranked, ...(cert.headWcInstances ?? []).map((i) => prepInstance(i, params, ctx.rooms)).filter((y): y is Inst => y !== null)];
    const t = x.inst.nodes.some((n) => n.id === 'wc') ? null : pool.find((y) => y.kitchenKind === x.kitchenKind && ids(y) === want
      && [...own].every((k) => y.inst.accessEdges.some((e) => edge(e) === k))) ?? null;
    wcTwins.set(x, t);
    return t;
  };
  const headStores = (lay: Layout, x: Inst, wf: WF): { lay: Layout; x: Inst }[] => {
    if (!ctx.staffel) return [];
    const livingTag = x.rooms.find((r) => r.living)?.tag;
    if (!livingTag) return [];
    const out: { lay: Layout; x: Inst }[] = [];
    for (const st of lay.placed) {
      const ty = x.rooms.find((r) => r.tag === st.tag)?.type;
      if (ty !== 'ABSTELL' || lay.placed.filter((p) => p.tag === st.tag).length !== 1) continue;
      const r = st.rect;
      const overCore = wf.voids.some((v) => v.x0 <= r.x0 + 260 && v.x1 >= r.x1 - 260 && (Math.abs(v.y0 - r.y1) <= 260 || Math.abs(v.y1 - r.y0) <= 260));
      if (!overCore) continue;
      const ext = lay.placed.find((p) => p.tag === livingTag && Math.abs(p.rect.y0 - r.y0) <= 1 && Math.abs(p.rect.y1 - r.y1) <= 1 && (Math.abs(p.rect.x1 - r.x0) <= 1 || Math.abs(p.rect.x0 - r.x1) <= 1));
      if (!ext) continue;
      const left = Math.abs(ext.rect.x1 - r.x0) <= 1; // Fortsatz links vom Abstellraum
      const depth = r.y1 - r.y0;
      // A: kleiner Abstellraum, größere Küchennische
      const w = Math.max(STORE_LEG_MIN + 2 * HALF_INNER, Math.ceil(STAFFEL_STORE_M2 * 1e6 / depth / G) * G);
      let aPlaced: Placed[] | null = null;
      if (r.x1 - r.x0 - w >= G) {
        const cut = left ? r.x1 - w : r.x0 + w;
        aPlaced = lay.placed.map((p) => (p === st ? { tag: p.tag, rect: left ? { ...r, x0: cut } : { ...r, x1: cut } } : p === ext ? { tag: p.tag, rect: left ? { ...p.rect, x1: cut } : { ...p.rect, x0: cut } } : p));
        out.push({ lay: { ...lay, placed: aPlaced, key: `${lay.key}|kopfA` }, x });
      }
      // B: Abstellraum ans Ende des Dielenarms im Rückband (über dem Kern liegt der Streifen, der Arm läuft neben dem Kern)
      const dTag = x.rooms.find((q) => q.type === 'DIELE')?.tag;
      const below = Math.abs(wf.voids.find((v) => v.x0 <= r.x0 + 260 && v.x1 >= r.x1 - 260)!.y0 - r.y1) <= 260; // Kern auf der y1-Seite
      const arm = lay.placed.find((p) => p.tag === dTag && (below ? p.rect.y0 >= r.y1 - 260 && p.rect.y1 >= wf.D - 1 : p.rect.y1 <= r.y0 + 260 && p.rect.y0 <= 1));
      if (!arm) continue;
      const aw = arm.rect.x1 - arm.rect.x0;
      const len = Math.max(STORE_LEG_MIN + 2 * HALF_INNER, Math.ceil(STAFFEL_STORE_M2 * 1e6 / aw / G) * G);
      const y0 = below ? wf.D - len : 0, y1 = below ? wf.D : len;
      const rest = below ? y0 - arm.rect.y0 : arm.rect.y1 - y1;
      if (rest < 1500) continue;
      // die Wohnungstür bleibt am verkürzten Dielenarm: entlang der Eingangskante muss neben dem Abstellraum Platz für die Tür bleiben
      const e = wf.entry;
      const ra0 = below ? arm.rect.y0 : y1, ra1 = below ? y0 : arm.rect.y1;
      const hitsEntry = e.side === 'W' || e.side === 'E'
        ? (Math.abs(e.c - arm.rect.x0) <= 260 || Math.abs(e.c - arm.rect.x1) <= 260) && Math.min(e.hi, ra1) - Math.max(e.lo, ra0) < params.doorEnt + 200
        : e.c >= y0 - 1 && e.c <= y1 + 1 && Math.min(e.hi, arm.rect.x1) > Math.max(e.lo, arm.rect.x0);
      if (hitsEntry) continue;
      const placed: Placed[] = [];
      for (const p of lay.placed) {
        if (p === st) continue;
        if (p === ext) placed.push({ tag: p.tag, rect: left ? { ...p.rect, x1: r.x1 } : { ...p.rect, x0: r.x0 } });
        else if (p === arm) placed.push({ tag: p.tag, rect: below ? { ...p.rect, y1: y0 } : { ...p.rect, y0: y1 } });
        else placed.push(p);
      }
      placed.push({ tag: st.tag, rect: { x0: arm.rect.x0, y0, x1: arm.rect.x1, y1 } });
      out.push({ lay: { ...lay, placed, key: `${lay.key}|kopfB` }, x });
      // C: auf A das WC neben der Küchennische, der Abstellraum/HWR am Ende des Dielenarms
      const xw = aPlaced ? wcTwin(x) : null;
      if (aPlaced && xw) {
        const pc: Placed[] = aPlaced.map((p) => (p.tag === st.tag ? { tag: 'wc', rect: p.rect } : p.tag === dTag && p.rect === arm.rect ? { tag: p.tag, rect: below ? { ...p.rect, y1: y0 } : { ...p.rect, y0: y1 } } : p));
        pc.push({ tag: st.tag, rect: { x0: arm.rect.x0, y0, x1: arm.rect.x1, y1 } });
        out.push({ lay: { ...lay, placed: pc, key: `${lay.key}|kopfC` }, x: xw });
      }
    }
    return out;
  };
  const flushStore = (lay: Layout, ev: Eval, x: Inst): Layout | null => {
    const h = lay.placed.find((p) => p.tag === 'hwr')?.rect;
    const dp = [...(ev.pieces.get('d') ?? [])].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
    const dm = dp[0];
    if (!h || !dm || lay.placed.filter((p) => p.tag === 'hwr').length !== 1) return null;
    const side = Math.abs(h.x1 - dm.x0) <= 260 || Math.abs(h.x0 - dm.x1) <= 260;
    if (!side) return null;
    const dayTag = (t: string) => x.rooms.some((r) => r.tag === t && r.day);
    for (const top of [true, false]) {
      const cut = top ? dm.y0 - h.y0 : h.y1 - dm.y1;
      if (cut < 150 || cut > 1200) continue;
      const edge = top ? h.y0 : h.y1;
      const nb = lay.placed.find((p) => dayTag(p.tag) && (top ? Math.abs(p.rect.y1 - edge) <= 1 : Math.abs(p.rect.y0 - edge) <= 1) && p.rect.x0 <= h.x0 && p.rect.x1 >= h.x1);
      if (!nb) continue;
      const lineY = top ? dm.y0 : dm.y1;
      const placed: Placed[] = [];
      for (const p of lay.placed) {
        if (p.tag === 'hwr') placed.push({ tag: 'hwr', rect: top ? { ...p.rect, y0: lineY } : { ...p.rect, y1: lineY } });
        else if (p.tag === 'd' && (top ? p.rect.y0 < lineY : p.rect.y1 > lineY)) {
          // the Diele starts at its real edge; the cut strip beside the HWR joins the day room
          placed.push({ tag: 'd', rect: top ? { ...p.rect, y0: lineY } : { ...p.rect, y1: lineY } });
        } else placed.push(p);
      }
      const x0 = h.x0, x1 = Math.max(h.x1, ...dp.filter((q) => q !== dm && (top ? q.y1 <= lineY + 1 : q.y0 >= lineY - 1)).map((q) => q.x1));
      placed.push({ tag: nb.tag, rect: top ? { x0, y0: h.y0, x1, y1: lineY } : { x0, y0: lineY, x1, y1: h.y1 } });
      return { ...lay, placed, key: `${lay.key}|flush` };
    }
    return null;
  };
  const twinOf = new Map<Inst, Inst>();
  const byKey = new Map<string, Inst[]>();
  for (const x of ownAll) {
    const k = kitchenTwinKey(x);
    byKey.set(k, [...(byKey.get(k) ?? []), x]);
  }
  for (const xs of byKey.values()) for (const x of xs) {
    const t = xs.find((y) => y.kitchenKind !== x.kitchenKind);
    if (t) twinOf.set(x, t);
  }
  const own: Inst[] = [];
  for (const x of diverseByKind(ownAll, ownAll.length, (y) => y.kitchenKind, autoKinds)) {
    if (own.length >= MAX_INSTANCES) break;
    const t = twinOf.get(x);
    if (t && own.includes(t)) continue;
    own.push(x);
  }
  const merged = autoKinds.length
    ? ranked.filter((x) => !autoKinds.includes(x.kitchenKind))
      .sort((a, b) => instRank(a, params, ctx.rooms, below, false) - instRank(b, params, ctx.rooms, below, false) || b.inst.graphSoft - a.inst.graphSoft || (a.inst.id < b.inst.id ? -1 : 1))
      .slice(0, MAX_INSTANCES)
    : [];
  /**
   * [instances, budget share, runs only after a layout of the previous group in the same tier]. Fixer round 2 (D4):
   * the kitchen of its own (separable bay beside Essen, closed kitchen – Swiss reference) gets the FULL budget of the
   * tier (was 25 %): with a quarter of the budget it rarely found a layout, and the merged Wohnküche without a
   * separable zone ranked first in G1–G5. Searching it first instead (merged only as fallback) cost +60–80 % run time
   * and in G5 lost every bath at the shaft (measured, Fixer round 2), so the order stays.
   */
  const groups: [Inst[], number, boolean][] = autoKinds.length
    ? (merged.length ? [[merged, 1, false], [own, 1, true]] : [[own, 1, false]])
    : [[ranked.slice(0, MAX_INSTANCES), 1, false]];
  const insts = groups.flatMap((g) => g[0]);
  const fails = debug ?? new Map<string, number>();
  const all: { it: Inst; wf: WF; lay: Layout; ev: Eval }[] = [];
  const deferred: Deferred[] = [];
  let state: { evals: number; builds: number; cap: number; share?: number; deferred?: Deferred[] } = { evals: 0, builds: 0, cap: Math.min(EVAL_CAP, budget.maxExpansionsPerContext), deferred };
  // tiers (review round 1/2): strict (room size / proportion caps, wet room at the shaft, no slivers, Diele free
  // rect, door depth, circulation share) → firm (as strict, 1,5 × area caps for habitable rooms) → soft (the same
  // checks as dominant costs, flagged SEARCH_RELAXED); a tier runs only if the previous one found nothing
  // strict tier only if the room caps can absorb the slot at all (net area ≤ Σ caps); otherwise it cannot succeed
  const f0 = frameOf(ctx, 'canon');
  const voidA = f0.voids.reduce((a, v) => a + (v.x1 - v.x0) * (v.y1 - v.y0), 0);
  const slotNet = 0.88 * ((f0.box.x1 - f0.box.x0) * (f0.box.y1 - f0.box.y0) - voidA);
  const capSum = insts.length ? Math.max(...insts.map((it) => it.rooms.reduce((a, r) => a + roomAreaCap(it.rp.get(r.tag) ?? params.room(r.type, ctx.rooms), r.tag), 0))) : 0;
  // Phase C (run time): no separate tier-2 pass – tier 3 evaluates its layouts against the tier-2 rules (Eval.wetTier)
  // (≥ 4 Zi: the strict and firm tiers never found a layout on the golden floors – measured Phase C – so these units
  // go straight to the soft tier; its tier-2 check still prefers the bath at the shaft and the caps)
  const tiers: Tier[] = ctx.rooms >= 4 ? [2, 3] : slotNet <= capSum ? [0, 1, 2, 3] : [1, 2, 3];
  let usedTier: Tier = 3;
  const hasBand = (c: (typeof all)[number]) => c.ev.pieces.has(LOGGIA_TAG);
  /**
   * RFC 017 § 11 Loggiaband: the loggia pass goes on through the levels, rounds and – after the plain search stopped
   * at its first tier with layouts – the later tiers until a layout with a band is found or its budget is spent: the
   * band usually needs a deeper structure or the soft tier (the living room gives up the band's depth). The plain
   * search is unchanged (its tier, its budget).
   */
  let bandFound = false;
  const runTiers = (tierList: readonly Tier[], plain: boolean): void => {
    for (const tier of tierList) {
      for (const [group, groupShare, afterFound] of groups) {
        if (afterFound && !all.length) continue;
        const share = groupShare * budgetShare;
        const before = all.length;
        const cap = tier === 0 ? STRICT_EVAL_CAP : tier === 1 ? FIRM_EVAL_CAP : tier === 2 ? WET_EVAL_CAP : EVAL_CAP;
        state = { evals: 0, builds: 0, cap: Math.ceil(Math.min(cap, budget.maxExpansionsPerContext) * share), share, deferred };
        // the loggia pass of a tier gets a budget of its own (LOGGIA_PASS_SHARE of the tier's) beside the plain search;
        // alone (loggiaOnly, or the tiers after the plain search) it takes the tier's budget
        const loState = plain ? { evals: 0, builds: 0, cap: Math.ceil(state.cap * LOGGIA_PASS_SHARE), share: share * LOGGIA_PASS_SHARE } : state;
        // level 0: coarse structures for every instance; level 1 (wider enumeration) only when nothing was found
        // level 0 then level 1 (wider enumeration), each in two rounds; stop at the first that found a layout
        const passes = (tier === 0 ? [0] : [0, 1]).flatMap((level) => (ctx.rooms >= 4 ? [0, 1] as const : [2] as const).map((round) => ({ level, round })));
        let plainFound = false;
        for (const { level, round } of passes) {
          const tried = new Set<KitchenKind>();
          for (const it of group) {
            const tw = twinOf.get(it);
            const d0 = deferred.length;
            const found = [
              ...(plain && !plainFound ? search(ctx, it, params, budget, fails, level, state, tier, round, hint, lo) : []),
              ...(lo && !bandFound ? search(ctx, it, params, budget, fails, level, loState, tier, round, hint, lo, true) : []),
            ];
            for (const c of found) {
              all.push({ it, ...c });
              // Fassung A ersetzt die Ausgangslage mit großem Abstellraum über dem Kern (Nutzer 13.12.2026: „mit kleinerem HWR und
              // größerer Küchennische“) – die Ausgangslage fällt weg, sobald A regelgerecht ist
              const pushHead = (base: Layout, x0: Inst, baseCost: number): void => { for (const { lay: hl, x } of headStores(base, x0, c.wf)) {
                const evH = evaluate(hl.placed, x, c.wf, params, ctx.rooms, tier);
                if ('ruleId' in evH) continue;
                if (tier === 3) evH.wetTier = !('ruleId' in evaluate(hl.placed, x, c.wf, params, ctx.rooms, 2, true));
                applyPriors(evH, c.wf, lo);
                if (hint && !hint.accept(toDerivation(ctx, x, c.wf, hl, evH, 0))) continue;
                all.push({ it: x, wf: c.wf, lay: hl, ev: evH });
                if (hl.key.endsWith('|kopfA')) {
                  const i = all.findIndex((q) => q.lay === base && q.it === x);
                  if (i >= 0) all.splice(i, 1);
                }
                if (hl.key.endsWith('|kopfC')) {
                  const i = all.findIndex((q) => q.lay.key === `${base.key}|kopfA` && q.it === x0);
                  if (i >= 0) all.splice(i, 1);
                }
              } };
              pushHead(c.lay, it, c.ev.cost);
              // Nutzer 28.11.2026 (Leipziger 1, B1U1): derselbe Grundriss mit Tür statt offener Nische zum Abstellraum –
              // die Instanz mit Tür (Kante d–a 'door|open') erreicht diese Zuteilung oft nicht im Budget; die Tür-Fassung
              // wird auf der gefundenen Geometrie geprüft und steht neben der offenen (prune verwirft dann 'openBay')
              const dt = doorTwin(it);
              if (dt) {
                const lay = { ...c.lay, placed: asHwr(c.lay.placed), bands: c.lay.bands.map((b) => ({ ...b, els: b.els.map((e) => ({ ...e, ...(e.tag === 'a' ? { tag: 'hwr' } : {}), ...(e.sub ? { sub: { ...e.sub, ...(e.sub.tag === 'a' ? { tag: 'hwr' } : {}) } } : {}), ...(e.stack ? { stack: e.stack.map((c) => (c.tag === 'a' ? { ...c, tag: 'hwr' } : c)) } : {}) })) })) };
                const ev = evaluate(lay.placed, dt, c.wf, params, ctx.rooms, tier);
                if (!('ruleId' in ev)) {
                  if (tier === 3) ev.wetTier = !('ruleId' in evaluate(lay.placed, dt, c.wf, params, ctx.rooms, 2, true));
                  applyPriors(ev, c.wf, lo);
                  if (!hint || hint.accept(toDerivation(ctx, dt, c.wf, lay, ev, 0))) all.push({ it: dt, wf: c.wf, lay, ev });
                  pushHead(lay, dt, ev.cost);
                  // … und bündig: der HWR so tief wie die Diele, der Überstand geht an den Tagesraum daneben
                  const flush = flushStore(lay, ev, dt);
                  if (flush) {
                    const evF = evaluate(flush.placed, dt, c.wf, params, ctx.rooms, tier);
                    if (!('ruleId' in evF)) {
                      if (tier === 3) evF.wetTier = !('ruleId' in evaluate(flush.placed, dt, c.wf, params, ctx.rooms, 2, true));
                      applyPriors(evF, c.wf, lo);
                      if (!hint || hint.accept(toDerivation(ctx, dt, c.wf, flush, evF, 0))) all.push({ it: dt, wf: c.wf, lay: flush, ev: evF });
                    }
                  }
                }
              }
              if (!tw) continue;
              const ev = evaluate(c.lay.placed, tw, c.wf, params, ctx.rooms, tier);
              if ('ruleId' in ev) continue;
              if (tier === 3) ev.wetTier = !('ruleId' in evaluate(c.lay.placed, tw, c.wf, params, ctx.rooms, 2, true));
              applyPriors(ev, c.wf, lo);
              if (hint && !hint.accept(toDerivation(ctx, tw, c.wf, c.lay, ev, 0))) continue;
              all.push({ it: tw, wf: c.wf, lay: c.lay, ev });
            }
            // die Zwillinge (Küchenform) der zurückgestellten Grundrisse mit Schlauch ebenso
            if (tw) {
              for (const d of deferred.slice(d0)) {
                const ev = evaluate(d.lay.placed, tw, d.wf, params, ctx.rooms, d.tier, true);
                if ('ruleId' in ev) continue;
                applyPriors(ev, d.wf, lo);
                if (hint && !hint.accept(toDerivation(ctx, tw, d.wf, d.lay, ev, 0))) continue;
                deferred.push({ it: tw, wf: d.wf, lay: d.lay, ev, tier: d.tier });
              }
            }
            tried.add(it.kitchenKind);
            if (tw) tried.add(tw.kitchenKind);
            // 'auto' (D4): go on until every wanted kitchen kind was searched once
            const n = all.slice(before).filter((c) => (plain && !plainFound ? !hasBand(c) : hasBand(c))).length;
            if (n >= budget.derivationsPerContext * 2 && autoKinds.every((k) => tried.has(k) || !group.some((x) => x.kitchenKind === k))) break;
          }
          // Nutzer 17.11.2026 (Streifen): ein Fund zählt erst, wenn er nicht teurer ist als der beste zurückgestellte Grundriss mit
          // Streifen dieser Stufe – sonst sucht die nächste Ebene weiter (Mickten B1 k2: Ebene 0 fand nur eine 2,45 m tiefe Diele
          // von 18 m², der Gang mit 1,75 m an der Kerbkante liegt erst in Ebene 1)
          const defMin = deferred.filter((d) => d.tier === tier).reduce((m, d) => Math.min(m, d.ev.cost), Number.POSITIVE_INFINITY);
          plainFound ||= all.slice(before).some((c) => !hasBand(c) && (streifenMildOn || c.ev.cost <= defMin));
          bandFound ||= all.slice(before).some(hasBand);
          if ((!plain || plainFound) && (!lo || bandFound)) break;
        }
      }
      if (plain || loggiaOnly) usedTier = tier;
      if (plain ? all.length > 0 : bandFound) break;
    }
  };
  runTiers(tiers, !loggiaOnly);
  if (lo && !loggiaOnly && !bandFound) runTiers(tiers.filter((t) => t > usedTier), false);
  // Nutzer 16.11.2026 (Bild 2, zum zweiten Mal gemeldet): ein Schlauch eines Aufenthaltsraums (EV-AUFENTHALT-STREIFEN) wird nicht
  // ausgeliefert, solange ein Grundriss ohne ihn besteht, der nach Kosten nicht schlechter ist – vor allen übrigen Stufen der
  // Auswahl (Bad am Schacht, Kappungen, Entwurfsflags), die sonst den Schlauch gegen den billigeren Grundriss mit Gang an der
  // Kerbkante behielten (Blockrand 70, B1U3: 6,5 gegen 13,0). Sonst gelten die Grundriss mit Schlauch der niedrigsten Stufe –
  // die bis Stufe 2 zurückgestellten (`deferred`) vor denen der Stufe 3: die strengere Stufe hält Raumgrößen, Diele und
  // Bad am Schacht (Prüfung 16.11.2026: Bench zeilen g1 b2 U2 bekam in Stufe 3 Diele 14,4 statt 12,7 m² mit kleinerem
  // Schlauch). Der Schlauch steht dann als Befund im Bericht – lieber ein Befund als ein fehlender oder schlechterer Plan
  if (!streifenMildOn) {
    const isStrip = (c: (typeof all)[number]) => c.ev.terms['livingStrip'] !== undefined || c.ev.terms['roomStrip'] !== undefined;
    const free = all.filter((c) => !isStrip(c));
    const minFree = free.length ? Math.min(...free.map((c) => c.ev.cost)) : Number.POSITIVE_INFINITY;
    const t0 = deferred.length ? (Math.min(...deferred.map((d) => d.tier)) as Tier) : null;
    const back = t0 === null ? [] : deferred.filter((d) => d.tier === t0);
    const minBack = back.length ? Math.min(...back.map((d) => d.ev.cost)) : Number.POSITIVE_INFINITY;
    const strips = all.filter(isStrip);
    const minStrip = Math.min(minBack, ...strips.map((c) => c.ev.cost));
    if (free.length && minFree <= minStrip) {
      for (let i = all.length - 1; i >= 0; i--) if (isStrip(all[i] as (typeof all)[number])) all.splice(i, 1);
    } else if (back.length && t0 !== null) {
      // die zurückgestellten statt der Schläuche der Stufe 3; die teureren Grundrisse ohne Schlauch bleiben als Alternativen
      // (die Geschossauswahl wägt). Zurückgestellte haben die Prüfung der Stufe 2 bestanden (Bad am Schacht: wetTier)
      all.length = 0;
      all.push(...free, ...back.map((d) => ({ it: d.it, wf: d.wf, lay: d.lay, ev: { ...d.ev, wetTier: true } })));
      if (!free.length) usedTier = t0;
    }
    // Leipziger 1 B2U1: die Grundrisse ohne den 1,13-m-Zimmerschlauch kosten 11 mehr und überschreiten im Detail die harte
    // Höchstfläche des Zimmers – das Geschoss behält den Schlauch als Befund
  }
  if (usedTier === 3 && all.some((c) => c.ev.wetTier)) {
    for (let i = all.length - 1; i >= 0; i--) if (!(all[i] as (typeof all)[number]).ev.wetTier) all.splice(i, 1);
    usedTier = 2;
  }
  const relaxed = usedTier >= 2;
  if (debug) debug.set(`STAT|evals=${state.evals} builds=${state.builds} relaxed=${relaxed}`, 0);
  // D5 "Bad am Schacht": no longer a lexicographic drop (integration round 1 had one) – the cost 'wetNotAtShaft' weighs
  // against the other costs (Nutzer 03.11.2026)
  // Phase C: storage / HWR / Diele above their caps and bedrooms above 1,4 × target only when no layout avoids them
  // Fixer 2 (Phase C): design flags (Diele vs Wohnen, room hierarchy, wet rooms on the day facade, HWR) – rule by
  // rule, a flagged layout goes whenever one without the flag remains
  // RFC 017 § 11 Loggiaband: the layouts with a band and those without are pruned as two groups – the band usually
  // comes from the soft tier and would lose every lexicographic step against the plain layouts (measured 10,15 × 15,3 m:
  // 19 band layouts, none left); the floor ranking weighs its flaws (costs, Bad am Schacht in finalCmp, deviations)
  const prune = (xs: readonly (typeof all)[number][]): (typeof all)[number][] => {
    let out = [...xs];
    // Nutzer 17.12.2026 (Neustadt: „Sie sollte das Bad nicht im Schlafzimmer haben sondern an der Stelle des HWR“): ein Bad aus der
    // Ecke eines Schlafraums fällt vor allen Kappen weg, sobald der Slot einen Grundriss ohne hat (engine/design.ts badKerbe)
    const noKerbe = out.filter((c) => c.ev.terms[`${FX2}badKerbe`] === undefined);
    if (noKerbe.length && noKerbe.length < out.length) out = noKerbe;
    // … ebenso ein HWR aus der Ecke eines Schlafraums: er gehört ans Flurende (Nutzer 18.12.2026, Neustadt Abschnitt 2)
    const noHwrK = out.filter((c) => c.ev.terms[`${FX2}hwrKerbe`] === undefined);
    if (noHwrK.length && noHwrK.length < out.length) out = noHwrK;
    // Nutzer 28.11.2026 (Leipziger 1, B1U1: „Die Dielennische sollte keine Dielennische mehr sein, sondern ein
    // Hauswirtschaftsraum“): eine offene Dielennische (Abstellraum ohne Tür über den Nischengrenzen) fällt weg, wenn der
    // Slot einen Grundriss ohne sie hat – vor capOver, denn dort teilt sie sich die Stufe mit Diele-/Zimmerkappen und
    // überlebte, sobald jeder Grundriss irgendeine Kappe reißt
    const closedStore = out.filter((c) => c.ev.terms['openBay'] === undefined);
    if (closedStore.length && closedStore.length < out.length) out = closedStore;
    if (out.some((c) => c.ev.terms['capOver'] === undefined) && out.some((c) => c.ev.terms['capOver'] !== undefined)) out = out.filter((c) => c.ev.terms['capOver'] === undefined);
    const keep = new Set(dropFlagged(out, (c) => c.ev.terms));
    out = out.filter((c) => keep.has(c));
    // Planungshinweis Tagzone (Dok. 69 §16 R3/R4): ein Grundriss mit Schlaf-/Nebenraum an der Zonenfassade fällt weg, wenn einer ohne bleibt
    const clean = out.filter((c) => c.ev.terms[ZONE_NIGHT_TERM] === undefined);
    if (clean.length) out = clean;
    // … danach die eigene Küche in der Zone (R6: Küche an der Kernseite des Wohnraums, nie in der Polygonecke)
    const kClean = out.filter((c) => c.ev.terms[ZONE_KITCHEN_TERM] === undefined);
    return kClean.length ? kClean : out;
  };
  const pruned = lo ? [...prune(all.filter(hasBand)), ...prune(all.filter((c) => !hasBand(c)))] : prune(all);
  all.length = 0;
  all.push(...pruned);
  all.sort((a, b) => a.ev.cost - b.ev.cost || (a.lay.key < b.lay.key ? -1 : a.lay.key > b.lay.key ? 1 : 0) || (a.it.inst.id < b.it.inst.id ? -1 : 1));
  const out: UnitDerivation[] = [];
  const seen = new Set<string>();
  // D4 'auto': the best layout of each kitchen kind first (the variant ranking chooses), then by cost
  const firsts = autoKinds.map((k) => all.find((c) => c.it.kitchenKind === k)).filter((c) => c !== undefined);
  // RFC 017 § 11: with the loggia wanted the best layout with a Loggiaband and the best without both stay, ahead of
  // the kitchen kinds (the floor may still refuse the loggia one – as the MITTE rule of the pattern derivation)
  const bandFirsts = lo ? [all.find(hasBand), all.find((x) => !hasBand(x))].filter((c) => c !== undefined) : [];
  for (const c of bandFirsts) if (!firsts.includes(c)) firsts.unshift(c);
  const pick = [...firsts, ...all.filter((c) => !firsts.includes(c))];
  const chosen: typeof all = [];
  for (const c of pick) {
    if (chosen.length >= Math.max(1, budget.derivationsPerContext)) break;
    const k = `${c.it.kitchenKind}|${JSON.stringify(toDerivation(ctx, c.it, c.wf, c.lay, c.ev, 0).rooms)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    chosen.push(c);
  }
  // derivations best first (the kitchen kinds kept above stay in the set)
  for (const c of all.filter((x) => chosen.includes(x))) {
    const d = toDerivation(ctx, c.it, c.wf, c.lay, c.ev, out.length);
    if (relaxed) d.trace.push(trace('fallback', 'SEARCH_RELAXED', 'Zonen-Suche: keine Lösung innerhalb der Raumgrößen-/Proportionsgrenzen – gelockerte Suche (Abweichungen als Kosten)', ['architektur-generator §4.12', 'B-02']));
    if (lo) {
      // the trigger is part of the explanation of every zone layout of the slot (RFC 017 § 11, as the patterns)
      d.trace.unshift(trace('derive', 'LOGGIA_TRIGGER', `Loggia untersucht: ${lo.why}; Grundrisse ohne Loggia +${lo.penalty.toFixed(2).replace('.', ',')}`, ['RFC 017', 'B-10']));
      const lg = c.ev.pieces.get(LOGGIA_TAG)?.[0];
      if (lg) d.trace.push(trace('derive', 'LOGGIA_BAND', `Loggiaband ${fmtM(lg.y1 - lg.y0)} tief, ${fmtM(lg.x1 - lg.x0)} lang vor dem Wohnraum an der Tagfassade (ES-TD07)`, ['RFC 017 § 11', 'ES-TD07', 'B-10']));
    }
    out.push(d);
  }
  const rejections: Rejection[] = [];
  if (!out.length) {
    const top = [...fails].filter(([k]) => !k.startsWith('EX|') && !k.startsWith('SKIP|')).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3);
    for (const [k, n] of top) {
      const [ruleId, msg] = k.split('|') as [string, string];
      rejections.push(rejection('fallback', `ZONES:${ctx.unitType}`, ruleId, `Zonen-Suche verworfen: ${msg}`, { count: n }));
    }
    if (!top.length) rejections.push(rejection('fallback', `ZONES:${ctx.unitType}`, 'C-H1', `Zonen-Suche ohne passende Zonenform (${insts.length} Instanzen)`));
    // Phase C: one summary per slot – field size, rooms and the dominant reasons (allocation and evaluation), so the
    // report shows WHY a slot got no layout of this type (e.g. 4 Zi in an L-slot with the entrance at the notch)
    const W = f0.box.x1 - f0.box.x0;
    const D = f0.box.y1 - f0.box.y0;
    const reasons = [...fails].filter(([k]) => !k.startsWith('EX|')).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3)
      .map(([k, n]) => `${k.replace('SKIP|', '').replace('|', ': ')} (${n}×)`);
    rejections.push(rejection('fallback', `ZONES:${ctx.unitType}:${ctx.cacheKey}`, 'ZONES-SLOT',
      `Zonen-Suche ${ctx.unitType} ohne Grundriss im Feld ${fmtM(W)} × ${fmtM(D)}${f0.voids.length ? ` (${f0.voids.length} Kerbe/Schacht)` : ''} – Hauptgründe: ${reasons.join('; ') || 'keine Zonenform'}`,
      { measured: state.evals }));
  }
  return { derivations: out, rejections };
}
