// Clientseitige Sonnenstunden-/VSC-Analyse über ein Höhenraster (Ray-Marching), ohne Server, ohne Credits.
// Die Rechnung liegt seit Dok. 49 (UMW-B5) im gemeinsamen Engine-Modul @plotra/engine/sun (dieselbe Rechnung wie die
// Fassadenwerte des Servers für den Grundriss); hier bleiben Farben und Szenen-Overlay. Die Bodenfläche rechnet wie bisher
// mit 2-m-Raster und 30-min-Schritten (APP_GROUND_*), die Fassadenproben in Server-Auflösung (1 m, 10 min), damit die
// Stunden an der Fassade mit dem Grundriss übereinstimmen; die Rechenzeit liegt damit wieder bei der bisherigen.
import * as THREE from 'three';
import { HeightField, pointInPolygon, runSunAnalysis, skyViewAt, sunDirections, sunHoursAt, type AnalysisResult as EngineResult, type Sample, type SunHoursParams, type SunPrism } from '@plotra/engine/sun';
import { toV3 } from './SceneView';
import type { HeightFn } from './relief';

import { PAL, PALN } from '../palette.gen';
export type { Sample, SunHoursParams };
/** Dächer der geplanten Gebäude: Werteraster (−1 = kein Dach) und je Prisma die Dachfläche (Grundriss, absolute Höhe) */
export interface RoofResult {
  grid: Float32Array;
  nx: number;
  ny: number;
  x0: number;
  y0: number;
  step: number;
  faces: { polygon: { x: number; y: number }[]; z: number }[];
}
/** Ergebnis der Szene; `terrain` = auf diesem 3D-Gelände gerechnet (null: flacher Boden), `roofs` = Dächer der geplanten Gebäude */
export type AnalysisResult = EngineResult & { terrain?: HeightFn | null; roofs?: RoofResult | null };

/** Raster der Dachproben (m) und Zeitschritt (min), wie die Bodenfläche der App */
const ROOF_STEP = 2;
const ROOF_STEP_MINUTES = 30;

/**
 * Dächer der geplanten Gebäude wie Boden und Fassaden rechnen (Nutzer 07.12.2026: Dach in der Sonnensimulation nicht anders
 * behandeln): je 2-m-Zelle die oberste Fläche, Sonnenstunden bzw. Himmelssichtfaktor wie auf dem Boden.
 */
function roofAnalysis(mode: 'sun' | 'vsc', prisms: readonly Prism[], extent: { w: number; h: number; cx?: number; cy?: number }, params: SunHoursParams, terrain: HeightFn | null): RoofResult | null {
  const own = prisms.filter((p) => p.scenario);
  if (!own.length) return null;
  const x0 = (extent.cx ?? 0) - extent.w / 2, y0 = (extent.cy ?? 0) - extent.h / 2;
  const hf = new HeightField(x0, y0, extent.w, extent.h, ROOF_STEP, prisms, terrain);
  const maxH = Math.max(1, ...prisms.map((p) => p.height), hf.top);
  const dirs = mode === 'sun' ? sunDirections({ ...params, stepMinutes: ROOF_STEP_MINUTES }) : [];
  const nx = Math.ceil(extent.w / ROOF_STEP), ny = Math.ceil(extent.h / ROOF_STEP);
  const grid = new Float32Array(nx * ny).fill(-1);
  for (const pr of own) {
    let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity;
    for (const q of pr.polygon) { ax = Math.min(ax, q.x); ay = Math.min(ay, q.y); bx = Math.max(bx, q.x); by = Math.max(by, q.y); }
    // eine Zelle Rand, damit die Textur an der Dachkante nicht ins Leere blendet
    const i0 = Math.max(0, Math.floor((ax - x0) / ROOF_STEP) - 1), i1 = Math.min(nx - 1, Math.ceil((bx - x0) / ROOF_STEP) + 1);
    const j0 = Math.max(0, Math.floor((ay - y0) / ROOF_STEP) - 1), j1 = Math.min(ny - 1, Math.ceil((by - y0) / ROOF_STEP) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * nx + i;
      if (grid[k] >= 0) continue;
      const p = { x: x0 + (i + 0.5) * ROOF_STEP, y: y0 + (j + 0.5) * ROOF_STEP };
      // Randzellen außerhalb des Grundrisses: Wert am nächsten Punkt innerhalb (Zellmitte zur Mitte des Prismas hin gezogen)
      let q = p;
      if (!pointInPolygon(p, pr.polygon)) {
        const cx = (ax + bx) / 2, cy = (ay + by) / 2, d = Math.hypot(cx - p.x, cy - p.y) || 1;
        q = { x: p.x + ((cx - p.x) / d) * ROOF_STEP * 1.2, y: p.y + ((cy - p.y) / d) * ROOF_STEP * 1.2 };
        if (!pointInPolygon(q, pr.polygon)) continue;
      }
      const z = hf.at(q.x, q.y);
      grid[k] = mode === 'sun' ? sunHoursAt(hf, q, z + 0.2, null, dirs, ROOF_STEP_MINUTES / 60, maxH) : skyViewAt(hf, q, z + 0.2, maxH);
    }
  }
  const faces = own.map((pr) => ({ polygon: pr.polygon.map((q) => ({ x: q.x, y: q.y })), z: (pr.ground ?? 0) + pr.height }));
  return { grid, nx, ny, x0, y0, step: ROOF_STEP, faces };
}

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
  return { ...runSunAnalysis(mode, prisms, extent, params, groundStep, { terrain }), terrain, roofs: roofAnalysis(mode, prisms as Prism[], extent, params, terrain) };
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
  // Dächer der geplanten Gebäude: Dachfläche je Prisma knapp über dem Dach, eingefärbt aus dem Dachraster (Skala wie der Boden)
  const rf = res.roofs;
  if (rf && rf.faces.length) {
    const rd = new Uint8Array(rf.nx * rf.ny * 4);
    for (let k = 0; k < rf.nx * rf.ny; k++) {
      const v = rf.grid[k];
      if (v < 0) continue;
      const t = Math.min(1, v / groundMax);
      const c = t < filter[0] || t > filter[1] ? new THREE.Color(PALN.fog10) : paletteColor(palette, t);
      rd[k * 4] = c.r * 255;
      rd[k * 4 + 1] = c.g * 255;
      rd[k * 4 + 2] = c.b * 255;
      rd[k * 4 + 3] = 255;
    }
    const rtex = new THREE.DataTexture(rd, rf.nx, rf.ny, THREE.RGBAFormat);
    rtex.magFilter = THREE.LinearFilter;
    rtex.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({ map: rtex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const W = rf.nx * rf.step, H = rf.ny * rf.step;
    for (const f of rf.faces) {
      const shape = new THREE.Shape(f.polygon.map((q) => new THREE.Vector2(q.x, q.y)));
      const geo = new THREE.ShapeGeometry(shape);
      const pos = geo.getAttribute('position');
      const uv = new Float32Array(pos.count * 2);
      const out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        uv[i * 2] = (x - rf.x0) / W;
        uv[i * 2 + 1] = (y - rf.y0) / H;
        const v3 = toV3(x, y, f.z + 0.05);
        out[i * 3] = v3.x; out[i * 3 + 1] = v3.y; out[i * 3 + 2] = v3.z;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.category = 'analysis';
      g.add(mesh);
    }
  }
  g.userData.category = 'analysis';
  if (terrain) g.userData.reliefDone = true;
  return g;
}
