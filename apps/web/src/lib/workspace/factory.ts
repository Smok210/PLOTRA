// Erzeugung neuer PlotraObjects aus Zeichenergebnissen.
import type { BuildingObject, PlotraObject, ParkObject, ParkingObject, Point2, RoadObject, TerrainModObject, TreeObject, TreeRowObject, ZoneObject } from '../types';
import { TERRAIN_MOD_DEFAULTS } from '../scene/terrainMod';
import { PARK_DEFAULTS, ROW_DEFAULTS, TREE_DEFAULTS, type ParkSettings, type RowSettings, type TreeSettings } from './vegetation';
import type { DrawResult } from '../scene/drawTool';
import { FIRST_FLOOR_HEIGHT, FLOOR_HEIGHT } from '../scene/drawTool';
import { useOf } from '@plotra/engine/uses';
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
  terrain: 'Terrain modelling',
  park: 'Park',
  'tree-row': 'Tree row',
  tree: 'Single tree'
};

/** Werte für neue Vegetationsobjekte (aus dem Werkzeug-Panel) */
export interface VegetationDefaults {
  park: ParkSettings;
  row: RowSettings;
  tree: TreeSettings;
}
const VEG_DEFAULTS: VegetationDefaults = { park: PARK_DEFAULTS, row: ROW_DEFAULTS, tree: TREE_DEFAULTS };

/**
 * Nutzung des Erdgeschosses zu einer Hauptnutzung (Dok. 132 §4): Wohnen mit Gewerbe im EG wie bisher; Büro, Hotel und alle
 * übrigen Nutzungen nutzen auch das EG selbst (Foyer, Lobby, Halle)
 */
export function groundUseFor(use: string | null | undefined): string {
  return !use || use === 'apartments' ? 'commercial' : use;
}

/** Geschosse eines neuen Gebäudes: Hauptnutzung `use` (fehlt = Wohnen) in den Obergeschossen, EG nach `groundUseFor` oder `eg` */
export function basicFloors(n: number, use?: string | null, eg?: string | null) {
  const main = use || 'apartments';
  const ground = eg || groundUseFor(main);
  // Geschosshöhen: Wohnen wie bisher, andere Nutzungen nach ihrem Profil (Büro 3,75 m, Hotel 3,1 m, EG 4,5 m …)
  const p = main === 'apartments' ? null : useOf(main);
  const reg = p ? p.floorHeight.regular : FLOOR_HEIGHT;
  const g0 = ground === 'commercial' ? FIRST_FLOOR_HEIGHT : p ? p.floorHeight.ground : FLOOR_HEIGHT;
  return Array.from({ length: Math.max(1, n) }, (_, i) => ({
    height: i === 0 ? g0 : reg,
    functionId: i === 0 ? ground : main
  }));
}

export function createFromDraw(r: DrawResult, zoneTool: ZoneTool, existing: PlotraObject[], veg: VegetationDefaults = VEG_DEFAULTS, use?: string | null): PlotraObject {
  const props = { isLocked: false, isVisible: true };
  if (r.kind === 'point') {
    const tree: TreeObject = {
      id: uid(),
      type: 'tree',
      transformation: { position: { x: +r.point.x.toFixed(3), y: +r.point.y.toFixed(3) }, rotation: 0 },
      properties: { ...props, planted: true, treeHeight: veg.tree.height, crownDiameter: veg.tree.crown }
    };
    return tree;
  }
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
      detailing: { type: 'basic', floors: basicFloors(r.floors, use), niaToGfaRatio: 0.8 },
      transformation: { position: { x: c.x, y: c.y, z: 0 }, rotation: 0 },
      targets: { targetUnitDistribution: { targetDistribution: DEFAULT_UNIT_DISTRIBUTION.map((e) => ({ ...e })) } },
      properties: { ...props }
    };
    return b;
  }
  if (r.kind === 'road' && zoneTool === 'tree-row') {
    const c = centroid(r.points);
    const row: TreeRowObject = {
      id: uid(),
      type: 'treeRow',
      // Breite = Krone: Auswahl/Treffer und Lageplan zeigen das Band, das die Reihe einnimmt
      footprint: { type: 'polyline', points: rel(r.points, c), width: Math.max(2, +(veg.row.height * 0.6).toFixed(1)), alignment: 'center' },
      transformation: { position: c, rotation: 0 },
      properties: { ...props, name: nextName(t('Tree row'), existing, 'treeRow'), treeSpacing: veg.row.spacing, treeHeight: veg.row.height }
    };
    return row;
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
      properties: { ...props, type: 'ground-parking', name: nextName('Parking', existing, 'parking'), areaPerParkingSpot: 25, drawn: true }
    };
    return p;
  }
  if (zoneTool === 'terrain') {
    // Plateauhöhe setzt der Viewport nach dem Zeichnen (mittlere Geländehöhe in der Fläche, m ü. NN)
    const m: TerrainModObject = {
      id: uid(),
      type: 'terrainMod',
      footprint,
      transformation,
      properties: { ...props, name: nextName(t('Terrain modelling'), existing, 'terrainMod'), level: 0, slope: TERRAIN_MOD_DEFAULTS.slope, mode: TERRAIN_MOD_DEFAULTS.mode, profile: TERRAIN_MOD_DEFAULTS.profile, width: TERRAIN_MOD_DEFAULTS.width }
    };
    return m;
  }
  if (zoneTool === 'park') {
    const d = veg.park;
    const p: ParkObject = {
      id: uid(),
      type: 'park',
      footprint,
      transformation,
      properties: { ...props, name: nextName('Park', existing, 'park'), treeSpacing: d.spacing, treeHeight: d.height, heightVariation: d.variation, edgeDistance: d.edge, seed: d.seed }
    };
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
    case 'terrainMod':
      return String(o.properties.name ?? t('Terrain modelling'));
    case 'treeRow':
      return String(o.properties.name ?? t('Tree row'));
    case 'tree':
      return o.properties.planted ? t('Single tree') : t('Tree');
    default: {
      // trimmed name if present, otherwise the type label
      const n = String((o.properties as Record<string, unknown>)?.name ?? '').trim();
      return n || (o.type === 'imageOverlay' ? t('Image overlay') : o.type === 'cadOverlay' ? t('Drawing') : o.type === 'modelOverlay' ? t('3D model') : o.type);
    }
  }
}
