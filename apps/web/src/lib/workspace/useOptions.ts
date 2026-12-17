/**
 * Nutzungen als Auswahlliste, gruppiert nach Reifegrad (Dok. 132 §7): „mit Grundriss“, „Grundriss in Arbeit“, „nur Kubatur“,
 * dazu die eigenen Nutzungen des Projekts. Kein Sperren – die Gruppen sagen nur, was der Nutzer erwarten kann.
 */
import { useMaturity, type UseMaturity } from '@plotra/engine/uses';
import { t } from '../i18n/index.svelte';
import type { BuildingFunction } from '../types';

export interface UseOption {
  value: string | null;
  label: string;
  gruppe?: boolean;
  disabled?: boolean;
}

const GROUPS: { m: UseMaturity | 'own'; title: string }[] = [
  { m: 'plans', title: 'With floor plans' },
  { m: 'partial', title: 'Floor plans (in progress)' },
  { m: 'massing', title: 'Massing only' },
  { m: 'own', title: 'Own uses' }
];

/** Reifegrad einer Nutzung (eigene Nutzungen ohne Profil: 'own') */
export function maturityOf(id: string): UseMaturity | 'own' {
  return useMaturity(id) ?? 'own';
}

/**
 * Optionen aus den Nutzungen des Projekts. `filter` blendet einzelne aus; `withOwn` nimmt eigene Nutzungen auf (Gebäude ja,
 * Generator nein). Gruppen ohne Einträge entfallen.
 */
export function groupedUseOptions(fns: readonly BuildingFunction[], opts: { filter?: (id: string) => boolean; withOwn?: boolean } = {}): UseOption[] {
  const out: UseOption[] = [];
  for (const g of GROUPS) {
    if (g.m === 'own' && !opts.withOwn) continue;
    const items = fns.filter((f) => maturityOf(f.id) === g.m && (!opts.filter || opts.filter(f.id)));
    if (!items.length) continue;
    out.push({ value: `__${g.m}`, label: t(g.title), gruppe: true });
    for (const f of items) out.push({ value: f.id, label: t(f.name) });
  }
  return out;
}
