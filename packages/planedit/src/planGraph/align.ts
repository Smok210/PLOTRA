// Raumpolygone der Variante auf die Wände des Bauteilmodells legen.
//
// An schiefen Ecken richtet der Generator Wände nach (Nebenräume rechtwinklig in ihrem Raster, Innenwände gedrehter Wohnungen gerade,
// DTO 71), das Polygon des Nachbarraums behält aber Ecken aus der Gelenkabbildung: eine Kante läuft gerade über einen Knick der Wand
// hinweg, Raumgrenze und Wand liegen mit verschiedenem Winkel übereinander (Nutzer 13.12.2026: „Bei verzerrten Grundrissen sollte die
// Raumgrenze und Wand exakt übereinander liegen“). Die lichte Fläche aus dem Wandgraph ist die Grenze, die die Wände zeichnen; sie
// ersetzt das Polygon, wenn beide denselben Raum meinen (Fläche fast gleich) und nur in der Form abweichen. Die Flächenangabe
// (`areaM2`) bleibt die des Generators.

import type { FpModel, FpUnit, FpVariant, PtM } from '../floorPlanDto.js';
import { pointInRing, ringDist, signedArea, type Pt } from './geom.js';
import { faceAt, graphAndFaces } from './faces.js';
import { minusLinings } from './match.js';
import { ringB, toBuilding } from './sync.js';

/** Abweichung, ab der das Polygon ersetzt wird, und höchstens zulässige (darüber meinen beide nicht dieselbe Grenze) */
const MIN_DEV_M = 0.02;
const MAX_DEV_M = 0.6;
/** Flächen beider Ringe: höchstens so weit auseinander */
const AREA_REL = 0.08;
/** kleine Räume (Abstellraum 1,9 m², Nutzer 13.12.2026): Abweichung bis zu dieser Fläche zulässig, auch über AREA_REL */
const AREA_ABS_M2 = 0.4;

const ptsOf = (r: readonly PtM[]): Pt[] => r.map((q) => [q.x, q.y] as Pt);
const areaOf = (r: readonly PtM[]): number => Math.abs(signedArea(ptsOf(r)));
/** größter Abstand eines Eckpunkts des einen Rings vom anderen (beide Richtungen) */
function deviation(a: readonly PtM[], b: readonly PtM[]): number {
  const A = ptsOf(a), B = ptsOf(b);
  let d = 0;
  for (const p of A) d = Math.max(d, ringDist(p, B));
  for (const p of B) d = Math.max(d, ringDist(p, A));
  return d;
}

const cache = new WeakMap<object, FpVariant>();

/** Variante mit Raumpolygonen auf den Modellwänden; ohne Modell oder ohne Abweichung dieselbe Variante */
export function alignRoomPolygons<V extends Pick<FpVariant, 'model' | 'units'>>(v: V): V {
  const hit = cache.get(v);
  if (hit) return hit as unknown as V;
  let units: FpUnit[] | null = null;
  const parts = (v.model ?? []) as FpModel[];
  for (const md of parts) {
    if (!md?.walls?.length || !md.rooms?.length || md.skew?.rectified) continue;
    let faces;
    try { faces = graphAndFaces(md.walls as never).faces; } catch { continue; }
    for (const r of md.rooms) {
      const f = faceAt(faces, r.at as Pt);
      if (!f || f.pinched || !f.clear.length || f.clearHoles.length) continue;
      // nur Flächen mit genau diesem Raum (offene Grenzen verbinden sonst zwei Räume zu einer Fläche)
      if (md.rooms.some((o) => o !== r && f === faceAt(faces, o.at as Pt))) continue;
      const atB = toBuilding(md.frame, r.at as Pt);
      const src = units ?? v.units;
      // kleinstes Polygon mit dem Punkt (das der Garage umschließt die Nebenräume)
      let hitU = -1, hitR = -1, hitA = Infinity;
      for (let ui = 0; ui < src.length; ui++) {
        const rs = src[ui]!.rooms;
        for (let ri = 0; ri < rs.length; ri++) {
          if (!(rs[ri]!.polygon?.length >= 3) || !pointInRing([atB.x, atB.y], ptsOf(rs[ri]!.polygon))) continue;
          const a = areaOf(rs[ri]!.polygon);
          if (a < hitA) { hitA = a; hitU = ui; hitR = ri; }
        }
      }
      if (hitU < 0) continue;
      const old = src[hitU]!.rooms[hitR]!.polygon;
      let poly: PtM[];
      try { poly = ringB(md.frame, minusLinings(md, f).ring); } catch { continue; }
      if (poly.length < 3) continue;
      const a0 = areaOf(old), a1 = areaOf(poly);
      if (!(a0 > 0) || Math.abs(a1 - a0) > Math.max(AREA_REL * a0, AREA_ABS_M2)) continue;
      const dev = deviation(old, poly);
      if (dev < MIN_DEV_M || dev > MAX_DEV_M) continue;
      if (!units) units = v.units.map((u) => ({ ...u, rooms: u.rooms.slice() }));
      units[hitU]!.rooms[hitR] = { ...units[hitU]!.rooms[hitR]!, polygon: poly };
    }
  }
  const out = units ? ({ ...v, units } as V) : v;
  cache.set(v, out as unknown as FpVariant);
  return out;
}
