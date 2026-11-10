/**
 * Potentialanalyse (RFC 026, Auftrag §5): Obergrenzen aus Baurecht und Grundstück, ohne Masse. Kennwerte als
 * ANNAHME mit Quelle (WF/BGF aus den Golden-Läufen des Generators, Kosten nach BKI-Größenordnung).
 */
import type { PlanningLaw, SiteModel, UnitTypeKey } from '@/model';
import { absArea } from './metric';
import { parkingDemand, unitsFromMix, type ParkingDemand } from './parking';

/** Wohnfläche je m² BGF oberirdisch (Golden-Läufe G1–G5: 0,70–0,78; ANNAHME Mittelwert). */
export const WF_PER_BGF = 0.74;
/** Kostenkennwert KG 300+400 je m² BGF, Mehrfamilienhaus mittlerer Standard (ANNAHME, Größenordnung BKI 2025). */
export const COST_EUR_PER_BGF = 2600;
/** Geschosshöhe und Attika der Massenstudie (ANNAHME, wie gen/massing). */
export const STOREY_HEIGHT_M = 3.0;
export const PARAPET_M = 0.3;
/** Staffelgeschoss als Nicht-Vollgeschoss: höchstens 2/3 der Fläche des Geschosses darunter (§ 2 Abs. 6 SächsBO, Art. 83 Abs. 6 BayBO i. V. m. § 20 BauNVO). */
export const STACKED_SHARE = 2 / 3;

/**
 * Höhenprofil (Nutzer 06.11.2026: Traufhöhe der Umgebung + Staffelgeschoss als Maß der Potentialanalyse):
 * Vollgeschosse bis zur zulässigen Traufe, darüber ein zurückgesetztes Staffelgeschoss, sofern Gebäudehöhe und
 * Festsetzung es zulassen.
 */
export interface HeightProfile {
  storeysFull: number;
  stacked: boolean;
  eavesM: number;
  topM: number;
  /** Grenzen und ihre Herkunft */
  eavesMaxM: number | null;
  heightMaxM: number | null;
  storeysMax: number;
  limitedBy: 'geschosse' | 'traufe' | 'gfz' | 'grz';
  reason_de: string;
}

export function heightProfile(law: PlanningLaw): Omit<HeightProfile, 'limitedBy'> & { limitedBy: 'geschosse' | 'traufe' } {
  const eMax = law.eavesMaxM?.value ?? null;
  const hMax = law.heightMaxM?.value ?? null;
  const byEaves = eMax != null ? Math.max(1, Math.floor((eMax - PARAPET_M) / STOREY_HEIGHT_M + 1e-6)) : Infinity;
  const n = Math.max(1, Math.min(law.storeysMax.value, byEaves));
  const eaves = n * STOREY_HEIGHT_M + PARAPET_M;
  const stacked = !!law.stackedTop.value && (hMax == null || eaves + STOREY_HEIGHT_M <= hMax + 0.01);
  const top = eaves + (stacked ? STOREY_HEIGHT_M : 0);
  const limitedBy = byEaves < law.storeysMax.value ? 'traufe' : 'geschosse';
  const reason = `${n} Vollgeschosse (Traufe ${eaves.toFixed(1)} m${eMax != null ? ` ≤ ${eMax.toFixed(1)} m` : ''}, ${limitedBy === 'traufe' ? 'begrenzt durch die Traufhöhe' : `höchstens ${law.storeysMax.value}`})${stacked ? ` + Staffelgeschoss (≤ 2/3, Oberkante ${top.toFixed(1)} m${hMax != null ? ` ≤ ${hMax.toFixed(1)} m` : ''})` : law.stackedTop.value ? ' – kein Staffel: Gebäudehöhe reicht nicht' : ''}`;
  return { storeysFull: n, stacked, eavesM: eaves, topM: top, eavesMaxM: eMax, heightMaxM: hMax, storeysMax: law.storeysMax.value, limitedBy, reason_de: reason };
}
/** Zielgrößen netto je Typ (Büro, CLAUDE.md) als Mittel für die Wohnungszahl. */
export const UNIT_SIZE_M2: Record<UnitTypeKey, number> = { '1Zi': 40, '2Zi': 60, '3Zi': 78, '4Zi': 98, '5Zi': 118 };
export const DEFAULT_MIX: { type: UnitTypeKey; share: number }[] = [
  { type: '1Zi', share: 0.1 }, { type: '2Zi', share: 0.35 }, { type: '3Zi', share: 0.35 }, { type: '4Zi', share: 0.2 },
];

export interface PotentialFigure {
  key: string;
  label_de: string;
  value: number | null;
  unit: string;
  note_de?: string;
}

export interface Potential {
  siteAreaM2: number;
  grMaxM2: number;
  grWithOverrunM2: number;
  gfMaxM2: number | null;
  bgfMaxM2: number;
  storeys: number;
  wfM2: number;
  units: number;
  mix: { type: UnitTypeKey; count: number }[];
  parking: number;
  parkingDemand: ParkingDemand;
  height: HeightProfile;
  landValueEur: number | null;
  costEur: number;
  figures: PotentialFigure[];
}

export function averageUnitM2(mix = DEFAULT_MIX): number {
  const s = mix.reduce((a, m) => a + m.share, 0) || 1;
  return mix.reduce((a, m) => a + (m.share / s) * UNIT_SIZE_M2[m.type], 0);
}

/** Wohnungszahl und Mix aus einer Wohnfläche (größte Reste zuerst, deterministisch). */
export function unitsFromWf(wfM2: number, mix = DEFAULT_MIX): { units: number; mix: { type: UnitTypeKey; count: number }[] } {
  const units = Math.max(0, Math.floor(wfM2 / averageUnitM2(mix)));
  const s = mix.reduce((a, m) => a + m.share, 0) || 1;
  const raw = mix.map((m) => ({ type: m.type, x: (units * m.share) / s }));
  const out = raw.map((r) => ({ type: r.type, count: Math.floor(r.x), rest: r.x - Math.floor(r.x) }));
  let left = units - out.reduce((a, o) => a + o.count, 0);
  for (const o of [...out].sort((a, b) => b.rest - a.rest || a.type.localeCompare(b.type))) {
    if (left <= 0) break;
    o.count++;
    left--;
  }
  return { units, mix: out.map(({ type, count }) => ({ type, count })) };
}

export function potential(site: SiteModel, law: PlanningLaw, mix = DEFAULT_MIX): Potential {
  const A = absArea(site.boundary);
  const grz = law.grz.value;
  const gr = grz * A;
  const grOver = Math.min(Math.max(grz, 0.8) * A, gr * (1 + law.grzOverrun.value));
  const hp0 = heightProfile(law);
  const storeys = hp0.storeysFull;
  const gf = law.gfz.value != null ? law.gfz.value * A : null;
  // BGF oberirdisch: Vollgeschosse (bis zur Traufe) begrenzt durch GF bzw. GR × Geschosse; das Staffelgeschoss ist
  // kein Vollgeschoss und zählt nicht zur GF (§ 20 Abs. 3 BauNVO), wohl aber zur BGF (≤ 2/3 der Fläche darunter)
  const fullBgf = Math.min(gf ?? Infinity, gr * storeys);
  const limitedBy: HeightProfile['limitedBy'] = gf != null && gf < gr * storeys ? 'gfz' : hp0.limitedBy;
  const stacked = hp0.stacked ? Math.min(gr, fullBgf / Math.max(1, storeys)) * STACKED_SHARE : 0;
  const bgf = fullBgf + stacked;
  const wf = bgf * WF_PER_BGF * law.housingShare.value;
  const u = unitsFromWf(wf, mix);
  const pd = parkingDemand(law, site.state, unitsFromMix(u.mix, UNIT_SIZE_M2));
  const parking = pd.car;
  const height: HeightProfile = { ...hp0, limitedBy, reason_de: limitedBy === 'gfz' ? `${hp0.reason_de}; Fläche begrenzt durch die GFZ` : hp0.reason_de };
  const lv = law.landValueEurM2?.value != null ? law.landValueEurM2.value * A : null;
  const cost = bgf * COST_EUR_PER_BGF;
  const figures: PotentialFigure[] = [
    { key: 'site', label_de: 'Grundstücksfläche', value: A, unit: 'm²' },
    { key: 'gr', label_de: 'Grundfläche max. (GRZ)', value: gr, unit: 'm²', note_de: `GRZ ${grz.toFixed(2)}` },
    { key: 'gr19', label_de: 'mit Überschreitung § 19 Abs. 4', value: grOver, unit: 'm²' },
    { key: 'gf', label_de: 'Geschossfläche max. (GFZ)', value: gf, unit: 'm²', note_de: law.gfz.value != null ? `GFZ ${law.gfz.value.toFixed(2)}` : 'keine GFZ' },
    { key: 'storeys', label_de: 'Vollgeschosse', value: storeys, unit: 'G', note_de: height.reason_de },
    { key: 'bgf', label_de: 'BGF oberirdisch', value: bgf, unit: 'm²', note_de: stacked ? `inkl. Staffelgeschoss ${Math.round(stacked).toLocaleString('de-DE')} m²` : undefined },
    { key: 'wf', label_de: 'Wohnfläche (WoFlV)', value: wf, unit: 'm²', note_de: `ANNAHME WF/BGF ${WF_PER_BGF}` },
    { key: 'units', label_de: 'Wohnungen', value: u.units, unit: 'WE', note_de: `Ø ${averageUnitM2(mix).toFixed(0)} m²` },
    { key: 'parking', label_de: 'Stellplätze', value: parking, unit: 'St.', note_de: pd.statute_de },
    { key: 'bike', label_de: 'Fahrradstellplätze', value: pd.bike, unit: 'St.' },
    { key: 'landValue', label_de: 'Bodenwert (BRW × Fläche)', value: lv, unit: '€' },
    { key: 'cost', label_de: 'Baukosten KG 300+400', value: cost, unit: '€', note_de: `ANNAHME ${COST_EUR_PER_BGF} €/m² BGF` },
  ];
  return { siteAreaM2: A, grMaxM2: gr, grWithOverrunM2: grOver, gfMaxM2: gf, bgfMaxM2: bgf, storeys, wfM2: wf, units: u.units, mix: u.mix, parking, parkingDemand: pd, height, landValueEur: lv, costEur: cost, figures };
}
