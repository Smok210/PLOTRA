// Solar in der Szene (Dok. 129 §4): belegte Dachflächen nach spezifischem Ertrag gefärbt (Skala der Sonnenstunden) mit feinem
// Modulraster, ausgeschaltete schraffiert, die übrigen bleiben modellweiß (unsichtbar, aber anklickbar). Je Gebäude eine Gruppe mit
// `solidOf`, damit die Szene sie auf dem 3D-Gelände mit dem Gebäude anhebt.
import * as THREE from 'three';
import type { RoofFace } from '../workspace/solar';
import { YIELD_SCALE } from '../workspace/solarYield';
import { paletteColor, SUN_PALETTE } from './sunAnalysis';

/** Modulmaß (m): quer × längs */
const MODULE_W = 1.13;
const MODULE_H = 1.76;
/** Abstand über der Dachfläche (m), gegen Flimmern */
const LIFT = 0.06;

let gridTex: THREE.Texture | null = null;
let hatchTex: THREE.Texture | null = null;

function canvasTexture(draw: (g: CanvasRenderingContext2D, n: number) => void): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g, n);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Modulraster: weiß mit Haarlinie in Graphit am Rand (multipliziert mit der Ertragsfarbe) */
function moduleGrid(): THREE.Texture | null {
  gridTex ??= canvasTexture((g, n) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, n, n);
    g.strokeStyle = 'rgba(40,44,46,0.55)';
    g.lineWidth = 3;
    g.strokeRect(0, 0, n, n);
  });
  return gridTex;
}

/** Schraffur für ausgeschaltete Flächen */
function hatch(): THREE.Texture | null {
  hatchTex ??= canvasTexture((g, n) => {
    g.fillStyle = '#f4f4f2';
    g.fillRect(0, 0, n, n);
    g.strokeStyle = 'rgba(40,44,46,0.45)';
    g.lineWidth = 6;
    for (let k = -n; k <= n; k += n / 2) {
      g.beginPath();
      g.moveTo(k, n);
      g.lineTo(k + n, 0);
      g.stroke();
    }
  });
  return hatchTex;
}

export const yieldColor = (kwh: number): THREE.Color => paletteColor(SUN_PALETTE, (kwh - YIELD_SCALE[0]) / (YIELD_SCALE[1] - YIELD_SCALE[0]));

/** Geometrie einer Fläche: Weltlage (x Ost, y Nord, z oben) → Szene (x, z, −y), leicht angehoben, UV in Modulmaßen */
function faceGeometry(f: RoofFace): THREE.BufferGeometry {
  const tr = f.tris;
  // Normale (nach oben) und Achsen der Ebene: u waagerecht, v die Falllinie hinauf
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i + 8 < tr.length; i += 9) {
    const ux = tr[i + 3]! - tr[i]!, uy = tr[i + 4]! - tr[i + 1]!, uz = tr[i + 5]! - tr[i + 2]!;
    const vx = tr[i + 6]! - tr[i]!, vy = tr[i + 7]! - tr[i + 1]!, vz = tr[i + 8]! - tr[i + 2]!;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    if (z < 0) (x = -x), (y = -y), (z = -z);
    nx += x;
    ny += y;
    nz += z;
  }
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  const hl = Math.hypot(nx, ny);
  // waagerechte Achse quer zur Falllinie (Flachdach: x)
  const ux = hl > 1e-3 ? -ny / hl : 1, uy = hl > 1e-3 ? nx / hl : 0;
  // v = n × u
  const vx = ny * 0 - nz * uy, vy = nz * ux - nx * 0, vz = nx * uy - ny * ux;
  const pos = new Float32Array(tr.length);
  const uv = new Float32Array((tr.length / 3) * 2);
  for (let i = 0, k = 0; i + 2 < tr.length; i += 3, k += 2) {
    const x = tr[i]! + nx * LIFT, y = tr[i + 1]! + ny * LIFT, z = tr[i + 2]! + nz * LIFT;
    pos[i] = x;
    pos[i + 1] = z;
    pos[i + 2] = -y;
    uv[k] = (tr[i]! * ux + tr[i + 1]! * uy) / MODULE_W;
    uv[k + 1] = (tr[i]! * vx + tr[i + 1]! * vy + tr[i + 2]! * vz) / MODULE_H;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export interface SolarOverlayInput {
  faces: readonly RoofFace[];
  /** belegte Flächen → Modulfläche */
  used: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
}

/** Gruppen je Gebäude für view.analysis (Kinder mit userData.solarFaceId sind anklickbar) */
export function buildSolarOverlay(input: SolarOverlayInput): THREE.Group[] {
  const groups = new Map<string, THREE.Group>();
  for (const f of input.faces) {
    if (f.kind === 'terrace' || f.tris.length < 9) continue;
    const excluded = input.excluded.has(f.id);
    const used = input.used.has(f.id);
    let mat: THREE.Material;
    if (used) {
      mat = new THREE.MeshBasicMaterial({ color: yieldColor(f.kwh ?? 0), map: moduleGrid(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    } else if (excluded) {
      mat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: hatch(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    } else {
      // modellweiß: nichts zeichnen, aber anklickbar lassen
      mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    }
    const m = new THREE.Mesh(faceGeometry(f), mat);
    m.userData.solarFaceId = f.id;
    m.userData.category = 'analysis-solar';
    m.renderOrder = 2;
    let g = groups.get(f.buildingId);
    if (!g) {
      g = new THREE.Group();
      g.userData.solidOf = f.buildingId;
      g.userData.category = 'analysis-solar';
      groups.set(f.buildingId, g);
    }
    g.add(m);
  }
  return [...groups.values()];
}

/** Dachfläche unter dem Zeiger (nur Solar-Ebene) */
export function pickSolarFace(root: THREE.Object3D, camera: THREE.Camera, dom: HTMLElement, clientX: number, clientY: number): string | null {
  const r = dom.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  const meshes: THREE.Object3D[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.userData.solarFaceId) meshes.push(o);
  });
  if (!meshes.length) return null;
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, camera);
  const hit = rc.intersectObjects(meshes, false)[0];
  return (hit?.object.userData.solarFaceId as string | undefined) ?? null;
}
