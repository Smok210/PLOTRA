// Erzeugung neuer PlotraObjects aus Zeichenergebnissen.
import type { BuildingObject, PlotraObject, ParkObject, ParkingObject, Point2, RoadObject, ZoneObject } from '../types';
import type { DrawResult } from '../scene/drawTool';
import { FIRST_FLOOR_HEIGHT, FLOOR_HEIGHT } from '../scene/drawTool';
import { centroid } from '../util/geo';
import { uid } from '../util/math';
import type { ZoneTool } from './store.svelte';
import { DEFAULT_UNIT_DISTRIBUTION } from '../far';
import { t } from '../i18n/index.svelte';

const rel = (pts: Point2[], c: Point2) => pts.map((p) => ({ x: +(p.x - c.x).toFixed(3), y: +(p.y - c.y).toFixed(3) }));

export const ZONE_LABEL: Record<ZoneTool, string> = {
  'site-boundary': 'Site boundary',
  'generative-zone': 'Generative zone',
  'statistics-zone': 'Statistics zone',
  'google-clip': 'Hide in Google 3D',
  parking: 'Parking',
  road: 'Road',
  park: 'Park'
};

export function basicFloors(n: number) {
  return Array.from({ length: Math.max(1, n) }, (_, i) => ({
    height: i === 0 ? FIRST_FLOOR_HEIGHT : FLOOR_HEIGHT,
    functionId: i === 0 ? 'commercial' : 'apartments'
  }));
}

export function createFromDraw(r: DrawResult, zoneTool: ZoneTool, existing: PlotraObject[]): PlotraObject {
  const props = { isLocked: false, isVisible: true };
  if (r.kind === 'building') {
    const pts = r.mode === 'polyline' ? r.points : r.polygon;
    const c = centroid(pts);
    const b: BuildingObject = {
      id: uid(),
      type: 'building',
      footprint:
        r.mode === 'polyline'
          ? { type: 'polyline', points: rel(r.points, c), width: r.width, alignment: r.alignment }
          : { type: 'polygon', polygon: rel(r.polygon, c) },
      detailing: { type: 'basic', floors: basicFloors(r.floors), niaToGfaRatio: 0.8 },
      transformation: { position: { x: c.x, y: c.y, z: 0 }, rotation: 0 },
      targets: { targetUnitDistribution: { targetDistribution: DEFAULT_UNIT_DISTRIBUTION.map((e) => ({ ...e })) } },
      properties: { ...props }
    };
    return b;
  }
  if (r.kind === 'road') {
    const c = centroid(r.points);
    const road: RoadObject = {
      id: uid(),
      type: 'road',
      footprint: { type: 'polyline', points: rel(r.points, c), width: r.width, alignment: 'center' },
      transformation: { position: c, rotation: 0 },
      properties: { ...props, roadType: 'street', name: nextName('Road', existing, 'road') }
    };
    return road;
  }
  const c = centroid(r.polygon);
  const footprint = { type: 'polygon' as const, polygon: rel(r.polygon, c) };
  const transformation = { position: c, rotation: 0 };
  if (zoneTool === 'parking') {
    const p: ParkingObject = {
      id: uid(),
      type: 'parking',
      footprint,
      transformation,
      properties: { ...props, type: 'ground-parking', name: nextName('Parking', existing, 'parking'), areaPerParkingSpot: 25 }
    };
    return p;
  }
  if (zoneTool === 'park') {
    const p: ParkObject = { id: uid(), type: 'park', footprint, transformation, properties: { ...props, name: nextName('Park', existing, 'park') } };
    return p;
  }
  const z: ZoneObject = {
    id: uid(),
    type: 'zone',
    footprint,
    transformation,
    properties: { ...props, type: zoneTool as ZoneObject['properties']['type'], name: nextName(ZONE_LABEL[zoneTool], existing, 'zone', zoneTool) }
  };
  return z;
}

function nextName(base: string, existing: PlotraObject[], type: string, sub?: string) {
  const n = existing.filter((o) => o.type === type && (!sub || (o.properties as any).type === sub)).length + 1;
  return `${base} ${n}`;
}

/** number of a building in the scenario (1, 2, …) – registered by the workspace store (reactive there) */
let buildingNumber: (id: string) => number = () => 0;
export function registerBuildingNumbering(fn: (id: string) => number): void {
  buildingNumber = fn;
}

export function objectLabel(o: PlotraObject): string {
  switch (o.type) {
    case 'building': {
      // Nutzer 11.11.2026: „Haus 1“, „Haus 2“ … statt „Detailliertes Gebäude“ (gleichnamig bei mehreren Gebäuden)
      const name = String((o.properties as Record<string, unknown>)?.name ?? '').trim();
      if (name) return name;
      const n = buildingNumber(o.id);
      return n > 0 ? `${t('House')} ${n}` : t('Building');
    }
    case 'zone':
      return String(o.properties.name ?? t(ZONE_LABEL[o.properties.type]));
    case 'parking':
      return String(o.properties.name ?? t('Parking'));
    case 'road':
      return String(o.properties.name ?? t('Road'));
    case 'park':
      return String(o.properties.name ?? t('Park'));
    case 'tree':
      return t('Tree');
    default: {
      // trimmed name if present, otherwise the type label
      const n = String((o.properties as Record<string, unknown>)?.name ?? '').trim();
      return n || (o.type === 'imageOverlay' ? t('Image overlay') : o.type);
    }
  }
}
