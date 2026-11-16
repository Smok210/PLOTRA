// Baukörper der Gebäude eines Szenarios als Prismen der Sonnenrechnung (@plotra/engine/sun): dieselbe Liste für die
// Sonnenanalyse der App (SunShadowPanel) und – ohne das geplante Gebäude – für die Besonnung des Grundrisses auf dem
// Server (Dok. 49, UMW-B5: gegenseitige Verschattung der Gebäude eines Szenarios).
import type { SunPrism } from '@plotra/engine/sun';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { footprintPolygon, polylineToPolygon, transformPoints } from '../util/geo';
import { buildingHeight } from '../workspace/statistics';

export type ScenarioPrism = SunPrism & { scenario: true; polygon: Point2[] };

/** Sichtbare Gebäude des Szenarios als Prismen (Blöcke detaillierter Gebäude einzeln); `excludeId` wird übergangen. */
export function scenarioPrisms(objects: readonly PlotraObject[], excludeId?: string): ScenarioPrism[] {
  const out: ScenarioPrism[] = [];
  for (const o of objects) {
    if (o.type !== 'building' || o.properties.isVisible === false || o.id === excludeId) continue;
    const b = o as BuildingObject;
    const d = b.detailing;
    if (d.type === 'detailed' && d.blocks.length && b.footprint.type === 'polyline') {
      for (const bl of d.blocks) {
        const poly = transformPoints(polylineToPolygon(bl.centerline, bl.widths?.length ? bl.widths : b.footprint.width, 'center'), b.transformation);
        out.push({ polygon: poly, height: bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight, scenario: true });
      }
    } else out.push({ polygon: transformPoints(footprintPolygon(b.footprint), b.transformation), height: buildingHeight(b), scenario: true });
  }
  return out;
}

/** Prismen der übrigen Gebäude für die Anfrage an den Server (gerundet auf cm, ohne leere/flache) */
export function scenarioPrismsBody(objects: readonly PlotraObject[], buildingId: string): { polygon: Point2[]; height: number }[] {
  const r = (v: number) => Math.round(v * 100) / 100;
  return scenarioPrisms(objects, buildingId)
    .filter((p) => p.polygon.length >= 3 && p.height > 0)
    .map((p) => ({ polygon: p.polygon.map((q) => ({ x: r(q.x), y: r(q.y) })), height: r(p.height) }));
}
