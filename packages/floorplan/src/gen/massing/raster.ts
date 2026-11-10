/**
 * Bebaubarkeitsraster im gedrehten Rahmen (Achse θ): Zelle 1,25 m (Achsraster des Grundriss-Generators). Eine Zelle
 * ist frei, wenn ihre vier Ecken im zulässigen Bereich liegen und keine Ecke in einer verbotenen Fläche.
 */
import type { XY } from '@/model';
import { bbox, pointInRing, rotate } from '@/site';

export const CELL_M = 1.25;

export interface Raster {
  thetaDeg: number;
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  ok: Uint8Array; // ny * nx
}

export function buildRaster(thetaDeg: number, allowed: readonly XY[][], forbidden: readonly XY[][]): Raster {
  const rot = (r: readonly XY[]) => r.map((p) => rotate(p, -thetaDeg));
  const A = allowed.map(rot), F = forbidden.map(rot);
  const bb = bbox(A);
  const g = CELL_M;
  const x0 = Math.floor(bb.minX / g) * g, y0 = Math.floor(bb.minY / g) * g;
  const nx = Math.max(0, Math.ceil((bb.maxX - x0) / g)), ny = Math.max(0, Math.ceil((bb.maxY - y0) / g));
  const corner = new Uint8Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const p = { x: x0 + i * g, y: y0 + j * g };
    const inA = A.some((r) => pointInRing(p, r));
    const inF = inA && F.some((r) => pointInRing(p, r));
    corner[j * (nx + 1) + i] = inA && !inF ? 1 : 0;
  }
  const ok = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = (a: number, b: number) => corner[b * (nx + 1) + a] as number;
    ok[j * nx + i] = c(i, j) & c(i + 1, j) & c(i, j + 1) & c(i + 1, j + 1);
  }
  return { thetaDeg, x0, y0, nx, ny, ok };
}

export const at = (r: Raster, i: number, j: number): boolean => i >= 0 && j >= 0 && i < r.nx && j < r.ny && r.ok[j * r.nx + i] === 1;

/** alle Zellen [i0,i1) × [j0,j1) frei */
export function blockFree(r: Raster, i0: number, i1: number, j0: number, j1: number): boolean {
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (!at(r, i, j)) return false;
  return true;
}

/** Läufe freier Spalten im Band [j0, j0+k): Liste [i0, i1) */
export function bandRuns(r: Raster, j0: number, k: number): [number, number][] {
  const runs: [number, number][] = [];
  let s = -1;
  for (let i = 0; i <= r.nx; i++) {
    let free = i < r.nx;
    for (let j = j0; free && j < j0 + k; j++) if (!at(r, i, j)) free = false;
    if (free && s < 0) s = i;
    if (!free && s >= 0) { runs.push([s, i]); s = -1; }
  }
  return runs;
}

/** Rechteck in Zellen → Ring in lokalen Metern (zurückgedreht). */
export function cellRect(r: Raster, i0: number, i1: number, j0: number, j1: number): XY[] {
  const g = CELL_M;
  const pts = [
    { x: r.x0 + i0 * g, y: r.y0 + j0 * g }, { x: r.x0 + i1 * g, y: r.y0 + j0 * g },
    { x: r.x0 + i1 * g, y: r.y0 + j1 * g }, { x: r.x0 + i0 * g, y: r.y0 + j1 * g },
  ];
  return pts.map((p) => rotate(p, r.thetaDeg));
}
