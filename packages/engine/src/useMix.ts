// Nutzungsmix einer Zone (Dok. 125 Stufe 4): Anteile an der BGF, je Haus bzw. je Abschnitt (eigener Kern) eine Hauptnutzung. Die Vergabe folgt dem Mix (M1, ± 10
// Prozentpunkte ohne Abzug) und der Lage (L1): Büro und Beherbergung an die Straße – Adresse, verträgt Lärm an der Fassade –, Wohnen
// an den Hof; Punkthäuser bleiben Wohnen, solange der Mix Wohnen enthält (das Wohn-Punkthaus trägt keinen Büro- oder Hotelgrundriss).
import { useOf } from './uses.js';
import { lodgingSpec } from './lodging.js';
import { officeSpec } from './office.js';

export interface MixShare {
  use: string;
  /** Anteil an der BGF, 0–1 (normiert) */
  share: number;
  /** Untergrenze (Raumprogramm, Dok. 125 Stufe 5): weniger als der Anteil kostet ohne Toleranz */
  min?: boolean;
}

/** Hallen haben einen eigenen Generator und mischen sich nicht in eine Zone mit Häusern */
const HALL_FAMILY = 'halle';

/** Wohnen: keine Nutzung oder „apartments“ */
export const isResidentialUse = (use: string | undefined): boolean => !use || use === 'apartments' || (!officeSpec(use) && !lodgingSpec(use) && (!useOf(use) || useOf(use)!.family === 'wohnen'));

/** aktiver Mix: mindestens zwei verschiedene Nutzungen mit Anteil, keine Halle; Anteile auf 1 normiert; sonst null */
export function activeMix(inputs: { useMix?: { use: string; share: number; min?: boolean }[] }): MixShare[] | null {
  const raw = (inputs.useMix ?? []).filter((m) => m && typeof m.use === 'string' && m.share > 0);
  const byUse = new Map<string, number>();
  const mins = new Set<string>();
  for (const m of raw) {
    const u = m.use || 'apartments';
    if (useOf(u)?.family === HALL_FAMILY) return null;
    byUse.set(u, (byUse.get(u) ?? 0) + m.share);
    if (m.min) mins.add(u);
  }
  if (byUse.size < 2) return null;
  const tot = [...byUse.values()].reduce((s, x) => s + x, 0);
  return [...byUse].map(([use, s]) => ({ use, share: s / tot, ...(mins.has(use) ? { min: true } : {}) }));
}

/**
 * Tiefe, die alle Nutzungen des Mix tragen: mit Beherbergung mindestens das Mittelflurband (14 m), sonst keine Vorgabe. Die Suche
 * rechnet dann mit einer Tiefe für alle Häuser, damit die Abstandsflächen der Vergabe nicht nachträglich wachsen.
 */
export function mixMinDepth(mix: MixShare[] | null): number | null {
  if (!mix) return null;
  // untere Grenze des Mittelflurbands (generate.ts LODGING_DEPTH)
  return mix.some((m) => !!lodgingSpec(m.use)) ? 14 : null;
}

export interface MixHouse {
  /** BGF des Hauses (m²) */
  gfa: number;
  /** Anteil der Mittellinie an einer Straße, 0–1 */
  exposure: number;
  point: boolean;
}

/** Abzug der Mix-Abweichung über der Toleranz (Anteilspunkte), je Nutzung */
const MIX_TOL = 0.1;
/** Gewicht der Mix-Abweichung über der Toleranz gegen die Lage */
const MIX_WEIGHT = 10;

/** Kosten einer Vergabe: Mix (M1) und Lage (L1); kleiner ist besser */
/** Zuschlag je Nutzungswechsel zwischen benachbarten Abschnitten eines Hauses (zusammenhängende Nutzungen, ein Eingang je Nutzung) */
const SWITCH_COST = 0.25;

export function mixCost(houses: MixHouse[], uses: string[], mix: MixShare[], links: [number, number][] = []): number {
  const tot = houses.reduce((s, h) => s + h.gfa, 0) || 1;
  let cost = 0;
  for (const m of mix) {
    const a = houses.reduce((s, h, i) => s + (uses[i] === m.use ? h.gfa : 0), 0) / tot;
    cost += MIX_WEIGHT * (m.min && a < m.share ? m.share - a + Math.max(0, a - m.share - MIX_TOL) : Math.max(0, Math.abs(a - m.share) - MIX_TOL));
    // eine gewählte Nutzung kommt vor, solange es mehr als ein Haus gibt
    if (houses.length > 1 && a === 0) cost += 1;
  }
  const hasRes = mix.some((m) => isResidentialUse(m.use));
  houses.forEach((h, i) => {
    const res = isResidentialUse(uses[i]);
    // L1: Wohnen an der Straße (Lärm, keine Adresse nötig) leicht schlechter, Büro/Hotel im Hof deutlich
    cost += res ? 0.15 * h.exposure : 0.3 * (1 - h.exposure);
    if (!res && h.point && hasRes) cost += 1;
  });
  for (const [a, b] of links) if (uses[a] !== uses[b]) cost += SWITCH_COST;
  return cost;
}

/**
 * Nutzung je Haus: alle Vergaben, solange es wenige sind (Nutzungen^Häuser ≤ 4096), sonst gierig nach Straßenlage. Gleichstand
 * entscheidet die Reihenfolge des Mix (erste Nutzung zuerst).
 */
export function assignUses(houses: MixHouse[], mix: MixShare[], links: [number, number][] = []): string[] {
  const n = houses.length;
  const k = mix.length;
  if (!n) return [];
  if (Math.pow(k, n) <= 4096) {
    let best: string[] = houses.map(() => mix[0]!.use);
    let bestCost = Infinity;
    const cur = new Array<number>(n).fill(0);
    for (;;) {
      const uses = cur.map((j) => mix[j]!.use);
      const c = mixCost(houses, uses, mix, links);
      if (c < bestCost - 1e-9) { bestCost = c; best = uses; }
      let p = 0;
      while (p < n && ++cur[p]! === k) cur[p++] = 0;
      if (p === n) break;
    }
    return best;
  }
  // gierig: Büro/Hotel an die Häuser mit der meisten Straße, bis ihr Anteil erreicht ist; der Rest Wohnen (bzw. erste Nutzung)
  const tot = houses.reduce((s, h) => s + h.gfa, 0) || 1;
  const order = houses.map((_, i) => i).sort((a, b) => houses[b]!.exposure - houses[a]!.exposure || a - b);
  const out = houses.map(() => (mix.find((m) => isResidentialUse(m.use)) ?? mix[0]!).use);
  for (const m of mix.filter((x) => !isResidentialUse(x.use))) {
    let a = 0;
    for (const i of order) {
      if (a >= m.share - (m.min ? 0 : MIX_TOL / 2)) break;
      if (!isResidentialUse(out[i]) || houses[i]!.point) continue;
      out[i] = m.use;
      a += houses[i]!.gfa / tot;
    }
  }
  return out;
}

/** Anteile einer Vergabe (zur Anzeige und Prüfung) */
export function mixShares(houses: MixHouse[], uses: string[]): Map<string, number> {
  const tot = houses.reduce((s, h) => s + h.gfa, 0) || 1;
  const out = new Map<string, number>();
  houses.forEach((h, i) => out.set(uses[i]!, (out.get(uses[i]!) ?? 0) + h.gfa / tot));
  return out;
}
