/**
 * Storage balance of a unit (RFC 011, D1) – shared by rules (EV-STORAGE, B-09, LBO-ABSTELL) and score (s_storage,
 * UnitMetrics.storage), so that the report and the score never disagree. Pure; areas in m².
 *
 *   counted = f_ABSTELL · Σ ABSTELL (ohne HWR) + f_HWR · Σ max(0, HWR − Geräte) + f_niche · Σ Nischen (wenn countNiches)
 *             + f_cellar · Keller
 *   inUnit  = Σ ABSTELL + Σ HWR + Σ Nischen (wenn countNiches)        – Fläche IN der Wohnung (ungewichtet)
 *
 * Factors from rules.json `storage.countFactors` (ABSTELL 1,0 · HWR 1,0 · Nische 1,0 · Keller 1,0, ANNAHME);
 * Geräte = Stellfläche der Geräte im HWR (storage.hwr.appliances × appliance, Standard 2 × 0,60 × 0,60 = 0,72 m²):
 * Fixer round 2 (D1, „kann auch als HWR bezeichnet werden“) – an HWR counts as storage with everything but the
 * appliance footprint; the former factor 0,5 made an HWR-only unit fail EV-STORAGE on a room the generator had sized.
 * The target is the project option `storage.targetM2` (Bürostandard 3,0 m² seit 17.12.2026, vorher 5,0 m²; kein Rechtswert).
 */
import type { M2, StorageOptions, StorageRules } from '@/model';

export interface StorageRoomInput {
  /** room id; rooms in `nicheRoomIds` of storageBalance count as niche, not as room */
  id?: string;
  type: string;
  variant?: string | undefined;
  areaNet: M2;
}

export interface StorageBalanceM2 {
  roomM2: M2;
  hwrM2: M2;
  nicheM2: M2;
  cellarM2: M2;
  countedM2: M2;
  targetM2: M2;
  inUnitM2: M2;
}

/** Rounds to 0.01 m² (stable JSON, same rounding everywhere). */
const r2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * Fixer round 1 (D1, review Phase B): a separate storage room needs a door and a usable size; an ABSTELL without a
 * door (open alcove at the Diele) or narrower than this / longer than STORAGE_ROOM_MAX_ASPECT is a niche or a built-in
 * cupboard: it is labelled as such, recorded as a 'storageNiche' probe of its own room and counted as niche.
 * 1,10 m = shelf 0,40–0,50 m + access 0,60–0,70 m [ANNAHME BKG-H].
 */
export const STORAGE_ROOM_MIN_WIDTH_MM = 1100;
/** Maximum aspect of a separate storage room (longer side / shorter side) [ANNAHME BKG-H]. */
export const STORAGE_ROOM_MAX_ASPECT = 2.0;
/** Labels of ABSTELL rooms that count as niche (doorless alcove / narrow built-in cupboard). */
export const STORAGE_NICHE_LABEL_DE = 'Abstellnische';
export const STORAGE_CUPBOARD_LABEL_DE = 'Einbauschrank';
/**
 * Phase C Fixer 2 (review: 6-m² „Einbauschrank“ with a door, 5-m² „Abstellnischen“ without one counted towards D1):
 *  - with a door: an Einbauschrank is at most STORAGE_CUPBOARD_MAX_DEPTH_MM deep (niche); deeper ⇒ Abstellraum (room);
 *  - without a door: a niche is at most STORAGE_NICHE_MAX_AREA_M2 or at most STORAGE_NICHE_MAX_DEPTH_MM deep; a larger
 *    open alcove is part of the Diele (label STORAGE_OPEN_BAY_LABEL_DE) and counts as circulation, not as storage.
 */
export const STORAGE_CUPBOARD_MAX_DEPTH_MM = 650;
export const STORAGE_NICHE_MAX_AREA_M2 = 1.5;
export const STORAGE_NICHE_MAX_DEPTH_MM = 800;
export const STORAGE_OPEN_BAY_LABEL_DE = 'Dielennische (offen)';

/**
 * Phase E (review r0-3): an open alcove of the Diele (ABSTELL without a door above the niche limits, labelled by
 * gen/detail classifyStorage) is circulation – in the circulation share, s_circ_waste and EV-FLUR-STICH.
 */
export function isOpenBay(r: { type: string; label_de: string }): boolean {
  return r.type === 'ABSTELL' && r.label_de === STORAGE_OPEN_BAY_LABEL_DE;
}

/** DIELE, FLUR or an open alcove of the Diele (isOpenBay). */
export function isCirculationRoom(r: { type: string; label_de: string }): boolean {
  return r.type === 'DIELE' || r.type === 'FLUR' || isOpenBay(r);
}

/**
 * Floor area of the appliances of an HWR (m²): storage.hwr.appliances × appliance width × depth (2 × 0,60 × 0,60 m =
 * 0,72 m²). It is the only part of an HWR that does not count as storage (D1, Fixer round 2).
 */
export function hwrApplianceM2(sr: Pick<StorageRules, 'hwr'> | undefined | null): M2 {
  if (!sr) return 0;
  const [w, d] = sr.hwr.appliance;
  return Math.max(0, sr.hwr.appliances * w * d);
}

/** Counted storage of one HWR of `areaM2` (m²): f_HWR · max(0, area − appliance footprint). */
export function hwrCountedM2(areaM2: number, factors: StorageRules['countFactors'], applianceM2: number): M2 {
  return factors.HWR * Math.max(0, areaM2 - Math.max(0, applianceM2));
}

/** Ids of rooms that carry a passing 'storageNiche' probe of their own (ABSTELL rooms classified as niche). */
export function storageNicheRoomIds(probes: readonly { roomId: string; kind: string; pass: boolean }[]): Set<string> {
  const out = new Set<string>();
  for (const p of probes) if (p.kind === 'storageNiche' && p.pass) out.add(p.roomId);
  return out;
}

/**
 * Storage balance from the unit's rooms, the niche area (m², from 'storageNiche' probes) and the options.
 * ABSTELL rooms listed in `nicheRoomIds` (storageNicheRoomIds of the unit's probes) are counted as niche only.
 * Returns the UnitMetrics.storage shape (rounded to 0.01 m²).
 */
export function storageBalance(
  rooms: readonly StorageRoomInput[],
  nicheM2: number,
  options: Pick<StorageOptions, 'targetM2' | 'cellarM2' | 'countNiches'>,
  factors: StorageRules['countFactors'],
  nicheRoomIds?: ReadonlySet<string>,
  /** appliance footprint deducted from every HWR (hwrApplianceM2 of rules.json storage; 0 = none) */
  hwrApplianceDeductM2 = 0,
): StorageBalanceM2 {
  let room = 0;
  let hwr = 0;
  let hwrCounted = 0;
  for (const r of rooms) {
    if (r.type !== 'ABSTELL') continue;
    // classified as niche: its area is part of nicheM2 (storageNiche probe), not a separate room
    if (r.id !== undefined && nicheRoomIds?.has(r.id)) continue;
    if (r.variant === 'HWR') {
      hwr += r.areaNet;
      hwrCounted += hwrCountedM2(r.areaNet, factors, hwrApplianceDeductM2);
    } else room += r.areaNet;
  }
  const niche = options.countNiches ? Math.max(0, nicheM2) : 0;
  const cellar = Math.max(0, options.cellarM2);
  const counted = factors.ABSTELL * room + hwrCounted + factors.niche * niche + factors.cellar * cellar;
  return {
    roomM2: r2(room),
    hwrM2: r2(hwr),
    nicheM2: r2(niche),
    cellarM2: r2(cellar),
    countedM2: r2(counted),
    targetM2: r2(Math.max(0, options.targetM2)),
    inUnitM2: r2(room + hwr + niche),
  };
}

/** Area (m²) of axis-parallel placements in mm (e.g. FurnitureProbe.placements of 'storageNiche'), overlaps not removed. */
export function placementsAreaM2(rects: readonly { x0: number; y0: number; x1: number; y1: number }[]): M2 {
  let a = 0;
  for (const r of rects) a += Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
  return a / 1e6;
}

/**
 * Niche area (m²) of a unit from its 'storageNiche' probes (gen/detail, design.storage.niche): placements of passing
 * probes = realised niches / built-in cupboards (ANNAHME: not alternatives like bed positions).
 */
export function nicheAreaM2(probes: readonly { kind: string; pass: boolean; placements: readonly { x0: number; y0: number; x1: number; y1: number }[] }[]): M2 {
  let a = 0;
  for (const p of probes) if (p.kind === 'storageNiche' && p.pass) a += placementsAreaM2(p.placements);
  return a;
}

/**
 * Garderobe (Nutzer 04.11.2026: „Platz für eine Garderobe an der Wohnungstrennwand im Eingangsbereich“): the Diele
 * within this reach of the entrance door is the wardrobe zone – its free end behind the door is no dead end (EV-FLUR-STICH,
 * s_circ_waste). [ANNAHME BKG-H]
 */
export const GARDEROBE_REACH_MM = 1500;
