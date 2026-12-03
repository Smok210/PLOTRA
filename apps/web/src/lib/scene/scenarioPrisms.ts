// Baukörper der Gebäude eines Szenarios als Prismen der Sonnenrechnung (@plotra/engine/sun): dieselbe Liste für die
// Sonnenanalyse der App (SunShadowPanel) und – ohne das geplante Gebäude – für die Besonnung des Grundrisses auf dem
// Server (Dok. 49, UMW-B5: gegenseitige Verschattung der Gebäude eines Szenarios).
import type { SunPrism } from '@plotra/engine/sun';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { blockPolygon, footprintPolygon, transformPoints } from '../util/geo';
import { buildingHeight } from '../workspace/statistics';
import { stackParts } from '@plotra/engine/stack';
import { isModelOverlay } from './modelImport';
import { modelPrisms } from './modelPrisms';

/** `solidId` = Objekt in der Szene (3D-Gelände: das Prisma steht auf dessen Sockelhöhe, SceneView.liftOf) */
export type ScenarioPrism = SunPrism & { scenario: true; polygon: Point2[]; solidId?: string };

/** Sichtbare Gebäude des Szenarios als Prismen (Blöcke detaillierter Gebäude einzeln); `excludeId` wird übergangen. */
export function scenarioPrisms(objects: readonly PlotraObject[], excludeId?: string): ScenarioPrism[] {
  const out: ScenarioPrism[] = [];
  for (const o of objects) {
    if (o.type !== 'building' || o.properties.isVisible === false || o.id === excludeId) continue;
    const b = o as BuildingObject;
    const d = b.detailing;
    const st = stackParts(b as any);
    if (st && st.parts.some((p) => p.modified)) {
      // Geschossstapel (Dok. 68): ein Prisma je Teil mit Unter- und Oberkante (Auskragungen werfen Schatten darunter durch)
      for (const p of st.parts) out.push({ polygon: transformPoints(p.polygon, b.transformation), height: p.z1, ...(p.z0 > 0 ? { base: p.z0 } : {}), scenario: true, solidId: o.id });
      continue;
    }
    if (d.type === 'detailed' && d.blocks.length && b.footprint.type === 'polyline') {
      for (const bl of d.blocks) {
        const poly = transformPoints(blockPolygon(bl, b.footprint.width), b.transformation);
        out.push({ polygon: poly, height: bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight, scenario: true, solidId: o.id });
      }
    } else out.push({ polygon: transformPoints(footprintPolygon(b.footprint), b.transformation), height: buildingHeight(b), scenario: true, solidId: o.id });
  }
  // eingefügte 3D-Modelle (Nutzer 03.12.2026): gerasterte Prismen, sobald das Modell geladen ist (modelPrisms.ts)
  for (const o of objects) {
    if (!isModelOverlay(o) || o.properties.isVisible === false || o.id === excludeId) continue;
    for (const p of modelPrisms(o)) out.push({ ...p, solidId: o.id });
  }
  return out;
}

/** Prismen der übrigen Gebäude für die Anfrage an den Server (gerundet auf cm, ohne leere/flache) */
export function scenarioPrismsBody(objects: readonly PlotraObject[], buildingId: string): { polygon: Point2[]; height: number; base?: number }[] {
  const r = (v: number) => Math.round(v * 100) / 100;
  return scenarioPrisms(objects, buildingId)
    .filter((p) => p.polygon.length >= 3 && p.height > 0)
    .map((p) => ({ polygon: p.polygon.map((q) => ({ x: r(q.x), y: r(q.y) })), height: r(p.height), ...(p.base ? { base: r(p.base) } : {}) }));
}
