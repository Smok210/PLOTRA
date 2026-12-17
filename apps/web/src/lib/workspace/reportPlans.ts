// Grundrisse im Bericht (Nutzer 17.12.2026): mehrere Geschosse wählbar, je Grundriss Detaillierung (schematisch, detailliert,
// möbliert) und Farben (ohne, nach Wohnungsgröße, nach Raumart), getrennt davon die Zahl der Grundrisse je Blatt; die Legende folgt den Farben.
// Reine Hilfen ohne Svelte-Zustand; die Pläne selbst sammelt ReportSheets.svelte.
import { ZI_TO_UNIT, type FpVariant } from './floorPlanDto';
import { ROOM_LEGEND } from './roomColors';

export type PlanDetail = 'schematic' | 'detailed' | 'furnished';
export type PlanColors = 'none' | 'units' | 'rooms';
/** Grundrisse je Blatt (Layout, getrennt von der Detaillierung; Nutzer 17.12.2026) */
export type PlansPerSheet = 1 | 2 | 4 | 9;
export const PER_SHEET: PlansPerSheet[] = [1, 2, 4, 9];
export interface PlanLook {
  detail: PlanDetail;
  colors: PlanColors;
}
export interface ReportPlanSettings {
  perSheet: PlansPerSheet;
  /** gewählte Grundrisse (Schlüssel der Einträge); null = Vorgabe (ein Blatt je Plan: der im Schritt „Grundrisse“ gewählte, sonst alle) */
  picks: string[] | null;
  /** Detaillierung und Farben je Grundriss (Nutzer 17.12.2026: „Wohnungsgröße trifft auf das EG nicht zu“) */
  looks: Record<string, PlanLook>;
}
export const PLAN_SETTINGS_DEFAULT: ReportPlanSettings = { perSheet: 1, picks: null, looks: {} };

const DETAILS: PlanDetail[] = ['schematic', 'detailed', 'furnished'];
const COLORS: PlanColors[] = ['none', 'units', 'rooms'];

export function planSettingsOf(v: unknown): ReportPlanSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const looks: Record<string, PlanLook> = {};
  if (o.looks && typeof o.looks === 'object')
    for (const [k, x] of Object.entries(o.looks as Record<string, Partial<PlanLook>>))
      if (x && DETAILS.includes(x.detail as PlanDetail) && COLORS.includes(x.colors as PlanColors)) looks[k] = { detail: x.detail!, colors: x.colors! };
  // alter Stand (eine Tiefe für alle): Schema hieß „alle auf einem Blatt“
  const perSheet = PER_SHEET.includes(o.perSheet as PlansPerSheet) ? (o.perSheet as PlansPerSheet) : o.depth === 'schematic' ? 9 : 1;
  return { perSheet, picks: Array.isArray(o.picks) ? o.picks.filter((x): x is string => typeof x === 'string') : null, looks };
}

/**
 * Vorgabe je Geschoss: Obergeschosse nach Wohnungsgröße, EG nach Raumart (Gewerbe, Allgemeinflächen haben keine Wohnungsgröße),
 * UG ohne Farben; auf Blättern mit mehreren Plänen schematisch
 */
export function defaultLook(floor: number, perSheet: PlansPerSheet): PlanLook {
  return { detail: perSheet > 2 ? 'schematic' : 'detailed', colors: floor < 0 ? 'none' : floor === 0 ? 'rooms' : 'units' };
}

/** Beschriftung zur Detaillierung: Schema ohne, möbliert je Raum, sonst je Wohnung (nach Raumart je Raum) */
export function labelsOf(l: PlanLook): 'none' | 'rooms' | 'units' {
  if (l.detail === 'schematic') return 'none';
  if (l.detail === 'furnished' || l.colors !== 'units') return 'rooms';
  return 'units';
}

/** Gewählte Pläne in Blätter aufteilen */
export function chunk<T>(list: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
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

/** gemeinsame Legende eines Blatts mit mehreren Plänen (je Plan eigener Farbmodus), ohne doppelte Einträge */
export function sheetLegend(list: readonly { items: readonly Item[]; colors: PlanColors }[], unitColor: (type: string) => string, order: readonly string[]): LegendEntry[] {
  const out = new Map<string, LegendEntry>();
  for (const e of list) for (const l of planLegend(e.items, e.colors, unitColor, order)) out.set(l.label, l);
  return [...out.values()];
}

/** Spalten eines Blatts mit n Grundrissen (Blatt quer) */
export function sheetCols(n: number): number {
  if (n <= 1) return 1;
  if (n <= 4) return 2;
  return 3;
}
