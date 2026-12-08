// Umgebungsgebäude an der Kante des 3D-Ausschnitts zuschneiden (22.11.2026, wie Hektars cutBounds).
// Schnittebenen im Shader ließen die Gebäude hohl erscheinen; hier wird die Geometrie selbst an den vier senkrechten
// Ebenen des Ausschnitts beschnitten und jede Schnittfläche geschlossen (Deckel aus den Schnittlinien, trianguliert).
import * as THREE from 'three';

/** Ausschnitt in Weltkoordinaten (x Ost, z = −Nord) */
export interface CutBox {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
}

type V = [number, number, number];
interface Plane {
  axis: 0 | 2;
  /** +1: behalten wo coord ≥ value; −1: wo coord ≤ value */
  sign: 1 | -1;
  value: number;
}

const EPS = 1e-6;
const dist = (p: V, pl: Plane) => pl.sign * (p[pl.axis] - pl.value);
const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** ragt die Geometrie über den Ausschnitt? */
export function crossesBox(geo: THREE.BufferGeometry, box: CutBox): boolean {
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  return b.min.x < box.xMin || b.max.x > box.xMax || b.min.z < box.zMin || b.max.z > box.zMax;
}

/** schneidet ein Polygon an einer Ebene; liefert den Rest und die neue Kante auf der Ebene (falls entstanden) */
function clipPoly(poly: V[], pl: Plane): { out: V[]; seg: [V, V] | null } {
  const out: V[] = [];
  const cuts: V[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = dist(a, pl);
    const db = dist(b, pl);
    if (da >= -EPS) out.push(a);
    if ((da >= -EPS) !== (db >= -EPS)) {
      const p = lerp(a, b, da / (da - db));
      out.push(p);
      cuts.push(p);
    }
  }
  return { out: out.length >= 3 ? out : [], seg: cuts.length === 2 ? [cuts[0], cuts[1]] : null };
}

/** Schnittlinien zu geschlossenen Ringen verketten (Endpunkte auf 1 mm gerundet) */
function chain(segs: [V, V][]): V[][] {
  const key = (p: V) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;
  const adj = new Map<string, { p: V; to: { k: string; i: number }[] }>();
  segs.forEach(([a, b], i) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return;
    if (!adj.has(ka)) adj.set(ka, { p: a, to: [] });
    if (!adj.has(kb)) adj.set(kb, { p: b, to: [] });
    adj.get(ka)!.to.push({ k: kb, i });
    adj.get(kb)!.to.push({ k: ka, i });
  });
  const used = new Set<number>();
  const rings: V[][] = [];
  const open: V[][] = [];
  for (const [start, node] of adj) {
    for (const first of node.to) {
      if (used.has(first.i)) continue;
      const ring: V[] = [node.p];
      used.add(first.i);
      let cur = first.k;
      let guard = 0;
      while (cur !== start && guard++ < 100000) {
        const n = adj.get(cur)!;
        ring.push(n.p);
        const next = n.to.find((e) => !used.has(e.i));
        if (!next) break;
        used.add(next.i);
        cur = next.k;
      }
      if (cur === start && ring.length >= 3) rings.push(ring);
      else if (ring.length >= 2) open.push(ring);
    }
  }
  // offene Linienzüge (LoD2-Modelle ohne Bodenfläche, kleine Lücken im Netz): nahe Enden verbinden, Rest schließen –
  // bei einem Gebäude ohne Boden fehlt genau die Unterkante, die das Schließen ergänzt
  const near = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.05;
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < open.length && !merged; i++)
      for (let j = 0; j < open.length && !merged; j++) {
        if (i === j) continue;
        const A = open[i];
        const B = open[j];
        let C: V[] | null = null;
        const rB = [...B].reverse();
        if (near(A[A.length - 1], B[0])) C = [...A, ...B.slice(1)];
        else if (near(A[A.length - 1], B[B.length - 1])) C = [...A, ...rB.slice(1)];
        else if (near(A[0], B[B.length - 1])) C = [...B, ...A.slice(1)];
        else if (near(A[0], B[0])) C = [...rB, ...A.slice(1)];
        if (C) {
          open.splice(Math.max(i, j), 1);
          open.splice(Math.min(i, j), 1, C);
          merged = true;
        }
      }
  }
  for (const o of open) {
    const r = near(o[0], o[o.length - 1]) ? o.slice(0, -1) : o;
    if (r.length >= 3) rings.push(r);
  }
  return rings;
}

/**
 * Geometrie (Positionen in Weltkoordinaten) an den vier Ebenen des Ausschnitts beschneiden und die Schnitte schließen.
 * Ergebnis: nicht indizierte Geometrie nur mit Positionen und flachen Normalen; null, wenn nichts übrig bleibt.
 */
export function cutToBox(geo: THREE.BufferGeometry, box: CutBox): THREE.BufferGeometry | null {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position');
  let tris: V[][] = [];
  for (let i = 0; i + 2 < pos.count; i += 3) {
    tris.push([0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)] as V));
  }
  if (g !== geo) g.dispose();
  const planes: Plane[] = [
    { axis: 0, sign: 1, value: box.xMin },
    { axis: 0, sign: -1, value: box.xMax },
    { axis: 2, sign: 1, value: box.zMin },
    { axis: 2, sign: -1, value: box.zMax }
  ];
  for (const pl of planes) {
    const next: V[][] = [];
    const segs: [V, V][] = [];
    for (const t of tris) {
      const ds = t.map((p) => dist(p, pl));
      if (ds.every((d) => d >= -EPS)) {
        next.push(t);
        continue;
      }
      if (ds.every((d) => d < -EPS)) continue;
      const { out, seg } = clipPoly(t, pl);
      for (let k = 1; k + 1 < out.length; k++) next.push([out[0], out[k], out[k + 1]]);
      if (seg) segs.push(seg);
    }
    // Deckel: Schnittringe in der Ebene triangulieren, Normale nach außen (gegen die behaltene Seite)
    const outward = new THREE.Vector3(pl.axis === 0 ? -pl.sign : 0, 0, pl.axis === 2 ? -pl.sign : 0);
    for (const ring of chain(segs)) {
      const u = pl.axis === 0 ? 2 : 0; // waagerechte Achse in der Ebene
      const flat = ring.map((p) => new THREE.Vector2(p[u], p[1]));
      let faces: number[][];
      try {
        faces = THREE.ShapeUtils.triangulateShape(flat, []);
      } catch {
        continue;
      }
      for (const [a, b, c] of faces) {
        const A = ring[a];
        const B = ring[b];
        const C = ring[c];
        const n = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]).cross(new THREE.Vector3(C[0] - A[0], C[1] - A[1], C[2] - A[2]));
        next.push(n.dot(outward) >= 0 ? [A, B, C] : [A, C, B]);
      }
    }
    tris = next;
  }
  if (!tris.length) return null;
  const arr = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => t.forEach((p, k) => arr.set(p, i * 9 + k * 3)));
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  out.computeVertexNormals();
  return out;
}
