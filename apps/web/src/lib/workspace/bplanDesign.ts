// Kennwerte des Entwurfs für den Soll-Ist-Vergleich (Dok. 75 §4.1) aus der Statistik und den Gebäuden der Variante.
import type { BuildingObject, PlotraObject } from '../types';
import { footprintPolygon, lonLatToLocal, polygonArea, transformPoints } from '../util/geo';
import type { BplanWindow } from './bplanTypes';
import { windowShare } from './bplanCompare';
import { buildingFloors, buildingHeight, type ScenarioStatistics } from './statistics';
import type { DesignFigures } from './bplanCompare';

/** Baufenster (Länge/Breite) in lokale Meter der Szene */
export const windowsLocal = (windows: BplanWindow[] | undefined, referencePoint: [number, number]): [number, number][][] =>
  (windows ?? []).map((w) => w.ring.map(([lon, lat]) => {
    const p = lonLatToLocal(lon, lat, referencePoint);
    return [p.x, p.y] as [number, number];
  }));

/** `windows`: übernommene Baufenster in lokalen Metern der Szene (windowsLocal); ohne sie fehlt der Anteil im Baufenster */
export function designFigures(stats: Pick<ScenarioStatistics, 'areas' | 'ratios'>, objects: PlotraObject[], windows: [number, number][][] = []): DesignFigures {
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
    windowShare: windows.length ? windowShare(buildings.map((b) => transformPoints(footprintPolygon(b.footprint), b.transformation).map((p) => [p.x, p.y] as [number, number])), windows) : undefined,
  };
}
