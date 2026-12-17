// Grundrisse im Bericht (Nutzer 17.12.2026): mehrere Geschosse wählbar, Darstellungstiefe (alle schematisch auf einem Blatt,
// je Blatt ein Grundriss, je Blatt möbliert) und Farben (ohne, nach Wohnungsgröße, nach Raumart); die Legende folgt den Farben.
// Reine Hilfen ohne Svelte-Zustand; die Pläne selbst sammelt ReportSheets.svelte.
import { ZI_TO_UNIT, type FpVariant } from './floorPlanDto';
import { ROOM_LEGEND } from './roomColors';

export type PlanDepth = 'schematic' | 'plan' | 'furnished';
export type PlanColors = 'none' | 'units' | 'rooms';
export interface ReportPlanSettings {
  depth: PlanDepth;
  colors: PlanColors;
  /** gewählte Grundrisse (Schlüssel der Einträge); null = Vorgabe (Schema: alle, sonst der im Schritt „Grundrisse“ gewählte) */
  picks: string[] | null;
}
export const PLAN_SETTINGS_DEFAULT: ReportPlanSettings = { depth: 'plan', colors: 'units', picks: null };

export function planSettingsOf(v: unknown): ReportPlanSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ReportPlanSettings>;
  return {
    depth: o.depth === 'schematic' || o.depth === 'furnished' || o.depth === 'plan' ? o.depth : PLAN_SETTINGS_DEFAULT.depth,
    colors: o.colors === 'none' || o.colors === 'rooms' || o.colors === 'units' ? o.colors : PLAN_SETTINGS_DEFAULT.colors,
    picks: Array.isArray(o.picks) ? o.picks.filter((x): x is string => typeof x === 'string') : null
  };
}

/** Geschosse mit gleichem Grundriss (gleiche Signatur) hintereinander zu einem Eintrag „1.–4. OG“ zusammenfassen */
export function groupFloors(floors: readonly number[], sigOf: (f: number) => string): number[][] {
  const out: number[][] = [];
  let sig: string | null = null;
  for (const f of [...floors].sort((a, b) => a - b)) {
    const s = sigOf(f);
    const last = out[out.length - 1];
    if (last && s === sig && f === last[last.length - 1]! + 1) last.push(f);
    else out.push([f]);
    sig = s;
  }
  return out;
}

type Item = { blockIndex: number; variant: FpVariant };

/** Wohnungen eines Grundrisses nach Typ (Anzahl, Wohnfläche); benannte Einheiten (Gewerbe, Allgemeinflächen) zählen nicht */
export function unitSummary(items: readonly Item[], order: readonly string[]): { type: string; n: number; sum: number }[] {
  const m = new Map<string, { n: number; sum: number }>();
  for (const { variant } of items)
    for (const u of variant.units ?? []) {
      if (u.name) continue;
      const type = ZI_TO_UNIT[u.unitType] ?? u.unitType;
      const e = m.get(type) ?? { n: 0, sum: 0 };
      e.n += 1;
      e.sum += u.woflvM2 || 0;
      m.set(type, e);
    }
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : 99);
  return [...m].map(([type, e]) => ({ type, ...e })).sort((a, b) => rank(a.type) - rank(b.type));
}

export interface LegendEntry {
  /** englischer i18n-Text bzw. Wohnungstyp */
  label: string;
  fill: string;
}

/** Legende zum Farbmodus: nur, was in den Grundrissen vorkommt */
export function planLegend(items: readonly Item[], colors: PlanColors, unitColor: (type: string) => string, order: readonly string[]): LegendEntry[] {
  if (colors === 'units') return unitSummary(items, order).map((u) => ({ label: u.type, fill: unitColor(u.type) }));
  if (colors !== 'rooms') return [];
  const seen = new Set<string>();
  for (const { variant } of items)
    for (const u of variant.units ?? []) {
      for (const r of u.rooms ?? []) seen.add(r.type);
      if (u.freisitze?.length) seen.add('FREISITZ');
    }
  return ROOM_LEGEND.filter((g) => g.codes.some((c) => seen.has(c))).map((g) => ({ label: g.label, fill: g.fill }));
}

/** Spalten des Schema-Blatts je Zahl der Grundrisse (Blatt quer) */
export function schematicCols(n: number): number {
  if (n <= 1) return 1;
  if (n <= 4) return 2;
  if (n <= 9) return 3;
  return 4;
}
/** höchstens so viele Grundrisse auf dem Schema-Blatt */
export const SCHEMATIC_MAX = 12;
