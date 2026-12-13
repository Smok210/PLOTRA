// Wirksamer Grundriss je Abschnitt eines Gebäudes (Dok. 52 E1/E4, Autonomlauf 17.11.2026): der berechnete Plan des Grundrissdienstes
// oder – wenn der Abschnitt bearbeitet ist – die eingefrorene Ausgangsfassung mit den Bearbeitungen. Bearbeitete Abschnitte gelten
// auch ohne Neuberechnung (nach dem Neuladen der Seite, in einer anderen Sitzung) und auch dann, wenn der Dienst inzwischen einen
// anderen Plan liefert (Nutzerentscheid 16.11.2026: einfrieren).
//
// Eine Quelle für alle Verbraucher: Plan-Blatt, Übersicht, 3D-Übernahme, Export und Kennzahlen.

import type { BuildingObject } from '../types';
import { detailedPlans } from './detailedPlans.svelte';
import type { FpPlan, FpVariant } from './floorPlanDto';
import { planEditor } from './planEditor.svelte';
import { alignRoomPolygons } from '@plotra/planedit/planGraph/align';

export interface EffectivePlan {
  blockIndex: number;
  plan: FpPlan;
  /** Variante, wie sie gilt: berechnet oder Ausgangsfassung + Bearbeitungen */
  variant: FpVariant;
  /** Ausgangsfassung (berechnet bzw. eingefroren) – für das Plan-Blatt, das die Bearbeitung selbst darüberlegt */
  base: FpVariant;
  edited: boolean;
  /** Abschnitt kommt nur aus der gespeicherten Bearbeitung (kein berechneter Plan in dieser Sitzung) */
  frozenOnly: boolean;
  /** berechnete Variante dieser Sitzung (für „Neu anwenden“), auch wenn die Bearbeitung gilt */
  computed: FpVariant | null;
  /**
   * Bearbeitungsstand (Signatur der Operationen; leer ohne angewandte Bearbeitung). Gehört in jeden Schlüssel, der abgeleitete Daten
   * puffert (3D-Übernahme), sonst folgen sie dem bearbeiteten Plan nicht.
   */
  editKey: string;
}

// der Editor kennt den Generatorstand, mit dem ein Gebäude in dieser Sitzung berechnet wurde (Einfrieren, E4)
planEditor.versionOf = (buildingId) => detailedPlans.entries?.[buildingId]?.job?.generatorVersion ?? null;
// Landesrecht wie die Server-Prüfung (planEditApi.ts check): das des Auftrags, sonst das aktuelle
planEditor.stateOf = (buildingId) => detailedPlans.entries?.[buildingId]?.job?.settings?.state ?? detailedPlans.legalState ?? null;

const stubPlan = (buildingId: string, blockIndex: number, v: FpVariant): FpPlan => ({ schema: 'plotra-floorplan/1', buildingId, blockIndex, variants: [v], notice_de: null, attribution: null });

/**
 * Abschnitte mit berechnetem oder eingefrorenem Plan; `applyEdits` = Bearbeitungen angewandt (für 3D, Export, Kennzahlen): der
 * gespeicherte Stand ohne laufende Vorschau beim Ziehen, mit neu berechneten Kennzahlen (`units[].woflvM2`, `metrics`; planMetrics.ts).
 */
export function effectivePlans(b: BuildingObject, applyEdits = true): EffectivePlan[] {
  const computed = detailedPlans.selected(b);
  const { blocks } = planEditor.frozen(b.id);
  const byBlock = new Map<number, EffectivePlan>();
  for (const x of computed) byBlock.set(x.blockIndex, { blockIndex: x.blockIndex, plan: x.plan, variant: x.variant, base: x.variant, edited: false, frozenOnly: false, editKey: '', computed: x.variant });
  for (const f of blocks) {
    const cur = byBlock.get(f.blockIndex);
    byBlock.set(f.blockIndex, { blockIndex: f.blockIndex, plan: cur?.plan ?? stubPlan(b.id, f.blockIndex, f.base), variant: f.base, base: f.base, edited: true, frozenOnly: !cur, editKey: '', computed: cur?.computed ?? null });
  }
  // alles zurückgenommen: ohne berechneten Plan gilt die Ausgangsfassung weiter (nicht als bearbeitet)
  for (const f of planEditor.emptyBases(b.id)) {
    if (byBlock.has(f.blockIndex)) continue;
    byBlock.set(f.blockIndex, { blockIndex: f.blockIndex, plan: stubPlan(b.id, f.blockIndex, f.base), variant: f.base, base: f.base, edited: false, frozenOnly: true, editKey: '', computed: null });
  }
  // Raumgrenzen auf die Wände des Modells (schiefe Ecken: Polygon des Generators mit altem Winkel, Nutzer 13.12.2026); die
  // Ausgangsfassung bearbeiteter Abschnitte bleibt unverändert (Grundlage der Bearbeitungen)
  const aligned = (x: EffectivePlan): EffectivePlan => ({ ...x, variant: alignRoomPolygons(x.variant), base: x.edited ? x.base : alignRoomPolygons(x.base) });
  const out = [...byBlock.values()].sort((a, c) => a.blockIndex - c.blockIndex);
  if (!applyEdits) return out.map(aligned);
  return out.map((x) => {
    if (!x.edited) return aligned(x);
    const c = planEditor.committed(b.id, x.blockIndex);
    return aligned(c && c.res.parts ? { ...x, variant: c.res.variant, editKey: c.sig } : x);
  });
}

/** hat das Gebäude bearbeitete Abschnitte (gespeichert oder laufend)? */
export const hasEdits = (buildingId: string): boolean => {
  const f = planEditor.frozen(buildingId);
  return f.missing.length > 0 || f.blocks.some((b) => planEditor.edited(buildingId, b.blockIndex));
};
