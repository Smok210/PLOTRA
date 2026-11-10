// Clientseitige Sonnenstunden-/VSC-Analyse über ein Höhenraster (Ray-Marching), ohne Server, ohne Credits.
import * as THREE from 'three';
import type { Point2 } from '../types';
import { pointInPolygon } from '../util/geo';
import { sunPosition, sunDirectionENU, localTimeToUTC } from '../solar';
import { toV3 } from './SceneView';

export interface Prism { polygon: Point2[]; height: number; base?: number; scenario: boolean }
export interface Sample { p: Point2; z: number; normal: Point2 | null; value: number }
export interface AnalysisResult {
  mode: 'sun' | 'vsc';
  ground: { grid: Float32Array; nx: number; ny: number; x0: number; y0: number; step: number };
  facades: Sample[];
  max: number;
  histogram: number[];
  unit: string;
}

export const SUN_PALETTE = ['#2f2658', '#9c8ad0', '#f4f1fa']; // wenig Sonne dunkel, viel Sonne hell
export const VSC_PALETTE = ['#16332f', '#3f9486', '#e4f0ec'];

class HeightField {
  data: Float32Array;
  nx: number;
  ny: number;
  constructor(public x0: number, public y0: number, public w: number, public h: number, public cell: number, prisms: Prism[]) {
    this.nx = Math.ceil(w / cell);
    this.ny = Math.ceil(h / cell);
    this.data = new Float32Array(this.nx * this.ny);
    for (const pr of prisms) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pr.polygon) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
      }
      const i0 = Math.max(0, Math.floor((minX - x0) / cell));
      const i1 = Math.min(this.nx - 1, Math.floor((maxX - x0) / cell));
      const j0 = Math.max(0, Math.floor((minY - y0) / cell));
      const j1 = Math.min(this.ny - 1, Math.floor((maxY - y0) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = { x: x0 + (i + 0.5) * cell, y: y0 + (j + 0.5) * cell };
          if (pointInPolygon(c, pr.polygon)) {
            const k = j * this.nx + i;
            if (pr.height > this.data[k]) this.data[k] = pr.height;
          }
        }
      }
    }
  }
  at(x: number, y: number) {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((y - this.y0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return 0;
    return this.data[j * this.nx + i];
  }
  /** Ist der Himmel aus Punkt p (Höhe z) in Richtung (dx,dy horizontal normiert, tanAlt) frei? */
  visible(p: Point2, z: number, dx: number, dy: number, tanAlt: number, maxH: number) {
    const step = this.cell * 0.9;
    const maxDist = tanAlt > 0.001 ? Math.min(1500, (maxH - z) / tanAlt) : 1500;
    for (let d = step; d <= maxDist; d += step) {
      const x = p.x + dx * d;
      const y = p.y + dy * d;
      if (x < this.x0 || y < this.y0 || x > this.x0 + this.w || y > this.y0 + this.h) return true;
      if (this.at(x, y) > z + d * tanAlt) return false;
    }
    return true;
  }
}

function facadeSamples(prisms: Prism[], spacing = 3, floorH = 3): { p: Point2; z: number; normal: Point2 }[] {
  const out: { p: Point2; z: number; normal: Point2 }[] = [];
  for (const pr of prisms) {
    if (!pr.scenario) continue;
    const poly = pr.polygon;
    // Umlaufsinn für Außennormale
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      area += a.x * b.y - b.x * a.y;
    }
    const ccw = area > 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.5) continue;
      const tx = (b.x - a.x) / len;
      const ty = (b.y - a.y) / len;
      const normal = ccw ? { x: ty, y: -tx } : { x: -ty, y: tx };
      const n = Math.max(1, Math.round(len / spacing));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const base = { x: a.x + (b.x - a.x) * t + normal.x * 0.35, y: a.y + (b.y - a.y) * t + normal.y * 0.35 };
        for (let z = floorH / 2; z < pr.height; z += floorH) out.push({ p: base, z, normal });
      }
    }
  }
  return out;
}

export interface SunHoursParams {
  year: number;
  month: number;
  day: number;
  fromMinutes: number;
  toMinutes: number;
  lat: number;
  lon: number;
  stepMinutes?: number;
}

export function runAnalysis(
  mode: 'sun' | 'vsc',
  prisms: Prism[],
  extent: { w: number; h: number; cx?: number; cy?: number },
  params: SunHoursParams,
  groundStep = 4
): AnalysisResult {
  const x0 = (extent.cx ?? 0) - extent.w / 2;
  const y0 = (extent.cy ?? 0) - extent.h / 2;
  const hf = new HeightField(x0, y0, extent.w, extent.h, 2, prisms);
  const maxH = Math.max(1, ...prisms.map((p) => p.height));
  const nx = Math.ceil(extent.w / groundStep);
  const ny = Math.ceil(extent.h / groundStep);
  const grid = new Float32Array(nx * ny);
  const facades = facadeSamples(prisms);

  if (mode === 'sun') {
    const step = params.stepMinutes ?? 30;
    const dirs: { dx: number; dy: number; tan: number; ux: number; uy: number; uz: number }[] = [];
    for (let m = params.fromMinutes; m <= params.toMinutes; m += step) {
      const pos = sunPosition(localTimeToUTC(params.year, params.month, params.day, m, params.lon), params.lat, params.lon);
      if (pos.altitude <= 0.5) continue;
      const d = sunDirectionENU(pos);
      const hl = Math.hypot(d.x, d.y) || 1;
      dirs.push({ dx: d.x / hl, dy: d.y / hl, tan: d.z / hl, ux: d.x, uy: d.y, uz: d.z });
    }
    const hoursPer = step / 60;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const p = { x: x0 + (i + 0.5) * groundStep, y: y0 + (j + 0.5) * groundStep };
        if (hf.at(p.x, p.y) > 0) {
          grid[j * nx + i] = -1; // unter Gebäude
          continue;
        }
        let hrs = 0;
        for (const d of dirs) if (hf.visible(p, 0.2, d.dx, d.dy, d.tan, maxH)) hrs += hoursPer;
        grid[j * nx + i] = hrs;
      }
    }
    const fSamples: Sample[] = facades.map((f) => {
      let hrs = 0;
      for (const d of dirs) {
        if (d.ux * f.normal.x + d.uy * f.normal.y <= 0) continue;
        if (hf.visible(f.p, f.z, d.dx, d.dy, d.tan, maxH)) hrs += hoursPer;
      }
      return { ...f, value: hrs };
    });
    const max = Math.max(1, (params.toMinutes - params.fromMinutes) / 60);
    return { mode, ground: { grid, nx, ny, x0, y0, step: groundStep }, facades: fSamples, max, histogram: histogram(fSamples, max), unit: 'h' };
  }

  // VSC (Fassaden, max. 39.6 %) bzw. Himmelssichtfaktor (Boden, %), CIE-bedeckter Himmel
  const AZ = 24;
  const EL = [5, 15, 25, 35, 45, 55, 65, 75, 85];
  const rays = [] as { dx: number; dy: number; tan: number; e: number; L: number }[];
  for (let a = 0; a < AZ; a++) {
    const az = (a / AZ) * Math.PI * 2;
    for (const eDeg of EL) {
      const e = (eDeg * Math.PI) / 180;
      rays.push({ dx: Math.sin(az), dy: Math.cos(az), tan: Math.tan(e), e, L: (1 + 2 * Math.sin(e)) / 3 });
    }
  }
  const groundStepVsc = groundStep * 1.5;
  const gnx = Math.ceil(extent.w / groundStepVsc);
  const gny = Math.ceil(extent.h / groundStepVsc);
  const ggrid = new Float32Array(gnx * gny);
  let totalH = 0;
  for (const r of rays) totalH += r.L * Math.sin(r.e) * Math.cos(r.e);
  for (let j = 0; j < gny; j++) {
    for (let i = 0; i < gnx; i++) {
      const p = { x: x0 + (i + 0.5) * groundStepVsc, y: y0 + (j + 0.5) * groundStepVsc };
      if (hf.at(p.x, p.y) > 0) {
        ggrid[j * gnx + i] = -1;
        continue;
      }
      let vis = 0;
      for (const r of rays) if (hf.visible(p, 0.2, r.dx, r.dy, r.tan, maxH)) vis += r.L * Math.sin(r.e) * Math.cos(r.e);
      ggrid[j * gnx + i] = (vis / totalH) * 100;
    }
  }
  const fSamples: Sample[] = facades.map((f) => {
    let vis = 0;
    let total = 0;
    for (const r of rays) {
      const inc = r.dx * f.normal.x + r.dy * f.normal.y;
      if (inc <= 0) continue;
      const w = r.L * inc * Math.cos(r.e) * Math.cos(r.e);
      total += w;
      if (hf.visible(f.p, f.z, r.dx, r.dy, r.tan, maxH)) vis += w;
    }
    return { ...f, value: total > 0 ? (vis / total) * 39.6 : 0 };
  });
  return {
    mode,
    ground: { grid: ggrid, nx: gnx, ny: gny, x0, y0, step: groundStepVsc },
    facades: fSamples,
    max: 39.6,
    histogram: histogram(fSamples, 39.6),
    unit: '%'
  };
}

function histogram(samples: Sample[], max: number, bins = 8): number[] {
  const h = new Array(bins).fill(0);
  for (const s of samples) h[Math.min(bins - 1, Math.floor((s.value / max) * bins))]++;
  const total = samples.length || 1;
  return h.map((v) => v / total);
}

export function paletteColor(palette: string[], t: number): THREE.Color {
  const x = Math.max(0, Math.min(1, t)) * (palette.length - 1);
  const i = Math.min(palette.length - 2, Math.floor(x));
  const c = new THREE.Color(palette[i]);
  return c.lerp(new THREE.Color(palette[i + 1]), x - i);
}

/** Ergebnis als Overlay in die Szene legen (Boden: DataTexture, Fassaden: instanzierte Quads). */
export function buildAnalysisOverlay(res: AnalysisResult, filter: [number, number] = [0, 1]): THREE.Group {
  const palette = res.mode === 'sun' ? SUN_PALETTE : VSC_PALETTE;
  const g = new THREE.Group();
  const { grid, nx, ny, x0, y0, step } = res.ground;
  const data = new Uint8Array(nx * ny * 4);
  const groundMax = res.mode === 'sun' ? res.max : 100;
  for (let k = 0; k < nx * ny; k++) {
    const v = grid[k];
    if (v < 0) continue;
    const t = v / groundMax;
    if (t < filter[0] || t > filter[1]) continue;
    const c = paletteColor(palette, t);
    data[k * 4] = c.r * 255;
    data[k * 4 + 1] = c.g * 255;
    data[k * 4 + 2] = c.b * 255;
    data[k * 4 + 3] = 215;
  }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(nx * step, ny * step),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.copy(toV3(x0 + (nx * step) / 2, y0 + (ny * step) / 2, 0.4));
  plane.userData.category = 'analysis';
  plane.renderOrder = 3;
  g.add(plane);

  if (res.facades.length) {
    const quad = new THREE.PlaneGeometry(2.9, 2.9);
    const inst = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), res.facades.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 0, 1);
    res.facades.forEach((f, i) => {
      const n = new THREE.Vector3(f.normal!.x, 0, -f.normal!.y).normalize();
      q.setFromUnitVectors(up, n);
      m.compose(toV3(f.p.x, f.p.y, f.z), q, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m);
      const t = f.value / res.max;
      inst.setColorAt(i, t < filter[0] || t > filter[1] ? new THREE.Color(0xf0f0f0) : paletteColor(palette, t));
    });
    inst.userData.category = 'analysis';
    g.add(inst);
  }
  g.userData.category = 'analysis';
  return g;
}
