// Kennwerte des Entwurfs für den Soll-Ist-Vergleich (Dok. 75 §4.1) aus der Statistik und den Gebäuden der Variante.
import type { BuildingObject, PlotraObject } from '../types';
import { footprintPolygon, polygonArea } from '../util/geo';
import { buildingFloors, buildingHeight, type ScenarioStatistics } from './statistics';
import type { DesignFigures } from './bplanCompare';

export function designFigures(stats: Pick<ScenarioStatistics, 'areas' | 'ratios'>, objects: PlotraObject[]): DesignFigures {
  const buildings = objects.filter((o): o is BuildingObject => o.type === 'building');
  const floors = buildings.map(buildingFloors).filter((f) => f > 0);
  const heights = buildings.map(buildingHeight).filter((h) => h > 0);
  const foot = buildings.map((b) => polygonArea(footprintPolygon(b.footprint))).filter((a) => a > 0);
  return {
    siteArea: stats.areas.siteArea,
    builtArea: buildings.length ? stats.areas.footprintArea : undefined,
    gfa: buildings.length ? stats.areas.grossFloorArea : undefined,
    grz: buildings.length ? stats.ratios.siteCoverageRatio : undefined,
    gfz: buildings.length ? stats.ratios.floorAreaRatio : undefined,
    storeysMax: floors.length ? Math.max(...floors) : undefined,
    storeysMin: floors.length ? Math.min(...floors) : undefined,
    heightMax: heights.length ? Math.max(...heights) : undefined,
    footprintMax: foot.length ? Math.max(...foot) : undefined,
  };
}
