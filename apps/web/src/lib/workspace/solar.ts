// Solar Stufe 1 (Dok. 129 §5): Dachflächen aus dem Modell, Abzüge, Belegung und Leistung (kWp) – ohne fremden Dienst.
// Rechnet je Gebäude in lokalen Koordinaten und dreht nur die Ausrichtung in die Welt (x Ost, y Nord, Drehung in Grad gegen den
// Uhrzeigersinn, wie transformPoints).
//   - Flachdach: oberster Teil je Hausabschnitt (mit Staffel: Staffeldach); die freie Fläche der unteren Teile ist Dachterrasse und
//     bleibt frei. Abzüge: Randabstand (Fläche − Umfang · Rand + 4 · Rand²) und Kernüberfahrten (Kernrechteck + Rand je Seite).
//   - Geneigt: dieselben Dreiecke wie im 3D (roofTriangles, polygonRoofTriangles), nach Ebene zusammengefasst; Senkrechtes
//     (Giebel, Gauben-Stirnseiten) ab 75° fällt weg; nutzbar 85 % (Ortgang, Traufe, First).
// Ertragsfaktor nach Neigung und Ausrichtung ist eine Näherung (Tabelle für Deutschland, Süd 30° = 1); Stufe 2 ersetzt ihn durch PVGIS.
import { stackParts, staffelBaseTeilung } from '@plotra/engine/stack';
import type { BuildingObject, PlotraObject, Point2, Roof } from '../types';
import { ShapeUtils, Vector2 } from 'three';
import { blockPolygon, footprintPolygon, transformPoints } from '../util/geo';
import { roofCaps, roofTriangles } from '../scene/roofs';
import { polygonRoofTriangles } from '../scene/skeletonRoof';
import type { SolarDuty, SolarSuitability } from './solarLaw';
import { PV_MODULES, RACK_TILT, layoutFace, rackFrame, type PlacedModule, type PvModule } from './solarLayout';

export type SolarCoverage = 'duty' | 'sensible' | 'max';
export type SolarRacking = 'east-west' | 'south';

export interface SolarOptions {
  coverage: SolarCoverage;
  /** Aufständerung auf Flachdächern: Ost-West (dicht) oder Süd (mit Reihenabstand) */
  racking: SolarRacking;
  /** Randabstand zur Attika bzw. Dachkante (m) */
  margin: number;
  /** Modultyp (Maße, Nennleistung); `wp` überschreibt die Nennleistung */
  module: PvModule;
  /** Neigung aufgeständerter Module auf dem Flachdach (Grad; null: Vorgabe des Systems) */
  tilt: number | null;
  /** ausgeschaltete Dachflächen (RoofFace.id) */
  excluded?: ReadonlySet<string>;
  /** Stufe 2: spezifischer Ertrag einer Fläche nach Verschattung (kWh/kWp, solarYield.ts); ersetzt den Näherungsfaktor */
  kwhOf?: (f: RoofFace) => number;
}

export const SOLAR_DEFAULTS: SolarOptions = { coverage: 'sensible', racking: 'east-west', margin: 0.5, module: PV_MODULES[0]!, tilt: null };

/** Belegungsgrad auf dem Flachdach (Modulfläche je nutzbarer Fläche) */
export const FLAT_COVER: Record<SolarRacking, number> = { 'east-west': 0.85, south: 0.55 };
/** Ertragsfaktor aufgeständerter Module auf dem Flachdach (Ost-West 10°, Süd 15°) */
const FLAT_FACTOR: Record<SolarRacking, number> = { 'east-west': 0.88, south: 0.96 };
/** nutzbarer Anteil geneigter Flächen */
const PITCHED_USABLE = 0.85;
/** ab diesem Ertragsfaktor gilt eine Fläche als sinnvoll belegbar (≈ 750 kWh/kWp) */
export const SENSIBLE_FACTOR = 0.8;
/** kWh/kWp je Faktor 1: SENSIBLE_FACTOR entspricht so 750 kWh/kWp (Dok. 129 §3) */
export const KWH_PER_FACTOR = 750 / SENSIBLE_FACTOR;
/** kleinere Modulfelder lohnen nicht */
const MIN_FIELD = 6;

export interface RoofFace {
  id: string;
  buildingId: string;
  blockIndex: number | null;
  kind: 'flat' | 'pitched' | 'terrace';
  /** wahre Fläche (geneigt: in der Dachebene) */
  area: number;
  /** nach Randabstand und Kernen */
  usable: number;
  /** Neigung in Grad (0 = flach) */
  tilt: number;
  /** Ausrichtung in Grad von Nord im Uhrzeigersinn (flach: 180) */
  azimuth: number;
  /** relativer Ertrag (Süd 30° = 1; mit Ertrag: kWh/kWp ÷ KWH_PER_FACTOR) */
  factor: number;
  /** spezifischer Ertrag nach Verschattung (kWh/kWp), nur mit `kwhOf` */
  kwh?: number;
  /** nach Landesrecht geeignet (Bezugsfläche der Solarpflicht) */
  suitable: boolean;
  /** Höhe der Dachfläche über Gelände (Mitte) */
  z: number;
  /** Dreiecke der Fläche in Weltlage (x Ost, y Nord, z über Gelände; je Ecke 3 Werte), für Verschattung und 3D */
  tris: number[];
  /** Kernüberfahrten in Weltlage (x, y, x, y …), bleiben mit Randabstand frei */
  holes?: number[][];
  /** Flachdach: Ausrichtung der aufgeständerten Module (Süd: Blickrichtung; Ost-West: die östliche Seite, 0–180°) */
  rackAzimuth?: number;
  /** Flachdach: Neigung der aufgeständerten Module */
  rackTilt?: number;
}

export interface UsedFace {
  face: RoofFace;
  moduleArea: number;
  kwp: number;
  /** einzeln platzierte Module (3D) */
  modules: PlacedModule[];
}

export interface SolarResult {
  faces: RoofFace[];
  used: UsedFace[];
  moduleArea: number;
  kwp: number;
  /** Zahl der Module */
  count: number;
  /** Nennleistung je Modul (Wp) */
  wp: number;
  /** Bruttodachfläche (alle Dachflächen inkl. Terrassen) */
  grossRoof: number;
  /** geeignete Dachfläche */
  suitableRoof: number;
  /** gewichteter Ertragsfaktor der belegten Flächen */
  factor: number;
  /** Jahresertrag (kWh), nur mit `kwhOf` */
  kwhYear: number | null;
  /** spezifischer Ertrag der Belegung (kWh/kWp), nur mit `kwhOf` */
  specific: number | null;
  duty: SolarDutyCheck | null;
  perBuilding: { buildingId: string; kwp: number; moduleArea: number; count: number }[];
}

export interface SolarDutyCheck {
  /** Bezugsfläche der Pflicht */
  basisArea: number;
  /** verlangte Fläche (m²) */
  required: number;
  /** angerechnete Fläche der aktuellen Belegung (m²) */
  achieved: number;
  /** größtmögliche anrechenbare Fläche (alle geeigneten Flächen belegt) */
  possible: number;
  share: number;
  /** Pflicht mit Mindestanteil (sonst: geeignete Fläche belegen, SH) */
  quota: boolean;
  ok: boolean;
}

// ---- Ertragsfaktor (Näherung) -------------------------------------------------------------------------------------------------

const TILTS = [0, 15, 30, 45, 60, 90];
/** Abweichung von Süd: 0, 45, 90, 135, 180° */
const TABLE = [
  [0.87, 0.87, 0.87, 0.87, 0.87],
  [0.96, 0.94, 0.87, 0.8, 0.77],
  [1.0, 0.96, 0.84, 0.71, 0.65],
  [0.99, 0.94, 0.8, 0.63, 0.54],
  [0.94, 0.89, 0.74, 0.55, 0.44],
  [0.72, 0.68, 0.56, 0.4, 0.3]
];

/** relativer Jahresertrag nach Neigung und Ausrichtung (bilinear aus der Tabelle) */
export function yieldFactor(tilt: number, azimuth: number): number {
  const t = Math.min(90, Math.max(0, tilt));
  const dev = Math.min(180, Math.abs((((azimuth - 180) % 360) + 540) % 360 - 180));
  let i = TILTS.findIndex((x, k) => k < TILTS.length - 1 && t <= TILTS[k + 1]!);
  if (i < 0) i = TILTS.length - 2;
  const ti = (t - TILTS[i]!) / (TILTS[i + 1]! - TILTS[i]!);
  const j = Math.min(3, Math.floor(dev / 45));
  const dj = (dev - j * 45) / 45;
  const row = (r: number[]) => r[j]! + (r[j + 1]! - r[j]!) * dj;
  return Math.round((row(TABLE[i]!) + (row(TABLE[i + 1]!) - row(TABLE[i]!)) * ti) * 1000) / 1000;
}

// ---- Flächen ------------------------------------------------------------------------------------------------------------------

const area2 = (p: readonly Point2[]): number => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * a.y, 0) / 2;
const areaOf = (p: readonly Point2[]): number => Math.abs(area2(p));
const perimeterOf = (p: readonly Point2[]): number => p.reduce((s, a, i) => s + Math.hypot(p[(i + 1) % p.length]!.x - a.x, p[(i + 1) % p.length]!.y - a.y), 0);

/** Fläche nach Randabstand (Näherung für einen Einzug um `m`; nie unter 0) */
export function insetArea(poly: readonly Point2[], m: number): number {
  return Math.max(0, areaOf(poly) - perimeterOf(poly) * m + 4 * m * m);
}

const inside = (p: Point2, poly: readonly Point2[]): boolean => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};

const centroid = (c: readonly Point2[]): Point2 => ({ x: c.reduce((a, p) => a + p.x, 0) / c.length, y: c.reduce((a, p) => a + p.y, 0) / c.length });

/** Kernüberfahrt: Kernrechteck plus Rand je Seite, nur wenn der Kern unter dieser Dachfläche liegt */
function coreLoss(cores: readonly (readonly Point2[])[], roof: readonly Point2[], m: number): number {
  let s = 0;
  for (const c of cores) {
    if (c.length < 3) continue;
    const ctr = { x: c.reduce((a, p) => a + p.x, 0) / c.length, y: c.reduce((a, p) => a + p.y, 0) / c.length };
    if (!inside(ctr, roof)) continue;
    s += areaOf(c) + perimeterOf(c) * m + 4 * m * m;
  }
  return s;
}

const isFlat = (r: Roof | undefined): boolean => !r || r.type === 'flat';

/** Dreiecke (x, y, z je Ecke, lokal) → Flächen je Ebene */
function pitchedFaces(tris: number[], rotDeg: number, base: { buildingId: string; blockIndex: number | null; top: number; key: string }): RoofFace[] {
  const groups = new Map<string, { area: number; nx: number; ny: number; nz: number; z: number; tris: number[] }>();
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i]!, ay = tris[i + 1]!, az = tris[i + 2]!;
    const ux = tris[i + 3]! - ax, uy = tris[i + 4]! - ay, uz = tris[i + 5]! - az;
    const vx = tris[i + 6]! - ax, vy = tris[i + 7]! - ay, vz = tris[i + 8]! - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    if (nz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    nx /= len;
    ny /= len;
    nz /= len;
    const area = len / 2;
    // Ebene: Normale gerundet + Abstand, damit parallele Flächen (z. B. zwei Shed-Reihen) getrennt bleiben
    const d = nx * ax + ny * ay + nz * az;
    const k = `${Math.round(nx * 40)},${Math.round(ny * 40)},${Math.round(nz * 40)},${Math.round(d * 2)}`;
    const g = groups.get(k) ?? { area: 0, nx: 0, ny: 0, nz: 0, z: 0, tris: [] };
    for (let c = 0; c < 9; c += 3) g.tris.push(tris[i + c]!, tris[i + c + 1]!, tris[i + c + 2]! + base.top);
    g.area += area;
    g.nx += nx * area;
    g.ny += ny * area;
    g.nz += nz * area;
    g.z += ((az + tris[i + 5]! + tris[i + 8]!) / 3) * area;
    groups.set(k, g);
  }
  const rot = (rotDeg * Math.PI) / 180;
  const out: RoofFace[] = [];
  let n = 0;
  for (const g of groups.values()) {
    const nx = g.nx / g.area, ny = g.ny / g.area, nz = g.nz / g.area;
    const tilt = (Math.acos(Math.min(1, nz / Math.hypot(nx, ny, nz))) * 180) / Math.PI;
    if (tilt > 75 || g.area < 1) continue;
    // Normale in die Welt drehen (gegen den Uhrzeigersinn), dann Azimut von Nord im Uhrzeigersinn
    const wx = nx * Math.cos(rot) - ny * Math.sin(rot);
    const wy = nx * Math.sin(rot) + ny * Math.cos(rot);
    const azimuth = tilt < 3 ? 180 : (((Math.atan2(wx, wy) * 180) / Math.PI) + 360) % 360;
    out.push({
      id: `${base.key}:p${n++}`,
      buildingId: base.buildingId,
      blockIndex: base.blockIndex,
      kind: tilt < 3 ? 'flat' : 'pitched',
      area: g.area,
      usable: g.area * PITCHED_USABLE,
      tilt: Math.round(tilt),
      azimuth: Math.round(azimuth),
      factor: 0,
      suitable: false,
      z: base.top + g.z / g.area,
      tris: g.tris
    });
  }
  return out;
}

const blockTop = (bl: { zOffset?: number; numberOfFloors: number; firstFloorHeight: number; floorHeight: number }): number =>
  (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0);

/** Dachflächen eines Gebäudes (ohne Faktor und Eignung), Dreiecke in Weltlage */
export function roofFacesOf(b: BuildingObject, margin = SOLAR_DEFAULTS.margin): RoofFace[] {
  const faces = roofFacesLocal(b, margin);
  const t = b.transformation;
  if (!t) return faces;
  for (const f of faces) {
    const pts: Point2[] = [];
    for (let i = 0; i + 2 < f.tris.length; i += 3) pts.push({ x: f.tris[i]!, y: f.tris[i + 1]! });
    const w = transformPoints(pts, t);
    w.forEach((p, j) => {
      f.tris[j * 3] = p.x;
      f.tris[j * 3 + 1] = p.y;
    });
    if (f.holes)
      f.holes = f.holes.map((h) => {
        const hp: Point2[] = [];
        for (let i = 0; i + 1 < h.length; i += 2) hp.push({ x: h[i]!, y: h[i + 1]! });
        return transformPoints(hp, t).flatMap((p) => [p.x, p.y]);
      });
  }
  return faces;
}

/** Flachdach als Dreiecke (lokal, Höhe z) */
function flatTris(poly: readonly Point2[], z: number): number[] {
  const ring = poly.length > 2 && poly[0]!.x === poly[poly.length - 1]!.x && poly[0]!.y === poly[poly.length - 1]!.y ? poly.slice(0, -1) : poly;
  if (ring.length < 3) return [];
  const idx = ShapeUtils.triangulateShape(ring.map((p) => new Vector2(p.x, p.y)), []);
  const out: number[] = [];
  for (const tri of idx) for (const k of tri) out.push(ring[k]!.x, ring[k]!.y, z);
  return out;
}

function roofFacesLocal(b: BuildingObject, margin: number): RoofFace[] {
  const d = b.detailing;
  const fp = b.footprint;
  const rot = b.transformation?.rotation ?? 0;
  const out: RoofFace[] = [];
  const flat = (poly: Point2[], blockIndex: number | null, z: number, cores: readonly (readonly Point2[])[], key: string, kind: 'flat' | 'terrace' = 'flat', area?: number) => {
    const a = area ?? areaOf(poly);
    if (a < 1) return;
    const usable = kind === 'terrace' ? 0 : Math.max(0, insetArea(poly, margin) - coreLoss(cores, poly, margin));
    const holes = kind === 'terrace' ? [] : cores.filter((c) => c.length > 2 && inside(centroid(c), poly)).map((c) => c.flatMap((p) => [p.x, p.y]));
    out.push({ id: `${b.id}:${key}`, buildingId: b.id, blockIndex, kind, area: a, usable, tilt: 0, azimuth: 180, factor: 0, suitable: false, z, tris: kind === 'terrace' ? [] : flatTris(poly, z), ...(holes.length ? { holes } : {}) });
  };
  let st: ReturnType<typeof stackParts> = null;
  try {
    st = stackParts(b as never);
  } catch {
    st = null;
  }
  if (d.type === 'detailed' && fp.type === 'polyline') {
    const tops = d.blocks.map(blockTop);
    const caps = roofCaps(d.blocks.map((bl, bi) => ({ centerline: bl.centerline, roof: bl.roof, top: tops[bi]! })));
    d.blocks.forEach((bl, bi) => {
      if (bl.numberOfFloors < 1) return;
      const cores = (staffelBaseTeilung(bl.teilung as never) as { cores?: { rect: Point2[] }[] } | undefined)?.cores?.map((c) => c.rect) ?? [];
      const parts = st?.parts.filter((p) => p.blockIndex === bi) ?? [];
      if (parts.length > 1) {
        // gestapelt: oberster Teil ist das Dach; was die unteren Teile frei lassen, ist Terrasse
        const sorted = [...parts].sort((x, y) => y.z1 - x.z1);
        const topPart = sorted[0]!;
        if (isFlat(bl.roof) || topPart.modified) flat(topPart.polygon, bi, topPart.z1, cores, `b${bi}`);
        const covered = areaOf(topPart.polygon);
        const lowest = sorted[sorted.length - 1]!;
        const terrace = areaOf(lowest.polygon) - covered;
        if (terrace > 1) flat(lowest.polygon, bi, topPart.z0, [], `b${bi}t`, 'terrace', terrace);
        if (!isFlat(bl.roof) && !topPart.modified) {
          const t = roofTriangles(bl.centerline, bl.widths?.length ? bl.widths : fp.width, bl.roof, caps[bi]!.start, caps[bi]!.end);
          if (t) out.push(...pitchedFaces(t, rot, { buildingId: b.id, blockIndex: bi, top: tops[bi]!, key: `${b.id}:b${bi}` }));
        }
        return;
      }
      if (isFlat(bl.roof)) {
        flat(blockPolygon(bl, fp.width), bi, tops[bi]!, cores, `b${bi}`);
        return;
      }
      const t = roofTriangles(bl.centerline, bl.widths?.length ? bl.widths : fp.width, bl.roof, caps[bi]!.start, caps[bi]!.end);
      if (t) out.push(...pitchedFaces(t, rot, { buildingId: b.id, blockIndex: bi, top: tops[bi]!, key: `${b.id}:b${bi}` }));
    });
    return out;
  }
  // einfache Gebäude (Polygon, Polylinie, Volumen)
  const poly = footprintPolygon(fp);
  if (poly.length < 3) return out;
  const heights = d.type === 'basic' ? d.floors.map((f) => f.height) : d.type === 'volume' ? [d.height] : [];
  const top = heights.reduce((s, h) => s + h, 0);
  const roof = (d as { roof?: Roof }).roof;
  if (st && st.parts.length > 1) {
    const sorted = [...st.parts].sort((x, y) => y.z1 - x.z1);
    flat(sorted[0]!.polygon, null, sorted[0]!.z1, [], 'top');
    const terrace = areaOf(sorted[sorted.length - 1]!.polygon) - areaOf(sorted[0]!.polygon);
    if (terrace > 1) flat(sorted[sorted.length - 1]!.polygon, null, sorted[0]!.z0, [], 'terrace', 'terrace', terrace);
    return out;
  }
  if (isFlat(roof)) {
    flat(poly, null, top, [], 'top');
    return out;
  }
  const t = polygonRoofTriangles(poly, roof);
  if (t) out.push(...pitchedFaces(t, rot, { buildingId: b.id, blockIndex: null, top, key: `${b.id}:top` }));
  else flat(poly, null, top, [], 'top');
  return out;
}

/** Wohngebäude: ein Abschnitt mit Wohnungen (sonst Nichtwohngebäude) */
export function isResidential(b: BuildingObject): boolean {
  const d = b.detailing;
  if (d.type === 'detailed') return d.blocks.some((bl) => bl.floorFunctionIds.some((f) => f === 'apartments') || bl.floorFunctionIds.length === 0 || bl.numberOfFloors > bl.floorFunctionIds.length);
  return true;
}

// ---- Rechnung -----------------------------------------------------------------------------------------------------------------

/**
 * geeignet im Sinne der Solarpflicht: kein Norddach (Abweichung von Süd über 112,5°, also Ostnordost bis Westnordwest) ab 20°
 * bzw. – mit Landesregel – ab 10° (RP) oder über der Höchstneigung (BW 60°); Mindestgröße des Feldes; Terrassen nie
 */
export function suitableFace(f: Pick<RoofFace, 'kind' | 'tilt' | 'azimuth' | 'usable'>, suit: SolarSuitability = { minField: MIN_FIELD }): boolean {
  if (f.kind === 'terrace') return false;
  const min = suit.minFieldSteep !== undefined && f.tilt > 10 ? suit.minFieldSteep : suit.minField;
  if (f.usable < min) return false;
  if (suit.maxTilt !== undefined && f.tilt > suit.maxTilt) return false;
  const northFrom = suit.minFieldSteep !== undefined ? 10 : 20;
  if (f.tilt <= northFrom) return true;
  const dev = Math.abs((((f.azimuth - 180) % 360) + 540) % 360 - 180);
  return dev <= 112.5;
}

const LAYOUT_CACHE = new Map<string, PlacedModule[]>();
/** Kennung der Geometrie einer Fläche (Dreiecke und Kernüberfahrten, auf cm gerundet) */
function geomKey(f: RoofFace): string {
  let h = 0;
  const add = (v: number) => {
    h = (Math.imul(h, 31) + Math.round(v * 100)) | 0;
  };
  for (const v of f.tris) add(v);
  for (const hole of f.holes ?? []) for (const v of hole) add(v);
  return `${f.kind},${f.tris.length},${h}`;
}

export function solarOf(objects: readonly PlotraObject[], opts: Partial<SolarOptions> = {}, duty: SolarDuty | null = null): SolarResult {
  const o: SolarOptions = { ...SOLAR_DEFAULTS, ...opts };
  const rackTilt = o.tilt ?? RACK_TILT[o.racking].def;
  const modArea = o.module.long * o.module.short;
  const buildings = objects.filter((x): x is BuildingObject => x.type === 'building' && x.properties?.isVisible !== false);
  const faces: RoofFace[] = [];
  const residential = new Map<string, boolean>();
  for (const b of buildings) {
    residential.set(b.id, isResidential(b));
    for (const f of roofFacesOf(b, o.margin)) {
      if (f.kind === 'flat' && f.tris.length >= 9) {
        f.rackAzimuth = rackFrame(f, o.racking).azimuth;
        f.rackTilt = rackTilt;
      }
      f.factor = f.kind === 'flat' ? FLAT_FACTOR[o.racking] : f.kind === 'terrace' ? 0 : yieldFactor(f.tilt, f.azimuth);
      if (o.kwhOf && f.kind !== 'terrace') {
        f.kwh = o.kwhOf(f);
        f.factor = f.kwh / KWH_PER_FACTOR;
      }
      f.suitable = suitableFace(f, duty?.suitable);
      faces.push(f);
    }
  }
  const excluded = o.excluded ?? new Set<string>();
  // Module je Fläche einzeln gesetzt (solarLayout.ts); die Modulfläche folgt aus der Zahl
  const layouts = new Map<string, PlacedModule[]>();
  const optKey = `${o.module.long},${o.module.short},${o.racking},${rackTilt},${o.margin}`;
  const layoutOf = (f: RoofFace): PlacedModule[] => {
    let l = layouts.get(f.id);
    if (!l) {
      // Panel, Prüfzeile, Bericht und Szene rechnen dieselben Flächen: Belegung nach Geometrie und Optionen zwischenspeichern
      const key = `${optKey}|${geomKey(f)}`;
      l = LAYOUT_CACHE.get(key);
      if (!l) {
        l = layoutFace(f, { module: o.module, racking: o.racking, tilt: rackTilt, margin: o.margin });
        if (LAYOUT_CACHE.size > 400) LAYOUT_CACHE.delete(LAYOUT_CACHE.keys().next().value!);
        LAYOUT_CACHE.set(key, l);
      }
      layouts.set(f.id, l);
    }
    return l;
  };
  const moduleOf = (f: RoofFace) => layoutOf(f).length * modArea;
  const candidates = faces.filter((f) => !excluded.has(f.id) && f.kind !== 'terrace' && f.usable >= MIN_FIELD);
  // Pflicht je Gebäude (Wohnen / Nichtwohnen); Gebäude unter der Mindest-Dachfläche sind frei
  const scopeOf = new Map<string, ReturnType<SolarDuty['scopeFor']>>();
  for (const b of buildings) {
    const sc = duty?.scopeFor(residential.get(b.id) ?? true) ?? null;
    const roof = faces.filter((f) => f.buildingId === b.id).reduce((s, f) => s + f.area, 0);
    scopeOf.set(b.id, sc && (!sc.minRoofArea || roof >= sc.minRoofArea) ? sc : null);
  }
  const dutyFor = (f: RoofFace) => !!scopeOf.get(f.buildingId);
  const dutyFaces = faces.filter(dutyFor);
  const basisOf = (f: RoofFace) => {
    const sc = scopeOf.get(f.buildingId);
    if (!sc) return 0;
    if (sc.basis === 'gross') return f.area;
    if (sc.basis === 'net') return f.usable;
    return f.suitable ? f.area : 0;
  };
  const basisArea = dutyFaces.reduce((s, f) => s + basisOf(f), 0);
  // ohne Quote (SH): je Gebäude mit geeigneter Fläche ein Modulfeld
  const quota = dutyFaces.every((f) => scopeOf.get(f.buildingId)?.share !== null);
  const required = dutyFaces.reduce((s, f) => {
    const share = scopeOf.get(f.buildingId)?.share;
    return s + (share === null ? 0 : basisOf(f) * (share ?? 0));
  }, 0) + (quota ? 0 : buildings.filter((b) => scopeOf.get(b.id)?.share === null && faces.some((f) => f.buildingId === b.id && f.suitable)).length * MIN_FIELD);
  const credit = (f: RoofFace, module: number) => (dutyFor(f) ? module : 0);

  let picked: { face: RoofFace; moduleArea: number }[];
  if (o.coverage === 'max') picked = candidates.map((f) => ({ face: f, moduleArea: moduleOf(f) }));
  else if (o.coverage === 'sensible') picked = candidates.filter((f) => f.factor >= SENSIBLE_FACTOR).map((f) => ({ face: f, moduleArea: moduleOf(f) }));
  else {
    // Pflicht: beste Flächen zuerst, bis die verlangte Fläche erreicht ist (letzte Fläche nur anteilig)
    picked = [];
    let got = 0;
    for (const f of [...candidates].filter(dutyFor).sort((a, b) => b.factor - a.factor)) {
      if (got >= required - 1e-6) break;
      const m = Math.min(moduleOf(f), required - got);
      if (m < MIN_FIELD && moduleOf(f) >= MIN_FIELD) {
        picked.push({ face: f, moduleArea: Math.min(moduleOf(f), MIN_FIELD) });
        got += MIN_FIELD;
        continue;
      }
      picked.push({ face: f, moduleArea: m });
      got += m;
    }
  }
  const used: UsedFace[] = picked
    .map((p) => {
      const all = layoutOf(p.face);
      const n = Math.min(all.length, Math.ceil(p.moduleArea / modArea - 1e-6));
      const modules = all.slice(0, n);
      return { face: p.face, modules, moduleArea: n * modArea, kwp: (n * o.module.wp) / 1000 };
    })
    .filter((u) => u.modules.length > 0);
  const moduleArea = used.reduce((s, u) => s + u.moduleArea, 0);
  const kwp = used.reduce((s, u) => s + u.kwp, 0);
  const factor = moduleArea ? used.reduce((s, u) => s + u.face.factor * u.moduleArea, 0) / moduleArea : 0;
  const kwhYear = o.kwhOf ? used.reduce((s, u) => s + u.kwp * (u.face.kwh ?? 0), 0) : null;
  const per = new Map<string, { kwp: number; moduleArea: number; count: number }>();
  for (const u of used) {
    const e = per.get(u.face.buildingId) ?? { kwp: 0, moduleArea: 0, count: 0 };
    e.kwp += u.kwp;
    e.moduleArea += u.moduleArea;
    e.count += u.modules.length;
    per.set(u.face.buildingId, e);
  }
  let dutyCheck: SolarDutyCheck | null = null;
  if (duty && dutyFaces.length) {
    const achieved = used.reduce((s, u) => s + credit(u.face, u.moduleArea), 0);
    const possible = candidates.filter((f) => dutyFor(f) && f.suitable).reduce((s, f) => s + moduleOf(f), 0);
    dutyCheck = { basisArea, required, achieved, possible, share: basisArea ? required / basisArea : 0, quota, ok: achieved + 0.5 >= required };
  }
  return {
    faces,
    used,
    moduleArea,
    kwp,
    count: used.reduce((s, u) => s + u.modules.length, 0),
    wp: o.module.wp,
    grossRoof: faces.reduce((s, f) => s + f.area, 0),
    suitableRoof: faces.reduce((s, f) => s + (f.suitable ? f.area : 0), 0),
    factor,
    kwhYear,
    specific: kwhYear !== null && kwp > 0 ? kwhYear / kwp : null,
    duty: dutyCheck,
    perBuilding: buildings.map((b) => ({ buildingId: b.id, kwp: per.get(b.id)?.kwp ?? 0, moduleArea: per.get(b.id)?.moduleArea ?? 0, count: per.get(b.id)?.count ?? 0 }))
  };
}
