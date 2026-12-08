// Stellplatzbedarf nach Ortsrecht: Grundzahl je Wohnung (Satzung der Gemeinde, sonst Landesrecht bzw. Planungswert), Gebietszone,
// Minderungen (ÖPNV, Mobilitätskonzept, Carsharing, geförderter Wohnungsbau …), Höchstgrenze der Minderung, Rundung.
//
// Reine Funktionen ohne Netz. Die Regeln selbst stehen in parkingRules.ts (je Wert mit Fundstelle). Welche Regel am Standort gilt
// und welche Minderungen der Standort erfüllt, ermittelt der Server (apps/api lib/site/parkingSite.ts) – hier wird nur gerechnet.
//
// Rechengang (ParkingDemand.steps nennt jeden Schritt):
//   1. Grundzahl: je Wohnung nach Wohnfläche gestaffelt (tiers) oder je m² Wohnfläche (perArea); geförderte Wohnungen mit eigenem
//      Wert (subsidized), anteilig nach `subsidizedShare`
//   2. Besucheranteil, falls die Regel ihn gesondert verlangt
//   3. Gebietszone der Satzung (Faktor)
//   4. gewählte Minderungen in Prozent, je nach Regel addiert, multipliziert oder nur die größte; gedeckelt (maxReductionPct)
//   5. Rundung nach der Regel
// Eine Regel ohne Pflicht (obligation false, z. B. Berlin) liefert den Planungswert der Regel als Bedarf und sagt das im Ergebnis.

export type TransitMode = 'bus' | 'tram' | 'subway' | 'rail' | 'other';

/** Bedingung an die ÖPNV-Erschließung, die der Server am Standort prüfen kann */
export interface TransitCriteria {
  /** Entfernung zur Haltestelle (m); `distance` sagt, wie die Satzung misst */
  maxDistanceM: number;
  distance?: 'air' | 'walk';
  /** Verkehrsmittel, die zählen (ohne Angabe alle) */
  modes?: TransitMode[];
  /** Abfahrten je Stunde und Richtung an der Haltestelle (Takt 10 min = 6); ohne Angabe genügt die Haltestelle */
  minPerHour?: number;
}

export interface ParkingTier {
  /** Wohnfläche bis einschließlich … m²; null = alle größeren */
  maxUnitArea: number | null;
  perUnit: number;
}

export type ParkingReductionKind = 'publicTransport' | 'mobilityConcept' | 'carSharing' | 'carFree' | 'subsidizedHousing' | 'bikeSubstitution' | 'other';

export interface ParkingReduction {
  id: string;
  kind: ParkingReductionKind;
  label: string;
  /** Voraussetzung in Worten der Satzung (gekürzt) */
  condition: string;
  /** feste Minderung in Prozent */
  pct?: number;
  /** Spanne („bis zu …“): der Planer wählt den Wert */
  pctRange?: [number, number];
  /**
   * statt Prozent: ein Carsharing-Stellplatz ersetzt so viele notwendige Stellplätze. Die Wahl ist dann die Zahl der
   * Carsharing-Stellplätze (höchstens `maxCount` bzw. `maxSharePct` Prozent der Grundzahl); sie werden zusätzlich hergestellt.
   */
  replaces?: number;
  maxCount?: number;
  maxSharePct?: number;
  /** Anspruch (true) oder Ermessen der Behörde bzw. auf Antrag (false) */
  byRight: boolean;
  /** am Standort prüfbar; mehrere Bedingungen: eine genügt */
  auto?: TransitCriteria | TransitCriteria[];
  /** schließt sich mit diesen Minderungen aus */
  excludes?: string[];
  /** Stufen einer Minderung (z. B. ÖPNV nach Entfernung): von den Minderungen einer Gruppe zählt nur die größte */
  group?: string;
  ref?: string;
}

export interface ParkingZone {
  id: string;
  label: string;
  /** verbleibender Anteil der Grundzahl (1 = keine Minderung) */
  factor: number;
  /** Abgrenzung in Worten (Karte der Satzung, Stadtteile, Entfernung zur Haltestelle) */
  criteria?: string;
  auto?: TransitCriteria | TransitCriteria[];
  /** Höchstzahl: mehr als dieser Anteil der Grundzahl darf nicht hergestellt werden (Stellplatzbeschränkung) */
  maxBuildFactor?: number;
}

export interface ParkingRule {
  id: string;
  scope: 'municipality' | 'state' | 'model';
  /** Anzeigename, z. B. „Dresden“ oder „Nordrhein-Westfalen“ */
  name: string;
  /** Bundesland (ISO 3166-2 ohne „DE-“) */
  land: string;
  /** Amtlicher Gemeindeschlüssel (8 Stellen) bei Gemeinderegeln */
  ags?: string;
  source: { title: string; date?: string; url?: string; ref?: string };
  /** false: keine Herstellungspflicht für Wohnungen – die Zahlen sind ein Planungswert */
  obligation: boolean;
  /** Grundzahl je Wohnung, nach Wohnfläche aufsteigend */
  tiers: ParkingTier[];
  /** statt tiers: `spots` Stellplätze je `m2` Wohnfläche, je Wohnung höchstens `maxPerUnit` und mindestens `minPerUnit` */
  perArea?: { m2: number; spots: number; minPerUnit?: number; maxPerUnit?: number };
  /** geförderte Wohnungen: eigene Zahl je Wohnung oder Faktor auf die Grundzahl */
  subsidized?: { perUnit?: number; factor?: number; ref?: string };
  /** Besucherstellplätze als Zuschlag auf die Grundzahl (0,1 = 10 %), nur wenn die Regel sie zusätzlich verlangt */
  visitorShare?: number;
  zones?: ParkingZone[];
  reductions: ParkingReduction[];
  /** wie mehrere Minderungen zusammenwirken (Vorgabe: addiert) */
  combine?: 'add' | 'multiply' | 'max';
  /** Höchstgrenze der Minderungen aus `reductions` in Prozent */
  maxReductionPct?: number;
  /** die Höchstgrenze schließt die Zonenminderung ein */
  capIncludesZone?: boolean;
  /**
   * Deckel aus höherrangigem Recht (z. B. § 52 Abs. 1a HBO in hessischen kreisfreien Städten): höchstens `perUnit` je Wohnung;
   * bei Vorhaben bis `smallUpToUnits` Wohnungen höchstens `smallPerUnit`. Gilt bis einschließlich `until` (JJJJ-MM-TT).
   */
  cap?: { perUnit: number; smallUpToUnits?: number; smallPerUnit?: number; until?: string; label: string; ref?: string };
  rounding: 'ceil' | 'round' | 'floor';
  /** Fahrradabstellplätze je Wohnung (Staffel wie tiers) */
  bike?: { tiers?: ParkingTier[]; perArea?: { m2: number; spots: number }; ref?: string };
  /** Ablösebetrag je Stellplatz (€), ggf. je Zone */
  payInLieu?: { eur?: number; byZone?: Record<string, number>; note?: string };
  /** am Satzungstext geprüft */
  verified: boolean;
  note?: string;
}

export interface ParkingChoices {
  zone?: string;
  /** gewählte Minderungen: true oder der gewählte Prozentwert bei einer Spanne */
  reductions?: Record<string, boolean | number>;
  /** Anteil geförderter Wohnungen 0 … 1 */
  subsidizedShare?: number;
}

export interface ParkingDemandStep {
  id: string;
  kind: 'base' | 'subsidized' | 'visitors' | 'zone' | ParkingReductionKind | 'cap' | 'rounding';
  label: string;
  /** Stellplätze nach diesem Schritt (ungerundet) */
  spots: number;
  /** Änderung durch diesen Schritt */
  delta: number;
  pct?: number;
}

export interface ParkingDemand {
  ruleId: string;
  ruleName: string;
  source: ParkingRule['source'];
  obligation: boolean;
  verified: boolean;
  units: number;
  /** Grundzahl ohne Zone und Minderungen (ungerundet) */
  base: number;
  /** Minderung gegenüber der Grundzahl in Prozent (Zone und Minderungen) */
  reductionPct: number;
  /** die Höchstgrenze der Satzung hat gegriffen */
  capped: boolean;
  /** nachzuweisende Stellplätze */
  required: number;
  /** Höchstzahl herstellbarer Stellplätze (Stellplatzbeschränkung der Zone), sonst undefined */
  maxSpots?: number;
  /** Stellplätze je Wohnung nach allen Schritten */
  perUnit: number;
  /** Carsharing-Stellplätze, die notwendige Stellplätze ersetzen; sie sind zusätzlich zu `required` herzustellen */
  carSharingSpots?: number;
  /** Fahrradabstellplätze nach der Regel, falls sie eine Zahl nennt */
  bikes?: number;
  steps: ParkingDemandStep[];
}

export interface DemandUnit {
  area: number;
}

const tierOf = (tiers: readonly ParkingTier[], area: number): number => {
  for (const t of tiers) if (t.maxUnitArea === null || area <= t.maxUnitArea + 1e-9) return t.perUnit;
  return tiers.length ? tiers[tiers.length - 1]!.perUnit : 0;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function roundBy(v: number, mode: ParkingRule['rounding']): number {
  if (!(v > 0)) return 0;
  // Rechenrauschen (0,7 × 10 = 7,000000001) soll nicht aufrunden
  const x = Math.round(v * 1e6) / 1e6;
  return mode === 'ceil' ? Math.ceil(x) : mode === 'floor' ? Math.floor(x) : Math.floor(x + 0.5);
}

/** Grundzahl einer Wohnung nach der Regel */
export function baseSpotsOfUnit(rule: Pick<ParkingRule, 'tiers' | 'perArea'>, area: number): number {
  if (rule.perArea && rule.perArea.m2 > 0) {
    const raw = (area / rule.perArea.m2) * rule.perArea.spots;
    return clamp(raw, rule.perArea.minPerUnit ?? 0, rule.perArea.maxPerUnit ?? Infinity);
  }
  return tierOf(rule.tiers, area);
}

/** zwei Minderungen schließen sich aus (ausdrücklich oder als Stufen derselben Gruppe) */
export const exclusive = (x: ParkingReduction, y: ParkingReduction): boolean =>
  x.id !== y.id && (!!x.excludes?.includes(y.id) || !!y.excludes?.includes(x.id) || (!!x.group && x.group === y.group));

/** gewählter Prozentwert einer Minderung (0, wenn nicht gewählt) */
export function chosenPct(r: ParkingReduction, choice: boolean | number | undefined): number {
  if (choice === undefined || choice === false) return 0;
  const [lo, hi] = r.pctRange ?? [r.pct ?? 0, r.pct ?? 0];
  if (typeof choice === 'number') return clamp(choice, Math.min(lo, hi), Math.max(lo, hi));
  return r.pct ?? hi;
}

/**
 * Stellplatzbedarf der Wohnungen nach der Regel. `units` sind die geplanten Wohnungen mit ihrer Wohnfläche; ohne Wohnungen ist der
 * Bedarf 0.
 */
export function parkingDemand(units: readonly DemandUnit[], rule: ParkingRule, choices: ParkingChoices = {}, today: string = new Date().toISOString().slice(0, 10)): ParkingDemand {
  const steps: ParkingDemandStep[] = [];
  const n = units.length;
  const step = (id: string, kind: ParkingDemandStep['kind'], label: string, before: number, after: number, pct?: number) => {
    if (Math.abs(after - before) > 1e-9 || kind === 'base') steps.push({ id, kind, label, spots: after, delta: after - before, ...(pct !== undefined ? { pct } : {}) });
    return after;
  };

  const free = units.reduce((s, u) => s + baseSpotsOfUnit(rule, u.area), 0);
  let cur = step('base', 'base', rule.source.title, 0, free);
  const base0 = free;

  const share = clamp(choices.subsidizedShare ?? 0, 0, 1);
  if (share > 0 && rule.subsidized && n > 0) {
    const sub = rule.subsidized.perUnit !== undefined ? rule.subsidized.perUnit * n : free * (rule.subsidized.factor ?? 1);
    // nie mehr als ohne Förderung: eine Satzung mit höherer Zahl für geförderte Wohnungen gibt es nicht
    cur = step('subsidized', 'subsidized', 'Geförderte Wohnungen', cur, free * (1 - share) + Math.min(sub, free) * share);
  }
  if (rule.visitorShare && rule.visitorShare > 0) cur = step('visitors', 'visitors', 'Besucherstellplätze', cur, cur * (1 + rule.visitorShare), rule.visitorShare * 100);
  const base = cur;

  const zone = rule.zones?.find((z) => z.id === choices.zone);
  if (zone) cur = step(`zone:${zone.id}`, 'zone', zone.label, cur, cur * zone.factor, (1 - zone.factor) * 100);
  const afterZone = cur;

  // Minderungen: gewählte; von zweien, die sich ausschließen, zählt die größere
  const wanted = rule.reductions.filter((r) => r.replaces === undefined).map((r) => ({ r, pct: chosenPct(r, choices.reductions?.[r.id]) })).filter((c) => c.pct > 0);
  const excl = exclusive;
  const kept: typeof wanted = [];
  for (const c of [...wanted].sort((x, y) => y.pct - x.pct)) if (!kept.some((k) => excl(k.r, c.r))) kept.push(c);
  const chosen = wanted.filter((c) => kept.includes(c));
  const mode = rule.combine ?? 'add';
  let capped = false;
  if (chosen.length && afterZone > 0) {
    const used = mode === 'max' ? [chosen.reduce((a, b) => (b.pct > a.pct ? b : a))] : chosen;
    // Deckel: Prozent der Grundzahl nach Zone; schließt er die Zone ein, bleibt für die Minderungen nur der Rest
    const zonePct = base > 0 ? (1 - afterZone / base) * 100 : 0;
    const capOnBase = rule.maxReductionPct === undefined ? Infinity : rule.capIncludesZone ? Math.max(0, rule.maxReductionPct - zonePct) : rule.maxReductionPct;
    // der Deckel bezieht sich auf die Grundzahl; umgerechnet auf den Wert nach Zone
    const cap = rule.capIncludesZone && afterZone > 0 ? (capOnBase * base) / afterZone : capOnBase;
    let total = 0;
    for (const { r, pct } of used) {
      const before = cur;
      if (mode === 'multiply') cur = cur * (1 - pct / 100);
      else cur = cur - (afterZone * pct) / 100;
      total = (1 - cur / afterZone) * 100;
      if (total > cap + 1e-9) {
        cur = afterZone * (1 - cap / 100);
        capped = true;
      }
      step(`reduction:${r.id}`, r.kind, r.label, before, cur, pct);
      if (capped) break;
    }
    if (capped) steps.push({ id: 'cap', kind: 'cap', label: 'Höchstgrenze der Minderung', spots: cur, delta: 0, pct: rule.maxReductionPct });
  }
  // Deckel aus höherrangigem Recht
  if (rule.cap && (!rule.cap.until || today <= rule.cap.until)) {
    const lim = rule.cap.smallUpToUnits !== undefined && n <= rule.cap.smallUpToUnits ? (rule.cap.smallPerUnit ?? 0) * n : rule.cap.perUnit * n;
    if (cur > lim + 1e-9) cur = step('legalCap', 'cap', rule.cap.label, cur, lim);
  }
  // Carsharing-Stellplätze ersetzen notwendige Stellplätze (nach den prozentualen Minderungen, außerhalb des Deckels)
  let carSharingSpots = 0;
  for (const r of rule.reductions) {
    if (r.replaces === undefined || !(r.replaces > 0)) continue;
    const c = choices.reductions?.[r.id];
    let count = typeof c === 'number' ? Math.floor(c) : c === true ? 1 : 0;
    if (r.maxCount !== undefined) count = Math.min(count, r.maxCount);
    if (r.maxSharePct !== undefined) count = Math.min(count, Math.floor((base * r.maxSharePct) / 100 / r.replaces + 1e-9));
    count = Math.max(0, Math.min(count, Math.floor(cur / r.replaces + 1e-9)));
    if (!count) continue;
    carSharingSpots += count;
    cur = step(`reduction:${r.id}`, r.kind, r.label, cur, cur - count * r.replaces);
  }
  cur = Math.max(0, cur);

  const required = roundBy(cur, rule.rounding);
  if (Math.abs(required - cur) > 1e-9) steps.push({ id: 'rounding', kind: 'rounding', label: 'Rundung', spots: required, delta: required - cur });

  const bikes = rule.bike
    ? Math.ceil(units.reduce((s, u) => s + (rule.bike!.perArea ? (u.area / rule.bike!.perArea.m2) * rule.bike!.perArea.spots : tierOf(rule.bike!.tiers ?? [], u.area)), 0) - 1e-9)
    : undefined;

  return {
    ruleId: rule.id,
    ruleName: rule.name,
    source: rule.source,
    obligation: rule.obligation,
    verified: rule.verified,
    units: n,
    base,
    reductionPct: base > 0 ? Math.max(0, (1 - cur / base) * 100) : 0,
    capped,
    required,
    ...(zone?.maxBuildFactor !== undefined ? { maxSpots: Math.floor(base * zone.maxBuildFactor + 1e-9) } : {}),
    perUnit: n > 0 ? required / n : 0,
    ...(carSharingSpots > 0 ? { carSharingSpots } : {}),
    ...(bikes !== undefined && bikes > 0 ? { bikes } : {}),
    steps,
  };
}

/** Haltestelle am Standort: Entfernung (Luftlinie zum Grundstücksrand, m) und Abfahrten je Stunde und Richtung nach Verkehrsmittel */
export interface TransitStop {
  name?: string;
  distM: number;
  perHour: Partial<Record<TransitMode, number>>;
}

/** Umwegfaktor Fußweg gegenüber Luftlinie, wenn die Satzung den Fußweg misst und nur die Luftlinie bekannt ist */
export const WALK_DETOUR = 1.3;

/** Erfüllt eine der Haltestellen die Bedingung? Liefert die Haltestelle, sonst null. */
export function transitMatch(crit: TransitCriteria | readonly TransitCriteria[], stops: readonly TransitStop[]): TransitStop | null {
  if (Array.isArray(crit)) {
    let found: TransitStop | null = null;
    for (const c of crit as readonly TransitCriteria[]) {
      const m = transitMatch(c, stops);
      if (m && (!found || m.distM < found.distM)) found = m;
    }
    return found;
  }
  const c = crit as TransitCriteria;
  const limit = c.distance === 'walk' ? c.maxDistanceM / WALK_DETOUR : c.maxDistanceM;
  let best: TransitStop | null = null;
  for (const s of stops) {
    if (s.distM > limit + 1e-6) continue;
    const modes = c.modes ?? (Object.keys(s.perHour) as TransitMode[]);
    const per = modes.reduce((m, k) => Math.max(m, s.perHour[k] ?? 0), 0);
    const served = modes.some((k) => (s.perHour[k] ?? 0) > 0);
    if (!served) continue;
    if (c.minPerHour !== undefined && per + 1e-9 < c.minPerHour) continue;
    if (!best || s.distM < best.distM) best = s;
  }
  return best;
}

/**
 * Vorschlag aus dem Standort: die Zone mit dem kleinsten Faktor, deren Bedingung erfüllt ist, und alle prüfbaren Minderungen, die der
 * Standort erfüllt und auf die ein Anspruch besteht. Minderungen im Ermessen werden genannt (`possible`), nicht gewählt.
 */
export function suggestChoices(rule: ParkingRule, stops: readonly TransitStop[]): { choices: ParkingChoices; met: Record<string, TransitStop>; possible: string[] } {
  const met: Record<string, TransitStop> = {};
  const choices: ParkingChoices = {};
  let zone: ParkingZone | undefined;
  for (const z of rule.zones ?? []) {
    if (!z.auto) continue;
    const m = transitMatch(z.auto, stops);
    if (!m) continue;
    met[`zone:${z.id}`] = m;
    if (!zone || z.factor < zone.factor) zone = z;
  }
  if (zone) choices.zone = zone.id;
  const possible: string[] = [];
  const reductions: Record<string, boolean> = {};
  for (const r of rule.reductions) {
    if (!r.auto) continue;
    const m = transitMatch(r.auto, stops);
    if (!m) continue;
    met[r.id] = m;
    if (r.byRight) reductions[r.id] = true;
    else possible.push(r.id);
  }
  // von sich ausschließenden Minderungen nur die größte
  const best = (ids: string[]) => {
    const rs = ids.map((id) => rule.reductions.find((q) => q.id === id)!).sort((x, y) => chosenPct(y, true) - chosenPct(x, true));
    const keep: ParkingReduction[] = [];
    for (const r of rs) if (!keep.some((k) => exclusive(k, r))) keep.push(r);
    return new Set(keep.map((r) => r.id));
  };
  const keepRight = best(Object.keys(reductions));
  for (const id of Object.keys(reductions)) if (!keepRight.has(id)) delete reductions[id];
  const keepPossible = best(possible);
  for (let k = possible.length - 1; k >= 0; k--) if (!keepPossible.has(possible[k]!)) possible.splice(k, 1);
  if (Object.keys(reductions).length) choices.reductions = reductions;
  return { choices, met, possible };
}
