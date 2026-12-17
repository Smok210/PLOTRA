// Varianten (intern: evaluations/„scenarios“): Anzeigename und Vergleichstabelle. Reine Funktionen, ohne Svelte-Zustand.
import type { ScenarioStatistics } from './statistics';
import { UNIT_TYPES } from './statistics';
import { t } from '../i18n/index.svelte';

/**
 * Anzeigename einer Variante: der Server vergibt Standardnamen auf Englisch („Scenario 3“, „… (copy)“),
 * angezeigt werden sie in der UI-Sprache („Variante 3“, „… (Kopie)“). Eigene Namen bleiben unverändert.
 */
export function variantName(name: string | undefined | null): string {
  if (!name) return '';
  let base = name;
  let copies = 0;
  while (base.endsWith(' (copy)')) {
    base = base.slice(0, -' (copy)'.length);
    copies++;
  }
  const m = /^Scenario (\d+)$/.exec(base);
  let out = m ? t('Scenario {n}', { n: m[1] }) : base;
  for (let i = 0; i < copies; i++) out += ` ${t('(copy)')}`;
  return out;
}

/** Kennwerte einer Variante: Statistik und (Dok. 129 S3) Solar aus dem Modell */
export type VariantStats = ScenarioStatistics & { solar?: { kwp: number; mwh: number | null } };

/** Kennzahl der Vergleichstabelle */
export interface VariantMetric {
  key: string;
  /** englischer Quelltext (wird mit t() übersetzt) */
  label: string;
  group: 'areas' | 'ratios' | 'units' | 'parking' | 'energy';
  decimals: number;
  /** Anteil an den Wohnungen (Wohnungsmix): Abweichung in Prozentpunkten statt relativ */
  share?: boolean;
  /** Einrückung unter der vorigen Zeile */
  indent?: boolean;
  value: (s: VariantStats) => number | undefined;
}

const unitShare = (s: ScenarioStatistics, type: string) => {
  const total = UNIT_TYPES.reduce((sum, u) => sum + (s.quantities.unitsByType[u] ?? 0), 0);
  return total ? (s.quantities.unitsByType[type] ?? 0) / total : undefined;
};

export const VARIANT_METRICS: VariantMetric[] = [
  { key: 'GFA', label: 'GFA [m²]', group: 'areas', decimals: -1, value: (s) => s.areas.grossFloorArea },
  { key: 'NIA', label: 'NIA [m²]', group: 'areas', decimals: -1, value: (s) => s.areas.netInternalArea },
  { key: 'NIA_GFA', label: 'NIA / GFA [%]', group: 'areas', decimals: 1, value: (s) => (s.ratios.niaGfaRatio === undefined ? undefined : s.ratios.niaGfaRatio * 100) },
  { key: 'FAR', label: 'FAR', group: 'ratios', decimals: 2, value: (s) => s.ratios.floorAreaRatio },
  { key: 'SCR', label: 'SCR', group: 'ratios', decimals: 2, value: (s) => s.ratios.siteCoverageRatio },
  { key: 'BUILDINGS', label: 'Buildings', group: 'ratios', decimals: 0, value: (s) => s.quantities.numberOfBuildings },
  { key: 'FLOORS', label: 'Avg. floors', group: 'ratios', decimals: 1, value: (s) => s.quantities.averageFloors },
  { key: 'UNITS', label: 'Units', group: 'units', decimals: 0, value: (s) => s.quantities.numberOfUnits },
  { key: 'UNIT_SIZE', label: 'Avg. unit size [m²]', group: 'units', decimals: 0, value: (s) => s.areas.averageUnitSize },
  ...UNIT_TYPES.map(
    (u): VariantMetric => ({ key: `MIX_${u}`, label: u, group: 'units', decimals: 0, share: true, indent: true, value: (s) => unitShare(s, u) })
  ),
  { key: 'PARKING', label: 'Parking spots', group: 'parking', decimals: 0, value: (s) => s.quantities.numberOfParkingSpots },
  { key: 'PARKING_REQUIRED', label: 'Required parking spots', group: 'parking', decimals: 0, indent: true, value: (s) => s.quantities.requiredParkingSpots },
  {
    key: 'PARKING_BALANCE',
    label: 'Parking balance',
    group: 'parking',
    decimals: 0,
    indent: true,
    value: (s) => (s.quantities.requiredParkingSpots ? Math.round(s.quantities.numberOfParkingSpots) - s.quantities.requiredParkingSpots : undefined)
  },
  // Solar (Dok. 129 S3): Leistung und Ertrag der Belegung je Variante (Ertrag ohne Verschattung, damit alle gleich rechnen)
  { key: 'SOLAR_KWP', label: 'PV output [kWp]', group: 'energy', decimals: 0, value: (s) => s.solar?.kwp },
  { key: 'SOLAR_MWH', label: 'PV yield [MWh/year]', group: 'energy', decimals: 1, value: (s) => s.solar?.mwh ?? undefined }
];

export type Deviation = 'ref' | 'same' | 'up' | 'down' | 'none';

export interface CompareCell {
  id: string;
  value: number | undefined;
  /** Differenz zur Referenz (Wohnungsmix: in Prozentpunkten) */
  delta: number | undefined;
  deviation: Deviation;
}

export interface CompareRow {
  metric: VariantMetric;
  cells: CompareCell[];
  /** mindestens eine Variante weicht deutlich von der Referenz ab */
  differs: boolean;
}

/** Schwellen „deutliche Abweichung“: relativ 5 % (mindestens 0,5 Einheiten der letzten Stelle), Anteile 5 Prozentpunkte */
export const REL_TOLERANCE = 0.05;
export const SHARE_TOLERANCE = 0.05;

function deviation(metric: VariantMetric, value: number | undefined, ref: number | undefined): { delta: number | undefined; deviation: Deviation } {
  if (value === undefined || ref === undefined || !Number.isFinite(value) || !Number.isFinite(ref)) return { delta: undefined, deviation: 'none' };
  const delta = value - ref;
  const step = metric.decimals > 0 ? 10 ** -metric.decimals : 1;
  const tol = metric.share ? SHARE_TOLERANCE : Math.max(Math.abs(ref) * REL_TOLERANCE, step / 2);
  if (Math.abs(delta) < tol - 1e-12) return { delta, deviation: 'same' };
  return { delta, deviation: delta > 0 ? 'up' : 'down' };
}

/**
 * Vergleichstabelle: eine Zeile je Kennzahl, eine Zelle je Variante, Abweichung zur Referenzvariante.
 * Zeilen ohne Wert in allen Varianten (z. B. Stellplatz-Soll ohne Generator) fallen weg.
 */
export function compareVariants(columns: { id: string; stats: VariantStats }[], referenceId: string | null, metrics = VARIANT_METRICS): CompareRow[] {
  const ref = columns.find((c) => c.id === referenceId) ?? columns[0];
  const rows: CompareRow[] = [];
  for (const metric of metrics) {
    const values = columns.map((c) => metric.value(c.stats));
    if (values.every((v) => v === undefined)) continue;
    const refValue = ref ? metric.value(ref.stats) : undefined;
    const cells = columns.map((c, i): CompareCell => {
      if (c.id === ref?.id) return { id: c.id, value: values[i], delta: undefined, deviation: 'ref' };
      return { id: c.id, value: values[i], ...deviation(metric, values[i], refValue) };
    });
    rows.push({ metric, cells, differs: cells.some((c) => c.deviation === 'up' || c.deviation === 'down') });
  }
  return rows;
}
