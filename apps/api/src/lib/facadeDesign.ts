/**
 * Fassadengestaltung am Server (Dok. 76 §16): Kennungen, Prüfung und Zusammenführen einer Änderung. Die Gestaltung selbst
 * (Symbole, Geometrie) lebt in der Web-App (apps/web/src/lib/scene/facadeDesign.ts); der Server kennt nur die Kennungen, damit
 * der Assistent, die Stilbibliothek und das Lesen eines Referenzfotos gültige Werte schreiben. Die Listen müssen zur Web-App
 * passen (dort geprüft: facadeDesignIds.test.ts).
 */
import { z } from 'zod';

export const FACADE_STYLE_IDS = ['render', 'surround', 'brick', 'timber', 'awning', 'concrete', 'brick_tall', 'timber_floor', 'brick_low', 'render_low', 'brick_light', 'brick_dark', 'timber_grey', 'render_sage', 'stone', 'metal', 'classic', 'brick_arched', 'base_brick', 'top_metal'] as const;
export const WALL_MAT_IDS = ['plaster_white', 'plaster_warm', 'plaster_sage', 'brick_red', 'brick_light', 'brick_dark', 'concrete', 'timber', 'timber_grey', 'metal_dark', 'metal_light', 'stone'] as const;
export const ROOF_MAT_IDS = ['roof_gravel', 'roof_green', 'roof_membrane'] as const;
/** Deckung geneigter Dächer (wie PITCHED_ROOF_MATS in der Web-App) */
export const PITCHED_ROOF_MAT_IDS = ['roof_tile_red', 'roof_tile_dark', 'roof_slate', 'roof_seam'] as const;
/** Rahmenfarben der Fenster und Türen (einfache Wahl, Dok. 76 §18) */
export const FRAME_MAT_IDS = ['frame', 'frame_white', 'frame_wood', 'frame_bronze'] as const;
/** Materialien der Gliederung (Sockel, Band, Lisene, Gesims): die Wandmaterialien */
export const TRIM_MAT_IDS = WALL_MAT_IDS;
export const RAILING_IDS = ['glass', 'bars', 'solid'] as const;
export const SCOPE_IDS = ['base', 'top', 'street', 'court', 'N', 'E', 'S', 'W'] as const;
export const SIDE_IDS = ['N', 'E', 'S', 'W'] as const;
export const TRIM_KINDS = ['plinth', 'band', 'pilaster', 'cornice'] as const;
export const SHADE_KINDS = ['awning', 'blind', 'shutters', 'fins'] as const;
/** Fensterformat und Teilung (Dok. 94) */
export const WINDOW_FORMAT_IDS = ['plan', 'low', 'floor', 'floorTransom'] as const;
export const DIVISION_IDS = ['phi', 'even', 'classic', 'none'] as const;
/** Fassadenraster für den Grundrissgenerator (Dok. 94 §7 Schritt 1) */
export const FACADE_GRID_IDS = ['plan', 'narrow', 'wide'] as const;
/** Fassadenordnungen (Dok. 94 §7 Schritt 5; Inhalt in der Web-App, facadeOrders.ts) */
export const FACADE_ORDER_IDS = ['calm', 'tallLow', 'loggias', 'framework', 'modules', 'bands', 'classic', 'balconies', 'pilasters', 'layered', 'openCorners', 'baseCrown', 'bays', 'offset', 'winterGarden', 'patchwork', 'cornerWindows', 'shutters', 'fineBands', 'officeCurtain', 'officeBands', 'officeGrid', 'officeFins', 'officePiers'] as const;
/** Felder, die eine Ordnung bestimmt (wie ORDER_FIELDS in der Web-App): beim Wählen einer Ordnung entfallen eigene Werte */
export const ORDER_FIELDS = ['format', 'division', 'rules', 'trims', 'ribbon', 'stagger', 'cornerWindows', 'patchwork', 'deepReveals', 'baseLarge'] as const;
/** Voreinstellung der Gliederung in Metern (wie TRIM_DEFAULT in der Web-App) */
export const TRIM_DEFAULT: Record<(typeof TRIM_KINDS)[number], { mat: (typeof WALL_MAT_IDS)[number]; size: number; out: number }> = {
  plinth: { mat: 'concrete', size: 0.9, out: 0.03 },
  band: { mat: 'plaster_white', size: 0.25, out: 0.03 },
  pilaster: { mat: 'plaster_white', size: 0.3, out: 0.04 },
  cornice: { mat: 'plaster_white', size: 0.3, out: 0.12 },
};

const wall = z.enum(WALL_MAT_IDS);
const trim = z.object({ mat: z.enum(TRIM_MAT_IDS).optional(), sizeCm: z.number().min(5).max(300).optional(), outCm: z.number().min(1).max(60).optional() }).strict();

/** Änderung an einer Gestaltung: nur genannte Felder ändern sich; `null` entfernt einen Bereich, ein Bauteil oder eine Regel */
export const designPatchSchema = z
  .object({
    style: z.enum(FACADE_STYLE_IDS).optional(),
    wall: wall.optional(),
    roof: z.enum(ROOF_MAT_IDS).optional(),
    /** Deckung geneigter Dächer; null = passend zur Wand */
    pitchedRoof: z.enum(PITCHED_ROOF_MAT_IDS).nullable().optional(),
    railing: z.enum(RAILING_IDS).optional(),
    revealCm: z.number().min(4).max(50).optional(),
    parapetCm: z.number().min(0).max(120).optional(),
    scopes: z.object(Object.fromEntries(SCOPE_IDS.map((s) => [s, wall.nullable().optional()])) as Record<(typeof SCOPE_IDS)[number], z.ZodOptional<z.ZodNullable<typeof wall>>>).strict().optional(),
    trims: z.object(Object.fromEntries(TRIM_KINDS.map((k) => [k, trim.nullable().optional()])) as Record<(typeof TRIM_KINDS)[number], z.ZodOptional<z.ZodNullable<typeof trim>>>).strict().optional(),
    shade: z.object({ sides: z.array(z.enum(SIDE_IDS)).min(1).max(4), add: z.enum(SHADE_KINDS).optional() }).strict().nullable().optional(),
    /** null = selbsttätig (sehr laute Fassaden), off = keine */
    noise: z.enum(['loud', 'very_loud', 'off']).nullable().optional(),
    /** Rahmenfarbe aller Fenster und Türen; null = die des Stils */
    frame: z.enum(FRAME_MAT_IDS).nullable().optional(),
    /** Fenster und Fenstertüren mit Bogen */
    arched: z.boolean().optional(),
    /** Fensterformat der Wohn- und Schlafräume, Teilung der Fenster (Dok. 94); null = die des Stils */
    format: z.enum(WINDOW_FORMAT_IDS).nullable().optional(),
    division: z.enum(DIVISION_IDS).nullable().optional(),
    /** Fassadenraster; gilt beim nächsten Berechnen der Grundrisse, bleibt bei einem Stilwechsel */
    grid: z.enum(FACADE_GRID_IDS).optional(),
    /** Fassadenordnung; null = keine (der Stil gilt). Format, Teilung, Regeln und Gliederung der Änderung gelten danach als eigene Abweichung */
    order: z.enum(FACADE_ORDER_IDS).nullable().optional(),
    /** Fensterbänder; null = wie die Ordnung */
    ribbon: z.boolean().nullable().optional(),
    /** Besonderheiten (Dok. 94 §16); null = wie die Ordnung */
    stagger: z.boolean().nullable().optional(),
    cornerWindows: z.boolean().nullable().optional(),
    patchwork: z.boolean().nullable().optional(),
    deepReveals: z.boolean().nullable().optional(),
    baseLarge: z.boolean().nullable().optional(),
    /** eigene Ordnung der Hofseite; null = wie die Straßenseite */
    orderCourt: z.enum(FACADE_ORDER_IDS).nullable().optional(),
    /** Dachlandschaft und Betonungen (Dok. 76 §21) */
    pv: z.boolean().optional(),
    terrace: z.boolean().optional(),
    corner: z.boolean().optional(),
    entrance: z.boolean().optional(),
  })
  .strict();
export type DesignPatch = z.infer<typeof designPatchSchema>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Änderung in eine gespeicherte Gestaltung einarbeiten. Eigene Symbole (`groups`, auch die der Bereiche) bleiben, außer der Stil
 * wechselt – sie gehören zum alten Stil. Rückgabe ist ein neues Objekt.
 */
export function applyDesignPatch(old: unknown, p: DesignPatch): Obj {
  const d: Obj = isObj(old) ? structuredClone(old) : {};
  const scopes: Record<string, Obj> = isObj(d.scopes) ? (d.scopes as Record<string, Obj>) : {};
  if (p.style && p.style !== d.style) {
    d.style = p.style;
    delete d.groups;
    // Wand und Dach des neuen Stils gelten, wenn die Änderung nichts anderes nennt
    delete d.wall;
    delete d.roof;
    delete d.frame;
    delete d.format;
    delete d.division;
    for (const k of Object.keys(scopes)) if (isObj(scopes[k])) delete scopes[k]!.groups;
  }
  // Ordnung zuerst: ihre Felder werden frei, damit danach genannte Werte als eigene Abweichung gelten
  if (p.order !== undefined && p.order !== d.order) {
    for (const k of ORDER_FIELDS) delete d[k];
    if (p.order === null) delete d.order;
    else d.order = p.order;
  }
  if (p.wall) d.wall = p.wall;
  if (p.roof) d.roof = p.roof;
  if (p.pitchedRoof === null) delete d.pitchedRoof;
  else if (p.pitchedRoof) d.pitchedRoof = p.pitchedRoof;
  if (p.railing) d.railing = p.railing;
  if (p.revealCm !== undefined) d.reveal = p.revealCm / 100;
  if (p.parapetCm !== undefined) d.parapet = p.parapetCm / 100;
  for (const [k, v] of Object.entries(p.scopes ?? {})) {
    if (v === undefined) continue;
    const cur: Obj = isObj(scopes[k]) ? scopes[k]! : {};
    if (v === null) delete cur.wall;
    else cur.wall = v;
    if (Object.keys(cur).length) scopes[k] = cur;
    else delete scopes[k];
  }
  if (Object.keys(scopes).length) d.scopes = scopes;
  else delete d.scopes;
  const trims: Record<string, Obj> = isObj(d.trims) ? (d.trims as Record<string, Obj>) : {};
  for (const k of TRIM_KINDS) {
    const v = p.trims?.[k];
    if (v === undefined) continue;
    if (v === null) {
      delete trims[k];
      continue;
    }
    const cur = isObj(trims[k]) ? trims[k]! : { ...TRIM_DEFAULT[k] };
    trims[k] = { mat: v.mat ?? cur.mat, size: v.sizeCm !== undefined ? v.sizeCm / 100 : cur.size, out: v.outCm !== undefined ? v.outCm / 100 : cur.out };
  }
  if (Object.keys(trims).length) d.trims = trims;
  else delete d.trims;
  if (p.shade === null) delete d.shade;
  else if (p.shade) d.shade = { sides: [...new Set(p.shade.sides)], ...(p.shade.add ? { add: p.shade.add } : {}) };
  if (p.noise === null) delete d.noise;
  else if (p.noise) d.noise = { from: p.noise };
  if (p.frame === null) delete d.frame;
  else if (p.frame) d.frame = p.frame;
  if (p.arched === true) d.arched = true;
  else if (p.arched === false) delete d.arched;
  for (const k of ['ribbon', 'stagger', 'cornerWindows', 'patchwork', 'deepReveals', 'baseLarge'] as const) {
    if (p[k] === null) delete d[k];
    else if (typeof p[k] === 'boolean') d[k] = p[k];
  }
  if (p.orderCourt === null) delete d.orderCourt;
  else if (p.orderCourt) d.orderCourt = p.orderCourt;
  if (p.grid === 'plan') delete d.grid;
  else if (p.grid) d.grid = p.grid;
  for (const k of ['format', 'division'] as const) {
    if (p[k] === null) delete d[k];
    else if (p[k]) d[k] = p[k];
  }
  for (const k of ['pv', 'terrace', 'corner', 'entrance'] as const) {
    if (p[k] === true) d[k] = true;
    else if (p[k] === false) delete d[k];
  }
  if (!d.style) d.style = 'render';
  return d;
}

/** gespeicherter Stil der Bibliothek: beliebige Gestaltung der Web-App, nur in der Größe begrenzt (die Web-App prüft beim Lesen) */
export const storedDesignSchema = z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 120_000, { message: 'The style is too large.' });
