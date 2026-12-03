// Importierte 3D-Modelle (OBJ/IFC) in der Sonnenrechnung (Nutzer 03.12.2026: „Sonnenstudien sollten auch an eingefügten Modellen
// funktionieren“). Die Rechnung (@plotra/engine/sun) kennt nur senkrechte Prismen (Grundriss + Höhe, 2,5D). Das Modell wird dazu
// von oben gerastert (Zelle `cell` m, höchste Stelle je Zelle), Zellen gleicher Höhe (auf `step` m gerundet) werden zu Umrissen
// vereinigt und begradigt (Douglas-Peucker, die Treppen schräger Wände verschwinden). Jedes Stück ist ein Prisma des Szenarios:
// es verschattet und trägt Fassadenproben (Sonnenstunden, Himmelsanteil). Auskragungen und Durchgänge zählen dabei als voll.
import * as THREE from 'three';
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import type { Point2 } from '../types';
import { transformPoints } from '../util/geo';
import { loadedModel, modelScale, type LoadedModel, type ModelOverlayObject } from './modelImport';

export interface ModelPrism {
  polygon: Point2[];
  height: number;
  base?: number;
  scenario: true;
}

/** Raster der Draufsicht: höchste Stelle je Zelle (m über Unterkante), NaN = leer; Modellkoordinaten in Metern (x, z) */
export function topRaster(tris: ArrayLike<number>, cell: number): { x0: number; z0: number; nx: number; nz: number; top: Float32Array } | null {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i + 2 < tris.length; i += 3) {
    x0 = Math.min(x0, tris[i]!);
    x1 = Math.max(x1, tris[i]!);
    z0 = Math.min(z0, tris[i + 2]!);
    z1 = Math.max(z1, tris[i + 2]!);
  }
  if (!(x1 > x0) || !(z1 > z0)) return null;
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell));
  const nz = Math.max(1, Math.ceil((z1 - z0) / cell));
  const top = new Float32Array(nx * nz).fill(NaN);
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i]!, ay = tris[i + 1]!, az = tris[i + 2]!;
    const bx = tris[i + 3]!, by = tris[i + 4]!, bz = tris[i + 5]!;
    const cx = tris[i + 6]!, cy = tris[i + 7]!, cz = tris[i + 8]!;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-9) continue; // senkrechte Fläche (Wand): von oben ohne Fläche
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell));
    const k0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / cell));
    const k1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell));
    for (let k = k0; k <= k1; k++)
      for (let j = i0; j <= i1; j++) {
        const px = x0 + (j + 0.5) * cell, pz = z0 + (k + 0.5) * cell;
        const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
        const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const y = l1 * ay + l2 * by + l3 * cy;
        const idx = k * nx + j;
        if (!(top[idx]! >= y)) top[idx] = y;
      }
  }
  return { x0, z0, nx, nz, top };
}

/** Douglas-Peucker für einen geschlossenen Ring */
function simplifyRing(ring: [number, number][], tol: number): [number, number][] {
  if (ring.length <= 4) return ring;
  const dp = (pts: [number, number][]): [number, number][] => {
    if (pts.length < 3) return pts;
    const [a, b] = [pts[0]!, pts[pts.length - 1]!];
    let best = -1, bi = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const d = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l;
      if (d > best) { best = d; bi = i; }
    }
    if (best <= tol) return [a, b];
    return [...dp(pts.slice(0, bi + 1)).slice(0, -1), ...dp(pts.slice(bi))];
  };
  // an der Ecke mit dem größten Abstand zum ersten Punkt aufteilen, damit der Ring nicht an einer Geraden beginnt
  let far = 0, fd = -1;
  ring.forEach((p, i) => { const d = Math.hypot(p[0] - ring[0]![0], p[1] - ring[0]![1]); if (d > fd) { fd = d; far = i; } });
  const a = dp(ring.slice(0, far + 1));
  const b = dp([...ring.slice(far), ring[0]!]);
  const out = [...a.slice(0, -1), ...b.slice(0, -1)];
  return out.length >= 3 ? out : ring;
}

/**
 * Prismen eines Rasters (Modellkoordinaten x, z in m): Zellen gleicher gerundeter Höhe → Umrisse. Höhen unter `minHeight` entfallen
 * (Gelände, Bodenplatten). Ergebnis in Modellkoordinaten (x, z) mit Höhe.
 */
export function rasterPrisms(r: NonNullable<ReturnType<typeof topRaster>>, cell: number, step = 0.5, minHeight = 1): { ring: [number, number][]; height: number }[] {
  const { x0, z0, nx, nz, top } = r;
  const level = (i: number) => (Number.isFinite(top[i]!) && top[i]! >= minHeight ? Math.round(top[i]! / step) * step : NaN);
  const byLevel = new Map<number, Polygon[]>();
  // Zeilenläufe gleicher Höhe als Rechtecke
  for (let k = 0; k < nz; k++) {
    let j = 0;
    while (j < nx) {
      const h = level(k * nx + j);
      if (!Number.isFinite(h)) { j++; continue; }
      let e = j + 1;
      while (e < nx && level(k * nx + e) === h) e++;
      const xa = x0 + j * cell, xb = x0 + e * cell, za = z0 + k * cell, zb = z0 + (k + 1) * cell;
      const list = byLevel.get(h) ?? [];
      list.push([[[xa, za], [xb, za], [xb, zb], [xa, zb], [xa, za]]]);
      byLevel.set(h, list);
      j = e;
    }
  }
  const out: { ring: [number, number][]; height: number }[] = [];
  for (const [h, rects] of byLevel) {
    let merged: MultiPolygon;
    try {
      merged = polygonClipping.union(rects[0]!, ...rects.slice(1));
    } catch {
      continue;
    }
    for (const poly of merged) {
      const outer = poly[0]!.slice(0, -1) as [number, number][];
      if (outer.length < 3) continue;
      out.push({ ring: simplifyRing(outer, cell * 1.05), height: h });
    }
  }
  return out;
}

/** Dreiecke des normierten Modells (Meter, y oben), mit Maßstab `s` */
function modelTriangles(lm: LoadedModel, s: number): number[] {
  const out: number[] = [];
  const v = new THREE.Vector3();
  lm.root.updateMatrixWorld(true);
  lm.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute('position');
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      out.push(v.x * s, v.y * s, v.z * s);
    }
  });
  return out;
}

const cache = new Map<string, ModelPrism[]>();

/** Prismen eines platzierten Modells in Plan-Koordinaten (gebäude-lokal wie die übrigen Prismen); ohne geladenes Modell leer */
export function modelPrisms(o: ModelOverlayObject, cell = 0.5): ModelPrism[] {
  const m = o.properties.model;
  const lm = loadedModel(m);
  if (!lm) return [];
  const s = modelScale(o);
  const t = o.transformation;
  const key = JSON.stringify([m.url, m.unit, m.up, s, m.elevation ?? 0, t.position, t.rotation, cell]);
  const hit = cache.get(key);
  if (hit) return hit;
  const tris = modelTriangles(lm, s);
  const r = topRaster(tris, cell);
  const elev = m.elevation ?? 0;
  const prisms: ModelPrism[] = r
    ? rasterPrisms(r, cell).map((p) => ({
        // Modell (x, z) → Plan (x, −z), dann Lage und Drehung des Objekts
        polygon: transformPoints(p.ring.map(([x, z]) => ({ x, y: -z })), t),
        height: p.height + elev,
        ...(elev > 0 ? { base: elev } : {}),
        scenario: true as const
      }))
    : [];
  if (cache.size > 50) cache.clear();
  cache.set(key, prisms);
  return prisms;
}
