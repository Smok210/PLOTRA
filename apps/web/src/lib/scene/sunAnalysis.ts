// Clientseitige Sonnenstunden-/VSC-Analyse über ein Höhenraster (Ray-Marching), ohne Server, ohne Credits.
// Die Rechnung liegt seit Dok. 49 (UMW-B5) im gemeinsamen Engine-Modul @plotra/engine/sun (dieselbe Rechnung wie die
// Fassadenwerte des Servers für den Grundriss); hier bleiben Farben und Szenen-Overlay. Die Bodenfläche rechnet wie bisher
// mit 2-m-Raster und 30-min-Schritten (APP_GROUND_*), die Fassadenproben in Server-Auflösung (1 m, 10 min), damit die
// Stunden an der Fassade mit dem Grundriss übereinstimmen; die Rechenzeit liegt damit wieder bei der bisherigen.
import * as THREE from 'three';
import { runSunAnalysis, type AnalysisResult as EngineResult, type Sample, type SunHoursParams, type SunPrism } from '@plotra/engine/sun';
import { toV3 } from './SceneView';
import type { HeightFn } from './relief';

import { PAL, PALN } from '../palette.gen';
export type { Sample, SunHoursParams };
/** Ergebnis der Szene; `terrain` = auf diesem 3D-Gelände gerechnet (null: flacher Boden) */
export type AnalysisResult = EngineResult & { terrain?: HeightFn | null };
/** `solidId` = Gebäude/Modell/Umgebungsgebäude in der Szene (3D-Gelände: Sockelhöhe aus SceneView) */
export type Prism = SunPrism & { scenario: boolean; solidId?: string };

/** Was die Analyse vom 3D-Gelände braucht (SceneView) */
export interface TerrainView {
  relief: HeightFn | null;
  liftOf(id: string): number | undefined;
}

/**
 * 3D-Gelände (Nutzer 03.12.2026: Sonnensimulation auch mit Gelände): Prismen auf die Sockelhöhe stellen, mit der die Szene sie
 * zeigt (geplante Gebäude auf dem höchsten, Umgebung auf dem tiefsten Geländepunkt); fehlt sie, aus den Ecken des Grundrisses.
 * Ohne Relief bleiben die Prismen unverändert und das Gelände entfällt.
 */
export function onTerrain(prisms: Prism[], view: TerrainView | null | undefined): { prisms: Prism[]; terrain: HeightFn | null } {
  const h = view?.relief ?? null;
  if (!h) return { prisms, terrain: null };
  const out = prisms.map((p) => {
    const lift = p.solidId !== undefined ? view!.liftOf(p.solidId) : undefined;
    if (lift !== undefined) return { ...p, ground: lift };
    const zs = p.polygon.map((q) => h(q.x, q.y)).filter(Number.isFinite);
    const ground = zs.length ? (p.scenario ? Math.max(...zs) : Math.min(...zs)) : 0;
    return { ...p, ground };
  });
  return { prisms: out, terrain: h };
}

// Stufe 5, Sonnenlicht (Vase): Taupe für wenig, Licht-Gelb für viel Sonne – für Sonnenstunden und Himmelsanteil
export const SUN_PALETTE = [PAL.sun1, PAL.sun2, PAL.sun3, PAL.sun4, PAL.sun5];
export const VSC_PALETTE = SUN_PALETTE;

export function runAnalysis(
  mode: 'sun' | 'vsc',
  prisms: Prism[],
  extent: { w: number; h: number; cx?: number; cy?: number },
  params: SunHoursParams,
  groundStep = 4,
  terrain: HeightFn | null = null
): AnalysisResult {
  return { ...runSunAnalysis(mode, prisms, extent, params, groundStep, { terrain }), terrain };
}

export function paletteColor(palette: string[], t: number): THREE.Color {
  const x = Math.max(0, Math.min(1, t)) * (palette.length - 1);
  const i = Math.min(palette.length - 2, Math.floor(x));
  const c = new THREE.Color(palette[i]);
  return c.lerp(new THREE.Color(palette[i + 1]), x - i);
}

/**
 * Ergebnis als Overlay in die Szene legen (Boden: DataTexture, Fassaden: instanzierte Quads). Mit `terrain` (Ergebnis auf dem
 * 3D-Gelände gerechnet) liegt die Bodenfläche auf dem Gelände und die Fassadenproben tragen schon ihre absolute Höhe – die
 * Szene legt die Gruppe dann nicht noch einmal auf (reliefDone).
 */
export function buildAnalysisOverlay(res: AnalysisResult, filter: [number, number] = [0, 1], terrain: HeightFn | null = null): THREE.Group {
  const palette = res.mode === 'sun' ? SUN_PALETTE : VSC_PALETTE;
  const g = new THREE.Group();
  const { grid, nx, ny, x0, y0, step } = res.ground;
  const data = new Uint8Array(nx * ny * 4);
  const groundMax = res.mode === 'sun' ? res.max : 100;
  for (let k = 0; k < nx * ny; k++) {
    const v = grid[k];
    if (v < 0) continue;
    // Zeitschritte mit beiden Enden ergeben bei voller Sonne einen halben Schritt mehr als die Skala (12,5 h bei 12 h) –
    // auf die Skala begrenzen, sonst fielen gerade die sonnigsten Felder aus dem Filter und blieben ungefärbt
    const t = Math.min(1, v / groundMax);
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
  const cx = x0 + (nx * step) / 2;
  const cy = y0 + (ny * step) / 2;
  // auf dem Gelände: ein Netz mit höchstens 2 m Maschen, jede Ecke auf Geländehöhe (Ebene nach −90°-Drehung: lokales z = oben)
  const seg = (n: number) => (terrain ? Math.min(400, Math.ceil((n * step) / 2)) : 1);
  const geo = new THREE.PlaneGeometry(nx * step, ny * step, seg(nx), seg(ny));
  if (terrain) {
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const v = terrain(cx + pos.getX(i), cy + pos.getY(i));
      pos.setZ(i, Number.isFinite(v) ? v : 0);
    }
    geo.computeBoundingSphere();
  }
  const plane = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.copy(toV3(cx, cy, 0.4));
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
      const t = Math.min(1, f.value / res.max);
      inst.setColorAt(i, t < filter[0] || t > filter[1] ? new THREE.Color(PALN.fog10) : paletteColor(palette, t));
    });
    inst.userData.category = 'analysis';
    g.add(inst);
  }
  g.userData.category = 'analysis';
  if (terrain) g.userData.reliefDone = true;
  return g;
}
