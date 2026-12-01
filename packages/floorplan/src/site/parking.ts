/**
 * Stellplatzbedarf (RFC 026 §7, Nutzerauftrag 06.11.2026): Schlüssel je Gemeinde (Stellplatzsatzung) bzw. Land
 * (Landesbauordnung/VwV), angewandt auf die Wohnungsliste (Wohnfläche, Zimmer, gefördert). Quellen und Stand:
 * research/stellplatzsatzungen.md, research/stellplatzschluessel.json, research/landesrecht-sachsen-bayern.md §24.
 * Die Tabelle hier ist die ausgelieferte Projektion dieser Recherche (Werte mit Fundstelle); unsichere Einträge tragen
 * `confidence: 'niedrig'` und erscheinen in der UI als Annahme.
 */
import type { PlanningLaw, SiteModel, Sourced, StateId, UnitTypeKey, ValueSource } from '@/model';
import { stateLaw } from '@/core';
import { PARKING_STATUTE_DATA, STATE_PARKING_DATA } from './parkingData';

export type Rounding = 'auf' | 'kaufmaennisch' | 'ab' | 'je_einheit_auf';

export interface ParkingTier {
  /** Wohnfläche bis einschließlich (m²) */
  maxM2?: number;
  /** Zimmerzahl bis einschließlich */
  maxRooms?: number;
  perUnit: number;
}

/** Fahrradstufe: je Wohnung oder je m² Wohnfläche */
export interface BikeTier {
  maxM2?: number;
  perUnit?: number;
  perM2Wf?: number;
}

export interface ParkingStatute {
  id: string;
  name: string;
  /** Länderkürzel (SN, BY, BE …) */
  state: string;
  /** Kleinbuchstaben-Teilstrings des Gemeindenamens */
  match: string[];
  statute: string;
  inForce?: string;
  ref: string;
  url?: string;
  car: {
    tiers: ParkingTier[];
    subsidized?: ParkingTier[];
    /** höchster Abschlag für ÖPNV/Mobilitätskonzept (0..1) */
    transitReductionMax?: number;
    rounding: Rounding;
    /** keine Kfz-Pflicht bis zu n Wohnungen im Vorhaben */
    noObligationUpToUnits?: number;
    /** Besucheranteil zusätzlich (0..1) */
    visitorShare?: number;
    subsidizedAlt_de?: string;
  };
  bike?: { perUnit?: number; perM2Wf?: number; minPerUnit?: number; tiers?: BikeTier[]; subsidizedPerUnit?: number; subsidizedPerM2Wf?: number; minTotal?: number; noObligationUpToUnits?: number };
  /** Anteil barrierefreier Stellplätze (0..1), Mindestzahl, ab n Wohnungen */
  accessibleShare?: number;
  accessibleMin?: number;
  accessibleFromUnits?: number;
  /** Besucheranteil ist im Schlüssel enthalten */
  visitorIncluded?: boolean;
  confidence: 'hoch' | 'mittel' | 'niedrig';
  note_de?: string;
}

export interface StateParkingRule {
  state: string;
  name: string;
  rule: 'gesetz' | 'satzung';
  /** Stellplätze je WE ohne Satzung (null = keine Pflicht ohne Satzung) */
  defaultCarPerUnit: number | null;
  ref: string;
  url?: string;
  note_de?: string;
}

/** Landesregeln ohne Gemeindesatzung (alle 16 Länder, research/stellplatzsatzungen.md). */
export const STATE_PARKING: Record<string, StateParkingRule> = STATE_PARKING_DATA;

/** Gemeindesatzungen mit Fundstelle (research/stellplatzschluessel.json, erzeugt nach parkingData.ts). */
export const PARKING_STATUTES: ParkingStatute[] = PARKING_STATUTE_DATA.filter((p) => !p.id.endsWith('-landesregel-ohne-satzung'));

export interface ParkingUnit {
  type: UnitTypeKey;
  m2: number;
  subsidized?: boolean;
}

export interface ParkingDemand {
  car: number;
  bike: number;
  accessible: number;
  statute_de: string;
  steps_de: string[];
  source: ValueSource;
}

const ROOMS: Record<UnitTypeKey, number> = { '1Zi': 1, '2Zi': 2, '3Zi': 3, '4Zi': 4, '5Zi': 5 };

/** Satzung zur Gemeinde, sonst null (Landesregel). */
export function statuteFor(state: StateId | string, municipality?: string): ParkingStatute | null {
  const m = (municipality ?? '').toLowerCase();
  if (!m) return null;
  return PARKING_STATUTES.find((s) => s.state === state && s.match.some((k) => m.includes(k))) ?? null;
}

/** Vorbelegung im Baurecht: Satzungs-Id mit Quelle. */
export function parkingStatuteDefault(site: Pick<SiteModel, 'state' | 'municipality'>): Sourced<string | null> {
  const st = statuteFor(site.state, site.municipality);
  if (st) return { value: st.id, source: { origin: st.confidence === 'niedrig' ? 'annahme' : 'daten', label_de: `${st.statute} ${st.name} (${st.ref})`, url: st.url, date: st.inForce } };
  const r = STATE_PARKING[site.state];
  return { value: null, source: { origin: 'annahme', label_de: r ? `keine Satzung erfasst – ${r.ref}` : 'keine Satzung erfasst' } };
}

function tierValue(tiers: ParkingTier[], u: ParkingUnit): number {
  for (const t of tiers) {
    if (t.maxM2 != null && u.m2 > t.maxM2 + 1e-9) continue;
    if (t.maxRooms != null && ROOMS[u.type] > t.maxRooms) continue;
    return t.perUnit;
  }
  return tiers[tiers.length - 1]?.perUnit ?? 0;
}

function round(x: number, r: Rounding): number {
  const v = r === 'ab' ? Math.floor(x + 1e-9) : r === 'kaufmaennisch' ? Math.round(x) : Math.ceil(x - 1e-9);
  return v + 0; // −0 vermeiden
}

/**
 * Bedarf an Kfz-, Fahrrad- und barrierefreien Stellplätzen für eine Wohnungsliste. Reihenfolge: Satzung der Gemeinde
 * (Schlüssel nach Größe/Zimmer, gefördert), sonst Landesregel, sonst Wert `parkingPerUnit` aus dem Baurecht.
 * Abschlag ÖPNV/Mobilität höchstens bis zum Satzungswert. Rundung nach Satzung (Standard: aufrunden).
 */
export function parkingDemand(law: Pick<PlanningLaw, 'parkingPerUnit' | 'parkingStatute' | 'subsidizedShare' | 'transitReduction'>, state: StateId | string, units: ParkingUnit[]): ParkingDemand {
  const id = law.parkingStatute?.value;
  const st = id ? PARKING_STATUTES.find((s) => s.id === id) ?? null : null;
  const subShare = Math.min(1, Math.max(0, law.subsidizedShare?.value ?? 0));
  const steps: string[] = [];
  // geförderte Wohnungen: die kleinsten zuerst (deterministisch)
  const nSub = Math.round(units.length * subShare);
  const order = units.map((u, i) => ({ u, i })).sort((a, b) => a.u.m2 - b.u.m2 || a.i - b.i);
  const sub = new Set(order.slice(0, nSub).map((o) => o.i));
  const us = units.map((u, i) => ({ ...u, subsidized: u.subsidized ?? sub.has(i) }));

  let raw = 0;
  const noOblig = st?.car.noObligationUpToUnits;
  let source: ValueSource;
  let label: string;
  let rounding: Rounding = 'auf';
  const userOverride = law.parkingPerUnit.source.origin === 'nutzer';
  if (st && !userOverride) {
    const groups = new Map<string, { n: number; v: number }>();
    for (const u of us) {
      const v = u.subsidized && st.car.subsidized ? tierValue(st.car.subsidized, u) : tierValue(st.car.tiers, u);
      const k = `${u.subsidized ? 'gefördert ' : ''}${u.type}`;
      const g = groups.get(k) ?? { n: 0, v };
      g.n++;
      groups.set(k, g);
      raw += v;
    }
    for (const [k, g] of [...groups].sort()) steps.push(`${g.n} × ${k} à ${fmt(g.v)} = ${fmt(g.n * g.v)}`);
    if (st.car.visitorShare) {
      steps.push(`Besucher ${Math.round(st.car.visitorShare * 100)} %: ${fmt(raw)} → ${fmt(raw * (1 + st.car.visitorShare))}`);
      raw *= 1 + st.car.visitorShare;
    }
    if (noOblig != null && us.length <= noOblig) {
      steps.push(`bis ${noOblig} Wohnungen keine Kfz-Pflicht`);
      raw = 0;
    }
    rounding = st.car.rounding;
    label = `${st.statute} ${st.name}`;
    source = { origin: st.confidence === 'niedrig' ? 'annahme' : 'daten', label_de: `${label} (${st.ref})`, url: st.url, date: st.inForce };
  } else {
    const rule = STATE_PARKING[state];
    const per = userOverride || !rule || rule.defaultCarPerUnit == null ? law.parkingPerUnit.value : rule.defaultCarPerUnit;
    const lt = stateLaw(state);
    if (rule?.rule === 'gesetz' && rule.defaultCarPerUnit != null && !userOverride && lt.texts.parkingRangeNote) steps.push(lt.texts.parkingRangeNote);
    raw = us.length * per;
    steps.push(`${us.length} WE × ${fmt(per)} = ${fmt(raw)}`);
    label = userOverride ? 'eigene Eingabe' : rule ? rule.ref : law.parkingPerUnit.source.label_de;
    source = userOverride ? law.parkingPerUnit.source : { origin: 'annahme', label_de: label };
    if (rule?.rule === 'satzung' && rule.defaultCarPerUnit == null && !userOverride) steps.push(`${rule.name}: ohne Gemeindesatzung keine Pflicht – Wert aus dem Baurecht (${fmt(per)}) als Annahme`);
    if (!rule && !userOverride && lt.parking.assumedCarPerUnit != null) steps.push(`ANNAHME: ${lt.parking.assumption_de} (${lt.parking.ref})`);
  }
  const red = Math.min(law.transitReduction?.value ?? 0, st?.car.transitReductionMax ?? 0.3);
  if (red > 0) {
    steps.push(`Abschlag ÖPNV/Mobilität ${Math.round(red * 100)} %: ${fmt(raw)} → ${fmt(raw * (1 - red))}`);
    raw *= 1 - red;
  }
  const car = round(raw, rounding);
  steps.push(`gerundet (${rounding === 'auf' ? 'auf' : rounding === 'kaufmaennisch' ? 'kaufmännisch' : rounding}): ${car} Kfz-Stellplätze`);
  const b = st?.bike;
  let bikeRaw = 0;
  if (b) {
    for (const u of us) {
      let v: number;
      if (u.subsidized && (b.subsidizedPerUnit != null || b.subsidizedPerM2Wf != null)) v = (b.subsidizedPerUnit ?? 0) + (b.subsidizedPerM2Wf ?? 0) * u.m2;
      else if (b.tiers?.length) {
        const t = b.tiers.find((x) => x.maxM2 == null || u.m2 <= x.maxM2 + 1e-9) ?? b.tiers[b.tiers.length - 1]!;
        v = (t.perUnit ?? 0) + (t.perM2Wf ?? 0) * u.m2;
      } else v = Math.max(b.perUnit ?? 0, (b.perM2Wf ?? 0) * u.m2);
      bikeRaw += Math.max(v, b.minPerUnit ?? 0);
    }
  }
  const bikeFree = b?.noObligationUpToUnits != null && us.length <= b.noObligationUpToUnits;
  const bike = b && !bikeFree ? Math.max(Math.ceil(bikeRaw - 1e-9), us.length ? b.minTotal ?? 0 : 0) : 0;
  if (bike) steps.push(`Fahrrad: ${bike} Plätze${b?.perM2Wf ? ` (1 je ${Math.round(1 / b.perM2Wf)} m² WF)` : ''}`);
  const bfFrom = st?.accessibleFromUnits ?? 11;
  const accessible = st?.accessibleShare && car > 0 && (st.accessibleFromUnits != null ? us.length >= bfFrom : car > 10)
    ? Math.max(st.accessibleMin ?? 1, Math.ceil(car * st.accessibleShare)) : 0;
  if (accessible) steps.push(`davon barrierefrei: ${accessible}`);
  return { car, bike, accessible, statute_de: label, steps_de: steps, source };
}

/** Wohnungsliste aus einem Mix mit Zielgrößen (Potential, Massen ohne Grundriss). */
export function unitsFromMix(mix: { type: UnitTypeKey; count: number }[], sizes: Record<UnitTypeKey, number>): ParkingUnit[] {
  return mix.flatMap((m) => Array.from({ length: m.count }, () => ({ type: m.type, m2: sizes[m.type] })));
}

const fmt = (x: number) => (Math.round(x * 100) / 100).toLocaleString('de-DE');
