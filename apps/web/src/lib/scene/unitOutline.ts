// Fugenfreie Darstellung zusammengesetzter Flächen im 3D-Modell (Nutzer 13.11.2026 „Konturen bei L-Wohnungen nicht
// erzeugen"). Die Engine liefert Wohnungen und Baukörper als Quader je Teilrechteck (L-Wohnung = zwei Quader, Eck-
// abschnitt = ein Quader je Streifen). Daraus entstanden Kanten an den inneren Fugen: EdgesGeometry und die Streifen-
// umrisse (block-outline, floor-slab) zeichneten die Stoßflächen mit, und die Innenflächen der Quader schimmerten an
// der Fuge durch. Hier: der vereinigte Umriss (boundaryRings) und ein Filter, der Fugenkanten verwirft.
import { boundaryRings, bottomTriangles, ringArea, type P, type Ring } from '../workspace/floorPlan';

/** Toleranz (m): die Engine rundet auf mm */
const ON_EDGE = 0.01;

/** vereinigter Grundriss eines Quader-Netzes (Engine-Koordinaten x, y; z oben) und seine Höhenlage */
export function meshOutline(positions: number[], indices: number[]): { rings: Ring[]; zmin: number; zmax: number } | null {
  if (!positions.length || !indices.length) return null;
  let zmin = Infinity;
  let zmax = -Infinity;
  for (let i = 2; i < positions.length; i += 3) {
    zmin = Math.min(zmin, positions[i]);
    zmax = Math.max(zmax, positions[i]);
  }
  const tris = bottomTriangles(positions, indices);
  if (!tris.length) return null;
  const rings = boundaryRings(tris);
  if (!rings.length) return null;
  // Plausibilität: die Ringe müssen die Unterseite flächengleich abbilden, sonst lieber die Quader behalten
  const triArea = tris.reduce((s, t) => s + Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0])) / 2, 0);
  const rArea = rings.reduce((s, r) => s + ringArea(r), 0);
  if (triArea <= 0 || Math.abs(Math.abs(rArea) - triArea) > Math.max(0.01 * triArea, 0.01)) return null;
  return { rings, zmin, zmax };
}

/** Anzahl der Quader eines Engine-Netzes (8 Ecken je Quader, siehe pushBox) */
export const boxCount = (positions: number[]) => Math.round(positions.length / 24);

function distToSegment(p: P, a: P, b: P): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

const onBoundary = (p: P, rings: Ring[]) => rings.some((r) => r.some((a, i) => distToSegment(p, a, r[(i + 1) % r.length]) < ON_EDGE));
const atCorner = (p: P, rings: Ring[]) => rings.some((r) => r.some((a) => Math.hypot(p[0] - a[0], p[1] - a[1]) < ON_EDGE));

/**
 * Fugenkanten aus Liniensegmenten im three-Format (je Segment sx, sy, sz, ex, ey, ez; three y = Höhe, Grundriss (x, −z))
 * entfernen. `rings` = vereinigter Umriss derselben Fläche in Engine-Koordinaten.
 * - waagerechte Kante: bleibt nur, wenn sie auf dem Umriss liegt (Mitte und Enden auf einer Umrisskante) – eine Kante
 *   quer durch das Innere ist die Stoßfuge zweier Teilrechtecke;
 * - senkrechte Kante: bleibt nur an einer Umrissecke – mitten in einer geraden Fassade ist sie die Fuge;
 * - geneigte Kanten (Dächer) bleiben unverändert.
 */
export function dropSeamSegments(segs: number[], rings: Ring[]): number[] {
  if (!rings.length) return segs;
  const out: number[] = [];
  for (let i = 0; i + 5 < segs.length; i += 6) {
    const a: P = [segs[i], -segs[i + 2]];
    const b: P = [segs[i + 3], -segs[i + 5]];
    const dz = Math.abs(segs[i + 4] - segs[i + 1]);
    const dxy = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let keep = true;
    if (dz < 1e-3 && dxy > 1e-3) {
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      keep = onBoundary(m, rings) && onBoundary(a, rings) && onBoundary(b, rings);
    } else if (dxy < 1e-3 && dz > 1e-3) keep = atCorner(a, rings);
    if (keep) for (let k = 0; k < 6; k++) out.push(segs[i + k]);
  }
  return out;
}
