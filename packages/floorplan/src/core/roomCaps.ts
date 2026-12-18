/**
 * Room size targets and plausibility caps (m²) shared by gen/unit (zone search: allocation and evaluation; grammar
 * engine: area cost) and rules (B2-MAXAREA, review round 2), so that the generator and the report never disagree.
 *
 * Sources, in this order (AP-5, RFC 010/011):
 *  1. hard upper limits of the room spec (`RoomSpec.maxArea`, e.g. WC 3,8 m², D3) – always applied;
 *  2. storage option (D1): ABSTELL / HWR target from `ProjectOptions.storage` and rules.json `storage`;
 *  3. data priors (`ProfileView.roomPrior`, DE-scaled SD v3 targets and caps, RFC 010) when the profile has them;
 *  4. the built-in targets/caps below [ANNAHME BKG-H, Kalibrierung M4] as fallback (no priors.json).
 */
import type { M2, ProfileView, ProjectOptions, RoomType, StorageRules } from '@/model';
import { hwrApplianceM2 } from './storage';

/** Inputs of the target: the room spec (mode applied) and, for a Wohnküche, the parts it has to hold. */

/** Phase C Fixer 2: HWR cap as a multiple of the storage target of the project (D1, review: ≤ 1,4 × 5 m² = 7 m²). */
export const HWR_CAP_TARGET_FACTOR = 1.4;
/** Untergrenze der HWR-Obergrenze: 1,4 × 5 m² wie vor der Senkung des Stauraumziels auf 3 m² (17.12.2026) – das HWR
 *  braucht Platz für Waschmaschine und Trockner, unabhängig vom Stauraumziel */
export const HWR_CAP_MIN_M2 = 7;
/**
 * NUTZER 05.11.2026 („Range der Raumgrößen + max. 15 %, alles andere nicht zulässig“ – erst 25 %, dann 15 %, weil
 * 42 m² schon das obere Ende der Spanne einer 3-Zi-Wohnküche ist): an Aufenthaltsraum never exceeds its plausibility
 * range (cap per room type and room count, priors p90 / built-in) by more than this factor – HARD in the zone search
 * (every tier), in the grammar engine and in the report (B2-MAXAREA-HART, design-hard ⇒ G = 0); the surplus of a large
 * slot has to go into more rooms or another unit mix, never into a 60–110 m² Wohnküche.
 * Scope (ANNAHME, measured 05.11.2026 on G1–G5): Aufenthaltsräume and kitchens only. Diele, Flur, Bad, WC and
 * Abstellraum take the geometry residues today (with the limit on every room G4-BY lost all variants, G1/G2 their main
 * typologies); they follow as soon as the partition falls back to more units / a larger type.
 */
export const ROOM_OVER_HARD_FACTOR = 1.15;
/** Nutzer 17.12.2026 („Zimmer dürfen 16,7 qm groß sein“): ein Zimmer bis zu dieser Nettofläche verletzt die Raumhierarchie nicht, auch neben einem kleineren Schlafraum (m²) */
export const ZIMMER_FREE_M2 = 16.7;
/**
 * Nebenräume (Diele, Flur, Bad, Abstellraum/HWR): the zone search already stops at 1,5 × cap in its last tier
 * (NO_GROW_SOFT_MAX); the same bound is now hard for the grammar engine and the report as well (ANNAHME 05.11.2026:
 * the slot surplus went into 24-m² Dielen and 26-m² Abstellräume once the Aufenthaltsräume were capped). Tighter
 * bounds for them follow with the partition fallback (more units / larger type).
 */
export const ROOM_OVER_HARD_FACTOR_SIDE = 1.5;
/** room types under the tight limit (ROOM_OVER_HARD_FACTOR) */
export const HARD_CAP_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER']);
/** room types under the wide limit (ROOM_OVER_HARD_FACTOR_SIDE); WC keeps its hard maxArea (EV-WC-MAX) */
export const HARD_CAP_SIDE_TYPES: ReadonlySet<string> = new Set(['DIELE', 'FLUR', 'BAD', 'ABSTELL']);
export const hardCapApplies = (type: string): boolean => HARD_CAP_TYPES.has(type) || HARD_CAP_SIDE_TYPES.has(type);
/** the hard factor of a room type (0 = no hard limit) */
export const roomHardFactor = (type: string): number => (HARD_CAP_TYPES.has(type) ? ROOM_OVER_HARD_FACTOR : HARD_CAP_SIDE_TYPES.has(type) ? ROOM_OVER_HARD_FACTOR_SIDE : 0);
/** Hard upper area of a room of `type` from its plausibility cap (m² or mm², same unit as `cap`); Infinity without a limit. */
export const roomHardCap = (cap: number, type: string): number => { const k = roomHardFactor(type); return k > 0 ? cap * k : Number.POSITIVE_INFINITY; };
/** German label of the surplus of a type, e.g. „15 %“ */
export const roomHardPctDe = (type: string): string => `${Math.round((roomHardFactor(type) - 1) * 100)} %`;
export interface RoomTargetInput {
  effMinArea: number;
  targetArea?: number;
  softMinAreaByRooms?: Record<string, number>;
  /** WOHNKUECHE only: Wohnen soft minimum for the room count, dining rect and kitchen run incl. work strip (m²) */
  wohnenSoftMin?: number;
  diningM2?: number;
  kitchenM2?: number;
}

/**
 * Minimum area of a Wohnküche for `zimmer` rooms (m²): Wohnen soft minimum + dining rect (review round 2: the fixed
 * 20 m² of rules.json does not grow with the room count). The kitchen run may share the work strip with the dining
 * access zone, so it enters the target only.
 */
export function wohnkuecheMinM2(t: RoomTargetInput): number {
  return Math.max(t.effMinArea, (t.wohnenSoftMin ?? 0) + (t.diningM2 ?? 0));
}

/** Built-in soft target area of a room type for a unit with `zimmer` rooms (m²) – fallback without priors. */
export function roomTargetM2(type: RoomType, t: RoomTargetInput, zimmer: number): number {
  const softMin = t.softMinAreaByRooms?.[String(zimmer)];
  let target = t.targetArea ?? Math.max(t.effMinArea * 1.15, softMin ?? 0);
  if (type === 'DIELE') target = Math.max(t.effMinArea, 4 + zimmer);
  if (type === 'FLUR') target = 3;
  if (type === 'ABSTELL') target = 1.5;
  if (type === 'BAD') target = Math.max(t.effMinArea * 1.2, 5);
  if (type === 'WC') target = Math.max(t.effMinArea, 2);
  if (type === 'KUECHE') target = 8 + Math.max(0, zimmer - 2) * 1.5;
  if (type === 'WOHNKUECHE') target = Math.max(t.effMinArea, 22 + zimmer * 2, (t.wohnenSoftMin ?? 0) + (t.diningM2 ?? 0) + (t.kitchenM2 ?? 0));
  if (type === 'WOHNEN') target = Math.max(target, (softMin ?? t.effMinArea) * 1.15);
  // 1Zi: Wohn-Schlafraum (Template-Knoten w.minArea 20 m²) – weiches Ziel, ANNAHME BKG-H
  if (type === 'WOHNEN' && zimmer <= 1) target = Math.max(target, 22);
  return target;
}

/**
 * Built-in plausible upper net area of a room (m²); `merged` = merged room ('w+k', '+8 m²'). `hardMaxM2`
 * (RoomSpec.maxArea, e.g. WC 3,8 m² – D3) bounds the result when given.
 */
export function roomAreaCapM2(type: RoomType, targetM2: number, minM2: number, merged: boolean, hardMaxM2?: number | null): number {
  let cap: number;
  switch (type) {
    case 'BAD': cap = Math.max(9, targetM2 * 1.6); break;
    case 'WC': cap = 4.5; break;
    case 'ABSTELL': cap = 5; break;
    case 'KOCHNISCHE': cap = 8; break;
    case 'KUECHE': cap = Math.max(16, targetM2 * 1.6); break;
    case 'DIELE': cap = Math.max(12, targetM2 * 1.5); break;
    case 'FLUR': cap = 12; break;
    default: cap = Math.max(targetM2 * 1.5, minM2 * 1.6);
  }
  if (merged) cap += 8;
  return typeof hardMaxM2 === 'number' && hardMaxM2 > 0 ? Math.min(cap, hardMaxM2) : cap;
}

/** Target inputs of a room type (mode applied); a Wohnküche also gets Wohnen, dining rect and kitchen run (m²). */
export function roomTargetInputOf(P: ProfileView, type: RoomType, zimmer: number): RoomTargetInput {
  const spec = P.room(type);
  const t: RoomTargetInput = { effMinArea: spec.effMinArea };
  if (spec.targetArea !== undefined) t.targetArea = spec.targetArea;
  if (spec.softMinAreaByRooms) t.softMinAreaByRooms = spec.softMinAreaByRooms;
  if (type === 'WOHNKUECHE') {
    const w = P.room('WOHNEN');
    t.wohnenSoftMin = w.softMinAreaByRooms?.[String(zimmer)] ?? w.effMinArea;
    const dr = (P.tryGet('design.diningRectByRooms') ?? {})[String(Math.min(7, Math.max(1, zimmer)))];
    if (dr) t.diningM2 = dr[0] * dr[1];
    const modules = (P.tryGet('design.kitchenModulesByRooms') ?? {})[String(Math.min(7, Math.max(1, zimmer)))];
    if (modules !== undefined) t.kitchenM2 = modules * (P.tryGet('design.kitchenModuleWidth') ?? 0.6) * (0.6 + (P.tryGet('design.kitchenWorkStripDepth') ?? 1.2));
  }
  return t;
}

// ---------------------------------------------------------------------------------------------------------------------
// AP-5 / RFC 011: resolved room size (priors, hard caps, storage option)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Zielwerte des Büros nach Raumpilot (Nutzer 03.11.2026, `research/raumpilot-auswertung.md`): Wohnzimmer 18/18/20/22 m²
 * für 2–5 Zi (Raumpilot Grundlagen S. 228, DIN 18011 zurückgezogen), Zimmer „nutzungsneutral“ ≈ 14 m² (3,00 × 4,40 bzw.
 * 3,60 × 3,80 m, S. 308–311). Weiche Ziele über den Priors, keine Untergrenzen. Bewusst nicht in rules.json: eine
 * Änderung dort verlangt einen Neu-Ingest der Datenpipeline.
 */
export const QUALITY_TARGET_M2: Readonly<Partial<Record<RoomType, Readonly<Record<number, number>>>>> = {
  WOHNEN: { 2: 18, 3: 18, 4: 20, 5: 22 },
  ZIMMER: { 2: 14, 3: 14, 4: 14, 5: 14 },
};

/** Resolved size of one room of a unit (m²). */
export interface RoomSize {
  /** soft target area */
  targetM2: M2;
  /** plausibility cap (B2-MAXAREA, zone-search bound), already ≤ hardMaxM2 */
  capM2: M2;
  /** HARD upper limit (RoomSpec.maxArea, e.g. WC 3,8 m²); null = none. The storage caps of rules.json `storage`
   *  (roomCapM2, hwr.capM2) are plausibility caps (`capM2`), not hard limits. */
  hardMaxM2: M2 | null;
  /** preferred clear width from the priors (m), null without priors */
  widthM: number | null;
  /** where the target comes from (trace / provenance) */
  source: 'priors' | 'builtin' | 'storage';
}

export interface RoomSizeOpts {
  /** merged room ('k+e', 'e+w', 'k+e+w'): +8 m² on the cap (built-in rule, review round 1) */
  merged?: boolean;
  /** resolved project options (RFC 011); absent = no storage target (built-in / prior size of ABSTELL) */
  options?: ProjectOptions;
  /** the room is the HWR variant of ABSTELL (tag 'hwr') */
  hwr?: boolean;
  /** the unit also has an HWR (its counted area – area minus appliances – counts towards the ABSTELL target) */
  unitHasHwr?: boolean;
  /** the unit also has a separate ABSTELL room besides this HWR */
  unitHasAbstell?: boolean;
}

/**
 * Expected niche / built-in cupboard storage per unit (m²) when niches count (D1): one cupboard of the minimum niche
 * depth and twice the minimum niche width at a Diele/Flur end [ANNAHME BKG-H], only for units with ≥
 * NICHE_EXPECTED_FROM_ROOMS rooms (long Diele + Flur). Fixer round 2: the niches are MEASURED by the 'storageNiche'
 * probe of gen/detail and counted in the balance; smaller units size the storage room to the full target (separate
 * rooms never hurt, D1). Measured trade-off: with the estimate for every unit the zone search of G5 put the HWR, not
 * the bath, at the shaft (0 of 12 baths); without it for 4 Zi the Z2 4-Zi reference slot had no derivation.
 */
export function expectedNicheM2(sr: StorageRules | undefined, options: ProjectOptions, zimmer = NICHE_EXPECTED_FROM_ROOMS): number {
  if (!options.storage.countNiches || !sr || zimmer < NICHE_EXPECTED_FROM_ROOMS) return 0;
  return sr.niche.minDepth * 2 * sr.niche.minWidth * sr.countFactors.niche;
}
/** Units with at least this many rooms expect a niche at the Diele/Flur end (expectedNicheM2) [ANNAHME BKG-H]. */
export const NICHE_EXPECTED_FROM_ROOMS = 4;

/** HWR target area (m²): appliances side by side plus the clear depth in front of them (mode), ≥ hwr.minArea. */
export function hwrTargetM2(sr: StorageRules, mode: ProfileView['mode']): number {
  const [w, d] = sr.hwr.appliance;
  const clear = sr.hwr.clearDepth[mode] ?? sr.hwr.clearDepth.standard;
  const width = Math.max(sr.hwr.minWidth, w * sr.hwr.appliances);
  return Math.max(sr.hwr.minArea, width * (d + clear));
}

/**
 * Size of a room of `type` in a unit with `zimmer` rooms (m²), see the module header for the order of sources.
 * Deterministic and pure; used by gen/unit (params) and – for B2-MAXAREA – by rules (same numbers in report and search).
 */
export function roomSizeM2(P: ProfileView, type: RoomType, zimmer: number, o: RoomSizeOpts = {}): RoomSize {
  const spec = P.room(type);
  const minM2 = spec.effMinArea;
  const hardMaxM2 = typeof spec.maxArea === 'number' && spec.maxArea > 0 ? spec.maxArea : null;
  const merged = o.merged === true;
  let targetM2: number;
  let capM2: number;
  let widthM: number | null = null;
  let source: RoomSize['source'] = 'builtin';
  const prior = merged ? null : (P.roomPrior?.(type, zimmer) ?? null);
  if (prior && prior.targetM2 > 0 && prior.capM2 > 0) {
    targetM2 = Math.max(minM2, prior.targetM2);
    // the cap never falls below 1,2 × target (capFactorMin of the DE scaling) nor below 1,2 × the minimum area
    capM2 = Math.max(prior.capM2, targetM2 * 1.2, minM2 * 1.2);
    widthM = prior.widthM;
    source = 'priors';
  } else {
    targetM2 = roomTargetM2(type, roomTargetInputOf(P, type, zimmer), zimmer);
    capM2 = roomAreaCapM2(type, targetM2, minM2, merged);
  }
  // RFC 018 §3 (Raumpilot, Nutzer 03.11.2026): quality target by room count (Wohnen 18–22 m², Zimmer „nutzungsneutral“
  // 14 m²) – a floor over the prior / built-in target, never a hard minimum
  const qt = QUALITY_TARGET_M2[type]?.[zimmer];
  // only the target moves – the plausibility cap stays (raising it to 1,2 × target let G1-SN Zimmer grow to 18 m², measured)
  if (typeof qt === 'number' && qt > targetM2) targetM2 = Math.min(qt, capM2);
  // D1: storage room (separate ABSTELL / HWR) sized from the project option
  const sr = P.tryGet('design.storage');
  if (type === 'ABSTELL' && o.options?.storage.enabled && sr) {
    const st = o.options.storage;
    const appl = hwrApplianceM2(sr);
    if (o.hwr) {
      const t = hwrTargetM2(sr, P.mode);
      // Fixer round 2 (D1): an HWR alone carries the whole storage target – counted area = area − appliances
      // (core.storageBalance), so it is sized to target / f_HWR + appliances, never above the cap
      // 17.12.2026: wie beim Abstellraum hängt die Größe eines HWR ohne Abstellraum nicht am (kleineren) Stauraumziel,
      // sondern an der Zielgröße eines Abstellraums (roomTargetM2) plus Geräteplatz
      const needM2 = Math.max(0, st.targetM2 - st.cellarM2 * sr.countFactors.cellar - expectedNicheM2(sr, o.options, zimmer));
      const roomT = sr.roomTargetM2 !== undefined ? sr.roomTargetM2 - expectedNicheM2(sr, o.options, zimmer) : 0;
      const rest = o.unitHasAbstell ? 0 : Math.max(needM2, roomT) / Math.max(0.1, sr.countFactors.HWR) + appl;
      // Phase C Fixer 2: the HWR is capped at HWR_CAP_TARGET_FACTOR × the storage target (D1 5 m² ⇒ 7 m²; HWR of
      // 8,7–10,5 m² in G2/G5) and at rules.json storage.hwr.capM2
      const cap = Math.min(sr.hwr.capM2, Math.max(t, HWR_CAP_MIN_M2, HWR_CAP_TARGET_FACTOR * st.targetM2));
      targetM2 = Math.min(cap, Math.max(t, rest));
      capM2 = cap;
    } else {
      const hwrShare = o.unitHasHwr ? sr.countFactors.HWR * Math.max(0, hwrTargetM2(sr, P.mode) - appl) : 0;
      const need = st.targetM2 - st.cellarM2 * sr.countFactors.cellar - expectedNicheM2(sr, o.options, zimmer) - hwrShare;
      const inUnitMin = st.cellarM2 > 0 ? sr.minInUnitM2 : 0;
      // Nutzer 17.12.2026: ein Abstellraum, wenn es ihn gibt, ist 2,5–5 m² groß (Empfehlung) – auch wenn Keller und Nischen
      // den Rest des Stauraums schon decken; ob es ihn gibt, entscheidet die Geometrie (zones: Rückfall ohne Abstellraum)
      // Die Zielgröße des Raums hängt nicht am Stauraumziel der Wohnung (das entscheidet nur, ob der Stauraum reicht):
      // ein kleineres Ziel machte den Raum schmal und die Diele größer. Mit HWR daneben wird er kleiner, nie unter 2,5 m².
      const roomMin = sr.roomTargetMinM2 ?? 0;
      // ab 4 Zi liegt an Diele/Flur meist eine Nische (expectedNicheM2): der Raum wird um sie kleiner (wie bisher)
      const roomT = sr.roomTargetM2 !== undefined ? sr.roomTargetM2 - hwrShare - expectedNicheM2(sr, o.options, zimmer) : 0;
      targetM2 = Math.min(sr.roomCapM2, Math.max(minM2, inUnitMin, roomMin, roomT, need / Math.max(0.1, sr.countFactors.ABSTELL)));
      capM2 = sr.roomCapM2;
    }
    source = 'storage';
  }
  if (hardMaxM2 !== null) {
    capM2 = Math.min(capM2, hardMaxM2);
    targetM2 = Math.min(targetM2, hardMaxM2);
  }
  capM2 = Math.max(capM2, targetM2);
  return { targetM2, capM2, hardMaxM2, widthM, source };
}

/** B2-ASPECT: message prefix of the weighted proportion finding (rules/checks/design → score/deviations, 02.11.2026). */
export const ASPECT_DEVIATION_PREFIX = 'Proportion: ';
