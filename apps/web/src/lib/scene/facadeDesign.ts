// Fassadensymbole (Dok. 76): je Fenstertyp ein Symbol aus Bauteilen, gezeichnet in drei Ansichten (Front, Seite, Draufsicht).
//
// Ein Bauteil ist ein Quader im Rahmen der Öffnung: Breite x (0 … B), Höhe z (0 … H), Tiefe y (0 = Rohbaukante, T = Außenkante der
// Wandschicht). Jede der sechs Kanten ist verankert – am Anfang, am Ende oder anteilig. Dadurch passt dasselbe Symbol auf alle
// Formate einer Gruppe: ein Rahmen bleibt 6 cm breit, die Fensterbank steht 4 cm über, das Glas füllt den Rest. In der Seitenansicht
// kann die Tiefe oben anders sein als unten (`yTop`) – so entstehen Markisen, schräge Bleche, ausgestellte Läden.
//
// Ein Stil ist ein Satz Symbole für alle Gruppen plus Wandmaterial, Laibungstiefe und Dach. Gespeichert wird je Gebäude nur die
// Abweichung vom Stil (`FacadeDesign.groups`), als `properties.facadeDesign`.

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
}
export type PartShape = 'round' | 'ring' | 'roundHole';
export const PART_SHAPES: readonly PartShape[] = ['round', 'ring', 'roundHole'];
/** Material „wie die Wand“ (folgt dem Wandmaterial der Gestaltung) */
export const WALL_REF = '@wall';

export type OpeningKind = 'window' | 'french' | 'glassDoor' | 'door' | 'shop' | 'stair' | 'entrance';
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
  glassDoor: 'Balcony door', door: 'Apartment door', shop: 'Shopfront', stair: 'Stair window', entrance: 'Entrance',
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
];
export const matOf = (id: string): FacadeMat => FACADE_MATS.find((m) => m.id === id) ?? FACADE_MATS[2]!;
/** Material eines Bauteils in einer Gestaltung (löst „wie die Wand“ auf) */
export const partMat = (mat: string, wall: string): string => (mat === WALL_REF ? wall : mat);
export const WALL_MATS = ['plaster_white', 'plaster_warm', 'plaster_sage', 'brick_red', 'brick_light', 'brick_dark', 'concrete', 'timber', 'timber_grey', 'metal_dark', 'metal_light', 'stone'] as const;
export const ROOF_MATS = ['roof_gravel', 'roof_green', 'roof_membrane'] as const;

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
  if (kind === 'french') {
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

const awning = (mat: string): SymPart[] => [
  part('Awning', mat, [S(-0.03), E(0.03)], [E(-0.75), E(0.02)], [E(0.62), E(0.64)], { yTop: [E(0.02), E(0.04)] }),
  part('Awning box', 'metal_dark', [S(-0.05), E(0.05)], [E(0), E(0.1)], [E(0), E(0.1)]),
];
const shutters = (mat: string): SymPart[] => [
  part('Shutter left', mat, [S(-0.52), S(-0.02)], [S(0), E(0)], [E(0.01), E(0.05)]),
  part('Shutter right', mat, [E(0.02), E(0.52)], [S(0), E(0)], [E(0.01), E(0.05)]),
  part('Shutter rail', 'metal_dark', [S(-0.56), E(0.56)], [E(0.02), E(0.06)], [E(0), E(0.06)]),
];
const blindBox = (mat: string): SymPart[] => [part('Blind box', mat, [S(0), E(0)], [E(-0.16), E(0)], [E(-0.1), E(0)])];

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
}

export type Railing = 'glass' | 'bars' | 'solid';
export const RAILINGS: readonly Railing[] = ['glass', 'bars', 'solid'];

const ALL_GROUPS = ['window:s', 'window:m', 'window:l', 'french:s', 'french:m', 'french:l', 'glassDoor', 'door', 'shop', 'stair', 'entrance'];

function makeStyle(id: string, label: string, wall: string, roof: string, reveal: number, o: Opt, extra?: (kind: OpeningKind, g: string) => SymPart[]): FacadeStyle {
  const groups: Record<string, SymPart[]> = {};
  for (const g of ALL_GROUPS) {
    const kind = kindOfGroup(g);
    groups[g] = [...baseParts(kind, o), ...(extra?.(kind, g) ?? [])];
  }
  return { id, label, wall, roof, reveal, parapet: 0.4, railing: o.guard === 'bars' ? 'bars' : id === 'concrete' ? 'solid' : 'glass', groups };
}

const living = (k: OpeningKind) => k === 'window' || k === 'french' || k === 'glassDoor';

export const FACADE_STYLES: readonly FacadeStyle[] = [
  makeStyle('render', 'Render, punched windows', 'plaster_white', 'roof_gravel', 0.16, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }),
  makeStyle('surround', 'Render with surrounds', 'plaster_warm', 'roof_gravel', 0.18, { frame: 'frame_white', frameW: 0.07, frameD: 0.07, glassAt: 0.03, sillMat: 'sill', sillOut: 0.05, mullion: true, surround: { mat: 'plaster_white', w: 0.12, out: 0.03 }, guard: 'bars' }),
  makeStyle('brick', 'Brick, deep reveals', 'brick_red', 'roof_green', 0.3, { frame: 'frame', frameW: 0.06, frameD: 0.08, glassAt: 0.03, sillMat: 'metal_dark', sillOut: 0.03, mullion: true, guard: 'bars' }, (k) => (living(k) ? blindBox('metal_dark') : [])),
  makeStyle('timber', 'Timber with sliding shutters', 'timber', 'roof_green', 0.2, { frame: 'frame_wood', frameW: 0.07, frameD: 0.08, glassAt: 0.03, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, (k, g) => (k === 'window' && g !== 'window:l' ? shutters('timber_grey') : [])),
  makeStyle('awning', 'Render with awnings', 'plaster_white', 'roof_gravel', 0.16, { frame: 'frame', frameW: 0.06, frameD: 0.07, glassAt: 0.02, sillMat: 'sill', sillOut: 0.04, mullion: true, guard: 'glass' }, (k) => (living(k) || k === 'shop' ? awning('textile_green') : [])),
  makeStyle('concrete', 'Concrete, flush glazing', 'concrete', 'roof_membrane', 0.12, { frame: 'frame_bronze', frameW: 0.05, frameD: 0.06, glassAt: 0.05, sillOut: 0, mullion: true, guard: 'glass' }),
];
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
}

export interface ResolvedDesign { style: string; wall: string; roof: string; reveal: number; parapet: number; railing: Railing; groups: Record<string, SymPart[]>; custom: ReadonlySet<string> }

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
    if (isPair(p.yTop)) q.yTop = p.yTop;
    if (p.repeat && Number.isFinite(p.repeat.pitch) && p.repeat.pitch > 0.03) q.repeat = { pitch: p.repeat.pitch, min: clamp(p.repeat.min, 0, 20, 0) };
    if (p.when === 'guard' || p.when === 'sill') q.when = p.when;
    out.push(q);
    if (out.length >= 40) break;
  }
  return out;
}

export function resolveDesign(d: FacadeDesign | null | undefined): ResolvedDesign {
  const st = styleOf(d?.style);
  const groups: Record<string, SymPart[]> = { ...st.groups };
  const custom = new Set<string>();
  for (const [g, parts] of Object.entries(d?.groups ?? {})) {
    const c = cleanParts(parts);
    if (c && g in st.groups) {
      groups[g] = c;
      custom.add(g);
    }
  }
  return {
    style: st.id,
    wall: d?.wall && FACADE_MATS.some((m) => m.id === d.wall) ? d.wall : st.wall,
    roof: d?.roof && FACADE_MATS.some((m) => m.id === d.roof) ? d.roof : st.roof,
    reveal: clamp(d?.reveal, 0.04, 0.5, st.reveal),
    parapet: clamp(d?.parapet, 0, 1.2, st.parapet),
    railing: d?.railing && RAILINGS.includes(d.railing) ? d.railing : st.railing,
    groups,
    custom,
  };
}

/** Kante auflösen: Wert in Metern im Bereich 0 … size */
export const anchorAt = (a: Anchor, size: number): number => (a.at === 'start' ? a.d : a.at === 'end' ? size + a.d : a.d * size);
/** Anker so setzen, dass die Kante bei `v` liegt (Art des Ankers bleibt) */
export const anchorTo = (a: Anchor, v: number, size: number): Anchor => (a.at === 'start' ? { at: 'start', d: v } : a.at === 'end' ? { at: 'end', d: v - size } : { at: 'frac', d: size > 1e-6 ? v / size : 0 });
/** Art des Ankers wechseln, Lage halten */
export const anchorAs = (a: Anchor, at: AnchorAt, size: number): Anchor => anchorTo({ at, d: 0 }, anchorAt(a, size), size);

export interface PartBox { part: SymPart; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; yt0: number; yt1: number }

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

/** kurze Materialbeschreibung des Gebäudes für das KI-Rendering */
export function designPrompt(d: ResolvedDesign): string {
  const used = new Map<string, number>();
  for (const parts of Object.values(d.groups)) for (const p of parts) if (p.mat !== 'glass' && p.mat !== 'railGlass' && p.mat !== 'recess' && p.mat !== WALL_REF) used.set(p.mat, (used.get(p.mat) ?? 0) + 1);
  const top = [...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => matOf(m).prompt);
  return [matOf(d.wall).prompt, ...top, matOf(d.roof).prompt].join(', ');
}
