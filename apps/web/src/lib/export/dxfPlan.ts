// Grundrisse als DXF zur Weiterbearbeitung in CAD (Nutzer 15.12.2026, Leipziger 1 in Vectorworks: „Alle Geschosse auf einer Ebene …
// Alle Wände ohne Füllung. Keine Türen oder Fenster … Kern- und Wohnungsumrisse überlagern sich“). Aufbau:
//  - eine Datei je Geschoss (…-UG1.dxf, …-EG.dxf, …-OG1.dxf): in Vectorworks wird jede Datei eine Konstruktionsebene, die Klassen
//    (DXF-Ebenen) heißen in jedem Geschoss gleich;
//  - Millimeter ($INSUNITS 4); Vorgabe Gebäudeachse waagrecht mit dem Bezugspunkt des Gebäudes im Ursprung, wahlweise lagerichtig
//    wie der Lageplan (gleicher Ursprung, Meter × 1000);
//  - Wände je Wandart als ein vereinigter Umriss mit Vollschraffur (Rangfolge Kern > Außen > Trenn > Brüstung > Innen, keine
//    Überdeckung), Öffnungen ausgespart, Abschnittsfugen ohne Doppellinie;
//  - Türen und Fenster als Blöcke (TUER_88L, FENSTER_126 …), gleiche Bauteile teilen sich einen Block;
//  - jede Grenze einmal: Raumflächen (Wandinnenkante) und Wohnungsgrenzen auf eigenen, nicht druckenden Klassen; Kerne nur aus
//    Kernwänden, Treppe und Aufzug; der Geschossumriss nur, wo kein Detailgrundriss die Außenwände zeichnet;
//  - Beschriftung als Block mit Attributen (RAUMSTEMPEL: NR, NAME, FLAECHE; WOHNUNGSSTEMPEL: NAME, FLAECHE) an einem Punkt im Raum.
// Zeichnung wie das Plan-Blatt: drawFromModel (Bauteilmodell, bearbeiteter Stand), sonst die Zeichnung des Generators.

import { Clipper, FillRule, type PathD, type PathsD } from 'clipper2-ts';
import type { BuildingObject, Point2 } from '../types';
import { rotationToRad, transformPoints } from '../util/geo';
import { siteEntities, type SiteEnv } from './dxf';
import { formatNumber } from '../util/math';
import { labelPoint } from '../workspace/sitePlan';
import { STAFFEL_BLOCK, isStaffelBlock } from '../workspace/groundBlock';
import { extractFloor, ringArea, roomSchema, unitFloors, type Ring } from '../workspace/floorPlan';
import { fpModelToBuilding, parseFpModel, ZI_TO_UNIT, type FpDraw, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import type { BasementLevel, BasementPlan } from '../workspace/basementPlan';
import { furnitureRect } from '../workspace/planEdit';
import { drawFromModel, type PlanModelDrawing, type PlanModelEdit } from '../workspace/planModelDraw';
import { dxfName, writeDxf2000, type DxfAttDef, type DxfBlock, type DxfEnt, type DxfLayerDef, type Pt } from './dxfWriter';

/** Klassen (DXF-Ebenen) der Grundrisse, in allen Geschossen gleich */
export const PLAN_LAYERS = {
  outline: { name: 'A-UMRISS', color: 7, weight: 35 },
  wallOuter: { name: 'A-WAND-AUSSEN', color: 8, weight: 50 },
  wallParty: { name: 'A-WAND-WTW', color: 8, weight: 50 },
  wallCore: { name: 'A-WAND-KERN', color: 8, weight: 50 },
  wallParapet: { name: 'A-WAND-BRUESTUNG', color: 9, weight: 25 },
  wallInner: { name: 'A-WAND-INNEN', color: 9, weight: 25 },
  door: { name: 'A-TUER', color: 3, weight: 18 },
  roof: { name: 'A-DACHAUFSICHT', color: 254, weight: 18 },
  window: { name: 'A-FENSTER', color: 4, weight: 18 },
  stair: { name: 'A-TREPPE', color: 7, weight: 18 },
  core: { name: 'A-KERN', color: 7, weight: 25 },
  coreText: { name: 'A-KERN-TEXT', color: 7 },
  shaft: { name: 'A-SCHACHT', color: 8, weight: 18 },
  freisitz: { name: 'A-FREISITZ', color: 7, weight: 25 },
  room: { name: 'A-RAUM-FLAECHE', color: 9, weight: 13, plot: false },
  unit: { name: 'A-WOHNUNG-GRENZE', color: 5, weight: 35, plot: false },
  roomText: { name: 'A-RAUM-TEXT', color: 7 },
  unitText: { name: 'A-WOHNUNG-TEXT', color: 7 },
  spot: { name: 'A-STELLPLATZ', color: 8, weight: 13 },
  column: { name: 'A-STUETZE', color: 7, weight: 35 },
  ramp: { name: 'A-RAMPE', color: 3, weight: 18 },
  text: { name: 'A-TEXT', color: 7 }
} satisfies Record<string, DxfLayerDef>;

type WallClass = 'wallCore' | 'wallOuter' | 'wallParty' | 'wallParapet' | 'wallInner';
/** Rangfolge: höhere Klassen behalten die Fläche, wo sich Wände verschiedener Art überdecken */
const WALL_ORDER: WallClass[] = ['wallCore', 'wallOuter', 'wallParty', 'wallParapet', 'wallInner'];

const MODEL_KIND: Record<string, WallClass | null> = { aussen: 'wallOuter', trenn: 'wallParty', kern: 'wallCore', bruestung: 'wallParapet', innen: 'wallInner', schacht: 'wallInner', virtuell: null };
const DRAW_KIND: Record<string, WallClass> = { wallOuter: 'wallOuter', wallParty: 'wallParty', wallCore: 'wallCore', wallInner: 'wallInner' };
const DTO_KIND: Record<string, WallClass | null> = { outer: 'wallOuter', gallery: 'wallParapet', parapet: 'wallParapet', party: 'wallParty', core: 'wallCore', inner: 'wallInner', shaft: null };

/** Beschriftungsblöcke (mm, Einfügepunkt = Mitte) */
const ROOM_STAMP: DxfBlock = {
  name: 'RAUMSTEMPEL',
  ents: [],
  attdefs: [
    { tag: 'NR', prompt: 'Raumnummer', at: { x: 0, y: 330 }, h: 120, layer: PLAN_LAYERS.roomText.name, invisible: true },
    { tag: 'NAME', prompt: 'Raum', at: { x: 0, y: 100 }, h: 180, layer: PLAN_LAYERS.roomText.name },
    { tag: 'FLAECHE', prompt: 'Fläche', at: { x: 0, y: -150 }, h: 150, layer: PLAN_LAYERS.roomText.name }
  ]
};
const UNIT_STAMP: DxfBlock = {
  name: 'WOHNUNGSSTEMPEL',
  ents: [],
  attdefs: [
    { tag: 'NAME', prompt: 'Wohnung', at: { x: 0, y: 150 }, h: 300, layer: PLAN_LAYERS.unitText.name },
    { tag: 'FLAECHE', prompt: 'Wohnfläche', at: { x: 0, y: -230 }, h: 220, layer: PLAN_LAYERS.unitText.name }
  ]
};

/** Abschnitt eines Geschosses; bearbeitete Abschnitte mit Ausgangsfassung und Bearbeitung (gezeichnet wie das Plan-Blatt) */
export interface PlanItem { blockIndex: number; variant: FpVariant; base?: FpVariant; edit?: PlanModelEdit }

/** detaillierte Grundrisse eines Wohngeschosses (Arbeitsbereich: plansOnFloor mit Bearbeitungen) */
export type FloorPlanDetail = (b: BuildingObject, floor: number) => readonly PlanItem[];
/** EG mit Gewerbe (floor 0) bzw. UG als Grundriss (floor −n); null = wie bisher aus Volumen bzw. UG-Plan */
export type FloorPlanGround = (b: BuildingObject, floor: number) => readonly PlanItem[] | null;
/** UG-Plan eines Gebäudes (Tiefgaragen der Szene); null = kein UG */
export type FloorPlanBasement = (b: BuildingObject) => BasementPlan | null;

let detailSource: FloorPlanDetail | null = null;
let groundSource: FloorPlanGround | null = null;
let basementSource: FloorPlanBasement | null = null;
export const setFloorPlanDetail = (fn: FloorPlanDetail | null): void => { detailSource = fn; };
export const setFloorPlanGround = (fn: FloorPlanGround | null): void => { groundSource = fn; };
export const setFloorPlanBasement = (fn: FloorPlanBasement | null): void => { basementSource = fn; };
/** Umgebung der Grundrisse (Lageplan + Kartendaten), vom Arbeitsbereich gesetzt; lädt Straßenachsen nach */
let envSource: (() => Promise<SiteEnv | null>) | null = null;
export const setFloorPlanEnv = (fn: (() => Promise<SiteEnv | null>) | null): void => { envSource = fn; };
/** Umgebung des Arbeitsbereichs, null ohne Quelle oder bei Fehler (der Export geht dann ohne) */
export async function floorPlanEnv(): Promise<SiteEnv | null> {
  try { return (await envSource?.()) ?? null; } catch { return null; }
}

export interface FloorPlanOptions {
  /** Geschosse: 'all' = UG (falls vorhanden) und alle Wohngeschosse; −n = n. UG, 0 = EG */
  floors?: number[] | 'all';
  /** übersetzt Wohnungsarten und Raumnamen */
  label?: (s: string) => string;
  /** true: lagerichtig wie der Lageplan; sonst Gebäudeachse waagrecht, Gebäudebezugspunkt im Ursprung */
  site?: boolean;
  /** Quellen (Tests); ohne die des Arbeitsbereichs. Ein Feld gilt für alle Wohngeschosse */
  detail?: FloorPlanDetail | readonly PlanItem[];
  basement?: BasementPlan | null;
  ground?: FloorPlanGround | null;
  /** Umgebung (Grundstück, Straßen, Nachbarn …) als eigene Datei; fehlt = ohne */
  env?: SiteEnv | null;
}

export interface FloorFile { /** null = Umgebung */ floor: number | null; tag: string; data: string }

/** Dateikürzel der Umgebung */
export const ENV_TAG = 'Umgebung';

/** Kürzel eines Geschosses im Dateinamen: UG1, EG, OG1 … */
export const floorTag = (f: number): string => (f < 0 ? `UG${-f}` : f === 0 ? 'EG' : `OG${f}`);

/** je Geschoss eine DXF-Datei */
export function floorPlanFiles(b: BuildingObject, o: FloorPlanOptions = {}): FloorFile[] {
  const label = o.label ?? ((s: string) => s);
  const basement = o.basement !== undefined ? o.basement : (basementSource?.(b) ?? null);
  const ground = o.ground !== undefined ? o.ground : groundSource;
  const detailOpt = o.detail;
  const detail: FloorPlanDetail = typeof detailOpt === 'function' ? detailOpt : detailOpt ? () => detailOpt : (detailSource ?? (() => []));
  const floors = o.floors ?? 'all';
  const list = floors === 'all' ? [...(basement?.levels ?? []).map((l) => -l.level).sort((x, y) => x - y), ...unitFloors(b)] : floors;
  const out: FloorFile[] = [];
  // Umgebung als eigene Datei (in Vectorworks eine eigene Konstruktionsebene, Nutzer 15.12.2026), in der Lage der Grundrisse
  if (o.env) {
    const fd = new FloorDraw(b, !!o.site, label);
    fd.environment(o.env);
    if (!fd.empty) out.push({ floor: null, tag: ENV_TAG, data: fd.write() });
  }
  for (const f of list) {
    const fd = new FloorDraw(b, !!o.site, label);
    if (f < 0) {
      const lv = basement?.levels.find((l) => l.level === -f);
      if (!lv) continue;
      fd.basement(lv, ground?.(b, f) ?? []);
    } else if (!fd.floor(f, ground?.(b, f) ?? [], detail(b, f))) continue;
    out.push({ floor: f, tag: floorTag(f), data: fd.write() });
  }
  return out;
}

const area = (r: readonly PtM[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]!.x * r[i]!.y - r[i]!.x * r[j]!.y; return a / 2; };
const ringPts = (r: Ring): PtM[] => r.map(([x, y]) => ({ x, y }));
/** Genauigkeit der Wandvereinigung: 0,1 mm */
const PREC = 4;
const toPath = (r: readonly PtM[]): PathD => r.map((p) => ({ x: p.x, y: p.y }));
/**
 * Wandstück mit Gehrung zu einem rechtwinkligen Ende ergänzt: kleinstes umschließendes Rechteck längs einer Kante, wenn das
 * Stück fast eines ist (Viereck mit schrägem Ende). So nimmt die höhere Wandart die ganze Ecke, statt dass die Ecke schräg
 * zwischen Kern- und Innenwand geteilt bleibt (Nutzer 15.12.2026); geschnitten wird danach mit der Fläche aller Wände.
 */
const squareEnds = (r: PathD): PathD => {
  if (r.length < 4 || r.length > 8) return r;
  const a = Math.abs(Clipper.areaD(r));
  let best: PathD | null = null, bestA = Infinity;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-6) continue;
    const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const v of r) {
      const s = v.x * ux + v.y * uy, t = -v.x * uy + v.y * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const ra = (s1 - s0) * (t1 - t0);
    if (ra < bestA) {
      bestA = ra;
      const P = (s: number, t: number) => ({ x: s * ux - t * uy, y: s * uy + t * ux });
      best = [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
    }
  }
  return best && bestA <= a * 1.35 ? best : r;
};
/** schmale Spalte zwischen Wänden, die als Wand gelten (wie planModelDraw.wallFills) */
const thinHole = (r: readonly PtM[]) => {
  const a = Math.abs(area(r));
  let per = 0;
  for (let i = 0; i < r.length; i++) per += Math.hypot(r[(i + 1) % r.length]!.x - r[i]!.x, r[(i + 1) % r.length]!.y - r[i]!.y);
  return a < 0.6 && (2 * a) / Math.max(per, 1e-9) < 0.1;
};

/**
 * Hauptrichtung eines Gebäudes (Bogenmaß) aus den Kanten seines Umrisses: Kantenrichtungen modulo 90°, nach Länge gewichtet; dann
 * so gedreht, dass die längere Ausdehnung waagrecht liegt. Für alle Geschosse dieselbe, damit die Dateien deckungsgleich bleiben.
 */
export function buildingAxis(b: BuildingObject): number {
  const floors = unitFloors(b);
  const fp = extractFloor(b, floors.includes(1) ? 1 : (floors[0] ?? 0));
  const rings = fp?.outline ?? [];
  // Kantenrichtungen modulo 90°; es gilt die Richtung mit der größten Kantenlänge im Umkreis von 1° (nicht der Mittelwert: ein
  // schräger Flügel zöge die Achse sonst schief)
  const edges: { a: number; len: number }[] = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, c = r[(i + 1) % r.length]!;
    const dx = c[0] - a[0], dy = c[1] - a[1], len = Math.hypot(dx, dy);
    if (len > 0) edges.push({ a: ((Math.atan2(dy, dx) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2), len });
  }
  if (!edges.length) return 0;
  const TOL = Math.PI / 180;
  const near = (x: number, y: number) => { const d = Math.abs(x - y) % (Math.PI / 2); return Math.min(d, Math.PI / 2 - d) <= TOL; };
  let best = edges[0]!, bestLen = -1;
  for (const e of edges) {
    const l = edges.reduce((t, f) => t + (near(e.a, f.a) ? f.len : 0), 0);
    if (l > bestLen + 1e-9) { bestLen = l; best = e; }
  }
  // genauer: längengewichtetes Mittel der Kanten in diesem Umkreis
  let sx = 0, sy = 0;
  for (const f of edges) if (near(best.a, f.a)) { sx += f.len * Math.cos(4 * f.a); sy += f.len * Math.sin(4 * f.a); }
  let th = Math.atan2(sy, sx) / 4;
  // längere Ausdehnung waagrecht
  const ext = (ang: number) => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of rings) for (const [x, y] of r) { const X = x * c - y * s, Y = x * s + y * c; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
    return { w: x1 - x0, h: y1 - y0 };
  };
  const e = ext(th);
  if (e.h > e.w * 1.001) th += Math.PI / 2;
  // kleinste Drehung wählen (−90° … 90°)
  if (th > Math.PI / 2) th -= Math.PI;
  if (th <= -Math.PI / 2) th += Math.PI;
  return Math.abs(th) < 1e-9 ? 0 : th;
}

/** Zeichnung eines Geschosses: sammelt in Gebäudekoordinaten (m), schreibt in mm */
class FloorDraw {
  private readonly ents: DxfEnt[] = [];
  /** unter den Wänden: Umgebung, Dachaufsicht */
  private readonly under: DxfEnt[] = [];
  private readonly extraLayers: DxfLayerDef[] = [];
  private readonly walls = new Map<WallClass, PathsD>();
  private readonly blocks = new Map<string, DxfBlock>();
  private readonly blockKeys = new Map<string, string>();
  private stamps = false;
  constructor(private readonly b: BuildingObject, private readonly site: boolean, private readonly label: (s: string) => string) {
    this.axis = site ? 0 : buildingAxis(b);
  }

  /** Drehung (Bogenmaß) der Ausgabe ohne Lageplanbezug: Hauptrichtung des Gebäudes waagrecht */
  private readonly axis: number;
  /** Gebäudekoordinate (m) → Ausgabe (mm) */
  private P = (p: PtM | Point2): Pt => {
    if (this.site) {
      const q = transformPoints([{ x: p.x, y: p.y }], this.b.transformation)[0]!;
      return { x: q.x * 1000, y: q.y * 1000 };
    }
    const c = Math.cos(-this.axis), s = Math.sin(-this.axis);
    return { x: (p.x * c - p.y * s) * 1000, y: (p.x * s + p.y * c) * 1000 };
  };
  /** Weltkoordinate (m, Lageplan) → Ausgabe (mm) */
  private W = (p: Point2): Pt => {
    if (this.site) return { x: p.x * 1000, y: p.y * 1000 };
    const t = this.b.transformation;
    const a = -rotationToRad(t.rotation), c = Math.cos(a), s = Math.sin(a);
    const dx = p.x - t.position.x, dy = p.y - t.position.y;
    return this.P({ x: dx * c - dy * s, y: dx * s + dy * c });
  };
  get empty() { return !this.ents.length && !this.under.length && !this.walls.size; }
  /** Umgebung: Lageplan-Objekte außer diesem Haus, Straßenachsen, Flurstücke, Bäume; gleiche Klassen wie im Lageplan */
  environment(env: SiteEnv) {
    const { ents, layers } = siteEntities(env, this.W, { skip: new Set([this.b.id]) });
    this.under.push(...ents);
    this.extraLayers.push(...layers);
  }
  private poly(layer: string, r: readonly PtM[], closed = true) {
    if (r.length >= 2) this.ents.push({ t: 'poly', layer, pts: r.map(this.P), closed });
  }
  private line(layer: string, a: PtM, b: PtM) {
    this.ents.push({ t: 'line', layer, a: this.P(a), b: this.P(b) });
  }
  private wall(c: WallClass | null | undefined, r: readonly PtM[]) {
    if (!c || r.length < 3 || Math.abs(area(r)) < 1e-6) return;
    const l = this.walls.get(c) ?? [];
    l.push(toPath(r));
    this.walls.set(c, l);
  }
  /** Richtung (Grad) von a nach b in der Ausgabe */
  private angle(a: Pt, b: Pt) { return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI; }
  /**
   * Block für ein Bauteil: Linien in die Lage (Ursprung o, Richtung deg) des Bauteils gebracht; gleiche Form = gleicher Block
   * (auf 1 mm), sonst Name mit Zähler
   */
  private block(base: string, o: Pt, deg: number, lines: [Pt, Pt][], arcs: { r: number; start: number; end: number }[] = []): string {
    const rad = (-deg * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
    const loc = (p: Pt): Pt => { const dx = p.x - o.x, dy = p.y - o.y; return { x: Math.round(dx * cs - dy * sn), y: Math.round(dx * sn + dy * cs) }; };
    const ls = lines.map(([a, b]) => [loc(a), loc(b)] as [Pt, Pt]);
    const key = JSON.stringify([ls, arcs.map((a) => [Math.round(a.r), Math.round(a.start), Math.round(a.end)])]);
    const hit = this.blockKeys.get(key);
    if (hit) return hit;
    let name = dxfName(base);
    for (let i = 2; this.blocks.has(name); i++) name = `${dxfName(base)}_${i}`;
    const ents: DxfEnt[] = [
      ...ls.map(([a, b]): DxfEnt => ({ t: 'line', layer: '0', a, b })),
      ...arcs.map((a): DxfEnt => ({ t: 'arc', layer: '0', c: { x: 0, y: 0 }, r: a.r, start: a.start, end: a.end }))
    ];
    this.blocks.set(name, { name, ents });
    this.blockKeys.set(key, name);
    return name;
  }

  // ---- Bauteile aus dem Modell bzw. der Zeichnung des Generators ----
  private drawing(it: PlanItem) {
    let M: PlanModelDrawing | null = null;
    try {
      // ohne Kernzeichnung (EG-Abschnitt ohne Treppenhaus) zeichnet drawFromModel nichts: leere Hintergrundfläche als Zeichnung
      const src = it.edit && it.base ? it.base : it.variant;
      const withDrawing = src.drawing?.length ? src : { model: src.model, drawing: [NO_DRAWING] };
      M = it.edit && it.base ? drawFromModel(withDrawing, it.edit) : drawFromModel(withDrawing);
    } catch {
      M = null;
    }
    const v = it.variant;
    const dr = it.edit && it.base ? (it.base.drawing ?? v.drawing) : v.drawing;
    if (M) {
      for (const w of M.walls) this.wall(MODEL_KIND[w.kind ?? (w.dark ? 'aussen' : 'innen')] ?? (w.dark ? 'wallOuter' : 'wallInner'), w.ring);
      for (const x of M.extraWalls) if (x.k === 'poly') this.wall(DRAW_KIND[x.s] ?? 'wallInner', x.p);
      for (const d of M.doors) {
        if (d.sliding) {
          const segs = d.sliding.map(([a, b]) => [this.P(a), this.P(b)] as [Pt, Pt]);
          const o = segs[0]![0], deg = this.angle(segs[0]![0], segs[0]![1]);
          const len = Math.hypot(segs[0]![1].x - o.x, segs[0]![1].y - o.y);
          this.ents.push({ t: 'insert', layer: PLAN_LAYERS.door.name, block: this.block(`SCHIEBETUER_${Math.round(len / 10)}`, o, deg, segs), at: o, rot: deg });
          continue;
        }
        const h = this.P(d.hinge), l = this.P(d.leafEnd), c = this.P(d.closedEnd);
        const r = Math.hypot(l.x - h.x, l.y - h.y);
        if (!(r > 1)) continue;
        const deg = this.angle(h, c);
        const left = (c.x - h.x) * (l.y - h.y) - (c.y - h.y) * (l.x - h.x) > 0;
        // im Block: Wand längs x, Blatt bei +y (links) bzw. −y (rechts), Bogen vom Blatt zur geschlossenen Lage
        const radDeg = (deg * Math.PI) / 180;
        const leafLocal: Pt = { x: h.x + r * Math.cos(radDeg + (left ? Math.PI / 2 : -Math.PI / 2)), y: h.y + r * Math.sin(radDeg + (left ? Math.PI / 2 : -Math.PI / 2)) };
        const name = this.block(`TUER_${Math.round(r / 10)}${left ? 'L' : 'R'}`, h, deg, [[h, leafLocal]], [left ? { r, start: 0, end: 90 } : { r, start: 270, end: 360 }]);
        this.ents.push({ t: 'insert', layer: PLAN_LAYERS.door.name, block: name, at: h, rot: deg });
      }
      for (const w of M.windows) {
        if (w.door || !w.lines.length) continue;
        const segs = w.lines.map(([a, b]) => [this.P(a), this.P(b)] as [Pt, Pt]);
        const o = segs[0]![0], deg = this.angle(segs[0]![0], segs[0]![1]);
        const len = Math.hypot(segs[0]![1].x - o.x, segs[0]![1].y - o.y);
        this.ents.push({ t: 'insert', layer: PLAN_LAYERS.window.name, block: this.block(`FENSTER_${Math.round(len / 10)}`, o, deg, segs), at: o, rot: deg });
      }
      this.core(M.core);
    } else if (dr?.length) {
      for (const x of dr) {
        if (x.k === 'poly' && x.s.startsWith('wall')) this.wall(DRAW_KIND[x.s] ?? 'wallInner', x.p);
        else if (x.s === 'window' && x.k === 'line') this.poly(PLAN_LAYERS.window.name, x.p, false);
        else if ((x.s === 'door' || x.s === 'doorSwing') && x.k === 'line') this.poly(PLAN_LAYERS.door.name, x.p, false);
      }
      this.core(dr.filter((x) => CORE_SET.has(x.s)));
    } else {
      // ältere Ergebnisse ohne Zeichnung: Wände aus den Achsen, Fenster als Linie
      for (const w of v.walls) {
        const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, len = Math.hypot(dx, dy);
        if (!(len > 0)) continue;
        const nx = (-dy / len) * (w.thicknessM / 2), ny = (dx / len) * (w.thicknessM / 2);
        this.wall(DTO_KIND[w.kind], [{ x: w.a.x + nx, y: w.a.y + ny }, { x: w.b.x + nx, y: w.b.y + ny }, { x: w.b.x - nx, y: w.b.y - ny }, { x: w.a.x - nx, y: w.a.y - ny }]);
      }
      for (const w of v.windows) this.line(PLAN_LAYERS.window.name, w.a, w.b);
      for (const c of v.cores) {
        this.poly(PLAN_LAYERS.stair.name, c.stair);
        if (c.lift) this.poly(PLAN_LAYERS.stair.name, c.lift);
      }
    }
    return M;
  }

  /** Kern: Treppe, Podest, Aufzug, Schächte, Kerntüren, Beschriftung (Hintergrundflächen entfallen) */
  private core(items: readonly FpDraw[]) {
    for (const x of items) {
      if (x.k === 'text') {
        const t = x.t?.split('\n')[0];
        if (t && x.p[0]) this.ents.push({ t: 'text', layer: PLAN_LAYERS.coreText.name, at: this.P(x.p[0]), h: 180, text: t, center: true, rot: this.textRot() });
        continue;
      }
      if (x.s === 'coreBase' || x.s === 'gap') continue;
      const layer = x.s === 'shaft' ? PLAN_LAYERS.shaft.name : x.s === 'escape' ? PLAN_LAYERS.core.name : x.s === 'door' || x.s === 'doorSwing' ? PLAN_LAYERS.door.name : PLAN_LAYERS.stair.name;
      this.poly(layer, x.p, x.k === 'poly');
    }
  }
  /** Drehung der Beschriftung: mit dem Gebäude (lagerichtig) bzw. waagrecht */
  private textRot(): number {
    if (!this.site) return 0;
    // mit der Gebäudeachse, aber nie über Kopf
    let d = this.angle(this.P({ x: 0, y: 0 }), this.P({ x: 1, y: 0 }));
    d = ((d % 180) + 180) % 180;
    return d > 90 ? d - 180 : d;
  }

  // ---- Flächen und Beschriftung ----
  private stamp(block: DxfBlock, at: PtM, attrs: Record<string, string>) {
    this.stamps = true;
    this.ents.push({ t: 'insert', layer: block === ROOM_STAMP ? PLAN_LAYERS.roomText.name : PLAN_LAYERS.unitText.name, block: block.name, at: this.P(at), rot: this.textRot(), attrs });
  }
  /** Verschiebung um d Meter quer zur Leserichtung (Gebäude-y) */
  private up(p: PtM, d: number): PtM { return { x: p.x, y: p.y + d }; }
  private m2(a: number) { return `${formatNumber(a, 1)} m²`; }
  private units(v: FpVariant, withUnits = true) {
    for (const du of v.units) {
      if (du.polygon.length >= 3 && withUnits) this.poly(PLAN_LAYERS.unit.name, du.polygon);
      for (const f of du.freisitze) this.poly(PLAN_LAYERS.freisitz.name, f.polygon);
      const rooms = du.rooms.filter((r) => r.polygon.length >= 3);
      let big = -1;
      rooms.forEach((r, i) => { if (big < 0 || Math.abs(area(r.polygon)) > Math.abs(area(rooms[big]!.polygon))) big = i; });
      const name = du.name ?? this.label(ZI_TO_UNIT[du.unitType] ?? du.unitType);
      const unitAttrs = { NAME: name, FLAECHE: du.woflvM2 > 0 ? this.m2(du.woflvM2) : '' };
      // Einheit aus einem Raum (Gewerbe, Allgemeinfläche): nur der Wohnungsstempel, sonst stünde derselbe Name zweimal da
      const single = withUnits && du.polygon.length >= 3 && rooms.length === 1;
      if (single) {
        this.poly(PLAN_LAYERS.room.name, rooms[0]!.polygon);
        this.stamp(UNIT_STAMP, labelPoint(rooms[0]!.polygon), unitAttrs);
        continue;
      }
      rooms.forEach((r, i) => {
        this.poly(PLAN_LAYERS.room.name, r.polygon);
        const p = labelPoint(r.polygon);
        const shared = i === big && withUnits && du.polygon.length >= 3;
        this.stamp(ROOM_STAMP, shared ? this.up(p, -0.3) : p, { NR: `R ${du.no ?? du.index}.${i + 1}`, NAME: r.label, FLAECHE: this.m2(r.areaM2) });
        if (shared) this.stamp(UNIT_STAMP, this.up(p, 0.55), unitAttrs);
      });
      if (big < 0 && withUnits && du.polygon.length >= 3) this.stamp(UNIT_STAMP, labelPoint(du.polygon), unitAttrs);
    }
  }

  /** Wohngeschoss bzw. EG; false = nichts zu zeichnen */
  floor(f: number, groundItems: readonly PlanItem[], detailed: readonly PlanItem[]): boolean {
    const fp = extractFloor(this.b, f);
    if (!fp) return false;
    const L = PLAN_LAYERS;
    // Dachaufsicht unter einem zurückgesetzten Geschoss (Staffel): was vom Geschoss darunter neben diesem Geschoss frei bleibt,
    // als helle Fläche unter den Wänden (Nutzer 15.12.2026; wie das Planblatt)
    if (fp.roofs?.length) {
      const roof = Clipper.differenceD(Clipper.unionD(fp.roofs.map((r) => toPath(ringPts(r))), [], FillRule.NonZero, PREC), Clipper.unionD(fp.outline.map((r) => toPath(ringPts(r))), [], FillRule.NonZero, PREC), FillRule.NonZero, PREC);
      const rings = roof.filter((r) => r.length >= 3 && Math.abs(Clipper.areaD(r)) > 0.05);
      if (rings.length) this.under.push({ t: 'hatch', layer: L.roof.name, rings: rings.map((r) => r.map(this.P)) });
    }
    // niedrigere Hausteile ohne dieses Geschoss: Dachaufsicht wie im Planblatt, ohne Kerne (Nutzer 17.12.2026)
    if (fp.lowerRoofs?.length) {
      const rings = fp.lowerRoofs.map((r) => r.ring).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 0.05);
      if (rings.length) this.under.push({ t: 'hatch', layer: L.roof.name, rings: rings.map((r) => ringPts(r).map(this.P)) });
    }
    if (groundItems.length) {
      // EG mit Gewerbe bzw. Bürogeschoss (Dok. 121 N3) als Grundriss (bearbeiteter Stand) statt der Wohnungen des Regelgeschosses
      for (const it of groundItems) { this.drawing(it); this.units(it.variant); }
      return true;
    }
    // Staffelgeschoss: dessen Pläne tragen STAFFEL_BLOCK + Abschnitt und ersetzen den Abschnitt des Regelgeschosses (Nutzer 15.12.2026)
    const src = (bi: number) => (isStaffelBlock(bi) ? bi - STAFFEL_BLOCK : bi);
    const det = new Map<number, PlanItem>();
    for (const d of detailed) {
      if (!d.variant.units.length) continue;
      const k = src(d.blockIndex);
      if (!det.has(k) || isStaffelBlock(d.blockIndex)) det.set(k, d);
    }
    const drawn = new Set<number>();
    for (const u of fp.units) {
      const it = det.get(u.blockIndex);
      if (!it || drawn.has(u.blockIndex)) continue;
      drawn.add(u.blockIndex);
      this.drawing(it);
      this.units(it.variant);
    }
    const rest = fp.units.filter((u) => !drawn.has(u.blockIndex));
    if (rest.length || !drawn.size) {
      // schematische Abschnitte: Umriss und Kerne aus dem Volumen, Wohnungen und Raumzonierung
      for (const r of fp.outline) this.poly(L.outline.name, ringPts(r));
      fp.cores.forEach((r, i) => { if (!fp.coreBlocks || !drawn.has(fp.coreBlocks[i]!)) this.poly(L.core.name, ringPts(r)); });
      for (const u of rest) {
        const pts = ringPts(u.ring);
        this.poly(L.unit.name, pts);
        const schema = roomSchema(u, fp);
        const name = `${this.label(u.type)}`;
        if (!schema?.rooms.length) { this.stamp(UNIT_STAMP, labelPoint(pts), { NAME: name, FLAECHE: this.m2(u.nia) }); continue; }
        let big = 0;
        schema.rooms.forEach((rm, i) => { if (rm.area > schema.rooms[big]!.area) big = i; });
        schema.rooms.forEach((rm, i) => {
          const rp = ringPts(rm.ring);
          this.poly(L.room.name, rp);
          const p = labelPoint(rp);
          this.stamp(ROOM_STAMP, i === big ? this.up(p, -0.3) : p, { NR: '', NAME: this.label(rm.label), FLAECHE: this.m2(rm.area) });
          if (i === big) this.stamp(UNIT_STAMP, this.up(p, 0.55), { NAME: name, FLAECHE: this.m2(u.nia) });
        });
      }
    }
    return true;
  }

  /** Untergeschoss: als Grundriss (Modell) oder aus dem UG-Plan */
  basement(lv: BasementLevel, items: readonly PlanItem[]) {
    const L = PLAN_LAYERS;
    const W = (r: Ring) => ringPts(r);
    const ramp = () => {
      for (const g of lv.garages) {
        if (g.bend) this.poly(L.ramp.name, W(g.bend));
        if (g.ramp) {
          const r = W(g.ramp);
          this.poly(L.ramp.name, r);
          this.ents.push({ t: 'text', layer: L.text.name, at: this.P(labelPoint(r)), h: 300, text: this.label('Ramp'), center: true, rot: this.textRot() });
        }
      }
    };
    for (const r of lv.otherCores) this.poly(L.core.name, W(r));
    if (items.length) {
      let core = 0;
      for (const it of items) {
        const M = this.drawing(it);
        core += M?.core.length ?? 0;
        this.units(it.variant, false);
        // Stellplätze (Bauteile STELLPLATZ) und Plätze einer gemeinsamen Tiefgarage, die ein anderes Haus führt
        const parts = parseFpModel(it.variant) ?? [];
        for (const part of parts.filter((p) => !p.skew?.rectified)) for (const f of part.furniture.filter((x) => x.type === 'STELLPLATZ')) {
          const r = furnitureRect(part, f);
          if (r) this.poly(L.spot.name, r.map((q) => fpModelToBuilding(part.frame, q)));
        }
        for (const d of it.variant.drawing ?? []) if (d.s === 'furniture' && !d.e && d.p.length === 4) this.poly(L.spot.name, d.p);
      }
      if (!core) for (const r of [...lv.stairs, ...lv.lifts]) this.poly(L.stair.name, W(r));
      if (!core) for (const r of lv.shafts) this.poly(L.shaft.name, W(r));
      for (const g of lv.garages) for (const s of g.columns ?? []) this.poly(L.column.name, W(s));
      ramp();
      return;
    }
    for (const r of lv.outline) this.poly(L.outline.name, W(r));
    for (const r of lv.cores) this.poly(L.core.name, W(r));
    for (const r of [...lv.stairs, ...lv.lifts]) this.poly(L.stair.name, W(r));
    for (const r of lv.shafts) this.poly(L.shaft.name, W(r));
    for (const g of lv.garages) {
      for (const s of g.spots) this.poly(L.spot.name, W(s));
      for (const s of g.columns ?? []) this.poly(L.column.name, W(s));
    }
    ramp();
    for (const r of lv.rooms) {
      if (r.kind === 'cellarRoom') continue;
      const pts = W(r.ring);
      this.poly(L.room.name, pts);
      if (r.kind === 'corridor') continue;
      const name = r.kind === 'cellar' ? `${this.label('Cellar')} ${r.no}` : this.label(r.label);
      this.stamp(ROOM_STAMP, labelPoint(pts), { NR: '', NAME: name, FLAECHE: r.kind === 'cellar' ? '' : this.m2(r.area) });
    }
  }

  /** Wände je Art vereinigen (ohne Überdeckung) und gefüllt ausgeben; dann die Datei */
  write(): string {
    const wallEnts: DxfEnt[] = [];
    const layers: DxfLayerDef[] = [];
    let taken: PathsD = [];
    // Fläche aller Wände aus den rechtwinklig ergänzten Stücken: die Gehrungsstücke der Zeichnung lassen an Ecken zwischen
    // Wandarten ein Dreieck frei (Kern an Innenwand, 7–13 cm), das sonst als schräge Kante bliebe
    const allWalls = Clipper.unionD([...this.walls.values()].flat().flatMap((r) => [r, squareEnds(r)]), [], FillRule.NonZero, PREC);
    for (const c of WALL_ORDER) {
      const paths = this.walls.get(c);
      if (!paths?.length) continue;
      // vereinigt, ohne die Flächen höherer Wandarten; schmale Spalte zwischen Wänden gelten als Wand (Löcher entfallen)
      let u = Clipper.intersectD(Clipper.unionD(paths.map(squareEnds), [], FillRule.NonZero, PREC), allWalls, FillRule.NonZero, PREC);
      if (taken.length) u = Clipper.differenceD(u, taken, FillRule.NonZero, PREC);
      taken = Clipper.unionD(taken, u, FillRule.NonZero, PREC);
      const rings = u.filter((r) => r.length >= 3 && Math.abs(Clipper.areaD(r)) > 1e-6 && !(Clipper.areaD(r) < 0 && thinHole(r)));
      if (!rings.length) continue;
      layers.push(PLAN_LAYERS[c]);
      // je Wandart eine gefüllte Fläche in ihrer Klasse (Ränder gerade-ungerade: Löcher bleiben frei); kein zweiter Umriss
      // darüber – Vectorworks liest die Schraffur als Polygon mit Füllung, Linie und Schraffur ergaben jede Wand doppelt (Nutzer 15.12.2026).
      // Tragende Wände dunkler (Farbe 8) als Brüstung und Ausbau (9)
      wallEnts.push({ t: 'hatch', layer: PLAN_LAYERS[c].name, rings: rings.map((r) => r.map(this.P)) });
    }
    const ents = [...this.under, ...wallEnts, ...this.ents];
    const used = new Set(ents.map((e) => e.layer));
    const all: DxfLayerDef[] = [...Object.values(PLAN_LAYERS), ...this.extraLayers];
    const defs = [...layers, ...all.filter((l) => used.has(l.name) && !layers.some((x) => x.name === l.name))];
    const blocks = [...this.blocks.values()];
    if (this.stamps) {
      blocks.push(ROOM_STAMP, UNIT_STAMP);
      for (const l of [PLAN_LAYERS.roomText, PLAN_LAYERS.unitText]) if (!defs.some((x) => x.name === l.name)) defs.push(l);
    }
    return writeDxf2000({ layers: defs, blocks, ents });
  }
}

/** Platzhalter für Varianten ohne Kernzeichnung (wird beim Schreiben übergangen) */
const NO_DRAWING: FpDraw = { s: 'coreBase', k: 'poly', p: [] };
const CORE_SET: ReadonlySet<string> = new Set(['coreBase', 'core', 'escape', 'gap', 'shaft', 'label']);

export type { DxfAttDef };

/** ZIP-Einträge der Grundrisse eines Gebäudes: `${prefix}-UG1.dxf`, `${prefix}-EG.dxf` … */
export function floorPlanEntries(b: BuildingObject, prefix: string, o: FloorPlanOptions = {}): { name: string; data: string }[] {
  return floorPlanFiles(b, o).map((f) => ({ name: `${prefix}-${f.tag}.dxf`, data: f.data }));
}
