// Fassadensymbole (Dok. 76): je Fenstertyp ein Symbol aus Bauteilen, gezeichnet in drei Ansichten (Front, Seite, Draufsicht).
//
// Ein Bauteil ist ein Quader im Rahmen der Öffnung: Breite x (0 … B), Höhe z (0 … H), Tiefe y (0 = Rohbaukante, T = Außenkante der
// Wandschicht). Jede der sechs Kanten ist verankert – am Anfang, am Ende oder anteilig. Dadurch passt dasselbe Symbol auf alle
// Formate einer Gruppe: ein Rahmen bleibt 6 cm breit, die Fensterbank steht 4 cm über, das Glas füllt den Rest. In der Seitenansicht
// kann die Tiefe oben anders sein als unten (`yTop`) – so entstehen Markisen, schräge Bleche, ausgestellte Läden.
//
// Ein Stil ist ein Satz Symbole für alle Gruppen plus Wandmaterial, Laibungstiefe und Dach. Gespeichert wird je Gebäude nur die
// Abweichung vom Stil (`FacadeDesign.groups`), als `properties.facadeDesign`.

import { cleanRules, type FacadeRule } from './facadeRules';
import { apartWall, orderMullions, orderOf, orderTrims, type Mullions } from './facadeOrders';

export type AnchorAt = 'start' | 'end' | 'frac';
/** Lage einer Kante: Abstand vom Anfang, vom Ende (negativ = nach innen) oder Anteil der Ausdehnung */
export interface Anchor { at: AnchorAt; d: number }

export interface SymPart {
  id: string;
  name: string;
  mat: string;
  x: [Anchor, Anchor];
  z: [Anchor, Anchor];
  /** Tiefe: 0 = Rohbaukante (Verglasungsebene), Ende = Außenkante der Wandschicht */
  y: [Anchor, Anchor];
  /** abweichende Tiefe an der Oberkante (Seitenansicht schräg) */
  yTop?: [Anchor, Anchor];
  /** Wiederholung in der Breite (Pfosten): gleichmäßig geteilt ab `min` Breite, Feld höchstens `pitch`; x[0].d = Bauteilbreite */
  repeat?: { pitch: number; min: number };
  /** nur bei bodentiefen Öffnungen ohne Balkon davor (Absturzsicherung) */
  when?: 'guard' | 'sill';
  /**
   * Form in der Frontansicht: Quader (Standard), Ellipse im Rahmen des Bauteils, Ring (Ellipse mit Stärke `ring`) oder
   * Rechteck mit elliptischem Ausschnitt (Wandfüllung um ein Rundfenster)
   */
  shape?: PartShape;
  /** Stärke des Rings (m) */
  ring?: number;
  /** Stich des Bogens (m) bei `arch` und `archHole`; ohne Angabe ein Halbkreis (halbe Breite), höchstens die Höhe des Bauteils */
  rise?: number;
  /** freier Umriss bei `poly`: Punkte im Rahmen des Bauteils, x und z je 0 … 1 (links unten = 0, 0) */
  pts?: [number, number][];
  /** Sonnenschutz (Markise, Laden, Raffstorekasten): entfällt auf Seiten, für die die Sonnenschutz-Regel nicht gilt */
  tag?: 'shade' | 'noise';
}
/**
 * `arch` = Rechteck mit Bogen als Oberkante, `archHole` = Rechteck mit Bogenausschnitt (Wandfüllung über einem Bogenfenster),
 * `poly` = freier Umriss
 */
export type PartShape = 'round' | 'ring' | 'roundHole' | 'arch' | 'archHole' | 'poly';
export const PART_SHAPES: readonly PartShape[] = ['round', 'ring', 'roundHole', 'arch', 'archHole', 'poly'];
/** Formen mit Umriss als Vieleck (partOutline) statt Ellipse */
export const isOutlineShape = (s: PartShape | undefined): s is 'arch' | 'archHole' | 'poly' => s === 'arch' || s === 'archHole' || s === 'poly';
/** Material „wie die Wand“ (folgt dem Wandmaterial der Gestaltung) */
export const WALL_REF = '@wall';

/** `balcony`: kein Loch in der Wand, sondern der Freisitz davor (Rahmen: Länge × Geschosshöhe × Auskragung) */
export type OpeningKind = 'window' | 'french' | 'glassDoor' | 'door' | 'shop' | 'stair' | 'entrance' | 'balcony';
export const OPENING_KINDS: readonly OpeningKind[] = ['window', 'french', 'glassDoor', 'door', 'shop', 'stair', 'entrance'];

/** Gruppe ähnlicher Formate: Art und Breitenklasse (Fenster und Fenstertüren: schmal / normal / breit) */
export function groupKey(kind: OpeningKind, width: number): string {
  if (kind !== 'window' && kind !== 'french') return kind;
  return `${kind}:${width < 1.0 ? 's' : width < 1.8 ? 'm' : 'l'}`;
}
export const kindOfGroup = (g: string): OpeningKind => g.split(':')[0] as OpeningKind;
/** Name einer Gruppe (Übersetzungsschlüssel) */
export const GROUP_LABEL: Readonly<Record<string, string>> = {
  'window:s': 'Window, narrow', 'window:m': 'Window', 'window:l': 'Window, wide',
  'french:s': 'French window, narrow', 'french:m': 'French window', 'french:l': 'French window, wide',
  glassDoor: 'Balcony door', door: 'Apartment door', shop: 'Shopfront', stair: 'Stair window', entrance: 'Entrance', balcony: 'Balcony',
};

export interface FacadeMat { id: string; label: string; color: string; look: 'opaque' | 'glass' | 'clear'; prompt: string }
/** Materialien: Farbe im 3D und Beschreibung für das KI-Rendering */
export const FACADE_MATS: readonly FacadeMat[] = [
  { id: 'glass', label: 'Glass', color: '#7d9299', look: 'glass', prompt: 'clear glazing' },
  { id: 'railGlass', label: 'Glass balustrade', color: '#a9c2c4', look: 'clear', prompt: 'frameless glass balustrades' },
  { id: 'frame', label: 'Frame, anthracite', color: '#3a4044', look: 'opaque', prompt: 'anthracite window frames' },
  { id: 'frame_white', label: 'Frame, white', color: '#eef0ed', look: 'opaque', prompt: 'white window frames' },
  { id: 'frame_wood', label: 'Frame, timber', color: '#b08a5e', look: 'opaque', prompt: 'natural timber window frames' },
  { id: 'frame_bronze', label: 'Frame, bronze', color: '#7a6248', look: 'opaque', prompt: 'bronze anodised window frames' },
  { id: 'rail', label: 'Railing, steel', color: '#41474b', look: 'opaque', prompt: 'dark steel railings' },
  { id: 'sill', label: 'Sill, aluminium', color: '#d0d5d1', look: 'opaque', prompt: 'aluminium window sills' },
  { id: 'slab', label: 'Slab, concrete light', color: '#e6eae7', look: 'opaque', prompt: 'light precast concrete slabs' },
  { id: 'door', label: 'Door leaf', color: '#5d6468', look: 'opaque', prompt: 'solid dark entrance doors' },
  { id: 'recess', label: 'Recess (shade)', color: '#7f8a86', look: 'opaque', prompt: 'shaded loggia recess' },
  { id: 'plaster_white', label: 'Render, white', color: '#f1f1ec', look: 'opaque', prompt: 'smooth white mineral render' },
  { id: 'plaster_warm', label: 'Render, warm grey', color: '#d9d2c5', look: 'opaque', prompt: 'warm grey fine-grained render' },
  { id: 'plaster_sage', label: 'Render, sage', color: '#b9c4b4', look: 'opaque', prompt: 'sage green mineral render' },
  { id: 'brick_red', label: 'Brick, red', color: '#a4573f', look: 'opaque', prompt: 'red clinker brick in stretcher bond' },
  { id: 'brick_light', label: 'Brick, sand', color: '#cdbb9d', look: 'opaque', prompt: 'sand-coloured facing brick' },
  { id: 'brick_dark', label: 'Brick, dark', color: '#4b4543', look: 'opaque', prompt: 'dark anthracite clinker brick' },
  { id: 'concrete', label: 'Exposed concrete', color: '#b4b6b2', look: 'opaque', prompt: 'fair-faced concrete with fine formwork joints' },
  { id: 'timber', label: 'Timber cladding', color: '#b9925f', look: 'opaque', prompt: 'vertical larch timber cladding' },
  { id: 'timber_grey', label: 'Timber, greyed', color: '#9c9a90', look: 'opaque', prompt: 'silver-grey weathered timber cladding' },
  { id: 'metal_dark', label: 'Metal, dark', color: '#454b4f', look: 'opaque', prompt: 'dark standing-seam metal' },
  { id: 'metal_light', label: 'Metal, light', color: '#c5cacb', look: 'opaque', prompt: 'light anodised aluminium panels' },
  { id: 'stone', label: 'Natural stone', color: '#cfc7b6', look: 'opaque', prompt: 'light limestone cladding' },
  { id: 'textile_green', label: 'Fabric, green', color: '#2f9e57', look: 'opaque', prompt: 'green fabric awnings' },
  { id: 'textile_sand', label: 'Fabric, sand', color: '#d8c7a2', look: 'opaque', prompt: 'sand-coloured fabric awnings' },
  { id: 'textile_terracotta', label: 'Fabric, terracotta', color: '#c0694a', look: 'opaque', prompt: 'terracotta fabric awnings' },
  { id: 'roof_gravel', label: 'Roof, gravel', color: '#c6c8c2', look: 'opaque', prompt: 'gravel-covered flat roof' },
  { id: 'roof_green', label: 'Roof, green', color: '#8fae84', look: 'opaque', prompt: 'extensive green roof with sedum' },
  { id: 'roof_membrane', label: 'Roof, membrane', color: '#8d9291', look: 'opaque', prompt: 'grey roofing membrane' },
  // geneigte Dächer (passend zur Fassade, Nutzer 29.11.2026)
  { id: 'roof_tile_red', label: 'Roof, red tiles', color: '#9c4b36', look: 'opaque', prompt: 'red clay roof tiles' },
  { id: 'roof_tile_dark', label: 'Roof, dark tiles', color: '#4d4a48', look: 'opaque', prompt: 'dark anthracite clay roof tiles' },
  { id: 'roof_slate', label: 'Roof, slate', color: '#4a5058', look: 'opaque', prompt: 'natural slate roofing' },
  { id: 'roof_seam', label: 'Roof, standing seam', color: '#7b8185', look: 'opaque', prompt: 'grey standing-seam zinc roofing' },
  // Dachlandschaft (Dok. 76 §21)
  { id: 'pv', label: 'Photovoltaics', color: '#2c3b52', look: 'opaque', prompt: 'rows of dark photovoltaic panels on the flat roof' },
  { id: 'deck', label: 'Timber decking', color: '#a77d52', look: 'opaque', prompt: 'timber-decked roof terrace' },
  // Büro-Glasfassade (Dok. 121): Brüstung und Deckenstirn hinter dunklem Glas
  { id: 'glass_spandrel', label: 'Spandrel glass', color: '#56656b', look: 'opaque', prompt: 'dark enamelled spandrel glass' },
];
export const matOf = (id: string): FacadeMat => FACADE_MATS.find((m) => m.id === id) ?? FACADE_MATS[2]!;
/** Material eines Bauteils in einer Gestaltung (löst „wie die Wand“ auf) */
export const partMat = (mat: string, wall: string): string => (mat === WALL_REF ? wall : mat);
/** Rahmenfarben der Fenster und Türen: die einfache Wahl „Rahmen“ tauscht sie in allen Symbolen */
export const FRAME_MATS = ['frame', 'frame_white', 'frame_wood', 'frame_bronze'] as const;
export const WALL_MATS = ['plaster_white', 'plaster_warm', 'plaster_sage', 'brick_red', 'brick_light', 'brick_dark', 'concrete', 'timber', 'timber_grey', 'metal_dark', 'metal_light', 'stone'] as const;
export const ROOF_MATS = ['roof_gravel', 'roof_green', 'roof_membrane'] as const;
/** Deckung geneigter Dächer */
export const PITCHED_ROOF_MATS = ['roof_tile_red', 'roof_tile_dark', 'roof_slate', 'roof_seam'] as const;
/**
 * Deckung, die zur Fassade passt: Klinker rot/sand → rote Ziegel, dunkler Klinker und Putz → dunkle Ziegel, klassische Stile und
 * Naturstein → Schiefer, Holz, Metall, Beton → Stehfalz
 */
export function pitchedRoofFor(wall: string, style?: string): string {
  if (style === 'classic' || style === 'surround' || style === 'brick_arched' || wall === 'stone') return 'roof_slate';
  if (wall === 'brick_red' || wall === 'brick_light') return 'roof_tile_red';
  if (wall.startsWith('timber') || wall.startsWith('metal') || wall === 'concrete') return 'roof_seam';
  return 'roof_tile_dark';
}

const S = (d: number): Anchor => ({ at: 'start', d });
const E = (d: number): Anchor => ({ at: 'end', d });
const FULL: [Anchor, Anchor] = [S(0), E(0)];

let seq = 0;
const part = (name: string, mat: string, x: [Anchor, Anchor], z: [Anchor, Anchor], y: [Anchor, Anchor], extra: Partial<SymPart> = {}): SymPart => ({ id: `p${++seq}`, name, mat, x, z, y, ...extra });

interface Opt { frame: string; frameW: number; frameD: number; glassAt: number; sillMat?: string; sillOut: number; mullion: boolean; surround?: { mat: string; w: number; out: number }; guard: 'glass' | 'bars' }

/** Grundsymbol einer Öffnung: Glas, Rahmen, Pfosten, Fensterbank bzw. Schwelle, Absturzsicherung */
function baseParts(kind: OpeningKind, o: Opt): SymPart[] {
  const out: SymPart[] = [];
  const fw = o.frameW, g0 = o.glassAt;
  const leaf = kind === 'door' ? 'door' : 'glass';
  out.push(part(kind === 'door' ? 'Door leaf' : 'Glass', leaf, FULL, FULL, [S(g0 + 0.015), S(g0 + 0.035)]));
  out.push(part('Frame left', o.frame, [S(0), S(fw)], FULL, [S(g0), S(g0 + o.frameD)]));
  out.push(part('Frame right', o.frame, [E(-fw), E(0)], FULL, [S(g0), S(g0 + o.frameD)]));
  out.push(part('Frame top', o.frame, FULL, [E(-fw), E(0)], [S(g0), S(g0 + o.frameD)]));
  out.push(part('Frame bottom', o.frame, FULL, [S(0), S(kind === 'window' || kind === 'stair' || kind === 'shop' ? fw : 0.04)], [S(g0), S(g0 + o.frameD)]));
  if (o.mullion && kind !== 'door' && kind !== 'entrance') out.push(part('Mullion', o.frame, [S(0.05), S(0)], FULL, [S(g0), S(g0 + o.frameD * 0.8)], { repeat: { pitch: kind === 'shop' ? 1.6 : 1.1, min: 1.4 } }));
  if (kind === 'window' || kind === 'stair' || kind === 'shop') {
    if (o.sillMat) out.push(part('Sill', o.sillMat, [S(-0.04), E(0.04)], [S(-0.04), S(0)], [S(g0 + 0.02), E(o.sillOut)], { when: 'sill' }));
  }
  // Absturzsicherung: Fenstertüren ohne Balkon und Fenster mit niedriger Brüstung (Format „Brüstung 50“, Dok. 94 §4). Die Bauteile
  // sind für eine Oberkante 1,0 m über der Öffnung gezeichnet; `finishParts` legt sie auf die Höhe aus dem Landesrecht.
  if (kind === 'french' || kind === 'window') {
    if (o.guard === 'glass') {
      out.push(part('Guard glass', 'railGlass', [S(0.02), E(-0.02)], [S(0.08), S(0.96)], [E(-0.04), E(-0.025)], { when: 'guard' }));
      out.push(part('Handrail', 'rail', [S(-0.02), E(0.02)], [S(0.96), S(1.0)], [E(-0.06), E(-0.01)], { when: 'guard' }));
    } else {
      out.push(part('Baluster', 'rail', [S(0.02), S(0)], [S(0.06), S(0.98)], [E(-0.04), E(-0.02)], { when: 'guard', repeat: { pitch: 0.12, min: 0 } }));
      out.push(part('Handrail', 'rail', [S(-0.02), E(0.02)], [S(0.96), S(1.0)], [E(-0.06), E(-0.01)], { when: 'guard' }));
      out.push(part('Bottom rail', 'rail', [S(-0.02), E(0.02)], [S(0.06), S(0.09)], [E(-0.05), E(-0.015)], { when: 'guard' }));
    }
  }
  if (kind === 'entrance') out.push(part('Canopy', 'slab', [S(-0.45), E(0.45)], [E(0.25), E(0.39)], [E(0), E(1.2)]));
  if (o.surround && kind !== 'shop' && kind !== 'entrance') {
    const s = o.surround;
    out.push(part('Surround left', s.mat, [S(-s.w), S(0)], [S(kind === 'window' || kind === 'stair' ? -s.w : 0), E(s.w)], [E(-0.02), E(s.out)]));
    out.push(part('Surround right', s.mat, [E(0), E(s.w)], [S(kind === 'window' || kind === 'stair' ? -s.w : 0), E(s.w)], [E(-0.02), E(s.out)]));
    out.push(part('Surround top', s.mat, [S(0), E(0)], [E(0), E(s.w)], [E(-0.02), E(s.out)]));
    if (kind === 'window' || kind === 'stair') out.push(part('Surround bottom', s.mat, [S(0), E(0)], [S(-s.w), S(0)], [E(-0.02), E(s.out)]));
  }
  return out;
}

const SHADE = { tag: 'shade' as const };
const awning = (mat: string): SymPart[] => [
  part('Awning', mat, [S(-0.03), E(0.03)], [E(-0.75), E(0.02)], [E(0.62), E(0.64)], { yTop: [E(0.02), E(0.04)], ...SHADE }),
  part('Awning box', 'metal_dark', [S(-0.05), E(0.05)], [E(0), E(0.1)], [E(0), E(0.1)], SHADE),
];
const shutters = (mat: string): SymPart[] => [
  part('Shutter left', mat, [S(-0.52), S(-0.02)], [S(0), E(0)], [E(0.01), E(0.05)], SHADE),
  part('Shutter right', mat, [E(0.02), E(0.52)], [S(0), E(0)], [E(0.01), E(0.05)], SHADE),
  part('Shutter rail', 'metal_dark', [S(-0.56), E(0.56)], [E(0.02), E(0.06)], [E(0), E(0.06)], SHADE),
];
const blindBox = (mat: string): SymPart[] => [part('Blind box', mat, [S(0), E(0)], [E(-0.16), E(0)], [E(-0.1), E(0)], SHADE)];

// ---- Fassadenordnung (Dok. 76 §13, Stufe 2) ----

/** Himmelsrichtung einer Fassade (vier Sektoren) */
export type Side = 'N' | 'E' | 'S' | 'W';
export const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
/** Zone in der Höhe: Erdgeschoss, Regelgeschosse, oberstes Geschoss */
export type Zone = 'base' | 'regular' | 'top';
/** Lage einer Fassade zur Straße: sieht auf eine Straßenkante der Zone oder nicht (Hof, Garten, Nachbar) */
export type Front = 'street' | 'court';
/** Lärmklasse einer Fassade (wie environment.ts) */
export type FacadeNoise = 'quiet' | 'moderate' | 'loud' | 'very_loud';
const NOISE_RANK: Readonly<Record<FacadeNoise, number>> = { quiet: 0, moderate: 1, loud: 2, very_loud: 3 };
/**
 * Geltungsbereich einer Abweichung: eine Zone in der Höhe, die Lage zur Straße oder eine Himmelsrichtung. Für eine Öffnung gilt
 * zuerst die Zone (Erdgeschoss, oberstes Geschoss), dann Straße bzw. Hof, dann die Himmelsrichtung, sonst das Gebäude.
 */
export type Scope = 'base' | 'top' | Front | Side;
export const SCOPES: readonly Scope[] = ['base', 'top', 'street', 'court', 'N', 'E', 'S', 'W'];
export const SCOPE_LABEL: Readonly<Record<Scope, string>> = { base: 'Ground floor', top: 'Top floor', street: 'Street side', court: 'Courtyard side', N: 'North side', E: 'East side', S: 'South side', W: 'West side' };

/** Richtung (Grad ab Nord, im Uhrzeigersinn) einer gebäudelokalen Normale bei Drehung des Gebäudes in Grad (wie environment.ts) */
export function bearingOf(n: { x: number; y: number }, rotationDeg = 0): number {
  const r = (rotationDeg * Math.PI) / 180;
  const wx = n.x * Math.cos(r) - n.y * Math.sin(r);
  const wy = n.x * Math.sin(r) + n.y * Math.cos(r);
  return ((Math.atan2(wx, wy) * 180) / Math.PI + 360) % 360;
}
export const sideOf = (n: { x: number; y: number }, rotationDeg = 0): Side => SIDES[Math.round(bearingOf(n, rotationDeg) / 90) % 4]!;

/** Gliederung der Wand: `size` = Höhe (Band, Sockel, Gesims) bzw. Breite (Lisene), `out` = Vorsprung vor der Wandschicht */
export interface Trim { mat: string; size: number; out: number }
export type TrimKind = 'plinth' | 'band' | 'pilaster' | 'cornice';
export const TRIM_KINDS: readonly TrimKind[] = ['plinth', 'band', 'pilaster', 'cornice'];
export const TRIM_LABEL: Readonly<Record<TrimKind, string>> = { plinth: 'Plinth', band: 'Storey band', pilaster: 'Pilaster strips', cornice: 'Cornice' };
export const TRIM_DEFAULT: Readonly<Record<TrimKind, Trim>> = {
  plinth: { mat: 'concrete', size: 0.9, out: 0.03 },
  band: { mat: 'plaster_white', size: 0.25, out: 0.03 },
  pilaster: { mat: 'plaster_white', size: 0.3, out: 0.04 },
  cornice: { mat: 'plaster_white', size: 0.3, out: 0.12 },
};
const TRIM_SIZE: Readonly<Record<TrimKind, [number, number]>> = { plinth: [0.2, 3], band: [0.05, 1], pilaster: [0.08, 1.5], cornice: [0.05, 1] };

/** Sonnenschutz-Regel: Sonnenschutz nur auf diesen Seiten; `add` ergänzt ihn dort, wo das Symbol keinen hat */
export type ShadeKind = 'awning' | 'blind' | 'shutters' | 'fins';
export const SHADE_KINDS: readonly ShadeKind[] = ['awning', 'blind', 'shutters', 'fins'];
export const SHADE_LABEL: Readonly<Record<ShadeKind, string>> = { awning: 'Awning', blind: 'Blind box', shutters: 'Sliding shutters', fins: 'Vertical fins' };
export interface ShadeRule { sides: Side[]; add?: ShadeKind; mat?: string }
const SHADE_MAT: Readonly<Record<ShadeKind, string>> = { awning: 'textile_sand', blind: 'metal_dark', shutters: 'timber_grey', fins: 'timber' };
/** senkrechte Lamellen vor dem Fenster (Holz oder Metall), etwa alle 30 cm, 20 cm tief – Sonnenschutz für Ost und West */
const fins = (mat: string): SymPart[] => [part('Fin', mat, [S(0), S(0.04)], [S(-0.1), E(0.1)], [E(0.06), E(0.26)], { ...SHADE, repeat: { pitch: 0.3, min: 0 } })];
/** Bauteile eines Sonnenschutzes (für die Regel und den Editor) */
export function shadeParts(kind: ShadeKind, mat?: string): SymPart[] {
  const m = mat && FACADE_MATS.some((x) => x.id === mat) ? mat : SHADE_MAT[kind];
  return kind === 'awning' ? awning(m) : kind === 'blind' ? blindBox(m) : kind === 'fins' ? fins(m) : shutters(m);
}

/** Schallschutz-Regel: Fenster an Fassaden ab dieser Lärmklasse bekommen eine Prallscheibe vor der Öffnung */
export interface NoiseRule { from: 'loud' | 'very_loud' }
/** Sonnenschutz ohne eigene Angabe: an Ost-, Süd- und Westseite (Dok. 76 §19) */
export const SHADE_AUTO: readonly Side[] = ['E', 'S', 'W'];
/** Schallschutzfenster ohne eigene Angabe: an sehr lauten Fassaden (Lärmpegelbereich V und höher) */
export const NOISE_AUTO: NoiseRule['from'] = 'very_loud';
export const isLoud = (r: NoiseRule | null, n: FacadeNoise | null | undefined): boolean => !!r && !!n && NOISE_RANK[n] >= NOISE_RANK[r.from];
/** Schallschutz: Prallscheibe in der Außenebene der Wand mit Halteprofilen oben und unten (hinterlüftet) */
export function noiseParts(): SymPart[] {
  const t = { tag: 'noise' as const };
  return [
    part('Baffle pane', 'railGlass', [S(0.03), E(-0.03)], [S(0.06), E(-0.06)], [E(-0.035), E(-0.02)], t),
    part('Baffle rail bottom', 'metal_light', [S(0), E(0)], [S(0.02), S(0.06)], [E(-0.05), E(-0.005)], t),
    part('Baffle rail top', 'metal_light', [S(0), E(0)], [E(-0.06), E(-0.02)], [E(-0.05), E(-0.005)], t),
  ];
}

/** Abweichung eines Geltungsbereichs: eigenes Wandmaterial und eigene Symbole je Gruppe */
export interface ScopeDesign { wall?: string; groups?: Record<string, SymPart[]> }

export interface FacadeStyle {
  id: string;
  label: string;
  wall: string;
  roof: string;
  /** Laibungstiefe = Stärke der Wandschicht vor dem Rohbau (m) */
  reveal: number;
  /** Attikahöhe über der Dachfläche (m) */
  parapet: number;
  /** Geländer an Balkon, Loggia und Laubengang */
  railing: Railing;
  groups: Record<string, SymPart[]>;
  /**
   * Ordnung, die zum Stil gehört (Dok. 76 §19): abgesetzte Geschosse, Gliederung, Bogenfenster. Sie wird beim Wählen des Stils
   * in die Gestaltung geschrieben und lässt sich dort wie jede andere Wahl ändern.
   */
  preset?: Pick<FacadeDesign, 'scopes' | 'trims' | 'arched'>;
  /** Fensterformat des Stils (Dok. 94 §4); ohne Angabe wie im Grundriss */
  format?: WindowFormat;
  /** Teilung der Fenster (Dok. 94 §5); ohne Angabe Goldener Schnitt */
  division?: Division;
}

/**
 * Fensterformat (Dok. 94 §4) – wirkt auf die Fenster der Aufenthaltsräume (Wohnen, Essen, Schlafen, Zimmer), nicht auf Küche, Bad
 * und Laubengang; die Oberkante (Sturz) bleibt, nur die Brüstung ändert sich:
 *  - `plan`: wie im Grundriss (Brüstung 0,90 m)
 *  - `low`: Brüstung 0,50 m, Kämpfer auf der Höhe der Absturzsicherung, darunter Festverglasung (F-50)
 *  - `floor`: bodentief mit Geländer bzw. Glasbrüstung vor dem Fenster („französischer Balkon“, F-0)
 *  - `floorTransom`: bodentief, Kämpfer auf der Höhe der Absturzsicherung, darunter Festverglasung, kein Geländer (F-0K)
 */
export type WindowFormat = 'plan' | 'low' | 'floor' | 'floorTransom';
export const WINDOW_FORMATS: readonly WindowFormat[] = ['plan', 'low', 'floor', 'floorTransom'];
export const WINDOW_FORMAT_LABEL: Readonly<Record<WindowFormat, string>> = { plan: 'As in the floor plan', low: 'Low sill 50 cm', floor: 'Floor-to-ceiling with railing', floorTransom: 'Floor-to-ceiling with transom' };
/** Brüstung des Formats „Brüstung 50“ (m) */
export const LOW_SILL = 0.5;
/** Format mit Kämpfer statt Geländer als Absturzsicherung */
export const formatTransom = (f: WindowFormat): boolean => f === 'low' || f === 'floorTransom';

/**
 * Teilung der Fenster (Dok. 94 §5), aus Breite und Höhe abgeleitet statt je Fenster gewählt:
 *  - `phi`: bis 1,05 m ungeteilt, bis 1,7 m ein Pfosten bei 0,382 · B (schmaler Flügel, breite Festverglasung), darüber zwei
 *    Pfosten bei 0,236 und 0,764 · B (schmale Flügel außen)
 *  - `even`: gleichmäßig, ab 1,4 m Breite Felder bis 1,1 m (bisheriges Verhalten)
 *  - `classic`: ab 1,0 m zweiflüglig in der Mitte; ab 2,0 m Höhe Oberlicht, Kämpfer bei 0,618 · H
 *  - `none`: ungeteilt
 */
export type Division = 'phi' | 'even' | 'classic' | 'none';
export const DIVISIONS: readonly Division[] = ['phi', 'even', 'classic', 'none'];
export const DIVISION_LABEL: Readonly<Record<Division, string>> = { phi: 'Golden section', even: 'Even', classic: 'Classic', none: 'Undivided' };
export const PHI_MINOR = 0.382;

/**
 * Fassadenraster (Dok. 94 §7 Schritt 1): wirkt im Grundrissgenerator – Fenster sitzen auf Feldmitten je Fassadenlinie, Breiten nur
 * aus einer Familie von zwei Formaten; braucht ein Raum mehr Licht, bekommt er ein zweites Fenster im nächsten Feld. Gilt erst beim
 * nächsten Berechnen der Grundrisse. Kein Stil setzt es von selbst (ein Stilwechsel soll die Grundrisse nicht veralten lassen).
 *  - `plan`: wie bisher (Achse nächst der Raummitte, Breite nach Bedarf)
 *  - `narrow`: Feld 2,50 m, Fenster 1,135 / 1,76 m
 *  - `medium`: Feld 3,125 m, Fenster 1,26 / 2,01 m
 *  - `wide`: Feld 3,75 m, Fenster 1,51 / 2,51 m
 */
export type FacadeGrid = 'plan' | 'narrow' | 'medium' | 'wide';
export const FACADE_GRIDS: readonly FacadeGrid[] = ['plan', 'narrow', 'medium', 'wide'];
export const FACADE_GRID_LABEL: Readonly<Record<FacadeGrid, string>> = { plan: 'As in the floor plan', narrow: 'Bays 2.50 m', medium: 'Bays 3.125 m', wide: 'Bays 3.75 m' };
export const GRID_SPEC: Readonly<Record<Exclude<FacadeGrid, 'plan'>, { fieldMm: number; widthsMm: number[] }>> = {
  narrow: { fieldMm: 2500, widthsMm: [1135, 1760] },
  medium: { fieldMm: 3125, widthsMm: [1260, 2010] },
  wide: { fieldMm: 3750, widthsMm: [1510, 2510] },
};
/**
 * Untergeordnetes Raster (Nutzer 13.12.2026): Teilung der Felder, auf der Fenster beim Verschieben einrasten – 31,25 oder 62,5 cm
 * (beide teilen jedes Feldmaß ohne Rest)
 */
export const MINOR_GRIDS: readonly number[] = [0.3125, 0.625];
export const DEFAULT_MINOR_GRID = 0.625;
/** Vorgabe an den Grundrissgenerator (ProjectOptions.facadeGrid); null = wie bisher */
export function facadeGridOption(d: { grid?: FacadeGrid } | null | undefined): { fieldMm: number; widthsMm: number[] } | null {
  const g = d?.grid;
  return g && g !== 'plan' && g in GRID_SPEC ? { ...GRID_SPEC[g], widthsMm: [...GRID_SPEC[g].widthsMm] } : null;
}

/** Vorgabe des Rasters, wenn die Gestaltung keins nennt: gleichmäßige Felder wie bei Baukörpern ohne Grundriss (Nutzer 13.12.2026) */
export const DEFAULT_FACADE_GRID: FacadeGrid = 'narrow';
/** Raster für neue Grundrisse: die Wahl der Gestaltung, sonst die Vorgabe; `plan` schaltet es ab */
export function planGridOption(d: { grid?: FacadeGrid; gridSides?: Partial<Record<Side, FacadeGrid>> } | null | undefined): PlanGridOption | null {
  const base = facadeGridOption({ grid: d?.grid ?? DEFAULT_FACADE_GRID });
  const sides: NonNullable<PlanGridOption['sides']> = {};
  for (const s of SIDES) {
    const g = d?.gridSides?.[s];
    if (g && FACADE_GRIDS.includes(g)) sides[s] = facadeGridOption({ grid: g });
  }
  if (!Object.keys(sides).length) return base;
  return { ...(base ?? { fieldMm: 0, widthsMm: [] }), sides };
}
/** Raster an den Grundrissgenerator: allgemein (fieldMm 0 = keins) und je Seite (null = keins) */
export interface PlanGridOption { fieldMm: number; widthsMm: number[]; sides?: Partial<Record<Side, { fieldMm: number; widthsMm: number[] } | null>> }
/** übergeordnetes Raster einer Seite (m); null = ohne Raster („wie im Grundriss“) */
export function majorGridOf(d: { grid?: FacadeGrid; gridSides?: Partial<Record<Side, FacadeGrid>> } | null | undefined, side: Side | null): number | null {
  const g = (side ? d?.gridSides?.[side] : undefined) ?? d?.grid ?? DEFAULT_FACADE_GRID;
  return g === 'plan' || !(g in GRID_SPEC) ? null : GRID_SPEC[g as Exclude<FacadeGrid, 'plan'>].fieldMm / 1000;
}
/** untergeordnetes Raster (m) der Gestaltung */
export const minorGridOf = (d: { gridMinor?: number } | null | undefined): number => (d?.gridMinor && MINOR_GRIDS.includes(d.gridMinor) ? d.gridMinor : DEFAULT_MINOR_GRID);

export type Railing = 'glass' | 'bars' | 'solid';
export const RAILINGS: readonly Railing[] = ['glass', 'bars', 'solid'];

const ALL_GROUPS = ['window:s', 'window:m', 'window:l', 'french:s', 'french:m', 'french:l', 'glassDoor', 'door', 'shop', 'stair', 'entrance'];
/** Gruppe des Balkons (Dok. 76 §17): Rahmen = Länge × Geschosshöhe, Tiefe 0 = Rohbaukante … Ende = Vorderkante der Platte */
export const BALCONY = 'balcony';

/**
 * Balkon als Symbol: Platte und Geländer vorn und an beiden Seiten – dasselbe Bild wie der fest eingebaute Balkon, aber aus
 * Bauteilen, die sich bearbeiten lassen. z = 0 ist die Oberkante des Fertigfußbodens.
 */
export function balconyParts(railing: Railing): SymPart[] {
  const bp = (name: string, mat: string, x: [Anchor, Anchor], z: [Anchor, Anchor], y: [Anchor, Anchor], extra: Partial<SymPart> = {}): SymPart => ({ id: `b_${name.toLowerCase().replace(/[^a-z]+/g, '_')}`, name, mat, x, z, y, ...extra });
  const out: SymPart[] = [bp('Balcony slab', 'slab', FULL, [S(-0.2), S(0.02)], FULL)];
  const sides: [string, [Anchor, Anchor], [Anchor, Anchor]][] = [
    ['left', [S(0), S(0.05)], [S(0.03), S(0.045)]],
    ['right', [E(-0.05), E(0)], [E(-0.045), E(-0.03)]],
  ];
  if (railing === 'solid') {
    out.push(bp('Parapet front', WALL_REF, FULL, [S(0.02), S(0.99)], [E(-0.1), E(0)]));
    out.push(bp('Parapet left', WALL_REF, [S(0), S(0.1)], [S(0.02), S(0.99)], [S(0), E(-0.1)]));
    out.push(bp('Parapet right', WALL_REF, [E(-0.1), E(0)], [S(0.02), S(0.99)], [S(0), E(-0.1)]));
    out.push(bp('Coping', 'sill', [S(-0.01), E(0.01)], [S(0.99), S(1.02)], [E(-0.115), E(0.015)]));
    return out;
  }
  out.push(bp('Handrail front', 'rail', FULL, [S(0.98), S(1.02)], [E(-0.065), E(-0.015)]));
  for (const [k, x] of sides) out.push(bp(`Handrail ${k}`, 'rail', x, [S(0.98), S(1.02)], [S(0), E(-0.015)]));
  if (railing === 'bars') {
    out.push(bp('Bottom rail front', 'rail', FULL, [S(0.08), S(0.11)], [E(-0.055), E(-0.025)]));
    out.push(bp('Baluster', 'rail', [S(0.016), S(0)], [S(0.11), S(0.98)], [E(-0.048), E(-0.032)], { repeat: { pitch: 0.125, min: 0 } }));
    for (const [k, x] of sides) {
      out.push(bp(`Bottom rail ${k}`, 'rail', x, [S(0.08), S(0.11)], [S(0), E(-0.015)]));
      out.push(bp(`Mid rail ${k}`, 'rail', x, [S(0.53), S(0.56)], [S(0), E(-0.015)]));
    }
    return out;
  }
  out.push(bp('Glass front', 'railGlass', FULL, [S(0.08), S(0.98)], [E(-0.045), E(-0.03)]));
  for (const [k, , g] of sides) out.push(bp(`Glass ${k}`, 'railGlass', g, [S(0.08), S(0.98)], [S(0), E(-0.03)]));
  return out;
}

function makeStyle(id: string, label: string, wall: string, roof: string, reveal: number, o: Opt, extra?: ((kind: OpeningKind, g: string) => SymPart[]) | null, preset?: FacadeStyle['preset'], win?: { format?: WindowFormat; division?: Division }): FacadeStyle {
  const groups: Record<string, SymPart[]> = {};
  for (const g of ALL_GROUPS) {
    const kind = kindOfGroup(g);
    groups[g] = [...baseParts(kind, o), ...(extra?.(kind, g) ?? [])];
  }
  return { id, label, wall, roof, reveal, parapet: 0.4, railing: o.guard === 'bars' ? 'bars' : id === 'concrete' || id === 'stone' ? 'solid' : 'glass', groups, ...(preset ? { preset } : {}), ...(win?.format ? { format: win.format } : {}), ...(win?.division ? { division: win.division } : {}) };
}

const living = (k: OpeningKind) => k === 'window' || k === 'french' || k === 'glassDoor';

export const FACADE_STYLES: readonly FacadeStyle[] = [
  makeStyle('render', 'Render, punched windows', 'plaster_white', 'roof_gravel', 0.16, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }),
  makeStyle('surround', 'Render with surrounds', 'plaster_warm', 'roof_gravel', 0.18, { frame: 'frame_white', frameW: 0.07, frameD: 0.07, glassAt: 0.03, sillMat: 'sill', sillOut: 0.05, mullion: true, surround: { mat: 'plaster_white', w: 0.12, out: 0.03 }, guard: 'bars' }, null, undefined, { division: 'classic' }),
  makeStyle('brick', 'Brick, deep reveals', 'brick_red', 'roof_green', 0.3, { frame: 'frame', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.03, mullion: true, guard: 'bars' }, (k) => (living(k) ? blindBox('metal_dark') : [])),
  makeStyle('timber', 'Timber with sliding shutters', 'timber', 'roof_green', 0.2, { frame: 'frame_wood', frameW: 0.07, frameD: 0.08, glassAt: 0.03, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, (k, g) => (k === 'window' && g !== 'window:l' ? shutters('timber_grey') : [])),
  makeStyle('awning', 'Render with awnings', 'plaster_white', 'roof_gravel', 0.16, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, (k) => (living(k) || k === 'shop' ? awning('textile_green') : [])),
  makeStyle('concrete', 'Concrete, flush glazing', 'concrete', 'roof_membrane', 0.12, { frame: 'frame_bronze', frameW: 0.05, frameD: 0.06, glassAt: 0.05, sillOut: 0, mullion: true, guard: 'glass' }),
  // Fensterformate und Teilungen (Dok. 94): hohe Fenster mit Kämpfer, niedrige Brüstungen, bodentief
  makeStyle('brick_tall', 'Brick, tall windows with transom', 'brick_red', 'roof_green', 0.3, { frame: 'frame', frameW: 0.06, frameD: 0.08, glassAt: 0.04, sillMat: 'metal_dark', sillOut: 0.02, mullion: true, guard: 'glass' }, null, undefined, { format: 'floorTransom', division: 'phi' }),
  makeStyle('timber_floor', 'Timber, floor-to-ceiling windows', 'timber', 'roof_green', 0.22, { frame: 'frame_wood', frameW: 0.07, frameD: 0.08, glassAt: 0.03, sillMat: 'sill', sillOut: 0.03, mullion: true, guard: 'glass' }, null, undefined, { format: 'floor', division: 'phi' }),
  // weitere Stile (Dok. 76 §19): in der einfachen Ansicht unter „Weitere Stile“
  makeStyle('brick_low', 'Calm brick, low sills', 'brick_dark', 'roof_gravel', 0.28, { frame: 'frame_bronze', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.02, mullion: true, guard: 'glass' }, null, { trims: { plinth: { mat: 'concrete', size: 0.6, out: 0.02 } } }, { format: 'low', division: 'phi' }),
  makeStyle('render_low', 'Render, low sills and transoms', 'plaster_warm', 'roof_gravel', 0.18, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.03, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, null, { scopes: { base: { wall: 'plaster_white' } } }, { format: 'low', division: 'phi' }),
  makeStyle('brick_light', 'Sand brick, white frames', 'brick_light', 'roof_gravel', 0.26, { frame: 'frame_white', frameW: 0.07, frameD: 0.08, glassAt: 0.03, sillMat: 'sill', sillOut: 0.03, mullion: true, guard: 'bars' }),
  makeStyle('brick_dark', 'Dark clinker, bronze frames', 'brick_dark', 'roof_green', 0.3, { frame: 'frame_bronze', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.03, mullion: true, guard: 'glass' }, (k) => (living(k) ? blindBox('metal_dark') : [])),
  makeStyle('timber_grey', 'Greyed timber, calm', 'timber_grey', 'roof_green', 0.18, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.03, mullion: true, guard: 'bars' }),
  makeStyle('render_sage', 'Sage render, white frames', 'plaster_sage', 'roof_green', 0.16, { frame: 'frame_white', frameW: 0.07, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'bars' }),
  makeStyle('stone', 'Natural stone, deep reveals', 'stone', 'roof_gravel', 0.32, { frame: 'frame_bronze', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillOut: 0, mullion: true, guard: 'glass' }),
  makeStyle('metal', 'Metal panels, flush glazing', 'metal_light', 'roof_membrane', 0.1, { frame: 'frame', frameW: 0.05, frameD: 0.06, glassAt: 0.04, sillOut: 0, mullion: true, guard: 'glass' }),
  makeStyle('classic', 'Classic render with plinth and cornice', 'plaster_warm', 'roof_gravel', 0.2, { frame: 'frame_white', frameW: 0.07, frameD: 0.07, glassAt: 0.03, sillMat: 'sill', sillOut: 0.05, mullion: true, surround: { mat: 'plaster_white', w: 0.12, out: 0.03 }, guard: 'bars' }, null, {
    trims: { plinth: { mat: 'stone', size: 0.9, out: 0.03 }, band: { mat: 'plaster_white', size: 0.25, out: 0.03 }, cornice: { mat: 'plaster_white', size: 0.3, out: 0.12 } },
  }, { division: 'classic' }),
  makeStyle('brick_arched', 'Brick with arched windows', 'brick_red', 'roof_gravel', 0.3, { frame: 'frame_white', frameW: 0.07, frameD: 0.08, glassAt: 0.03, sillMat: 'stone', sillOut: 0.04, mullion: true, guard: 'bars' }, null, {
    arched: true,
    trims: { plinth: { mat: 'concrete', size: 0.9, out: 0.03 } },
  }, { division: 'classic' }),
  makeStyle('base_brick', 'Render above a brick ground floor', 'plaster_white', 'roof_gravel', 0.18, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, null, {
    scopes: { base: { wall: 'brick_dark' } },
    trims: { band: { mat: 'plaster_warm', size: 0.25, out: 0.03 } },
  }),
  makeStyle('top_metal', 'Brick with a metal top floor', 'brick_light', 'roof_membrane', 0.26, { frame: 'frame', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.03, mullion: true, guard: 'glass' }, null, {
    scopes: { top: { wall: 'metal_dark' } },
  }),
];
/** Zahl der Stile, die die einfache Ansicht sofort zeigt; die übrigen stehen unter „Weitere Stile“ */
export const MAIN_STYLES = 8;
export const styleOf = (id: string | undefined): FacadeStyle => FACADE_STYLES.find((s) => s.id === id) ?? FACADE_STYLES[0]!;

/** Gestaltung eines Gebäudes: Stil plus eigene Änderungen */
export interface FacadeDesign {
  style?: string;
  wall?: string;
  roof?: string;
  reveal?: number;
  parapet?: number;
  railing?: Railing;
  /** geänderte Symbole je Gruppe (fehlt die Gruppe, gilt der Stil) */
  groups?: Record<string, SymPart[]>;
  /** Fassadenordnung: Abweichungen je Zone und Seite */
  scopes?: Partial<Record<Scope, ScopeDesign>>;
  /** Gliederung der Wand (vorhanden = eingeschaltet) */
  trims?: Partial<Record<TrimKind, Trim>>;
  /** Sonnenschutz nur auf bestimmten Seiten; ohne Angabe an Ost-, Süd- und Westseite */
  shade?: ShadeRule;
  /** Schallschutzfenster an lauten Fassaden; ohne Angabe ab „sehr laut“, `off` schaltet sie ab */
  noise?: NoiseRule | { from: 'off' };
  /** einfache Wahl (Dok. 76 §18): Rahmenfarbe aller Fenster und Türen, statt der des Stils */
  frame?: string;
  /** einfache Wahl: Fenster und Fenstertüren mit Bogen */
  arched?: boolean;
  /** Fensterformat (Dok. 94 §4); ohne Angabe das des Stils, sonst wie im Grundriss */
  format?: WindowFormat;
  /** Teilung der Fenster (Dok. 94 §5); ohne Angabe die des Stils, sonst Goldener Schnitt */
  division?: Division;
  /** Fassadenraster für den Grundrissgenerator (Dok. 94 §7 Schritt 1); ohne Angabe wie bisher */
  grid?: FacadeGrid;
  /** übergeordnetes Raster je Seite (Himmelsrichtung); ohne Angabe das allgemeine (Nutzer 13.12.2026: „je Achse“) */
  gridSides?: Partial<Record<Side, FacadeGrid>>;
  /** untergeordnetes Raster (m), auf dem Fenster einrasten; ohne Angabe DEFAULT_MINOR_GRID */
  gridMinor?: number;
  /**
   * Fassadenordnung (Dok. 94 §7 Schritt 5, facadeOrders.ts): Format, Teilung, Muster und Gliederung der Ordnung gelten, wo die
   * Gestaltung selbst nichts nennt (eigene Wahl vor Ordnung vor Stil); das Material bleibt beim Stil
   */
  order?: string;
  /** Deckung geneigter Dächer; ohne Angabe passend zur Wand (pitchedRoofFor) */
  pitchedRoof?: string;
  /** Fensterbänder (Dok. 94 F-Band): benachbarte Fenster gleicher Höhe zu Bändern verbinden; ohne Angabe die der Ordnung */
  ribbon?: boolean;
  /** Fenster je Geschoss seitlich versetzt (Krøyers Plads); ohne Angabe die der Ordnung */
  stagger?: boolean;
  /** Eckfenster an freien Gebäudeecken (F-Eck) */
  cornerWindows?: boolean;
  /** Wandfelder in zwei bis drei Tönen des Materials (Resource Rows) */
  patchwork?: boolean;
  /** tiefe Laibungen (vorgesetzte Rahmung) nach Süden und Westen (P10) */
  deepReveals?: boolean;
  /** Erdgeschoss großzügig verglast (Sockelzone) */
  baseLarge?: boolean;
  /** eigene Ordnung für die Hofseite (Straße streng, Hof frei); ohne Angabe gilt die Ordnung überall */
  orderCourt?: string;
  /** Dachlandschaft (Dok. 76 §21): Photovoltaik auf Flachdächern */
  pv?: boolean;
  /** Dachterrasse auf Flachdächern (südlicher Teil des Dachs) */
  terrace?: boolean;
  /** Eckbetonung: die freien Gebäudeecken über alle Geschosse in einem abgesetzten Material */
  corner?: boolean | { mat: string };
  /** Hauseingänge betont: Rahmen um den Eingang, breiteres Vordach */
  entrance?: boolean;
  /** Fassadenregeln (facadeRules.ts): Öffnungen nach Muster und Ziel abwandeln – Balkon, Loggia, Fenstertür, Fenster, keine */
  rules?: FacadeRule[];
}

export interface ResolvedDesign {
  style: string; wall: string; roof: string; reveal: number; parapet: number; railing: Railing; groups: Record<string, SymPart[]>; custom: ReadonlySet<string>;
  scopes: Partial<Record<Scope, { wall?: string; groups: Record<string, SymPart[]> }>>;
  trims: Partial<Record<TrimKind, Trim>>;
  /** immer gesetzt: eigene Regel oder die selbsttätige (Ost, Süd, West) */
  shade: ShadeRule;
  /** eigene Regel, sonst die selbsttätige; null = abgeschaltet */
  noise: NoiseRule | null;
  /** Sonnenschutz und Schallschutz stammen aus der Gestaltung (nicht selbsttätig) */
  ownShade: boolean;
  ownNoise: boolean;
  frame: string | null;
  arched: boolean;
  format: WindowFormat;
  division: Division;
  /** gewählte Fassadenordnung; null = keine */
  order: string | null;
  /** senkrechte Glieder der Ordnung (Büro: Pfosten, Lamellen, Pfeiler); null = keine */
  mullions: Mullions | null;
  /** Deckung geneigter Dächer (eigene Wahl oder passend zur Wand) */
  pitchedRoof: string;
  /** Fensterbänder */
  ribbon: boolean;
  stagger: boolean;
  cornerWindows: boolean;
  patchwork: boolean;
  deepReveals: boolean;
  baseLarge: boolean;
  /** Ordnung der Hofseite; null = wie die Straßenseite */
  orderCourt: string | null;
  pv: boolean;
  terrace: boolean;
  /** Material der Eckbetonung; null = aus */
  corner: string | null;
  entrance: boolean;
  /** geprüfte Fassadenregeln (leer = keine) */
  rules: FacadeRule[];
}

/** Material der Eckbetonung, das sich von der Wand abhebt */
export function cornerMatFor(wall: string): string {
  const pick: Record<string, string> = { plaster_white: 'brick_dark', plaster_warm: 'brick_red', plaster_sage: 'plaster_white', brick_red: 'plaster_white', brick_light: 'brick_dark', brick_dark: 'brick_light', concrete: 'metal_dark', timber: 'metal_dark', timber_grey: 'plaster_white', metal_dark: 'metal_light', metal_light: 'metal_dark', stone: 'brick_dark' };
  return pick[wall] ?? 'metal_dark';
}
/** Portal um einen betonten Hauseingang: seitliche Rahmen, Sturz und ein breites Vordach */
export function entranceParts(mat: string): SymPart[] {
  return [
    part('Portal left', mat, [S(-0.45), S(-0.05)], [S(0), E(0.4)], [E(-0.02), E(0.1)]),
    part('Portal right', mat, [E(0.05), E(0.45)], [S(0), E(0.4)], [E(-0.02), E(0.1)]),
    part('Portal top', mat, [S(-0.45), E(0.45)], [E(0.05), E(0.4)], [E(-0.02), E(0.1)]),
    part('Canopy, wide', 'slab', [S(-1.1), E(1.1)], [E(0.4), E(0.55)], [E(0), E(1.6)]),
  ];
}

const clamp = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isAnchor = (a: unknown): a is Anchor => !!a && typeof a === 'object' && ['start', 'end', 'frac'].includes((a as Anchor).at) && Number.isFinite((a as Anchor).d);
const isPair = (p: unknown): p is [Anchor, Anchor] => Array.isArray(p) && p.length === 2 && isAnchor(p[0]) && isAnchor(p[1]);
/** gespeicherte Bauteile prüfen (fremde Daten: nur gültige Bauteile übernehmen) */
export function cleanParts(v: unknown): SymPart[] | null {
  if (!Array.isArray(v)) return null;
  const out: SymPart[] = [];
  for (const p of v as SymPart[]) {
    if (!p || typeof p !== 'object' || !isPair(p.x) || !isPair(p.z) || !isPair(p.y)) continue;
    const q: SymPart = { id: String(p.id ?? `p${out.length}`), name: String(p.name ?? 'Part').slice(0, 60), mat: p.mat === WALL_REF ? WALL_REF : matOf(String(p.mat)).id, x: p.x, z: p.z, y: p.y };
    if (p.shape && PART_SHAPES.includes(p.shape)) q.shape = p.shape;
    if (q.shape === 'ring') q.ring = clamp(p.ring, 0.01, 0.5, 0.06);
    if ((q.shape === 'arch' || q.shape === 'archHole') && typeof p.rise === 'number' && Number.isFinite(p.rise)) q.rise = clamp(p.rise, 0.02, 10, 0.5);
    if (q.shape === 'poly') {
      const pts = Array.isArray(p.pts) ? p.pts.filter((v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))).slice(0, 40) : [];
      // ohne gültigen Umriss (mindestens drei Punkte) bleibt es ein Quader
      if (pts.length >= 3) q.pts = pts.map(([x, z]) => [clamp(x, -1, 2, 0), clamp(z, -1, 2, 0)] as [number, number]);
      else delete q.shape;
    }
    if (isPair(p.yTop)) q.yTop = p.yTop;
    if (p.repeat && Number.isFinite(p.repeat.pitch) && p.repeat.pitch > 0.03) q.repeat = { pitch: p.repeat.pitch, min: clamp(p.repeat.min, 0, 20, 0) };
    if (p.when === 'guard' || p.when === 'sill') q.when = p.when;
    if (p.tag === 'shade' || p.tag === 'noise') q.tag = p.tag;
    out.push(q);
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * Gestaltung mit allen Werten. `fallbackOrder` = Ordnung, wenn die Gestaltung keine nennt (Bürobau: Glasfassade, Dok. 121); sie bringt
 * Ihr Wandmaterial (Glasfassade: Brüstungsglas) gilt vor dem des Stils, ein eigenes Wandmaterial vor beiden.
 */
export function resolveDesign(d: FacadeDesign | null | undefined, fallbackOrder: string | null = null): ResolvedDesign {
  const st = styleOf(d?.style);
  const ord = orderOf(d?.order ?? fallbackOrder);
  const wall0 = d?.wall && FACADE_MATS.some((m) => m.id === d.wall) ? d.wall : ord?.wall ?? st.wall;
  const railing: Railing = d?.railing && RAILINGS.includes(d.railing) ? d.railing : st.railing;
  // Balkon: ohne eigene Bearbeitung das Symbol zum gewählten Geländer
  const groups: Record<string, SymPart[]> = { ...st.groups, [BALCONY]: balconyParts(railing) };
  const custom = new Set<string>();
  for (const [g, parts] of Object.entries(d?.groups ?? {})) {
    const c = cleanParts(parts);
    if (c && g in groups) {
      groups[g] = c;
      custom.add(g);
    }
  }
  const isMat = (m: unknown): m is string => typeof m === 'string' && FACADE_MATS.some((x) => x.id === m);
  const scopes: ResolvedDesign['scopes'] = {};
  // Dreiteilung der Ordnung: abgesetztes Erdgeschoss bzw. oberstes Geschoss, wo die Gestaltung kein eigenes Material nennt
  for (const sc of ord?.apart ?? []) if (!d?.scopes?.[sc]?.wall) scopes[sc] = { wall: apartWall(sc, wall0, cornerMatFor(wall0)), groups: {} };
  for (const sc of SCOPES) {
    const v = d?.scopes?.[sc];
    if (!v || typeof v !== 'object') continue;
    const g: Record<string, SymPart[]> = {};
    for (const [k, parts] of Object.entries(v.groups ?? {})) {
      const c = cleanParts(parts);
      if (c && k in groups) g[k] = c;
    }
    const wall = isMat(v.wall) ? v.wall : scopes[sc]?.wall;
    if (wall || Object.keys(g).length) scopes[sc] = { wall, groups: g };
  }
  const trims: ResolvedDesign['trims'] = {};
  // Gliederung: eigene, sonst die der Ordnung (abgesetzt von der Wand)
  const trimSrc = d?.trims ?? (ord ? orderTrims(ord, cornerMatFor(wall0)) : undefined);
  for (const k of TRIM_KINDS) {
    const v = trimSrc?.[k];
    if (!v || typeof v !== 'object') continue;
    const def = TRIM_DEFAULT[k];
    trims[k] = { mat: isMat(v.mat) ? v.mat : def.mat, size: clamp(v.size, TRIM_SIZE[k][0], TRIM_SIZE[k][1], def.size), out: clamp(v.out, 0.005, 0.6, def.out) };
  }
  const sh = d?.shade;
  const ownShade = !!sh && Array.isArray(sh.sides);
  // ohne eigene Regel: der Sonnenschutz der Ordnung (z. B. Schiebeläden), sonst selbsttätig an Ost, Süd, West
  const shade: ShadeRule = ownShade
    ? { sides: SIDES.filter((x) => sh!.sides.includes(x)), add: sh!.add && SHADE_KINDS.includes(sh!.add) ? sh!.add : undefined, mat: isMat(sh!.mat) ? sh!.mat : undefined }
    : ord?.shade ? { sides: [...ord.shade.sides], add: ord.shade.add } : { sides: [...SHADE_AUTO] };
  const nf = d?.noise?.from;
  const ownNoise = nf === 'loud' || nf === 'very_loud' || nf === 'off';
  const noise: NoiseRule | null = nf === 'loud' || nf === 'very_loud' ? { from: nf } : nf === 'off' ? null : { from: NOISE_AUTO };
  // einfache Wahlen (Dok. 76 §18) wirken auf alle Symbole, auch auf bearbeitete und die der Bereiche
  const frame = typeof d?.frame === 'string' && (FRAME_MATS as readonly string[]).includes(d.frame) ? d.frame : null;
  const arched = d?.arched === true;
  const entrance = d?.entrance === true;
  const corner = d?.corner ? (typeof d.corner === 'object' && isMat(d.corner.mat) ? d.corner.mat : cornerMatFor(wall0)) : null;
  if (entrance && groups.entrance) groups.entrance = [...groups.entrance.filter((p) => p.name !== 'Canopy'), ...entranceParts(corner ?? cornerMatFor(wall0))];
  if (frame || arched) {
    const tune = (g: string, parts: SymPart[]): SymPart[] => {
      let out = frame && parts.some((p) => (FRAME_MATS as readonly string[]).includes(p.mat) && p.mat !== frame) ? parts.map((p) => ((FRAME_MATS as readonly string[]).includes(p.mat) ? { ...p, mat: frame } : p)) : parts;
      const kind = kindOfGroup(g);
      if (arched && (kind === 'window' || kind === 'french') && !out.some((p) => p.shape === 'archHole' || p.shape === 'roundHole')) out = [...out, { ...archInfill(), id: 'arch_infill' }];
      return out;
    };
    for (const g of Object.keys(groups)) groups[g] = tune(g, groups[g]!);
    for (const sc of SCOPES) for (const g of Object.keys(scopes[sc]?.groups ?? {})) scopes[sc]!.groups[g] = tune(g, scopes[sc]!.groups[g]!);
  }
  return {
    scopes,
    trims,
    shade,
    noise,
    ownShade,
    ownNoise,
    frame,
    arched,
    format: d?.format && WINDOW_FORMATS.includes(d.format) ? d.format : ord?.format ?? st.format ?? 'plan',
    division: d?.division && DIVISIONS.includes(d.division) ? d.division : ord?.division ?? st.division ?? 'phi',
    order: ord?.id ?? null,
    mullions: orderMullions(ord, ord?.wall === wall0 ? 'metal_dark' : cornerMatFor(wall0)),
    ribbon: typeof d?.ribbon === 'boolean' ? d.ribbon : !!ord?.ribbon,
    stagger: typeof d?.stagger === 'boolean' ? d.stagger : !!ord?.stagger,
    cornerWindows: typeof d?.cornerWindows === 'boolean' ? d.cornerWindows : !!ord?.cornerWindows,
    patchwork: typeof d?.patchwork === 'boolean' ? d.patchwork : !!ord?.patchwork,
    deepReveals: typeof d?.deepReveals === 'boolean' ? d.deepReveals : !!ord?.deepReveals,
    baseLarge: typeof d?.baseLarge === 'boolean' ? d.baseLarge : !!ord?.baseLarge,
    orderCourt: orderOf(d?.orderCourt)?.id ?? null,
    pitchedRoof: d?.pitchedRoof && (PITCHED_ROOF_MATS as readonly string[]).includes(d.pitchedRoof) ? d.pitchedRoof : pitchedRoofFor(wall0, st.id),
    pv: d?.pv === true,
    terrace: d?.terrace === true,
    corner,
    entrance,
    rules: d?.rules !== undefined ? cleanRules(d.rules) : (ord?.rules.map((r) => ({ ...r })) ?? []),
    style: st.id,
    wall: wall0,
    roof: d?.roof && FACADE_MATS.some((m) => m.id === d.roof) ? d.roof : st.roof,
    reveal: clamp(d?.reveal, 0.04, 0.5, st.reveal),
    parapet: clamp(d?.parapet, 0, 1.2, st.parapet),
    railing,
    groups,
    custom,
  };
}

/** Wandmaterial an einer Stelle: Zone vor Seite vor Gebäude */
export function wallFor(d: ResolvedDesign, zone: Zone, side: Side, front?: Front | null): string {
  return (zone !== 'regular' ? d.scopes[zone]?.wall : undefined) ?? (front ? d.scopes[front]?.wall : undefined) ?? d.scopes[side]?.wall ?? d.wall;
}
const LIVING: ReadonlySet<string> = new Set(['window', 'french', 'glassDoor']);
const shadeCache = new WeakMap<ResolvedDesign, Map<string, SymPart[]>>();
/**
 * Symbol einer Gruppe an einer Stelle: Zone vor Straße/Hof vor Himmelsrichtung vor Gebäude. Mit Sonnenschutz-Regel entfallen die
 * Sonnenschutz-Bauteile auf den übrigen Seiten; auf den gewählten Seiten kommt der gewählte Sonnenschutz hinzu, wenn das Symbol
 * keinen hat. An lauten Fassaden (`loud`, Schallschutz-Regel) kommt die Prallscheibe hinzu. Beides nur an Fenstern,
 * Fenstertüren und Balkontüren.
 */
export function partsFor(d: ResolvedDesign, group: string, zone: Zone, side: Side, front?: Front | null, loud = false): SymPart[] {
  const base = (zone !== 'regular' ? d.scopes[zone]?.groups[group] : undefined) ?? (front ? d.scopes[front]?.groups[group] : undefined) ?? d.scopes[side]?.groups[group] ?? d.groups[group] ?? [];
  const r = d.shade;
  const baffle = loud && !!d.noise && LIVING.has(kindOfGroup(group)) && !base.some((p) => p.tag === 'noise');
  const hasShade = base.some((p) => p.tag === 'shade');
  const drop = hasShade && !r.sides.includes(side);
  const addShade = !hasShade && !!r.add && r.sides.includes(side) && LIVING.has(kindOfGroup(group));
  // nichts zu ändern: dasselbe Feld zurück (der Aufrufer erkennt daran ein unverändertes Symbol)
  if (!drop && !addShade && !baffle) return base;
  const key = `${group}|${zone}|${side}|${front ?? ''}|${baffle ? 1 : 0}`;
  let c = shadeCache.get(d);
  if (!c) shadeCache.set(d, (c = new Map()));
  let out = c.get(key);
  if (!out) {
    out = drop ? base.filter((p) => p.tag !== 'shade') : addShade ? [...base, ...shadeParts(r.add!, r.mat).map((p, k) => ({ ...p, id: `shade${k}` }))] : base;
    if (baffle) out = [...out, ...noiseParts().map((p, k) => ({ ...p, id: `noise${k}` }))];
    c.set(key, out);
  }
  return out;
}
/** alle Wandmaterialien einer Gestaltung (Gebäude, Zonen, Seiten) */
export const wallMats = (d: ResolvedDesign): string[] => [...new Set([d.wall, ...SCOPES.flatMap((s) => (d.scopes[s]?.wall ? [d.scopes[s]!.wall!] : []))])];

/** Kante auflösen: Wert in Metern im Bereich 0 … size */
export const anchorAt = (a: Anchor, size: number): number => (a.at === 'start' ? a.d : a.at === 'end' ? size + a.d : a.d * size);
/** Anker so setzen, dass die Kante bei `v` liegt (Art des Ankers bleibt) */
export const anchorTo = (a: Anchor, v: number, size: number): Anchor => (a.at === 'start' ? { at: 'start', d: v } : a.at === 'end' ? { at: 'end', d: v - size } : { at: 'frac', d: size > 1e-6 ? v / size : 0 });
/** Art des Ankers wechseln, Lage halten */
export const anchorAs = (a: Anchor, at: AnchorAt, size: number): Anchor => anchorTo({ at, d: 0 }, anchorAt(a, size), size);

export interface PartBox { part: SymPart; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; yt0: number; yt1: number }

/** Punkte je Viertelbogen */
const ARC_N = 10;
/**
 * Umriss eines Bauteils mit Vieleck-Form in der Frontansicht (x nach rechts, z nach oben, Meter im Rahmen der Öffnung),
 * gegen den Uhrzeigersinn; null bei Quadern und runden Formen.
 *  - arch: Rechteck, dessen Oberkante ein Bogen mit Stich `rise` ist (Halbellipse über die ganze Breite)
 *  - archHole: was vom Rechteck über diesem Bogen bleibt (die Zwickel; Wandfüllung über einem Bogenfenster)
 *  - poly: die freien Punkte, auf den Rahmen des Bauteils gespannt
 */
export function partOutline(b: PartBox): [number, number][] | null {
  const sh = b.part.shape;
  if (!isOutlineShape(sh)) return null;
  const w = b.x1 - b.x0, h = b.z1 - b.z0;
  if (sh === 'poly') {
    const pts = (b.part.pts ?? []).map(([x, z]) => [b.x0 + x * w, b.z0 + z * h] as [number, number]);
    if (pts.length < 3) return null;
    const area = pts.reduce((s, p, i) => s + p[0] * pts[(i + 1) % pts.length]![1] - pts[(i + 1) % pts.length]![0] * p[1], 0);
    return area < 0 ? pts.reverse() : pts;
  }
  const rise = Math.max(0.01, Math.min(h, b.part.rise ?? w / 2));
  const zs = b.z1 - rise, cx = (b.x0 + b.x1) / 2;
  // Bogen von rechts (x1, zs) über den Scheitel nach links (x0, zs)
  const arc: [number, number][] = [];
  for (let i = 0; i <= 2 * ARC_N; i++) {
    const t = (i * Math.PI) / (2 * ARC_N);
    arc.push([cx + (Math.cos(t) * w) / 2, zs + Math.sin(t) * rise]);
  }
  if (sh === 'arch') return [[b.x0, b.z0], [b.x1, b.z0], ...arc];
  // Zwickel: oben herum, dann den Bogen von links nach rechts zurück
  return [[b.x1, zs], [b.x1, b.z1], [b.x0, b.z1], ...arc.reverse()];
}
/** liegt der Punkt im Vieleck? */
export function inOutline(ring: readonly [number, number][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Bauteile eines Symbols für eine Öffnung B × H bei Wandschicht T auflösen (Wiederholungen ausgerollt) */
export function resolveParts(parts: readonly SymPart[], W: number, H: number, T: number, flags: { guard: boolean; sill: boolean }): PartBox[] {
  const out: PartBox[] = [];
  for (const p of parts) {
    if (p.when === 'guard' && !flags.guard) continue;
    if (p.when === 'sill' && !flags.sill) continue;
    const z0 = anchorAt(p.z[0], H), z1 = anchorAt(p.z[1], H);
    const y0 = anchorAt(p.y[0], T), y1 = anchorAt(p.y[1], T);
    const yt0 = p.yTop ? anchorAt(p.yTop[0], T) : y0, yt1 = p.yTop ? anchorAt(p.yTop[1], T) : y1;
    if (p.repeat) {
      const w = Math.max(0.01, Math.abs(p.x[0].d));
      if (W < p.repeat.min) continue;
      const k = Math.min(200, Math.max(2, Math.round(W / p.repeat.pitch)));
      for (let i = 1; i < k; i++) out.push({ part: p, x0: (i * W) / k - w / 2, x1: (i * W) / k + w / 2, z0, z1, y0, y1, yt0, yt1 });
      continue;
    }
    out.push({ part: p, x0: anchorAt(p.x[0], W), x1: anchorAt(p.x[1], W), z0, z1, y0, y1, yt0, yt1 });
  }
  return out.filter((b) => b.x1 - b.x0 > 1e-3 && b.z1 - b.z0 > 1e-3 && (Math.abs(b.y1 - b.y0) > 1e-3 || Math.abs(b.yt1 - b.yt0) > 1e-3));
}

/** Lage einer Absturzsicherung in einer Öffnung: Oberkante über der Unterkante der Öffnung (m), als Kämpfer statt Geländer */
export interface GuardAt { top: number; transom: boolean }

const finishCache = new WeakMap<readonly SymPart[], Map<string, SymPart[]>>();
/**
 * Symbol einer Öffnung fertigstellen (Dok. 94): Teilung aus Breite und Höhe, Absturzsicherung auf der Höhe aus dem Landesrecht.
 *  - Teilung nur an Fenstern, Fenstertüren und Balkontüren: die Pfosten des Stils (`Mullion` mit Wiederholung) weichen der Regel,
 *    außer bei `even`. Material, Breite und Tiefe der Pfosten kommen vom linken Rahmen.
 *  - Absturzsicherung: Bauteile `when: 'guard'` sind für eine Oberkante 1,0 m gezeichnet; Kanten über 0,5 m wandern mit der
 *    Oberkante (Handlauf bleibt so stark wie gezeichnet). Mit Kämpfer entfallen sie, ein Querriegel sitzt mit der Oberkante auf
 *    der Höhe der Absturzsicherung (darunter Festverglasung).
 * Dasselbe Feld zurück, wenn sich nichts ändert.
 */
export function finishParts(parts: readonly SymPart[], kind: OpeningKind | 'loggia', W: number, H: number, division: Division, guard: GuardAt | null): SymPart[] {
  const living = kind === 'window' || kind === 'french' || kind === 'glassDoor';
  const divide = living && division !== 'even' && !parts.some((p) => p.shape === 'roundHole');
  if (!divide && !guard) return parts as SymPart[];
  const key = `${Math.round(W * 1000)}|${Math.round(H * 1000)}|${kind}|${division}|${guard ? `${Math.round(guard.top * 1000)}${guard.transom ? 't' : 'r'}` : ''}`;
  let c = finishCache.get(parts);
  if (!c) finishCache.set(parts, (c = new Map()));
  const hit = c.get(key);
  if (hit) return hit;
  const fr = parts.find((p) => p.name === 'Frame left');
  const fMat = fr?.mat ?? 'frame', fw = fr ? Math.max(0.03, Math.abs(fr.x[1].d - fr.x[0].d)) : 0.06, fy: [Anchor, Anchor] = fr ? fr.y : [S(0.02), S(0.09)];
  let out: SymPart[] = parts.filter((p) => !(divide && p.name === 'Mullion' && p.repeat) && !(guard?.transom && p.when === 'guard'));
  if (guard && !guard.transom) {
    const lift = (a: Anchor): Anchor => (a.at === 'start' && a.d > 0.5 ? S(guard.top - (1 - a.d)) : a);
    out = out.map((p) => (p.when === 'guard' ? { ...p, z: [lift(p.z[0]), lift(p.z[1])] as [Anchor, Anchor] } : p));
  }
  let tz: number | null = null;
  if (guard?.transom && guard.top > 0.15 && guard.top < H - 0.3) {
    tz = guard.top;
    out.push({ id: 'transom', name: 'Transom', mat: fMat, x: FULL, z: [S(tz - fw), S(tz)], y: fy });
  }
  if (divide) {
    const post = (x: number, z0 = 0, z1?: number): SymPart => ({ id: `post${Math.round(x * 100)}`, name: 'Mullion', mat: fMat, x: [S(x - fw / 2), S(x + fw / 2)], z: [S(z0), z1 === undefined ? E(0) : S(z1)], y: fy });
    if (W > 3.0 && division !== 'none') {
      // Fensterband (über 3 m): Pfosten in gleichem Abstand um 1,25 m (Dok. 94 F-Band)
      const k = Math.max(2, Math.round(W / 1.25));
      for (let i = 1; i < k; i++) out.push(post((W * i) / k));
    } else if (division === 'phi') {
      if (W > 1.7) out.push(post(W * 0.236), post(W * 0.764));
      else if (W > 1.05) out.push(post(W * PHI_MINOR));
    } else if (division === 'classic') {
      const top = H >= 2.0 && tz === null ? H * 0.618 : null;
      if (top !== null) out.push({ id: 'fanlight', name: 'Transom', mat: fMat, x: FULL, z: [S(top - fw / 2), S(top + fw / 2)], y: fy });
      if (W >= 1.0) out.push(post(W / 2, 0, top ?? undefined));
    }
  }
  c.set(key, out);
  return out;
}

/** Rundfenster in der rechteckigen Öffnung: Wandfüllung mit rundem Ausschnitt, Glas und Rahmenring */
export function roundWindowParts(frame = 'frame'): SymPart[] {
  const full = (): [Anchor, Anchor] => [{ at: 'start', d: 0 }, { at: 'end', d: 0 }];
  const id = () => `r${Math.random().toString(36).slice(2, 8)}`;
  return [
    { id: id(), name: 'Wall infill', mat: WALL_REF, x: full(), z: full(), y: full(), shape: 'roundHole' },
    { id: id(), name: 'Glass', mat: 'glass', x: full(), z: full(), y: [{ at: 'start', d: 0.035 }, { at: 'start', d: 0.055 }], shape: 'round' },
    { id: id(), name: 'Frame ring', mat: frame, x: full(), z: full(), y: [{ at: 'start', d: 0.02 }, { at: 'start', d: 0.09 }], shape: 'ring', ring: 0.06 },
  ];
}

/** Bogenfenster in der rechteckigen Öffnung: das vorhandene Fenster bleibt, die Zwickel über dem Bogen füllt die Wand */
export function archInfill(): SymPart {
  return { id: `a${Math.random().toString(36).slice(2, 8)}`, name: 'Wall infill', mat: WALL_REF, x: [{ at: 'start', d: 0 }, { at: 'end', d: 0 }], z: [{ at: 'start', d: 0 }, { at: 'end', d: 0 }], y: [{ at: 'start', d: 0 }, { at: 'end', d: 0 }], shape: 'archHole' };
}

/** kurze Materialbeschreibung des Gebäudes für das KI-Rendering */
export function designPrompt(d: ResolvedDesign): string {
  const used = new Map<string, number>();
  for (const parts of Object.values(d.groups)) for (const p of parts) if (p.mat !== 'glass' && p.mat !== 'railGlass' && p.mat !== 'recess' && p.mat !== WALL_REF) used.set(p.mat, (used.get(p.mat) ?? 0) + 1);
  const top = [...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => matOf(m).prompt);
  const zones: string[] = [];
  if (d.scopes.base?.wall && d.scopes.base.wall !== d.wall) zones.push(`ground floor in ${matOf(d.scopes.base.wall).prompt}`);
  if (d.scopes.top?.wall && d.scopes.top.wall !== d.wall) zones.push(`top floor in ${matOf(d.scopes.top.wall).prompt}`);
  if (d.trims.plinth) zones.push(`plinth in ${matOf(d.trims.plinth.mat).prompt}`);
  if (d.trims.band) zones.push('horizontal storey bands');
  if (d.trims.pilaster) zones.push('vertical pilaster strips between the windows');
  if (d.trims.cornice) zones.push('projecting cornice');
  if (d.scopes.street?.wall && d.scopes.street.wall !== d.wall) zones.push(`street front in ${matOf(d.scopes.street.wall).prompt}`);
  if (d.scopes.court?.wall && d.scopes.court.wall !== d.wall) zones.push(`courtyard side in ${matOf(d.scopes.court.wall).prompt}`);
  if (d.corner) zones.push(`building corners emphasised in ${matOf(d.corner).prompt}`);
  if (d.entrance) zones.push('emphasised entrance portals with wide canopies');
  if (d.pv) zones.push(matOf('pv').prompt);
  if (d.terrace) zones.push(matOf('deck').prompt);
  return [matOf(d.wall).prompt, ...zones, ...top, matOf(d.roof).prompt].join(', ');
}
