// Fassade im Bericht (Dok. 76 §12, Stufe 1): je Gebäude dieselbe Fassade wie im 3D (Viewport.svelte, Darstellung „Fassade aus dem
// Grundriss“: buildingFacade bzw. simpleFacade mit Gestaltung und Geschossstapel), aufgezeichnet für Ansichten und Kennzahlen.
// Immer mit Wandschicht – unabhängig von der Färbung im 3D.

import { stackParts } from '@plotra/engine/stack';
import { buildingFacade, emptyRecord, simpleFacade, type FacadeOptions, type FacadeRecord } from '../scene/facade3d';
import { resolveDesign, type FacadeDesign, type ResolvedDesign } from '../scene/facadeDesign';
import { fallbackOrderOf } from '../scene/officeFacade';
import { addNeighbours, elevationViews, type ElevationView } from '../scene/facadeElevation';
import { facadeStats, type FacadeStats } from '../scene/facadeStats';
import type { BuildingObject } from '../types';
import { footprintPolygon, rotatePoint, rotationToRad } from '../util/geo';
import { roomDaylightRows, type DaylightLaw, type RoomDaylightRow } from './daylightLaw';
import type { FpVariant } from './floorPlanDto';

export interface FacadeReportBuilding {
  building: BuildingObject;
  design: ResolvedDesign;
  rec: FacadeRecord;
  views: ElevationView[];
  stats: FacadeStats;
  /** Belichtung der Aufenthaltsräume (ein Regelgeschoss je Abschnitt); leer ohne Grundriss */
  daylight: RoomDaylightRow[];
  /** Gebäude hat Grundrisse (sonst nur Wandschicht und Dach) */
  withPlans: boolean;
}

/** Fassade eines Gebäudes für den Bericht; null, wenn das Gebäude keine Wandfläche hat */
export function facadeReportOf(o: BuildingObject, plans: readonly { blockIndex: number; variant: FpVariant }[], law: DaylightLaw, context?: FacadeOptions['context'], neighbours?: readonly { polygon: readonly { x: number; y: number }[]; height: number }[]): FacadeReportBuilding | null {
  const design = resolveDesign(o.properties?.facadeDesign as FacadeDesign | undefined, fallbackOrderOf(o));
  const rec = emptyRecord(design);
  const d = o.detailing;
  const st = stackParts(o as never);
  const rot = o.transformation.rotation ?? 0;
  if (d.type === 'detailed') {
    buildingFacade(d.blocks, plans, d.meshDatas, { proxy: false, floorsOf: st ? (bi) => st.firstModified.get(bi) : undefined, parts: st?.parts, design, record: rec, rotation: rot, context });
  } else {
    // einfaches Volumen wie im 3D: Volumen in 3-m-Geschossen, sonst die Geschosse des Grundtyps
    const n = d.type === 'volume' ? Math.max(1, Math.round(d.height / 3)) : 0;
    const heights = d.type === 'basic' ? d.floors.map((f) => f.height) : Array.from({ length: n }, (_, i) => (i < n - 1 ? 3 : Math.max(0.5, d.height - 3 * (n - 1))));
    simpleFacade(footprintPolygon(o.footprint), heights, !d.roof || d.roof.type === 'flat', { proxy: false, parts: st?.parts, design, record: rec, rotation: rot, context });
  }
  if (!rec.walls.length) return null;
  const views = elevationViews(rec, design, rot);
  // Nachbarn in der Abwicklung (Dok. 76 §21): Umgebungsgebäude in gebäudelokale Lage
  if (neighbours?.length) {
    const rad = rotationToRad(rot), pos = o.transformation.position;
    addNeighbours(views, rec, neighbours.map((n) => ({ height: n.height, polygon: n.polygon.map((p) => rotatePoint({ x: p.x - pos.x, y: p.y - pos.y }, -rad)) })));
  }
  return {
    building: o,
    design,
    rec,
    views,
    stats: facadeStats(rec, design, rot),
    daylight: plans.flatMap((p) => roomDaylightRows(p.blockIndex, p.variant, law)),
    withPlans: plans.length > 0,
  };
}
