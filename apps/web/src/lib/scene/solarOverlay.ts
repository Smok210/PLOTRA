// Solar in der Szene (Dok. 129 §4, §6): jedes Modul einzeln (solarLayout.ts) als Instanz – realistisch (Glas dunkelblau mit Zellraster,
// heller Rahmen) oder nach spezifischem Ertrag gefärbt (Skala der Sonnenstunden). Ausgeschaltete Flächen schraffiert, die übrigen
// bleiben modellweiß (unsichtbar, aber anklickbar). Je Gebäude eine Gruppe mit `solidOf`, damit die Szene sie auf dem 3D-Gelände
// mit dem Gebäude anhebt.
import * as THREE from 'three';
import type { RoofFace } from '../workspace/solar';
import type { PlacedModule } from '../workspace/solarLayout';
import { YIELD_SCALE } from '../workspace/solarYield';
import { paletteColor, SUN_PALETTE } from './sunAnalysis';
import { PAL, palA } from '../palette.gen';

/** Modulmaß (m): quer × längs */
const MODULE_W = 1.13;
const MODULE_H = 1.76;
/** Abstand über der Dachfläche (m), gegen Flimmern */
const LIFT = 0.06;

let hatchTex: THREE.Texture | null = null;
let cellTex: THREE.Texture | null = null;
let cellWhiteTex: THREE.Texture | null = null;
/** Modulstärke in der Szene (m) */
const MODULE_DEPTH = 0.04;

function canvasTexture(draw: (g: CanvasRenderingContext2D, n: number) => void, w = 128): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const n = w;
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

/** Moduloberfläche: Rahmen, Glas, Zellraster 6 × 10 (Halbzellen angedeutet). `tint`: weißes Glas für die Ertragsfärbung */
function cells(tint: boolean): THREE.Texture | null {
  const draw = (g: CanvasRenderingContext2D, n: number) => {
    g.fillStyle = tint ? PAL.white : PAL.graphite25;
    g.fillRect(0, 0, n, n);
    const f = 5;
    g.fillStyle = tint ? PAL.white : PAL.blue900;
    g.fillRect(f, f, n - 2 * f, n - 2 * f);
    g.strokeStyle = tint ? palA('graphite100', 0.28) : palA('white', 0.14);
    g.lineWidth = 1.5;
    for (let i = 1; i < 6; i++) {
      const x = f + ((n - 2 * f) * i) / 6;
      g.beginPath();
      g.moveTo(x, f);
      g.lineTo(x, n - f);
      g.stroke();
    }
    for (let j = 1; j < 10; j++) {
      const y = f + ((n - 2 * f) * j) / 10;
      g.beginPath();
      g.moveTo(f, y);
      g.lineTo(n - f, y);
      g.stroke();
    }
    if (tint) {
      g.strokeStyle = palA('graphite100', 0.6);
      g.lineWidth = 3;
      g.strokeRect(1.5, 1.5, n - 3, n - 3);
    }
  };
  if (tint) return (cellWhiteTex ??= canvasTexture(draw));
  return (cellTex ??= canvasTexture(draw));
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
  /** belegte Flächen → ihre Module */
  used: ReadonlyMap<string, readonly PlacedModule[]>;
  excluded: ReadonlySet<string>;
  /** Module realistisch oder nach Ertrag gefärbt */
  colorBy?: 'modules' | 'yield';
}

const toScene = (v: readonly [number, number, number]) => new THREE.Vector3(v[0], v[2], -v[1]);

/** Module einer Gruppe als Instanzen (Box 1 × 1 × 1: x Breite, y Stärke, z Höhe die Neigung hinauf) */
function moduleMesh(mods: readonly { m: PlacedModule; color: THREE.Color | null }[], yieldMode: boolean): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: cells(yieldMode) });
  const mesh = new THREE.InstancedMesh(geo, mat, mods.length);
  const m4 = new THREE.Matrix4();
  mods.forEach(({ m, color }, i) => {
    const a = toScene(m.a);
    const s = toScene(m.s);
    const n = new THREE.Vector3().crossVectors(s, a).normalize();
    if (n.y < 0) n.negate();
    m4.makeBasis(a.multiplyScalar(m.w), n.multiplyScalar(MODULE_DEPTH), s.multiplyScalar(m.h));
    m4.setPosition(m.x, m.z, -m.y);
    mesh.setMatrixAt(i, m4);
    if (color) mesh.setColorAt(i, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.userData.category = 'analysis-solar';
  mesh.renderOrder = 2;
  return mesh;
}

/** Gruppen je Gebäude für view.analysis (Kinder mit userData.solarFaceId sind anklickbar) */
export function buildSolarOverlay(input: SolarOverlayInput): THREE.Group[] {
  const groups = new Map<string, THREE.Group>();
  const mods = new Map<string, { m: PlacedModule; color: THREE.Color | null }[]>();
  const yieldMode = input.colorBy === 'yield';
  const groupOf = (id: string) => {
    let g = groups.get(id);
    if (!g) {
      g = new THREE.Group();
      g.userData.solidOf = id;
      g.userData.category = 'analysis-solar';
      groups.set(id, g);
    }
    return g;
  };
  for (const f of input.faces) {
    if (f.kind === 'terrace' || f.tris.length < 9) continue;
    const excluded = input.excluded.has(f.id);
    const placed = input.used.get(f.id);
    const mat = excluded
      ? new THREE.MeshBasicMaterial({ color: 0xffffff, map: hatch(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
      : // belegt oder frei: die Fläche selbst bleibt unsichtbar (Module stehen darauf), aber anklickbar
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(faceGeometry(f), mat);
    m.userData.solarFaceId = f.id;
    m.userData.category = 'analysis-solar';
    m.renderOrder = 2;
    groupOf(f.buildingId).add(m);
    if (placed?.length) {
      const list = mods.get(f.buildingId) ?? [];
      const color = yieldMode ? yieldColor(f.kwh ?? 0) : null;
      for (const p of placed) list.push({ m: p, color });
      mods.set(f.buildingId, list);
    }
  }
  for (const [id, list] of mods) groupOf(id).add(moduleMesh(list, yieldMode));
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
