/**
 * Golden floors G7–G11 with rare plate shapes (design/strategie-engine.md §13.4, RFC 014 E2): spitzwinkliger Riegel,
 * Riegel mit Knick 15°, tiefer Riegel 16 m, Kopfbau, Rundung (polygonal angenähert). Own geometry (no Swiss plan),
 * common parameters as G1–G6 (seed 20261030, 15 variants, effort 'normal', preset 'Default', 3,00 m / 0,25 m).
 *
 * `GoldenId` (model) covers G1–G6 only; these fixtures therefore carry their own id type and their own hash file
 * (`hashes-rare.json`, written only by `npm run golden:update`). Expectations of §13.4 that need generator work of
 * Phase D/E (strategies, local grids, Sonderlösung labels) are known gaps here: they warn unless BKG_STRICT_GOLDEN=1.
 */
import type { GenInput, MixTarget, Polygon, StateId } from '@/model';
import { MODEL_SCHEMA_VERSION } from '@/model';
import { fundingOf } from '../fixtures/builders';

export type RareGoldenId = 'G7-SPITZ-40x12.5' | 'G8-KNICK15-2x20' | 'G9-TIEF-36x16' | 'G10-KOPF-24x13' | 'G11-RUND-R8';
export const RARE_GOLDEN_IDS: readonly RareGoldenId[] = ['G7-SPITZ-40x12.5', 'G8-KNICK15-2x20', 'G9-TIEF-36x16', 'G10-KOPF-24x13', 'G11-RUND-R8'];

/** Known gaps of the rare fixtures (key → reason), see GoldenGap in fixtures.ts. */
export type RareGapKey = 'minVariants' | 'noN1' | 'kopfNoWindowsWest' | 'precheckOk' | 'invariants' | 'statuteHard' | 'residualShare';

export interface RareGoldenCase {
  id: RareGoldenId;
  state: StateId;
  title_de: string;
  input: GenInput;
  /** minimum number of variants (§13.4 implies a solvable plate: ≥ 1; 3 as for G1–G5) */
  minVariants: number;
  /** §13.4 G7: no N1 approximation finding (needs a non-rectilinear plate model) */
  noN1?: boolean;
  /** §13.4 G10: no window on the party wall (west, outward azimuth 270°) */
  noWindowsAzimuth?: number;
  knownGaps: { key: RareGapKey; reason_de: string }[];
}

const mm = (m: number): number => Math.round(m * 1000);
const poly = (pts: readonly (readonly [number, number])[]): Polygon => ({ outer: pts.map(([x, y]) => ({ x: mm(x), y: mm(y) })) });
const mix = (...xs: [MixTarget['unitType'], number][]): MixTarget[] => xs.map(([unitType, share]) => ({ unitType, share }));

function base(state: StateId, outline: Polygon, storeys: number, m: MixTarget[], facadeTags?: GenInput['facadeTags']): GenInput {
  const g: GenInput = {
    schemaVersion: MODEL_SCHEMA_VERSION,
    outline,
    northDeg: 0,
    state,
    funding: fundingOf(state),
    mode: 'standard',
    building: { storeys, storeyHeight: 3000, slabThickness: 250, topFloorFFL: (storeys - 1) * 3000 },
    mix: m,
    preset: 'Default',
    nVariants: 15,
    seed: 20261030,
    effort: 'normal',
    exploration: false,
  };
  if (facadeTags) g.facadeTags = facadeTags;
  return g;
}

/** Quarter circle R = 8 m about (22, 8) from (22, 0) to (30, 8) in 8 segments (§13.4 G11). */
function arcPoints(): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 1; k < 8; k++) {
    const t = (-90 + k * 11.25) * (Math.PI / 180);
    out.push([22 + 8 * Math.cos(t), 8 + 8 * Math.sin(t)]);
  }
  return out;
}

/** Shared gap: the plate analysis (gen/floor/plate.ts) approximates angled edges rectilinearly (N1) – §13.4 asks for a
 *  plate model with local grids and angle-aware units (strategie-engine §5, ES-GE operators). */
const GAP_N1 = 'Platte wird rechtwinklig angenähert (N1); lokale Raster / ES-GE-Operatoren fehlen (strategie-engine §5)';

function inputOf(id: RareGoldenId, state: StateId): Omit<RareGoldenCase, 'state' | 'knownGaps'> & { knownGaps?: RareGoldenCase['knownGaps'] } {
  switch (id) {
    case 'G7-SPITZ-40x12.5':
      return {
        id, title_de: 'Spitzwinkliger Riegel 40 × 12,5 m (≈ 60° an der Westspitze)', minVariants: 3, noN1: true,
        input: base(state, poly([[0, 0], [40, 0], [40, 12.5], [7.2, 12.5]]), 4, mix(['2Zi', 0.3], ['3Zi', 0.4], ['4Zi', 0.3])),
      };
    case 'G8-KNICK15-2x20':
      return {
        id, title_de: 'Riegel mit Knick 15°, zwei Arme je 20 m, Tiefe 12,5 m', minVariants: 3,
        input: base(state, poly([[0, 0], [20, 0], [39.32, 5.18], [36.08, 17.25], [18.36, 12.5], [0, 12.5]]), 5, mix(['3Zi', 0.5], ['4Zi', 0.5])),
      };
    case 'G9-TIEF-36x16':
      return {
        id, title_de: 'Tiefer Riegel 36 × 16 m', minVariants: 3,
        input: base(state, poly([[0, 0], [36, 0], [36, 16], [0, 16]]), 4, mix(['2Zi', 0.3], ['3Zi', 0.4], ['4Zi', 0.3])),
      };
    case 'G10-KOPF-24x13':
      // west edge (index 3) is the party wall to the neighbour: no windows
      return {
        id, title_de: 'Kopfbau 24 × 13 m, Westseite Brandwand', minVariants: 3, noWindowsAzimuth: 270,
        input: base(state, poly([[0, 0], [24, 0], [24, 13], [0, 13]]), 5, mix(['3Zi', 0.5], ['4Zi', 0.5]), [{ edgeIndex: 3, tags: ['noWindows'] }]),
      };
    case 'G11-RUND-R8':
      return {
        id, title_de: 'Rundung R = 8 m (8 Segmente), Riegel 30 × 14 m', minVariants: 3,
        input: base(state, poly([[0, 0], [22, 0], ...arcPoints(), [30, 8], [30, 14], [0, 14]]), 4, mix(['2Zi', 0.4], ['3Zi', 0.6])),
      };
  }
}

/**
 * Known gaps measured on 2026-10-31 (rules 1.3.0; updated in Phase E Integrator round 1). Each entry warns instead of failing; remove it
 * as soon as the check passes (the test prints a hint).
 */
const GAP_RESIDUAL = 'Restfläche über 10 % des Umrisses: Keil/Rundung nur ausgeklammert und schraffiert gezeichnet, keine polygonale Randstrategie (Trapez-/Polygonraum, Loggia im Keil, Erkerraum an der Rundung) – Fixer 1, gemessen 02.11.2026';
const GAP_OTHER = 'Plattenanalyse: rechtwinklige Näherung ergibt shapeClass „other“ ⇒ 0 Skelette, keine Variante (gemessen 31.10.2026)';
const RARE_GAPS: Partial<Record<`${RareGoldenId}|${StateId}` | RareGoldenId, RareGoldenCase['knownGaps']>> = {
  // Integrator round 1 (Phase E): fringe pruning (plate.ts pruneFringe) – G7/G11 now give ≥ 3 variants; the wedge /
  // rounding is a Restfläche (PLATTE-FORM finding), still approximated rectilinearly (N1)
  // Fixer 1: a fixture counts as solved only with a Restfläche ≤ RESIDUAL_MAX_SHARE of the outline; the wedge/curve is
  // drawn (hatched, m², PLATTE-FORM) but not used – polygon-aware edge strategies (trapezoid rooms, loggia in the wedge,
  // bay room on the curve) are missing
  'G7-SPITZ-40x12.5': [{ key: 'noN1', reason_de: GAP_N1 }, { key: 'residualShare', reason_de: GAP_RESIDUAL }],
  'G11-RUND-R8': [{ key: 'residualShare', reason_de: GAP_RESIDUAL }],
  'G8-KNICK15-2x20': [{ key: 'minVariants', reason_de: `${GAP_OTHER}; Knick 15° zerfällt in 17 Arme, Ausklammern verlöre > 25 % – braucht je Arm einen eigenen Rahmen (lokale Raster)` }],
  // NUTZER 05.11.2026: G9 wird gesondert als Sechsspänner neu gefasst (anderer Chat); unter der harten Höchstfläche
  // liefern die 15,3 m tiefen Zwei-/Dreispänner-Slots kaum zulässige Wohnungen – bis dahin bekannte Lücke
  'G9-TIEF-36x16': [{ key: 'minVariants', reason_de: 'harte Höchstfläche 05.11.2026; G9 wird als Sechsspänner neu gefasst (Nutzer 05.11.2026)' }],
  'G7-SPITZ-40x12.5|BY': [{ key: 'minVariants', reason_de: 'harte Höchstfläche 05.11.2026: nur eine Variante innerhalb der Höchstflächen (Teilungs-Rückfall offen)' }],
};

export function rareGoldenCase(id: RareGoldenId, state: StateId = 'SN'): RareGoldenCase {
  const c = inputOf(id, state);
  return { ...c, state, knownGaps: [...(c.knownGaps ?? []), ...(RARE_GAPS[id] ?? []), ...(RARE_GAPS[`${id}|${state}`] ?? [])] };
}

export function rareGoldenMatrix(): RareGoldenCase[] {
  return RARE_GOLDEN_IDS.flatMap((id) => (['SN', 'BY'] as const).map((s) => rareGoldenCase(id, s)));
}

export const rareHashKey = (c: Pick<RareGoldenCase, 'id' | 'state'>): string => `${c.id}|${c.state}`;
