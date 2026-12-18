/**
 * Öffentliches Ergebnisformat für den Browser (FloorPlanDTO). Enthält nur, was die Oberfläche zeichnet und anzeigt:
 * Geometrie (gebäudelokale Meter, wie meshDatas), Raumtypen, Flächen, Kennzahlen und Prüfbefunde.
 *
 * Bewusst NICHT enthalten (Schutz des Verfahrens): trace, decisionPath, Score-Terme und Gewichte, Muster- (außer eigenen und
 * allgemeinen Bibliotheksmustern, FloorPlanUnitDTO.pattern) und Instanz-IDs, Ableitungs-IDs, Graphen, Kandidaten, Prüf-Provenienz und interne Regel-IDs.
 */
import type { Finding, GenResult, Polygon, Rect, RoomType, UnitTypeKey, Variant, Vec2, Wall, WallKind } from '@/model';
import { buildDrawModel, roomLabel, withNormDoors } from '@/export';
import { clipUnion, toPlanPoint } from '@/geom';
import { liftDoorOf, liftDoorSpan } from '@/gen/detail/liftDoor';
import { planToBuilding, type BlockFrame, type PtM } from './adapter';
import { buildModel, prefixModel, type FloorPlanModelDTO } from './model';
import { hochhausGroundFloor, type GroundDoorKind, type GroundRoomKind } from '@/gen/floor/hochhausEG';
import { hochhausRoof, type RoofItemKind } from '@/gen/floor/hochhausDach';

export const FLOORPLAN_DTO_SCHEMA = 'plotra-floorplan/1' as const;

/** Grobe Qualitätsstufe statt genauer Bewertung (Schutz des Verfahrens: aus genauen Zahlen ließen sich Gewichte zurückrechnen). */
export type FloorPlanGrade = 'A' | 'B' | 'C';
/** Schwellen der Gesamtbewertung S (0…1) für die Stufen; Startwerte, zu eichen. */
export const GRADE_A_MIN = 0.7;
export const GRADE_B_MIN = 0.5;
/** Kennung des Hinweises bei Varianten, die sich nach dem Zurückdrehen einer schiefen Ecke nicht regelsicher platzieren lassen */
export const SKEW_UNSAFE = 'SKEW-UNSAFE';

export function gradeOf(s: number): FloorPlanGrade {
  return s >= GRADE_A_MIN ? 'A' : s >= GRADE_B_MIN ? 'B' : 'C';
}
const GRADE_ORDER: readonly FloorPlanGrade[] = ['A', 'B', 'C'];
/** schlechteste Stufe einer Liste (leere Liste: 'C') */
export function worstGrade(gs: readonly FloorPlanGrade[]): FloorPlanGrade {
  return gs.length ? GRADE_ORDER[Math.max(...gs.map((g) => GRADE_ORDER.indexOf(g)))]! : 'C';
}

/** Stufe des Ausgleichs einer schiefen Ecke (siehe FloorPlanVariantDTO.skewStage) */
export type SkewStage = 1 | 2 | 3 | 4;
/** Reihenfolge der Stufen von streng nach Übergang (4 = Bauteilmodell liegt zwischen 2 und 3) */
export const SKEW_STAGE_ORDER: readonly SkewStage[] = [1, 2, 4, 3];
export interface FloorPlanRoomDTO { type: RoomType; label: string; areaM2: number; polygon: PtM[] }
export interface FloorPlanUnitDTO {
  index: number;
  unitType: UnitTypeKey;
  woflvM2: number;
  persons: number;
  polygon: PtM[];
  rooms: FloorPlanRoomDTO[];
  /** Muster der Wohnung (Bibliothek, 'GENERIC:…' für die Zonenplanung): das Staffelgeschoss plant mit dem Muster der Wohnung darunter */
  patternId?: string;
  freisitze: { kind: 'loggia' | 'balcony'; polygon: PtM[]; areaM2: number; /** von Hand schräg gestellte Loggia (Editor, planBalcony skew): Winkel gewollt, keine Prüfung auf rechte Winkel */ slanted?: true }[];
  /**
   * Herkunft (Dok. 131 Stufe 4): Kennung des Bibliotheksmusters, aus dem die Wohnung entstand – nur eigene und allgemeine Muster
   * (MU-, PLOTRA-, KI-), die der Nutzer ohnehin kennt; eingebaute Muster bleiben verborgen (Schutz des Verfahrens). Ab DTO 72.
   */
  pattern?: string;
}
/** Kennungen, die als Herkunft ins DTO dürfen (Bibliotheksmuster des Nutzers bzw. allgemeine Muster) */
const VISIBLE_PATTERN = /^(MU-|PLOTRA-|KI-)/;
/** Herkunft einer Wohnung für das DTO (undefined: eingebautes Muster oder Rückfall) */
export function visiblePatternId(id: string | undefined): string | undefined {
  return id && VISIBLE_PATTERN.test(id) ? id : undefined;
}
export interface FloorPlanOpeningDTO { a: PtM; b: PtM }
export interface FloorPlanDoorDTO extends FloorPlanOpeningDTO { kind: 'entrance' | 'interior' | 'freisitz'; swing: 'in' | 'out' | 'sliding'; hinge: 'a' | 'b' }
export interface FloorPlanWindowDTO extends FloorPlanOpeningDTO { sillM: number; heightM: number; frenchDoor: boolean }
/**
 * Zeichnung (aus dem Zeichenmodell des Generators, ohne Beschriftung): Wände mit Aussparungen für Türen/Fenster,
 * Fenster, Türen mit Aufschlag zur richtigen Seite, Treppe mit Stufen und Podest, Aufzug, Möblierung. Bögen sind in
 * Linienzüge aufgelöst. Schächte werden nicht gezeichnet (Lagehinweis, Nutzer 11.11.2026).
 */
/** 'escape' (Rettungsweg im Hochhauskern), 'gap' (Türöffnung in einer Kernwand), 'shaft' und 'label' (Kernbeschriftung): Dok. 81 Phase B */
export type FloorPlanDrawStyle = 'wallOuter' | 'wallParty' | 'wallCore' | 'wallInner' | 'window' | 'door' | 'doorSwing' | 'core' | 'furniture' | 'escape' | 'gap' | 'coreBase' | 'shaft' | 'label';
export interface FloorPlanDrawDTO {
  s: FloorPlanDrawStyle;
  /** 'text': Beschriftung im Kern (`t`, ein Punkt in `p`) */
  k: 'poly' | 'line' | 'text';
  t?: string;
  p: PtM[];
  /** Bauteil des Modells (Dok. 53 E2: Wand – nur Füllflächen –, Tür, Fenster, Möbel), falls das Element zu einem gehört */
  e?: string;
  /** 'vorsatz': Vorsatzschale – Keil eines Nebenraums an einer schiefen Ecke, als Wandfläche gezeichnet (Dok. 53 E1) */
  art?: 'vorsatz';
}
export interface FloorPlanFindingDTO { severity: 'hard' | 'warning'; category: string; title: string; message: string; refs: string[] }

export interface FloorPlanVariantDTO {
  /** stabiler Schlüssel der Variante (Auswahl, Cache) */
  key: string;
  rank: number;
  /** nicht reproduzierbar (Sicherheitsbremse) */
  aborted: boolean;
  outline: PtM[];
  units: FloorPlanUnitDTO[];
  walls: { a: PtM; b: PtM; thicknessM: number; kind: WallKind }[];
  doors: FloorPlanDoorDTO[];
  windows: FloorPlanWindowDTO[];
  cores: { stair: PtM[]; landing: PtM[]; lift?: PtM[] }[];
  shafts: PtM[][];
  circulation: { kind: 'GALLERY' | 'CORRIDOR' | 'LANDING'; polygon: PtM[] }[];
  drawing: FloorPlanDrawDTO[];
  metrics: { bgfM2: number; wohnflaecheM2: number; effizienz: number; wohnungen: number; mix: Partial<Record<UnitTypeKey, number>> };
  /** grobe Qualitätsstufe (ohne Zahl und ohne Aufschlüsselung) */
  grade: FloorPlanGrade;
  findings: FloorPlanFindingDTO[];
  conform: boolean;
  /**
   * Ausgleich einer schiefen Ecke (Dok. 53 E1/E3): 1 = Nebenräume rechtwinklig, 2 = Diele/Flur trapezförmig, 4 = Bauteilmodell (E3,
   * skewModel: Wände je Lage gedreht, Gelenk gleitet längs der Fassaden, Zeichnung aus dem Modell; versucht zwischen 2 und 3),
   * 3 = Übergang (Rückdrehen wie vor E1, Wände/Türen können verzogen sein). Reihenfolge der Versuche 1 → 2 → 4 → 3. Fehlt ohne
   * schiefe Ecke.
   */
  skewStage?: SkewStage;
  /**
   * Bauteilmodell (Dok. 53 E2), je Teilstück ein Eintrag (combinePlans: IDs mit Präfix „<Teilstück>.“). Ältere Ergebnisse
   * (Cache) ohne.
   */
  model?: FloorPlanModelDTO[];
  /**
   * Dok. 81 Phase B: Hochhausregeln dieses Grundrisses mit Ergebnis und Messwert (alle Befunde HH-* und LBO-HOCHHAUS, auch die
   * bestandenen), für das Berichtsblatt „Hochhaus“. Fehlt unter der Hochhausgrenze.
   */
  hochhaus?: FloorPlanHochhausDTO;
}

export interface FloorPlanHochhausCheckDTO {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'notCheckable';
  /** 'hard' | 'warning' | 'info' (Katalog) */
  severity: string;
  message: string;
  measured?: number | string;
  required?: number | string;
  unit?: string;
}
export interface FloorPlanHochhausDTO {
  /** Höhenstufe ('bis30' | 'bis60' | 'ueber60'), gewählter Brandschutzweg, gebaut im Generator */
  tier: string;
  route: string | null;
  built: boolean;
  /** Fußboden des obersten Geschosses über Gelände, m */
  topFloorM: number;
  /** Kernart des Hochhauskerns (z. B. K2-F2) */
  core: string | null;
  checks: FloorPlanHochhausCheckDTO[];
  /** Dok. 81 Phase F: Erdgeschoss aus dem Regelgeschoss (Eingangszone am Hochhauskern); fehlt ohne gebauten Hochhauskern */
  groundFloor?: FloorPlanGroundFloorDTO;
  /** Dok. 81 Phase F: Dach über den Hochhauskernen (Aufbauten mit Rauchableitung); fehlt ohne gebauten Hochhauskern */
  roof?: FloorPlanRoofDTO;
}

/** Dach des Hochhauses: Aufbauten (Treppenraum, Fahrschächte, Installationsschächte), Höhen über Gelände in m */
export interface FloorPlanRoofDTO {
  items: { kind: RoofItemKind; label: string; areaM2: number; heightM: number; ventM2: number; polygon: PtM[] }[];
  roofTopM: number;
  topM: number;
}

/** Erdgeschoss des Hochhauses: Wohnungen (Index wie `units[].index`), die der Eingangszone weichen, deren Räume und Türen */
export interface FloorPlanGroundFloorDTO {
  units: number[];
  rooms: { kind: GroundRoomKind; label: string; areaM2: number; polygon: PtM[] }[];
  doors: { kind: GroundDoorKind; a: PtM; b: PtM }[];
  stairExits: ('fassade' | 'gang' | 'ausgang' | 'keiner')[];
}

export interface FloorPlanDTO {
  schema: typeof FLOORPLAN_DTO_SCHEMA;
  buildingId: string;
  blockIndex: number;
  variants: FloorPlanVariantDTO[];
  /** Hinweis, warum keine Variante entstand (Vorprüfung), sonst null */
  notice_de: string | null;
  attribution: string | null;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

function mapper(v: Variant, frame: BlockFrame): (p: Vec2) => PtM {
  const { frameRotationDeg: rot, frameOrigin: origin } = v.floor;
  const identity = rot === 0 && origin.x === 0 && origin.y === 0;
  return (p) => planToBuilding(identity ? p : toPlanPoint(p, rot, origin), frame);
}

const rectPts = (r: Rect): Vec2[] => [
  { x: r.x0, y: r.y0 },
  { x: r.x1, y: r.y0 },
  { x: r.x1, y: r.y1 },
  { x: r.x0, y: r.y1 },
];

function opening(w: Wall | undefined, c: Vec2, width: number, tf: (p: Vec2) => PtM): FloorPlanOpeningDTO | null {
  if (!w) return null;
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const l = Math.hypot(dx, dy);
  if (l < 1) return null;
  const ux = dx / l;
  const uy = dy / l;
  const h = width / 2;
  return { a: tf({ x: c.x - ux * h, y: c.y - uy * h }), b: tf({ x: c.x + ux * h, y: c.y + uy * h }) };
}

function finding(f: Finding, severity: 'hard' | 'warning'): FloorPlanFindingDTO {
  return { severity, category: f.category, title: f.title_de, message: f.message_de, refs: [...f.refs] };
}

const DRAW_STYLES = new Set<string>(['wallOuter', 'wallParty', 'wallCore', 'wallInner', 'window', 'door', 'doorSwing', 'core', 'furniture', 'escape', 'gap', 'coreBase', 'shaft', 'label']);

/** Bogen (mm, Grad gegen den Uhrzeigersinn) → Punkte, ≈ 10° je Segment */
function arcPoints(c: Vec2, r: number, a0: number, a1: number): Vec2[] {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += 360;
  const n = Math.max(2, Math.ceil(sweep / 10));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (sweep * i) / n) * Math.PI) / 180;
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  }
  return out;
}

/** Wandstärke im Hochhauskern (Kernplan Dok. 79: tragende Wände 25 cm zwischen Treppenraum, Schächten und Vorräumen) */
const HH_CORE_WALL = 250;
/** Restfläche im Kernblock (zusammenhängend) schmaler als das: Wand, sonst umschlossener Schacht */
const HH_VOID_MIN = 400;

/**
 * Nutzer 29.11.2026 (Hochhauskern: „die Tür des Aufzugs wird nicht dargestellt, der Feuerwehraufzug ist um eine Wandstärke verschoben,
 * die Fläche dazwischen ist teils toter Schacht mit Wand, teils ohne – vereinheitlichen“): Innenwände des Hochhauskerns aus seinem Plan.
 * Räume des Kerns sind lichte Rechtecke (Treppenraum, Feuerwehraufzug, zweiter Aufzug, Vorräume, Technik, Schächte); jede Fläche im
 * Rechteck um sie, die höchstens eine Wandstärke von einem Raum entfernt liegt, ist Wand (ohne die Türöffnungen), was weiter weg liegt,
 * ist ein umschlossener Schacht. Kerne mit offenem Gang (Weg A) zeichnen ihre Wände wie bisher.
 */
export function hhCoreWalls(core: Variant['floor']['cores'][number]): { r: Rect; shaft: boolean }[] {
  const hh = core.hochhaus;
  if (!hh) return [];
  const meta = core.placement.baustein.hochhaus;
  if (meta?.lobbies.some((l) => l.open || l.passage || l.recessed)) return [];
  const ok = (r: Rect | undefined | null): r is Rect => !!r && r.x1 > r.x0 && r.y1 > r.y0;
  const rooms = [core.stairRect, core.liftRect, hh.lift2, ...hh.lobbies, ...hh.technik, ...core.shafts].filter(ok);
  if (rooms.length < 2) return [];
  const box: Rect = { x0: Math.min(...rooms.map((r) => r.x0)), y0: Math.min(...rooms.map((r) => r.y0)), x1: Math.max(...rooms.map((r) => r.x1)), y1: Math.max(...rooms.map((r) => r.y1)) };
  const W = HH_CORE_WALL;
  const gaps: Rect[] = hh.doors.map((d) => {
    const horiz = d.seg.a.y === d.seg.b.y;
    const lo = horiz ? Math.min(d.seg.a.x, d.seg.b.x) : Math.min(d.seg.a.y, d.seg.b.y);
    const hi = horiz ? Math.max(d.seg.a.x, d.seg.b.x) : Math.max(d.seg.a.y, d.seg.b.y);
    const ax = horiz ? d.seg.a.y : d.seg.a.x;
    return horiz ? { x0: lo, y0: ax - W / 2 - 10, x1: hi, y1: ax + W / 2 + 10 } : { x0: ax - W / 2 - 10, y0: lo, x1: ax + W / 2 + 10, y1: hi };
  });
  const clampX = (x: number) => Math.min(box.x1, Math.max(box.x0, x));
  const clampY = (y: number) => Math.min(box.y1, Math.max(box.y0, y));
  const xs = [...new Set([...rooms, ...gaps].flatMap((r) => [r.x0, r.x1, r.x0 - W, r.x1 + W]).map(clampX))].sort((a, b) => a - b);
  const ys = [...new Set([...rooms, ...gaps].flatMap((r) => [r.y0, r.y1, r.y0 - W, r.y1 + W]).map(clampY))].sort((a, b) => a - b);
  const inside = (r: Rect, x: number, y: number, e = 0) => x > r.x0 - e && x < r.x1 + e && y > r.y0 - e && y < r.y1 + e;
  // Zellen: 0 Raum/Öffnung, 1 Wand, 2 Restfläche
  const cell: number[][] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const row: number[] = [];
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i]! + xs[i + 1]!) / 2, cy = (ys[j]! + ys[j + 1]!) / 2;
      if (xs[i + 1]! - xs[i]! < 1 || ys[j + 1]! - ys[j]! < 1 || rooms.some((r) => inside(r, cx, cy)) || gaps.some((g) => inside(g, cx, cy))) row.push(0);
      else row.push(rooms.some((r) => inside(r, cx, cy, W + 1)) ? 1 : 2);
    }
    cell.push(row);
  }
  // Restflächen als zusammenhängende Gebiete: schmaler als ein Schacht (Fugen, Reste neben einer Wand) werden Wand
  const seen = cell.map((row) => row.map(() => false));
  for (let j0 = 0; j0 < cell.length; j0++) for (let i0 = 0; i0 < cell[j0]!.length; i0++) {
    if (cell[j0]![i0] !== 2 || seen[j0]![i0]) continue;
    const region: [number, number][] = [];
    const stack: [number, number][] = [[j0, i0]];
    seen[j0]![i0] = true;
    while (stack.length) {
      const [j, i] = stack.pop()!;
      region.push([j, i]);
      for (const [dj, di] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nj = j + dj, ni = i + di;
        if (nj < 0 || ni < 0 || nj >= cell.length || ni >= cell[nj]!.length || seen[nj]![ni] || cell[nj]![ni] !== 2) continue;
        seen[nj]![ni] = true;
        stack.push([nj, ni]);
      }
    }
    const rx0 = Math.min(...region.map(([, i]) => xs[i]!)), rx1 = Math.max(...region.map(([, i]) => xs[i + 1]!));
    const ry0 = Math.min(...region.map(([j]) => ys[j]!)), ry1 = Math.max(...region.map(([j]) => ys[j + 1]!));
    if (Math.min(rx1 - rx0, ry1 - ry0) < HH_VOID_MIN) for (const [j, i] of region) cell[j]![i] = 1;
  }
  // je Zeile zusammenhängende Läufe, dann gleiche Läufe benachbarter Zeilen zusammenfassen
  const out: { r: Rect; shaft: boolean }[] = [];
  const open = new Map<string, Rect>();
  for (let j = 0; j < cell.length; j++) {
    const runs = new Map<string, Rect>();
    let i = 0;
    while (i < cell[j]!.length) {
      const k = cell[j]![i]!;
      let e = i;
      while (e + 1 < cell[j]!.length && cell[j]![e + 1] === k) e++;
      if (k) runs.set(`${k}|${xs[i]}|${xs[e + 1]}`, { x0: xs[i]!, y0: ys[j]!, x1: xs[e + 1]!, y1: ys[j + 1]! });
      i = e + 1;
    }
    for (const [key, r] of open) {
      const nx = runs.get(key);
      if (nx) { nx.y0 = r.y0; continue; }
      out.push({ r, shaft: key.startsWith('2|') });
    }
    open.clear();
    for (const [key, r] of runs) open.set(key, r);
  }
  for (const [key, r] of open) out.push({ r, shaft: key.startsWith('2|') });
  return out;
}

/**
 * Zeichnung einer Variante in gebäudelokalen Metern. Terrassen-/Balkontüren (kind 'freisitz') ohne Aufschlag: sie
 * erscheinen wie ein bodentiefes Fenster (Nutzer 11.11.2026: Aufschläge dort unnötig und viel zu groß).
 */
function drawingOf(v: Variant, frame: BlockFrame, ids?: ReadonlyMap<string, string>): FloorPlanDrawDTO[] {
  const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: false });
  const tf = (p: Vec2): PtM => planToBuilding(p, frame);
  const freisitzDoors = new Set<string>();
  for (const u of v.floor.units) for (const d of u.doors) if (d.kind === 'freisitz') freisitzDoors.add(d.id);
  const out: FloorPlanDrawDTO[] = [];
  const coreIds = new Set(v.floor.cores.filter((c) => !!c.hochhaus).map((c) => c.id));
  // Nutzer 28.11.2026: der Installationsschacht jedes Kerns (hinter dem Aufzug) geht mit – Wohnungsschächte nicht
  const coreShaftIds = new Set(v.floor.cores.filter((c) => c.shafts.length > 0).map((c) => c.id));
  for (const p of dm.primitives) {
    if (!DRAW_STYLES.has(p.style)) continue;
    const s = p.style as FloorPlanDrawStyle;
    // Verweis auf das Bauteil (additiv; nur Elemente des Modells). Wände: nur die Füllflächen – die Konturlinien der vereinigten
    // Wände tragen keinen Verweis (DTO-Größe; zum Antippen genügt die Fläche)
    const el = (id: string | undefined): { e?: string } => {
      const e = id !== undefined && !(s.startsWith('wall') && p.kind !== 'polygon') ? ids?.get(id) : undefined;
      return e ? { e } : {};
    };
    if ((s === 'door' || s === 'doorSwing') && p.elementId && freisitzDoors.has(p.elementId)) continue;
    // Schächte und Beschriftung nur aus dem Hochhauskern (Wohnungsschächte und Raumnamen zeichnet die App selbst)
    const coreOf = p.elementId?.split(':').slice(0, 2).join(':');
    if ((s === 'shaft' || s === 'label') && !(coreOf && (coreIds.has(coreOf) || (s === 'shaft' && coreShaftIds.has(coreOf))))) continue;
    if (p.kind === 'text') {
      if (p.text && p.pts[0]) out.push({ s, k: 'text', p: [tf(p.pts[0])], t: p.text });
      continue;
    }
    if (p.kind === 'arc' && p.arc) out.push({ s, k: 'line', p: arcPoints(p.arc.center, p.arc.r, p.arc.startDeg, p.arc.endDeg).map(tf), ...el(p.elementId) });
    else if (p.kind === 'circle' && p.arc) out.push({ s, k: 'poly', p: arcPoints(p.arc.center, p.arc.r, 0, 360).slice(0, -1).map(tf), ...el(p.elementId) });
    else if (p.kind === 'polygon') out.push({ s, k: 'poly', p: p.pts.map(tf), ...el(p.elementId) });
    else if (p.kind === 'line' || p.kind === 'polyline') out.push({ s, k: 'line', p: p.pts.map(tf), ...el(p.elementId) });
  }
  // Aufzugsschacht mit tragenden Wänden (20 cm, innen im Schachtfeld des Kerns – ragt nicht in Podest oder Treppe;
  // Nutzer 11.11.2026)
  const rotP = v.floor.frameRotationDeg;
  const originP = v.floor.frameOrigin;
  const toPlan = (p: Vec2): Vec2 => (rotP === 0 && originP.x === 0 && originP.y === 0 ? p : toPlanPoint(p, rotP, originP));
  const LIFT_WALL = 200;
  for (const core of v.floor.cores) {
    if (core.placement.position === 'external') continue;
    // Hochhauskern: Feuerwehraufzug und zweiter Aufzug sind lichte Schachtmaße, ihre Wände zeichnet hhCoreWalls (sonst lag die 20-cm-Wand
    // innen im Schacht des Feuerwehraufzugs – um eine Wandstärke versetzt, ohne Tür; Nutzer 29.11.2026)
    if (core.hochhaus) {
      const qs = hhCoreWalls(core);
      for (const q of qs) out.push({ s: q.shaft ? 'shaft' : 'wallCore', k: 'poly', p: rectPts(q.r).map((p) => tf(toPlan(p))) });
      for (const q of qs.filter((x) => x.shaft)) {
        out.push({ s: 'core', k: 'line', p: [{ x: q.r.x0, y: q.r.y0 }, { x: q.r.x1, y: q.r.y1 }].map((p) => tf(toPlan(p))) });
        out.push({ s: 'core', k: 'line', p: [{ x: q.r.x0, y: q.r.y1 }, { x: q.r.x1, y: q.r.y0 }].map((p) => tf(toPlan(p))) });
      }
      continue;
    }
    const r = core.liftRect;
    if (!r || !(r.x1 > r.x0 && r.y1 > r.y0)) continue;
    if (r.x1 - r.x0 <= 3 * LIFT_WALL || r.y1 - r.y0 <= 3 * LIFT_WALL) continue;
    const i = { x0: r.x0 + LIFT_WALL, y0: r.y0 + LIFT_WALL, x1: r.x1 - LIFT_WALL, y1: r.y1 - LIFT_WALL };
    const quads: Rect[] = [
      { x0: r.x0, y0: r.y0, x1: r.x1, y1: i.y0 },
      { x0: r.x0, y0: i.y1, x1: r.x1, y1: r.y1 },
      { x0: r.x0, y0: i.y0, x1: i.x0, y1: i.y1 },
      { x0: i.x1, y0: i.y0, x1: r.x1, y1: i.y1 },
    ];
    // Aufzugstür 0,90 m zum Podest (Nutzer 26.11.2026): die Schachtwand auf dieser Seite hat eine Öffnung
    const ld = liftDoorOf(core);
    // läuft an einer Seite schon eine Wand des Geschosses (Kern-, Trenn-, Außenwand) längs der Schachtkante, ist sie die Schachtwand –
    // die eigene 20-cm-Wand daneben entfällt (Nutzer 27.11.2026: sonst lag sie halb neben der Kernwand, zusammen 1,5-mal so dick)
    const allWalls = [...v.floor.walls, ...v.floor.units.flatMap((u) => u.walls)].filter((w) => w.kind !== 'inner' && w.kind !== 'shaft');
    const covered = (side: 'S' | 'N' | 'W' | 'E'): boolean => {
      const horiz = side === 'S' || side === 'N';
      const edge = side === 'S' ? r.y0 : side === 'N' ? r.y1 : side === 'W' ? r.x0 : r.x1;
      const lo = horiz ? r.x0 : r.y0, hi = horiz ? r.x1 : r.y1;
      return allWalls.some((w) => {
        if (horiz ? w.a.y !== w.b.y : w.a.x !== w.b.x) return false;
        const ax = horiz ? w.a.y : w.a.x;
        if (Math.abs(ax - edge) > w.thickness / 2 + 30) return false;
        const a = horiz ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y), b = horiz ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
        return Math.min(hi, b) - Math.max(lo, a) >= 0.5 * (hi - lo);
      });
    };
    const pieces: Rect[] = [];
    for (const [k, q] of quads.entries()) {
      const side = (['S', 'N', 'W', 'E'] as const)[k]!;
      if ((!ld || ld.side !== side) && covered(side)) continue;
      if (!ld || ld.side !== side) { pieces.push(q); continue; }
      const [a, b] = liftDoorSpan(ld);
      if (side === 'S' || side === 'N') { pieces.push({ ...q, x1: a }, { ...q, x0: b }); }
      else { pieces.push({ ...q, y1: a }, { ...q, y0: b }); }
    }
    for (const q of pieces) if (q.x1 - q.x0 > 1 && q.y1 - q.y0 > 1) out.push({ s: 'wallCore', k: 'poly', p: rectPts(q).map((p) => tf(toPlan(p))) });
    // Schächte des Kerns neben dem Aufzug abgetrennt (Nutzer 16.12.2026: „die Schächte neben den Aufzügen in allen Treppenhausmustern
    // abtrennen. Die Zweispänner z.B. haben hier keine Wände“): jede Seite ohne Wand des Geschosses und ohne Aufzugswand (Seite am
    // Aufzugsschacht) bekommt eine Schachtwand innen im Schachtfeld
    for (const sh of core.shafts) {
      if (!(sh.x1 - sh.x0 > 2 * LIFT_WALL && sh.y1 - sh.y0 > 2 * LIFT_WALL)) continue;
      const nearLift = Math.min(sh.x1, r.x1) - Math.max(sh.x0, r.x0) > -50 && Math.min(sh.y1, r.y1) - Math.max(sh.y0, r.y0) > -50;
      if (!nearLift) continue;
      const onLift = (side: 'S' | 'N' | 'W' | 'E'): boolean => {
        const horiz = side === 'S' || side === 'N';
        const edge = side === 'S' ? sh.y0 : side === 'N' ? sh.y1 : side === 'W' ? sh.x0 : sh.x1;
        const liftEdges = horiz ? [r.y0, r.y1] : [r.x0, r.x1];
        const lo = horiz ? sh.x0 : sh.y0, hi = horiz ? sh.x1 : sh.y1, la = horiz ? r.x0 : r.y0, lb = horiz ? r.x1 : r.y1;
        return liftEdges.some((e) => Math.abs(e - edge) <= 50) && Math.min(hi, lb) - Math.max(lo, la) >= 0.5 * (hi - lo);
      };
      const coveredSh = (side: 'S' | 'N' | 'W' | 'E'): boolean => {
        const horiz = side === 'S' || side === 'N';
        const edge = side === 'S' ? sh.y0 : side === 'N' ? sh.y1 : side === 'W' ? sh.x0 : sh.x1;
        const lo = horiz ? sh.x0 : sh.y0, hi = horiz ? sh.x1 : sh.y1;
        return allWalls.some((w) => {
          if (horiz ? w.a.y !== w.b.y : w.a.x !== w.b.x) return false;
          const ax = horiz ? w.a.y : w.a.x;
          if (Math.abs(ax - edge) > w.thickness / 2 + 30) return false;
          const a = horiz ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y), b = horiz ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
          return Math.min(hi, b) - Math.max(lo, a) >= 0.9 * (hi - lo);
        });
      };
      const sq: Record<'S' | 'N' | 'W' | 'E', Rect> = {
        S: { x0: sh.x0, y0: sh.y0, x1: sh.x1, y1: sh.y0 + LIFT_WALL },
        N: { x0: sh.x0, y0: sh.y1 - LIFT_WALL, x1: sh.x1, y1: sh.y1 },
        W: { x0: sh.x0, y0: sh.y0, x1: sh.x0 + LIFT_WALL, y1: sh.y1 },
        E: { x0: sh.x1 - LIFT_WALL, y0: sh.y0, x1: sh.x1, y1: sh.y1 },
      };
      for (const side of ['S', 'N', 'W', 'E'] as const) {
        if (onLift(side) || coveredSh(side)) continue;
        out.push({ s: 'wallCore', k: 'poly', p: rectPts(sq[side]).map((p) => tf(toPlan(p))) });
      }
    }
  }
  // Freisitz-Türen als Fensterzeichen: Glaslinie in der Wandachse und beide Wandkanten
  const walls = new Map<string, Wall>();
  for (const w of v.floor.walls) walls.set(w.id, w);
  for (const u of v.floor.units) for (const w of u.walls) walls.set(w.id, w);
  const rot = v.floor.frameRotationDeg;
  const origin = v.floor.frameOrigin;
  const plan = (p: Vec2): Vec2 => (rot === 0 && origin.x === 0 && origin.y === 0 ? p : toPlanPoint(p, rot, origin));
  for (const u of v.floor.units) {
    for (const d of u.doors) {
      if (d.kind !== 'freisitz') continue;
      const w = walls.get(d.wallId);
      if (!w) continue;
      const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (l < 1) continue;
      const ux = (w.b.x - w.a.x) / l, uy = (w.b.y - w.a.y) / l;
      const h = d.roughWidth / 2, e = w.thickness / 2;
      for (const off of [-e, 0, e]) {
        const a = { x: d.center.x - ux * h - uy * off, y: d.center.y - uy * h + ux * off };
        const b = { x: d.center.x + ux * h - uy * off, y: d.center.y + uy * h + ux * off };
        const e = ids?.get(d.id);
        out.push({ s: 'window', k: 'line', p: [tf(plan(a)), tf(plan(b))], ...(e ? { e } : {}) });
      }
    }
  }
  return out;
}

export function variantToDTO(v0: Variant, frame: BlockFrame, hh?: GenResult['precheck']['hochhaus']): FloorPlanVariantDTO {
  // Türen der Sanitärräume normgerecht (VDI 6000-1 9.2, export/furnish normDoors): Türliste, Zeichnung und Bauteilmodell gleich
  const v = withNormDoors(v0);
  const tf = mapper(v, frame);
  const poly = (p: Polygon): PtM[] => p.outer.map(tf);
  const floor = v.floor;
  const built = buildModel(v, tf);
  const walls = new Map<string, Wall>();
  for (const w of floor.walls) walls.set(w.id, w);
  for (const u of floor.units) for (const w of u.walls) walls.set(w.id, w);

  const doors: FloorPlanDoorDTO[] = [];
  const windows: FloorPlanWindowDTO[] = [];
  for (const u of floor.units) {
    for (const d of u.doors) {
      const o = opening(walls.get(d.wallId), d.center, d.roughWidth, tf);
      if (o) doors.push({ ...o, kind: d.kind, swing: d.swing, hinge: d.hinge });
    }
    for (const w of u.windows) {
      const o = opening(walls.get(w.wallId), w.center, w.roughWidth, tf);
      if (o) windows.push({ ...o, sillM: w.sill / 1000, heightM: w.roughHeight / 1000, frenchDoor: w.isFrenchDoor });
    }
  }
  for (const d of floor.circulationDoors ?? []) {
    const o = opening(walls.get(d.wallId), d.center, d.roughWidth, tf);
    if (o) doors.push({ ...o, kind: d.kind, swing: d.swing, hinge: d.hinge });
  }

  return {
    key: v.resultHash,
    rank: v.rank,
    aborted: v.flags.aborted,
    outline: poly(floor.outline),
    units: floor.units.map((u, i) => ({
      index: i + 1,
      unitType: u.unitType,
      woflvM2: r2(u.metrics.woflv),
      persons: u.persons,
      polygon: poly(u.polygon),
      rooms: mergeCirculation(u.rooms.filter((r) => r.type !== 'SCHACHT')).map((r) => ({ type: r.type, label: roomLabel(r).split('\n')[0]!, areaM2: r2(r.areaNet), polygon: poly(r.polygonNet) })),
      ...(u.patternId ? { patternId: u.patternId } : {}),
      freisitze: u.freisitz.map((f) => ({ kind: f.kind, polygon: rectPts(f.rect).map(tf), areaM2: r2(f.areaWoFlV) })),
      ...(visiblePatternId(u.patternId) ? { pattern: u.patternId } : {}),
    })),
    walls: [...walls.values()].map((w) => ({ a: tf(w.a), b: tf(w.b), thicknessM: w.thickness / 1000, kind: w.kind })),
    doors,
    windows,
    // externer Kern (Dok. 70, Knotenmodul): gehört zum Nachbarstück (Keil) und steht in dessen Plan
    cores: floor.cores.filter((c) => c.placement.position !== 'external').map((c) => ({
      stair: rectPts(c.stairRect).map(tf),
      landing: rectPts(c.landing).map(tf),
      ...(c.liftRect ? { lift: rectPts(c.liftRect).map(tf) } : {}),
    })),
    shafts: floor.shafts.map((s) => rectPts(s.rect).map(tf)),
    circulation: floor.circulation.filter((c) => floor.cores.find((k) => k.id === c.coreId)?.placement.position !== 'external').map((c) => ({ kind: c.kind, polygon: rectPts(c.rect).map(tf) })),
    drawing: drawingOf(v, frame, built.ids),
    metrics: {
      bgfM2: r2(v.metrics.bgf),
      wohnflaecheM2: r2(v.metrics.wfTotal),
      effizienz: r2(v.metrics.eff),
      wohnungen: v.metrics.totalUnits,
      mix: { ...v.metrics.mixCounts },
    },
    grade: gradeOf(v.score.S),
    findings: [...v.report.hard.map((f) => finding(f, 'hard')), ...v.report.warnings.map((f) => finding(f, 'warning'))],
    conform: v.report.hard.length === 0,
    model: [built.model],
    ...(hh ? { hochhaus: hochhausOf(v, hh, tf) } : {}),
  };
}

/** Hochhausregeln eines Grundrisses (bestandene und nicht bestandene), je Regel in der Reihenfolge des Berichts */
function hochhausOf(v: Variant, hh: NonNullable<GenResult['precheck']['hochhaus']>, tf: (p: Vec2) => PtM): FloorPlanHochhausDTO {
  const all = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable]
    .filter((f) => f.ruleId.startsWith('HH-') || f.ruleId === 'LBO-HOCHHAUS');
  const core = v.floor.cores.map((c) => c.placement.baustein.hochhaus?.variant).find((x) => !!x) ?? null;
  const eg = hh.built ? hochhausGroundFloor(v.floor) : null;
  const roof = hh.built ? hochhausRoof(v.floor, { route: hh.route, topFFL: hh.topFFL, storeyHeight: hh.storeyHeight ?? 3000 }) : null;
  const extra = [...(eg?.checks ?? []), ...(roof?.checks ?? [])];
  return {
    tier: hh.tier,
    route: hh.route,
    built: hh.built,
    topFloorM: Math.round(hh.topFFL / 10) / 100,
    core,
    checks: [...all.map((f): FloorPlanHochhausCheckDTO => ({
      id: f.ruleId,
      title: f.title_de || f.ruleId,
      status: f.status === 'pass' ? 'pass' : f.status === 'notCheckable' ? 'notCheckable' : 'fail',
      severity: f.severity,
      message: f.message_de,
      ...(f.measured !== undefined ? { measured: f.measured } : {}),
      ...(f.required !== undefined ? { required: f.required } : {}),
      ...(f.unit ? { unit: f.unit } : {}),
    })),
      ...extra.map((c): FloorPlanHochhausCheckDTO => ({ id: c.id, title: c.title_de, status: c.status, severity: c.severity, message: c.message_de, ...(c.measured !== undefined ? { measured: c.measured } : {}), ...(c.unit ? { unit: c.unit } : {}) })),
    ],
    ...(eg ? {
      groundFloor: {
        units: eg.unitIds.map((id) => v.floor.units.findIndex((u) => u.id === id) + 1).filter((i) => i > 0),
        rooms: eg.rooms.map((r) => ({ kind: r.kind, label: GROUND_LABEL[r.kind], areaM2: r2(r.area), polygon: r.outline.map(tf) })),
        doors: eg.doors.map((d) => ({ kind: d.kind, a: tf(d.seg.a), b: tf(d.seg.b) })),
        stairExits: eg.stairExits,
      },
    } : {}),
    ...(roof ? {
      roof: {
        items: roof.items.map((x) => ({ kind: x.kind, label: x.label_de, areaM2: x.area, heightM: r2(x.height / 1000), ventM2: x.vent, polygon: x.outline.map(tf) })),
        roofTopM: r2(roof.roofTop / 1000),
        topM: r2(roof.top / 1000),
      },
    } : {}),
  };
}

const GROUND_LABEL: Record<GroundRoomKind, string> = { foyer: 'Foyer', bmz: 'Brandmeldezentrale', muell: 'Müllraum', fahrrad: 'Fahrradraum', neben: 'Nebenraum', ausgang: 'Ausgang Treppenraum' };

export function resultToDTO(r: GenResult, frame: BlockFrame, ctx: { buildingId: string; blockIndex: number; attribution: string | null; maxVariants?: number }): FloorPlanDTO {
  const variants = r.variants.filter((v) => !v.flags.exploration).slice(0, ctx.maxVariants ?? 5).map((v) => variantToDTO(v, frame, r.precheck.hochhaus));
  // Dok. 41: ohne Variante zuerst die Wohnungen nennen, für die kein Grundriss gefunden wurde (statt freier Suche)
  const noPlan = [...new Set(r.rejections.filter((x) => x.ruleId === 'FIELD-NO-PLAN').map((x) => x.message_de))].sort();
  const ruleMsg = (id: string) => [...new Set(r.rejections.filter((x) => x.ruleId === id).map((x) => x.message_de))].sort().join('; ');
  const noCore = ruleMsg('ANCHOR-NO-CORE');
  const incompatible = ruleMsg('ANCHOR-INCOMPATIBLE');
  const skewMsg = ruleMsg('SKEW-UNSAFE');
  // Dok. 81 Phase A: Hochhaus ohne Skelett mit Hochhauskern – die Teilung ist keine Hochhausform (Mittelgang, Punkthaus mit Flurring)
  const hhNoCore = r.precheck.hochhaus?.built && !variants.length && r.rejections.some((x) => x.ruleId === 'HH-VORRAUM')
    ? 'Hochhaus: Diese Teilung trägt keinen Hochhauskern. Im Hochhaus plant PLOTRA einen Laubengang (9,5–12 m tief, ohne Sprinkler mit Kern am offenen Gang), einen Mittelgang (Abschnitt 28–34 m lang, 15–18,5 m tief) oder ein Punkthaus 24 × 24 m mit Flurring; Spänner sind gesperrt (Sicherheitstreppenraum mit Vorraum und Feuerwehraufzug nötig).'
    : '';
  const notice = variants.length
    ? null
    : (r.precheck.fatal.map((f) => f.message_de).join(' ') || hhNoCore || (noPlan.length ? `${noPlan.join('; ')}. Die Teilung an dieser Stelle anpassen (Wohnungstyp oder Feldbreite).` : noCore || incompatible || (skewMsg ? `${SKEW_UNSAFE}: Der Grundriss der leicht schiefen Ecke kann nicht regelsicher zurückgedreht werden. ${skewMsg} Die Ecke an dieser Stelle anpassen (Winkel oder Wohnungstyp).` : '') || 'Für diesen Baukörper wurde kein Grundriss gefunden.'));
  return { schema: FLOORPLAN_DTO_SCHEMA, buildingId: ctx.buildingId, blockIndex: ctx.blockIndex, variants, notice_de: notice, attribution: ctx.attribution };
}

/**
 * Erschließungsanteil eines Plans (Qualitätsmaß des Nutzers: Diele + Flur ≤ ~15 % der Wohnfläche): größter Anteil von Diele und Flur
 * an der Wohnfläche über die Wohnungen der ersten Variante; 0 ohne Variante. Der Server nimmt damit von mehreren Ersatzteilungen die
 * mit der kompaktesten Erschließung, statt der ersten, die einen Grundriss liefert (Ring 80 × 62 m, 96°: Diele 21 m² = 22 % in der
 * ersten Ersatzteilung, 16–17 % in den folgenden).
 */
export function planCirculationShare(plan: Pick<FloorPlanDTO, 'variants'>): number {
  const v = plan.variants[0];
  if (!v) return 0;
  let worst = 0;
  for (const u of v.units) {
    if (!(u.woflvM2 > 0)) continue;
    const circ = u.rooms.reduce((s, r) => s + (r.type === 'DIELE' || r.type === 'FLUR' ? r.areaM2 : 0), 0);
    worst = Math.max(worst, circ / u.woflvM2);
  }
  return Math.round(worst * 1000) / 1000;
}

/** Grenze des Erschließungsanteils je Wohnung (planCirculationShare), ab der der Server weitere Ersatzteilungen probiert */
export const CIRCULATION_SHARE_LIMIT = 0.15;

/**
 * Führt die (bereits platzierten) Pläne der Teilstücke eines Blocks zu einem Plan zusammen: Variante i = Variante i
 * jedes Teilstücks (fehlt sie, trägt das Teilstück nichts bei). Wohnungen werden fortlaufend nummeriert.
 */
export function combinePlans(plans: FloorPlanDTO[], ctx: { buildingId: string; blockIndex: number; attribution: string | null }): FloorPlanDTO {
  if (plans.length === 1) return { ...plans[0]!, buildingId: ctx.buildingId, blockIndex: ctx.blockIndex, attribution: ctx.attribution };
  const n = Math.max(0, ...plans.map((p) => p.variants.length));
  const variants: FloorPlanVariantDTO[] = [];
  for (let i = 0; i < n; i++) {
    const vs = plans.map((p) => p.variants[i]).filter((v): v is FloorPlanVariantDTO => !!v);
    if (!vs.length) continue;
    // Bauteilmodell: IDs je Teilstück mit Präfix, Wohnungen fortlaufend wie units[].index
    const model: FloorPlanModelDTO[] = [];
    const drawing: FloorPlanDrawDTO[] = [];
    let unitBase = 0;
    plans.forEach((p, k) => {
      const v = p.variants[i];
      if (!v) return;
      const base = unitBase;
      const pre = `${k + 1}.`;
      for (const md of v.model ?? []) model.push(prefixModel(md, pre, (u) => `u${base + Number(u.slice(1))}`));
      for (const d of v.drawing ?? []) drawing.push(d.e ? { ...d, e: pre + d.e } : d);
      unitBase += v.units.length;
    });
    let idx = 0;
    const mix: Partial<Record<UnitTypeKey, number>> = {};
    for (const v of vs) for (const [k, c] of Object.entries(v.metrics.mix)) mix[k as UnitTypeKey] = (mix[k as UnitTypeKey] ?? 0) + (c ?? 0);
    const bgf = vs.reduce((s, v) => s + v.metrics.bgfM2, 0);
    const wf = vs.reduce((s, v) => s + v.metrics.wohnflaecheM2, 0);
    variants.push({
      key: vs.map((v) => v.key).join('+'),
      rank: i + 1,
      aborted: vs.some((v) => v.aborted),
      outline: vs[0]!.outline,
      units: vs.flatMap((v) => v.units).map((u) => ({ ...u, index: ++idx })),
      walls: vs.flatMap((v) => v.walls),
      doors: vs.flatMap((v) => v.doors),
      windows: vs.flatMap((v) => v.windows),
      cores: vs.flatMap((v) => v.cores),
      shafts: vs.flatMap((v) => v.shafts),
      circulation: vs.flatMap((v) => v.circulation),
      drawing,
      metrics: { bgfM2: r2(bgf), wohnflaecheM2: r2(wf), effizienz: bgf ? r2(wf / bgf) : 0, wohnungen: idx, mix },
      grade: worstGrade(vs.map((v) => v.grade)),
      findings: vs.flatMap((v) => v.findings),
      conform: vs.every((v) => v.conform) && vs.length === plans.length,
      ...(vs.some((v) => v.skewStage) ? { skewStage: vs.map((v) => v.skewStage ?? 1).reduce((a, b) => (SKEW_STAGE_ORDER.indexOf(b) > SKEW_STAGE_ORDER.indexOf(a) ? b : a), 1 as SkewStage) } : {}),
      ...(vs.some((v) => v.model) ? { model } : {}),
      ...(vs.find((v) => v.hochhaus) ? { hochhaus: { ...vs.find((v) => v.hochhaus)!.hochhaus!, checks: vs.flatMap((v) => v.hochhaus?.checks ?? []) } } : {}),
    });
  }
  const missing = plans.filter((p) => !p.variants.length).length;
  const notice = !variants.length
    ? plans.map((p) => p.notice_de).filter(Boolean).join(' ') || 'Für diesen Baukörper wurde kein Grundriss gefunden.'
    : missing
      ? `Schräge Ecke: für ${missing} von ${plans.length} Teilstücken wurde kein Grundriss gefunden.`
      : null;
  return { schema: FLOORPLAN_DTO_SCHEMA, buildingId: ctx.buildingId, blockIndex: ctx.blockIndex, variants, notice_de: notice, attribution: ctx.attribution };
}

/**
 * Nutzer 14.11.2026 („Diele und Flur voneinander getrennt“): Diele und Flur, die ohne Wand ineinander übergehen (die Nettoflächen
 * berühren sich), erscheinen im ausgelieferten Plan als ein Raum „Diele“ mit der Summe der Flächen. Die Prüfung des Generators
 * bleibt unverändert (sie rechnet mit den Einzelräumen).
 */
function mergeCirculation<R extends { type: string; areaNet: number; polygonNet: Polygon }>(rooms: readonly R[]): R[] {
  const out = [...rooms];
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) {
      const d = out[i] as R;
      if (d.type !== 'DIELE') continue;
      for (let j = 0; j < out.length; j++) {
        const f = out[j] as R;
        if (j === i || f.type !== 'FLUR') continue;
        const u = clipUnion([d.polygonNet, f.polygonNet]);
        // eine einzige Fläche ohne Loch: die beiden Räume grenzen ohne Wand aneinander
        if (u.length !== 1 || (u[0]?.holes?.length ?? 0) > 0) continue;
        out[i] = { ...d, areaNet: d.areaNet + f.areaNet, polygonNet: u[0] as Polygon };
        out.splice(j, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}
