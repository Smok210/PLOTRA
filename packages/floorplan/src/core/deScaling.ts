/**
 * Two-step DE scaling of room areas (RFC 010 R2, datensaetze-integration §1.1 Nr. 2–4, Kritik-Runde §6.3 T4) –
 * the app port of the reference function `datapipeline/bkgh_data/de_scaling.py`. Same inputs ⇒ same outputs
 * (cross-checked against values recorded from the Python reference: src/rules/priors.test.ts and
 * src/rules/__fixtures__/de-scaling-reference.json). Pure, deterministic, no I/O. ANNAHME (formula, §1.1):
 *
 *     net_DE(z)  = WoFlV-Ziel(z) − 0,25 · Freisitz_p50(z)                                       (WoFlV § 4)
 *     Stufe 1    target(t) = max(minArea(t), area_p50_CH(t, z))           für t ∈ {SCHLAFEN, ZIMMER}
 *                (area_p50_CH aus deCorrection.individualAreaM2: Hauptschlafraum / übrige Nachträume)
 *     Stufe 2    R(z) = net_DE(z) − Σ Individualräume;  w(g) = share_p50(g) / Σ_{g im Programm} share_p50
 *                target(g) = max(minArea(g), w(g) · max(R, 0) / Anzahl(g))   je Raum der Restgruppe g
 *     Deckel     cap(t) = max(1,2 · target ; target · p90/p50)
 *
 * Iteration order and summation order follow the Python reference (programme keys sorted), so the floating point
 * results are bit-identical.
 */

export const DE_INDIVIDUAL_TYPES: readonly string[] = ['SCHLAFEN', 'ZIMMER'];

export interface DeScaledRoom {
  /** room type (stage 1) or remainder group (stage 2) */
  key: string;
  stage: 1 | 2;
  /** number of rooms of this type/group in the programme (target is per room) */
  count: number;
  targetM2: number;
  /** null without CH p50/p90 */
  capM2: number | null;
  /** stage 2: normalised weight w; null for stage 1 or a group without share */
  weight: number | null;
  /** the DE minimum governs the target */
  minBinding: boolean;
}

export interface DeScalingResult {
  zi: number;
  netDeM2: number;
  remainderM2: number;
  rooms: Record<string, DeScaledRoom>;
  sumM2: number;
  /** Σ targets above net_DE (minima binding) – reported, never silently corrected */
  overshootM2: number;
  remainderNonPositive: boolean;
}

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Net target of the unit without Freisitz: WoFlV target minus the counted Freisitz. */
export function deNetM2(woflvTargetM2: number, freisitzP50M2: number | null | undefined, woflvFactor = 0.25): number {
  return woflvTargetM2 - woflvFactor * (freisitzP50M2 ?? 0);
}

/** Plausibility cap (§1.1 Nr. 3): max(target · factorMin ; target · p90/p50); null without quantiles. */
export function deCapM2(target: number, p50: number | undefined, p90: number | undefined, factorMin = 1.2): number | null {
  if (p50 === undefined || p90 === undefined || !(p50 > 0)) return null;
  return Math.max(target * factorMin, (target * p90) / p50);
}

/** `scale_two_step` of the reference: DE target areas for a unit with `zi` rooms. */
export function deScaleTwoStep(
  zi: number,
  netDeM2: number,
  programme: Readonly<Record<string, number>>,
  areaP50: Readonly<Record<string, number>>,
  remainderShareP50: Readonly<Record<string, number>>,
  minArea: Readonly<Record<string, number>>,
  areaP90: Readonly<Record<string, number>> = {},
  individualTypes: readonly string[] = DE_INDIVIDUAL_TYPES,
  capFactorMin = 1.2,
): DeScalingResult {
  const rooms: Record<string, DeScaledRoom> = {};
  let total = 0;
  let indiv = 0;
  const keys = Object.keys(programme).sort(byKey);
  // stage 1: individual rooms fixed
  for (const t of keys) {
    const n = Math.trunc(programme[t] as number);
    if (!individualTypes.includes(t) || n <= 0) continue;
    const p50 = areaP50[t];
    const mn = minArea[t] ?? 0;
    const tgt = p50 !== undefined ? Math.max(mn, p50) : mn;
    rooms[t] = { key: t, stage: 1, count: n, targetM2: tgt, capM2: deCapM2(tgt, p50, areaP90[t], capFactorMin), weight: null, minBinding: p50 === undefined || mn >= p50 };
    indiv += n * tgt;
  }
  total += indiv;
  // stage 2: distribute the remainder, weights normalised over the groups of the programme
  const rest = netDeM2 - indiv;
  const groups = keys.filter((g) => !individualTypes.includes(g) && Math.trunc(programme[g] as number) > 0);
  const shares: Record<string, number> = {};
  for (const g of groups) {
    const s = remainderShareP50[g];
    if (s !== undefined && s !== null && s > 0) shares[g] = s;
  }
  let ssum = 0;
  for (const g of groups) if (g in shares) ssum += shares[g] as number;
  for (const g of groups) {
    const n = Math.trunc(programme[g] as number);
    const w = g in shares && ssum > 0 ? (shares[g] as number) / ssum : 0;
    const mn = minArea[g] ?? 0;
    const perRoom = (w * Math.max(rest, 0)) / n;
    const tgt = Math.max(mn, perRoom);
    rooms[g] = { key: g, stage: 2, count: n, targetM2: tgt, capM2: deCapM2(tgt, areaP50[g], areaP90[g], capFactorMin), weight: g in shares ? w : null, minBinding: mn > perRoom };
    total += n * tgt;
  }
  return { zi, netDeM2, remainderM2: rest, rooms, sumM2: total, overshootM2: Math.max(0, total - netDeM2), remainderNonPositive: rest <= 0 };
}

/** The part of priors.json (bkgh-priors/2) the scaling reads. */
export interface DeScalingPriors {
  rooms: Readonly<Record<string, Readonly<Record<string, { areaM2?: { p50: number; p90: number } } | undefined>> | undefined>>;
  units: Readonly<Record<string, { freisitzM2?: { p50: number } } | undefined>>;
  deCorrection: {
    individualTypes?: readonly string[];
    remainderShareP50?: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>;
    remainderAreaM2?: Readonly<Record<string, Readonly<Record<string, { p50: number; p90: number }>> | undefined>>;
    individualAreaM2?: Readonly<Record<string, Readonly<Record<string, { p50: number; p90: number }>> | undefined>>;
    freisitzWoflvFactor?: number;
    capFactorMin?: number;
  };
}

/**
 * `scale_from_priors` of the reference: reads p50/p90 per type (rooms.<T>.<zi>.areaM2), overridden by the stage-1
 * areas (individualAreaM2) and the remainder group areas (remainderAreaM2); Freisitz from units.<zi>.freisitzM2.p50
 * unless `freisitzM2` is given (0 = without Freisitz).
 */
export function deScaleFromPriors(
  priors: DeScalingPriors,
  zi: number,
  programme: Readonly<Record<string, number>>,
  woflvTargetM2: number,
  minArea: Readonly<Record<string, number>>,
  freisitzM2: number | null = null,
): DeScalingResult {
  const z = String(zi);
  const dc = priors.deCorrection;
  const p50: Record<string, number> = {};
  const p90: Record<string, number> = {};
  for (const t of Object.keys(priors.rooms).sort(byKey)) {
    const a = priors.rooms[t]?.[z]?.areaM2;
    if (a) {
      p50[t] = a.p50;
      p90[t] = a.p90;
    }
  }
  for (const [t, q] of Object.entries(dc.individualAreaM2?.[z] ?? {})) {
    p50[t] = q.p50;
    p90[t] = q.p90;
  }
  for (const [g, q] of Object.entries(dc.remainderAreaM2?.[z] ?? {})) {
    p50[g] = q.p50;
    p90[g] = q.p90;
  }
  const fs = freisitzM2 ?? priors.units[z]?.freisitzM2?.p50 ?? 0;
  return deScaleTwoStep(zi, deNetM2(woflvTargetM2, fs, dc.freisitzWoflvFactor ?? 0.25), programme, p50, dc.remainderShareP50?.[z] ?? {}, minArea, p90,
    dc.individualTypes ?? DE_INDIVIDUAL_TYPES, dc.capFactorMin ?? 1.2);
}

/** Template room type → remainder group (priors.yaml de_scaling.remainder_groups; ESSEN is inside WOHNEN). */
const GROUP_OF: Readonly<Record<string, string>> = { KOCHNISCHE: 'KUECHE' };

/**
 * DE room programme from rules.json `unitTemplates[z].rooms` – like `programme()` in datapipeline/bkgh_data/report.py:
 * optional rooms ('?'), EXT, FREISITZ and ESSEN (part of the WOHNEN group) are dropped; KOCHNISCHE counts as group KUECHE.
 */
export function deProgrammeFromTemplate(rooms: readonly string[]): Record<string, number> {
  const prog: Record<string, number> = {};
  for (const r of rooms) {
    if (r.endsWith('?') || r === 'EXT' || r === 'FREISITZ' || r === 'ESSEN') continue;
    const g = GROUP_OF[r] ?? r;
    prog[g] = (prog[g] ?? 0) + 1;
  }
  return prog;
}

/** Minimum areas per type/group; the group KUECHE takes the Kochnische minimum when the template has one (report.py). */
export function deProgrammeMinArea(rooms: readonly string[], minArea: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = { ...minArea };
  if (rooms.includes('KOCHNISCHE') && minArea['KOCHNISCHE'] !== undefined) out['KUECHE'] = minArea['KOCHNISCHE'];
  return out;
}

/** Log-space spread of an area distribution for s_size (RFC 010 §4): max(0.05, (ln p75 − ln p25) / 1.349). */
export function deSigmaLn(p25: number | undefined, p75: number | undefined, floor = 0.05): number {
  if (p25 === undefined || p75 === undefined || !(p25 > 0) || !(p75 > 0)) return floor;
  return Math.max(floor, (Math.log(p75) - Math.log(p25)) / 1.349);
}
