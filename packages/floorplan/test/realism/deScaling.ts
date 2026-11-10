/**
 * Zweistufige DE-Skalierung der Raumflächen – test-seitige TypeScript-Fassung der Referenzfunktion
 * `datapipeline/bkgh_data/de_scaling.py` (datensaetze-integration §1.1 Nr. 2–3, Kritik-Runde §6.3 T4, ANNAHME).
 * Nur für den Realismus-Benchmark (AP-10): Sie skaliert die Schweizer Referenzverteilungen auf das deutsche Ziel.
 * Der Generator nutzt sie nicht (die App-Fassung kommt mit AP-3/AP-5 nach `src/`).
 *
 *     net_DE(z)  = defaultTarget[z].target − 0,25 · Freisitz_p50(z)                       (WoFlV § 4)
 *     Stufe 1    target(t) = max(minArea(t), area_p50_CH(t, z))      für t ∈ {SCHLAFEN, ZIMMER}
 *                area_p50_CH aus deCorrection.individualAreaM2: SCHLAFEN = Hauptschlafraum (größter Nachtraum ohne die
 *                14-m²-Schwelle der Typ-Abbildung), ZIMMER = übrige Nachträume (Kritik AP-2, Befund 2)
 *     Stufe 2    R(z) = net_DE(z) − Σ Individualräume;  w(g) = share_p50(g) / Σ_{g im Programm} share_p50
 *                target(g) = max(minArea(g), w(g) · max(R, 0) / Anzahl(g))   je Raum der Restgruppe g
 *     Deckel     cap(t) = max(1,2 · target ; target · p90/p50)
 *
 * Gleiche Eingaben ⇒ gleiche Ausgaben wie die Python-Referenz (Test mit der Handrechnung aus
 * `datapipeline/tests/test_priors.py` in realism.test.ts).
 */

export const INDIVIDUAL_TYPES: readonly string[] = ['SCHLAFEN', 'ZIMMER'];

export interface ScaledRoom {
  key: string;
  stage: 1 | 2;
  count: number;
  /** Ziel je Raum (m²) */
  targetM2: number;
  capM2: number | null;
  weight: number | null;
  minBinding: boolean;
}

export interface ScalingResult {
  zi: number;
  netDeM2: number;
  remainderM2: number;
  rooms: Record<string, ScaledRoom>;
  sumM2: number;
  overshootM2: number;
  remainderNonPositive: boolean;
}

export function netDe(defaultTargetM2: number, freisitzP50M2: number | null, woflvFactor = 0.25): number {
  return defaultTargetM2 - woflvFactor * (freisitzP50M2 ?? 0);
}

export function capM2(target: number, p50: number | undefined, p90: number | undefined, factorMin = 1.2): number | null {
  if (p50 === undefined || p90 === undefined || p50 <= 0) return null;
  return Math.max(target * factorMin, (target * p90) / p50);
}

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function scaleTwoStep(
  zi: number,
  netDeM2: number,
  programme: Readonly<Record<string, number>>,
  areaP50: Readonly<Record<string, number>>,
  remainderShareP50: Readonly<Record<string, number>>,
  minArea: Readonly<Record<string, number>>,
  areaP90: Readonly<Record<string, number>> = {},
  individualTypes: readonly string[] = INDIVIDUAL_TYPES,
  capFactorMin = 1.2,
): ScalingResult {
  const rooms: Record<string, ScaledRoom> = {};
  let total = 0;
  let indiv = 0;
  const keys = Object.keys(programme).sort(byKey);
  for (const t of keys) {
    const n = programme[t] as number;
    if (!individualTypes.includes(t) || n <= 0) continue;
    const p50 = areaP50[t];
    const mn = minArea[t] ?? 0;
    const tgt = p50 !== undefined ? Math.max(mn, p50) : mn;
    rooms[t] = { key: t, stage: 1, count: n, targetM2: tgt, capM2: capM2(tgt, p50, areaP90[t], capFactorMin), weight: null, minBinding: p50 === undefined || mn >= p50 };
    indiv += n * tgt;
  }
  total += indiv;
  const rest = netDeM2 - indiv;
  const groups = keys.filter((g) => !individualTypes.includes(g) && (programme[g] as number) > 0);
  const shares: Record<string, number> = {};
  for (const g of groups) {
    const s = remainderShareP50[g];
    if (s !== undefined && s > 0) shares[g] = s;
  }
  const ssum = Object.values(shares).reduce((a, b) => a + b, 0);
  for (const g of groups) {
    const n = programme[g] as number;
    const w = g in shares && ssum > 0 ? (shares[g] as number) / ssum : 0;
    const mn = minArea[g] ?? 0;
    const perRoom = (w * Math.max(rest, 0)) / n;
    const tgt = Math.max(mn, perRoom);
    rooms[g] = { key: g, stage: 2, count: n, targetM2: tgt, capM2: capM2(tgt, areaP50[g], areaP90[g], capFactorMin), weight: g in shares ? w : null, minBinding: mn > perRoom };
    total += n * tgt;
  }
  return { zi, netDeM2, remainderM2: rest, rooms, sumM2: total, overshootM2: Math.max(0, total - netDeM2), remainderNonPositive: rest <= 0 };
}

/** Ausschnitt von priors.json, den die Skalierung braucht. */
export interface PriorsForScaling {
  rooms: Record<string, Record<string, { areaM2?: { p50: number; p90: number } }>>;
  units: Record<string, { freisitzM2?: { p50: number } }>;
  deCorrection: {
    individualTypes?: string[];
    remainderShareP50: Record<string, Record<string, number>>;
    remainderAreaM2?: Record<string, Record<string, { p50: number; p90: number }>>;
    /** Stufe 1: Hauptschlafraum / übrige Nachträume (bkgh-priors/2) */
    individualAreaM2?: Record<string, Record<string, { p50: number; p90: number }>>;
    freisitzWoflvFactor?: number;
    capFactorMin?: number;
  };
}

/** Wie `scale_from_priors` der Python-Referenz: Eingaben aus priors.json lesen (Deckel der Restgruppen aus der Gruppenfläche). */
export function scaleFromPriors(
  priors: PriorsForScaling,
  zi: number,
  programme: Readonly<Record<string, number>>,
  defaultTargetM2: number,
  minArea: Readonly<Record<string, number>>,
  freisitzM2: number | null = null,
): ScalingResult {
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
  for (const [g, q] of Object.entries(dc.remainderAreaM2?.[z] ?? {})) {
    p50[g] = q.p50;
    p90[g] = q.p90;
  }
  for (const [t, q] of Object.entries(dc.individualAreaM2?.[z] ?? {})) {
    p50[t] = q.p50;
    p90[t] = q.p90;
  }
  const fs = freisitzM2 ?? priors.units[z]?.freisitzM2?.p50 ?? 0;
  return scaleTwoStep(zi, netDe(defaultTargetM2, fs, dc.freisitzWoflvFactor ?? 0.25), programme, p50, dc.remainderShareP50[z] ?? {}, minArea, p90,
    dc.individualTypes ?? INDIVIDUAL_TYPES, dc.capFactorMin ?? 1.2);
}

/** Raumtyp der Vorlage → Restgruppe (priors.yaml de_scaling.remainder_groups). */
const GROUP_OF: Readonly<Record<string, string>> = { KOCHNISCHE: 'KUECHE' };

/**
 * DE-Raumprogramm aus rules.json `unitTemplates[z].rooms` – wie `programme()` in `datapipeline/bkgh_data/report.py`:
 * optionale Räume („?“), EXT, FREISITZ und ESSEN (steckt in der Restgruppe WOHNEN) entfallen; KOCHNISCHE zählt als
 * Gruppe KUECHE (1 Zi).
 */
export function programmeFromTemplate(rooms: readonly string[]): Record<string, number> {
  const prog: Record<string, number> = {};
  for (const r of rooms) {
    if (r.endsWith('?') || r === 'EXT' || r === 'FREISITZ' || r === 'ESSEN') continue;
    const g = GROUP_OF[r] ?? r;
    prog[g] = (prog[g] ?? 0) + 1;
  }
  return prog;
}

/** Mindestflächen je Typ/Gruppe; die Gruppe KUECHE nimmt bei einer Kochnische deren Minimum (wie report.py). */
export function programmeMinArea(rooms: readonly string[], minArea: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = { ...minArea };
  if (rooms.includes('KOCHNISCHE') && minArea.KOCHNISCHE !== undefined) out.KUECHE = minArea.KOCHNISCHE;
  return out;
}
