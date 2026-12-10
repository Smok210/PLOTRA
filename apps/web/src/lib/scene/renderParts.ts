// Bauteilkarte fürs KI-Rendering (Dok. 115 Stufe A): dieselbe Ansicht, jede Fläche eines geplanten Gebäudes in einer exakten
// Kennfarbe je Gebäude × Bauteil × Material (ohne Licht, ohne Kantenglättung). Die Karte geht nie ans Modell – der Server macht
// daraus die Bauteiltabelle (Text mit Bildbereichen) und misst die Materialtreue (apps/api/src/lib/renderParts.ts).
// Bauteile und Material-Kennungen müssen zum Server passen (renderParts.test.ts prüft das).

/** Bauteile wie PART_KINDS im Server */
export const PART_KINDS = ['walls', 'trim', 'roof', 'awnings', 'terrace', 'pv', 'slabs', 'frames', 'glazing', 'railings', 'sills', 'doors'] as const;
export type PartKind = (typeof PART_KINDS)[number];

/** Bauteile, die für die Grenzlinienkarte zur Wand ihres Gebäudes zählen (sonst zöge jedes Fenster eine Linie) */
export const LINE_FREE_PARTS: ReadonlySet<PartKind> = new Set(['frames', 'glazing', 'railings', 'sills', 'doors', 'slabs']);

/**
 * Bauteil eines Fassaden-Meshes aus seinem Material (FACADE_MATS-Kennung) und der Angabe, ob es die Wandschicht ist.
 * null = nicht in die Karte (Laibungsschatten, durchsichtiges Brüstungsglas).
 */
export function partOfFacadeMat(mat: string, isWall: boolean): PartKind | null {
  if (mat === 'recess' || mat === 'railGlass') return null;
  if (mat === 'glass') return 'glazing';
  if (mat.startsWith('frame')) return 'frames';
  if (mat === 'rail') return 'railings';
  if (mat === 'sill') return 'sills';
  if (mat === 'slab') return 'slabs';
  if (mat === 'door') return 'doors';
  if (mat.startsWith('textile_')) return 'awnings';
  if (mat === 'pv') return 'pv';
  if (mat === 'deck') return 'terrace';
  if (mat.startsWith('roof_')) return 'roof';
  return isWall ? 'walls' : 'trim';
}

/** Material-Kennung der Wand aus dem Render-Panel (`mixed` und „wie gestaltet“ haben keine) */
export function panelWall(material: string | undefined): string | null {
  return material && material !== 'mixed' && material !== 'asModelled' ? `panel:${material}` : null;
}
/** Material-Kennung des Dachs aus dem Render-Panel (`auto` hat keine) */
export function panelRoof(roof: string | undefined): string | null {
  return roof && roof !== 'auto' ? `roof:${roof}` : null;
}

/**
 * Kennfarbe des i-ten Eintrags: exakte Bytes, weit genug auseinander, nie Schwarz (= keine Angabe). Reicht für 23 × 23 × 2 Einträge;
 * der Server nimmt höchstens 400.
 */
export function partColour(i: number): [number, number, number] {
  const r = 10 + (i % 23) * 10;
  const g = 10 + (Math.floor(i / 23) % 23) * 10;
  const b = 60 + (Math.floor(i / 529) % 2) * 120;
  return [r, g, b];
}
export const colourHex = ([r, g, b]: readonly number[]) => `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}`;

/** Eingabe der Bauteilkarte je geplantem Gebäude: Material-Kennungen (`design:`, `panel:`, `roof:`), null = keine Angabe */
export interface PartMapInput {
  buildings: Record<string, { wall: string | null; roof: string | null; pitchedRoof: string | null }>;
  /** Fensterrahmen ungestalteter Gebäude nicht eintragen (eigene Rahmenwahl im Panel gilt) */
  skipPlainFrames?: boolean;
}

export interface PartEntry {
  colour: string;
  building: string;
  part: PartKind;
  material: string;
}

/** Legende im Aufbau: Eintrag je Gebäude × Bauteil × Material, höchstens `max` */
export class PartLegend {
  readonly entries: PartEntry[] = [];
  private index = new Map<string, number>();
  constructor(private readonly max = 400) {}
  /** Index des Eintrags (neu angelegt, falls nötig); −1, wenn die Legende voll ist */
  add(building: string, part: PartKind, material: string): number {
    const key = `${building}|${part}|${material}`;
    const have = this.index.get(key);
    if (have !== undefined) return have;
    if (this.entries.length >= this.max) return -1;
    const i = this.entries.length;
    this.entries.push({ colour: colourHex(partColour(i)), building, part, material });
    this.index.set(key, i);
    return i;
  }
}

/**
 * Pixel der Grenzlinienkarte vorbereiten: Fenster, Rahmen, Geländer usw. bekommen die Farbe der Wand ihres Gebäudes (falls im
 * Bild), damit die Linien nur an echten Materialwechseln liegen. Arbeitet auf einer Kopie (RGBA).
 */
export function outlineSource(px: Uint8ClampedArray | Uint8Array, entries: readonly PartEntry[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px);
  const wallOf = new Map<string, string>();
  for (const e of entries) if (e.part === 'walls' && !wallOf.has(e.building)) wallOf.set(e.building, e.colour);
  const remap = new Map<number, [number, number, number]>();
  for (const e of entries) {
    if (!LINE_FREE_PARTS.has(e.part)) continue;
    const to = wallOf.get(e.building);
    const k = parseInt(e.colour.slice(1), 16);
    remap.set(k, to ? [parseInt(to.slice(1, 3), 16), parseInt(to.slice(3, 5), 16), parseInt(to.slice(5, 7), 16)] : [0, 0, 0]);
  }
  if (!remap.size) return out;
  for (let i = 0; i < out.length; i += 4) {
    const to = remap.get((out[i]! << 16) | (out[i + 1]! << 8) | out[i + 2]!);
    if (to) [out[i], out[i + 1], out[i + 2]] = to;
  }
  return out;
}

/**
 * Strukturmuster im Render-Capture (Dok. 115 §3.1.5): feine Fugen in der Materialfarbe, damit das Modell das Material schon am
 * Eingabebild erkennt – ohne fremde Farbe. `u` = Abstand senkrechter Linien, `v` = waagerechter Linien (m, 0 = keine),
 * `s` = Abdunklung der Linie. Nur auf senkrechten Flächen; Linien unter etwa 4 px Abstand blendet der Shader aus.
 */
export interface SurfacePattern {
  u: number;
  v: number;
  s: number;
}
const BRICK: SurfacePattern = { u: 0, v: 0.15, s: 0.16 };
const TIMBER: SurfacePattern = { u: 0.15, v: 0, s: 0.14 };
const SEAM: SurfacePattern = { u: 0.5, v: 0, s: 0.2 };
const FORMWORK: SurfacePattern = { u: 2.5, v: 1.25, s: 0.1 };
const STONE: SurfacePattern = { u: 1.2, v: 0.6, s: 0.1 };
const PANELS: SurfacePattern = { u: 1.5, v: 0.75, s: 0.12 };
const CURTAIN: SurfacePattern = { u: 1.35, v: 3, s: 0.35 };
const PATTERNS: Record<string, SurfacePattern> = {
  'panel:redBrick': BRICK,
  'panel:lightBrick': BRICK,
  'panel:woodCladding': TIMBER,
  'panel:zinc': SEAM,
  'panel:concrete': FORMWORK,
  'panel:glassAndSteel': CURTAIN,
  'design:brick_red': BRICK,
  'design:brick_light': BRICK,
  'design:brick_dark': BRICK,
  'design:timber': TIMBER,
  'design:timber_grey': TIMBER,
  'design:metal_dark': SEAM,
  'design:metal_light': PANELS,
  'design:concrete': FORMWORK,
  'design:stone': STONE,
};
/** Muster zu einer Material-Kennung (`panel:` oder `design:`); Putz, Dächer usw. haben keins */
export function patternOf(ref: string | null | undefined): SurfacePattern | null {
  return (ref && PATTERNS[ref]) || null;
}
