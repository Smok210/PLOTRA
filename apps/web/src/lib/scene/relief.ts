// 3D terrain relief (terrain model with absolute heights): a height function over the
// scenario plane (x east, y north → metres above the reference point) and the passes that put the scene on it.
//  · solids (buildings, context buildings): lifted as a whole to the lowest terrain point under their base, so they
//    never float (on a slope the high side sits in the ground, like a building dug into the hillside)
//  · flat things (zones, parking, roads, lines, setback areas, parcels, overlays): every vertex lifted (draped)
//  · instanced trees: each instance on its own terrain height
import * as THREE from 'three';
import type { Dem } from './terrain';

export type HeightFn = (x: number, y: number) => number;

/** bilinear height from a DEM (north-up grid over lon/lat bounds) at a lon/lat */
export function demSampler(d: Dem): (lon: number, lat: number) => number {
  const [w, s, e, n] = d.bounds;
  return (lon, lat) => {
    const fx = ((lon - w) / (e - w)) * (d.width - 1);
    const fy = ((n - lat) / (n - s)) * (d.height - 1);
    const x0 = Math.max(0, Math.min(d.width - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(d.height - 1, Math.floor(fy)));
    const x1 = Math.min(d.width - 1, x0 + 1);
    const y1 = Math.min(d.height - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const ty = Math.max(0, Math.min(1, fy - y0));
    const H = (x: number, y: number) => d.heights[y * d.width + x];
    return (H(x0, y0) * (1 - tx) + H(x1, y0) * tx) * (1 - ty) + (H(x0, y1) * (1 - tx) + H(x1, y1) * tx) * ty;
  };
}

const v = new THREE.Vector3();
const inv = new THREE.Matrix4();

/**
 * Lowest terrain height under the base of a solid, so it never floats: on a slope the low corner stands on the ground
 * and the high side sits in the hillside.
 * Only real surface meshes count. Fat lines (LineSegments2) keep their segment data in `instanceStart`; their
 * `position` attribute is a unit quad at the origin and would pin every solid to the terrain height at its own
 * origin (for context buildings: the scene origin). Contact shadows and sprites are skipped as well.
 * Besides the base vertices, points along the base edges are sampled (terrain can dip between two corners).
 */
export function baseHeight(obj: THREE.Object3D, h: HeightFn): number {
  obj.updateWorldMatrix(true, true);
  let minY = Infinity;
  const pts: number[] = [];
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    const g = m.geometry as THREE.BufferGeometry | undefined;
    if (!m.isMesh || !g || (o as THREE.InstancedMesh).isInstancedMesh) return;
    if (g.getAttribute('instanceStart') || o.userData.category === 'contact-shadow' || o.userData.noBase) return;
    const pos = g.getAttribute('position');
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      pts.push(v.x, v.y, v.z);
      if (v.y < minY) minY = v.y;
    }
  });
  if (!pts.length) return 0;
  // base vertices (within 0.6 m of the bottom), de-duplicated on a 0.25 m grid
  const seen = new Set<string>();
  const base: [number, number][] = [];
  for (let i = 0; i < pts.length; i += 3) {
    if (pts[i + 1] > minY + 0.6) continue;
    const key = `${Math.round(pts[i] * 4)},${Math.round(pts[i + 2] * 4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    base.push([pts[i], pts[i + 2]]);
  }
  let best = Infinity;
  for (const [x, z] of base) best = Math.min(best, h(x, -z));
  // interior of the base: a coarse grid over its bounding box, kept to cells that have a base vertex nearby
  if (base.length >= 3) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of base) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    const n = 8;
    const hull = convexHull(base);
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++) {
        const x = x0 + ((x1 - x0) * i) / n;
        const z = z0 + ((z1 - z0) * j) / n;
        if (insideConvex(hull, x, z)) best = Math.min(best, h(x, -z));
      }
  }
  return Number.isFinite(best) ? best : 0;
}

function convexHull(p: [number, number][]): [number, number][] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of s) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (const q of s.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function insideConvex(hull: [number, number][], x: number, z: number): boolean {
  if (hull.length < 3) return false;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9) return false;
  }
  return true;
}

/** drape every vertex of meshes and (fat) lines onto the terrain */
export function drape(obj: THREE.Object3D, h: HeightFn, lift = 0) {
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if ((o as THREE.Sprite).isSprite) {
      const wp = new THREE.Vector3();
      o.getWorldPosition(wp);
      o.position.y += h(wp.x, -wp.z) + lift;
      return;
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const im = o as THREE.InstancedMesh;
      const m = new THREE.Matrix4();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, m);
        v.setFromMatrixPosition(m).applyMatrix4(im.matrixWorld);
        const dy = h(v.x, -v.z) + lift;
        m.elements[13] += dy;
        im.setMatrixAt(i, m);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      return;
    }
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || g.userData.draped) return;
    inv.copy(o.matrixWorld).invert();
    const start = g.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
    if (start && (start as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
      // LineSegmentsGeometry: [sx, sy, sz, ex, ey, ez] per segment in one interleaved buffer
      const arr = start.data.array as Float32Array;
      for (let k = 0; k + 2 < arr.length; k += 3) {
        v.set(arr[k], arr[k + 1], arr[k + 2]).applyMatrix4(o.matrixWorld);
        v.y += h(v.x, -v.z) + lift;
        v.applyMatrix4(inv);
        arr[k] = v.x;
        arr[k + 1] = v.y;
        arr[k + 2] = v.z;
      }
      start.data.needsUpdate = true;
    } else {
      const pos = g.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        v.y += h(v.x, -v.z) + lift;
        v.applyMatrix4(inv);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      pos.needsUpdate = true;
    }
    g.userData.draped = true;
    g.computeBoundingSphere();
    g.computeBoundingBox();
  });
}
