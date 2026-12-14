// 3D terrain relief (terrain model with absolute heights): a height function over the
// scenario plane (x east, y north → metres above the reference point) and the passes that put the scene on it.
//  · solids (buildings, context buildings): lifted as a whole to the lowest terrain point under their base, so they
//    never float (on a slope the high side sits in the ground, like a building dug into the hillside)
//  · flat things (zones, parking, roads, lines, setback areas, parcels, overlays): every vertex lifted (draped)
//  · instanced trees: each instance on its own terrain height
import * as THREE from 'three';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Dem } from './terrain';

export type HeightFn = (x: number, y: number) => number;

/** bilinear height from a DEM (north-up grid over lon/lat bounds) at a lon/lat */
export function demSampler(d: Dem): (lon: number, lat: number) => number {
  const [w, s, e, n] = d.bounds;
  // Felder einmal lesen (das Höhenmodell kann reaktiver Zustand sein; die Funktion läuft für jeden Eckpunkt beim Auflegen)
  const width = d.width, height = d.height, heights = d.heights;
  return (lon, lat) => {
    const fx = ((lon - w) / (e - w)) * (width - 1);
    const fy = ((n - lat) / (n - s)) * (height - 1);
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const ty = Math.max(0, Math.min(1, fy - y0));
    const H = (x: number, y: number) => heights[y * width + x];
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
export function baseHeight(obj: THREE.Object3D, h: HeightFn, mode: 'min' | 'max' = 'min'): number {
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
  // geplante Gebäude (`max`, Nutzer 30.11.2026): Erdgeschoss auf dem höchsten Geländepunkt an den Ecken der Grundfläche, darunter
  // ein Sockel bis zum Gelände – sonst steckte am Hang das Erdgeschoss samt Fenstern im Boden
  if (mode === 'max') {
    let top = -Infinity;
    for (const [x, z] of base) top = Math.max(top, h(x, -z));
    return Number.isFinite(top) ? top : 0;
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

/** längste Kante beim Auflegen auf das Gelände (≈ Maschenweite des Geländenetzes, w/4 m) */
const DRAPE_MAX_EDGE = 3;

/**
 * Flache Dreiecksnetze vor dem Auflegen unterteilen (22.11.2026): Eine Grundstücksfläche aus wenigen großen Dreiecken
 * lag nur an ihren Ecken auf dem Gelände, dazwischen stieß das Gelände durch (Flimmern, weiße Flecken, verdeckte Kontur).
 * Teilt jedes Dreieck an seiner längsten Kante, bis keine Kante länger als DRAPE_MAX_EDGE ist; alle Attribute linear.
 */
export function subdivideFlat(g: THREE.BufferGeometry, maxEdge = DRAPE_MAX_EDGE): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const names = Object.keys(src.attributes).filter((n) => !(src.attributes[n] as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute);
  const attrs = names.map((n) => src.getAttribute(n) as THREE.BufferAttribute);
  const pos = src.getAttribute('position');
  // Laufzeit 14.12.2026: Eckpunkte als ein flaches Zahlenfeld je Ecke (alle Attribute hintereinander) statt verschachtelter Felder –
  // gleiche Teilung, gleiche Mittelwerte; vorher ≈ 0,14 s beim Laden für Grundstücks- und Abstandsflächen
  const sizes = attrs.map((a) => a.itemSize);
  const stride = sizes.reduce((s, k) => s + k, 0);
  const posOff = sizes.slice(0, names.indexOf('position')).reduce((s, k) => s + k, 0);
  const out: number[][] = names.map(() => []);
  const vert = (i: number): Float64Array => {
    const v = new Float64Array(stride);
    let o = 0;
    for (const a of attrs) for (let k = 0; k < a.itemSize; k++) v[o++] = a.array[i * a.itemSize + k] as number;
    return v;
  };
  const mid = (A: Float64Array, B: Float64Array): Float64Array => {
    const M = new Float64Array(stride);
    for (let k = 0; k < stride; k++) M[k] = (A[k]! + B[k]!) / 2;
    return M;
  };
  const len = (A: Float64Array, B: Float64Array) => Math.hypot(A[posOff]! - B[posOff]!, A[posOff + 1]! - B[posOff + 1]!, A[posOff + 2]! - B[posOff + 2]!);
  const push = (V: Float64Array) => {
    let o = 0;
    for (let j = 0; j < sizes.length; j++) {
      const arr = out[j]!;
      for (let k = 0; k < sizes[j]!; k++) arr.push(V[o++]!);
    }
  };
  let budget = 200000; // Schutz gegen riesige Flächen
  const emit = (A: Float64Array, B: Float64Array, C: Float64Array) => {
    const ab = len(A, B);
    const bc = len(B, C);
    const ca = len(C, A);
    const m = Math.max(ab, bc, ca);
    if (m <= maxEdge || budget-- <= 0) {
      push(A);
      push(B);
      push(C);
      return;
    }
    if (m === ab) {
      const M = mid(A, B);
      emit(A, M, C);
      emit(M, B, C);
    } else if (m === bc) {
      const M = mid(B, C);
      emit(A, B, M);
      emit(A, M, C);
    } else {
      const M = mid(C, A);
      emit(A, B, M);
      emit(M, B, C);
    }
  };
  if (pos) for (let i = 0; i + 2 < pos.count; i += 3) emit(vert(i), vert(i + 1), vert(i + 2));
  const res = new THREE.BufferGeometry();
  names.forEach((n, j) => res.setAttribute(n, new THREE.Float32BufferAttribute(out[j]!, attrs[j]!.itemSize, attrs[j]!.normalized)));
  res.groups = [];
  return res;
}

/** Linienpunkte (je Paar ein Segment) so verdichten, dass kein Segment länger als maxEdge ist */
function densifySegments(arr: ArrayLike<number>, maxEdge = DRAPE_MAX_EDGE): number[] {
  const out: number[] = [];
  for (let k = 0; k + 5 < arr.length; k += 6) {
    const a = [arr[k], arr[k + 1], arr[k + 2]];
    const b = [arr[k + 3], arr[k + 4], arr[k + 5]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / maxEdge));
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      out.push(...a.map((x, j) => x + (b[j] - x) * t0), ...a.map((x, j) => x + (b[j] - x) * t1));
    }
  }
  return out;
}

/** drape every vertex of meshes and (fat) lines onto the terrain */
export function drape(obj: THREE.Object3D, h: HeightFn, lift = 0) {
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if ((o as THREE.Sprite).isSprite) {
      const wp = new THREE.Vector3();
      o.getWorldPosition(wp);
      const dy = h(wp.x, -wp.z) + lift;
      o.position.y += dy;
      // Grenzpunkte werden jedes Bild aus userData.base neu gesetzt (SceneView.layoutCornerPoints) – mit anheben
      const base = o.userData.base as THREE.Vector3 | undefined;
      if (base?.isVector3) base.y += dy;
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
    let g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || g.userData.draped) return;
    inv.copy(o.matrixWorld).invert();
    // flache Flächen und lange Linien erst verdichten, damit sie dem Gelände folgen
    const fat = g.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
    if (fat?.isInterleavedBufferAttribute && !g.getAttribute('instanceColorStart') && 'setPositions' in g) {
      // als Segmentpaare setzen (LineGeometry.setPositions erwartet sonst eine Polylinie)
      LineSegmentsGeometry.prototype.setPositions.call(g as LineSegmentsGeometry, densifySegments(fat.data.array as Float32Array));
      // three.js merkt sich die Anzahl der Teilstücke beim ersten Zeichnen (_maxInstanceCount). Wurde die Linie schon einmal
      // gezeichnet (z. B. von der Isometrie-Aufnahme im Dunkelmodus), zeichnete sie danach nur die ersten Stücke (Nutzer 26.11.:
      // Grundstückslinie fast unsichtbar) – Zähler zurücksetzen und den Puffer neu anlegen lassen.
      (g as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
      g.dispose();
    } else if ((o as THREE.Mesh).isMesh && !fat && g.getAttribute('position') && !g.userData.noSubdivide) {
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox && g.boundingBox.max.y - g.boundingBox.min.y < 0.6) {
        const d = subdivideFlat(g);
        if (d.getAttribute('position').count > g.getAttribute('position').count) {
          g.dispose();
          (o as THREE.Mesh).geometry = d;
          g = d;
        }
      }
    } else if ((o as THREE.LineSegments).isLineSegments && !fat) {
      const p = g.getAttribute('position');
      if (p && !g.index) {
        const d = new THREE.BufferGeometry();
        d.setAttribute('position', new THREE.Float32BufferAttribute(densifySegments(p.array as Float32Array), 3));
        g.dispose();
        (o as THREE.LineSegments).geometry = d;
        g = d;
      }
    }
    // flache Lage merken, damit Ebenen beim Ausschalten des Reliefs zurückgelegt werden können (SceneView.setRelief)
    if (g.userData.keepFlat && !g.userData.flatPos) g.userData.flatPos = Float32Array.from(g.getAttribute('position').array as Float32Array);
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
    // gestrichelte breite Linien: Strichlängen nach dem Verdichten neu berechnen
    const fl = o as unknown as { computeLineDistances?: () => void; material?: { dashed?: boolean } };
    if (fl.material?.dashed && typeof fl.computeLineDistances === 'function') fl.computeLineDistances();
  });
}

/**
 * Höhenraster weichzeichnen (04.12.2026, Nutzer: „Relief sieht dreckig/fleckig aus, sehr detailliert“): Das DGM1 trägt
 * Meter-Rauschen, Reste von Gebäudekanten und Interpolationsflecken; die Hangschattierung macht jeden davon sichtbar.
 * Gauß-Näherung aus drei Kastenfiltern (gleitende Summe, O(n) unabhängig vom Radius), `sigmaPx` in Rasterpunkten.
 */
export function blurHeights(h: Float32Array, w: number, ht: number, sigmaPx: number): Float32Array {
  if (!(sigmaPx > 0.3) || w < 3 || ht < 3) return h;
  // drei Kastenfilter gleicher Breite: σ² = 3·((2r+1)² − 1)/12  →  r
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigmaPx * sigmaPx + 1) - 1) / 2));
  let a = Float32Array.from(h);
  let b = new Float32Array(h.length);
  const pass = (src: Float32Array, dst: Float32Array, n: number, lines: number, stride: number, step: number) => {
    for (let l = 0; l < lines; l++) {
      const o = l * stride;
      const at = (i: number) => src[o + Math.min(n - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        dst[o + i * step] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(a, b, w, ht, w, 1); // Zeilen
    pass(b, a, ht, w, 1, w); // Spalten
  }
  return a;
}
