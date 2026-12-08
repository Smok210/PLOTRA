/**
 * RFC 019 – Bewertung in sechs Gruppen (Nutzer 04.11.2026, Abgleich mit dem Konzeptpapier: „berechenbare Kennzahlen als
 * gewichtbarer Score-Vektor“). S = G · Σ w_k · g_k; every former factor (B, Z, M, Q, E) now lives in one group, so each
 * deduction shows up in a bar of its own. This module holds the group vocabulary, the weights and the two new floor
 * figures (Fassadenlänge je m² WF, Versätze der Wohnungstrennwände); score.ts composes the groups.
 */
import type { ScoreGroupId, ScoreTermId, Wall } from '@/model';
import { clamp01 } from './terms';

export { GROUP_WEIGHTS, SCORE_GROUP_IDS, SCORE_GROUP_LABEL_DE, groupWeights } from '@/core';

/**
 * Terms per group; inside a group they keep the ratio of their rules.json weights (presets and user overrides of the
 * terms still act, but only inside their group). s_novelty is selection only and belongs to no group.
 */
export const GROUP_TERMS: Readonly<Record<ScoreGroupId, readonly ScoreTermId[]>> = {
  wirtschaft: ['s_eff'],
  verkehr: ['s_circ', 's_circ_waste', 's_graph'],
  licht: ['s_light', 's_sun', 's_aspect', 's_acoustic', 's_orient'],
  nutzung: ['s_furn', 's_size', 's_ar_module', 's_storage'],
  technik: ['s_shaft', 's_walls'],
  programm: [],
};

/**
 * RFC 020 (Nutzer 04.11.2026: „alle Vorschläge gut“) – shares inside each group. Flächen in Verkehrsfläche, Kosten in
 * Wirtschaftlichkeit (the stair core is no longer counted twice). [ANNAHME BKG-H, to be calibrated]
 */
export const MATRIX_PARTS = {
  wirtschaft: { ngf: 0.3, erschl: 0.3, fassade: 0.15, nass: 0.15, waende: 0.1 },
  verkehr: { gesamt: 0.5, wohnung: 0.3, ziele: 0.2 },
  licht: { belichtung: 0.45, zweiseitig: 0.25, sonne: 0.2, ruhe: 0.1 },
  // RFC 020 + 04.11.2026 („alle Räume möglichst rechteckförmig stärker gewichten“): Rechteck 0,10 from Möblierung/Proportion
  nutzung: { moebel: 0.35, raumgroessen: 0.25, proportion: 0.1, rechteck: 0.1, hierarchie: 0.1, abstell: 0.1 },
  technik: { schaechte: 0.35, abstand: 0.25, schotten: 0.2, fluchten: 0.2 },
  programm: { mix: 0.3 },
} as const;
/** „Mix strikt“: the mix share of programm. */
export const PROGRAMM_MIX_STRICT = 0.5;
/** Wandfluchten: per near miss (EV-FLUCHT) and unit. */
export const FLUCHT_PER_UNIT = 0.15;

/**
 * Design deductions (former factor Q, score.ts DESIGN_PENALTY) per group. A deduction used to hit the whole sum; in a
 * group of weight 0,10–0,20 it is scaled so that it still separates (calibrated on the golden floors, RFC 019 §4).
 */
export const RULE_GROUP: Readonly<Record<string, ScoreGroupId>> = {
  'EV-04': 'verkehr', 'EV-18': 'verkehr',
  // EV-STORAGE is no deduction (Nutzer 04.11.2026: „Abstellräume müssen nicht per se geplant werden, sondern vor allem,
  // wenn sie sich geometrisch ergeben, z. B. durch unbelichtete Flächen; Keller und Nischen zählen auch“) – a shortfall
  // only weighs through s_storage, which counts cellar and niches
  'B2-MAXAREA': 'nutzung', 'B2-ASPECT': 'nutzung', 'B-05': 'nutzung', 'EV-HWR': 'nutzung',
  'EV-KUECHE-GESCHLOSSEN': 'nutzung', 'EV-KUECHE-ZONE': 'nutzung',
  // EV-FLUCHT is measured in technik (s_fluchten) since RFC 020
  'EV-17': 'technik',
  // Regelwerk Umweltfaktoren: Ruhe und Besonnung (Gruppe Licht, darin s_acoustic/s_sun)
  'UMW-L1': 'licht', 'UMW-L3': 'licht', 'UMW-B3': 'licht', 'UMW-B6': 'licht',
};
export const GROUP_PENALTY_SCALE: Readonly<Record<ScoreGroupId, number>> = {
  // measured 04.11.2026: 2,5 / 3 / 4 drove nutzung to 0 on G4/G5 together with the listed deviations (no separation left)
  wirtschaft: 1, verkehr: 2, licht: 1, nutzung: 1.5, technik: 3, programm: 1,
};

/** Barrier-free checks (DIN 18040-2 related) for the separate value `barrierefrei` (not part of S). */
export const BF_RULE_IDS: ReadonlySet<string> = new Set([
  'LBO-BARRIEREFREI', 'FOE-BF-ALLE', 'EV-PASSAGE', 'EV-04',
  // DIN 18040-2 (checks/din18040.ts); BF-NACHWEIS ist nur Hinweis
  'BF-WOHNUNGSTUER', 'BF-TUEREN', 'BF-SANITAER-TUER', 'BF-FLUR', 'BF-BEWEGUNG', 'BF-FREISITZ', 'BF-STUFENLOS', 'BF-AUFZUG', 'BF-ERSCHLIESSUNG', 'BF-R', 'BF-EMPFEHLUNG',
]);

/** FloorMetrics.reportOnly key: facade length (m) per m² WF of the storey. */
export const FASSADE_KEY = 'fassadeProM2WF';
/** FloorMetrics.reportOnly key: number of jogs in the party walls. */
export const TRAGWERK_KEY = 'tragwerkVersatz';

/** s_fassade: 1 at ≤ 0,22 m/m², 0 at ≥ 0,40 m/m² (Riegel 25 × 13 m ≈ 0,29, Punkthaus 22 × 22 m ≈ 0,23). [ANNAHME BKG-H] */
export const FASSADE_FULL = 0.22;
export const FASSADE_ZERO = 0.4;
export function sFassade(perM2: number | undefined): number {
  if (perM2 === undefined || !(perM2 > 0)) return 1;
  return clamp01((FASSADE_ZERO - perM2) / (FASSADE_ZERO - FASSADE_FULL));
}

/** s_tragwerk: 1 − min(1, 0,15 · jogs). [ANNAHME BKG-H] */
export const TRAGWERK_PER_JOG = 0.15;
export function sTragwerk(jogs: number | undefined): number {
  return clamp01(1 - TRAGWERK_PER_JOG * Math.max(0, jogs ?? 0));
}

/** A party-wall piece shorter than this between two parallel party walls on different lines is a jog. */
export const JOG_MAX_MM = 2000;
const TOUCH_MM = 5;

/**
 * Jogs of the party walls (Schotten): a short party-wall piece whose two ends meet party walls perpendicular to it,
 * where those two run on different lines (a stepped Wohnungstrennwand). Core and outer walls do not count as partners,
 * so a party wall running round a core is no jog.
 */
export function partyWallJogs(walls: readonly Wall[]): number {
  const party = walls.filter((w) => w.kind === 'party');
  const horiz = (w: Wall) => Math.abs(w.a.y - w.b.y) <= TOUCH_MM;
  const onSeg = (p: { x: number; y: number }, w: Wall) => {
    const x0 = Math.min(w.a.x, w.b.x) - TOUCH_MM;
    const x1 = Math.max(w.a.x, w.b.x) + TOUCH_MM;
    const y0 = Math.min(w.a.y, w.b.y) - TOUCH_MM;
    const y1 = Math.max(w.a.y, w.b.y) + TOUCH_MM;
    return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  };
  let jogs = 0;
  for (const w of party) {
    const len = Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y);
    if (len >= JOG_MAX_MM) continue;
    const h = horiz(w);
    const perp = party.filter((p) => p !== w && horiz(p) !== h);
    const atA = perp.filter((p) => onSeg(w.a, p));
    const atB = perp.filter((p) => onSeg(w.b, p));
    if (!atA.length || !atB.length) continue;
    // the partners run on different lines (x for vertical walls, y for horizontal ones)
    const line = (p: Wall) => (h ? p.a.x : p.a.y);
    if (atA.some((pa) => atB.some((pb) => Math.abs(line(pa) - line(pb)) > TOUCH_MM))) jogs++;
  }
  return jogs;
}
