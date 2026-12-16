// Bürofassade (Dok. 121, 14.12.2026): ein Gebäude, dessen Geschosse überwiegend Büro sind, trägt ohne eigene Wahl die Glasfassade im
// 1,35-m-Modul, und Abschnitte ohne Grundriss bekommen das Büro-Achsraster statt Wohnfenstern und Balkonen.
import { floorUsesOf } from '@plotra/engine/uses';
import { lodgingBlockLayouts } from '@plotra/engine/lodgingRooms';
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

type Win = { at: { x: number; y: number }; dir: { x: number; y: number }; width: number };
const winCache = new WeakMap<object, Map<number, Win[]>>();
/**
 * Fenster der Zimmergrundrisse (1. OG) je Abschnitt (unabhängige Prüfung 15.12.2026): die 3D-Fassade von Hotel und Wohnheim setzt ihre
 * Lochfenster dorthin statt in ein festes Achsraster. Gemerkt je Volumen (meshDatas).
 */
export function lodgingWindowsOf(meshDatas: readonly unknown[] | undefined): ((blockIndex: number) => Win[] | undefined) | undefined {
  if (!meshDatas?.length) return undefined;
  let m = winCache.get(meshDatas);
  if (!m) {
    m = new Map();
    try {
      for (const [bi, L] of lodgingBlockLayouts(meshDatas as never, 1)) m.set(bi, (L as { windows: Win[] }).windows);
    } catch {
      /* ohne Zimmergrundriss bleibt das Achsraster */
    }
    winCache.set(meshDatas, m);
  }
  const mm = m;
  return mm.size ? (bi) => mm.get(bi) : undefined;
}
