// Besonnung je Wohnung (Dok. 85 §4, Vorbild Planimetric „Colour by insolation“): Einfärbung „Besonnung je Wohnung“ und
// Kennzahl „Anteil der Wohnungen mit mindestens 1,5 h Sonne am 21. März“ (DIN EN 17037). Rechnet im Browser aus den
// Wohnungsvolumen der Engine (meshDatas) gegen alle Baukörper des Szenarios und die Umgebung – ohne Server, ohne Credits.
import { unitSunHours, unitSunLevel, EN17037_SUN_LEVELS, type SunPrism, type UnitSunInput, type UnitSunLevel } from '@plotra/engine/sun';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { transformPoints } from '../util/geo';
import { meshOutline } from '../scene/unitOutline';
import { ringArea } from './floorPlan';
import { scenarioPrisms } from '../scene/scenarioPrisms';
import { PAL } from '../palette.gen';

export { EN17037_SUN_LEVELS, unitSunLevel, type UnitSunLevel };

/** Schlüssel einer Wohnung: Gebäude und Index ihres Volumens in meshDatas (stabil, solange das Gebäude nicht neu rechnet) */
export const unitSunKey = (buildingId: string, meshIndex: number) => `${buildingId}#${meshIndex}`;

/** Farben der Stufen (Datenfarben 02.12.2026): Petrol gut, Petrol hell mittel, Hellgelb gerade erfüllt, Orange unter dem Mindestwert – wie jede Warnung; keine Rot/Grün-Ampel mehr */
export const UNIT_SUN_COLORS: Record<UnitSunLevel, string> = {
  high: PAL.petrol100,
  medium: PAL.petrol50,
  min: PAL.gelb200,
  fail: PAL.orange500
};
export const UNIT_SUN_NO_DATA = PAL.white;

export interface UnitSunResult {
  /** Stunden je Wohnung (unitSunKey) */
  hours: Map<string, number>;
  /** Wohnungen gesamt und je Stufe */
  count: number;
  byLevel: Record<UnitSunLevel, number>;
}

/** Wohnungen aller sichtbaren Gebäude mit Grundriss in Weltkoordinaten */
export function collectUnits(objects: readonly PlotraObject[]): UnitSunInput[] {
  const out: UnitSunInput[] = [];
  for (const o of objects) {
    if (o.type !== 'building' || o.properties?.isVisible === false) continue;
    const b = o as BuildingObject;
    const d = b.detailing;
    if (d.type !== 'detailed' || !d.meshDatas) continue;
    d.meshDatas.forEach((md, i) => {
      if (md.properties?.type !== 'apartment' || !md.mesh?.positions?.length || !md.mesh.indices?.length) return;
      const ol = meshOutline(md.mesh.positions, md.mesh.indices);
      if (!ol) return;
      // größter Außenring (L-Wohnung = ein Ring); Löcher spielen für die Außenwände keine Rolle
      const outer = ol.rings.filter((r) => ringArea(r) > 0).sort((a, c) => ringArea(c) - ringArea(a))[0];
      if (!outer) return;
      const ring: Point2[] = transformPoints(
        outer.map(([x, y]) => ({ x, y })),
        b.transformation
      );
      out.push({ id: unitSunKey(b.id, i), ring, floorZ: ol.zmin });
    });
  }
  return out;
}

/** Sonnenstunden je Wohnung am 21. März gegen Szenario und Umgebung */
export function computeUnitSun(objects: readonly PlotraObject[], context: readonly { polygon: Point2[]; height: number }[], lonLat: [number, number]): UnitSunResult {
  const units = collectUnits(objects);
  const prisms: SunPrism[] = [...scenarioPrisms(objects), ...context.filter((c) => c.polygon.length >= 3 && c.height > 0).map((c) => ({ polygon: c.polygon, height: c.height }))];
  const [lon, lat] = lonLat;
  const hrs = unitSunHours(units, prisms, { lat, lon, year: new Date().getFullYear() });
  const hours = new Map<string, number>();
  const byLevel: Record<UnitSunLevel, number> = { high: 0, medium: 0, min: 0, fail: 0 };
  units.forEach((u, i) => {
    hours.set(u.id, hrs[i]);
    byLevel[unitSunLevel(hrs[i])]++;
  });
  return { hours, count: units.length, byLevel };
}

/** Farbe einer Wohnung; ohne Ergebnis neutral */
export function unitSunColor(hours: number | undefined): string {
  return hours === undefined ? UNIT_SUN_NO_DATA : UNIT_SUN_COLORS[unitSunLevel(hours)];
}

/** Anteil der Wohnungen mit mindestens dem Mindestwert (1,5 h) in Prozent */
export const unitSunShare = (r: UnitSunResult): number => (r.count ? Math.round((100 * (r.count - r.byLevel.fail)) / r.count) : 0);
