import { computeStatistics, generateOnParcel } from '../src/index.js';
import { mitredParts } from '../src/layout.js';
import { add, polygonArea, polygonDistance, polygonInside, rotate, segmentRect, type V } from '../src/geometry.js';
import type { Building, ComputeResult, GenerateOnParcelInputs, PlotraObject, Parking, PolylineFootprint, Zone } from '../src/types.js';

export const rect = (w: number, h: number): V[] => [
  { x: -w / 2, y: -h / 2 },
  { x: w / 2, y: -h / 2 },
  { x: w / 2, y: h / 2 },
  { x: -w / 2, y: h / 2 },
];

export function makeZone(polygon: V[], rotation = 0, id = 'zone-test-1', position: V = { x: 0, y: 0 }): Zone {
  return {
    id,
    type: 'zone',
    footprint: { type: 'polygon', polygon },
    transformation: { position, rotation },
    properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
  };
}

export interface Run {
  zone: Zone;
  result: ComputeResult;
  buildings: Building[];
  parkings: Parking[];
  trees: PlotraObject[];
  area: number;
  far: number;
  gfa: number;
  stat: (n: string) => number | undefined;
}

export function run(polygon: V[], inputs: Partial<GenerateOnParcelInputs> = {}, opts: { rotation?: number; seed?: number; id?: string; position?: V } = {}): Run {
  const zone = makeZone(polygon, opts.rotation ?? 0, opts.id, opts.position);
  const result = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed: opts.seed });
  const area = polygonArea(polygon);
  const stats = computeStatistics(result.plotraObjects, area);
  const stat = (n: string) => stats.find((s) => s.name === n)?.value;
  return {
    zone,
    result,
    buildings: result.plotraObjects.filter((o): o is Building => o.type === 'building'),
    parkings: result.plotraObjects.filter((o): o is Parking => o.type === 'parking'),
    trees: result.plotraObjects.filter((o) => o.type === 'tree'),
    area,
    far: stat('FLOOR_AREA_RATIO') ?? 0,
    gfa: stat('GFA') ?? 0,
    stat,
  };
}

export function worldZone(z: Zone): V[] {
  return z.footprint.polygon.map((p) => add(z.transformation.position, rotate(p, z.transformation.rotation)));
}

/** World footprint rectangles of a building (one per centreline segment). */
export function buildingQuads(b: Building): V[][] {
  const fp = b.footprint as PolylineFootprint;
  const pts = fp.points.map((p) => add(b.transformation.position, rotate(p, b.transformation.rotation)));
  const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
  const m = pts.length - 1;
  const quads: V[][] = [];
  for (let i = 0; i < m; i++) {
    quads.push(segmentRect(pts[i], pts[i + 1], fp.width, closed || i > 0 ? fp.width / 2 : 0, closed || i < m - 1 ? fp.width / 2 : 0));
  }
  return quads;
}

/** footprint pieces as drawn (mitred at oblique corners, like the web outline) */
export function buildingOutline(b: Building): V[][] {
  // Vieleck (Kopf an der Spitze, Dok. 121 K2): der Umriss selbst
  const poly = (b.footprint as { type: string; polygon?: V[] }).polygon;
  if (b.footprint.type === 'polygon' && poly) return [poly.map((p) => add(b.transformation.position, rotate(p, b.transformation.rotation)))];
  const fp = b.footprint as PolylineFootprint;
  const pts = fp.points.map((p) => add(b.transformation.position, rotate(p, b.transformation.rotation)));
  const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
  return mitredParts(pts, closed, fp.width).map((p) => p.quad);
}

export function allInside(r: Run, tol = 0.15): boolean {
  const zone = worldZone(r.zone);
  return r.buildings.every((b) => buildingOutline(b).every((q) => polygonInside(q, zone, tol)));
}

export function minBuildingDistance(r: Run): number {
  let d = Infinity;
  for (let i = 0; i < r.buildings.length; i++) {
    for (let j = i + 1; j < r.buildings.length; j++) {
      for (const a of buildingQuads(r.buildings[i])) for (const b of buildingQuads(r.buildings[j])) d = Math.min(d, polygonDistance(a, b));
    }
  }
  return d;
}

export const floorsOf = (r: Run): number[] => r.buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : []));

export const blocksOf = (r: Run) => r.buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks : []));

export function polylineLen(b: Building): number {
  const pts = (b.footprint as PolylineFootprint).points;
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}

export const isClosed = (b: Building): boolean => {
  const pts = (b.footprint as PolylineFootprint).points;
  return pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
};

export const isPointHouse = (b: Building): boolean => {
  const fp = b.footprint as PolylineFootprint;
  return fp.points.length === 2 && fp.width >= 16 && b.detailing.type === 'detailed' && b.detailing.blocks.every((bl) => bl.typologyId.startsWith('AO'));
};
