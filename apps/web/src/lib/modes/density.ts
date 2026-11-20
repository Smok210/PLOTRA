// Dichte- und Ertragskennwerte für die Übersicht in Auswerten (Dok. 61 §5.2, Stufe 3) aus den Kennzahlen der Variante.
// Belegung je Wohnungstyp und Freifläche aus @plotra/engine/siteFigures – gleich mit Projektübersicht und Blatt „Dichte und Freiraum“.
import { estimateResidents, openSpaceShare } from '@plotra/engine/siteFigures';
import type { ScenarioStatistics } from '../workspace/statistics';

export interface DensityFigures {
  /** Grundstücks- bzw. Gebietsfläche in ha (null ohne Grundstück) */
  areaHa: number | null;
  units: number;
  residents: number;
  unitsPerHa: number | null;
  residentsPerHa: number | null;
  /** Freifläche (unbebaut ohne Verkehr und Stellplätze) als Anteil des Grundstücks 0–1 */
  openShare: number | null;
  /** Wohnfläche als Näherung aus den Wohnungsgrundrissen (Summe der Wohnungsflächen, keine WoFlV-Berechnung) */
  livingArea: number;
}

export function densityFigures(s: Pick<ScenarioStatistics, 'areas' | 'quantities'>): DensityFigures {
  const units = s.quantities.numberOfUnits || 0;
  const residents = estimateResidents(units, s.quantities.unitsByType);
  const site = s.areas.siteArea;
  const ha = site && site > 0 ? site / 10000 : null;
  const open = openSpaceShare(s.areas);
  return {
    areaHa: ha,
    units,
    residents,
    unitsPerHa: ha ? units / ha : null,
    residentsPerHa: ha ? residents / ha : null,
    openShare: open,
    livingArea: units * (s.areas.averageUnitSize || 0)
  };
}
