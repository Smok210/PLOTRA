// Fassadenordnung (Dok. 94 §6, §7 Schritt 5): Preset = Ordnung × Formatfamilie × Teilung × Material. Die Ordnung ist die prägende
// Wahl: Fensterformat, Teilung, Muster der Öffnungen über Achsen und Geschosse (Fassadenregeln, facadeRules.ts), Sockel und Abschluss
// (Gliederung) und das empfohlene Fassadenraster für den Grundrissgenerator. Das Material bleibt beim Stil („Materialwelt“).
//
// Gespeichert wird nur die Kennung (`FacadeDesign.order`); `resolveDesign` setzt die Werte der Ordnung dort ein, wo die Gestaltung
// selbst nichts nennt (eigene Wahl vor Ordnung vor Stil). So kennt der Server nur die Kennungen, und eine spätere Feinjustierung
// einer Ordnung wirkt auf alle Gebäude, die sie gewählt haben. Das Raster wird nicht selbsttätig übernommen: es verändert die
// Grundrisse und braucht eine Neuberechnung; die einfache Ansicht bietet es an.
import type { Division, FacadeGrid, Trim, TrimKind, WindowFormat } from './facadeDesign';
import { cleanRules, type FacadeRule } from './facadeRules';

/** Material, das sich von der Wand abhebt (wie die Eckbetonung) – erst beim Auflösen bestimmt */
export const CONTRAST = '@contrast';

/** Zielwerte der Ordnung (Dok. 94 P1, P2, P5): „Was die Fassade sagt“ meldet, wenn eine Fassade sie verfehlt */
export interface OrderTarget {
  /** höchstens so viele Fensterbreiten je Fassade */
  widths: number;
  /** Gleichmaß der Achsabstände mindestens (1 = streng gleich) */
  rhythm: number;
  /** Fensterflächenanteil der Fassade (von, bis) */
  share: [number, number];
}

export interface FacadeOrderPreset {
  id: string;
  label: string;
  /** ein Satz: was die Ordnung ausmacht und woher sie kommt */
  note: string;
  /** empfohlenes Fassadenraster (wirkt erst mit neu berechneten Grundrissen) */
  grid: FacadeGrid;
  format: WindowFormat;
  division: Division;
  /** Muster der Öffnungen; Kennungen beginnen mit `o-`, damit eigene Regeln sie nicht überschreiben */
  rules: FacadeRule[];
  /** Sockel, Bänder, Lisenen, Gesims (Material CONTRAST = abgesetzt von der Wand) */
  trims: Partial<Record<TrimKind, Trim>>;
  target: OrderTarget;
}

/** Regel der Ordnung in der Form, in der sie gespeichert und geprüft wird */
const R = (id: string, r: Omit<FacadeRule, 'id'>): FacadeRule => cleanRules([{ id: `o-${id}`, ...r }])[0]!;

export const FACADE_ORDERS: readonly FacadeOrderPreset[] = [
  {
    id: 'calm',
    label: 'Calm punched facade',
    note: 'One window size on equal bays, stacked strictly above each other; low sills, a plinth and a top floor with loggias.',
    grid: 'narrow',
    format: 'low',
    division: 'phi',
    rules: [R('calm-top', { action: 'loggia', target: 'top', pattern: 'alternate' })],
    trims: { plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    target: { widths: 2, rhythm: 0.9, share: [0.25, 0.38] },
  },
  {
    id: 'tallLow',
    label: 'Tall and low, staggered',
    note: 'Floor-to-ceiling and low-sill windows of one width alternate like a checkerboard from floor to floor.',
    grid: 'narrow',
    format: 'low',
    division: 'none',
    rules: [R('tallLow', { action: 'french', target: 'typical', pattern: 'checker' })],
    trims: {},
    target: { widths: 2, rhythm: 0.85, share: [0.28, 0.42] },
  },
  {
    id: 'loggias',
    label: 'Loggias in alternation',
    note: 'Every other axis is a loggia stacked over all typical floors (A-B-A); the windows between reach the floor.',
    grid: 'wide',
    format: 'floor',
    division: 'phi',
    rules: [R('loggias', { action: 'loggia', target: 'typical', pattern: 'alternate' })],
    trims: { plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    target: { widths: 2, rhythm: 0.85, share: [0.3, 0.48] },
  },
  {
    id: 'framework',
    label: 'Framework with infills',
    note: 'Storey bands and pilasters form a frame; tall windows with transoms fill the fields.',
    grid: 'narrow',
    format: 'floorTransom',
    division: 'phi',
    rules: [],
    trims: { band: { mat: CONTRAST, size: 0.35, out: 0.04 }, pilaster: { mat: CONTRAST, size: 0.35, out: 0.04 } },
    target: { widths: 2, rhythm: 0.9, share: [0.35, 0.52] },
  },
  {
    id: 'modules',
    label: 'Room-high modules, checkerboard',
    note: 'Wide bays with floor-to-ceiling glazing; loggias and closed fields alternate like a checkerboard.',
    grid: 'wide',
    format: 'floorTransom',
    division: 'none',
    rules: [R('modules', { action: 'loggia', target: 'typical', pattern: 'checker' })],
    trims: {},
    target: { widths: 2, rhythm: 0.85, share: [0.35, 0.52] },
  },
  {
    id: 'bands',
    label: 'Bands and parapets',
    note: 'Continuous bands at every floor tie the windows into lines; a cornice closes the building.',
    grid: 'wide',
    format: 'plan',
    division: 'phi',
    rules: [],
    trims: { band: { mat: CONTRAST, size: 0.6, out: 0.03 }, cornice: { mat: CONTRAST, size: 0.3, out: 0.06 } },
    target: { widths: 2, rhythm: 0.85, share: [0.3, 0.45] },
  },
  {
    id: 'classic',
    label: 'Classic, articulated',
    note: 'Plinth, storey band and cornice; tall two-leaf windows, French windows on the first floor (piano nobile).',
    grid: 'plan',
    format: 'plan',
    division: 'classic',
    rules: [R('classic-nobile', { action: 'french', target: 'all', pattern: 'rowsN', n: 12, offset: 1 })],
    trims: { plinth: { mat: CONTRAST, size: 0.9, out: 0.03 }, band: { mat: CONTRAST, size: 0.25, out: 0.03 }, cornice: { mat: CONTRAST, size: 0.3, out: 0.12 } },
    target: { widths: 3, rhythm: 0.85, share: [0.2, 0.32] },
  },
  {
    id: 'balconies',
    label: 'Balconies, staggered',
    note: 'Floor-to-ceiling windows on equal bays; balconies move one axis further on each floor.',
    grid: 'narrow',
    format: 'floor',
    division: 'none',
    rules: [R('balconies', { action: 'balcony', target: 'typical', pattern: 'stagger', n: 3 })],
    trims: {},
    target: { widths: 2, rhythm: 0.85, share: [0.3, 0.45] },
  },
];

export const FACADE_ORDER_IDS: readonly string[] = FACADE_ORDERS.map((o) => o.id);
export const orderOf = (id: string | null | undefined): FacadeOrderPreset | null => FACADE_ORDERS.find((o) => o.id === id) ?? null;

/** Gliederung der Ordnung für eine Wand: CONTRAST wird zum abgesetzten Material */
export function orderTrims(o: FacadeOrderPreset, contrast: string): Partial<Record<TrimKind, Trim>> {
  return Object.fromEntries(Object.entries(o.trims).map(([k, t]) => [k, { ...t, mat: t.mat === CONTRAST ? contrast : t.mat }]));
}

/** Felder, die eine Ordnung bestimmt: beim Wählen einer Ordnung entfallen die eigenen Werte dieser Felder */
export const ORDER_FIELDS = ['format', 'division', 'rules', 'trims'] as const;

/** Verfehlte Zielwerte einer Fassade (leer = alles im Ziel) */
export function orderMisses(t: OrderTarget, m: { widths: number; rhythm: number | null; share: number; openings: number }): ('widths' | 'rhythm' | 'shareLow' | 'shareHigh')[] {
  if (m.openings < 4) return [];
  const out: ('widths' | 'rhythm' | 'shareLow' | 'shareHigh')[] = [];
  if (m.widths > t.widths) out.push('widths');
  if (m.rhythm !== null && m.rhythm < t.rhythm) out.push('rhythm');
  if (m.share < t.share[0]) out.push('shareLow');
  else if (m.share > t.share[1]) out.push('shareHigh');
  return out;
}
