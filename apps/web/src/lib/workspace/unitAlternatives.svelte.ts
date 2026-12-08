// Grundrissbibliothek pro Wohnung (Nutzer 05.12.2026: „Pro Wohnung statt global“): die alternativen Raumanordnungen, die der
// Generator für das Feld der gewählten Wohnung findet. Der Server rechnet sie aus dem Lauf des Teilstücks (Sekunden), jede kommt als
// ganze Blockvariante, in der nur diese Wohnung getauscht ist. Übernehmen = diese Blockvariante wählen (detailedPlans.adoptVariant);
// übernommene Anordnungen bleiben in den Alternativen der nächsten Wohnung erhalten (`swaps`).
import { floorPlanApi } from '../api/endpoints';
import { withModelAreas } from './planAreas';
import type { FpUnit, FpVariant } from './floorPlanDto';

/** übernommene Raumanordnung: Wohnung des Blockplans (1-basiert) und Kennung der Ableitung */
export interface FpUnitSwap {
  unitIndex: number;
  id: string;
}

export interface FpUnitAlternative {
  /** Kennung der Ableitung (stabil für dieselbe Berechnung) */
  id: string;
  /** Grundmuster der Bibliothek ('ZONES:…' / 'GENERIC:…' = Zonen-Suche) */
  patternId: string;
  /** Kosten der Ableitung (kleiner = besser, nur innerhalb eines Felds vergleichbar) */
  cost: number;
  /** die Anordnung der gewählten Variante */
  current: boolean;
  unit: FpUnit;
  /** ganze Blockvariante mit dieser Anordnung (fehlt bei der gewählten ohne übernommene) */
  variant?: FpVariant;
}

export interface FpUnitAlternatives {
  schema: 'plotra-unit-alternatives/1';
  blockIndex: number;
  variantIndex: number;
  /** Blockvariante, für die die Alternativen gelten; null = nicht verfügbar (Grund in reason_de) */
  variantKey: string | null;
  unitIndex: number;
  swaps?: FpUnitSwap[];
  reason_de: string | null;
  alternatives: FpUnitAlternative[];
}

/** Anfrage: Auftrag, Abschnitt, Variante des Servers (Index in plan.variants), Wohnung, übernommene Anordnungen */
export interface UnitAlternativesRequest {
  jobId: string;
  blockIndex: number;
  variantIndex: number;
  unitIndex: number;
  swaps: FpUnitSwap[];
}

export type UnitAlternativesEntry = { status: 'loading' } | { status: 'done'; data: FpUnitAlternatives } | { status: 'error'; error: string };

export const requestKey = (r: UnitAlternativesRequest): string =>
  `${r.jobId}|${r.blockIndex}|${r.variantIndex}|${r.unitIndex}|${[...r.swaps].sort((a, b) => a.unitIndex - b.unitIndex).map((s) => `${s.unitIndex}:${s.id}`).join(',')}`;

/** Raumflächen aus dem Bauteilmodell wie bei den Aufträgen (planAreas.ts): Liste und Plan zeigen dieselben Werte */
export function withAlternativeAreas(d: FpUnitAlternatives): FpUnitAlternatives {
  return {
    ...d,
    alternatives: d.alternatives.map((a) => {
      if (!a.variant) return a;
      const variant = withModelAreas(a.variant);
      return { ...a, variant, unit: variant.units.find((u) => u.index === a.unit.index) ?? a.unit };
    })
  };
}

/** übernommene Anordnungen nach dem Übernehmen von `id` für die Wohnung `unitIndex` (eine je Wohnung, die neue ersetzt die alte) */
export function swapsAfter(swaps: readonly FpUnitSwap[], unitIndex: number, id: string): FpUnitSwap[] {
  return [...swaps.filter((s) => s.unitIndex !== unitIndex), { unitIndex, id }].sort((a, b) => a.unitIndex - b.unitIndex);
}

class UnitAlternativesStore {
  entries = $state<Record<string, UnitAlternativesEntry>>({});

  of(r: UnitAlternativesRequest | null): UnitAlternativesEntry | null {
    return r ? (this.entries[requestKey(r)] ?? null) : null;
  }

  /** lädt die Alternativen einmal je Anfrage (Fehler: erneut mit `force`); `api` nur für Tests */
  async load(r: UnitAlternativesRequest, force = false, api = floorPlanApi.unitAlternatives): Promise<void> {
    const key = requestKey(r);
    const cur = this.entries[key];
    if (cur && (cur.status !== 'error' || !force)) return;
    this.entries[key] = { status: 'loading' };
    try {
      const data = await api(r.jobId, { blockIndex: r.blockIndex, variantIndex: r.variantIndex, unitIndex: r.unitIndex, ...(r.swaps.length ? { swaps: r.swaps } : {}) });
      this.entries[key] = { status: 'done', data: withAlternativeAreas(data) };
    } catch (err) {
      this.entries[key] = { status: 'error', error: err instanceof Error ? err.message : String(err) };
    }
  }
}

export const unitAlternatives = new UnitAlternativesStore();
