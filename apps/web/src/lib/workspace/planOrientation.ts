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

/** Winkel auf (−π, π] */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Gemeinsame Blattdrehung aller Häuser (Nutzer 11.12.2026: „Der Grundriss sollte automatisch zum Bildschirmrand ausgerichtet sein“):
 * Weltwinkel θ – das Blatt zeigt die Welt um θ im Uhrzeigersinn gedreht (θ = 0: genordet). Jedes Haus schlägt die Richtung seiner
 * längsten Umrisskante vor (in 90°-Schritten gleichwertig); es gewinnt die Richtung, an der die meiste Grundfläche ausgerichtet ist,
 * davon die 90°-Lage, bei der Norden am wenigsten von oben abweicht.
 */
export function autoViewAngle(houses: readonly { ring: Ring | undefined; rotation: number }[]): number {
  const cand: { a: number; w: number }[] = [];
  for (const h of houses) {
    if (!h.ring || h.ring.length < 3) continue;
    let best = 0, edge = 0, area = 0;
    for (let i = 0; i < h.ring.length; i++) {
      const p = h.ring[i], q = h.ring[(i + 1) % h.ring.length];
      area += p[0] * q[1] - q[0] * p[1];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > best) { best = l; edge = Math.atan2(q[1] - p[1], q[0] - p[0]); }
    }
    cand.push({ a: edge + rotationToRad(h.rotation), w: Math.abs(area) / 2 });
  }
  if (!cand.length) return 0;
  // gleichwertig in 90°-Schritten, 2° Spiel
  const q = (a: number) => wrap(4 * a) / 4;
  let pick = cand[0].a, score = -1;
  for (const c of cand) {
    const s = cand.reduce((t, o) => t + (Math.abs(wrap(4 * (o.a - c.a))) < (4 * 2 * Math.PI) / 180 ? o.w : 0), 0);
    if (s > score + 1e-9) { score = s; pick = c.a; }
  }
  // Blatt dreht die Welt um θ im Uhrzeigersinn: die gewählte Kante waagrecht, wenn θ ≡ Kantenwinkel (mod 90°)
  return wrap(q(pick));
}

/** Weltwinkel θ, bei dem ein Haus wie früher im Einzelblatt liegt (an seiner Kante, Norden höchstens 45° von oben) */
export function houseViewAngle(ring: Ring | undefined, rotation: number): number {
  return wrap(sheetAngle(ring, rotation) + rotationToRad(rotation));
}

/** Blatt (θ, Ursprung o in Weltkoordinaten): Welt → Blatt, y nach unten */
export function viewTf(theta: number, o: { x: number; y: number } = { x: 0, y: 0 }): (wx: number, wy: number) => [number, number] {
  const c = Math.cos(theta), s = Math.sin(theta);
  return (wx, wy) => { const x = wx - o.x, y = wy - o.y; return [x * c + y * s, -(-x * s + y * c)]; };
}
