// Farben der abgeleiteten Geländeanalysen – eine Quelle für Zeichnung (scene/terrainAnalysis.ts) und Legende
// (workspace/legends.ts terrainAnalysisLegend). Nur Farben aus der Palette.
import { PAL, type PalKey } from '../palette.gen';
import type { BlueGreenCategory } from './blueGreen';
import type { HeatClass } from './heat';
import type { HandClass, TwiClass } from './hydrology';

const k = <T extends string>(m: Record<T, PalKey>): Readonly<Record<T, string>> => Object.fromEntries(Object.entries(m).map(([a, b]) => [a, PAL[b as PalKey]])) as Record<T, string>;

/** HAND: tief über der Tiefenlinie = kräftiges Blau */
export const HAND_COLORS = k<HandClass>({ high: 'indigo100', medium: 'apt4', low: 'apt2', minimal: 'frost50' });
/** TWI: trocken (hell, warm) → nass (Blau) */
export const TWI_COLORS = k<TwiClass>({ dry: 'sun5', fairlyDry: 'frost100', moderate: 'apt1', moist: 'apt3', wet: 'indigo100' });
/** Oberflächenwärme: heiß (Orange) → kühl (Petrol) */
export const HEAT_COLORS = k<HeatClass>({ hot: 'sunrise100', warm: 'sunrise50', neutral: 'sun5', cool: 'petrol50', cold: 'petrol100' });
/** Blau-grünes Gerüst */
export const BLUE_GREEN_COLORS = k<BlueGreenCategory>({ water: 'apt4', protect: 'themeGrn', ecoPark: 'petrol50', green: 'useCivic', corridor: 'themeGrn', pocketPark: 'sunrise100' });

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
