// Fassadenordnung (Dok. 94 §6, §7 Schritt 5): Preset = Ordnung × Formatfamilie × Teilung × Material. Die Ordnung ist die prägende
// Wahl: Fensterformat, Teilung, Muster der Öffnungen über Achsen und Geschosse (Fassadenregeln, facadeRules.ts), Sockel und Abschluss
// (Gliederung) und das empfohlene Fassadenraster für den Grundrissgenerator. Das Material bleibt beim Stil („Materialwelt“).
//
// Gespeichert wird nur die Kennung (`FacadeDesign.order`); `resolveDesign` setzt die Werte der Ordnung dort ein, wo die Gestaltung
// selbst nichts nennt (eigene Wahl vor Ordnung vor Stil). So kennt der Server nur die Kennungen, und eine spätere Feinjustierung
// einer Ordnung wirkt auf alle Gebäude, die sie gewählt haben. Das Raster wird nicht selbsttätig übernommen: es verändert die
// Grundrisse und braucht eine Neuberechnung; die einfache Ansicht bietet es an.
import type { Division, FacadeGrid, ShadeKind, Side, Trim, TrimKind, WindowFormat } from './facadeDesign';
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
  /** Fensterbänder (F-Band): benachbarte Fenster gleicher Höhe verbinden */
  ribbon?: boolean;
  /** Fenster je Geschoss versetzt, Eckfenster, Patchwork, tiefe Laibungen nach Süd/West, großes Erdgeschoss */
  stagger?: boolean;
  cornerWindows?: boolean;
  patchwork?: boolean;
  deepReveals?: boolean;
  baseLarge?: boolean;
  /** Sonnenschutz der Ordnung, wo die Gestaltung keinen nennt */
  shade?: { sides: Side[]; add: ShadeKind };
  /** Vorschläge für den Baukörper (per Klick): Staffelgeschoss, hohes Erdgeschoss als Sockelzone */
  suggest?: ('staffel' | 'tallBase')[];
  /** Dreiteilung (Dok. 94 P6): Erdgeschoss bzw. oberstes Geschoss in einem abgesetzten Material, wo die Gestaltung keins nennt */
  apart?: ('base' | 'top')[];
  /** Wandmaterial der Ordnung, wo die Gestaltung keins nennt (Glasfassade: Brüstungsglas statt Putz) */
  wall?: string;
  /** senkrechte Glieder auf den Modullinien (Pfosten, Lamellen, Pfeiler), über die ganze Geschosshöhe */
  mullions?: Mullions;
  /** Ordnung für Bürobauten (Dok. 121): im Skelettbau auf dem 1,35-m-Modul, ohne geschlossene Wandfelder außer am Kern */
  use?: 'office';
  target: OrderTarget;
}

/**
 * Senkrechte Glieder einer Büro-Ordnung: auf jeder `every`-ten Modulfuge zwischen zwei Glasfeldern und an den Enden jedes Glasbands;
 * `size` = Breite, `out` = Tiefe vor der Wand (Pfosten 5–6 cm, Lamellen bis 50 cm, Pfeiler 30–45 cm).
 */
export interface Mullions {
  every: number;
  size: number;
  out: number;
  mat: string;
}

/** Ordnung, die ein Bürobau ohne eigene Wahl trägt (Dok. 121: durchgehend verglast im 1,35-m-Raster) */
export const OFFICE_DEFAULT_ORDER = 'officeCurtain';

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
    ribbon: true,
    suggest: ['staffel'],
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
  // Zweite Runde (29.11.2026): Hamburger Backstein, Zürcher Genossenschaften, Kopenhagen, Berliner Dreiteilung
  {
    id: 'pilasters',
    label: 'Pilasters and tall windows',
    note: 'Brick pilasters run through all floors; tall windows with transoms sit recessed between them (Hamburg brick tradition).',
    grid: 'narrow',
    format: 'floorTransom',
    division: 'phi',
    rules: [],
    trims: { pilaster: { mat: CONTRAST, size: 0.45, out: 0.06 }, plinth: { mat: CONTRAST, size: 0.9, out: 0.03 } },
    target: { widths: 2, rhythm: 0.9, share: [0.3, 0.48] },
  },
  {
    id: 'layered',
    label: 'Balcony layer',
    note: 'A continuous layer of balconies in front of every typical floor, floor-to-ceiling windows behind (Zurich cooperatives, Lacaton & Vassal).',
    grid: 'narrow',
    format: 'floor',
    division: 'none',
    rules: [R('layered', { action: 'balcony', target: 'typical', pattern: 'all' })],
    trims: {},
    target: { widths: 2, rhythm: 0.85, share: [0.35, 0.6] },
  },
  {
    id: 'openCorners',
    label: 'Open corners',
    note: 'Loggias at the building corners on every floor, a calm punched facade between them (Copenhagen courtyard blocks).',
    grid: 'narrow',
    format: 'low',
    division: 'phi',
    rules: [R('openCorners', { action: 'loggia', target: 'ends', pattern: 'all' })],
    trims: { plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    target: { widths: 2, rhythm: 0.85, share: [0.28, 0.45] },
  },
  {
    id: 'baseCrown',
    label: 'Base and crown',
    note: 'Three parts: a ground floor in a set-apart material, calm typical floors, a top floor with its own material and loggias.',
    grid: 'narrow',
    format: 'plan',
    division: 'phi',
    rules: [R('baseCrown-top', { action: 'loggia', target: 'top', pattern: 'everyN', n: 3, offset: 1 })],
    trims: { band: { mat: CONTRAST, size: 0.2, out: 0.03 } },
    apart: ['base', 'top'],
    baseLarge: true,
    suggest: ['staffel', 'tallBase'],
    target: { widths: 2, rhythm: 0.9, share: [0.22, 0.36] },
  },
  {
    id: 'bays',
    label: 'Bay windows and loggias',
    note: 'Glazed bay windows and loggias alternate along the facade, every other axis stays a calm window (Vestersøhus, Copenhagen).',
    grid: 'narrow',
    format: 'low',
    division: 'phi',
    rules: [R('bays-loggia', { action: 'loggia', target: 'typical', pattern: 'everyN', n: 4, offset: 0 }), R('bays-bay', { action: 'bay', target: 'typical', pattern: 'everyN', n: 4, offset: 2 })],
    trims: { plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    target: { widths: 2, rhythm: 0.85, share: [0.3, 0.5] },
  },
  // Dritte Runde (30.11.2026): Versatz, Wintergarten, Patchwork, Eckfenster, bewegliche Schicht (Dok. 94 §6)
  {
    id: 'offset',
    label: 'Tall windows, offset',
    note: 'One tall window size with transoms; from floor to floor the windows shift sideways by a quarter bay (Krøyers Plads).',
    grid: 'narrow',
    format: 'floorTransom',
    division: 'none',
    rules: [],
    trims: {},
    stagger: true,
    deepReveals: true,
    target: { widths: 2, rhythm: 0.75, share: [0.28, 0.42] },
  },
  {
    id: 'winterGarden',
    label: 'Winter garden layer',
    note: 'A glazed winter garden in front of every typical floor, floor-to-ceiling windows behind: a second climate layer (Lacaton & Vassal).',
    grid: 'narrow',
    format: 'floor',
    division: 'none',
    rules: [R('winterGarden', { action: 'winterGarden', target: 'typical', pattern: 'all' })],
    trims: {},
    target: { widths: 2, rhythm: 0.85, share: [0.4, 0.7] },
  },
  {
    id: 'patchwork',
    label: 'Patchwork',
    note: 'A calm punched facade whose wall fields change between two or three tones of the same material (Resource Rows).',
    grid: 'narrow',
    format: 'low',
    division: 'none',
    rules: [],
    trims: {},
    patchwork: true,
    target: { widths: 2, rhythm: 0.9, share: [0.25, 0.38] },
  },
  {
    id: 'cornerWindows',
    label: 'Corner windows',
    note: 'Living rooms at the free corners get windows wrapping round the corner, a calm punched facade between them (Vestersøhus).',
    grid: 'narrow',
    format: 'low',
    division: 'phi',
    rules: [],
    trims: { plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    cornerWindows: true,
    target: { widths: 3, rhythm: 0.8, share: [0.28, 0.45] },
  },
  {
    id: 'shutters',
    label: 'Movable layer',
    note: 'Floor-to-ceiling windows behind timber sliding shutters on the east, south and west sides; the facade changes during the day (Zurich cooperatives).',
    grid: 'narrow',
    format: 'floor',
    division: 'none',
    rules: [],
    trims: {},
    shade: { sides: ['E', 'S', 'W'], add: 'shutters' },
    target: { widths: 2, rhythm: 0.85, share: [0.3, 0.48] },
  },
  {
    id: 'fineBands',
    label: 'Fine floor lines',
    note: 'Narrow projecting bands at every floor and one window size: a calm brick facade read in lines (Hamburg, Sartoriusstraße).',
    grid: 'narrow',
    format: 'plan',
    division: 'phi',
    rules: [],
    trims: { band: { mat: CONTRAST, size: 0.12, out: 0.04 }, plinth: { mat: CONTRAST, size: 0.6, out: 0.02 } },
    target: { widths: 2, rhythm: 0.9, share: [0.22, 0.35] },
  },
  // Büro-Ordnungen (Dok. 121, 14.12.2026): Skelettbau, Glasfeld je 1,35-m-Modul, geschlossen nur am Kern
  {
    id: 'officeCurtain',
    label: 'Glass curtain wall',
    note: 'Mullion-transom facade: storey-high glass on every 1.35 m module, slab edges behind dark spandrel glass, slim profiles on every module line.',
    grid: 'plan',
    format: 'plan',
    division: 'none',
    rules: [],
    trims: {},
    ribbon: true,
    wall: 'glass_spandrel',
    mullions: { every: 1, size: 0.06, out: 0.14, mat: 'frame' },
    use: 'office',
    target: { widths: 3, rhythm: 0.85, share: [0.55, 0.95] },
  },
  {
    id: 'officeBands',
    label: 'Ribbon facade',
    note: 'Continuous glass ribbons between storey-high parapet bands; mullions on every module (Bandfassade of the post-war office building).',
    grid: 'plan',
    format: 'plan',
    division: 'none',
    rules: [],
    trims: { band: { mat: CONTRAST, size: 1.1, out: 0.08 } },
    ribbon: true,
    mullions: { every: 1, size: 0.05, out: 0.05, mat: 'frame' },
    use: 'office',
    target: { widths: 3, rhythm: 0.85, share: [0.45, 0.8] },
  },
  {
    id: 'officeGrid',
    label: 'Precast grid',
    note: 'A deep grid of storey bands and piers on every second module (2.70 m), the glass set back behind it: precast concrete or stone (Rasterfassade).',
    grid: 'plan',
    format: 'plan',
    division: 'none',
    rules: [],
    trims: { band: { mat: CONTRAST, size: 0.6, out: 0.22 } },
    deepReveals: true,
    mullions: { every: 2, size: 0.3, out: 0.22, mat: CONTRAST },
    use: 'office',
    target: { widths: 3, rhythm: 0.85, share: [0.45, 0.8] },
  },
  {
    id: 'officeFins',
    label: 'Vertical fins',
    note: 'Storey-high glazing with deep vertical fins on every module line as solar shading: closed when seen at an angle, open head-on.',
    grid: 'plan',
    format: 'plan',
    division: 'none',
    rules: [],
    trims: { band: { mat: 'metal_dark', size: 0.9, out: 0.03 } },
    ribbon: true,
    mullions: { every: 1, size: 0.06, out: 0.45, mat: 'metal_light' },
    use: 'office',
    target: { widths: 3, rhythm: 0.85, share: [0.5, 0.9] },
  },
  {
    id: 'officePiers',
    label: 'Colossal piers',
    note: 'Piers on every second module run through all floors, slab edges and spandrels recessed and dark: the building reads vertically.',
    grid: 'plan',
    format: 'plan',
    division: 'none',
    rules: [],
    trims: { band: { mat: 'metal_dark', size: 1.0, out: 0.01 }, cornice: { mat: CONTRAST, size: 0.6, out: 0.35 } },
    ribbon: true,
    mullions: { every: 2, size: 0.45, out: 0.35, mat: CONTRAST },
    use: 'office',
    target: { widths: 3, rhythm: 0.85, share: [0.45, 0.85] },
  },
];

/** Material einer abgesetzten Zone der Ordnung: Sockel dunkel bzw. hell gegen die Wand, Dachgeschoss leicht (Metall) */
export function apartWall(sc: 'base' | 'top', wall: string, contrast: string): string {
  if (sc === 'base') return contrast;
  const light = ['plaster_white', 'plaster_warm', 'plaster_sage', 'brick_light', 'concrete', 'metal_light', 'stone'].includes(wall);
  return light ? 'metal_dark' : 'metal_light';
}

export const FACADE_ORDER_IDS: readonly string[] = FACADE_ORDERS.map((o) => o.id);
export const orderOf = (id: string | null | undefined): FacadeOrderPreset | null => FACADE_ORDERS.find((o) => o.id === id) ?? null;

/** Gliederung der Ordnung für eine Wand: CONTRAST wird zum abgesetzten Material */
export function orderTrims(o: FacadeOrderPreset, contrast: string): Partial<Record<TrimKind, Trim>> {
  return Object.fromEntries(Object.entries(o.trims).map(([k, t]) => [k, { ...t, mat: t.mat === CONTRAST ? contrast : t.mat }]));
}

/** Felder, die eine Ordnung bestimmt: beim Wählen einer Ordnung entfallen die eigenen Werte dieser Felder */
export const ORDER_FIELDS = ['format', 'division', 'rules', 'trims', 'ribbon', 'stagger', 'cornerWindows', 'patchwork', 'deepReveals', 'baseLarge'] as const;

/** Senkrechte Glieder der Ordnung für eine Wand: CONTRAST wird zum abgesetzten Material */
export function orderMullions(o: FacadeOrderPreset | null, contrast: string): Mullions | null {
  return o?.mullions ? { ...o.mullions, mat: o.mullions.mat === CONTRAST ? contrast : o.mullions.mat } : null;
}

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

/**
 * Dachform, die zur Fassade passt (Nutzer 29.11.2026): klassische Gliederung und Stile mit Faschen oder Bögen tragen ein Satteldach;
 * die Raster- und Rahmenordnungen (Rahmenwerk, Module, Bänder, Loggien, Balkone) ein Flachdach mit Attika. Bei den übrigen passt
 * beides – null = kein Vorschlag.
 */
export function roofFormFor(order: string | null, style: string): 'flat' | 'gable' | null {
  if (order === 'classic' || order === 'pilasters' || (!order && (style === 'classic' || style === 'brick_arched' || style === 'surround'))) return 'gable';
  if (order && (['framework', 'modules', 'bands', 'loggias', 'balconies', 'layered', 'baseCrown', 'winterGarden'].includes(order) || orderOf(order)?.use === 'office')) return 'flat';
  return null;
}
