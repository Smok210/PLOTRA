// Dächer über freien Polygonen (Dok. 85 §2, Vorbild Planimetric): Walm-, Sattel- und Pultdach über beliebigen Grundrissen per
// Straight Skeleton (CGAL als WASM, npm `straight-skeleton`). Die Linien-Gebäude behalten ihren Querschnitt längs der Mittellinie
// (roofs.ts); hier geht es um Grundrisse ohne Mittellinie (Punkthaus, Solitär, frei gezeichnetes Polygon), die bisher flach blieben.
//
// - Walm: jede Dachfläche gehört zu einer Traufkante; Höhe eines Skeleton-Knotens = Abstand zur Traufe (Skeleton-Zeit) · tan(Neigung).
// - Sattel: wie Walm, aber Dreiecksflächen mit genau zwei Traufpunkten und einer Spitze, die keine andere Dreiecksfläche teilt,
//   werden senkrecht gestellt (Spitze auf die Traufkante projiziert) – so bekommen L-, U- und T-Formen an jedem Flügelende einen
//   Giebel, ohne dass eine Firstrichtung gewählt werden muss. Ein Quadrat (alle Flächen teilen die Spitze) bleibt ein Zeltdach.
// - Pult: eine Ebene quer zur längsten Kante (bzw. umgekehrt), dazu senkrechte Wände an den Kanten.
// - Überstand: der Grundriss wird um `overhang` nach außen versetzt; die Traufe liegt um overhang·tan(Neigung) unter der Wandkrone,
//   damit die Dachfläche genau über der Außenwand durch die Traufhöhe läuft. Die Untersicht schließt den Ring unten.
// Übrige Dachformen werden auf die nächste dieser drei Familien abgebildet (approximateRoofKind).
import * as THREE from 'three';
import type { SkeletonBuilder as SkeletonBuilderT } from 'straight-skeleton';
import type { Point2, Roof } from '../types';

export type SkeletonRoofKind = 'hip' | 'gable' | 'mono';

/** Dachüberstand über freien Polygonen (m) */
export const POLYGON_ROOF_OVERHANG = 0.5;

let ready = false;
let loading: Promise<boolean> | null = null;
/** Bibliothek erst bei Bedarf laden (dynamischer Import): rund 2 MB WASM nicht im Start-Bundle, und Module ohne Browser (Tests,
 *  Server) können SceneView laden, ohne dass die UMD-Bibliothek `self` verlangt */
let Builder: typeof SkeletonBuilderT | null = null;

/** Lädt das WASM-Modul einmal; true, sobald Straight-Skeleton-Dächer gebaut werden können. */
export function initSkeletonRoofs(): Promise<boolean> {
  if (ready) return Promise.resolve(true);
  loading ??= import('straight-skeleton')
    .then(async (m) => {
      const B = (m.SkeletonBuilder ?? (m as unknown as { default: { SkeletonBuilder: typeof SkeletonBuilderT } }).default.SkeletonBuilder) as typeof SkeletonBuilderT;
      await B.init();
      Builder = B;
      return (ready = true);
    })
    .catch(() => false);
  return loading;
}

export const skeletonRoofsReady = () => ready;

/** Dachform-Familie für freie Polygone; null = flach */
export function approximateRoofKind(roof: Roof | undefined): SkeletonRoofKind | null {
  if (!roof || roof.type === 'flat') return null;
  switch (roof.type) {
    case 'hip':
    case 'halfHip':
    case 'pyramid':
    case 'footHip':
    case 'mansardHip':
      return 'hip';
    case 'monopitch':
    case 'splitMonopitch':
    case 'butterfly':
    case 'sawtooth':
      return 'mono';
    default:
      return 'gable';
  }
}

type P3 = [number, number, number];

const area2 = (p: Point2[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0);

/** Punkte bereinigen: doppelte und kollineare Punkte entfernen, gegen den Uhrzeigersinn ausrichten */
export function cleanRing(poly: Point2[]): Point2[] {
  let pts = poly.slice();
  if (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) pts.pop();
  for (let changed = true; changed && pts.length > 3; ) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const ab = Math.hypot(b.x - a.x, b.y - a.y);
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (ab < 0.05 || Math.abs(cross) < 1e-4 * Math.max(1, ab * Math.hypot(c.x - b.x, c.y - b.y))) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  if (area2(pts) < 0) pts = pts.reverse();
  return pts;
}

/** Versatz eines einfachen Polygons (gegen den Uhrzeigersinn) um d nach außen; Gehrung an jeder Ecke (Spitzen begrenzt) */
export function offsetRing(pts: Point2[], d: number): Point2[] {
  if (!d) return pts.slice();
  const n = pts.length;
  return pts.map((b, i) => {
    const a = pts[(i - 1 + n) % n], c = pts[(i + 1) % n];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y) || 1, l2 = Math.hypot(c.x - b.x, c.y - b.y) || 1;
    // Außennormale bei Umlauf gegen den Uhrzeigersinn: (dy, −dx)
    const n1 = { x: (b.y - a.y) / l1, y: -(b.x - a.x) / l1 };
    const n2 = { x: (c.y - b.y) / l2, y: -(c.x - b.x) / l2 };
    const bx = n1.x + n2.x, by = n1.y + n2.y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) return { x: b.x + n1.x * d, y: b.y + n1.y * d };
    const cos = (n1.x * n2.x + n1.y * n2.y + 1) / 2; // cos²(halber Winkel)
    const k = d / Math.sqrt(Math.max(cos, 0.0625)); // Gehrung höchstens 4·d
    return { x: b.x + (bx / bl) * k, y: b.y + (by / bl) * k };
  });
}

function tri(out: number[], a: P3, b: P3, c: P3, hint: P3) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * nx + ny * ny + nz * nz < 1e-12) return;
  const flip = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0;
  out.push(...a, ...(flip ? c : b), ...(flip ? b : c));
}

/** Ebenes Vieleck (Fächer über eine 2D-Triangulierung) mit Normale zur Seite von `hint` */
function face(out: number[], pts: P3[], hint: P3) {
  if (pts.length < 3) return;
  if (pts.length === 3) return tri(out, pts[0], pts[1], pts[2], hint);
  // in die Ebene projizieren: die Achse mit dem größten Anteil der Flächennormale (Newell) fällt weg
  let ax = 0, ay = 0, az = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    ax += (p[1] - q[1]) * (p[2] + q[2]);
    ay += (p[2] - q[2]) * (p[0] + q[0]);
    az += (p[0] - q[0]) * (p[1] + q[1]);
  });
  (ax = Math.abs(ax)), (ay = Math.abs(ay)), (az = Math.abs(az));
  const proj = pts.map((p) => (az >= ax && az >= ay ? new THREE.Vector2(p[0], p[1]) : ax >= ay ? new THREE.Vector2(p[1], p[2]) : new THREE.Vector2(p[0], p[2])));
  const tris = THREE.ShapeUtils.triangulateShape(proj, []);
  for (const [i, j, k] of tris) tri(out, pts[i], pts[j], pts[k], hint);
}

function skeletonFaces(ring: Point2[]) {
  const coords = [...ring, ring[0]].map((p) => [p.x, p.y]);
  if (!Builder) return null;
  try {
    return Builder.buildFromPolygon([coords]);
  } catch {
    return null;
  }
}

/**
 * Dach über einem freien Polygon als Dreiecke `[x, y, z, …]` (gebäudelokal, z über der Wandkrone). null = flach (keine passende
 * Form, Modul noch nicht geladen oder Skeleton gescheitert).
 */
export function polygonRoofTriangles(polygon: Point2[], roof: Roof | undefined, overhang = POLYGON_ROOF_OVERHANG): number[] | null {
  const kind = approximateRoofKind(roof);
  if (!kind || !roof || roof.type === 'flat') return null;
  const wall = cleanRing(polygon);
  if (wall.length < 3) return null;
  const a = Math.abs(area2(wall)) / 2;
  if (a < 4 || a > 20000) return null;
  const angle = Math.min(75, Math.max(3, roof.angle));
  const tan = Math.tan((angle * Math.PI) / 180);
  const eave = cleanRing(offsetRing(wall, overhang));
  const dz = -overhang * tan;
  const out: number[] = [];

  if (kind === 'mono') {
    // längste Kante = Traufe; Gefälle senkrecht dazu, mit `flipped` umgekehrt
    let best = 0, bi = 0;
    eave.forEach((p, i) => {
      const q = eave[(i + 1) % eave.length];
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      if (l > best) (best = l), (bi = i);
    });
    const p = eave[bi], q = eave[(bi + 1) % eave.length];
    let nx = -(q.y - p.y) / best, ny = (q.x - p.x) / best; // nach innen (gegen den Uhrzeigersinn: links)
    const dist = (r: Point2) => (r.x - p.x) * nx + (r.y - p.y) * ny;
    let d0 = 0;
    if ((roof as { flipped?: boolean }).flipped) {
      const dmax = Math.max(...eave.map(dist));
      nx = -nx;
      ny = -ny;
      d0 = -dmax;
    }
    const z = (r: Point2) => dz + ((r.x - p.x) * nx + (r.y - p.y) * ny - d0) * tan;
    const top: P3[] = eave.map((r) => [r.x, r.y, z(r)]);
    face(out, top, [-nx * tan, -ny * tan, 1]);
    // senkrechte Wände von der Traufebene bis zur Dachfläche
    eave.forEach((r, i) => {
      const s = eave[(i + 1) % eave.length];
      const zr = z(r) - dz, zs = z(s) - dz;
      if (zr < 1e-3 && zs < 1e-3) return;
      const hint: P3 = [s.y - r.y, -(s.x - r.x), 0];
      face(out, [[r.x, r.y, dz], [s.x, s.y, dz], [s.x, s.y, z(s)], [r.x, r.y, z(r)]], hint);
    });
  } else {
    const sk = skeletonFaces(eave);
    if (!sk || !sk.polygons.length) return null;
    const v: P3[] = sk.vertices.map(([x, y, t]) => [x, y, dz + t * tan]);
    const eaveV = (i: number) => sk.vertices[i][2] < 1e-6;
    if (kind === 'gable') {
      // Dreiecksflächen (zwei Traufpunkte + Spitze): Spitze auf die Traufkante, wenn keine andere Dreiecksfläche sie teilt
      const tris = sk.polygons.filter((f) => f.length === 3 && f.filter(eaveV).length === 2);
      const apexUse = new Map<number, number>();
      for (const f of tris) {
        const apex = f.find((i) => !eaveV(i))!;
        apexUse.set(apex, (apexUse.get(apex) ?? 0) + 1);
      }
      const moved = new Set<number>();
      for (const f of tris) {
        const apex = f.find((i) => !eaveV(i))!;
        if (apexUse.get(apex) !== 1 || moved.has(apex)) continue;
        const [e0, e1] = f.filter(eaveV).map((i) => sk.vertices[i]);
        const ex = e1[0] - e0[0], ey = e1[1] - e0[1];
        const l2 = ex * ex + ey * ey;
        if (l2 < 1e-9) continue;
        const [ax, ay] = sk.vertices[apex];
        const t = Math.min(1, Math.max(0, ((ax - e0[0]) * ex + (ay - e0[1]) * ey) / l2));
        v[apex] = [e0[0] + ex * t, e0[1] + ey * t, v[apex][2]];
        moved.add(apex);
      }
    }
    for (const f of sk.polygons) {
      const pts = f.map((i) => v[i]);
      // Normale: Außennormale der Traufkante + oben – passt für geneigte Flächen (n·tan, 1) und senkrechte Giebel (n)
      // Traufkante in Umlaufrichtung: die ersten n Skeleton-Knoten sind die Ringpunkte in Eingabereihenfolge
      const n = eave.length;
      let [i0, i1] = f.filter(eaveV);
      let hint: P3 = [0, 0, 1];
      if (i1 !== undefined) {
        if (i0 === (i1 + 1) % n) [i0, i1] = [i1, i0];
        const e = [sk.vertices[i0], sk.vertices[i1]];
        const ex = e[1][0] - e[0][0], ey = e[1][1] - e[0][1];
        const l = Math.hypot(ex, ey) || 1;
        hint = [ey / l, -ex / l, 1]; // Ring gegen den Uhrzeigersinn: außen = (dy, −dx)
      }
      face(out, pts, hint);
    }
  }
  // Untersicht des Überstands: Ring zwischen Traufe und Außenwand auf Traufhöhe, nach unten
  if (overhang > 0) {
    const shape = eave.map((p) => new THREE.Vector2(p.x, p.y));
    const hole = wall.map((p) => new THREE.Vector2(p.x, p.y)).reverse();
    const tris = THREE.ShapeUtils.triangulateShape(shape, [hole]);
    const all = [...eave, ...wall.slice().reverse()];
    for (const [i, j, k] of tris) tri(out, [all[i].x, all[i].y, dz], [all[j].x, all[j].y, dz], [all[k].x, all[k].y, dz], [0, 0, -1]);
  }
  return out.length ? out : null;
}

/** Höchster Punkt des Dachs über der Wandkrone (m) – für Abstandsflächen und Höhenangaben */
export function polygonRoofRise(polygon: Point2[], roof: Roof | undefined): number {
  const t = polygonRoofTriangles(polygon, roof, 0);
  if (!t) return 0;
  let m = 0;
  for (let i = 2; i < t.length; i += 3) m = Math.max(m, t[i]);
  return m;
}

/** `polygonRoofTriangles` auf Traufhöhe `top` als three-Geometrie (x, z, −y) */
export function polygonRoofGeometry(polygon: Point2[], top: number, roof: Roof | undefined, overhang = POLYGON_ROOF_OVERHANG): THREE.BufferGeometry | null {
  const t = polygonRoofTriangles(polygon, roof, overhang);
  if (!t) return null;
  const pos = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    pos[i] = t[i];
    pos[i + 1] = top + t[i + 2];
    pos[i + 2] = -t[i + 1];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}
