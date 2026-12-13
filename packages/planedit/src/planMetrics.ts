// Kennzahlen eines bearbeiteten Grundrisses (Dok. 52 E3): Wohnfläche je Wohnung und gesamt, Zahl der Wohnungen, Mix.
//
// Regel wie im Generator (WoFlV: Nettoflächen der Räume ohne Schacht, Freisitze mit ihrem schon angerechneten Anteil, Vorgabe 25 %).
// Mit Ausgangsfassung wird nur die Änderung der Raumflächen auf deren Wohnfläche gerechnet – unbearbeitete Wohnungen behalten ihren
// Wert auf den Hundertstel (Rundung und Höhenfaktor des Generators bleiben erhalten). Dieselbe Regel rechnet der Server
// (apps/api/src/lib/planCheck.ts, Prüfroute); beide sind gleich getestet.
//
// Die Note (grade) und die Befunde des Generators werden nicht neu berechnet – sie bleiben die der Ausgangsfassung.

import type { FpUnit, FpUnitType, FpVariant } from './floorPlanDto.js';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const NOT_COUNTED = new Set(['SCHACHT', 'FREISITZ']);
/** Nettofläche der Räume einer Wohnung, die nach WoFlV voll zählen */
const roomSum = (u: Pick<FpUnit, 'rooms'>): number => u.rooms.reduce((s, r) => s + (NOT_COUNTED.has(r.type) ? 0 : r.areaM2), 0);

/** Wohnfläche (WoFlV) einer Wohnung; mit Ausgangsfassung deren Wert plus Änderung der Raumflächen */
const fsSum = (u: { freisitze?: FpUnit['freisitze'] }): number => (u.freisitze ?? []).reduce((s, f) => s + f.areaM2, 0);
export function unitWoflv(u: Pick<FpUnit, 'rooms' | 'freisitze'>, base?: (Pick<FpUnit, 'rooms' | 'woflvM2'> & { freisitze?: FpUnit['freisitze'] }) | null): number {
  if (base && base.woflvM2 > 0) return r2(base.woflvM2 + roomSum(u) - roomSum(base) + fsSum(u) - fsSum(base));
  return r2(roomSum(u) + (u.freisitze ?? []).reduce((s, f) => s + f.areaM2, 0));
}

export interface EditedMetrics {
  units: { index: number; unitType: FpUnitType; woflvM2: number; deltaM2: number | null }[];
  wohnflaecheM2: number;
  wohnungen: number;
  mix: Partial<Record<FpUnitType, number>>;
  /** Wohnfläche / BGF der Ausgangsfassung (Bearbeitungen ändern die BGF nicht); null ohne BGF */
  effizienz: number | null;
}

/** Kennzahlen einer (bearbeiteten) Variante, verglichen mit der Ausgangsfassung */
export function planMetrics(v: Pick<FpVariant, 'units'>, base?: Pick<FpVariant, 'units'> & { metrics?: Partial<FpVariant['metrics']> }): EditedMetrics {
  const byIndex = new Map((base?.units ?? []).map((u) => [u.index, u]));
  const units = v.units.map((u) => {
    const b = byIndex.get(u.index) ?? null;
    const woflvM2 = unitWoflv(u, b);
    return { index: u.index, unitType: u.unitType, woflvM2, deltaM2: b ? r2(woflvM2 - (b.woflvM2 || unitWoflv(b))) : null };
  });
  const mix: Partial<Record<FpUnitType, number>> = {};
  for (const u of v.units) mix[u.unitType] = (mix[u.unitType] ?? 0) + 1;
  const wohnflaecheM2 = r2(units.reduce((s, u) => s + u.woflvM2, 0));
  const bgf = base?.metrics?.bgfM2;
  return { units, wohnflaecheM2, wohnungen: v.units.length, mix, effizienz: typeof bgf === 'number' && bgf > 0 ? r2(wohnflaecheM2 / bgf) : null };
}

/**
 * Bearbeitete Variante mit neu berechneten Kennzahlen: `units[].woflvM2` und `metrics` (Wohnfläche, Wohnungen, Mix, Effizienz).
 * BGF, Note, Befunde und Zeichnung bleiben die der Ausgangsfassung. Ohne Änderung gibt sie dieselbe Variante zurück.
 */
export function withEditedMetrics(v: FpVariant, base: FpVariant): FpVariant {
  const m = planMetrics(v, base);
  const units = v.units.map((u, i) => (u.woflvM2 === m.units[i]!.woflvM2 ? u : { ...u, woflvM2: m.units[i]!.woflvM2 }));
  const bm = base.metrics as FpVariant['metrics'] | undefined;
  const metrics: FpVariant['metrics'] = {
    bgfM2: bm?.bgfM2 ?? 0,
    wohnflaecheM2: m.wohnflaecheM2,
    effizienz: m.effizienz ?? bm?.effizienz ?? 0,
    wohnungen: m.wohnungen,
    mix: m.mix,
  };
  return { ...v, units, metrics };
}
