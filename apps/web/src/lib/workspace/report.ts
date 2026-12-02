// Auswertung als Grafik (Lauf 2, 2026-11-10): bereitet die Kennzahlen für Diagramme im Panel „Kennzahlen“
// und für die Präsentationsblätter auf. Reine Funktionen, keine neuen Zahlen – alles stammt aus `statistics.ts`.
import type { GenerateOnParcelInputs, PlotraObject, ZoneObject } from '../types';
import { DEFAULT_GENERATION_INPUTS } from '../far';
import { t } from '../i18n/index.svelte';
import { footprintPolygon, polygonArea } from '../util/geo';
import { formatNumber } from '../util/math';
import { mixCompliance, type Areas, type MixCompliance, type Quantities, type Ratios, type ScenarioStatistics, type StatNorm } from './statistics';

import { PAL } from '../palette.gen';
/** Flächennutzung des Grundstücks: geprüfte Palette (dataviz-Validator, hell), offene Fläche = neutrale Spur */
export const SITE_USE_COLORS = {
  built: PAL.graphite100,
  // Datenfarben 02.12.2026: Parken, Wege, Grün und Frei je eigen (vorher drei gleiche Grautöne)
  parking: PAL.graphite50,
  road: PAL.graphite25,
  park: PAL.salbeiGruen,
  open: PAL.terrain1
} as const;
export type SiteUseKey = keyof typeof SITE_USE_COLORS;

export interface Segment {
  key: string;
  label: string;
  value: number;
  /** 0…1 of the total */
  share: number;
  color: string;
  /** neutral remainder (drawn as track, not as a series) */
  rest?: boolean;
}

export interface SiteUse {
  /** plot area, undefined without a site boundary or generative zone */
  area?: number;
  total: number;
  segments: Segment[];
}

export function siteUse(a: Areas, norm: StatNorm = 'din'): SiteUse {
  const din = norm === 'din';
  const parts: [SiteUseKey, string, number][] = [
    ['built', din ? t('Built-up') : t('Footprint'), a.footprintArea],
    ['parking', t('Parking'), a.parkingArea],
    ['road', din ? t('Traffic') : t('Roads'), a.roadArea],
    ['park', din ? t('Green') : t('Parks'), a.parkArea]
  ];
  const used = parts.reduce((s, p) => s + Math.max(0, p[2]), 0);
  const total = Math.max(a.siteArea ?? 0, used);
  const segments: Segment[] = parts
    .filter((p) => p[2] > 0.5)
    .map(([key, label, value]) => ({ key, label, value, share: total ? value / total : 0, color: SITE_USE_COLORS[key] }));
  const open = a.siteArea === undefined ? 0 : Math.max(0, total - used);
  if (open > 0.5) segments.push({ key: 'open', label: t('Open'), value: open, share: open / total, color: SITE_USE_COLORS.open, rest: true });
  return { area: a.siteArea, total, segments };
}

export interface ChainRow {
  key: 'gfa' | 'gia' | 'nia';
  label: string;
  value: number;
  /** share of the gross floor area, 0…1 */
  share: number;
}

/** Flächenkette: brutto → innerhalb der Außenwände → nutzbar */
export function areaChain(a: Areas, norm: StatNorm = 'din'): ChainRow[] {
  const g = a.grossFloorArea;
  const din = norm === 'din';
  return [
    { key: 'gfa', label: din ? 'BGF' : 'GFA', value: g, share: g > 0 ? 1 : 0 },
    { key: 'gia', label: din ? t('excl. external walls') : 'GIA', value: a.grossInternalArea, share: g > 0 ? a.grossInternalArea / g : 0 },
    { key: 'nia', label: din ? 'NUF' : 'NIA', value: a.netInternalArea, share: g > 0 ? a.netInternalArea / g : 0 }
  ];
}

export interface BuildingRow {
  id: string;
  /** running number in the order of the scenario objects */
  no: number;
  label: string;
  gfa: number;
  nia: number;
  units: number;
  floors: number;
}

/** Gebäude nach BGF absteigend; die Nummer folgt der Objektreihenfolge (stabil, auch wenn sich die Rangfolge ändert) */
export function buildingRows(stats: Pick<ScenarioStatistics, 'buildings'>): BuildingRow[] {
  return stats.buildings
    .map((b, i) => ({ id: b.buildingId, no: i + 1, label: t('Building {n}', { n: i + 1 }), gfa: b.gfa, nia: b.nia, units: b.units, floors: b.floors }))
    .sort((x, y) => y.gfa - x.gfa || x.no - y.no);
}

export interface SavedZoneInputs {
  parcelId: string;
  inputs?: Partial<GenerateOnParcelInputs>;
}

export interface SiteTargets {
  /** target floor area ratio, weighted by zone area */
  far: number;
  /** site coverage range that follows from the FAR and the range of storeys */
  scrMin: number;
  scrMax: number;
  parkingRatio: number;
  gfa: number;
  area: number;
}

/**
 * Ziele des Generators je generativer Zone (gespeichert unter `buildableAreasInputs`), flächengewichtet.
 * `zoneId` beschränkt auf eine Zone. Ohne generative Zone gibt es kein Ziel.
 */
export function siteTargets(objects: PlotraObject[], saved: SavedZoneInputs[], zoneId?: string): SiteTargets | null {
  const zones = objects.filter(
    (o): o is ZoneObject => o.type === 'zone' && o.properties.type === 'generative-zone' && o.properties.isVisible !== false && (!zoneId || o.id === zoneId)
  );
  let area = 0, gfa = 0, lo = 0, hi = 0, park = 0;
  for (const z of zones) {
    const a = polygonArea(footprintPolygon(z.footprint));
    if (!(a > 0)) continue;
    const i = { ...DEFAULT_GENERATION_INPUTS, ...(saved.find((s) => s.parcelId === z.id)?.inputs ?? {}) };
    const far = Number(i.targetFloorAreaRatio) || 0;
    area += a;
    gfa += far * a;
    lo += (far / Math.max(1, i.averageNumberOfFloorsMax)) * a;
    hi += (far / Math.max(1, i.averageNumberOfFloorsMin)) * a;
    park += (Number(i.targetParkingRatio) || 0) * a;
  }
  if (!(area > 0)) return null;
  return { far: gfa / area, scrMin: Math.min(1, lo / area), scrMax: Math.min(1, hi / area), parkingRatio: park / area, gfa, area };
}

/** "schöne" Obergrenze einer Skala: 1 / 2 / 2,5 / 5 × 10ⁿ über dem Wert */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

export interface Report {
  norm: StatNorm;
  areas: Areas;
  ratios: Ratios;
  quantities: Quantities;
  site: SiteUse;
  chain: ChainRow[];
  buildings: BuildingRow[];
  mix: MixCompliance;
  targets: SiteTargets | null;
  /** short terms of the norm */
  term: { gfa: string; nia: string; far: string; scr: string; units: string };
  approximate: boolean;
}

export function buildReport(
  scope: Pick<ScenarioStatistics, 'areas' | 'ratios' | 'quantities'>,
  all: ScenarioStatistics,
  opts: { norm: StatNorm; mixTarget: { name: string; percentage: number }[]; objects: PlotraObject[]; saved: SavedZoneInputs[]; zoneId?: string }
): Report {
  const din = opts.norm === 'din';
  const whole = scope === all;
  return {
    norm: opts.norm,
    areas: scope.areas,
    ratios: scope.ratios,
    quantities: scope.quantities,
    site: siteUse(scope.areas, opts.norm),
    chain: areaChain(scope.areas, opts.norm),
    buildings: whole ? buildingRows(all) : [],
    mix: mixCompliance(scope.quantities.unitsByType, opts.mixTarget),
    targets: siteTargets(opts.objects, opts.saved, whole ? undefined : opts.zoneId),
    term: din ? { gfa: 'BGF', nia: 'NUF', far: 'GFZ', scr: 'GRZ', units: t('units (abbr.)') } : { gfa: 'GFA', nia: 'NIA', far: 'FAR', scr: 'SCR', units: t('units') },
    approximate: all.approximate
  };
}

// ---------------------------------------------------------------------------
// Zeilen für die Balkendiagramme (components/charts/RankBars)

export interface RankRow {
  key: string;
  label: string;
  value: number;
  /** text at the tip of the bar */
  text: string;
  /** second, quieter text after the value */
  note?: string;
  /** comparison mark on the same scale */
  mark?: number;
  color?: string;
  /** tooltip detail */
  detail?: string;
}

const pct = (v: number) => `${formatNumber(v * 100, 0)} %`;

/** BGF → innerhalb der Außenwände → NUF, jeweils mit Anteil an der BGF */
export function chainBars(r: Report): RankRow[] {
  return r.chain.map((c) => ({
    key: c.key,
    label: c.label,
    value: c.value,
    text: `${formatNumber(c.value, 0)} m²`,
    note: c.key === 'gfa' ? undefined : pct(c.share),
    detail: c.key === 'gfa' ? `${formatNumber(c.value, 0)} m²` : `${formatNumber(c.value, 0)} m² · ${t('{pct} of the {term}', { pct: pct(c.share), term: r.term.gfa })}`
  }));
}

/** Gebäude nach BGF; über `limit` hinaus fasst eine Zeile den Rest zusammen */
export function buildingBars(r: Report, limit = 8): { rows: RankRow[]; more: number } {
  const list = r.buildings.slice(0, limit);
  const rows = list.map((b) => ({
    key: b.id,
    label: b.label,
    value: b.gfa,
    text: `${formatNumber(b.gfa, 0)} m²`,
    note: b.units ? `${b.units} ${r.term.units}` : undefined,
    detail: [`${r.term.gfa} ${formatNumber(b.gfa, 0)} m²`, `${r.term.nia} ${formatNumber(b.nia, 0)} m²`, t('{n} floors', { n: b.floors }), b.units ? `${b.units} ${r.term.units}` : ''].filter(Boolean).join(' · ')
  }));
  return { rows, more: Math.max(0, r.buildings.length - list.length) };
}

/** Wohnungsmix: Ist-Anteil als Balken, Ziel als Strich */
export function mixBars(r: Report, color: (type: string) => string): RankRow[] {
  return r.mix.rows.map((m) => ({
    key: m.type,
    label: t(m.type),
    value: m.actual,
    mark: m.target,
    color: color(m.type),
    text: pct(m.actual),
    note: String(m.count),
    detail: t('{count} units · actual {actual} · target {target}', { count: m.count, actual: pct(m.actual), target: pct(m.target) })
  }));
}

/** Stellplätze: vorhanden gegen Bedarf (vom Generator gesetzt, sonst Wohnungen × Stellplatzschlüssel der Zone) */
export function parkingDemand(r: Report): { spots: number; required?: number; max: number } {
  const spots = r.quantities.numberOfParkingSpots;
  const required = r.quantities.requiredParkingSpots ?? (r.targets && r.quantities.numberOfUnits ? Math.ceil(r.quantities.numberOfUnits * r.targets.parkingRatio) : undefined);
  return { spots, required, max: niceMax(Math.max(spots, required ?? 0, 1) * 1.05) };
}
