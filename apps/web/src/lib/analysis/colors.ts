// Farben der abgeleiteten Geländeanalysen – eine Quelle für Zeichnung (scene/terrainAnalysis.ts) und Legende
// (workspace/legends.ts terrainAnalysisLegend). Nur Farben aus der Palette.
import { PAL, type PalKey } from '../palette.gen';
import type { BlueGreenCategory } from './blueGreen';
import type { HeatClass } from './heat';
import type { HandClass, TwiClass } from './hydrology';

const k = <T extends string>(m: Record<T, PalKey>): Readonly<Record<T, string>> => Object.fromEntries(Object.entries(m).map(([a, b]) => [a, PAL[b as PalKey]])) as Record<T, string>;

/** HAND (Hochwasser): nur Wasserblau, hell → dunkel (Datenfarben 02.12.2026) */
export const HAND_COLORS = k<HandClass>({ high: 'wasser100', medium: 'wasser75', low: 'wasser50', minimal: 'wasser25' });
/** TWI (Bodenfeuchte): trocken Gelborange → neutrale Mitte → nass Wasserblau */
export const TWI_COLORS = k<TwiClass>({ dry: 'gelb300', fairlyDry: 'gelb50', moderate: 'mapLand', moist: 'wasser50', wet: 'wasser100' });
/** Oberflächenwärme: heiß Orange → neutrale Mitte → kühl Wasserblau */
export const HEAT_COLORS = k<HeatClass>({ hot: 'orange500', warm: 'orange200', neutral: 'mapLand', cool: 'wasser50', cold: 'wasser100' });
/** Blau-grünes Gerüst: Gewässer Wasserblau, Grün aus Salbei, Pocket Park Gelborange; der Korridor wird als gestrichelte Linie gezeichnet */
export const BLUE_GREEN_COLORS = k<BlueGreenCategory>({ water: 'wasser100', protect: 'salbeiGruen', ecoPark: 'salbeiGruen50', green: 'salbeiGruen50', corridor: 'sage800', pocketPark: 'gelb300' });

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
