/**
 * Slot layout of a skeleton (internal to gen/floor): the ordered sequence of slot specifications along every arm
 * whose free walls the Segment-DP (S4) chooses. Geometry rules per typology (arm frame: u along, v across, the core
 * stands on the `side` long side, CB = core band, NB = the rest of the depth):
 *
 *  Z2  core [a,b], Hinterzone split s ∈ {a, (a+b)/2, b}:
 *        left  slot (xl, s) = [xl,a]×D ∪ [a,s]×NB          right slot (s, xr) = [b,xr]×D ∪ [s,b]×NB
 *  Z3  left (xl, m0) = [xl,m0]×D ∪ [m0,a]×CB · middle (m0, m1) = [m0,m1]×NB (einseitig) · right (m1, xr) = [m1,xr]×D ∪ [b,m1]×CB
 *  Z4  (RFC 018 §4) as Z3, the middle zone split into two single-aspect units (m0, s), (s, m1) that both enter at the back
 *      edge of the landing; flaps ≤ Z4_FLAP_MAX_MM
 *  MG  Giebelspänner (RFC 022): core on the north side, corridor CR in the depth middle ([g0, g1], below the north band
 *      NB ≥ MG_NORTH_MIN_MM, joined to a shallower core by a connector); north corner units [u0,a]×NB and [b,u1]×NB
 *      (fixed rects), south band SB split into a corner unit at each gable (the rectangle [u0,g0]×(SB ∪ CR) resp.
 *      [g1,u1]×(SB ∪ CR): its party wall runs straight on to the north band, the corridor ends there) and m single-aspect
 *      units between (m from the skeleton key), all entered from the corridor
 *  LG  unit band = depth minus gallery; slot (xl, xr) = [xl,xr]×band minus stair footprints; forced wall s per core
 *  PT  four quadrants around the central landing (fixed geometry)
 *  EK  Eckkern in the joint of an L (RFC 018 §4): corner unit beyond the landing (fixed), first unit of each arm at the
 *      landing (one through the strip beside the core), the arm continues with its own cores
 *
 * Every slot must touch a landing/gallery with ≥ entrance door + 2 reveals (C-H1, A-03); every rect piece ≥ 1,25 m.
 */
import {
  GRID_MM,
  type CirculationSpace, type CorePlacement, type Id, type Mm, type PlateContext, type ProfileView, type Rect, type Segment,
  type Skeleton, type SlotKind, type Typology,
} from '@/model';
import { ceilTo, cmpStr, floorTo } from '@/core';
import { applyD4Rect, minSide, rect } from '@/geom';
import {
  armRect, effectiveArm, entryMin, galleryWidth, longestContact, minUnitWidth, rectInArm, subtractRects,
  type ArmFrame, type ArmSide,
} from './util';

/** Smallest rect piece of a slot (annex, flap) [ANNAHME BKG-H]. */
export const MIN_PIECE_MM = 1250;
/** Max. flap of the outer Dreispänner units beside the core (keeps the middle unit ≤ ≈ 10 m wide) [ANNAHME]. */
export const Z3_FLAP_MAX_MM = 3750;
/** Vierspänner: max. flap of the end units beside the core (the two middle units share the landing; RFC 018 §4) [ANNAHME]. */
export const Z4_FLAP_MAX_MM = 5500;
/** Widest first Laubengang unit beside the Eckkern (with the strip under the core; durchgesteckte 2 Zi need ≈ 6,5 m) [ANNAHME]. */
export const LG_STRIP_UNIT_MAX_MM = 8000;
/** Wall raster for repeated Laubengang slots (axis grid 0,625 m, architektur-generator §2). */
export const LG_WALL_GRID_MM = 625;

export type SlotRole = 'Z2L' | 'Z2R' | 'Z3L' | 'Z3M' | 'Z3R' | 'Z4L' | 'Z4M' | 'Z4R' | 'MGN' | 'MGS' | 'MGM' | 'LG' | 'LGM' | 'LGE' | 'LGK' | 'LGC' | 'PT' | 'EK';

/** Giebelspänner (RFC 022): corridor width (notwendiger Flur, rules.json Mittelgang corridorWidth 1,5 m) [ANNAHME BKG-H]. */
export const MG_CORRIDOR_MM = 1500;
/** Giebelspänner: least corridor-end distance from the gable for the Vorbemessung (the corridor ends at the party wall of
 *  the south corner unit, which takes the corridor band beyond) [ANNAHME]. */
export const MG_GANG_END_MM = 5000;
/** Giebelspänner: least depth of the south band (units with rooms along the south facade) [ANNAHME]. */
export const MG_SOUTH_MIN_MM = 6000;
/** Giebelspänner: least depth of the north band (a shallower core is joined to the corridor by a short connector) [ANNAHME]. */
export const MG_NORTH_MIN_MM = 6000;
/** Giebelspänner: entrance window on the corridor, at the end nearer the core [ANNAHME BKG-H]. */
export const MG_ENTRY_MAX_MM = 2000;
/** Giebelspänner: entrance window of the single-aspect south units (Nutzer 05.11.2026, Abstellraum neben der Diele) [ANNAHME] */
export const MG_ENTRY_MAX_MID_MM = 4000;
/** Giebelspänner: deepest core (a deeper one, e.g. lift opposite the stair, makes the north units too deep) [ANNAHME]. */
export const MG_CORE_MAX_DEPTH_MM = 7000;

export interface SlotSpec {
  role: SlotRole;
  kind: SlotKind;
  armId: Id | null;
  coreId: Id | null;
  typology: Typology;
  /** min/max of xr − xl (0/∞ for fixed geometry) */
  minW: Mm;
  maxW: Mm;
  /** LOCAL rects of the slot for walls (xl, xr), null if invalid */
  geometry: (xl: Mm, xr: Mm) => Rect[] | null;
  /** right wall is a party wall on the axis raster (cost term) */
  axisWall: boolean;
  /** depth used to convert widths to areas (unit band depth) */
  depth: Mm;
  /** entrance from this kind of circulation where it touches the slot with ≥ entryMin (else the longest contact) */
  entryFrom?: CirculationSpace['kind'];
  /** RFC 022: longest entrance interval, kept at the end nearer the core (a door free to wander along a 9-m corridor
   *  contact left a Diele running past the last door) */
  entryMax?: Mm;
  /** RFC 022 (Nutzerskizze 04.11.2026): entrance at the end face of the corridor (Giebelspänner south corner units) */
  entryEnd?: boolean;
  /** RFC 024 § 6 Nr. 3: u-range of the core a 'LGC' slot wraps (the slot contains it, one column beside it) */
  coreSpan?: [Mm, Mm];
}

export type Step =
  | { type: 'one'; spec: SlotSpec; walls: Mm[]; start?: Mm }
  | { type: 'repeat'; spec: SlotSpec; inner: Mm[]; end: Mm; max: number; start?: Mm; /** RFC 023: alternative end walls (L-shaped end slot) */ ends?: Mm[] };

export interface CoreInfo {
  placement: CorePlacement;
  armId: Id | null;
  side: ArmSide | null;
  a: Mm;
  b: Mm;
  /** core depth across the arm (v extent) */
  dc: Mm;
  landing: Rect;
  /** core footprint without the landing (stair + lift + walls), LOCAL */
  solid: Rect[];
}

export interface FloorLayout {
  steps: Step[];
  circulation: CirculationSpace[];
  cores: CoreInfo[];
  frames: ArmFrame[];
  entryMin: Mm;
}

const gridRange = (lo: Mm, hi: Mm, step: Mm = GRID_MM): Mm[] => {
  const out: Mm[] = [];
  for (let x = ceilTo(lo, step); x <= hi; x += step) out.push(x);
  return out;
};

function pieceOk(rs: Rect[]): boolean {
  return rs.every((r) => minSide(r) >= MIN_PIECE_MM);
}

/** RFC 023: width of night + day column of the Laubengang-tief end unit (LG-4Zi-TIEF-ENDE-b, 6,5–7,125 m). */
export const LG_END_BODY_MM: readonly Mm[] = [6500, 6625, 6750, 6875, 7000, 7125];
/** RFC 024 § 6 Nr. 3: width beside an inner core – the Diele (2,5–2,75 m, Skizze: Aufzug in der Dielenachse; Wohnküche ≥ 20 m²,
 *  LG-2Zi-TIEF-KERN-b) or a whole day column (3,5–4,75 m, LG-2Zi-TIEF-KERN-a). */
export const LG_CORE_DAY_COL_MM: readonly Mm[] = [2500, 2625, 2750, 3500, 3750, 4000, 4250, 4500, 4750];
/** RFC 023: axis width range of the 2-Zi middle units of the deep Laubengang (LG-2Zi-TIEF-c: 3,125 + 3,375 … 3,375 + 3,75). */
export const LG_DEEP_MID_MIN_MM: Mm = 6500;
export const LG_DEEP_MID_MAX_MM: Mm = 7125;
/** RFC 023 § 7 Nr. 1: axis width range of the 3-Zi middle units (LG-3Zi-TIEF-a: night + day + Zimmer column). */
export const LG_DEEP_MID3_MIN_MM: Mm = 8875;
export const LG_DEEP_MID3_MAX_MM: Mm = 9875;
/** RFC 023 § 6a: largest depth of the unit band (inner faces) for 3-Zi middle widths (= ctx.depth of LG-3Zi-TIEF-a, ≤ 13,75 m). */
const LG_DEEP_MID3_MAX_DEPTH_MM: Mm = 13750;
/** Nutzer 06.11.2026: 4-Zi-Mitte (LG-4Zi-TIEF-MITTE-a: night + day + Zimmer column, 9,25–10,5 m). */
export const LG_DEEP_MID4_MIN_MM: Mm = 9250;
export const LG_DEEP_MID4_MAX_MM: Mm = 10500;
/** Unit type a deep-Laubengang middle slot of width `w` admits (2 Zi or 3 Zi by the column widths, nothing between). */
export function lgDeepMidTypeOk(type: string, w: Mm): boolean {
  if (type === '2Zi') return w >= LG_DEEP_MID_MIN_MM && w <= LG_DEEP_MID_MAX_MM;
  if (type === '3Zi') return w >= LG_DEEP_MID3_MIN_MM && w <= LG_DEEP_MID3_MAX_MM;
  if (type === '4Zi') return w >= LG_DEEP_MID4_MIN_MM && w <= LG_DEEP_MID4_MAX_MM;
  return false;
}
/** RFC 023: wall grid of the deep Laubengang (the 2-Zi pattern needs 6,375–7,125 m; 0,625 m would leave only 6,875). */
const LG_DEEP_WALL_GRID_MM = 125;

/**
 * RFC 023 (Laubengang tief, stair tower in front of the gallery): the unit band is a clean rectangle; walls on the 125-mm
 * grid. An end unit (gallery shortened at `endLo` / `endHi`) is an L: the gable column over the full depth plus night
 * and day column under the gallery (left wall from LG_END_BODY_MM).
 */
function deepGallerySteps(f: ArmFrame, spec0: SlotSpec, UB: [Mm, Mm], endLo: Mm | null, endHi: Mm | null, gableV: { lo: [Mm, Mm]; hi: [Mm, Mm] } | null = null, innerCores: readonly CoreInfo[] = [], coreSides: readonly Mm[] = LG_CORE_DAY_COL_MM): Step[] {
  const gv = gableV ?? { lo: [f.v0, f.v1] as [Mm, Mm], hi: [f.v0, f.v1] as [Mm, Mm] };
  const steps: Step[] = [];
  // middle units: night column + day column of the sketch (LG-2Zi-TIEF-c), with a Zimmer column the 3 Zi (LG-3Zi-TIEF-a)
  // – the DP must not cut 5-m slots that no Laubengang-tief layout fits (it aimed at the 2-Zi prior band, 05.11.2026:
  // 5,0–5,6 m); widths between the two bands are refused per type in the DP (lgDeepMidTypeOk)
  // 3-Zi widths only where the unit depth fits LG-3Zi-TIEF-a (band depth = ctx.depth ≤ 13,75 m): on deeper arms
  // they only fed the fallback search (36 × 16 m: 31 → 112 s without any variant, measured 05.11.2026)
  const mid3 = UB[1] - UB[0] <= LG_DEEP_MID3_MAX_DEPTH_MM;
  const spec: SlotSpec = { ...spec0, role: 'LGM', minW: LG_DEEP_MID_MIN_MM, maxW: mid3 ? LG_DEEP_MID4_MAX_MM : LG_DEEP_MID_MAX_MM };
  const endL = (lo: boolean): SlotSpec => ({
    // RFC 024 § 6 Nr. 2: end unit around an end core (3 Zi, LG-3Zi-TIEF-ENDE-K) – own role
    ...spec, role: gableV ? 'LGK' : 'LGE', kind: 'L', depth: f.v1 - f.v0, maxW: 12000,
    geometry: (xl, xr) => {
      const rs = lo
        ? [armRect(f, xl, endLo as Mm, gv.lo[0], gv.lo[1]), armRect(f, endLo as Mm, xr, UB[0], UB[1])]
        : [armRect(f, xl, endHi as Mm, UB[0], UB[1]), armRect(f, endHi as Mm, xr, gv.hi[0], gv.hi[1])];
      return pieceOk(rs) ? rs : null;
    },
  });
  if (endLo !== null) steps.push({ type: 'one', spec: endL(true), walls: LG_END_BODY_MM.map((w) => endLo + w), start: f.u0 });
  const hiEnds = endHi !== null ? LG_END_BODY_MM.map((w) => endHi - w) : [f.u1];
  const lo0 = endLo ?? f.u0;
  // RFC 024 § 6 Nr. 3 (Skizze 06.11.2026: „Treppe in den Baukörper integriert, gekoppelt mit dem Aufzug in der Mitte“):
  // a core inside the band is wrapped by one unit (LG-2Zi-TIEF-KERN-a): the column over the core plus a day column
  // beside it; the units before and after it are ordinary middle units
  let from = lo0;
  let first = endLo === null;
  for (const c of [...innerCores].sort((x, y) => x.a - y.a)) {
    const ends = [c.a, ...coreSides.map((w) => c.a - w)].filter((e) => e - from >= spec.minW || e === from);
    const cs: SlotSpec = { ...spec, role: 'LGC', kind: 'L', coreId: c.placement.id, coreSpan: [c.a, c.b], minW: c.b - c.a + Math.min(...coreSides), maxW: c.b - c.a + Math.max(...coreSides) };
    const real = ends.filter((e) => e > from);
    if (real.length) {
      steps.push({ type: 'repeat', spec, inner: gridRange(from + spec.minW, Math.max(...real) - spec.minW, LG_DEEP_WALL_GRID_MM), end: Math.max(...real), ends: real, max: 12, ...(first ? { start: from } : {}) });
      first = false;
    }
    steps.push({ type: 'one', spec: cs, walls: [c.b, ...coreSides.map((w) => c.b + w)], ...(first ? { start: from } : {}) });
    first = false;
    from = c.b;
  }
  const inner = gridRange(from + spec.minW, Math.max(...hiEnds) - spec.minW, LG_DEEP_WALL_GRID_MM);
  steps.push({ type: 'repeat', spec, inner, end: Math.max(...hiEnds), ends: hiEnds, max: 12, ...(first ? { start: f.u0 } : {}) });
  if (endHi !== null) steps.push({ type: 'one', spec: endL(false), walls: [f.u1] });
  return steps;
}

/** Core footprint minus landing as rects (LOCAL). */
export function coreSolid(c: CorePlacement): Rect[] {
  return subtractRects(c.rect, [c.landing]);
}

function coreInfo(c: CorePlacement, frames: ArmFrame[]): CoreInfo {
  const f = frames.find((x) => x.id === c.armId) ?? null;
  if (!f) return { placement: c, armId: c.armId, side: null, a: 0, b: 0, dc: 0, landing: c.landing, solid: coreSolid(c) };
  const r = rectInArm(f, c.rect);
  // RFC 023: a stair tower in front of the gallery reaches beyond the arm (outside the outline)
  const side: ArmSide = r.v1 >= f.v1 ? 'hi' : 'lo';
  return { placement: c, armId: c.armId, side, a: r.u0, b: r.u1, dc: r.v1 - r.v0, landing: c.landing, solid: coreSolid(c) };
}

/** Arm frames of a skeleton (effective arms incl. merged joints), sorted by id. */
export function skeletonFrames(sk: Skeleton, plate: PlateContext): ArmFrame[] {
  return Object.keys(sk.typologyByArm)
    .sort(cmpStr)
    .filter((id) => id !== 'point')
    .map((id) => effectiveArm(plate, id).frame);
}

/** Builds the DP step sequence for a skeleton. */
export function buildLayout(sk: Skeleton, plate: PlateContext, P: ProfileView): FloorLayout {
  const frames = skeletonFrames(sk, plate);
  const cores = sk.cores.map((c) => coreInfo(c, frames));
  const eMin = entryMin(P);
  const minW = minUnitWidth(P);
  const steps: Step[] = [];

  if (sk.typologyByArm['point'] === 'Punkthaus') {
    steps.push(...punkthausSteps(sk, plate, cores));
    return { steps, circulation: sk.circulation, cores, frames, entryMin: eMin };
  }

  const eks = cornerPartsAll(plate, cores, sk.circulation);
  for (const ek of eks) {
    steps.push({
      type: 'one', walls: [1], start: 0,
      spec: {
        role: 'EK', kind: 'corner', armId: null, coreId: ek.core.placement.id, typology: 'Punkthaus', minW: 0, maxW: Infinity, axisWall: false,
        depth: Math.min(...ek.corner.map((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0))),
        geometry: () => (pieceOk(ek.corner) ? [...ek.corner] : null),
      },
    });
  }

  for (const f of frames) {
    const typology = sk.typologyByArm[f.id] as Typology;
    const before = steps.length;
    // a core beyond the arm (Außentreppe at the gable, RFC 018 §4.6) holds no slot walls
    const armCores = cores.filter((c) => c.armId === f.id && c.a >= f.u0 && c.b <= f.u1).sort((x, y) => x.a - y.a);
    // the Eckkern whose strip borders this arm at its low end (L: the only one)
    const ek = eks.length === 1 ? eks[0] : eks.find((e) => {
      if (!e.strip) return false;
      const su = rectInArm(f, e.strip);
      return su.u1 === f.u0 && su.v0 >= f.v0 && su.v1 <= f.v1;
    });
    // Skizze U-Block: an arm without a core between two Eckkerne – first unit from the Eckkern at the low end, last unit
    // from the one at the high end (each with the joint strip that borders the arm)
    if (!armCores.length && eks.length >= 2) {
      const at = (e: CornerParts, end: 'lo' | 'hi') => {
        const ju = rectInArm(f, e.joint);
        if (ju.v1 <= f.v0 || ju.v0 >= f.v1) return false;
        return end === 'lo' ? ju.u1 === f.u0 : ju.u0 === f.u1;
      };
      const lo = eks.find((e) => at(e, 'lo'));
      const hi = eks.find((e) => at(e, 'hi'));
      if (lo && hi) {
        steps.push(...betweenCornerSteps(f, typology, lo, hi, minW));
        continue;
      }
    }
    const jointIds = f.id.split('+').slice(1);
    const jointRects = jointIds.map((j) => plate.joints.find((x) => x.id === j)?.rect).filter((r): r is Rect => !!r);
    const D = f.v1 - f.v0;
    if (typology === 'Zweispaenner' || typology === 'Dreispaenner') {
      const hasJoint = jointRects.length > 0;
      for (let k = 0; k < armCores.length; k++) {
        const c = armCores[k] as CoreInfo;
        const next = armCores[k + 1];
        const CB: [Mm, Mm] = c.side === 'hi' ? [f.v1 - c.dc, f.v1] : [f.v0, f.v0 + c.dc];
        const NB: [Mm, Mm] = c.side === 'hi' ? [f.v0, f.v1 - c.dc] : [f.v0 + c.dc, f.v1];
        const base = { armId: f.id, coreId: c.placement.id, typology, depth: D, axisWall: true };
        const isFirst = k === 0;
        const isLast = !next;
        const lKind: SlotKind = isFirst && hasJoint ? 'corner' : 'dual';
        const rKind: SlotKind = isLast && hasJoint ? 'corner' : 'dual';
        if (typology === 'Zweispaenner') {
          const rule = sk.behindCore[c.placement.id] ?? 'splitBoth';
          const s = rule === 'toLeft' ? c.b : rule === 'toRight' ? c.a : floorTo(Math.round((c.a + c.b) / 2));
          const left: SlotSpec = {
            ...base, role: 'Z2L', kind: lKind, minW, maxW: Infinity,
            geometry: (xl, xr) => {
              if (c.a - xl < MIN_PIECE_MM) return null;
              const rs = [armRect(f, xl, c.a, f.v0, f.v1)];
              if (xr > c.a) rs.push(armRect(f, c.a, xr, NB[0], NB[1]));
              return pieceOk(rs) ? rs : null;
            },
          };
          const right: SlotSpec = {
            ...base, role: 'Z2R', kind: rKind, minW, maxW: Infinity, axisWall: !isLast,
            geometry: (xl, xr) => {
              if (xr - c.b < MIN_PIECE_MM) return null;
              const rs = [armRect(f, c.b, xr, f.v0, f.v1)];
              if (xl < c.b) rs.push(armRect(f, xl, c.b, NB[0], NB[1]));
              return pieceOk(rs) ? rs : null;
            },
          };
          steps.push({ type: 'one', spec: left, walls: [s], ...(isFirst ? { start: f.u0 } : {}) });
          const rWalls = isLast ? [f.u1] : gridRange(c.b + MIN_PIECE_MM, (next as CoreInfo).a - MIN_PIECE_MM);
          steps.push({ type: 'one', spec: right, walls: rWalls });
        } else {
          const left: SlotSpec = {
            ...base, role: 'Z3L', kind: lKind, minW, maxW: Infinity,
            geometry: (xl, xr) => {
              const rs = [armRect(f, xl, xr, f.v0, f.v1)];
              if (xr < c.a) rs.push(armRect(f, xr, c.a, CB[0], CB[1]));
              return pieceOk(rs) ? rs : null;
            },
          };
          const mid: SlotSpec = {
            ...base, role: 'Z3M', kind: 'single', minW, maxW: Infinity, depth: NB[1] - NB[0],
            geometry: (xl, xr) => {
              const rs = [armRect(f, xl, xr, NB[0], NB[1])];
              return pieceOk(rs) ? rs : null;
            },
          };
          const right: SlotSpec = {
            ...base, role: 'Z3R', kind: rKind, minW, maxW: Infinity, axisWall: !isLast,
            geometry: (xl, xr) => {
              const rs = [armRect(f, xl, xr, f.v0, f.v1)];
              if (xl > c.b) rs.push(armRect(f, c.b, xl, CB[0], CB[1]));
              return pieceOk(rs) ? rs : null;
            },
          };
          const m0s = [...gridRange(c.a - Z3_FLAP_MAX_MM, c.a - MIN_PIECE_MM), c.a];
          const m1s = [c.b, ...gridRange(c.b + MIN_PIECE_MM, c.b + Z3_FLAP_MAX_MM)];
          steps.push({ type: 'one', spec: left, walls: m0s, ...(isFirst ? { start: f.u0 } : {}) });
          steps.push({ type: 'one', spec: mid, walls: m1s });
          const rWalls = isLast ? [f.u1] : gridRange(c.b + MIN_PIECE_MM, (next as CoreInfo).a - MIN_PIECE_MM);
          steps.push({ type: 'one', spec: right, walls: rWalls });
        }
      }
    } else if (typology === 'Vierspaenner') {
      // RFC 018 §4: a Dreispänner whose middle zone holds two single-aspect units, both entering at the back edge of the
      // landing (landing ≥ 2 entrance doors wide); the end units are the Dreispänner ends (full depth + flap beside the
      // core, entrance at the landing side)
      const hasJoint = jointRects.length > 0;
      for (let k = 0; k < armCores.length; k++) {
        const c = armCores[k] as CoreInfo;
        const next = armCores[k + 1];
        const CB: [Mm, Mm] = c.side === 'hi' ? [f.v1 - c.dc, f.v1] : [f.v0, f.v0 + c.dc];
        const NB: [Mm, Mm] = c.side === 'hi' ? [f.v0, f.v1 - c.dc] : [f.v0 + c.dc, f.v1];
        const base = { armId: f.id, coreId: c.placement.id, typology, depth: D, axisWall: true };
        const isFirst = k === 0;
        const isLast = !next;
        const lKind: SlotKind = isFirst && hasJoint ? 'corner' : 'dual';
        const rKind: SlotKind = isLast && hasJoint ? 'corner' : 'dual';
        const onLanding = (xl: Mm, xr: Mm) => Math.min(xr, c.b) - Math.max(xl, c.a) >= eMin;
        const left: SlotSpec = {
          ...base, role: 'Z4L', kind: lKind, minW, maxW: Infinity,
          geometry: (xl, xr) => {
            const rs = [armRect(f, xl, xr, f.v0, f.v1)];
            if (xr < c.a) rs.push(armRect(f, xr, c.a, CB[0], CB[1]));
            return pieceOk(rs) ? rs : null;
          },
        };
        const mid: SlotSpec = {
          ...base, role: 'Z4M', kind: 'single', minW, maxW: Infinity, depth: NB[1] - NB[0],
          geometry: (xl, xr) => {
            if (!onLanding(xl, xr)) return null;
            const rs = [armRect(f, xl, xr, NB[0], NB[1])];
            return pieceOk(rs) ? rs : null;
          },
        };
        const right: SlotSpec = {
          ...base, role: 'Z4R', kind: rKind, minW, maxW: Infinity, axisWall: !isLast,
          geometry: (xl, xr) => {
            const rs = [armRect(f, xl, xr, f.v0, f.v1)];
            if (xl > c.b) rs.push(armRect(f, c.b, xl, CB[0], CB[1]));
            return pieceOk(rs) ? rs : null;
          },
        };
        const m0s = [...gridRange(c.a - Z4_FLAP_MAX_MM, c.a - MIN_PIECE_MM), c.a];
        const ss = gridRange(c.a + eMin, c.b - eMin);
        const m1s = [c.b, ...gridRange(c.b + MIN_PIECE_MM, c.b + Z4_FLAP_MAX_MM)];
        steps.push({ type: 'one', spec: left, walls: m0s, ...(isFirst ? { start: f.u0 } : {}) });
        steps.push({ type: 'one', spec: mid, walls: ss });
        steps.push({ type: 'one', spec: mid, walls: m1s });
        const rWalls = isLast ? [f.u1] : gridRange(c.b + MIN_PIECE_MM, (next as CoreInfo).a - MIN_PIECE_MM);
        steps.push({ type: 'one', spec: right, walls: rWalls });
      }
    } else if (typology === 'Mittelgang') {
      steps.push(...giebelSteps(sk, f, armCores, minW, eMin));
    } else if (typology === 'Laubengang') {
      const gw = galleryWidth(P);
      // a Laubengang fed by the Eckkern has no core of its own: its side is that of the gallery
      const gals = sk.circulation.filter((c) => c.kind === 'GALLERY' && rectInArm(f, c.rect).u1 > f.u0 && rectInArm(f, c.rect).u0 < f.u1 && rectInArm(f, c.rect).v0 >= f.v0 && rectInArm(f, c.rect).v1 <= f.v1);
      const gal = gals[0];
      const side = armCores[0]?.side ?? (gal && rectInArm(f, gal.rect).v1 === f.v1 ? 'hi' : gal ? 'lo' : 'hi');
      const UB: [Mm, Mm] = side === 'hi' ? [f.v0, f.v1 - gw] : [f.v0 + gw, f.v1];
      const solids = armCores.flatMap((c) => c.solid);
      const spec: SlotSpec = {
        role: 'LG', kind: 'dual', armId: f.id, coreId: null, typology, minW, maxW: 4 * minW, axisWall: true, depth: UB[1] - UB[0],
        geometry: (xl, xr) => {
          const rs = subtractRects(armRect(f, xl, xr, UB[0], UB[1]), solids);
          return rs.length && pieceOk(rs) ? rs : null;
        },
      };
      const forced = armCores.map((c) => {
        const rule = sk.behindCore[c.placement.id] ?? 'splitBoth';
        return rule === 'toLeft' ? c.b : rule === 'toRight' ? c.a : floorTo(Math.round((c.a + c.b) / 2));
      });
      // Laubengang ab Eckkern, shortened (Nutzer 03.11.2026): the last unit beyond the gallery end takes the full depth
      // and enters at the end face of the gallery. RFC 023 (Laubengang tief): the same for galleries with cores of
      // their own (skeleton galleryRange) – the gallery pieces (strip minus landings) span [u0, u1]; an end beyond
      // the range counts only where no core stands in it
      const gu = gals.length ? { u0: Math.min(...gals.map((g) => rectInArm(f, g.rect).u0)), u1: Math.max(...gals.map((g) => rectInArm(f, g.rect).u1)) } : null;
      const endLo = gu && gu.u0 > f.u0 && !armCores.some((c) => c.a < gu.u0) ? gu.u0 : null;
      const endHi = gu && gu.u1 < f.u1 && !armCores.some((c) => c.b > gu.u1) ? gu.u1 : null;
      const full: SlotSpec = {
        ...spec, depth: f.v1 - f.v0,
        geometry: (xl, xr) => {
          const rs = [armRect(f, xl, xr, f.v0, f.v1)];
          return pieceOk(rs) ? rs : null;
        },
      };
      // Eckkern: the piece of the joint on the stair side of the core joins the first unit at the joint end
      const su = ek?.strip ? rectInArm(f, ek.strip) : null;
      const stripLo = !!su && su.u1 === f.u0 && su.v0 >= f.v0 && su.v1 <= f.v1;
      // Nutzer 29.11.2026 („ein Stück hinter dem Kern ohne Grundriss“): das Stück liegt am Ende des Arms (Eckkern mit zwei Laubengängen,
      // Podest an der Innenecke) – die letzte Wohnung des Arms nimmt es auf
      const stripHi = !stripLo && !!su && su.u0 === f.u1 && su.v0 >= f.v0 && su.v1 <= f.v1;
      // Nutzer 03.11.2026: the unit with the strip under the core is entered from the Eckkern landing (one more unit on the
      // core, the gallery serves the next ones)
      const withStrip: SlotSpec = {
        ...spec, kind: 'L', ...(sk.key.includes('/gang/sued') || sk.key.includes('/gangi') ? { entryFrom: 'LANDING' as const } : {}),
        geometry: (xl, xr) => {
          const rs = subtractRects(armRect(f, xl, xr, UB[0], UB[1]), solids);
          if (ek?.strip) rs.push(ek.strip);
          return rs.length && pieceOk(rs) ? rs : null;
        },
      };
      // RFC 023 (Nutzerskizze 05.11.2026, Laubengang tief): stair tower in front of the gallery (outside the outline) –
      // the unit band stays a clean rectangle; an end unit is an L: its gable column reaches into the gallery strip
      // (the gallery ends before it), night and day column lie under the gallery
      // RFC 024 § 6 Nr. 2: two stair cores in the gable columns (inner, under the gallery strip) – the end units are Ls
      // around the core: body under the gallery plus the gable column below the stair
      const stairCoresArm = armCores.filter((c) => c.placement.baustein.kind !== 'liftOutside');
      if (sk.key.includes('|Enden-Kerne') && stairCoresArm.length === 2) {
        const [c0, c1] = [...stairCoresArm].sort((x, y) => x.a - y.a) as [CoreInfo, CoreInfo];
        const below = (c: CoreInfo): [Mm, Mm] => {
          const r = rectInArm(f, c.placement.rect);
          return c.side === 'hi' ? [f.v0, r.v0] : [r.v1, f.v1];
        };
        steps.push(...deepGallerySteps(f, spec, UB, c0.b, c1.a, { lo: below(c0), hi: below(c1) }));
        continue;
      }
      // RFC 024 § 6 Nr. 3: stair core with lift inside the band (gallery shortened at the ends like the stair tower)
      if (sk.key.includes('|innen')) {
        // '|innen-b': Diele beside the core (KERN-b), '|innen': day column beside the core (KERN-a)
        steps.push(...deepGallerySteps(f, spec, UB, endLo, endHi, null, armCores, LG_CORE_DAY_COL_MM.filter((x) => (x < 3000) === sk.key.includes('|innen-b'))));
        continue;
      }
      const outward = armCores.length > 0 && armCores.every((c) => { const r = rectInArm(f, c.placement.rect); return r.v1 > f.v1 || r.v0 < f.v0; });
      if (outward) {
        steps.push(...deepGallerySteps(f, spec, UB, endLo, endHi));
        continue;
      }
      if (endLo !== null) steps.push({ type: 'one', spec: full, walls: [endLo], start: f.u0 });
      const galEnd = endHi ?? f.u1;
      // the strip unit alone fills a short gallery (no second unit narrower than minW behind it)
      const stripOnly = stripLo && endLo === null && !forced.length && galEnd - f.u0 < 2 * minW;
      if (stripOnly) steps.push({ type: 'one', spec: withStrip, walls: [galEnd], start: f.u0 });
      else if (stripLo) steps.push({ type: 'one', spec: withStrip, walls: gridRange(f.u0 + minW, Math.min(f.u0 + LG_STRIP_UNIT_MAX_MM, galEnd - minW), LG_WALL_GRID_MM), start: f.u0 });
      // Stück am Armende: die Reihe endet vor der letzten Wohnung, die das Stück mitnimmt (Breite wie die Wohnung mit dem Stück am Anfang)
      // Nutzer 29.11.2026 („der Laubengang sollte nicht ins Leere laufen“): Gegenstück zu stripOnly – das Stück liegt am Armende (Gelenk),
      // die Galerie endet am anderen Ende vor der Wohnung über die volle Tiefe; reicht der Rest nicht für zwei Wohnungen, nimmt die
      // Wohnung am Stück ihn allein (sonst fand die Teilung keine Wohnung zwischen Endwohnung und Stück, A-04)
      const stripOnlyHi = !stripOnly && stripHi && endHi === null && !forced.length && galEnd - (endLo ?? f.u0) < 2 * minW;
      if (stripOnlyHi) steps.push({ type: 'one', spec: withStrip, walls: [galEnd], ...(endLo === null ? { start: f.u0 } : {}) });
      const hiWall = stripHi && endHi === null && !stripOnly && !stripOnlyHi
        ? (gridRange(Math.max(f.u0 + minW, galEnd - LG_STRIP_UNIT_MAX_MM), galEnd - minW, LG_WALL_GRID_MM).at(-1) ?? null)
        : null;
      const ends = stripOnly || stripOnlyHi ? [] : [...forced, hiWall ?? galEnd];
      const lead = steps[steps.length - 1];
      let start = endLo ?? f.u0;
      if (endLo === null && stripLo && lead?.type === 'one') start = Math.min(...lead.walls);
      for (let k = 0; k < ends.length; k++) {
        const end = ends[k] as Mm;
        const inner = gridRange(start + minW, end - minW, LG_WALL_GRID_MM).filter((x) => !armCores.some((c) => x > c.a && x < c.b));
        steps.push({ type: 'repeat', spec, inner, end, max: 12, ...(k === 0 && endLo === null && !stripLo ? { start: f.u0 } : {}) });
        start = end;
      }
      if (endHi !== null) steps.push({ type: 'one', spec: full, walls: [f.u1] });
      else if (hiWall !== null) steps.push({ type: 'one', spec: withStrip, walls: [galEnd] });
    }
    if (typology !== 'Laubengang') {
      const ac = cores.filter((c) => c.armId === f.id && c.a >= f.u0 && c.b <= f.u1).sort((x, y) => x.a - y.a);
      for (const e of eks) attachCornerUnit(steps, before, f, typology, e, ac);
    }
  }
  return { steps, circulation: sk.circulation, cores, frames, entryMin: eMin };
}

/**
 * RFC 022 Giebelspänner on one arm (one core on the north side): two fixed north corner units, then the south band
 * from gable to gable – corner unit, `m` single-aspect units, corner unit. Every slot touches the corridor ≥ eMin.
 */
function giebelSteps(sk: Skeleton, f: ArmFrame, armCores: CoreInfo[], minW: Mm, eMin: Mm): Step[] {
  // Weg C (Dok. 81 Phase G): zwei Kerne im Nordband (K3-F, K3-T) – Nordwohnung am Anfang vor dem ersten, am Ende hinter dem zweiten,
  // dazwischen einseitige Wohnungen zur Kernseite (Zahl aus dem Schlüssel des Gerüsts, n…)
  const cs = [...armCores].sort((x, y) => x.a - y.a);
  const c = cs[0];
  const cEnd = cs[cs.length - 1];
  // the main corridor is the longest CORRIDOR rect of the cores (the connector to a shallow core is short)
  const crs = sk.circulation.filter((x) => x.kind === 'CORRIDOR' && cs.some((k) => x.coreId === k.placement.id)).map((x) => rectInArm(f, x.rect));
  const g = crs.sort((x, y) => (y.u1 - y.u0) - (x.u1 - x.u0))[0];
  if (!c || !cEnd || armCores.length > 2 || !g) return [];
  const NB: [Mm, Mm] = c.side === 'hi' ? [g.v1, f.v1] : [f.v0, g.v0];
  const SB: [Mm, Mm] = c.side === 'hi' ? [f.v0, g.v0] : [g.v1, f.v1];
  const km = /\|s(\d+)e\d+(?:_\d+)?(?:n(\d+))?$/.exec(sk.key);
  const m = Math.max(0, Number(km?.[1] ?? 0));
  const kN = cs.length === 2 ? Math.max(1, Number(km?.[2] ?? 1)) : 0;
  const base = { armId: f.id, coreId: c.placement.id, typology: 'Mittelgang' as Typology, axisWall: true, entryFrom: 'CORRIDOR' as const, entryMax: MG_ENTRY_MAX_MM };
  const onCorridor = (xl: Mm, xr: Mm) => Math.min(xr, g.u1) - Math.max(xl, g.u0) >= eMin;
  const north = (lo: boolean): SlotSpec => ({
    ...base, role: 'MGN', kind: 'corner', minW: 0, maxW: Infinity, axisWall: false, depth: NB[1] - NB[0],
    // Nutzerskizze 05.11.2026 (Wohnküche über Eck, Diele neben der Wohnküche): the entrance may lie anywhere on the corridor
    entryMax: Infinity,
    geometry: () => {
      const rs = lo ? [armRect(f, f.u0, c.a, NB[0], NB[1])] : [armRect(f, cEnd.b, f.u1, NB[0], NB[1])];
      return pieceOk(rs) ? rs : null;
    },
  });
  const southSpec = (role: SlotRole, kind: SlotKind, axisWall: boolean): SlotSpec => ({
    ...base, role, kind, minW, maxW: Infinity, axisWall, depth: SB[1] - SB[0],
    // Nutzer 05.11.2026: „Abstellräume der 2-Zi-Wohnungen können größer, die Eingänge werden mitverschoben“ – a wider
    // entrance window lets the Diele leave a usable storage room beside it
    ...(role === 'MGM' ? { entryMax: MG_ENTRY_MAX_MID_MM } : {}),
    // corner units at the gables: entrance at the end face of the corridor (Nutzerskizze 04.11.2026)
    ...(role === 'MGS' ? { entryEnd: true } : {}),
    geometry: (xl, xr) => {
      // the corner units at the gables take the corridor band up to their party wall, which runs straight on to the
      // north band (Nutzer 04.11.2026) – one rectangle, entered at the end face of the corridor
      const corner = (xl === f.u0 && xr === g.u0) || (xr === f.u1 && xl === g.u1);
      if (role === 'MGS' ? !corner : !onCorridor(xl, xr)) return null;
      const rs = [corner ? armRect(f, xl, xr, Math.min(SB[0], g.v0), Math.max(SB[1], g.v1)) : armRect(f, xl, xr, SB[0], SB[1])];
      return pieceOk(rs) ? rs : null;
    },
  });
  const walls = gridRange(f.u0 + minW, f.u1 - minW);
  // einseitige Wohnung zur Kernseite zwischen den Kernen (Weg C), Eingang vom Flur
  const northMid: SlotSpec = {
    ...base, role: 'MGM', kind: 'single', minW, maxW: Infinity, axisWall: true, depth: NB[1] - NB[0], entryMax: MG_ENTRY_MAX_MID_MM,
    geometry: (xl, xr) => {
      if (xl < c.b || xr > cEnd.a || !onCorridor(xl, xr)) return null;
      const rs = [armRect(f, xl, xr, NB[0], NB[1])];
      return pieceOk(rs) ? rs : null;
    },
  };
  const steps: Step[] = [{ type: 'one', spec: north(true), walls: [1], start: 0 }];
  if (cs.length === 2) {
    const mids = gridRange(c.b + minW, cEnd.a - minW);
    for (let k = 0; k < kN; k++) steps.push({ type: 'one', spec: northMid, walls: k === kN - 1 ? [cEnd.a] : mids, ...(k === 0 ? { start: c.b } : {}) });
  }
  steps.push({ type: 'one', spec: north(false), walls: [2], ...(cs.length === 2 ? { start: 1 } : {}) });
  // Flur bis an den Giebel (Nutzer 18.12.2026: „Lange Flure bei den Giebelwohnungen vermeiden“): die Südwohnung an diesem Ende ist
  // eine Flurwohnung mit zweiter Fassade – Eingang vom Flur wie die mittleren, kein Umschließen des Flurbands; sonst die Eckwohnung
  // über Süd- und Flurband mit dem Eingang an der Stirnseite des Flurs (RFC 022)
  const thruLo = g.u0 <= f.u0 + 1;
  const thruHi = g.u1 >= f.u1 - 1;
  const inner = walls.filter((w) => w > f.u0 && w < f.u1 && (thruLo || w > g.u0) && (thruHi || w < g.u1));
  steps.push(thruLo
    ? { type: 'one', spec: southSpec('MGM', 'corner', true), walls: inner, start: f.u0 }
    : { type: 'one', spec: southSpec('MGS', 'corner', true), walls: [g.u0], start: f.u0 });
  // the party walls of the corner units stand at the corridor ends; the last single-aspect unit closes at the far end
  for (let k = 0; k < m; k++) steps.push({ type: 'one', spec: southSpec('MGM', 'single', true), walls: k === m - 1 && !thruHi ? [g.u1] : inner });
  steps.push({ type: 'one', spec: southSpec(thruHi ? 'MGM' : 'MGS', 'corner', false), walls: [f.u1] });
  return steps;
}

interface CornerParts {
  core: CoreInfo;
  joint: Rect;
  /** corner unit: beyond the landing (full joint width), or round the core when the landing lies on the inner corner */
  corner: Rect[];
  /** strip of the joint beside the core (added to the first unit of the arm it touches); null when the corner unit
   *  takes the whole joint minus the core */
  strip: Rect | null;
}

/**
 * Eckkerne of a skeleton – one per joint that holds a core without arm (L: one; U/T/Blockrand: one per corner,
 * Nutzer 11.11.2026) – and the parts of each joint cell.
 */
function cornerPartsAll(plate: PlateContext, cores: CoreInfo[], circulation: readonly CirculationSpace[]): CornerParts[] {
  const out: CornerParts[] = [];
  for (const joint of plate.joints) {
    const J = joint.rect;
    const core = cores.find((c) => c.armId === null && c.placement.rect.x0 >= J.x0 && c.placement.rect.x1 <= J.x1 && c.placement.rect.y0 >= J.y0 && c.placement.rect.y1 <= J.y1);
    if (!core) continue;
    const parts = cornerParts(J, core, circulation);
    if (parts) out.push(parts);
  }
  return out;
}

/** Parts of one joint cell around its Eckkern. */
function cornerParts(J: Rect, core: CoreInfo, circulation: readonly CirculationSpace[]): CornerParts | null {
  const C = core.placement.rect;
  const L = core.landing;
  // landing on the inner-corner line (Nutzerskizze 03.11.2026): the corner unit takes the joint round the core
  const onEdgeX = L.y0 === C.y0 && L.y1 === C.y1 && (L.x0 === J.x0 || L.x1 === J.x1);
  const onEdgeY = L.x0 === C.x0 && L.x1 === C.x1 && (L.y0 === J.y0 || L.y1 === J.y1);
  // a gallery piece in the joint (Eckkern 'gang', 'gangi') is circulation, no unit area
  const inJoint = circulation.filter((c) => c.kind === 'GALLERY' && c.rect.x0 >= J.x0 && c.rect.x1 <= J.x1 && c.rect.y0 >= J.y0 && c.rect.y1 <= J.y1).map((c) => c.rect);
  if ((onEdgeX || onEdgeY) && inJoint.length) {
    // 'gangi': the landing lies on the inner-corner line, the gallery piece runs along the other one – the corner unit
    // is the column of the joint beyond the core (entered from the gallery piece), the piece on the far side of the
    // core joins the unit at the landing
    const corner = onEdgeX ? (C.x1 === J.x1 ? rect(J.x0, J.y0, C.x0, J.y1) : rect(C.x1, J.y0, J.x1, J.y1)) : C.y1 === J.y1 ? rect(J.x0, J.y0, J.x1, C.y0) : rect(J.x0, C.y1, J.x1, J.y1);
    const strip = subtractRects(J, [C, corner, ...inJoint]);
    if (strip.length !== 1) return null;
    return { core, joint: J, corner: [corner], strip: strip[0] as Rect };
  }
  if (onEdgeX || onEdgeY) {
    // Nutzerskizze (L-Winkel, 03.11.2026): the corner unit is the column of the joint beside the core (entered at the
    // landing end); the piece on the stair side of the core goes to the first unit of the arm it touches
    let corner: Rect;
    let strip: Rect;
    if (onEdgeY) {
      corner = C.x1 === J.x1 ? rect(J.x0, J.y0, C.x0, J.y1) : rect(C.x1, J.y0, J.x1, J.y1);
      strip = C.y1 === J.y1 ? rect(C.x0, J.y0, C.x1, C.y0) : rect(C.x0, C.y1, C.x1, J.y1);
    } else {
      corner = C.y1 === J.y1 ? rect(J.x0, J.y0, J.x1, C.y0) : rect(J.x0, C.y1, J.x1, J.y1);
      strip = C.x1 === J.x1 ? rect(J.x0, C.y0, C.x0, C.y1) : rect(C.x1, C.y0, J.x1, C.y1);
    }
    if (minSide(strip) < MIN_PIECE_MM) return { core, joint: J, corner: subtractRects(J, [C]), strip: null };
    return { core, joint: J, corner: [corner], strip };
  }
  // the landing band faces away from the stair: the corner unit lies beyond its far edge
  let corner: Rect;
  if (L.x0 === C.x0 && L.x1 === C.x1) corner = L.y0 === C.y0 ? rect(J.x0, J.y0, J.x1, C.y0) : rect(J.x0, C.y1, J.x1, J.y1);
  else corner = L.x0 === C.x0 ? rect(J.x0, J.y0, C.x0, J.y1) : rect(C.x1, J.y0, J.x1, J.y1);
  const strip = subtractRects(J, [C, corner, ...inJoint]);
  if (strip.length !== 1) return null;
  return { core, joint: J, corner: [corner], strip: strip[0] as Rect };
}

/** Two units on an arm between two Eckkerne (no core of its own): the wall between them is free on the grid. */
function betweenCornerSteps(f: ArmFrame, typology: Typology, lo: CornerParts, hi: CornerParts, minW: Mm): Step[] {
  const spec = (ek: CornerParts, end: 'lo' | 'hi'): SlotSpec => {
    const su = ek.strip ? rectInArm(f, ek.strip) : null;
    const withStrip = !!su && (end === 'lo' ? su.u1 === f.u0 : su.u0 === f.u1) && su.v0 >= f.v0 && su.v1 <= f.v1;
    return {
      role: 'EK', kind: withStrip ? 'L' : 'dual', armId: f.id, coreId: ek.core.placement.id, typology, minW: MIN_PIECE_MM, maxW: Infinity,
      axisWall: end === 'lo', depth: f.v1 - f.v0,
      geometry: (xl, xr) => {
        const rs = [armRect(f, xl, xr, f.v0, f.v1)];
        if (withStrip && ek.strip) rs.push(ek.strip);
        return pieceOk(rs) ? rs : null;
      },
    };
  };
  return [
    { type: 'one', spec: spec(lo, 'lo'), walls: gridRange(f.u0 + Math.max(minW, MIN_PIECE_MM), f.u1 - Math.max(minW, MIN_PIECE_MM)), start: f.u0 },
    { type: 'one', spec: spec(hi, 'hi'), walls: [f.u1] },
  ];
}

/**
 * First unit of an arm beside the Eckkern: the steps of the arm (from index `from`) start or end at the joint; the
 * joint-side slot becomes a bay from the joint edge to a free wall (plus the strip beside the core if the strip borders
 * this arm), entered from the Eckkern landing.
 */
function attachCornerUnit(steps: Step[], from: number, f: ArmFrame, typology: Typology, ek: CornerParts, armCores: CoreInfo[]): void {
  const J = ek.joint;
  const ju = rectInArm(f, J);
  if (ju.v1 <= f.v0 || ju.v0 >= f.v1) return; // joint not at this arm (U/T: another corner)
  const atLo = ju.u1 === f.u0;
  const atHi = ju.u0 === f.u1;
  if (!atLo && !atHi) return;
  const su = ek.strip ? rectInArm(f, ek.strip) : null;
  const withStrip = !!su && (atLo ? su.u1 === f.u0 : su.u0 === f.u1) && su.v0 >= f.v0 && su.v1 <= f.v1;
  const own = steps.slice(from);
  if (!own.length || !armCores.length) return;
  const spec: SlotSpec = {
    role: 'EK', kind: withStrip ? 'L' : 'dual', armId: f.id, coreId: ek.core.placement.id, typology, minW: MIN_PIECE_MM, maxW: Infinity,
    axisWall: true, depth: f.v1 - f.v0,
    geometry: (xl, xr) => {
      const rs = [armRect(f, xl, xr, f.v0, f.v1)];
      if (withStrip && ek.strip) rs.push(ek.strip);
      return pieceOk(rs) ? rs : null;
    },
  };
  if (atLo) {
    const first = own[0] as Step;
    const { start: _s, ...rest } = first;
    steps[from] = rest as Step;
    const lim = (armCores[0] as CoreInfo).a - MIN_PIECE_MM;
    steps.splice(from, 0, { type: 'one', spec, walls: gridRange(f.u0 + MIN_PIECE_MM, lim), start: f.u0 });
  } else {
    const last = steps[steps.length - 1] as Step;
    if (last.type !== 'one') return;
    const c = armCores[armCores.length - 1] as CoreInfo;
    steps[steps.length - 1] = { ...last, walls: gridRange(c.b + MIN_PIECE_MM, f.u1 - MIN_PIECE_MM) };
    steps.push({ type: 'one', spec: { ...spec, axisWall: false }, walls: [f.u1] });
  }
}

/** Punkthaus: four quadrants around the landing centre (fixed geometry, walls are step indices 1..4). */
function punkthausSteps(sk: Skeleton, plate: PlateContext, cores: CoreInfo[]): Step[] {
  const c = cores[0];
  if (!c) return [];
  const box = plate.innerLocal.outer.length ? bboxInner(plate) : plate.bbox;
  const L = c.landing;
  const cx = floorTo(Math.round((L.x0 + L.x1) / 2));
  const cy = floorTo(Math.round((L.y0 + L.y1) / 2));
  const quads: { name: string; r: Rect }[] = [
    { name: 'SW', r: rect(box.x0, box.y0, cx, cy) },
    { name: 'SE', r: rect(cx, box.y0, box.x1, cy) },
    { name: 'NE', r: rect(cx, cy, box.x1, box.y1) },
    { name: 'NW', r: rect(box.x0, cy, cx, box.y1) },
  ];
  return quads.map((q, i) => ({
    type: 'one' as const,
    walls: [i + 1],
    ...(i === 0 ? { start: 0 } : {}),
    spec: {
      role: 'PT' as const, kind: 'corner' as const, armId: null, coreId: c.placement.id, typology: 'Punkthaus' as const,
      minW: 0, maxW: Infinity, axisWall: false, depth: Math.min(q.r.x1 - q.r.x0, q.r.y1 - q.r.y0),
      geometry: () => {
        const rs = subtractRects(q.r, [c.placement.rect]);
        return rs.length && pieceOk(rs) ? rs : null;
      },
    },
  }));
}

function bboxInner(plate: PlateContext): Rect {
  const xs = plate.innerLocal.outer.map((p) => p.x);
  const ys = plate.innerLocal.outer.map((p) => p.y);
  return rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
}

/**
 * Longest contact of slot rects with a circulation space (entry candidate). `prefer`: a space of this kind wins when its
 * contact reaches `minLen` (Eckkern: the unit beside the core is entered from the landing, not from the gallery).
 */
export function entryContact(rs: readonly Rect[], circ: readonly CirculationSpace[], prefer?: { kind: CirculationSpace['kind']; minLen: Mm }): { seg: Segment; len: Mm; circ: CirculationSpace; rectIndex: number } | null {
  if (prefer) {
    const own = entryContact(rs, circ.filter((c) => c.kind === prefer.kind));
    if (own && own.len >= prefer.minLen) return own;
  }
  let best: { seg: Segment; len: Mm; circ: CirculationSpace; rectIndex: number } | null = null;
  for (const c of circ) {
    const hit = longestContact(rs, [c.rect]);
    if (hit && (!best || hit.len > best.len)) best = { seg: hit.seg, len: hit.len, circ: c, rectIndex: hit.ai };
  }
  return best;
}

/** Core placement rect footprint in LOCAL from a baustein and a transform (helper for skeleton). */
export function placeRect(t: CorePlacement['transform'], r: Rect): Rect {
  return applyD4Rect(t, r);
}
