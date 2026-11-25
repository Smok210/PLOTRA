// Clientseitige Sonnenstunden-/VSC-Analyse über ein Höhenraster (Ray-Marching), ohne Server, ohne Credits.
// Die Rechnung liegt seit Dok. 49 (UMW-B5) im gemeinsamen Engine-Modul @plotra/engine/sun (dieselbe Rechnung wie die
// Fassadenwerte des Servers für den Grundriss); hier bleiben Farben und Szenen-Overlay. Die Bodenfläche rechnet wie bisher
// mit 2-m-Raster und 30-min-Schritten (APP_GROUND_*), die Fassadenproben in Server-Auflösung (1 m, 10 min), damit die
// Stunden an der Fassade mit dem Grundriss übereinstimmen; die Rechenzeit liegt damit wieder bei der bisherigen.
import * as THREE from 'three';
import { runSunAnalysis, type AnalysisResult, type Sample, type SunHoursParams, type SunPrism } from '@plotra/engine/sun';
import { toV3 } from './SceneView';

import { PAL, PALN } from '../palette.gen';
export type { AnalysisResult, Sample, SunHoursParams };
export type Prism = SunPrism & { scenario: boolean };

// Designsystem D: eine Abstufung von Dunkelgrün über Grünblau zu Salbei für beide Analysen (wenig Licht dunkel, viel Licht hell)
export const SUN_PALETTE = [PAL.graphite100, PAL.graphite75, PAL.fog100, PAL.frost50];
export const VSC_PALETTE = SUN_PALETTE;

export function runAnalysis(
  mode: 'sun' | 'vsc',
  prisms: Prism[],
  extent: { w: number; h: number; cx?: number; cy?: number },
  params: SunHoursParams,
  groundStep = 4
): AnalysisResult {
  return runSunAnalysis(mode, prisms, extent, params, groundStep);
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
      inst.setColorAt(i, t < filter[0] || t > filter[1] ? new THREE.Color(PALN.fog10) : paletteColor(palette, t));
    });
    inst.userData.category = 'analysis';
    g.add(inst);
  }
  g.userData.category = 'analysis';
  return g;
}
