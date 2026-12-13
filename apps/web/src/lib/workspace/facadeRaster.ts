// Fassadenraster einer Wand im Editor (Nutzer 13.12.2026): übergeordnetes Raster der Seite aus der Fassadengestaltung (je Himmels-
// richtung wählbar, sonst das allgemeine bzw. die Vorgabe), untergeordnetes Raster der Gestaltung; Striche zum Einblenden beim Ziehen.
import { majorGridOf, minorGridOf, sideOf, type FacadeDesign, type Side } from '../scene/facadeDesign';
import { fpModelToBuilding, fpWallPoint, type FpModel, type PtM } from './floorPlanDto';
import { wallOutside } from '@plotra/planedit/planBalcony';
import { rasterLines, wallRaster, type RasterSpec, type WallRaster } from '@plotra/planedit/planRaster';

export type { RasterSpec, WallRaster };

/** Außennormale einer Wand gebäudelokal; null für unbekannte Wände */
export function wallNormal(part: FpModel, wallId: string): PtM | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  if (!(L > 0.1)) return null;
  const s = wallOutside(part, w);
  const m0 = fpModelToBuilding(part.frame, fpWallPoint(w, L / 2, 0)), m1 = fpModelToBuilding(part.frame, fpWallPoint(w, L / 2, s));
  const n = { x: m1.x - m0.x, y: m1.y - m0.y };
  const l = Math.hypot(n.x, n.y) || 1;
  return { x: n.x / l, y: n.y / l };
}

/** Himmelsrichtung der Wand (Außenseite) */
export function wallSide(part: FpModel, wallId: string, rotationDeg: number): Side | null {
  const n = wallNormal(part, wallId);
  return n ? sideOf(n, rotationDeg) : null;
}

/** Raster der Wand nach der Gestaltung des Gebäudes */
export function rasterSpecFor(design: FacadeDesign | null | undefined, rotationDeg: number, part: FpModel, wallId: string): RasterSpec {
  return { major: majorGridOf(design, wallSide(part, wallId, rotationDeg)), minor: minorGridOf(design) };
}

/** Striche des Rasters quer zur Wand (gebäudelokal): untergeordnet kurz, Feldgrenzen lang, Feldmitten als Marke */
export function rasterTicks(part: FpModel, wallId: string, spec: RasterSpec): { a: PtM; b: PtM; kind: 'minor' | 'major' | 'centre' }[] {
  const w = part.walls.find((x) => x.id === wallId);
  const r = w ? wallRaster(part, wallId, spec) : null;
  if (!w || !r) return [];
  const s = wallOutside(part, w);
  const out0 = (s * w.thickness) / 2;
  const B = (t: number, o: number): PtM => fpModelToBuilding(part.frame, fpWallPoint(w, t, o));
  return rasterLines(r, r.lo, r.hi).map((l) => {
    const len = l.kind === 'major' ? 0.9 : l.kind === 'centre' ? 0.55 : 0.3;
    // vom Innenrand der Wand bis vor die Außenkante
    return { a: B(l.t, -out0), b: B(l.t, out0 + s * len), kind: l.kind };
  });
}
