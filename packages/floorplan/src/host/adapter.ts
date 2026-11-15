/**
 * Adapter zwischen dem Baukörper-Modell der Engine (Block: Mittellinie in m, Tiefe, Geschosse – gebäudelokale
 * Koordinaten) und dem Grundrissgenerator (GenInput: rechtwinkliger Geschossumriss in mm, Fassaden-Tags, Nord).
 *
 * Blockrahmen: Ursprung im ersten Mittellinienpunkt, +x entlang des ersten Segments, +y nach links (Normale).
 * Der Umriss wird in diesem Rahmen achsparallel aufgebaut, auf das 125-mm-Raster gerundet und an (0, 0) verschoben.
 * `BlockFrame` bildet Generator-Koordinaten (Plan, mm) zurück auf gebäudelokale Meter ab.
 */
import { MAX_SKEW_DEG, rectifyBends, rectifyTeilung, skewRoomMinScale, type SkewBend } from './skew';
import type { FacadeTag, FacadeTagInput, FundingId, GenInput, MixTarget, Polygon, StateId, UnitTypeKey, Vec2 } from '@/model';
import { AXIS_GRID_MM, GRID_MM, MODEL_SCHEMA_VERSION } from '@/model';
import { splitTeilung, teilungToAnchored, type Teilung } from './teilung';

/** Punkt in Metern (gebäudelokal, x Ost, y Nord bei Gebäudedrehung 0). */
export interface PtM { x: number; y: number }

/** Geometrie und Höhen eines Blocks, wie sie die Engine liefert (unabhängig vom Engine-Paket formuliert). */
export interface BlockGeometry {
  /** Mittellinie in m, gebäudelokal (Block.centerline) */
  centerline: PtM[];
  /** Gebäudetiefe in m (Footprint.width) */
  width: number;
  numberOfFloors: number;
  /** m */
  firstFloorHeight: number;
  /** m */
  floorHeight: number;
  /** Enden, an denen ein anderer Block anschließt (Trennwand ohne Fenster); Standard: freie Giebel */
  partyEnds?: { start?: boolean; end?: boolean };
  /** Fassaden-Tags je Längsseite: right = rechts der Laufrichtung (Strip y0), left = links (y1) */
  sideTags?: { right?: FacadeTag[]; left?: FacadeTag[] };
  /** Gebäudedrehung in Grad gegen den Uhrzeigersinn (Building.transformation.rotation), Standard 0 */
  buildingRotationDeg?: number;
  /**
   * Verankerte Teilung des Blocks (Konzept Schritt 2a), gebäude-lokale Meter. Ist sie gesetzt, erzeugt der Adapter
   * daraus {@link GenInput.fixedCores} + {@link GenInput.anchoredDivision}; fehlt sie, sucht der Generator wie bisher frei.
   */
  teilung?: Teilung;
  /**
   * Gesetzt von splitObliqueCorners an jedem Teilstück eines Blocks MIT Teilung (auch wenn das Stück weder Kern noch
   * Feld der Teilung trägt): der Generator erfindet dann nie einen eigenen Kern, das Stück bleibt ungeplant (Dok. 41).
   */
  fromTeilung?: true;
}

/** Engine-Wohnungstypen → Zimmerzahl des Generators (Studio = 1 Zi, n-bed = n+1 Zi). */
export const ENGINE_UNIT_TO_ZI: Record<string, UnitTypeKey> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi', '3-bed': '4Zi', '4-bed': '5Zi' };
export const ZI_TO_ENGINE_UNIT: Record<UnitTypeKey, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };

export const DEFAULT_MIX: readonly MixTarget[] = [
  { unitType: '2Zi', share: 0.3 },
  { unitType: '3Zi', share: 0.4 },
  { unitType: '4Zi', share: 0.3 },
];

export interface ProjectSettings {
  state: StateId;
  funding?: FundingId;
  /** Anteile je Engine-Typ (Studio, 1-bed …) oder je Zimmerzahl; Summe beliebig (wird normiert) */
  mix?: Record<string, number>;
  seed?: number;
  effort?: GenInput['effort'];
  nVariants?: number;
  /** Sicherheitsbremse je Teiljob in ms (Server: großzügig, damit Ergebnisse reproduzierbar und cachebar bleiben) */
  safetyMs?: number;
  /** Pfad bei vorhandener Teilung: 'v2' (Standard, Dok. 41) oder 'legacy' (Projektion der Felder, Wandsuche) */
  pipeline?: 'legacy' | 'v2';
  /** Rückfall auf die freie Suche, wenn die Teilung keine Variante liefert (Standard: aus, Dok. 41) */
  freeFallback?: boolean;
  /** Ecken teilen: nur schiefe (Standard) oder alle – Rückfall, wenn ein Winkel keine Variante liefert */
  splitCorners?: 'oblique' | 'all';
}

/** Rückabbildung Generator-Plan (mm) → gebäudelokale Meter. */
export interface BlockFrame {
  origin: PtM;
  /** Einheitsvektor des Blockrahmens +x (gebäudelokal) */
  ex: PtM;
  /** Einheitsvektor des Blockrahmens +y (links der Laufrichtung) */
  ey: PtM;
  /** Verschiebung (m) zwischen Blockrahmen und Plan-Nullpunkt */
  shift: PtM;
  /**
   * Schnitte an Haustrennwänden (gebäudelokal): die Zeichnung endet an der Linie durch `p` mit Außennormale `n`. Der
   * Generator rechnet an solchen Enden über die Grenze hinaus (siehe PARTY_EXTEND_M); jeder Abschnitt zeichnet nur
   * seine Hälfte der Trennwand – zusammen eine Haustrennwand statt zweier Außenwände (Nutzer 11.11.2026).
   */
  cuts?: { p: PtM; n: PtM }[];
}

/**
 * Verlängerung (m) eines Abschnitts an einem Ende zum Nachbarabschnitt. Der Generator setzt überall die Außenwand
 * (design.walls outer 0,35) ab und rechnet im 125-mm-Raster: 0,25 m Verlängerung legen die Raumkante 0,10 m vor die
 * Grenze – zusammen mit dem Nachbarn eine Trennwand von 0,20 m (statt zweier Außenwände, 0,70 m).
 */
export const PARTY_EXTEND_M = 0.25;

export type AdapterResult =
  | { ok: true; input: GenInput; frame: BlockFrame; outlineM: PtM[]; /** schiefe Knicke, vom Generator angenähert */ approximated: boolean }
  | { ok: false; reason_de: string };

const EPS = 1e-6;
const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const len = (a: PtM): number => Math.hypot(a.x, a.y);
const unit = (a: PtM): PtM => {
  const l = len(a);
  return { x: a.x / l, y: a.y / l };
};
const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

/** Abbildung Plan-mm → gebäudelokale m. */
export function planToBuilding(p: Vec2, f: BlockFrame): PtM {
  const u = p.x / 1000 + f.shift.x;
  const v = p.y / 1000 + f.shift.y;
  return { x: round3(f.origin.x + f.ex.x * u + f.ey.x * v), y: round3(f.origin.y + f.ex.y * u + f.ey.y * v) };
}
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Normiert einen Mix (Engine-Typen oder Zimmerzahlen) auf MixTarget[]; leer → DEFAULT_MIX. */
export function toMix(mix: Record<string, number> | undefined): MixTarget[] {
  if (!mix) return DEFAULT_MIX.map((m) => ({ ...m }));
  const acc = new Map<UnitTypeKey, number>();
  for (const [k, v] of Object.entries(mix)) {
    const zi = (ENGINE_UNIT_TO_ZI[k] ?? (/^[1-5]Zi$/.test(k) ? (k as UnitTypeKey) : null));
    if (!zi || !(v > 0)) continue;
    acc.set(zi, (acc.get(zi) ?? 0) + v);
  }
  const total = [...acc.values()].reduce((s, v) => s + v, 0);
  if (!(total > 0)) return DEFAULT_MIX.map((m) => ({ ...m }));
  return [...acc.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([unitType, v]) => ({ unitType, share: Math.round((v / total) * 1000) / 1000 }));
}

/** Entfernt doppelte und kollineare Mittellinienpunkte. */
function simplify(cl: PtM[]): PtM[] {
  const pts: PtM[] = [];
  for (const p of cl) if (!pts.length || len(sub(p, pts[pts.length - 1]!)) > 1e-3) pts.push(p);
  const out: PtM[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i > 0 && i < pts.length - 1) {
      const d0 = unit(sub(p, pts[i - 1]!));
      const d1 = unit(sub(pts[i + 1]!, p));
      if (Math.abs(d0.x * d1.y - d0.y * d1.x) < 1e-3 && dot(d0, d1) > 0) continue;
    }
    out.push(p);
  }
  return out;
}

/**
 * Block → GenInput. Rechtwinklige Knicke (Riegel, Winkel, U) exakt; schiefe Knicke zwischen 30° und 150° werden als
 * schräger Umriss übergeben und vom Generator angenähert (`approximated`); spitzere/flachere liefern `ok: false`.
 */
export function blockToGenInput(block: BlockGeometry, project: ProjectSettings): AdapterResult {
  const cl = simplify(block.centerline);
  if (cl.length < 2) return { ok: false, reason_de: 'Mittellinie zu kurz' };
  if (!(block.width > 3)) return { ok: false, reason_de: 'Gebäudetiefe unter 3 m' };
  const ex = unit(sub(cl[1]!, cl[0]!));
  const ey = { x: -ex.y, y: ex.x };
  // Mittellinie im Blockrahmen
  const loc = cl.map((p) => {
    const d = sub(p, cl[0]!);
    return { x: dot(d, ex), y: dot(d, ey) };
  });
  // Haustrennwand an einem Ende: Mittellinie um PARTY_EXTEND_M über die Grenze verlängern (Schnitt beim Platzieren)
  const cuts: { p: PtM; n: PtM }[] = [];
  if (block.partyEnds?.start) {
    const d = unit(sub(loc[1]!, loc[0]!));
    loc[0] = { x: loc[0]!.x - d.x * PARTY_EXTEND_M, y: loc[0]!.y - d.y * PARTY_EXTEND_M };
    const n = unit(sub(cl[0]!, cl[1]!));
    cuts.push({ p: { ...cl[0]! }, n });
  }
  if (block.partyEnds?.end) {
    const k = loc.length - 1;
    const d = unit(sub(loc[k]!, loc[k - 1]!));
    loc[k] = { x: loc[k]!.x + d.x * PARTY_EXTEND_M, y: loc[k]!.y + d.y * PARTY_EXTEND_M };
    const n = unit(sub(cl[k]!, cl[k - 1]!));
    cuts.push({ p: { ...cl[k]! }, n });
  }
  // Segmentrichtungen: rechtwinklige Knicke werden exakt achsparallel geführt; schiefe Knicke (30°–150° Richtungs-
  // änderung) bleiben schräg – der Generator nähert sie rechtwinklig an und weist den Rest als Restfläche aus.
  const dirs: PtM[] = [];
  let oblique = false;
  for (let i = 0; i < loc.length - 1; i++) {
    const d = unit(sub(loc[i + 1]!, loc[i]!));
    const axial = Math.abs(d.x) <= EPS || Math.abs(d.y) <= EPS || Math.min(Math.abs(d.x), Math.abs(d.y)) <= 0.009;
    if (axial) dirs.push(Math.abs(d.x) >= Math.abs(d.y) ? { x: Math.sign(d.x), y: 0 } : { x: 0, y: Math.sign(d.y) });
    else {
      oblique = true;
      dirs.push(d);
    }
  }
  for (let i = 1; i < dirs.length; i++) {
    const a = dirs[i - 1]!;
    const b = dirs[i]!;
    if (Math.abs(a.x * b.y - a.y * b.x) < 0.5) return { ok: false, reason_de: `Knick an Punkt ${i + 1} ist zu spitz oder zu flach` };
  }
  const h = block.width / 2;
  const left = (d: PtM): PtM => ({ x: -d.y, y: d.x });
  /** Versatz um h nach links (s = 1) bzw. rechts (s = −1); an Knicken Gehrung: (n_in + n_out) / (1 + n_in·n_out) */
  const offset = (i: number, s: 1 | -1): PtM => {
    const nIn = i > 0 ? left(dirs[i - 1]!) : null;
    const nOut = i < dirs.length ? left(dirs[i]!) : null;
    const m = nIn && nOut ? (() => { const k = 1 + dot(nIn, nOut); return { x: (nIn.x + nOut.x) / k, y: (nIn.y + nOut.y) / k }; })() : (nIn ?? nOut)!;
    const p = loc[i]!;
    return { x: p.x + s * h * m.x, y: p.y + s * h * m.y };
  };
  const right = loc.map((_, i) => offset(i, -1));
  const leftPts = loc.map((_, i) => offset(i, 1)).reverse();
  const ringM = [...right, ...leftPts];
  // Orientierung: gegen den Uhrzeigersinn (Fläche > 0), sonst Abbruch (Selbstüberschneidung)
  let area2 = 0;
  for (let i = 0; i < ringM.length; i++) {
    const a = ringM[i]!;
    const b = ringM[(i + 1) % ringM.length]!;
    area2 += a.x * b.y - b.x * a.y;
  }
  if (!(area2 > 0)) return { ok: false, reason_de: 'Umriss überschneidet sich' };
  const minX = Math.min(...ringM.map((p) => p.x));
  const minY = Math.min(...ringM.map((p) => p.y));
  const outer: Vec2[] = ringM.map((p) => ({ x: snap((p.x - minX) * 1000), y: snap((p.y - minY) * 1000) }));
  const outline: Polygon = { outer };

  // Kanten: 0 … m−1 rechte Seite, m Endkappe, m+1 … 2m linke Seite, 2m+1 Anfangskappe
  const m = loc.length - 1;
  const facadeTags: FacadeTagInput[] = [];
  const push = (edgeIndex: number, tags: readonly FacadeTag[] | undefined) => {
    if (tags?.length) facadeTags.push({ edgeIndex, tags: [...tags] });
  };
  // Laubengang der Teilung: die Längsseite mit der Galerie bekommt den Tag 'gallery' (Galerie im Umriss, Generator RFC 023)
  const gallerySide = galleryFacadeSide(block, cl[0]!, ey);
  const withGallery = (tags: FacadeTag[] | undefined, side: 'left' | 'right'): FacadeTag[] | undefined =>
    gallerySide === side ? [...new Set([...(tags ?? []), 'gallery' as FacadeTag])] : tags;
  for (let i = 0; i < m; i++) push(i, withGallery(block.sideTags?.right, 'right'));
  push(m, block.partyEnds?.end ? ['noWindows'] : undefined);
  for (let i = m + 1; i <= 2 * m; i++) push(i, withGallery(block.sideTags?.left, 'left'));
  push(2 * m + 1, block.partyEnds?.start ? ['noWindows'] : undefined);

  // Nord: Azimut (im Uhrzeigersinn ab Nord) der Plan-+Y-Richtung in Weltkoordinaten
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: ey.x * Math.cos(rot) - ey.y * Math.sin(rot), y: ey.x * Math.sin(rot) + ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;

  const storeys = Math.max(1, Math.round(block.numberOfFloors));
  const storeyHeight = Math.round(block.floorHeight * 1000);
  const topFloorFFL = storeys <= 1 ? 0 : Math.round(block.firstFloorHeight * 1000) + (storeys - 2) * storeyHeight;
  const input: GenInput = {
    schemaVersion: MODEL_SCHEMA_VERSION,
    outline,
    northDeg,
    ...(facadeTags.length ? { facadeTags } : {}),
    state: project.state,
    funding: project.funding ?? 'free',
    mode: 'standard',
    building: { storeys, storeyHeight, slabThickness: 250, topFloorFFL },
    mix: toMix(project.mix),
    preset: 'Default',
    nVariants: project.nVariants ?? 10,
    seed: project.seed ?? 20261110,
    effort: project.effort ?? 'normal',
    exploration: false,
    coresInsideOutline: true,
    ...(project.safetyMs ? { budgetOverride: { safetyMs: project.safetyMs } } : {}),
  };
  const frame: BlockFrame = { origin: { ...cl[0]! }, ex, ey, shift: { x: minX, y: minY }, ...(cuts.length ? { cuts } : {}) };
  // verankerte Teilung des Baukörpers: Kerne + Felder je Feldtyp an den Generator durchreichen (sonst freie Suche)
  if (block.teilung) {
    const { fixedCores, anchoredDivision } = teilungToAnchored(block.teilung, frame);
    if (fixedCores.length) input.fixedCores = fixedCores;
    if (anchoredDivision.fields.length) input.anchoredDivision = anchoredDivision;
    // Dok. 41 Schritt 1c/1d: mit einer Teilung plant der Generator im neuen Pfad (gemeinsamer Querkern, Felder
    // unverändert als Slots). Vergleichslauf 12.11.2026 auf 23 Abschnitten: 8 statt 14 Rückfälle auf die freie Suche,
    // 157 s statt 872 s. ProjectSettings.pipeline = 'legacy' schaltet zurück.
    if (input.anchoredDivision) input.pipeline = project.pipeline ?? 'v2';
    if (input.pipeline === 'v2' && !project.freeFallback) input.noFreeFallback = true;
  } else if (block.fromTeilung) {
    // Teilstück eines Blocks mit Teilung ohne eigenen Kern/Feld: nicht frei planen (Dok. 41)
    input.pipeline = project.pipeline ?? 'v2';
    input.noFreeFallback = !project.freeFallback;
    input.anchoredDivision = { fields: [], tolMm: AXIS_GRID_MM };
  }
  return { ok: true, input, frame, outlineM: outer.map((p) => planToBuilding(p, frame)), approximated: oblique };
}

/**
 * Längsseite des Blocks mit dem Laubengang der Teilung; null ohne Galerie. Jede Galerie zählt auf der Seite des
 * Mittellinien-Segments, dem ihr Schwerpunkt am nächsten liegt (Laubengang-Ecke, Regel LG-2: je Arm eine Galerie an der
 * Hofseite – der gemeinsame Schwerpunkt beider Galerien läge im Rahmen des ersten Segments auf der falschen Seite). `origin`/`ey`
 * (Rahmen des ersten Segments) gelten nur für eine Mittellinie ohne Segment.
 */
export function galleryFacadeSide(block: Pick<BlockGeometry, 'teilung' | 'centerline'>, origin: PtM, ey: PtM): 'left' | 'right' | null {
  const gs = block.teilung?.access === 'laubengang' ? block.teilung.galleries ?? [] : [];
  if (!gs.length) return null;
  const cl = simplify(block.centerline);
  let vote = 0;
  for (const g of gs) {
    if (!g.rect.length) continue;
    const c = { x: g.rect.reduce((a, p) => a + p.x, 0) / g.rect.length, y: g.rect.reduce((a, p) => a + p.y, 0) / g.rect.length };
    let side = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const t = Math.max(0, Math.min(1, dot(sub(c, a), d) / (dot(d, d) || 1)));
      const dd = len(sub(c, { x: a.x + d.x * t, y: a.y + d.y * t }));
      if (dd < bd - 1e-9) {
        bd = dd;
        side = d.x * (c.y - a.y) - d.y * (c.x - a.x);
      }
    }
    if (cl.length < 2) side = dot(sub(c, origin), ey);
    vote += Math.sign(side);
  }
  return vote === 0 ? null : vote > 0 ? 'left' : 'right';
}

/** Minimale Form eines Engine-Gebäudes (Building mit detailing 'detailed'), unabhängig vom Engine-Paket. */
export interface EngineBuildingLike {
  footprint: { type: string; width?: number; points?: PtM[] };
  detailing: { type: string; blocks?: { centerline: PtM[]; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; typologyId?: string; teilung?: Teilung }[] };
  transformation?: { rotation?: number };
}

/**
 * Blöcke eines Engine-Gebäudes als BlockGeometry. Ein Blockende, das mit dem Ende eines anderen Blocks
 * zusammenfällt (≤ 0,5 m) oder auf dessen Längsseite liegt (Stoß), gilt als Trennwand zum Nachbarblock (keine Fenster).
 */
export function blocksOfBuilding(b: EngineBuildingLike): BlockGeometry[] {
  const blocks = b.detailing.type === 'detailed' ? (b.detailing.blocks ?? []) : [];
  const width = b.footprint.width;
  if (!width) return [];
  const ends = blocks.map((bl) => [bl.centerline[0]!, bl.centerline[bl.centerline.length - 1]!] as const);
  // Blockende am Ende eines anderen Blocks – oder auf dessen Längsseite (Laubengang-Ecke als Stoß, Engine Regel LG-2: der abgehende
  // Arm stößt mit seinem Anfang an die Hofseite des ankommenden, der bis an die Außenecke läuft)
  const onSide = (p: PtM, cl: readonly PtM[]): boolean => {
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const l2 = dot(d, d);
      if (l2 < 1e-9) continue;
      const t = dot(sub(p, a), d) / l2;
      const along = Math.sqrt(l2);
      // nur innerhalb der Längsseite (nicht an den Enden – dort gilt der Abstand der Endpunkte)
      if (t * along < 0.5 || (1 - t) * along < 0.5) continue;
      const off = len(sub(p, { x: a.x + d.x * t, y: a.y + d.y * t }));
      if (Math.abs(off - width / 2) <= 0.5) return true;
    }
    return false;
  };
  const touches = (p: PtM, self: number): boolean =>
    ends.some((e, j) => j !== self && (len(sub(e[0], p)) <= 0.5 || len(sub(e[1], p)) <= 0.5)) || blocks.some((bl, j) => j !== self && onSide(p, bl.centerline));
  const ring = closedRing(b.footprint);
  return blocks.map((bl, i) => ({
    centerline: bl.centerline.map((p) => ({ x: p.x, y: p.y })),
    width,
    numberOfFloors: bl.numberOfFloors,
    firstFloorHeight: bl.firstFloorHeight,
    floorHeight: bl.floorHeight,
    partyEnds: { start: touches(ends[i]![0], i), end: touches(ends[i]![1], i) },
    ...(ring ? { sideTags: ringSideTags(ring, bl.centerline) } : {}),
    buildingRotationDeg: b.transformation?.rotation ?? 0,
    ...(bl.teilung ? { teilung: bl.teilung } : {}),
  }));
}

/** Geschlossener Ring der Footprint-Mittellinie (Blockrand mit Innenhof), sonst null. */
function closedRing(fp: EngineBuildingLike['footprint']): PtM[] | null {
  const pts = fp.type === 'polyline' ? fp.points ?? [] : [];
  if (pts.length < 4 || len(sub(pts[0]!, pts[pts.length - 1]!)) > 0.5) return null;
  return pts.slice(0, -1);
}

function insideRing(ring: readonly PtM[], p: PtM): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, c = ring[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Lärmseite im geschlossenen Blockrand (Nutzer 14.11.2026: „alle straßenzugewandten Seiten sind lärmbelastet … Schlafräume
 * an den straßenabgewandten Seiten, Wohnräume zur Straße“): die Außenseite ist Straße/laut, die Hofseite ruhig.
 * Seite links/rechts der Laufrichtung des ersten Segments, geprüft mit einem Punkt knapp neben der Mittellinie.
 */
function ringSideTags(ring: readonly PtM[], cl: readonly PtM[]): NonNullable<BlockGeometry['sideTags']> {
  const a = cl[0]!, c = cl[1] ?? cl[0]!;
  const d = unit(sub(c, a));
  const mid = { x: (a.x + c.x) / 2 - d.y * 0.2, y: (a.y + c.y) / 2 + d.x * 0.2 };
  const street: FacadeTag[] = ['street', 'noisy'];
  const court: FacadeTag[] = ['court', 'quiet'];
  return insideRing(ring, mid) ? { left: court, right: street } : { left: street, right: court };
}

/**
 * Teilt einen Block an schiefen Knicken (nicht rechtwinklig) in gerade Teilstücke, die sich an der inneren Ecke
 * berühren; der Keil an der Außenecke bleibt frei. Rechtwinklige Knicke bleiben im Teilstück (Winkel-Grundrisse).
 * Die Trennstellen werden als Trennwand ohne Fenster markiert. Ohne schiefe Knicke: [block].
 */
export function splitObliqueCorners(block: BlockGeometry, all = false): BlockGeometry[] {
  const cl = simplify(block.centerline);
  if (cl.length < 3) return [block];
  const h = block.width / 2;
  const parts: BlockGeometry[] = [];
  let start: PtM = cl[0]!;
  let pts: PtM[] = [start];
  let startParty = block.partyEnds?.start ?? false;
  for (let k = 1; k < cl.length - 1; k++) {
    const p = cl[k]!;
    const dIn = unit(sub(p, cl[k - 1]!));
    const dOut = unit(sub(cl[k + 1]!, p));
    const cross = dIn.x * dOut.y - dIn.y * dOut.x;
    const cos = dot(dIn, dOut);
    const orthogonal = Math.abs(cos) < 0.0175; // ≈ 1°
    if ((orthogonal && !all) || Math.abs(cross) < 1e-6) {
      pts.push(p);
      continue;
    }
    // innere Ecke: Gehrungspunkt auf der Innenseite der Drehung (links bei Linksdrehung)
    const s = cross > 0 ? 1 : -1;
    const nIn = { x: -dIn.y, y: dIn.x };
    const nOut = { x: -dOut.y, y: dOut.x };
    const kk = 1 + dot(nIn, nOut);
    const inner = { x: p.x + (s * h * (nIn.x + nOut.x)) / kk, y: p.y + (s * h * (nIn.y + nOut.y)) / kk };
    const eIn = dot(sub(inner, p), dIn); // ≤ 0: Teilstück endet vor dem Knick
    const eOut = dot(sub(inner, p), dOut); // ≥ 0: nächstes beginnt nach dem Knick
    const end = { x: p.x + dIn.x * eIn, y: p.y + dIn.y * eIn };
    // Teilung wird unten auf die Teilstücke verteilt (jedes Stück trägt die Kerne/Felder seines Arms, eigener Rahmen)
    parts.push({ ...block, teilung: undefined, centerline: [...pts, end], partyEnds: { start: startParty, end: true } });
    start = { x: p.x + dOut.x * eOut, y: p.y + dOut.y * eOut };
    pts = [start];
    startParty = true;
  }
  if (!parts.length) return [block];
  pts.push(cl[cl.length - 1]!);
  parts.push({ ...block, teilung: undefined, centerline: pts, partyEnds: { start: startParty, end: block.partyEnds?.end ?? false } });
  // verankerte Teilung über die schiefe Ecke retten: jeder Kern/jedes Feld an das Teilstück seines Arms (Schwerpunkt),
  // damit jedes Stück mit fixedCores + anchoredDivision schnell plant (≈1 Skelett statt der freien Suche über 12).
  if (block.teilung) {
    const split = splitTeilung(block.teilung, parts.map((b) => b.centerline));
    parts.forEach((b, i) => { b.teilung = split[i]; b.fromTeilung = true; });
  }
  // Teilstücke unter 6 m Länge tragen keinen Grundriss und bleiben frei
  return parts.filter((b) => len(sub(b.centerline[b.centerline.length - 1]!, b.centerline[0]!)) >= 6);
}

/**
 * Laubengang-Eckabschnitt (Engine LG4–6_corner, eine Ecke, Teilung mit Zugang 'laubengang') als Stoß zweier gerader Teilstücke
 * (Regel LG-2c, Prüfung 15.11.2026): der Generator plant den Laubengang über Eck weder verankert (feste Kerne an zwei Armen, A-16)
 * noch frei in vertretbarer Zeit (96–111 s, fast nur 1-Zi-Wohnungen). Wie an den rechtwinkligen Stoß-Ecken der Engine wird die Ecke
 * deshalb in der rechtwinkligen Fassung geteilt: der erste Arm läuft bis an die Außenecke (Giebel, Eckwohnung mit zwei
 * Straßenfassaden), der zweite beginnt an dessen Hofseite (Trennwand vor der Galerie des ersten). Jedes Teilstück trägt Kerne,
 * Felder und Galerie seines Arms (splitTeilung) und plant als gerader Laubengang. An einer schiefen Ecke (bis MAX_SKEW_DEG) bekommen
 * beide Teilstücke den Knick zum Zurückdrehen: der zweite Arm dreht starr um die Innenecke, das Eckquadrat des ersten wird auf das
 * echte Viereck verzogen – die Stirnwand des zweiten Arms liegt danach genau auf der verzogenen Hofseite des ersten.
 * null: kein Laubengang-Eckabschnitt (oder Knick zu schief).
 */
export function laubengangCornerParts(block: BlockGeometry): { parts: BlockGeometry[]; bends: SkewBend[] } | null {
  if (block.teilung?.access !== 'laubengang') return null;
  const cl0 = simplify(block.centerline);
  if (cl0.length !== 3) return null;
  const dA0 = unit(sub(cl0[1]!, cl0[0]!));
  const dB0 = unit(sub(cl0[2]!, cl0[1]!));
  const dev = Math.abs((Math.acos(Math.max(-1, Math.min(1, dot(dA0, dB0)))) * 180) / Math.PI - 90);
  if (dev > MAX_SKEW_DEG) return null;
  const r = rectifyBends({ ...block, centerline: cl0 });
  const rect: BlockGeometry = r ? { ...r.block, teilung: rectifyTeilung(block.teilung, { ...block, centerline: cl0 }, r.bends) } : { ...block, centerline: cl0 };
  const [a, K, b] = rect.centerline as [PtM, PtM, PtM];
  const h = block.width / 2;
  const dA = unit(sub(K, a));
  const dB = unit(sub(b, K));
  const A: BlockGeometry = { ...rect, teilung: undefined, centerline: [a, { x: K.x + dA.x * h, y: K.y + dA.y * h }], partyEnds: { start: block.partyEnds?.start ?? false, end: false } };
  const B: BlockGeometry = { ...rect, teilung: undefined, centerline: [{ x: K.x + dB.x * h, y: K.y + dB.y * h }, b], partyEnds: { start: true, end: block.partyEnds?.end ?? false } };
  const parts = [A, B];
  const split = splitTeilung(rect.teilung!, parts.map((p) => p.centerline));
  // Felder auf das eigene Teilstück zuschneiden (Prüfung 15.11.2026, Trapez-Blockrand 80,5°): an der spitzen Ecke ragt das erste Feld
  // des zweiten Arms nach dem Zurückdrehen mit seiner schrägen Stirnwand bis 1,4 m in das Eckquadrat des ersten Arms; mit dem
  // überstehenden Feld legte der Generator dort ein zu großes Schlafen mit zu kleinem Fenster (LBO-FENSTER) und die Ecke fiel auf
  // die freie Suche. Der Keil gehört im Grundriss zum Eckquadrat des ersten Arms (er wird beim Zurückdrehen dorthin verzogen).
  const cut = (t: Teilung | undefined, p0: PtM, n: PtM): Teilung | undefined =>
    t && { ...t, fields: t.fields.map((f) => ({ ...f, rects: f.rects.map((q) => clipHalfPlane(q, p0, n)).filter((q) => q.length >= 3) })) };
  const startB = B.centerline[0]!;
  const endA = A.centerline[1]!;
  split[0] = cut(split[0], endA, { x: -dA.x, y: -dA.y });
  split[1] = cut(split[1], startB, dB);
  parts.forEach((p, i) => {
    p.teilung = split[i];
    p.fromTeilung = true;
  });
  // Lärmseite nicht in schiefen Ecken (wie blockToGenInputs)
  if (r) for (const p of parts) delete p.sideTags;
  return { parts, bends: r ? r.bends : [] };
}

/** Polygon auf die Halbebene dot(q − p0, n) ≥ 0 zuschneiden (Sutherland–Hodgman, konvexe und einfache Polygone). */
export function clipHalfPlane(poly: readonly PtM[], p0: PtM, n: PtM): PtM[] {
  const side = (q: PtM): number => dot(sub(q, p0), n);
  const out: PtM[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a);
    const sb = side(b);
    if (sa >= -1e-9) out.push(a);
    if ((sa >= -1e-9) !== (sb >= -1e-9)) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * Block → ein oder mehrere Generator-Eingaben. Knicke, die höchstens MAX_SKEW_DEG vom rechten Winkel abweichen, werden
 * nicht geteilt: der Block wird rechtwinklig geplant (Teilung mitgedreht) und danach über `parts[0].skew` zurückgedreht
 * (`placeDTO(dto, frame, skew)`); die Übergangswohnung des zweiten Schenkels wird zum Trapez. Liegt ein Knick darüber,
 * wird wie bisher geteilt (siehe splitObliqueCorners).
 */
export function blockToGenInputs(block: BlockGeometry, project: ProjectSettings): { ok: true; parts: (Extract<AdapterResult, { ok: true }> & { skew?: SkewBend[] })[]; split: boolean; skewed?: boolean } | { ok: false; reason_de: string } {
  const lg = project.splitCorners !== 'all' ? laubengangCornerParts(block) : null;
  if (lg) {
    const parts: (Extract<AdapterResult, { ok: true }> & { skew?: SkewBend[] })[] = [];
    for (const [pi, p] of lg.parts.entries()) {
      const a = blockToGenInput(p, project);
      if (!a.ok) return a;
      if (!lg.bends.length) {
        parts.push(a);
        continue;
      }
      const i = a.input;
      const profile: Record<string, unknown> = { state: i.state, funding: i.funding, mode: i.mode };
      for (const k of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations'] as const) if (i[k] !== undefined) profile[k] = i[k];
      // Reserve auf die Mindestmaße nur für den ersten Arm: nur sein Eckquadrat wird beim Zurückdrehen verzogen, der zweite Arm
      // dreht starr (Prüfung 15.11.2026, Trapez-Blockrand 80,5°/99,5°: mit der Reserve fanden die 1-Zi-Felder von 4,9–5,5 m beider
      // Arme keinen Grundriss, die Ecken fielen auf die freie Suche). Die Regelprüfung nach dem Zurückdrehen (skewAcceptor) bleibt.
      const k = pi === 0 ? skewRoomMinScale(lg.bends) : 1;
      const input = k > 1 ? { ...a.input, options: { ...(a.input.options ?? {}), skewRoomMinScale: k } } : a.input;
      parts.push({ ...a, input, skew: lg.bends.map((bd) => ({ ...bd, profile })) });
    }
    return { ok: true, parts, split: false, ...(lg.bends.length ? { skewed: true } : {}) };
  }
  if (project.splitCorners !== 'all') {
    const r = rectifyBends(block);
    if (r) {
      const rect0: BlockGeometry = block.teilung ? { ...r.block, teilung: rectifyTeilung(block.teilung, block, r.bends) } : r.block;
      // Lärmseite (sideTags) nicht in schiefen Ecken: mit ihr verwarf das Zurückdrehen in der Eck-Matrix 14.11.2026 alle Kandidaten
      // dreier 84°-Ecken, die ohne sie planten
      const { sideTags: _noise, ...rect } = rect0;
      void _noise;
      const a = blockToGenInput(rect, project);
      if (a.ok) {
        // Profil-Eingaben mitgeben: die Regelprüfung nach dem Zurückdrehen holt ihre Schwellen aus demselben Profil wie der Generator
        const i = a.input;
        const profile: Record<string, unknown> = { state: i.state, funding: i.funding, mode: i.mode };
        for (const k of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations'] as const) if (i[k] !== undefined) profile[k] = i[k];
        // spitzes Gelenk: Reserve auf die Mindestmaße der Räume (sie schrumpfen beim Zurückdrehen), siehe skewRoomMinScale
        const k = skewRoomMinScale(r.bends);
        const input = k > 1 ? { ...a.input, options: { ...(a.input.options ?? {}), skewRoomMinScale: k } } : a.input;
        return { ok: true, parts: [{ ...a, input, skew: r.bends.map((b) => ({ ...b, profile })) }], split: false, skewed: true };
      }
    }
  }
  const pieces = splitObliqueCorners(block, project.splitCorners === 'all');
  const parts: Extract<AdapterResult, { ok: true }>[] = [];
  for (const b of pieces) {
    const a = blockToGenInput(b, project);
    if (!a.ok) return a;
    parts.push(a);
  }
  if (!parts.length) return { ok: false, reason_de: 'Teilstücke zu kurz' };
  // geteilt auch dann, wenn ein kurzes Reststück an einem schiefen Knick weggelassen wurde
  const changed = pieces.length > 1 || pieces[0] !== block;
  return { ok: true, parts, split: changed };
}
