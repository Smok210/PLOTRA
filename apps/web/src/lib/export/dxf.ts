// DXF-Export zur Weiterbearbeitung in CAD (Lauf 2, 2026-11-10). ASCII-DXF im Format R12 (AC1009): das liest jedes
// CAD-Programm (AutoCAD, Vectorworks, ArchiCAD, Rhino, QGIS). Einheit Meter, x = Ost, y = Nord, Ursprung = Projektbezugspunkt.
// Geschlossene Polylinien je Layer, Texte als TEXT; keine Schraffuren, keine Blöcke.
import type { BuildingObject, Point2 } from '../types';
import { centroid, transformPoints } from '../util/geo';
import type { SitePlanModel, PlanLayer } from '../workspace/sitePlan';
import { labelPoint, roman } from '../workspace/sitePlan';
import { extractFloor, roomSchema, unitFloors, type Ring } from '../workspace/floorPlan';
import { fpModelToBuilding, fpWallPoint, parseFpModel, ZI_TO_UNIT, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import type { BasementLevel, BasementPlan } from '../workspace/basementPlan';
import { furnitureRect } from '../workspace/planEdit';

export type DxfEntity =
  | { kind: 'polyline'; layer: string; pts: Point2[]; closed?: boolean }
  | { kind: 'circle'; layer: string; x: number; y: number; r: number }
  | { kind: 'text'; layer: string; x: number; y: number; height: number; text: string; center?: boolean };

export interface DxfLayer {
  name: string;
  /** AutoCAD colour index (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 black/white, 8 grey) */
  color: number;
}

const num = (v: number) => (Math.round(v * 1000) / 1000).toString();
/** DXF R12 is ASCII: everything else as \U+XXXX */
export const dxfText = (s: string) =>
  s.replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
/** layer names: letters, digits, _ and - only */
export const dxfLayerName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .toUpperCase()
    .slice(0, 31) || 'LAYER';

export function writeDXF(entities: DxfEntity[], layers: DxfLayer[]): string {
  const o: (string | number)[] = [];
  const g = (code: number, value: string | number) => o.push(code, value);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const e of entities) {
    if (e.kind === 'polyline') e.pts.forEach((p) => grow(p.x, p.y));
    else if (e.kind === 'circle') { grow(e.x - e.r, e.y - e.r); grow(e.x + e.r, e.y + e.r); }
    else grow(e.x, e.y);
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0;

  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0);
  g(9, '$EXTMIN'); g(10, num(minX)); g(20, num(minY)); g(30, 0);
  g(9, '$EXTMAX'); g(10, num(maxX)); g(20, num(maxY)); g(30, 0);
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 64); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'ENDTAB');
  const used = [...new Set(entities.map((e) => e.layer))];
  const table = [...layers.filter((l) => used.includes(l.name)), ...used.filter((n) => !layers.some((l) => l.name === n)).map((name) => ({ name, color: 7 }))];
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, table.length + 1);
  g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
  for (const l of table) { g(0, 'LAYER'); g(2, l.name); g(70, 0); g(62, l.color); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
  g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 2.5); g(3, 'txt'); g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of entities) {
    if (e.kind === 'polyline') {
      if (e.pts.length < 2) continue;
      g(0, 'POLYLINE'); g(8, e.layer); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, e.closed === false ? 0 : 1);
      for (const p of e.pts) { g(0, 'VERTEX'); g(8, e.layer); g(10, num(p.x)); g(20, num(p.y)); g(30, 0); }
      g(0, 'SEQEND'); g(8, e.layer);
    } else if (e.kind === 'circle') {
      g(0, 'CIRCLE'); g(8, e.layer); g(10, num(e.x)); g(20, num(e.y)); g(30, 0); g(40, num(e.r));
    } else {
      g(0, 'TEXT'); g(8, e.layer); g(10, num(e.x)); g(20, num(e.y)); g(30, 0); g(40, num(e.height)); g(1, dxfText(e.text));
      if (e.center) { g(72, 1); g(73, 2); g(11, num(e.x)); g(21, num(e.y)); g(31, 0); }
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  let s = '';
  for (let i = 0; i < o.length; i += 2) s += `${String(o[i]).padStart(3, ' ')}\r\n${o[i + 1]}\r\n`;
  return s;
}

export const SITE_LAYERS: Record<PlanLayer | 'tree' | 'text', DxfLayer> = {
  site: { name: 'HK_GRUNDSTUECK', color: 1 },
  zone: { name: 'HK_BAUFELD', color: 3 },
  building: { name: 'HK_GEBAEUDE', color: 7 },
  parking: { name: 'HK_STELLPLAETZE', color: 5 },
  road: { name: 'HK_VERKEHR', color: 8 },
  park: { name: 'HK_GRUEN', color: 94 },
  context: { name: 'HK_UMGEBUNG', color: 9 },
  tree: { name: 'HK_BAEUME', color: 82 },
  text: { name: 'HK_TEXT', color: 7 }
};

/** site plan: one closed polyline per object, floors as text in each building, trees as circles */
export function sitePlanDXF(m: SitePlanModel, opts: { context?: boolean } = {}): string {
  const L = SITE_LAYERS;
  const es: DxfEntity[] = [];
  for (const s of m.shapes) {
    if (s.layer === 'context' && !opts.context) continue;
    es.push({ kind: 'polyline', layer: L[s.layer].name, pts: s.pts, closed: true });
    if (s.layer === 'building' && s.floors) {
      const c = labelPoint(s.pts);
      es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y, height: 2, text: roman(s.floors), center: true });
    }
  }
  for (const p of m.trees) es.push({ kind: 'circle', layer: L.tree.name, x: p.x, y: p.y, r: 2.5 });
  return writeDXF(es, Object.values(L));
}

export const FLOOR_LAYERS = {
  outline: { name: 'HK_UMRISS', color: 7 },
  unit: { name: 'HK_WOHNUNGEN', color: 5 },
  room: { name: 'HK_RAEUME', color: 8 },
  core: { name: 'HK_KERNE', color: 1 },
  wall: { name: 'HK_WAENDE', color: 7 },
  text: { name: 'HK_TEXT', color: 7 }
} satisfies Record<string, DxfLayer>;

/** detaillierter Grundriss je Abschnitt, wie er gilt (berechnet oder bearbeitet; effectivePlans) */
export type FloorPlanDetail = (b: BuildingObject) => { blockIndex: number; variant: FpVariant }[];
let detailSource: FloorPlanDetail | null = null;
/**
 * Quelle der detaillierten Grundrisse für floorPlanDXF (der Arbeitsbereich setzt effectivePlans, Dok. 52 E3): Abschnitte mit
 * detailliertem Plan werden mit dessen Wohnungen, Räumen und Wänden geschrieben – bearbeitete im bearbeiteten Stand. Ohne Quelle
 * (null) wie bisher aus den Volumen und der Raumzonierung.
 */
export function setFloorPlanDetail(fn: FloorPlanDetail | null): void {
  detailSource = fn;
}

/**
 * EG mit Gewerbe und UG als Grundriss (groundFloorModel.ts, basementModel.ts), im bearbeiteten Stand: floor 0 = EG, −n = n. UG. Leer
 * oder null = Geschoss wie bisher aus Volumen bzw. UG-Plan.
 */
export type FloorPlanGround = (b: BuildingObject, floor: number) => readonly { blockIndex: number; variant: FpVariant }[] | null;
let groundSource: FloorPlanGround | null = null;
export function setFloorPlanGround(fn: FloorPlanGround | null): void {
  groundSource = fn;
}

/** Untergeschosse (vereinfachter UG-Plan, basementPlan.ts): zusätzliche Layer für Stellplätze und Rampe */
export const BASEMENT_LAYERS = {
  spot: { name: 'HK_STELLPLAETZE', color: 8 },
  column: { name: 'HK_STUETZEN', color: 7 },
  ramp: { name: 'HK_RAMPE', color: 3 }
} satisfies Record<string, DxfLayer>;
/** UG-Plan eines Gebäudes, wie ihn der Arbeitsbereich zeigt (Tiefgaragen der Szene); null = kein UG */
export type FloorPlanBasement = (b: BuildingObject) => BasementPlan | null;
let basementSource: FloorPlanBasement | null = null;
/** Quelle der Untergeschosse für floorPlanDXF (der Arbeitsbereich setzt basementPlan mit den Objekten der Szene) */
export function setFloorPlanBasement(fn: FloorPlanBasement | null): void {
  basementSource = fn;
}

/** ein Untergeschoss: Umriss, Kerne, Nebenräume mit Beschriftung, Stellplätze und Rampe (gebäudelokal → Lageplan) */
function basementEntities(lv: BasementLevel, L: typeof FLOOR_LAYERS, B: typeof BASEMENT_LAYERS, world: (r: Ring) => Point2[], label: (s: string) => string): DxfEntity[] {
  const es: DxfEntity[] = [];
  for (const r of lv.outline) es.push({ kind: 'polyline', layer: L.outline.name, pts: world(r) });
  for (const r of [...lv.cores, ...lv.otherCores, ...lv.stairs, ...lv.lifts, ...lv.shafts]) es.push({ kind: 'polyline', layer: L.core.name, pts: world(r) });
  for (const g of lv.garages) {
    for (const s of g.spots) es.push({ kind: 'polyline', layer: B.spot.name, pts: world(s) });
    for (const s of g.columns ?? []) es.push({ kind: 'polyline', layer: B.column.name, pts: world(s) });
    if (g.bend) es.push({ kind: 'polyline', layer: B.ramp.name, pts: world(g.bend) });
    if (g.ramp) {
      es.push({ kind: 'polyline', layer: B.ramp.name, pts: world(g.ramp) });
      const c = centroid(world(g.ramp));
      es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y, height: 0.35, text: label('Ramp'), center: true });
    }
  }
  for (const r of lv.rooms) {
    if (r.kind === 'cellarRoom') continue;
    const pts = world(r.ring);
    es.push({ kind: 'polyline', layer: L.room.name, pts });
    const c = centroid(pts);
    const text = r.kind === 'cellar' ? `${label('Cellar')} ${r.no}` : `${label(r.label)} ${r.area.toFixed(1)} m2`;
    if (r.kind !== 'corridor') es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y, height: r.kind === 'cellar' ? 0.22 : 0.3, text, center: true });
  }
  return es;
}

/** ein detaillierter Grundriss: Einheiten, Räume, Wände aus dem Modell; mit `spotLayer` die Stellplätze (Bauteile STELLPLATZ) */
function variantEntities(v: FpVariant, L: typeof FLOOR_LAYERS, worldM: (r: readonly PtM[]) => Point2[], label: (s: string) => string, spotLayer: string | null): DxfEntity[] {
  const es: DxfEntity[] = [];
  for (const du of v.units) {
    const pts = worldM(du.polygon);
    if (pts.length >= 3) {
      es.push({ kind: 'polyline', layer: L.unit.name, pts });
      const c = centroid(pts);
      const area = du.woflvM2 > 0 ? ` ${du.woflvM2.toFixed(1)} m2` : '';
      es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y + 0.6, height: 0.35, text: du.name ?? `${label(ZI_TO_UNIT[du.unitType] ?? du.unitType)}${area}`, center: true });
    }
    for (const r of du.rooms) {
      const rp = worldM(r.polygon);
      if (rp.length < 3) continue;
      es.push({ kind: 'polyline', layer: L.room.name, pts: rp });
      const rc = centroid(rp);
      es.push({ kind: 'text', layer: L.text.name, x: rc.x, y: rc.y - 0.5, height: 0.22, text: `${r.label} ${r.areaM2.toFixed(1)}`, center: true });
    }
  }
  // schiefe Ecke mit zurückgedrehter Zeichnung: das Modell liegt im rechtwinkligen Rahmen, seine Wände passen nicht zum Plan
  for (const part of (parseFpModel(v) ?? []).filter((p) => !p.skew?.rectified)) {
    for (const w of part.walls) {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (!(len > 0) || !(w.thickness > 0)) continue;
      const h = w.thickness / 2;
      const ring = [fpWallPoint(w, 0, -h), fpWallPoint(w, len, -h), fpWallPoint(w, len, h), fpWallPoint(w, 0, h)].map((q) => fpModelToBuilding(part.frame, q));
      es.push({ kind: 'polyline', layer: L.wall.name, pts: worldM(ring) });
    }
    if (spotLayer) for (const f of part.furniture.filter((x) => x.type === 'STELLPLATZ')) {
      const r = furnitureRect(part, f);
      if (r) es.push({ kind: 'polyline', layer: spotLayer, pts: worldM(r.map((q) => fpModelToBuilding(part.frame, q))) });
    }
  }
  // Stellplätze einer gemeinsamen Tiefgarage, die ein anderes Haus führt: nur gezeichnet (basementModel.ts fixedSpots)
  if (spotLayer) for (const d of v.drawing ?? []) if (d.s === 'furniture' && !d.e && d.p.length === 4) es.push({ kind: 'polyline', layer: spotLayer, pts: worldM(d.p) });
  return es;
}

/**
 * Floor plans of one building. Coordinates in the site system (same origin as the site plan), so floors lie on top of
 * each other and on the site plan. One layer set per floor (suffix _UG1, _EG, _OG1 …) when several floors are written.
 * Basement levels are negative floor numbers (−1 = 1. UG); 'all' includes them when the building has a basement.
 * @param label translated names: unit types and rooms
 */
export function floorPlanDXF(b: BuildingObject, floors: number[] | 'all', label: (s: string) => string = (s) => s, detailed: { blockIndex: number; variant: FpVariant }[] = detailSource?.(b) ?? [], basement: BasementPlan | null = basementSource?.(b) ?? null, ground: FloorPlanGround | null = groundSource): string {
  const list = floors === 'all' ? [...(basement?.levels ?? []).map((l) => -l.level).sort((x, y) => x - y), ...unitFloors(b)] : floors;
  const es: DxfEntity[] = [];
  const layers: DxfLayer[] = [];
  const world = (r: Ring): Point2[] => transformPoints(r.map(([x, y]) => ({ x, y })), b.transformation);
  const worldM = (r: readonly PtM[]): Point2[] => transformPoints(r.map((p) => ({ x: p.x, y: p.y })), b.transformation);
  const det = new Map(detailed.filter((d) => d.variant.units.length).map((d) => [d.blockIndex, d.variant]));
  for (const f of list) {
    if (f < 0) {
      const lv = basement?.levels.find((l) => l.level === -f);
      if (!lv) continue;
      const suffix = list.length > 1 ? `_UG${-f}` : '';
      const L = Object.fromEntries(Object.entries(FLOOR_LAYERS).map(([k, l]) => [k, { name: l.name + suffix, color: l.color }])) as typeof FLOOR_LAYERS;
      const B = Object.fromEntries(Object.entries(BASEMENT_LAYERS).map(([k, l]) => [k, { name: l.name + suffix, color: l.color }])) as typeof BASEMENT_LAYERS;
      layers.push(...Object.values(L), ...Object.values(B));
      const gv = ground?.(b, f) ?? [];
      if (gv.length) {
        // UG als Grundriss: Umriss, Kerne und Rampe aus dem UG-Plan, Räume, Wände und Stellplätze aus dem (bearbeiteten) Modell
        for (const r of lv.outline) es.push({ kind: 'polyline', layer: L.outline.name, pts: world(r) });
        for (const r of [...lv.otherCores, ...lv.stairs, ...lv.lifts, ...lv.shafts]) es.push({ kind: 'polyline', layer: L.core.name, pts: world(r) });
        for (const g of lv.garages) if (g.ramp) {
          if (g.bend) es.push({ kind: 'polyline', layer: B.ramp.name, pts: world(g.bend) });
          es.push({ kind: 'polyline', layer: B.ramp.name, pts: world(g.ramp) });
          const c = centroid(world(g.ramp));
          es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y, height: 0.35, text: label('Ramp'), center: true });
        }
        for (const x of gv) es.push(...variantEntities(x.variant, L, worldM, label, B.spot.name));
      } else es.push(...basementEntities(lv, L, B, world, label));
      continue;
    }
    const fp = extractFloor(b, f);
    if (!fp) continue;
    const suffix = list.length > 1 ? `_${f === 0 ? 'EG' : `OG${f}`}` : '';
    const L = Object.fromEntries(Object.entries(FLOOR_LAYERS).map(([k, l]) => [k, { name: l.name + suffix, color: l.color }])) as typeof FLOOR_LAYERS;
    layers.push(...Object.values(L));
    for (const r of fp.outline) es.push({ kind: 'polyline', layer: L.outline.name, pts: world(r) });
    for (const r of fp.cores) es.push({ kind: 'polyline', layer: L.core.name, pts: world(r) });
    const gv = f >= 0 ? (ground?.(b, f) ?? []) : [];
    if (gv.length) {
      // EG mit Gewerbe bzw. Bürogeschoss (Dok. 121 N3) als Grundriss (bearbeiteter Stand) statt der Wohnungen des Regelgeschosses
      for (const x of gv) es.push(...variantEntities(x.variant, L, worldM, label, null));
      continue;
    }
    // Abschnitte mit detailliertem Grundriss: Wohnungen, Räume und Wände aus dem Plan (wie das Plan-Blatt, für jedes Wohngeschoss)
    const drawn = new Set<number>();
    for (const u of fp.units) {
      const v = det.get(u.blockIndex);
      if (!v || drawn.has(u.blockIndex)) continue;
      drawn.add(u.blockIndex);
      es.push(...variantEntities(v, L, worldM, label, null));
    }
    for (const u of fp.units) {
      if (drawn.has(u.blockIndex)) continue;
      const pts = world(u.ring);
      es.push({ kind: 'polyline', layer: L.unit.name, pts });
      const c = centroid(pts);
      const schema = roomSchema(u, fp);
      es.push({ kind: 'text', layer: L.text.name, x: c.x, y: c.y + (schema ? 0 : 0.2), height: 0.35, text: `${label(u.type)} ${u.nia.toFixed(1)} m2`, center: true });
      for (const rm of schema?.rooms ?? []) {
        const rp = world(rm.ring);
        es.push({ kind: 'polyline', layer: L.room.name, pts: rp });
        const rc = centroid(rp);
        es.push({ kind: 'text', layer: L.text.name, x: rc.x, y: rc.y - 0.5, height: 0.22, text: `${label(rm.label)} ${rm.area.toFixed(1)}`, center: true });
      }
    }
  }
  return writeDXF(es, layers);
}
