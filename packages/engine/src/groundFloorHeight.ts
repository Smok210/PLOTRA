// Geschosshöhe des Erdgeschosses nach seiner Nutzung (Nutzer 01.12.2026): Wohnen im EG hat die Höhe der Obergeschosse, nur Gewerbe
// (bzw. die Vorgabe „an der Straße“) die erhöhte Gewerbehöhe. Eine bewusst gesetzte EG-Höhe bleibt beim Umschalten der Nutzung stehen.
import type { GroundFloorUse } from './types.js';

/** Voreingestellte Gewerbe-EG-Höhen: Generator (DEFAULT_INPUTS.firstFloorHeight) und gezeichnete Gebäude der App (drawTool) */
export const AUTO_COMMERCIAL_GROUND_FLOOR_HEIGHTS: readonly number[] = [4, 4.5];

const EPS = 1e-6;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

/**
 * EG-Höhe des Generators je Erdgeschossnutzung der Zone: 'apartments' = Regelgeschosshöhe, sonst die vorgegebene EG-Höhe
 * ('commercial' und 'street' wie bisher; bei 'street' haben auch Hofabschnitte mit Wohnen die EG-Höhe, damit die Geschosse
 * aneinanderstoßender Abschnitte auf einer Höhe bleiben).
 */
export function groundFloorHeightFor(use: GroundFloorUse | undefined, firstFloorHeight: number, floorHeight: number): number {
  return use === 'apartments' ? floorHeight : firstFloorHeight;
}

/**
 * EG-Höhe nach dem Umschalten der EG-Nutzung eines Gebäudes bzw. Abschnitts. Nur eine noch voreingestellte Höhe geht mit:
 * Gewerbe → Wohnen senkt eine voreingestellte Gewerbehöhe (4 m, 4,5 m bzw. `commercialHeight`) auf die Regelgeschosshöhe,
 * Wohnen → Gewerbe hebt eine EG-Höhe gleich der Regelgeschosshöhe auf `commercialHeight`. Jede andere Höhe gilt als vom
 * Nutzer gesetzt und bleibt.
 */
export function groundFloorHeightOnUseChange(o: {
  current: number;
  floorHeight: number;
  to: 'commercial' | 'apartments';
  /** EG-Höhe für Gewerbe, wenn sie beim Umschalten neu gesetzt wird */
  commercialHeight: number;
}): number {
  const { current, floorHeight, to, commercialHeight } = o;
  if (to === 'apartments') {
    const auto = same(current, commercialHeight) || AUTO_COMMERCIAL_GROUND_FLOOR_HEIGHTS.some((h) => same(current, h));
    return auto && current > floorHeight + EPS ? floorHeight : current;
  }
  return same(current, floorHeight) && commercialHeight > floorHeight + EPS ? commercialHeight : current;
}
