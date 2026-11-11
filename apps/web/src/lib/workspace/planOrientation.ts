// Ausrichtung des Plan-Blatts (Nutzer 11.11.2026): genordet bzw. an der Gebäudekante ausgerichtet, die der
// Nordrichtung am nächsten kommt – nie mehr „auf dem Kopf“. Kandidaten: Richtung der längsten Umrisskante in
// 90°-Schritten; gewählt wird die Drehung, bei der Norden am wenigsten von „oben“ abweicht (höchstens 45°).
import { rotationToRad } from '../util/geo';
import type { Ring } from './floorPlan';

/** Blattwinkel `ang` (Bogenmaß) für die Abbildung (x, y) → (x·cos(−ang) − y·sin(−ang), −(x·sin(−ang) + y·cos(−ang))). */
export function sheetAngle(ring: Ring | undefined, buildingRotation: number): number {
  let edge = 0;
  if (ring) {
    let best = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > best) {
        best = l;
        edge = Math.atan2(q[1] - p[1], q[0] - p[0]);
      }
    }
  }
  // Norden in Gebäudeachsen
  const r = -rotationToRad(buildingRotation);
  const nx = -Math.sin(r), ny = Math.cos(r);
  let bestAng = edge, bestDev = Infinity;
  for (let k = 0; k < 4; k++) {
    const ang = edge + (k * Math.PI) / 2;
    const c = Math.cos(-ang), s = Math.sin(-ang);
    const X = nx * c - ny * s, Y = -(nx * s + ny * c);
    const dev = Math.abs(Math.atan2(X, -Y)); // 0 = Norden zeigt nach oben
    if (dev < bestDev - 1e-9) {
      bestDev = dev;
      bestAng = ang;
    }
  }
  return bestAng;
}
