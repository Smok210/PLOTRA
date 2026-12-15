// Bürofassade (Dok. 121, 14.12.2026): ein Gebäude, dessen Geschosse überwiegend Büro sind, trägt ohne eigene Wahl die Glasfassade im
// 1,35-m-Modul, und Abschnitte ohne Grundriss bekommen das Büro-Achsraster statt Wohnfenstern und Balkonen.
import { floorUsesOf } from '@plotra/engine/uses';
import { OFFICE_DEFAULT_ORDER } from './facadeOrders';

/** überwiegend Büro (nach Geschossfläche) */
export function isOfficeBuilding(o: unknown): boolean {
  let all = 0, office = 0;
  try {
    for (const f of floorUsesOf(o as never)) {
      all += f.weight;
      if (f.use === 'office') office += f.weight;
    }
  } catch {
    return false;
  }
  return all > 0 && office / all >= 0.5;
}

/** Ordnung, die das Gebäude ohne eigene Wahl trägt */
export const fallbackOrderOf = (o: unknown): string | null => (isOfficeBuilding(o) ? OFFICE_DEFAULT_ORDER : null);

/** Hotel/Wohnheim (Dok. 121): überwiegend Beherbergung → Zimmerachse der Fassade (Programmachse `lodgingAxis`, sonst Richtwert) */
export function lodgingFacadeOf(o: unknown): { axis: number } | null {
  let all = 0, hotel = 0, student = 0;
  try {
    for (const f of floorUsesOf(o as never)) {
      all += f.weight;
      if (f.use === 'hotel') hotel += f.weight;
      if (f.use === 'student') student += f.weight;
    }
  } catch {
    return null;
  }
  if (!(all > 0) || (hotel + student) / all < 0.5) return null;
  const v = (o as { properties?: { lodgingAxis?: unknown } }).properties?.lodgingAxis;
  return { axis: typeof v === 'number' && v >= 2.9 && v <= 4.8 ? v : hotel >= student ? 3.6 : 3.45 };
}
