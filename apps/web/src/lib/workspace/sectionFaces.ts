// Faces of the sections of a detailed building: outline per section, its outer walls (push/pull grips) and
// the rectangle a pushed section becomes (the section is split off as its own rectangular building – square-ish ones
// get the point house plan with an inner core, see the engine's sectionToTower). World coordinates.
import polygonClipping from 'polygon-clipping';
import type { BuildingObject, Point2 } from '../types';
import { transformPoints } from '../util/geo';

type Ring = [number, number][];

/** rectangles of the strips of a section centreline (corner joints extended by w/2, like the engine) */
function stripRects(cl: Point2[], w0: number, ws?: number[]): Point2[][] {
  const out: Point2[][] = [];
  for (let i = 0; i + 1 < cl.length; i++) {
    const a = cl[i];
    const b = cl[i + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-6) continue;
    // Tiefe je Schenkel: Segment mit eigener Tiefe; über den Knick um die halbe Tiefe des Nachbarsegments verlängert
    const w = ws?.[i] ?? w0;
    const wPrev = ws?.[i - 1] ?? w0;
    const wNext = ws?.[i + 1] ?? w0;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const n = { x: -d.y * (w / 2), y: d.x * (w / 2) };
    const a2 = i > 0 ? { x: a.x - (d.x * wPrev) / 2, y: a.y - (d.y * wPrev) / 2 } : a;
    const b2 = i + 2 < cl.length ? { x: b.x + (d.x * wNext) / 2, y: b.y + (d.y * wNext) / 2 } : b;
    out.push([
      { x: a2.x - n.x, y: a2.y - n.y },
      { x: b2.x - n.x, y: b2.y - n.y },
      { x: b2.x + n.x, y: b2.y + n.y },
      { x: a2.x + n.x, y: a2.y + n.y },
    ]);
  }
  return out;
}

const signedArea = (p: Point2[]) => p.reduce((s, q, i) => s + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0) / 2;

/** world outline of section k (CCW, collinear points removed) */
export function sectionOutline(b: BuildingObject, k: number): Point2[] | null {
  const d = b.detailing;
  if (d.type !== 'detailed' || b.footprint.type !== 'polyline') return null;
  const bl = d.blocks[k];
  if (!bl) return null;
  const rects = stripRects(transformPoints(bl.centerline, b.transformation), b.footprint.width, bl.widths);
  if (!rects.length) return null;
  const rings = rects.map((r) => [r.map((p) => [p.x, p.y] as [number, number])]);
  let u: Ring[][];
  try {
    u = polygonClipping.union(rings[0] as any, ...(rings.slice(1) as any)) as Ring[][];
  } catch {
    return rects[0];
  }
  const outer = u.sort((x, y) => Math.abs(signedArea(y[0].map(([a, c]) => ({ x: a, y: c })))) - Math.abs(signedArea(x[0].map(([a, c]) => ({ x: a, y: c })))))[0]?.[0];
  if (!outer) return null;
  let pts = outer.map(([x, y]) => ({ x, y }));
  if (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) pts.pop();
  pts = pts.filter((q, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length];
    const c = pts[(i + 1) % pts.length];
    return Math.abs((q.x - a.x) * (c.y - q.y) - (q.y - a.y) * (c.x - q.x)) > 1e-4;
  });
  if (signedArea(pts) < 0) pts.reverse();
  return pts;
}

/** world rectangles of all other sections of the building (to skip the joints between sections) */
export function otherSectionRects(b: BuildingObject, k: number): Point2[][] {
  const d = b.detailing;
  if (d.type !== 'detailed' || b.footprint.type !== 'polyline') return [];
  return d.blocks.flatMap((bl, j) => (j === k ? [] : stripRects(transformPoints(bl.centerline, b.transformation), (b.footprint as { width: number }).width, bl.widths)));
}

/** main axis of section k (direction of its first centreline segment, world) */
export function sectionAxis(b: BuildingObject, k: number): Point2 {
  const d = b.detailing;
  const cl = d.type === 'detailed' ? transformPoints(d.blocks[k].centerline, b.transformation) : [];
  if (cl.length < 2) return { x: 1, y: 0 };
  const L = Math.hypot(cl[1].x - cl[0].x, cl[1].y - cl[0].y) || 1;
  return { x: (cl[1].x - cl[0].x) / L, y: (cl[1].y - cl[0].y) / L };
}

/** bounding rectangle of a polygon in the frame of `axis` (4 corners, CCW) */
export function axisRect(poly: Point2[], axis: Point2): Point2[] {
  const n = { x: -axis.y, y: axis.x };
  const u = poly.map((p) => p.x * axis.x + p.y * axis.y);
  const v = poly.map((p) => p.x * n.x + p.y * n.y);
  const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
  return [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ].map(([a, c]) => ({ x: axis.x * a + n.x * c, y: axis.y * a + n.y * c }));
}

const inside = (p: Point2, poly: Point2[]) => {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const c = poly[j];
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) r = !r;
  }
  return r;
};

/** outer walls of section k: edge a→b with outward normal (joints to neighbouring sections are skipped) */
export function sectionWalls(b: BuildingObject, k: number): { a: Point2; b: Point2; n: Point2; mid: Point2 }[] {
  const P = sectionOutline(b, k);
  if (!P) return [];
  const others = otherSectionRects(b, k);
  const out: { a: Point2; b: Point2; n: Point2; mid: Point2 }[] = [];
  P.forEach((a, i) => {
    const c = P[(i + 1) % P.length];
    const L = Math.hypot(c.x - a.x, c.y - a.y);
    if (L < 2) return;
    const n = { x: (c.y - a.y) / L, y: -(c.x - a.x) / L }; // CCW → right normal points outwards
    const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
    const probe = { x: mid.x + n.x * 0.4, y: mid.y + n.y * 0.4 };
    if (others.some((o) => inside(probe, o))) return;
    out.push({ a, b: c, n, mid });
  });
  return out;
}
