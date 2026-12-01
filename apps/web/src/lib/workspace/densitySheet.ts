// Berichtsblatt „Dichte und Freiraum“ (Dok. 61 §5.4, Vorlage Städtebau; Stufe 2). Reine Funktionen (ohne Svelte, testbar):
// Kennwerte wie in der Projektübersicht (apps/api/src/lib/projectFigures.ts: WE/ha, EW/ha geschätzt, GRZ/GFZ, Freifläche; ÖPNV-Takt,
// Lärm und Grünanteil aus der Eignung) und eine Aussage als Überschrift.
//
// Vergleichswerte („Orientierung“, kein Maßstab der Zulässigkeit):
// - GRZ/GFZ: Orientierungswerte für Obergrenzen nach § 17 BauNVO (Fassung 2021): WS 0,2/0,4 · WR/WA 0,4/1,2 · WB 0,6/1,6 ·
//   MD/MDW/MI 0,6/1,2 · MU 0,8/3,0 · MK 1,0/3,0 · GE/GI 0,8/2,4. Das Blatt zeigt WA, MI, MU und MK.
// - Wohneinheiten je ha Nettobauland, übliche Spannen der Städtebaulehre (gerundet): freistehende Einfamilienhäuser 10–25 ·
//   Doppel- und Reihenhäuser 25–50 · Geschosswohnungsbau mit 3–4 Geschossen 50–120 · innerstädtischer Block mit 5–7 Geschossen
//   120–250 WE/ha.
// - Einwohner je Wohnung je Wohnungstyp: @plotra/engine/siteFigures (eine Quelle für API-Übersicht, dieses Blatt, Auswerten).
import { t } from '../i18n/index.svelte';
import type { SuitabilityCriterion, SuitabilityProfile } from './suitabilityTypes';
import { estimateResidents } from '@plotra/engine/siteFigures';

/** Belegung je Wohnungstyp: eine Quelle in @plotra/engine/siteFigures (gleich mit der API-Übersicht) */
export { OCCUPANCY } from '@plotra/engine/siteFigures';

/** Orientierungswerte § 17 BauNVO (Obergrenzen), Auswahl fürs Blatt */
export const BAUNVO_17 = [
  { id: 'WA', grz: 0.4, gfz: 1.2 },
  { id: 'MI', grz: 0.6, gfz: 1.2 },
  { id: 'MU', grz: 0.8, gfz: 3.0 },
  { id: 'MK', grz: 1.0, gfz: 3.0 },
] as const;
export type BaugebietId = (typeof BAUNVO_17)[number]['id'];

/** übliche Spannen WE/ha (Nettobauland) */
export const DENSITY_BANDS = [
  { id: 'detached', min: 10, max: 25 },
  { id: 'terraced', min: 25, max: 50 },
  { id: 'multi', min: 50, max: 120 },
  { id: 'block', min: 120, max: 250 },
] as const;
export type DensityBandId = (typeof DENSITY_BANDS)[number]['id'];

export interface DensityInputs {
  /** Grundstücks- bzw. Gebietsfläche (m²) */
  siteArea?: number;
  units: number;
  unitsByType?: Record<string, number>;
  /** GFZ / GRZ der Statistik */
  far?: number;
  scr?: number;
  /** Freifläche (m², unbebaut ohne Verkehr und Stellplätze: openSpaceArea aus @plotra/engine/siteFigures) */
  openArea?: number | null;
  /** aus der Eignung (fehlt = nicht berechnet) */
  greenShare?: number | null;
  transitPerHour?: number | null;
  noiseLden?: number | null;
  noiseBelow?: boolean;
}

export interface DensityFigures {
  ha: number | null;
  units: number;
  residents: number;
  unitsPerHa: number | null;
  residentsPerHa: number | null;
  grz: number | null;
  gfz: number | null;
  /** Freifläche als Anteil des Grundstücks */
  openShare: number | null;
  greenShare: number | null;
  transitPerHour: number | null;
  noiseLden: number | null;
  noiseBelow: boolean;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function densityFigures(i: DensityInputs): DensityFigures {
  const ha = finite(i.siteArea) && i.siteArea > 0 ? i.siteArea / 10_000 : null;
  const residents = Math.round(estimateResidents(i.units, i.unitsByType));
  return {
    ha,
    units: i.units,
    residents,
    unitsPerHa: ha && i.units > 0 ? i.units / ha : null,
    residentsPerHa: ha && i.units > 0 ? residents / ha : null,
    grz: finite(i.scr) ? i.scr : null,
    gfz: finite(i.far) ? i.far : null,
    openShare: finite(i.openArea) && finite(i.siteArea) && i.siteArea > 0 ? Math.max(0, Math.min(1, i.openArea / i.siteArea)) : null,
    greenShare: finite(i.greenShare) ? i.greenShare : null,
    transitPerHour: finite(i.transitPerHour) ? i.transitPerHour : null,
    noiseLden: finite(i.noiseLden) ? i.noiseLden : null,
    noiseBelow: !!i.noiseBelow,
  };
}

/** Kriterium mit Wert aus dem ersten Profil, das es führt (wie summarizeSuitability der API) */
export function suitabilityValue(profiles: Record<string, SuitabilityProfile> | null | undefined, id: string): SuitabilityCriterion | null {
  for (const p of Object.values(profiles ?? {})) {
    for (const a of p.subAreas) {
      const c = a.criteria.find((x) => x.id === id && x.value !== null);
      if (c) return c;
    }
  }
  return null;
}

/** Spanne der WE/ha (unter der ersten: 'detached', über der letzten: 'block'), null ohne Wohnungen */
export function densityBand(unitsPerHa: number | null): DensityBandId | null {
  if (unitsPerHa === null) return null;
  return (DENSITY_BANDS.find((b) => unitsPerHa < b.max) ?? DENSITY_BANDS[DENSITY_BANDS.length - 1]!).id;
}

/** höchster Baugebietstyp, dessen Orientierungswerte GRZ und GFZ einhalten (null: über MK bzw. ohne Werte) */
export function fitsBaugebiet(grz: number | null, gfz: number | null): BaugebietId | null {
  if (grz === null && gfz === null) return null;
  const hit = BAUNVO_17.find((b) => (grz === null || grz <= b.grz + 1e-6) && (gfz === null || gfz <= b.gfz + 1e-6));
  return hit?.id ?? null;
}

/** Schwellen der Aussage */
export const HEADLINE_LIMITS = { openHigh: 0.5, openLow: 0.3, transitGood: 20, transitWeak: 6, noiseLoud: 65 } as const;

export function bandLabel(id: DensityBandId): string {
  return {
    detached: t('Detached houses'),
    terraced: t('Semi-detached and terraced houses'),
    multi: t('Multi-storey housing, 3–4 storeys'),
    block: t('Inner-city block, 5–7 storeys'),
  }[id];
}

/**
 * Überschrift als Aussage: Dichteklasse zuerst, dann höchstens zwei Zusätze in dieser Rangfolge – laute Lage, GFZ über dem
 * Orientierungswert für Wohngebiete, viel bzw. wenig Freifläche, guter bzw. schwacher ÖPNV.
 * „Dichte wie Geschosswohnungsbau, laute Lage, viel Freifläche“
 */
export function densityHeadline(f: DensityFigures): string {
  const band = densityBand(f.unitsPerHa);
  if (!band) return f.ha === null ? t('Draw a site boundary to assess the density') : t('No apartments in the scenario yet');
  const first = {
    detached: t('Low density like detached houses'),
    terraced: t('Density like terraced houses'),
    multi: t('Density like multi-storey housing'),
    block: (f.unitsPerHa ?? 0) > 250 ? t('Very high density, above an inner-city block') : t('Inner-city density'),
  }[band];
  const extra: string[] = [];
  if (f.noiseLden !== null && !f.noiseBelow && f.noiseLden >= HEADLINE_LIMITS.noiseLoud) extra.push(t('loud location'));
  if (f.gfz !== null && f.gfz > 1.2 + 1e-6) extra.push(t('FAR above the guide value for residential areas'));
  if (f.openShare !== null && f.openShare >= HEADLINE_LIMITS.openHigh) extra.push(t('plenty of open space'));
  else if (f.openShare !== null && f.openShare < HEADLINE_LIMITS.openLow) extra.push(t('little open space'));
  if (f.transitPerHour !== null && f.transitPerHour >= HEADLINE_LIMITS.transitGood) extra.push(t('good public transport'));
  else if (f.transitPerHour !== null && f.transitPerHour < HEADLINE_LIMITS.transitWeak) extra.push(t('weak public transport'));
  return [first, ...extra.slice(0, 2)].join(', ');
}

/** Skala einer Leiste: Position 0–1 eines Werts (abgeschnitten) */
export const scalePos = (v: number, max: number) => Math.max(0, Math.min(1, v / max));
/** Obergrenze der Leisten: WE/ha 300, GFZ 3,5, GRZ 1,0 – höhere Werte stehen am Ende mit Pfeil */
export const SCALE_MAX = { unitsPerHa: 300, gfz: 3.5, grz: 1 } as const;
