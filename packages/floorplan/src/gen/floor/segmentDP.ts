/**
 * S4/S13 – Segment-DP (architektur-generator §4.5): global DP over the free party-wall positions of all arms
 * (125 mm grid; repeated Laubengang walls on the 625 mm axis grid) × unit types, beam 24 per wall position after
 * dedupe by type counts. Explicitly NOT greedy "largest mix gap first" (US11727173, §8).
 *
 * Slot cost  = W.band·band deviation (∞ outside the funding cap for preset GefoerdertDE) + W.target·|a−target|/target
 *            + W.axis·distance to the 0,625/1,25 axis grid + W.sym·asymmetry around the core + W.adj·type change
 * Final cost = Σ slot costs + W.mix·L1(shares, mix)·#slots
 * a = k_net · axis area (pass 1: DEFAULT_KNET; pass 2: calibrated median WoFlV/axis area, S13).
 *
 * Phase C (realistic net-area bands): every slot also gets a NET area estimate n = NET_PER_AXIS · axis area and is
 * compared with the net-area band of the unit type from the DE-scaled data priors (Σ room targets of the DE
 * programme, ≈ 70 / 83 / 94 m² for 3 / 4 / 5 Zi, `netBandOf`). Below NET_HARD_UNDER · target the type is not
 * assigned at all (the room programme cannot fit – a 4Zi in a 6-m slot), above the band the overshoot costs
 * W.net · dev + W.netOver · dev² and – when a larger allowed type has a band the slot fits better – W.oversizeType ·
 * W.net · dev in addition (never an oversized 3Zi where a 4Zi or a different partition fits). The funding caps
 * (WoFlV, GefoerdertDE hard) stay on the WoFlV estimate a.
 */
import {
  AXIS_GRID_MM,
  GRID_MM,
  UNIT_TYPE_KEYS,
  type AnchoredDivision, type Id, type M2, type MixTarget, type Mm, type PlateContext, type ProfileView, type Rect, type Rejection, type Skeleton, type Slot, type SlotKind,
  type CirculationSpace, type RoomType, type Segment, type SlotPartition, type TraceStep, type Typology, type UnitTypeKey,
} from '@/model';
import { cmpStr, fireWallCuts, fmtM, fmtM2, hashHex, lArms, makeId, mm, plateAxisLength, rejection, roomSizeM2, roundScore, trace } from '@/core';
import { bboxOf, overlapsAny, polygonBBox, rectsUnionArea, sharedSegment, toLocal } from '@/geom';
import { buildLayout, entryContact, lgDeepMidTypeOk, type FloorLayout, type SlotSpec, type Step } from './layout';
import { facadeInnerLine, facadesOnRectSide, wallHalfOf } from './plate';
import { PRECHECK_KNET } from './precheck';
import { mixShares, rectInArm, roomsOf, segInterval, sideOfSegment, sortRects, sumArea, unitBand, type ArmFrame, type UnitBand } from './util';

/**
 * `freeTypes`: every type the slot kind takes competes (slot area and office targets decide 2, 3 or 4 Zi, the mix only
 * weighs; 5 Zi only when the mix names them – Nutzer 05.11.2026) instead of only the mix types. gen/pipeline runs it as a second pass beside the mix pass unless the option
 * „Mix strikt“ is on (Nutzer 02.11.2026: „Mix wurde noch gar nicht festgelegt … ob 3, 4 oder 5 Zi an den Enden hängt
 * von der Größe ab“).
 */
/**
 * Konzept Schritt 2b (Generator verankern): the projected anchored division of ONE skeleton – the party-wall position
 * (arm `u`) and the pinned unit type per field, in DP slot order (arm order by id, within an arm by `u`). The DP then
 * restricts every slot's right wall to ±{@link tolMm} of {@link wallsMm}[i] and pins its type to {@link typeByField}[i]
 * (reusing the same early-return machinery as `ban`). Derived from {@link AnchoredDivision} by {@link projectAnchor}.
 */
export interface PartitionAnchor { wallsMm: Mm[]; tolMm: Mm; typeByField: UnitTypeKey[] }

export interface PartitionOptions { K: number; pass: 1 | 2; kNet?: Record<string, number>; freeTypes?: boolean; ban?: ReadonlySet<string>;
  /** Konzept Schritt 2b: verankerte Teilung (Plan-mm); der DP plant nur noch innerhalb dieser Felder (projectAnchor). */
  anchor?: AnchoredDivision;
  /** Konzept Schritt 3 (benannte Abweichung): innerhalb der Teilung darf ein Feld seinen Typ wechseln (gegen Aufpreis),
   *  wenn der verankerte Typ dort nicht passt. Aus (Standard) = Typ ist hart gepinnt, keine Abweichung. */
  anchorDeviate?: boolean }

/**
 * Konzept Schritt 2b: project the field rects of an {@link AnchoredDivision} (PLAN-mm, same frame as GenInput.outline)
 * onto the arm axes of `sk`. Each field is rotated into the LOCAL frame (like plate.fixedCoresLocal), assigned to the
 * arm frame that contains its centre and projected onto that arm's `u` axis; the fields are then ordered the way the
 * Segment-DP places its slots (arm order by id, then increasing `u`). The right wall of field i (its `u1`, the arm end
 * for the last field) becomes wallsMm[i] and its type typeByField[i]. Returns null when a field lies on no arm – the
 * caller then plans freely (no regression). The cores arrive separately via GenInput.fixedCores (plate/skeleton).
 */
export function projectAnchor(sk: Skeleton, plate: PlateContext, P: ProfileView, division: AnchoredDivision): PartitionAnchor | null {
  if (!division.fields.length) return null;
  const frames = buildLayout(sk, plate, P).frames;
  if (!frames.length) return null;
  const placed: { fi: number; u0: Mm; u1: Mm; type: UnitTypeKey }[] = [];
  // distance² of a point to an arm frame rect (0 inside) – for fields whose centre falls in the joint/corner of an L/U
  const distToFrame = (f: ArmFrame, x: Mm, y: Mm): number => {
    const dx = Math.max(f.rect.x0 - x, 0, x - f.rect.x1);
    const dy = Math.max(f.rect.y0 - y, 0, y - f.rect.y1);
    return dx * dx + dy * dy;
  };
  for (const field of division.fields) {
    const loc = polygonBBox(toLocal(field.rect, plate.frameRotationDeg, plate.frameOrigin));
    const cx = (loc.x0 + loc.x1) / 2;
    const cy = (loc.y0 + loc.y1) / 2;
    // the arm whose frame contains the field centre; on an L/U a field in the joint belongs to no frame, so fall back to
    // the NEAREST arm (staging 11.11.2026: the whole multi-section division was dropped because one corner field missed).
    let fi = frames.findIndex((f) => cx >= f.rect.x0 && cx <= f.rect.x1 && cy >= f.rect.y0 && cy <= f.rect.y1);
    if (fi < 0) {
      let best = Infinity;
      frames.forEach((f, i) => {
        const d = distToFrame(f, cx, cy);
        if (d < best) {
          best = d;
          fi = i;
        }
      });
    }
    if (fi < 0) return null;
    const iv = rectInArm(frames[fi] as ArmFrame, loc);
    placed.push({ fi, u0: iv.u0, u1: iv.u1, type: field.unitType });
  }
  placed.sort((a, b) => a.fi - b.fi || a.u0 - b.u0 || a.u1 - b.u1);
  const tolMm = division.tolMm > 0 ? division.tolMm : AXIS_GRID_MM;
  return { wallsMm: placed.map((p) => Math.round(p.u1)), tolMm, typeByField: placed.map((p) => p.type) };
}

/**
 * Key of a slot geometry with a unit type (`ban`): gen/pipeline bans the combinations no layout could be derived for
 * when no partition of a skeleton could be assembled, and partitions again (G4 with lift cores, 03.11.2026: all K
 * partitions held a 4 Zi beside the wider core that no pattern derives, the 3-Zi partition was never tried).
 */
export function slotBanKey(t: UnitTypeKey, rects: readonly Rect[]): string {
  const b = bboxOf([...rects]);
  return `${t}|${b.x0},${b.y0},${b.x1},${b.y1}`;
}

/** Default k_net = WoFlV / axis area per typology (architektur-generator §4.20: 143 m² ⇒ ≈ 115 m²). */
export const DEFAULT_KNET: Readonly<Record<Typology, number>> = PRECHECK_KNET;

/** Cost weights of the DP [ANNAHME BKG-H, Kalibrierung M4]. */
/** Depth of a Laubengang slot from which a 1 Zi is the fallback (durchgesteckte 2 Zi preferred) [ANNAHME BKG-H]. */
export const LG_DEEP_MM = 8500;

export const DP_WEIGHTS = { band: 4, target: 1, axis: 0.05, sym: 0.3, adj: 0.1, mix: 1.5, oversizeType: 6, net: 4, netOver: 12, mid1Zi: 2 } as const;

/**
 * Konzept Schritt 3 (benannte Abweichung): inside an anchored division a field whose pinned unit type is INFEASIBLE in
 * its field (too small / no room programme fits) must not make the whole floor fail. The DP then allows another type
 * for that field at this (large) penalty, so the pinned type always wins wherever it is feasible, and only an otherwise
 * impossible field deviates. The deviation is recorded per field (toPartition) and surfaced in the variant trace. The
 * wall position stays a hard ±tolMm constraint (wall shift is the designed tolerance, not a deviation).
 */
export const DP_ANCHOR_TYPE_DEVIATION = 100;

/**
 * Net room area / axis area of a slot (inner walls 0,10 m, half party/facade walls; the zone search uses the same
 * factor for its strict-tier check) [ANNAHME BKG-H, Kalibrierung M4].
 */
export const NET_PER_AXIS = 0.88;
/** A type whose net target exceeds the slot's net estimate by more than this share is not assigned (Phase C). */
export const NET_HARD_UNDER = 0.8;
/** Net-area band of a type around its DE net target: [lo, hi] = target · NET_BAND [ANNAHME BKG-H]. */
export const NET_BAND: readonly [number, number] = [0.9, 1.15];
/**
 * DE room programme per Zimmerzahl (the rooms of the net target; DE-Skalierung of the benchmark, BASELINE.md):
 * Wohnen, Küche, Bad, Diele, Abstell, + Schlafen (≥ 2 Zi), + Zimmer (≥ 3 Zi, one per further room), + Flur and WC
 * (≥ 4 Zi).
 */
function deProgramme(rooms: number): RoomType[] {
  const out: RoomType[] = ['WOHNEN', 'KUECHE', 'BAD', 'DIELE', 'ABSTELL'];
  if (rooms >= 2) out.push('SCHLAFEN');
  for (let i = 3; i <= rooms; i++) out.push('ZIMMER');
  if (rooms >= 4) out.push('FLUR', 'WC');
  return out;
}

export interface NetBand { target: M2; lo: M2; hi: M2; hardMin: M2; source: 'priors' | 'builtin' }

/**
 * Net-area band of a unit type (m², without Freisitz): Σ of the DE-scaled prior targets of the programme
 * (ProfileView.roomPrior, SD v3 CC BY 4.0, RFC 010); without priors: core.roomSizeM2 (built-in targets).
 */
export function netBandOf(t: UnitTypeKey, P: ProfileView): NetBand {
  const rooms = roomsOf(t);
  let target = 0;
  let source: NetBand['source'] = 'priors';
  for (const ty of deProgramme(rooms)) {
    const pr = P.roomPrior?.(ty, rooms) ?? null;
    if (pr && pr.targetM2 > 0) target += pr.targetM2;
    else {
      source = 'builtin';
      target += roomSizeM2(P, ty, rooms).targetM2;
    }
  }
  target = Math.round(target * 10) / 10;
  return { target, lo: target * (NET_BAND[0] as number), hi: target * (NET_BAND[1] as number), hardMin: target * NET_HARD_UNDER, source };
}
/** Beam width per wall position. */
export const DP_BEAM = 24;

const TYPE_INDEX: Record<UnitTypeKey, number> = { '1Zi': 0, '2Zi': 1, '3Zi': 2, '4Zi': 3, '5Zi': 4 };

interface PathEntry {
  step: number;
  spec: SlotSpec;
  xl: Mm;
  xr: Mm;
  type: UnitTypeKey;
  rects: Rect[];
  areaEst: M2;
}

interface State {
  cost: number;
  counts: number[];
  path: PathEntry[];
  terms: Record<string, number>;
}

interface Geo {
  rects: Rect[];
  axisAreaM2: number;
}

function kindTypes(spec: SlotSpec): UnitTypeKey[] {
  switch (spec.role) {
    case 'Z3M':
    case 'Z4M':
      return ['1Zi', '2Zi'];
    // RFC 022 Giebelspänner: single-aspect south units (Nutzer: einseitig in alle Richtungen außer Norden)
    case 'MGM':
      return ['1Zi', '2Zi', '3Zi'];
    case 'LG':
      return [...UNIT_TYPE_KEYS];
    // RFC 023 Laubengang tief (Nutzerskizze 05.11.2026): 2 Zi in the middle (no Zimmer to the gallery), 3 Zi with the
    // Zimmer column behind the loggia, large units at the gallery ends
    case 'LGM':
      return ['2Zi', '3Zi', '4Zi'];
    case 'LGE':
      return ['4Zi'];
    // RFC 024 § 6 Nr. 2: end unit beside an end stair core (gable column below the stair)
    case 'LGK':
      return ['3Zi'];
    // RFC 024 § 6 Nr. 3: unit wrapping an inner stair core (column over the core + day column)
    case 'LGC':
      return ['2Zi'];
    default:
      return ['2Zi', '3Zi', '4Zi', '5Zi'];
  }
}

/** Distance to the axis grid in 125-mm steps: 0,625 m raster plus half weight for the preferred 1,25 m raster. */
function axisDist(x: Mm): number {
  const d625 = Math.abs(x - Math.round(x / 625) * 625);
  const d1250 = Math.abs(x - Math.round(x / 1250) * 1250);
  return (d625 + 0.5 * d1250) / 125;
}

function countsKey(c: number[]): string {
  return c.join(',');
}

function prune(m: Map<Mm, State[]>): Map<Mm, State[]> {
  const out = new Map<Mm, State[]>();
  for (const [x, states] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
    const best = new Map<string, State>();
    for (const s of states) {
      // dedupe by the ordered type sequence (⊇ counts key of §4.5): keeps structurally different mixes in the beam
      const k = countsKey(s.counts) + '|' + s.path.map((p) => p.type).join(',');
      const cur = best.get(k);
      if (!cur || roundScore(s.cost) < roundScore(cur.cost) || (roundScore(s.cost) === roundScore(cur.cost) && sig(s) < sig(cur))) best.set(k, s);
    }
    const list = [...best.values()].sort((a, b) => roundScore(a.cost) - roundScore(b.cost) || cmpStr(sig(a), sig(b))).slice(0, DP_BEAM);
    out.set(x, list);
  }
  return out;
}

function sig(s: State): string {
  return s.path.map((p) => `${p.type}@${p.xr}`).join(';');
}

function push(m: Map<Mm, State[]>, x: Mm, s: State): void {
  const l = m.get(x);
  if (l) l.push(s);
  else m.set(x, [s]);
}

interface Evaluator {
  layout: FloorLayout;
  bands: Map<UnitTypeKey, UnitBand>;
  evalGeo: (si: number, spec: SlotSpec, xl: Mm, xr: Mm) => Geo | null;
  typesFor: (spec: SlotSpec) => UnitTypeKey[];
  transition: (si: number, spec: SlotSpec, st: State, xl: Mm, xr: Mm, g: Geo, t: UnitTypeKey) => State | null;
  finalize: (s: State) => State;
  kNetOf: (typ: Typology, t: UnitTypeKey) => number;
  /** Konzept Schritt 2b: the projected anchored division, if planning within a fixed division (else undefined). */
  anchor?: PartitionAnchor;
}

/** Cost model of the DP (shared by the DP and by partitionCost for brute-force verification). */
function makeEvaluator(sk: Skeleton, plate: PlateContext, P: ProfileView, mix: MixTarget[], o: PartitionOptions): Evaluator {
  const layout = buildLayout(sk, plate, P);
  const bands = new Map<UnitTypeKey, UnitBand>();
  for (const t of UNIT_TYPE_KEYS) bands.set(t, unitBand(t, P, mix));
  const netBands = new Map<UnitTypeKey, NetBand>();
  for (const t of UNIT_TYPE_KEYS) netBands.set(t, netBandOf(t, P));
  const shares = mixShares(mix);
  const shareOf = (t: UnitTypeKey) => shares.find((s) => s.type === t)?.share ?? 0;
  const mixTypes = new Set(shares.map((s) => s.type));
  const strict = plate.input.preset === 'GefoerdertDE';
  const kNetOf = (typ: Typology, t: UnitTypeKey) => o.kNet?.[`${typ}|${t}`] ?? DEFAULT_KNET[typ];
  const armEnds = new Set<Mm>(layout.frames.flatMap((f) => [f.u0, f.u1]));
  const W = DP_WEIGHTS;
  // Konzept Schritt 2b: the anchored division projected onto this skeleton's arm axes (null ⇒ plan freely).
  const anchor = o.anchor ? (projectAnchor(sk, plate, P, o.anchor) ?? undefined) : undefined;

  const geoCache = new Map<string, Geo | null>();
  const evalGeo = (si: number, spec: SlotSpec, xl: Mm, xr: Mm): Geo | null => {
    const key = `${si}|${xl}|${xr}`;
    if (geoCache.has(key)) return geoCache.get(key) as Geo | null;
    let g: Geo | null = null;
    const rs = spec.geometry(xl, xr);
    if (rs && rs.length) {
      const e = entryContact(rs, layout.circulation, spec.entryFrom ? { kind: spec.entryFrom, minLen: layout.entryMin } : undefined);
      if (e && e.len >= layout.entryMin) g = { rects: sortRects([...rs]), axisAreaM2: sumArea(rs) / 1e6 };
    }
    geoCache.set(key, g);
    return g;
  };

  // Nutzer 05.11.2026: 5 Zi only when the mix asks for them explicitly – without that a Drei-/Vierspänner division
  // is always preferred to a Zweispänner with 5-Zi units (the free pass and the kind fallback never add 5 Zi)
  // Nutzer 06.11.2026: in the deep-Laubengang middle the 3 Zi and the 4 Zi only where the mix asks for them (the 2 Zi is
  // the rule, the 4 Zi end unit „eine sehr gute Idee“)
  const kindTypesAllowed = (spec: SlotSpec): UnitTypeKey[] => kindTypes(spec).filter((t) => (t !== '5Zi' || mixTypes.has('5Zi')) &&
    (spec.role !== 'LGM' || t === '2Zi' || mixTypes.has(t)));
  const typesFor = (spec: SlotSpec): UnitTypeKey[] => {
    // Konzept Schritt 2b: inside an anchored division every type is offered per slot; `transition` pins each slot to its
    // field type (so the kind-type restrictions never hide the anchored type). Otherwise the ordinary mix/free rules apply.
    if (anchor) return [...UNIT_TYPE_KEYS];
    const kt = kindTypesAllowed(spec);
    if (o.freeTypes) return kt;
    const inter = kt.filter((t) => mixTypes.has(t));
    return inter.length ? inter : kt;
  };

  const transition = (si: number, spec: SlotSpec, st: State, xl: Mm, xr: Mm, g: Geo, t: UnitTypeKey): State | null => {
    if (o.ban?.has(slotBanKey(t, g.rects))) return null;
    // Konzept Schritt 2b/3: within an anchored division the slot at this position (its index = number of slots already
    // placed) keeps its right wall within ±tolMm of the anchored field boundary (hard). Its field type is pinned. Only
    // with o.anchorDeviate (the benannte-Abweichung retry, taken when the hard-pinned pass found nothing) may a field
    // take another type at DP_ANCHOR_TYPE_DEVIATION, so the pinned type still wins wherever it is feasible.
    let cAnchorDev = 0;
    if (anchor) {
      const i = st.path.length;
      if (i >= anchor.typeByField.length) return null;
      if (Math.abs(xr - (anchor.wallsMm[i] as Mm)) > anchor.tolMm) return null;
      if (anchor.typeByField[i] !== t) {
        if (!o.anchorDeviate) return null;
        cAnchorDev = DP_ANCHOR_TYPE_DEVIATION;
      }
    }
    // RFC 023: the width of a deep-Laubengang middle slot decides 2 Zi or 3 Zi (column widths of the patterns)
    if (spec.role === 'LGM' && !lgDeepMidTypeOk(t, xr - xl)) return null;
    // RFC 024 § 6 Nr. 3: the 'LGC' slot contains the core and one day column on exactly one side
    if (spec.role === 'LGC' && spec.coreSpan && (xl > spec.coreSpan[0] || xr < spec.coreSpan[1] || (xl !== spec.coreSpan[0] && xr !== spec.coreSpan[1]))) return null;
    // Nutzer 06.11.2026: the 4-Zi middle (Zimmer at the gallery behind a recess) only between two units – at a gable the
    // end unit with the gable column in the gallery strip (LG-4Zi-TIEF-ENDE-b) is the better 4 Zi
    if (spec.role === 'LGM' && t === '4Zi' && (armEnds.has(xl) || armEnds.has(xr))) return null;
    // … and not in front of a stair landing (the Zimmer at the gallery needs the open gallery for its window)
    if (spec.role === 'LGM' && t === '4Zi' && layout.cores.some((c) => c.armId === spec.armId && c.a < xr && c.b > xl)) return null;
    const ub = bands.get(t) as UnitBand;
    const a = kNetOf(spec.typology, t) * g.axisAreaM2;
    const [lo, hi] = ub.band;
    if (strict && ub.cap !== null && a > ub.cap * (1 + ub.tolerance)) return null;
    // Phase C: net-area band from the priors – too small for the room programme ⇒ type not assignable
    const nb = netBands.get(t) as NetBand;
    const n = NET_PER_AXIS * g.axisAreaM2;
    if (n < nb.hardMin) return null;
    const devN = n < nb.lo ? (nb.lo - n) / nb.lo : n > nb.hi ? (n - nb.hi) / nb.hi : 0;
    // overshoot while a larger allowed type's net band lies closer: that type (or a different partition) instead
    const largerNet = n > nb.hi && typesFor(spec).some((x) => {
      if (TYPE_INDEX[x] <= TYPE_INDEX[t]) return false;
      const xb = netBands.get(x) as NetBand;
      return n >= xb.hardMin && Math.abs(n - xb.target) < Math.abs(n - nb.target);
    });
    const cNet = n > nb.hi
      ? W.net * devN + W.netOver * devN * devN + (largerNet ? W.oversizeType * W.net * devN : 0)
      : W.net * devN;
    const dev = a < lo ? (lo - a) / lo : a > hi ? (a - hi) / hi : 0;
    // beyond the band tolerance the excess costs twice as much again (review round 1: no 117-m² 3Zi against a 75-m²
    // cap – prefer the larger type or more units; the synthesizer must not absorb more than ≈ 15 % surplus)
    const over = a > hi ? Math.max(0, dev - ub.tolerance) : 0;
    // review round 2: a slot more than the tolerance above the band of t while a larger allowed type has a higher
    // band ⇒ take the larger type (G1: 112-m² end slots as 4Zi, not as 3Zi against a 75-m² cap with a 59-m² Wohnküche)
    // (the area estimate k_net·axis area runs low for notched end slots, so the band itself – not band + tolerance –
    // is the threshold here)
    const largerFits = a > hi && typesFor(spec).some((x) => TYPE_INDEX[x] > TYPE_INDEX[t] && (bands.get(x) as UnitBand).band[1] > hi);
    const cBand = W.band * dev + 2 * W.band * over + (largerFits ? W.oversizeType * W.band * dev : 0);
    const cTarget = (W.target * Math.abs(a - ub.target)) / ub.target;
    const cAxis = spec.axisWall && !armEnds.has(xr) ? W.axis * axisDist(xr) : 0;
    let cSym = 0;
    if (spec.role === 'Z2R' || spec.role === 'Z3R' || spec.role === 'Z4R') {
      const partnerRole = spec.role === 'Z2R' ? 'Z2L' : spec.role === 'Z3R' ? 'Z3L' : 'Z4L';
      const p = [...st.path].reverse().find((e) => e.spec.role === partnerRole && e.spec.coreId === spec.coreId);
      if (p) cSym = (W.sym * Math.abs(xr - xl - (p.xr - p.xl))) / 1250;
    }
    // RFC 017 E1 (Nutzer, 02.11.2026): the middle unit of a Dreispänner is a 2 Zi with a bedroom of its own where the
    // slot takes one – a 1 Zi only as the fallback
    // Nutzer 03.11.2026 („Wohnungen am Laubengang wenn möglich mit extra Schlafzimmer und durchgestecktem Wohnraum“): a
    // 1 Zi in a deep Laubengang slot (≥ LG_DEEP_MM, a 10-m-deep one-room flat) only as the fallback, like the Z3 middle
    const cMid = (spec.role === 'Z3M' || (spec.role === 'LG' && spec.depth >= LG_DEEP_MM)) && t === '1Zi' ? W.mid1Zi : 0;
    const prev = st.path[st.path.length - 1];
    const cAdj = prev && prev.spec.armId === spec.armId && prev.type !== t ? W.adj : 0;
    const counts = [...st.counts];
    counts[TYPE_INDEX[t]] = (counts[TYPE_INDEX[t]] ?? 0) + 1;
    const terms = { ...st.terms };
    terms['band'] = (terms['band'] ?? 0) + cBand;
    terms['target'] = (terms['target'] ?? 0) + cTarget;
    terms['axis'] = (terms['axis'] ?? 0) + cAxis;
    terms['sym'] = (terms['sym'] ?? 0) + cSym;
    terms['adj'] = (terms['adj'] ?? 0) + cAdj;
    terms['net'] = (terms['net'] ?? 0) + cNet;
    if (cMid) terms['mid1Zi'] = (terms['mid1Zi'] ?? 0) + cMid;
    if (cAnchorDev) terms['anchorDev'] = (terms['anchorDev'] ?? 0) + cAnchorDev;
    return {
      cost: st.cost + cBand + cTarget + cAxis + cSym + cAdj + cNet + cMid + cAnchorDev,
      counts,
      path: [...st.path, { step: si, spec, xl, xr, type: t, rects: g.rects, areaEst: Math.round(a * 10) / 10 }],
      terms,
    };
  };

  const finalize = (s: State): State => {
    const n = s.path.length;
    let l1 = 0;
    for (const t of UNIT_TYPE_KEYS) l1 += Math.abs((s.counts[TYPE_INDEX[t]] ?? 0) / n - shareOf(t));
    const cMix = W.mix * l1 * n;
    return { ...s, cost: s.cost + cMix, terms: { ...s.terms, mix: cMix } };
  };
  return { layout, bands, evalGeo, typesFor, transition, finalize, kNetOf, anchor };
}

const EMPTY_STATE: State = { cost: 0, counts: [0, 0, 0, 0, 0], path: [], terms: {} };

/**
 * Cost of one explicit assignment (one right wall + type per slot, in DP order), or null if infeasible. Used to
 * verify DP optimality by brute force (module-contracts §4.6 tests).
 */
export function partitionCost(sk: Skeleton, plate: PlateContext, P: ProfileView, mix: MixTarget[], o: PartitionOptions, choice: readonly { xr: Mm; type: UnitTypeKey }[]): number | null {
  const ev = makeEvaluator(sk, plate, P, mix, o);
  let st: State = EMPTY_STATE;
  let x: Mm = (ev.layout.steps[0] as Step | undefined)?.start ?? 0;
  let ci = 0;
  for (let si = 0; si < ev.layout.steps.length; si++) {
    const step = ev.layout.steps[si] as Step;
    const spec = step.spec;
    let first = true;
    for (;;) {
      const c = choice[ci++];
      if (!c) return null;
      const xl = first && step.start !== undefined ? step.start : x;
      first = false;
      const isEnd = step.type === 'repeat' && (c.xr === step.end || (step.ends ?? []).includes(c.xr));
      const allowed = step.type === 'one' ? step.walls.includes(c.xr) : step.inner.includes(c.xr) || isEnd;
      if (!allowed || !ev.typesFor(spec).includes(c.type)) return null;
      if (spec.minW > 0 && (c.xr - xl < spec.minW || c.xr - xl > spec.maxW)) return null;
      const g = ev.evalGeo(si, spec, xl, c.xr);
      if (!g) return null;
      const ns = ev.transition(si, spec, st, xl, c.xr, g, c.type);
      if (!ns) return null;
      st = ns;
      x = c.xr;
      if (step.type === 'one' || isEnd) break;
    }
  }
  if (ci !== choice.length) return null;
  return roundScore(ev.finalize(st).cost);
}

/** S4: slot partitions of a skeleton (Top-K distinct by type sequence and walls rounded to 0,625 m). */
/** Partitions examined for an admissible Brandwand line (RFC 018 §1) – a bounded scan of the DP finals. */
const FIREWALL_SCAN = 200;

/** Brandwand needed on this plate (plain L longer than law.brandwand.innerFirewallMaxSpacing)? */
function fireWallNeed(plate: PlateContext, P: ProfileView): { minDist: Mm; maxSpacing: Mm } | null {
  const bw = P.tryGet('law.brandwand');
  if (!bw || !lArms(plate)) return null;
  const maxSpacing = mm(bw.innerFirewallMaxSpacing);
  return plateAxisLength(plate) > maxSpacing ? { minDist: mm(bw.innerCornerMinDistance), maxSpacing } : null;
}

export function partitionSkeleton(sk: Skeleton, plate: PlateContext, P: ProfileView, mix: MixTarget[], o: PartitionOptions): { partitions: SlotPartition[]; rejections: Rejection[] } {
  const rejections: Rejection[] = [];
  const { layout, bands, evalGeo, typesFor, transition, finalize, kNetOf, anchor } = makeEvaluator(sk, plate, P, mix, o);
  if (!layout.steps.length) {
    rejections.push(rejection('segmentDP', sk.key, 'A-03', 'Skelett ohne Wohnungsplätze'));
    return { partitions: [], rejections };
  }
  const firstStart = (layout.steps[0] as Step).start ?? 0;
  let beam = new Map<Mm, State[]>([[firstStart, [EMPTY_STATE]]]);
  for (let si = 0; si < layout.steps.length && beam.size; si++) {
    const step = layout.steps[si] as Step;
    const spec = step.spec;
    const types = typesFor(spec);
    if (step.type === 'one') {
      const next = new Map<Mm, State[]>();
      for (const [x, states] of beam) {
        const xl = step.start ?? x;
        for (const xr of step.walls) {
          if (xr <= xl && spec.minW > 0) continue;
          if (spec.minW > 0 && (xr - xl < spec.minW || xr - xl > spec.maxW)) continue;
          const g = evalGeo(si, spec, xl, xr);
          if (!g) continue;
          for (const st of states) for (const t of types) {
            const ns = transition(si, spec, st, xl, xr, g, t);
            if (ns) push(next, xr, ns);
          }
        }
      }
      beam = prune(next);
    } else {
      const endMap = new Map<Mm, State[]>();
      // RFC 024 § 6 Nr. 3: in the deep Laubengang a run of middle units may be empty (end unit next to the unit around
      // an inner core)
      if (spec.role === 'LGM' && step.ends?.length) for (const [x, states] of beam) if (step.ends.includes(x)) for (const st of states) push(endMap, x, st);
      let frontier = beam;
      for (let it = 0; it < step.max && frontier.size; it++) {
        const nf = new Map<Mm, State[]>();
        for (const [x, states] of frontier) {
          const xl = it === 0 && step.start !== undefined ? step.start : x;
          // RFC 023: a repeat may end at one of several walls (`ends`, the left wall of an L-shaped end slot)
          const endSet = step.ends?.length ? step.ends : [step.end];
          const cands = [...step.inner.filter((p) => p > xl && !endSet.includes(p)), ...endSet.filter((p) => p > xl)];
          for (const xr of cands) {
            const w = xr - xl;
            if (w < spec.minW || w > spec.maxW) continue;
            const g = evalGeo(si, spec, xl, xr);
            if (!g) continue;
            for (const st of states) for (const t of types) {
              const ns = transition(si, spec, st, xl, xr, g, t);
              if (ns) push(endSet.includes(xr) ? endMap : nf, xr, ns);
            }
          }
        }
        frontier = prune(nf);
      }
      beam = prune(endMap);
    }
  }

  let finals: State[] = [];
  for (const states of beam.values()) for (const s of states) finals.push(finalize(s));
  // Konzept Schritt 2b: inside an anchored division only a partition that fills every field counts (a shorter path that
  // reached an arm end before the last field is dropped).
  if (anchor) finals = finals.filter((s) => s.path.length === anchor.typeByField.length);
  finals.sort((a, b) => roundScore(a.cost) - roundScore(b.cost) || cmpStr(sig(a), sig(b)));
  // RFC 018 §1 (§ 30 Abs. 6 SächsBO / Art. 28 Abs. 6 BayBO): on a Winkelbau that needs an inner Brandwand, partitions
  // with an admissible Brandwand line ≥ 5 m from the inner corner (core/fireWall) come first – the others stay as
  // fallback (the fensterlose Eckwand is decided only by the windows of the detailed floor)
  const fw = fireWallNeed(plate, P);
  if (fw) {
    const okByState = new Map<State, boolean>();
    const kNet0: Record<string, number> = {};
    for (const s of finals.slice(0, FIREWALL_SCAN)) {
      const part = toPartition(sk, plate, P, layout, s, 0, o.pass, kNet0, bands);
      const cuts = fireWallCuts(plate, part.slots.map((sl) => sl.rects), sk.cores.map((c) => [c.rect]), sk.circulation.map((c) => c.rect), [], fw.maxSpacing);
      okByState.set(s, (cuts[0]?.d ?? -1) >= fw.minDist - 50);
    }
    if ([...okByState.values()].some(Boolean)) {
      const rank = (s: State) => (okByState.get(s) ? 0 : 1);
      finals.sort((a, b) => rank(a) - rank(b) || roundScore(a.cost) - roundScore(b.cost) || cmpStr(sig(a), sig(b)));
    } else {
      rejections.push(rejection('segmentDP', sk.key, 'LBO-BRANDWAND-ECKE', `Keine Aufteilung mit Brandwand ≥ ${fmtM(fw.minDist)} von der Innenecke (je Abschnitt ein Treppenhaus, Abschnitte ≤ ${fmtM(fw.maxSpacing)})`));
    }
  }
  const chosen: State[] = [];
  const seen = new Set<string>();
  const keyOf = (s: State) => s.path.map((p) => p.type).join() + '|' + s.path.map((p) => Math.round(p.xr / 625)).join();
  // diversity first: the best partition of every distinct unit-type multiset (a mix that is slightly off the target
  // can still be the only one whose units are derivable), then the remaining best ones
  const multisets = new Set<string>();
  for (const s of finals) {
    const ms = s.path.map((p) => p.type).sort().join();
    if (multisets.has(ms)) continue;
    multisets.add(ms);
    seen.add(keyOf(s));
    chosen.push(s);
    if (chosen.length >= o.K) break;
  }
  for (const s of finals) {
    if (chosen.length >= o.K) break;
    const k = keyOf(s);
    if (seen.has(k)) continue;
    seen.add(k);
    chosen.push(s);
  }
  chosen.sort((a, b) => roundScore(a.cost) - roundScore(b.cost) || cmpStr(sig(a), sig(b)));
  if (!chosen.length) {
    rejections.push(
      rejection('segmentDP', sk.key, 'A-04', 'Keine zulässige Wohnungsaufteilung: Mindestbreiten, Eingänge am Podest oder Förderband nicht erfüllbar', {
        measured: layout.steps.length,
      }),
    );
    return { partitions: [], rejections };
  }

  // k_net table used
  const typologies = [...new Set(Object.values(sk.typologyByArm))].sort(cmpStr);
  const kNet: Record<string, number> = {};
  for (const typ of typologies) for (const t of UNIT_TYPE_KEYS) kNet[`${typ}|${t}`] = kNetOf(typ, t);

  const partitions = chosen.map((s, k) => toPartition(sk, plate, P, layout, s, k, o.pass, kNet, bands, anchor));
  return { partitions, rejections };
}

function mirrorRects(rs: Rect[], axis: 'x' | 'y', sum: Mm): Rect[] {
  return sortRects(rs.map((r) => (axis === 'x' ? { x0: sum - r.x1, y0: r.y0, x1: sum - r.x0, y1: r.y1 } : { x0: r.x0, y0: sum - r.y1, x1: r.x1, y1: sum - r.y0 })));
}

function sameRects(a: Rect[], b: Rect[]): boolean {
  return a.length === b.length && a.every((r, i) => {
    const q = b[i] as Rect;
    return r.x0 === q.x0 && r.y0 === q.y0 && r.x1 === q.x1 && r.y1 === q.y1;
  });
}

/** RFC 022: contact with the end face of a corridor (the side across its long axis), if a slot rect has one. */
function endFaceEntry<E extends { seg: Segment; len: Mm; circ: CirculationSpace; rectIndex: number }>(rects: readonly Rect[], circ: readonly CirculationSpace[], e0: E): E | null {
  for (const c of circ) {
    if (c.kind !== 'CORRIDOR') continue;
    const horiz = c.rect.x1 - c.rect.x0 >= c.rect.y1 - c.rect.y0;
    for (let i = 0; i < rects.length; i++) {
      const s = sharedSegment(rects[i] as Rect, c.rect);
      if (!s) continue;
      const vertical = s.a.x === s.b.x;
      if (vertical !== horiz) continue;
      const len = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
      if (len > 0) return { ...e0, seg: s, len, circ: c, rectIndex: i };
    }
  }
  return null;
}

/** Eingang eines Slots aus einer Podestkante (wie in partitionFromFields): Seite, Intervall im Slotrahmen, Podest, Strecke */
function entrySpecOf(r: Rect, e: { seg: Segment; circ: CirculationSpace }, bbox: Rect): Slot['entry'] {
  const side = sideOfSegment(r, e.seg);
  const iv = segInterval(e.seg);
  const off = side === 'S' || side === 'N' ? bbox.x0 : bbox.y0;
  return { side, interval: { lo: iv.lo - off, hi: iv.hi - off }, from: e.circ.id, local: { a: { ...e.seg.a }, b: { ...e.seg.b } } };
}

/** RFC 022: the entrance segment cut to `max`, kept at the end nearer the core centre. */
function clipEntry(seg: Segment, max: Mm, core: Rect): Segment {
  const horiz = seg.a.y === seg.b.y;
  const lo = horiz ? Math.min(seg.a.x, seg.b.x) : Math.min(seg.a.y, seg.b.y);
  const hi = horiz ? Math.max(seg.a.x, seg.b.x) : Math.max(seg.a.y, seg.b.y);
  if (hi - lo <= max) return seg;
  const cc = horiz ? (core.x0 + core.x1) / 2 : (core.y0 + core.y1) / 2;
  const [a, b] = Math.abs(cc - hi) <= Math.abs(cc - lo) ? [hi - max, hi] : [lo, lo + max];
  return horiz ? { a: { x: a, y: seg.a.y }, b: { x: b, y: seg.a.y } } : { a: { x: seg.a.x, y: a }, b: { x: seg.a.x, y: b } };
}

function toPartition(
  sk: Skeleton, plate: PlateContext, P: ProfileView, layout: FloorLayout, s: State, k: number, pass: 1 | 2,
  kNet: Record<string, number>, bands: Map<UnitTypeKey, UnitBand>, anchor?: PartitionAnchor,
): SlotPartition {
  const half = wallHalfOf(P);
  const slots: Slot[] = s.path.map((p, i) => {
    const rects = sortRects([...p.rects]);
    const bbox = bboxOf(rects);
    const e0 = entryContact(rects, layout.circulation, p.spec.entryFrom ? { kind: p.spec.entryFrom, minLen: layout.entryMin } : undefined);
    if (!e0) throw new RangeError('Slot ohne Eingang (DP-Invariante verletzt)');
    const core = sk.cores.find((c) => c.id === p.spec.coreId);
    const end = p.spec.entryEnd ? endFaceEntry(rects, layout.circulation, e0) : null;
    const e = end ?? (p.spec.entryMax && core ? { ...e0, seg: clipEntry(e0.seg, p.spec.entryMax, core.rect) } : e0);
    const side = sideOfSegment(rects[e.rectIndex] as Rect, e.seg);
    const iv = segInterval(e.seg);
    const off = side === 'S' || side === 'N' ? bbox.x0 : bbox.y0;
    const facadeIds = [...new Set(rects.flatMap((r) => (['S', 'N', 'W', 'E'] as const).flatMap((sd) => facadesOnRectSide(plate.facades, half, r, sd))))].sort(cmpStr);
    const ub = bands.get(p.type) as UnitBand;
    return {
      id: makeId('slot', i),
      index: i,
      armId: p.spec.armId,
      unitType: p.type,
      kind: p.spec.kind,
      rects,
      bbox,
      entry: { side, interval: { lo: iv.lo - off, hi: iv.hi - off }, from: e.circ.id, local: { a: { ...e.seg.a }, b: { ...e.seg.b } } },
      facadeIds,
      partyNeighbourSlotIds: [],
      targetArea: ub.target,
      areaBand: [ub.band[0], ub.band[1]],
      areaEstimate: p.areaEst,
    };
  });
  // party neighbours
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i] as Slot;
      const b = slots[j] as Slot;
      const touch = a.rects.some((r) => b.rects.some((q) => sharedSegment(r, q) !== null));
      if (touch) {
        a.partyNeighbourSlotIds.push(b.id);
        b.partyNeighbourSlotIds.push(a.id);
      }
    }
  }
  for (const sl of slots) sl.partyNeighbourSlotIds.sort(cmpStr);
  // mirrored pairs around a core (left ↔ right of the same core)
  for (let i = 0; i < s.path.length; i++) {
    const p = s.path[i] as PathEntry;
    if (p.spec.role !== 'Z2R' && p.spec.role !== 'Z3R' && p.spec.role !== 'Z4R') continue;
    const li = s.path.findIndex((q) => q.spec.coreId === p.spec.coreId && q.spec.role === (p.spec.role === 'Z2R' ? 'Z2L' : p.spec.role === 'Z3R' ? 'Z3L' : 'Z4L'));
    const l = s.path[li];
    const core = sk.cores.find((c) => c.id === p.spec.coreId);
    const frame = layout.frames.find((f) => f.id === p.spec.armId);
    if (!l || !core || !frame || l.type !== p.type) continue;
    const sum = frame.axis === 'x' ? core.rect.x0 + core.rect.x1 : core.rect.y0 + core.rect.y1;
    if (sameRects(mirrorRects(l.rects, frame.axis, sum), sortRects([...p.rects]))) (slots[i] as Slot).mirrorOfSlotId = (slots[li] as Slot).id;
  }
  const mixCounts: Partial<Record<UnitTypeKey, number>> = {};
  for (const sl of slots) mixCounts[sl.unitType] = (mixCounts[sl.unitType] ?? 0) + 1;
  const costTerms: Record<string, number> = {};
  for (const key of Object.keys(s.terms).sort()) costTerms[key] = roundScore(s.terms[key] as number);
  const signature = s.path.map((p) => `${p.type}@${p.xr}`).join(';');
  const id: Id = makeId('part', hashHex([sk.key, pass, signature]));
  const desc = slots.map((sl) => `${sl.unitType} (≈ ${fmtM2(sl.areaEstimate, 0)})`).join(' | ');
  // Konzept Schritt 3 (benannte Abweichung): per field, report where the realised type / wall left the anchored division.
  const deviations: TraceStep[] = [];
  if (anchor) {
    slots.forEach((sl, i) => {
      const want = anchor.typeByField[i];
      if (want !== undefined && want !== sl.unitType) {
        deviations.push(trace('segmentDP', 'ANCHOR_TYPE_DEVIATION', `Feld ${i + 1} (${sl.id}): Typ ${want}→${sl.unitType} – der verankerte Typ passt nicht in das Feld (benannte Abweichung, Konzept Schritt 3)`, ['A-04'], { field: i, from: want, to: sl.unitType }));
      }
      const wall = anchor.wallsMm[i];
      if (wall !== undefined && Math.abs((s.path[i] as PathEntry).xr - wall) > 1) {
        deviations.push(trace('segmentDP', 'ANCHOR_WALL_SHIFTED', `Feld ${i + 1} (${sl.id}): Wand verschoben um ${fmtM(Math.abs((s.path[i] as PathEntry).xr - wall))} (innerhalb ±${fmtM(anchor.tolMm)})`, ['A-04'], { field: i, shift: Math.round((s.path[i] as PathEntry).xr - wall) }));
      }
    });
  }
  return {
    id,
    skeletonId: sk.id,
    pass,
    kNet: { ...kNet },
    slots,
    mixCounts,
    cost: roundScore(s.cost),
    costTerms,
    trace: [
      trace('segmentDP', pass === 1 ? 'PARTITION' : 'PARTITION_PASS2', `Partition ${k + 1}${pass === 2 ? ' (Pass 2, kalibriertes k_net)' : ''}: ${desc}; globale DP über alle Trennwandlagen`, ['A-04', 'D-09'], {
        rank: k + 1, slots: slots.length, cost: roundScore(s.cost), rooms: slots.reduce((a, sl) => a + roomsOf(sl.unitType), 0),
      }),
      ...deviations,
    ],
  };
}

/** S13: median WoFlV / axis area per '<typology>|<unitType>' (rounded to 1e-4). */
export function calibrateKNet(samples: { typology: Typology; unitType: UnitTypeKey; axisAreaM2: M2; woflvM2: M2 }[]): Record<string, number> {
  const groups = new Map<string, number[]>();
  for (const s of samples) {
    if (!(s.axisAreaM2 > 0) || !(s.woflvM2 > 0)) continue;
    const k = `${s.typology}|${s.unitType}`;
    const l = groups.get(k);
    const r = s.woflvM2 / s.axisAreaM2;
    if (l) l.push(r);
    else groups.set(k, [r]);
  }
  const out: Record<string, number> = {};
  for (const k of [...groups.keys()].sort(cmpStr)) {
    const v = (groups.get(k) as number[]).sort((a, b) => a - b);
    const n = v.length;
    const med = n % 2 ? (v[(n - 1) / 2] as number) : ((v[n / 2 - 1] as number) + (v[n / 2] as number)) / 2;
    out[k] = Math.round(med * 1e4) / 1e4;
  }
  return out;
}

// =====================================================================================================================
// Dok. 41 Schritt 1d: Slots direkt aus den Feldern der Teilung (keine Projektion auf die Armachse, keine Wandsuche)
// =====================================================================================================================

/** Fangweite, mit der Feldkanten auf Arm- und Kernkanten gezogen werden (Außenwand der Engine 0,5 m + Raster). */
const FIELD_SNAP_MM = 650;
/**
 * Felder mit vom Nutzer gesetzten Grenzen (Dok. 52 E5, händische Teilung 03.12.2026): Kernlinien fangen nur in diesem Abstand. Eine
 * bewusst ≥ 0,5 m neben den Kern geschobene Trennwand bleibt, eine unveränderte Kante am Kern (Engine-Feld endet 0,3 m vor der
 * Kernlinie) rastet wie bei Engine-Feldern – sonst trägt kein Grundgerüst die Teilung („Kern oder Felder passen nicht zum Umriss“).
 */
const USER_CORE_SNAP_MM = 350;
/** größte Überlappung zweier Feldkacheln (Bounding-Boxen schräg geschnittener Felder), die zugeschnitten statt abgelehnt wird */
// 500 statt 300 (Prüfung 17.12.2026, Dresden Leipziger Straße): eine im Editor geteilte Eckwohnung rastete am Kern auf 10,50 m, das
// Nachbarstück blieb auf 10,875 m – 375 mm Überlappung, „Felder überlappen sich“. Unter einem Achsraster (625 mm) ist das ein
// Rasterversatz derselben Trennwand, keine echte Überlappung.
const FIELD_OVERLAP_TOL_MM = 500;
/** kleinste Kante einer Feldkachel nach dem Zuschnitt am Kern */
const FIELD_MIN_PIECE_MM = 625;
/** Mindestanteil der Armfläche, den Felder und Kerne zusammen belegen müssen */
const FIELD_COVER_MIN = 0.95;

/** r ohne c: bis zu vier Rechtecke (Streifen unter/über dem Schnitt in voller Breite, daneben links/rechts). */
function rectMinus(r: Rect, c: Rect): Rect[] {
  const ix0 = Math.max(r.x0, c.x0);
  const iy0 = Math.max(r.y0, c.y0);
  const ix1 = Math.min(r.x1, c.x1);
  const iy1 = Math.min(r.y1, c.y1);
  if (ix0 >= ix1 || iy0 >= iy1) return [r];
  const out: Rect[] = [];
  if (r.y0 < iy0) out.push({ x0: r.x0, y0: r.y0, x1: r.x1, y1: iy0 });
  if (iy1 < r.y1) out.push({ x0: r.x0, y0: iy1, x1: r.x1, y1: r.y1 });
  if (r.x0 < ix0) out.push({ x0: r.x0, y0: iy0, x1: ix0, y1: iy1 });
  if (ix1 < r.x1) out.push({ x0: ix1, y0: iy0, x1: r.x1, y1: iy1 });
  return out;
}

/**
 * Zerlegt die Vereinigung sich nicht überlappender Rechtecke in Streifen (waagrecht oder senkrecht geschnitten, die kleinere
 * Zerlegung gewinnt): an jeder Kante wird geschnitten, je Streifen fortlaufende Spannen gebildet, gleiche Spannen benachbarter
 * Streifen verschmolzen.
 */
export function fewestRects(rs: readonly Rect[]): Rect[] {
  const slabs = (rects: readonly Rect[], swap: boolean): Rect[] => {
    const T = (r: Rect): Rect => (swap ? { x0: r.y0, y0: r.x0, x1: r.y1, y1: r.x1 } : r);
    const src = rects.map(T);
    const ys = [...new Set(src.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
    const out: Rect[] = [];
    for (let k = 0; k + 1 < ys.length; k++) {
      const y0 = ys[k] as number, y1 = ys[k + 1] as number;
      const iv = src.filter((r) => r.y0 <= y0 && r.y1 >= y1).map((r) => [r.x0, r.x1] as [number, number]).sort((a, b) => a[0] - b[0]);
      const spans: [number, number][] = [];
      for (const [a, b] of iv) {
        const last = spans[spans.length - 1];
        if (last && a <= last[1]) last[1] = Math.max(last[1], b);
        else spans.push([a, b]);
      }
      for (const [a, b] of spans) {
        const prev = out.find((r) => r.y1 === y0 && r.x0 === a && r.x1 === b);
        if (prev) prev.y1 = y1;
        else out.push({ x0: a, y0, x1: b, y1 });
      }
    }
    return out.map(T);
  };
  const h = slabs(rs, false);
  const v = slabs(rs, true);
  return v.length < h.length ? v : h;
}

/** Streifen zwischen Kern und Fassade (Staffelecke): Kachel bis zu dieser Tiefe (mm) */
const CORE_STRIP_MAX_MM = 4500;

/** Fasst Rechtecke zusammen, die gemeinsam wieder ein Rechteck bilden (gleiche Spanne, gemeinsame Kante). */
function mergeRects(rs: Rect[]): Rect[] {
  const out = rs.map((r) => ({ ...r }));
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i] as Rect;
        const b = out[j] as Rect;
        const sameX = a.x0 === b.x0 && a.x1 === b.x1 && (a.y1 === b.y0 || b.y1 === a.y0);
        const sameY = a.y0 === b.y0 && a.y1 === b.y1 && (a.x1 === b.x0 || b.x1 === a.x0);
        if (!sameX && !sameY) continue;
        out[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        out.splice(j, 1);
        changed = true;
        break outer;
      }
    }
  }
  return out;
}

/**
 * Dok. 41 Schritt 1d: baut EINE Aufteilung unmittelbar aus den Feldern der verankerten Teilung. Jede Kachel wird in den
 * LOCAL-Rahmen gedreht, ihre Kanten werden auf Arm- und Kernkanten gezogen (±{@link FIELD_SNAP_MM}), der Kern des
 * Skeletts wird ausgeschnitten. Slot-Art aus Kachelzahl und Fassadenseiten, Eingang = längster Kontakt zum Podest.
 * Liefert keine Aufteilung (mit Begründung), wenn ein Feld keinen Eingang oder keine Fassade hat, sich Felder
 * überlappen oder die Fläche nicht gedeckt ist – der Aufrufer plant dann wie bisher.
 */
export function partitionFromFields(sk: Skeleton, plate: PlateContext, P: ProfileView, mix: MixTarget[], division: AnchoredDivision): { partitions: SlotPartition[]; rejections: Rejection[] } {
  const fail = (msg: string): { partitions: SlotPartition[]; rejections: Rejection[] } => ({ partitions: [], rejections: [rejection('skeleton', `${sk.key}|fields`, 'ANCHOR-FIELDS', `Felder der Teilung nicht direkt übernehmbar: ${msg}`)] });
  if (!division.fields.length) return fail('keine Felder');
  const layout = buildLayout(sk, plate, P);
  const frames = layout.frames;
  if (!frames.length) return fail('kein Arm');
  const half = wallHalfOf(P);
  const coreRects = layout.cores.map((c) => c.placement.rect);
  // Laubengang: Galeriestreifen ohne die Podeste (Erschließung, nie Wohnfläche)
  const galleryRects = layout.circulation.filter((c) => c.kind === 'GALLERY').map((c) => c.rect);
  // Mittelgang (Dok. 63): der Flur des Giebelspänners ist Erschließung wie die Galerie – Fanglinie, nie Wohnfläche, zählt zur Deckung
  const mittelgang = Object.values(sk.typologyByArm).some((t) => t === 'Mittelgang');
  // Dok. 78 G3: Punkthaus-Hochhaus – die Flurstreifen neben dem Hochhauskern ebenso
  if (mittelgang || sk.key.includes('|HH-Flur')) galleryRects.push(...layout.circulation.filter((c) => c.kind === 'CORRIDOR').map((c) => c.rect));
  // Laubengang: die Kante der Galerie liegt wie die Wandachse nicht auf dem 125-mm-Raster (Umriss − 0,35 − 1,50 m) – sie ist
  // eine Fanglinie wie Rahmen und Kerne, sonst bliebe zwischen Feld und Galerie ein Spalt (kein Eingang)
  const xs = [...frames.flatMap((f) => [f.rect.x0, f.rect.x1]), ...coreRects.flatMap((r) => [r.x0, r.x1]), ...galleryRects.flatMap((r) => [r.x0, r.x1])];
  const ys = [...frames.flatMap((f) => [f.rect.y0, f.rect.y1]), ...coreRects.flatMap((r) => [r.y0, r.y1]), ...galleryRects.flatMap((r) => [r.y0, r.y1])];
  const userXs = [...frames.flatMap((f) => [f.rect.x0, f.rect.x1]), ...galleryRects.flatMap((r) => [r.x0, r.x1])];
  const userYs = [...frames.flatMap((f) => [f.rect.y0, f.rect.y1]), ...galleryRects.flatMap((r) => [r.y0, r.y1])];
  const coreXs = coreRects.flatMap((r) => [r.x0, r.x1]);
  const coreYs = coreRects.flatMap((r) => [r.y0, r.y1]);
  const snapTo = (v: number, lines: readonly number[], near: readonly number[] = []): Mm => {
    let best = Math.round(v / GRID_MM) * GRID_MM;
    let dist = FIELD_SNAP_MM + 1;
    for (const l of lines) {
      const d = Math.abs(l - v);
      if (d < dist) {
        dist = d;
        best = l;
      }
    }
    for (const l of near) {
      const d = Math.abs(l - v);
      if (d <= USER_CORE_SNAP_MM && d < dist) {
        dist = d;
        best = l;
      }
    }
    return best;
  };
  // Eckkern im Gelenk (fester Kern der Teilung): Kanten, die an einer Fassade enden, rasten auf deren Innenlinie (vor der
  // Kernlinie – der feste Kern liegt 150 mm vor der Fassade, die Wohnung reicht bis zur Fassade); die Kacheln einer L-Wohnung
  // schließen Lücken bis FIELD_SNAP_MM (die Engine lässt zwischen Kernkante und Außenwand einen Wandstreifen)
  const jointCore = sk.cores.some((c) => c.position === 'joint' && c.fixed);
  const facadeLines = jointCore ? plate.facades.map((f) => facadeInnerLine(f, half)) : [];
  const snapEdge = (v: number, lines: readonly number[], axis: 'x' | 'y', lo: Mm, hi: Mm, near: readonly number[] = []): Mm => {
    if (jointCore) {
      let best: Mm | null = null;
      let dist = FIELD_SNAP_MM + 1;
      for (const l of facadeLines) {
        if (l.horizontal !== (axis === 'y')) continue;
        if (Math.min(l.hi, hi) - Math.max(l.lo, lo) <= 0) continue;
        const d = Math.abs(l.at - v);
        if (d < dist) {
          dist = d;
          best = l.at;
        }
      }
      if (best !== null) return best;
    }
    return snapTo(v, lines, near);
  };
  const closeTileGaps = (rs: Rect[]): Rect[] => {
    const out = rs.map((r) => ({ ...r }));
    for (let i = 0; i < out.length; i++) {
      for (let j = 0; j < out.length; j++) {
        if (i === j) continue;
        const a = out[i] as Rect;
        const b = out[j] as Rect;
        if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0 && b.y0 > a.y1 && b.y0 - a.y1 <= FIELD_SNAP_MM) a.y1 = b.y0;
        else if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0 && b.x0 > a.x1 && b.x0 - a.x1 <= FIELD_SNAP_MM) a.x1 = b.x0;
      }
    }
    return out;
  };
  const frameOf = (r: Rect): number => {
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    let fi = frames.findIndex((f) => cx >= f.rect.x0 && cx <= f.rect.x1 && cy >= f.rect.y0 && cy <= f.rect.y1);
    if (fi >= 0) return fi;
    let bestD = Infinity;
    frames.forEach((f, i) => {
      const dx = Math.max(f.rect.x0 - cx, 0, cx - f.rect.x1);
      const dy = Math.max(f.rect.y0 - cy, 0, cy - f.rect.y1);
      if (dx * dx + dy * dy < bestD) {
        bestD = dx * dx + dy * dy;
        fi = i;
      }
    });
    return fi;
  };

  interface Built { rects: Rect[]; bbox: Rect; type: UnitTypeKey; fi: number; fallbackType?: UnitTypeKey; patternIds?: string[]; below?: true }
  const built: Built[] = [];
  for (let i = 0; i < division.fields.length; i++) {
    const field = division.fields[i] as AnchoredDivision['fields'][number];
    const tiles = (field.rects?.length ? field.rects : [field.rect]).map((p) => polygonBBox(toLocal(p, plate.frameRotationDeg, plate.frameOrigin)));
    // Feld mit vom Nutzer gesetzten Grenzen (Dok. 52 E5): nicht auf Kernlinien rasten (eine um 0,5 m verschobene Trennwand neben
    // dem Kern spränge sonst zurück); Rahmen und Galerie bleiben Fanglinien
    const fx = field.user ? userXs : xs;
    const fy = field.user ? userYs : ys;
    // Kernlinien für Nutzerfelder nur in der Nähe (USER_CORE_SNAP_MM)
    const nx = field.user ? coreXs : [];
    const ny = field.user ? coreYs : [];
    let rects: Rect[] = tiles.map((t) => ({
      x0: snapEdge(t.x0, fx, 'x', t.y0, t.y1, nx), y0: snapEdge(t.y0, fy, 'y', t.x0, t.x1, ny), x1: snapEdge(t.x1, fx, 'x', t.y0, t.y1, nx), y1: snapEdge(t.y1, fy, 'y', t.x0, t.x1, ny),
    })).filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
    if (jointCore) rects = closeTileGaps(rects);
    for (const c of [...coreRects, ...galleryRects]) rects = rects.flatMap((r) => rectMinus(r, c));
    // Kacheln eines Felds vereinigen (Staging 01.12.2026, schiefe Ecke): die gedrehte Kachel des zweiten Schenkels hat an der Ecke
    // eine schräge Kante, ihr Hüllrechteck überdeckt den Streifen desselben L-Felds im Gelenk – doppelt gezählt zerfiel das Feld
    rects = rects.reduce<Rect[]>((acc, r) => [...acc, ...acc.reduce<Rect[]>((rest, a) => rest.flatMap((q) => rectMinus(q, a)), [r])], []);
    rects = mergeRects(rects).filter((r) => r.x1 - r.x0 >= FIELD_MIN_PIECE_MM && r.y1 - r.y0 >= FIELD_MIN_PIECE_MM);
    if (!rects.length) return fail(`Feld ${i + 1} liegt vollständig im Kern`);
    // L-Wohnung aus drei Kacheln (Staffelecke, Nutzer 17.12.2026: Engine-Teilung um den Eckkern): dieselbe Fläche in Streifen neu
    // zerlegen – ein L sind immer zwei Rechtecke, egal wie die Engine es gekachelt hat
    if (rects.length > 2) rects = fewestRects(rects).filter((r) => r.x1 - r.x0 >= FIELD_MIN_PIECE_MM && r.y1 - r.y0 >= FIELD_MIN_PIECE_MM);
    if (rects.length > 2) return fail(`Feld ${i + 1} zerfällt in ${rects.length} Rechtecke`);
    const sorted = sortRects(rects);
    const bbox = bboxOf(sorted);
    built.push({ rects: sorted, bbox, type: field.unitType, fi: frameOf(bbox), ...(field.fallbackType ? { fallbackType: field.fallbackType } : {}), ...(field.patternIds?.length ? { patternIds: [...field.patternIds] } : {}), ...(field.below ? { below: true as const } : {}) });
  }
  // Schiefe Abschnitte (Messung 12.11.2026, schief g1 b2): die Engine schneidet die Felder an schrägen Kanten – ihre
  // Bounding-Boxen überlappen sich dann um einen dünnen Streifen (≤ 0,25 m). Ein Streifen bis FIELD_OVERLAP_TOL_MM geht
  // zulasten des später gebauten Feldes (seine Kante rückt auf die Kante des früheren: gemeinsame Trennwand).
  for (let i = 0; i < built.length; i++) {
    for (let j = i + 1; j < built.length; j++) {
      const bj = built[j] as Built;
      let trimmed = false;
      for (const a of (built[i] as Built).rects) {
        for (const q of bj.rects) {
          const ox = Math.min(a.x1, q.x1) - Math.max(a.x0, q.x0);
          const oy = Math.min(a.y1, q.y1) - Math.max(a.y0, q.y0);
          if (ox <= 0 || oy <= 0 || Math.min(ox, oy) > FIELD_OVERLAP_TOL_MM) continue;
          if (oy <= ox) {
            if (a.y0 + a.y1 <= q.y0 + q.y1) q.y0 = a.y1;
            else q.y1 = a.y0;
          } else if (a.x0 + a.x1 <= q.x0 + q.x1) q.x0 = a.x1;
          else q.x1 = a.x0;
          trimmed = true;
        }
      }
      if (trimmed) {
        bj.rects = sortRects(bj.rects.filter((r) => r.x1 - r.x0 >= FIELD_MIN_PIECE_MM && r.y1 - r.y0 >= FIELD_MIN_PIECE_MM));
        if (!bj.rects.length) return fail(`Feld ${j + 1} liegt nach dem Überlappungsschnitt vollständig in einem anderen Feld`);
        bj.bbox = bboxOf(bj.rects);
      }
    }
  }
  const all = built.flatMap((b) => b.rects);
  if (overlapsAny(all)) return fail('Felder überlappen sich');
  const frameArea = rectsUnionArea(frames.map((f) => f.rect));
  // Laubengang: der Galeriestreifen (Erschließung) gehört zur Deckung wie die Kerne
  if (rectsUnionArea([...all, ...coreRects, ...galleryRects]) < FIELD_COVER_MIN * frameArea) return fail('Felder und Kerne decken die Platte nicht');

  const uOf = (b: Built): Mm => ((frames[b.fi] as ArmFrame).axis === 'x' ? b.bbox.x0 : b.bbox.y0);
  const vOf = (b: Built): Mm => ((frames[b.fi] as ArmFrame).axis === 'x' ? b.bbox.y0 : b.bbox.x0);
  built.sort((a, b) => a.fi - b.fi || uOf(a) - uOf(b) || vOf(a) - vOf(b));

  const bands = new Map<UnitTypeKey, UnitBand>();
  for (const b of built) if (!bands.has(b.type)) bands.set(b.type, unitBand(b.type, P, mix));
  const SIDES = ['S', 'N', 'W', 'E'] as const;
  // Typologie der Wohnungen aus der Teilung, nicht aus dem (nur tragenden) Skelett: nach Wohnungen je Kern. Sonst
  // liefen z. B. die einseitigen Wohnungen vor dem Kern als „Zweispänner" und die Muster für einseitige Wohnungen
  // (Drei-/Vierspänner) würden nie versucht (Messung 12.11.2026: alle Kontexte trugen 'Zweispaenner').
  const perCore = Math.round(built.length / Math.max(1, coreRects.length));
  // Laubengang der Teilung: alle Wohnungen hängen an der Galerie (Muster LG-*, C-H7), nicht an einem Spänner-Podest
  const gallerySkeleton = Object.values(sk.typologyByArm).some((t) => t === 'Laubengang');
  const fieldTypology: Typology = gallerySkeleton ? 'Laubengang' : mittelgang ? 'Mittelgang' : perCore <= 2 ? 'Zweispaenner' : perCore === 3 ? 'Dreispaenner' : 'Vierspaenner';
  const slots: Slot[] = [];
  for (let i = 0; i < built.length; i++) {
    const b = built[i] as Built;
    const frame = frames[b.fi] as ArmFrame;
    // Seiten mit belichteter Fassade: ein Abschnittsende an der Haustrennwand ('noWindows') zählt nicht (sonst gälte die
    // durchgesteckte Wohnung am Abschnittsende als Kopfwohnung mit drei Fassaden)
    const windowed = (id: Id): boolean => !(plate.facades.find((fc) => fc.id === id)?.tags ?? []).includes('noWindows');
    const facadeSides = SIDES.filter((sd) => b.rects.some((r) => facadesOnRectSide(plate.facades, half, r, sd).some(windowed)));
    if (!facadeSides.length) return fail(`Feld ${i + 1} (${b.type}) ohne Fassade`);
    const opposite = (facadeSides.includes('S') && facadeSides.includes('N')) || (facadeSides.includes('W') && facadeSides.includes('E'));
    // Laubengang: die Wohnung liegt zwischen Galerie und Gartenfassade wie im freien Laubengang-Slot ('dual', auch mit der Kerbe
    // hinter dem Kern und am Giebel); Eingang von der Galerie (der Galeriestreifen ist keine Fassade der Wohnung)
    const kind: SlotKind = gallerySkeleton ? 'dual' : b.rects.length === 2 ? 'L' : facadeSides.length >= 3 ? 'head' : facadeSides.length === 2 ? (opposite ? 'dual' : 'corner') : 'single';
    const pref = { kind: (gallerySkeleton ? 'GALLERY' : mittelgang ? 'CORRIDOR' : 'LANDING') as 'GALLERY' | 'CORRIDOR' | 'LANDING', minLen: layout.entryMin };
    // Staffelecke (Nutzerskizze 17.12.2026): im flachen Streifen vor dem Kern liegt ein Zimmer – der Eingang liegt an der Flanke des
    // Podests im tiefen Teil der L-Wohnung, auch wenn die Kante am Streifen länger ist
    const thin = (r: Rect) => Math.min(r.x1 - r.x0, r.y1 - r.y0) <= CORE_STRIP_MAX_MM;
    const deepIdx = b.rects.length === 2 && thin(b.rects[0]!) !== thin(b.rects[1]!) ? (thin(b.rects[0]!) ? 1 : 0) : -1;
    const deep = deepIdx >= 0 ? entryContact([b.rects[deepIdx]!], layout.circulation, pref) : null;
    let e = deep && deep.len >= layout.entryMin && deep.circ.kind === pref.kind ? { ...deep, rectIndex: deepIdx } : entryContact(b.rects, layout.circulation, pref);
    let eAlt: typeof e = null;
    // Nutzer 18.12.2026 (Neustadt Abschnitt 5 oben, 3-Zi-Ecke um den Kern: „Eingangstür an die rechte Wand“; „Die Wohnungstür sitzt
    // dort am Kern, wo die Diele am kürzesten wird“): eine L-Wohnung um die Kernecke betritt man an der Innenecke des L – von dort
    // erreicht die Diele beide Schenkel auf kürzestem Weg. Unter den Podestkanten beider Schenkel gilt die, die an der Innenecke
    // beginnt (die längste Kante lag 1,95 m davon entfernt, die Diele lief 23,8 m² am Kern entlang bis zur Fassade)
    if (deepIdx < 0 && b.rects.length === 2 && e && e.circ.kind === pref.kind) {
      const [r0, r1] = b.rects as [Rect, Rect];
      const cornersOf = (r: Rect) => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }];
      // Innenecke: eine Ecke des einen Rechtecks, die mitten auf einer Kante des anderen liegt
      const onEdge = (p: { x: number; y: number }, r: Rect) => ((p.y === r.y0 || p.y === r.y1) && p.x > r.x0 && p.x < r.x1) || ((p.x === r.x0 || p.x === r.x1) && p.y > r.y0 && p.y < r.y1);
      const inner = [...cornersOf(r1).filter((p) => onEdge(p, r0)), ...cornersOf(r0).filter((p) => onEdge(p, r1))][0] ?? null;
      const ends = (sg: Segment) => [sg.a, sg.b];
      const cands = [0, 1].map((k) => { const c = entryContact([b.rects[k]!], layout.circulation, pref); return c ? { ...c, rectIndex: k } : null; })
        .filter((c): c is NonNullable<typeof c> => !!c && c.len >= layout.entryMin && c.circ.kind === pref.kind);
      if (inner) {
        const dist = (s: Segment) => Math.min(...ends(s).map((q) => Math.abs(q.x - inner.x) + Math.abs(q.y - inner.y)));
        const best = [...cands].sort((p, q) => dist(p.seg) - dist(q.seg) || q.len - p.len)[0]!;
        if (dist(best.seg) < dist(e.seg)) {
          // die bisherige Podestkante bleibt Rückfall (Slot.entryAlt): Muster wie EK-4Zi-L-a sind auf sie ausgelegt
          eAlt = e;
          e = best;
        }
      }
    }
    if (!e || e.len < layout.entryMin) return fail(`Feld ${i + 1} (${b.type}) ohne Eingang am ${gallerySkeleton ? 'Laubengang' : mittelgang ? 'Flur' : 'Podest'}`);
    const side = sideOfSegment(b.rects[e.rectIndex] as Rect, e.seg);
    const iv = segInterval(e.seg);
    const off = side === 'S' || side === 'N' ? b.bbox.x0 : b.bbox.y0;
    const facadeIds = [...new Set(b.rects.flatMap((r) => SIDES.flatMap((sd) => facadesOnRectSide(plate.facades, half, r, sd))))].sort(cmpStr);
    const ub = bands.get(b.type) as UnitBand;
    const typ: Typology | undefined = sk.typologyByArm[frame.id] ?? sk.typologyByArm[Object.keys(sk.typologyByArm).sort(cmpStr)[0] as string];
    const axisM2 = b.rects.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / 1e6;
    slots.push({
      id: makeId('slot', i),
      index: i,
      armId: frame.id,
      unitType: b.type,
      ...(b.fallbackType ? { fallbackType: b.fallbackType } : {}),
      ...(b.patternIds ? { patternIds: b.patternIds } : {}),
      ...(b.below ? { below: true as const } : {}),
      kind,
      rects: b.rects,
      bbox: b.bbox,
      entry: { side, interval: { lo: iv.lo - off, hi: iv.hi - off }, from: e.circ.id, local: { a: { ...e.seg.a }, b: { ...e.seg.b } } },
      ...(eAlt ? { entryAlt: entrySpecOf(b.rects[eAlt.rectIndex] as Rect, eAlt, b.bbox) } : {}),
      facadeIds,
      partyNeighbourSlotIds: [],
      typology: fieldTypology,
      targetArea: ub.target,
      areaBand: [ub.band[0], ub.band[1]],
      areaEstimate: roundScore(axisM2 * (typ ? DEFAULT_KNET[typ] : 0.8)),
    });
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i] as Slot;
      const b = slots[j] as Slot;
      if (a.rects.some((r) => b.rects.some((q) => sharedSegment(r, q) !== null))) {
        a.partyNeighbourSlotIds.push(b.id);
        b.partyNeighbourSlotIds.push(a.id);
      }
    }
  }
  for (const sl of slots) sl.partyNeighbourSlotIds.sort(cmpStr);
  const mixCounts: Partial<Record<UnitTypeKey, number>> = {};
  for (const sl of slots) mixCounts[sl.unitType] = (mixCounts[sl.unitType] ?? 0) + 1;
  const signature = slots.map((sl) => `${sl.unitType}@${sl.rects.map((r) => `${r.x0},${r.y0},${r.x1},${r.y1}`).join('/')}`).join(';');
  const desc = slots.map((sl) => `${sl.unitType} ${sl.kind} (≈ ${fmtM2(sl.areaEstimate, 0)})`).join(' | ');
  const part: SlotPartition = {
    id: makeId('part', hashHex([sk.key, 'fields', signature])),
    skeletonId: sk.id,
    pass: 1,
    kNet: {},
    slots,
    mixCounts,
    cost: 0,
    costTerms: {},
    trace: [trace('segmentDP', 'PARTITION', `Aufteilung aus der Teilung übernommen (keine Wandsuche): ${desc}`, ['A-04'], { rank: 1, slots: slots.length, cost: 0, rooms: slots.reduce((a, sl) => a + roomsOf(sl.unitType), 0) })],
  };
  return { partitions: [part], rejections: [] };
}
