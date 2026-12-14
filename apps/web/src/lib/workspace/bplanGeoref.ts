// Lage der Planzeichnung im Gelände (Dok. 75 §5.4, Stufe 4): aus der Einpassung (BplanGeoref) die Lage des Blatts als
// Unterlage in der Szene. Reine Funktionen; Formeln wie apps/api/src/lib/site/bplanLocate.ts (toGround).
import type { BplanGeoref } from './bplanTypes';
import { lonLatToLocal } from '../util/geo';
import type { Point2 } from '../types';

/** Meter je PDF-Punkt beim Maßstab 1:M */
export const metresPerPoint = (scale: number): number => (scale * 0.0254) / 72;

const M_PER_DEG = 111_320;

/** Blattpunkt (PDF-Punkte ab oben links) → Länge/Breite */
export function sheetToLonLat(g: BplanGeoref, xPt: number, yPt: number): [number, number] {
  const mpp = metresPerPoint(g.scale);
  const a = (-g.rot * Math.PI) / 180;
  const dx = xPt * mpp - g.ox;
  const dy = yPt * mpp - g.oy;
  const e = (dx * Math.cos(a) - dy * Math.sin(a)) / g.k;
  const n = -(dx * Math.sin(a) + dy * Math.cos(a)) / g.k;
  return [g.origin[0] + e / (M_PER_DEG * Math.cos((g.origin[1] * Math.PI) / 180)), g.origin[1] + n / M_PER_DEG];
}

export interface SheetPlacement {
  /** Mitte des Blatts in lokalen Metern der Szene */
  center: Point2;
  /** Blattgröße im Gelände (m) */
  width: number;
  height: number;
  /** Drehung in Grad, Konvention der Szene (gegen den Uhrzeigersinn) */
  rotation: number;
}

/** Lage des ganzen Blatts als Bildunterlage: Mitte, Größe und Drehung relativ zum Bezugspunkt der Szene */
export function sheetPlacement(g: BplanGeoref, referencePoint: [number, number]): SheetPlacement {
  const mpp = metresPerPoint(g.scale);
  // Teilblatt einer Collage: nur der passende Ausschnitt
  const r = g.crop ?? { x: 0, y: 0, w: g.sheet.w, h: g.sheet.h };
  const [lon, lat] = sheetToLonLat(g, r.x + r.w / 2, r.y + r.h / 2);
  return { center: lonLatToLocal(lon, lat, referencePoint), width: (r.w * mpp) / g.k, height: (r.h * mpp) / g.k, rotation: g.rot };
}
