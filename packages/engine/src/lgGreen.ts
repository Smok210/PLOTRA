/**
 * Regel LG-8c (Prüfung 15.11.2026, Blockrand 80 × 60 m bei 11,5 m: 25,85-m-Abschnitt zwischen zwei Spänner-Ecken): die Rechnung
 * lgSectionPlannable (laubengang.ts) arbeitet mit Spannen und Flächen ohne die Feinheiten der Teilung (geschrumpfte Felder, Kernlage,
 * Hochstufung nach Fläche). An den Rändern ihrer Fenster meldet sie planbar, wo planBlock keine Variante mit lauter planbaren Feldern
 * bildet – bei 11 und 11,5 m und mit Giebeln bis zu 45 von 511 Längen (Messung 15.11.2026, 14,5–40 m in 5-cm-Schritten). Der
 * Abschnitt bekam dann als erste Teilung die freie Suche an der Galerie, danach eine rote Ersatzteilung (1-Zi-Wohnungen mit
 * Wohnräumen um 38 m², 3-Zi-Wohnung mit Diele 17,6 m²).
 *
 * lgSectionGreen prüft deshalb wie building.ts (Variantenwahl): gibt es unter den Varianten der geraden Laubengang-Familien eine, deren
 * Teilung in planBlock lauter planbare Felder (Ampel) und Wohnungen im Flächenband ihres Typs (± 7 %) hat? Rechnet nur dort, wo
 * lgSectionPlannable schon planbar meldet (Vorfilter), und merkt sich das Ergebnis je Länge, Tiefe und Giebel.
 */
import { planBlock } from './floorplan.js';
import { teilungInfeasibleFields } from './teilungCheck.js';
import { FAMILIES, UNIT_SIZES, getVariants } from './typologies.js';
import type { BlockPlanConfig } from './types.js';

/** Geschosse und Höhen der Prüfung (wie die Messung in laubengang.ts: zwischen 4 und 6 Geschossen) */
const PROBE = { floors: 5, firstFloorHeight: 3.5, floorHeight: 3 } as const;
const cache = new Map<string, boolean>();

export function lgSectionGreen(length: number, depth: number, startGable: boolean, endGable: boolean, cfg: BlockPlanConfig): boolean {
  const L = Math.round(length * 100) / 100;
  const key = `${L.toFixed(2)}|${depth.toFixed(2)}|${+startGable}${+endGable}|${cfg.outerWallThickness}|${cfg.unitSeparatingWallThickness}|${cfg.shaftWallThickness}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const centerline = [{ x: 0, y: 0 }, { x: L, y: 0 }];
  let ok = false;
  for (const fam of FAMILIES) {
    if (!fam.laubengang || fam.corner || ok) continue;
    for (const v of getVariants(fam.id)) {
      const t = planBlock({
        centerline, width: depth, typologyId: v.typologyId, variantId: v.variantId, units: v.units, numberOfFloors: PROBE.floors,
        firstFloorHeight: PROBE.firstFloorHeight, floorHeight: PROBE.floorHeight, floorFunctionIds: [], startGable, endGable,
        blockIndex: 0, buildingId: 'lg-probe', cfg,
      });
      if (!t.teilung || !t.teilung.fields.length) continue;
      const f0 = t.units[0]?.floor;
      const offBand = t.units.some((u) => u.floor === f0 && !!UNIT_SIZES[u.type] && (u.area < UNIT_SIZES[u.type].min * 0.93 || u.area > UNIT_SIZES[u.type].max * 1.07));
      if (offBand) continue;
      if (teilungInfeasibleFields({ teilung: t.teilung, centerline, width: depth, outerWallThickness: cfg.outerWallThickness, startGable, endGable }) === 0) {
        ok = true;
        break;
      }
    }
  }
  cache.set(key, ok);
  return ok;
}
