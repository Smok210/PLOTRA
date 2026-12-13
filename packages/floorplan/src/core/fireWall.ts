/**
 * RFC 018 §1 – Brandwand an der Innenecke (§ 30 Abs. 2 Nr. 2, Abs. 6 SächsBO / Art. 28 Abs. 2, 6 BayBO / § 30 MBO).
 * Shared by the report (rules/checks/law LBO-BRANDWAND-ECKE) and the partition (gen/floor/segmentDP), so that both
 * measure the same: a Winkelbau (one joint, two rectilinear arms) longer than `maxSpacing` along its axis needs an inner
 * Brandwand; candidates are lines across an arm that cut no unit, core or circulation space and no door, keep a stair on
 * both sides and sections ≤ maxSpacing. `d` = distance of the line from the inner corner along the arm.
 * Axis length = Σ arm lengths + joint width [ANNAHME BKG-H].
 */
import type { Arm, JointCell, Mm, Rect, Vec2 } from '@/model';

export interface FireWallPlate {
  arms: readonly Arm[];
  joints: readonly JointCell[];
  isRectilinear: boolean;
}

export interface FireWallCut {
  armId: string;
  axis: 'x' | 'y';
  /** line coordinate (x for an x-arm, y for a y-arm), LOCAL */
  pos: Mm;
  /** distance from the inner corner along the arm */
  d: Mm;
}

const TOL = 50;

/**
 * Länge eines Arms entlang der Gebäudeachse: von der Gelenkkante weg gemessen. Ein Stummel am Eckquadrat (kürzer als tief, z. B.
 * der Eckabschnitt einer 15 m tiefen Ecke: 4,4 m × 14,3 m) hat seine Längsachse quer zum Bau – `a.length` wäre dort die Gebäudetiefe
 * (Messung 13.12.2026: drei Mal 14,3 m = 42,9 m > 40 m, jede Ecke ab 14,5 m Tiefe scheiterte an LBO-BRANDWAND-ECKE). Ohne Gelenk: `a.length`.
 */
function armAxisLength(a: Arm, joints: readonly JointCell[]): Mm {
  const r = a.rect;
  for (const j of joints) {
    const q = j.rect;
    const overY = Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0) > TOL;
    const overX = Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0) > TOL;
    if (overY && (Math.abs(r.x0 - q.x1) <= TOL || Math.abs(r.x1 - q.x0) <= TOL)) return r.x1 - r.x0;
    if (overX && (Math.abs(r.y0 - q.y1) <= TOL || Math.abs(r.y1 - q.y0) <= TOL)) return r.y1 - r.y0;
  }
  return a.length;
}

/** Axis length of the plate (Σ arm lengths along the building axis + joint widths). */
export function plateAxisLength(plate: FireWallPlate): Mm {
  return plate.arms.reduce((t, a) => t + armAxisLength(a, plate.joints), 0) + plate.joints.reduce((t, j) => t + Math.min(j.rect.x1 - j.rect.x0, j.rect.y1 - j.rect.y0), 0);
}

/** The two arms of a plain L (one joint, one x-arm and one y-arm, rectilinear), else null. */
export function lArms(plate: FireWallPlate): { ax: Arm; ay: Arm; joint: JointCell } | null {
  if (plate.joints.length !== 1 || !plate.isRectilinear) return null;
  const joint = plate.joints[0] as JointCell;
  const arms = joint.armIds.map((id) => plate.arms.find((a) => a.id === id));
  const ax = arms.find((a) => a?.longAxis === 'x');
  const ay = arms.find((a) => a?.longAxis === 'y');
  return ax && ay ? { ax, ay, joint } : null;
}

/** The arm's edge at the joint and the direction away from it. */
export function jointEdge(a: Arm, joint: JointCell): { at: Mm; dir: 1 | -1 } {
  return a.longAxis === 'x'
    ? (Math.abs(a.rect.x0 - joint.rect.x1) <= TOL ? { at: a.rect.x0, dir: 1 } : { at: a.rect.x1, dir: -1 })
    : (Math.abs(a.rect.y0 - joint.rect.y1) <= TOL ? { at: a.rect.y0, dir: 1 } : { at: a.rect.y1, dir: -1 });
}

/** Inner corner of a plain L. */
export function innerCorner(ax: Arm, ay: Arm, joint: JointCell): Vec2 {
  return { x: jointEdge(ax, joint).at, y: jointEdge(ay, joint).at };
}

/**
 * Admissible Brandwand lines of a plain L, best (largest d) first. `units` = axis rects per unit, `cores` = rects per
 * core, `circulation` = corridor/gallery rects, `doors` = door centres (a door on the line is an opening in the wall).
 */
export function fireWallCuts(
  plate: FireWallPlate, units: readonly (readonly Rect[])[], cores: readonly (readonly Rect[])[], circulation: readonly Rect[],
  doors: readonly Vec2[], maxSpacing: Mm,
): FireWallCut[] {
  const l = lArms(plate);
  if (!l) return [];
  const { ax, ay, joint } = l;
  const jw = Math.min(joint.rect.x1 - joint.rect.x0, joint.rect.y1 - joint.rect.y0);
  const out: FireWallCut[] = [];
  for (const a of [ax, ay]) {
    const e = jointEdge(a, joint);
    const other = a === ax ? ay : ax;
    const lo = a.longAxis === 'x' ? a.rect.y0 : a.rect.x0;
    const hi = a.longAxis === 'x' ? a.rect.y1 : a.rect.x1;
    const along = (r: Rect): [Mm, Mm] => (a.longAxis === 'x' ? [r.x0, r.x1] : [r.y0, r.y1]);
    const inBand = (r: Rect) => {
      const [p, q] = a.longAxis === 'x' ? [r.y0, r.y1] : [r.x0, r.x1];
      return q > lo + TOL && p < hi - TOL;
    };
    const cuts = new Set<Mm>([e.at]);
    for (const rs of units) for (const q of rs) if (inBand(q)) for (const v of along(q)) cuts.add(v);
    for (const c of [...cuts].sort((p, q) => p - q)) {
      const t = (c - e.at) * e.dir;
      if (t < -TOL || t > a.length + TOL) continue;
      const crosses = (r: Rect) => {
        const [p, q] = along(r);
        return inBand(r) && p < c - TOL && q > c + TOL;
      };
      if (units.some((rs) => rs.some(crosses)) || cores.some((rs) => rs.some(crosses)) || circulation.some(crosses)) continue;
      if (doors.some((p) => {
        const u = a.longAxis === 'x' ? p.x : p.y;
        const v = a.longAxis === 'x' ? p.y : p.x;
        return Math.abs(u - c) <= 200 && v > lo && v < hi;
      })) continue;
      const sideOf = (r: Rect) => (((along(r)[0] + along(r)[1]) / 2 - c) * e.dir > 0 ? 1 : -1);
      // a unit with rooms on both sides of the line (within the arm band) would span the wall
      if (units.some((rs) => new Set(rs.filter(inBand).map(sideOf)).size > 1)) continue;
      // every section keeps a stair (cores outside the arm band belong to the near section)
      const coreSides = cores.map((rs) => (rs[0] && inBand(rs[0]) ? sideOf(rs[0]) : -1));
      if (!coreSides.includes(1) || !coreSides.includes(-1)) continue;
      const tt = Math.max(0, t);
      if (tt + jw + other.length > maxSpacing + TOL || a.length - tt > maxSpacing + TOL) continue;
      out.push({ armId: a.id, axis: a.longAxis, pos: c, d: tt });
    }
  }
  return out.sort((p, q) => q.d - p.d || p.pos - q.pos);
}

/** Facade walls at the inner corner without openings on `len` from the corner: 'x' (wall of the x-arm), 'y', both. */
export function blindCornerWalls(plate: FireWallPlate, windows: readonly Vec2[], len: Mm): ('x' | 'y')[] {
  const l = lArms(plate);
  if (!l) return [];
  const K = innerCorner(l.ax, l.ay, l.joint);
  const ex = jointEdge(l.ax, l.joint);
  const ey = jointEdge(l.ay, l.joint);
  const out: ('x' | 'y')[] = [];
  if (!windows.some((w) => Math.abs(w.y - K.y) <= 600 && (w.x - K.x) * ex.dir >= -TOL && (w.x - K.x) * ex.dir <= len)) out.push('x');
  if (!windows.some((w) => Math.abs(w.x - K.x) <= 600 && (w.y - K.y) * ey.dir >= -TOL && (w.y - K.y) * ey.dir <= len)) out.push('y');
  return out;
}
