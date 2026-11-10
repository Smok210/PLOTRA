/**
 * Door swing sectors (Phase C Fixer 2): the quarter disc a hinged leaf sweeps, in the same geometry as the drawing
 * (export/drawModel doorPrims): hinge on the swing-side wall face at centre ± clearWidth/2 (hinge 'a' towards the wall
 * end a), radius clearWidth, from the wall normal into `swingInto` towards the opening. Sliding doors and doors without
 * a known wall have no sector. Used by placeDoors (no two leaves in one corner, G1 „geschlossen“: Diele→Wohnen and
 * Wohnen→Küche crossed) and by the golden check noDoorSwingOverlap.
 */
import type { Door, Mm, Rect, Vec2, Wall } from '@/model';

export interface SwingSector {
  doorId: string;
  hinge: Vec2;
  r: Mm;
  /** unit vector of the wall normal into the swing room */
  n: Vec2;
  /** unit vector along the wall from the hinge towards the opening */
  o: Vec2;
}

const inRects = (x: number, y: number, rs: readonly Rect[]) => rs.some((r) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1);

/** Swing sector of a door, or null (sliding door, no wall, zero-length wall). */
export function swingSector(d: Pick<Door, 'id' | 'center' | 'clearWidth' | 'hinge' | 'swing' | 'swingInto'>, wall: Pick<Wall, 'a' | 'b' | 'thickness'> | undefined, swingRoomRects: readonly Rect[] | undefined): SwingSector | null {
  if (!wall || d.swing === 'sliding') return null;
  const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
  if (len <= 0) return null;
  const dir = { x: (wall.b.x - wall.a.x) / len, y: (wall.b.y - wall.a.y) / len };
  const nrm = { x: -dir.y, y: dir.x };
  const probe = wall.thickness / 2 + 100;
  let side: 1 | -1 = 1;
  if (swingRoomRects && swingRoomRects.length) {
    if (inRects(d.center.x + nrm.x * probe, d.center.y + nrm.y * probe, swingRoomRects)) side = 1;
    else if (inRects(d.center.x - nrm.x * probe, d.center.y - nrm.y * probe, swingRoomRects)) side = -1;
  }
  const s = d.hinge === 'a' ? -1 : 1;
  const half = d.clearWidth / 2;
  const face = (side * wall.thickness) / 2;
  const hinge = { x: d.center.x + dir.x * s * half + nrm.x * face, y: d.center.y + dir.y * s * half + nrm.y * face };
  return { doorId: d.id, hinge, r: d.clearWidth, n: { x: nrm.x * side, y: nrm.y * side }, o: { x: -dir.x * s, y: -dir.y * s } };
}

/** Is point p strictly inside sector q (1 mm tolerance at the edges)? */
function inSector(p: Vec2, q: SwingSector): boolean {
  const vx = p.x - q.hinge.x;
  const vy = p.y - q.hinge.y;
  return Math.hypot(vx, vy) < q.r - 1 && vx * q.n.x + vy * q.n.y > 1 && vx * q.o.x + vy * q.o.y > 1;
}

/** Samples (9 radii × 9 angles, as in the review) of sector a lying inside sector b. 0 = no overlap. */
export function swingOverlap(a: SwingSector, b: SwingSector): number {
  if (Math.hypot(a.hinge.x - b.hinge.x, a.hinge.y - b.hinge.y) >= a.r + b.r) return 0;
  let n = 0;
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
    const rho = (a.r * (i + 0.5)) / 9;
    const th = ((j + 0.5) / 9) * (Math.PI / 2);
    const p = { x: a.hinge.x + rho * (Math.cos(th) * a.n.x + Math.sin(th) * a.o.x), y: a.hinge.y + rho * (Math.cos(th) * a.n.y + Math.sin(th) * a.o.y) };
    if (inSector(p, b)) n++;
  }
  return n;
}

/** Overlap in both directions (a small sector inside a large one counts too). */
export function swingsCollide(a: SwingSector, b: SwingSector): boolean {
  return swingOverlap(a, b) > 0 || swingOverlap(b, a) > 0;
}
