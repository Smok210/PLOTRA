// Fassade bearbeiten, detaillierte Ansicht (Nutzer 13.12.2026: „neben der schematischen Darstellung auch eine detaillierte wie im
// Fassadentool bzw. 3D“): dieselben Bauteile wie das 3D (FacadeRecord aus buildingFacade, gezeichnet von elevationView), beschränkt
// auf die Flächen einer Fassadenseite (EditSide) und in deren Ansichtskoordinaten u (m nach rechts ab dem linken Ende der Seite).
import type { PtM } from './floorPlanDto';
import type { FacadeRecord } from '../scene/facade3d';
import type { ResolvedDesign } from '../scene/facadeDesign';
import { elevationView, type ElevPrim } from '../scene/facadeElevation';
import type { ShadowPoly } from '../scene/facadeShade';
import type { EditSide } from './facadeEditModel';

const dot = (p: PtM, q: PtM): number => p.x * q.x + p.y * q.y;
/** gleiche Richtung wie die Seite und in ihrer Flucht (± 1,5 m wie facadeSides) */
const PLANE = 1.6;
/** so weit darf die Fläche des Volumens vor der Wand der Seite liegen (Laubengang) */
const REACH = 3;

/** Teil des Records, der zur Seite gehört: Flächen gleicher Richtung in ihrer Flucht, Öffnungen und Balkonplatten davor */
export function sideRecord(rec: FacadeRecord, side: Pick<EditSide, 'n' | 'e' | 'd' | 'origin' | 'width'>): FacadeRecord {
  // Flucht der Flächen: die der Seite, sonst die nächste gleicher Richtung (Laubengang: Volumen bis zur Gangkante, Wand dahinter)
  const same = (n: PtM): boolean => dot(n, side.n) > 0.985;
  const planes = rec.walls.filter((w) => same(w.face.n)).map((w) => dot(w.face.a, side.n));
  const near = planes.sort((p, q) => Math.abs(p - side.d) - Math.abs(q - side.d))[0];
  const c = near !== undefined && Math.abs(near - side.d) >= PLANE && Math.abs(near - side.d) < REACH ? near : side.d;
  const onPlane = (n: PtM, a: PtM): boolean => same(n) && Math.abs(dot(a, side.n) - c) < PLANE;
  const lo = side.origin - 0.6, hi = side.origin + side.width + 0.6;
  // und über der Seite (eine Fläche des Volumens kann breiter sein als die Seite; den Rest schneidet das Blatt ab)
  const faceOk = (f: { n: PtM; a: PtM; b: PtM }): boolean => {
    if (!onPlane(f.n, f.a)) return false;
    const ua = dot(f.a, side.e), ub = dot(f.b, side.e);
    return Math.max(ua, ub) > lo && Math.min(ua, ub) < hi;
  };
  return {
    ...rec,
    walls: rec.walls.filter((w) => faceOk(w.face)),
    cuts: rec.cuts.filter((c) => faceOk(c.face)),
    parapets: rec.parapets.filter((p) => faceOk(p.face)),
    trims: rec.trims.filter((t) => faceOk(t.face)),
    openings: rec.openings.filter((o) => (o.face ? faceOk(o.face) : onPlane(o.n, o.a))),
    // Platten vor der Seite: liegen vor der Flucht, längs der Seite und in ihrer Breite (Balkone der Nachbarseiten bleiben weg)
    slabs: rec.slabs.filter((s) => {
      if (s.ring.length < 3) return false;
      const dd = s.ring.map((p) => dot(p, side.n) - side.d), uu = s.ring.map((p) => dot(p, side.e));
      if (Math.min(...dd) < -PLANE || Math.max(...dd) > 4 || Math.max(...dd) < 0.05) return false;
      if (Math.max(...uu) < lo || Math.min(...uu) > hi) return false;
      return Math.max(...uu) - Math.min(...uu) >= 0.6 * (Math.max(...dd) - Math.min(...dd));
    }),
  };
}

export interface SideElevation {
  /** Zeichenelemente, x bereits in u der Seite */
  prims: ElevPrim[];
  /** Schatten (u der Seite) und Tiefe, bis zu der Elemente unter den Schatten liegen */
  shadows: ShadowPoly[];
  front: number;
}

/** detaillierte Ansicht einer Seite; null, wenn dort keine Wandfläche liegt */
export function sideElevation(rec: FacadeRecord, design: ResolvedDesign, side: Pick<EditSide, 'n' | 'e' | 'd' | 'origin' | 'width'>, rotationDeg = 0): SideElevation | null {
  const r = sideRecord(rec, side);
  if (!r.walls.length) return null;
  // elevationView misst x längs (−n.y, n.x) = e der Seite: u = x − origin
  const v = elevationView(r, design, side.n, rotationDeg);
  const prims = v.prims.map((p) => ({ ...p, rings: p.rings.map((ring) => ring.map(([x, z]) => [x - side.origin, z] as [number, number])) }));
  const shadows = v.shadows.map((s) => ({ ...s, ring: s.ring.map(([x, z]) => [x - side.origin, z] as [number, number]) }));
  return { prims, shadows, front: v.front };
}

/** SVG-Pfad eines Zeichenelements in Blattkoordinaten */
export function primPath(p: ElevPrim, X: (u: number) => number, Y: (z: number) => number): string {
  return p.rings.map((r) => 'M' + r.map(([x, z]) => `${X(x).toFixed(1)},${Y(z).toFixed(1)}`).join('L') + 'Z').join('');
}
