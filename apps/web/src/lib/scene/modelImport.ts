/*
 * 3D-Modelle importieren (Nutzer 01.12.2026): IFC (Vectorworks, Archicad, Revit, Allplan – openBIM) und OBJ (fast jedes
 * Programm). Die Datei liegt wie hochgeladene Pläne auf dem Server (`/api/files/…`); im Szenario steht nur ein Objekt
 * `modelOverlay` mit Umriss (Rechteck der Grundfläche), Lage, Drehung und den Angaben zum Laden. Geladen wird bei Bedarf im
 * Browser: OBJ mit three.js, IFC mit web-ifc (WebAssembly, erst beim ersten IFC nachgeladen).
 *
 * Das geladene Modell wird normiert: Meter, Y oben, Grundfläche mittig um den Ursprung, Unterkante auf 0. Die Szene skaliert es
 * über die Breite des Umrisses (wie importierte Zeichnungen: Eckgriffe ändern die Größe, Seitenverhältnis bleibt).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GenericObject, Point2 } from '../types';

export type ModelFormat = 'ifc' | 'obj';
export type ModelUnit = 'mm' | 'cm' | 'm';
export type ModelUp = 'y' | 'z';

export type ModelOverlayObject = GenericObject & {
  type: 'modelOverlay';
  footprint: { type: 'polygon'; polygon: Point2[] };
  properties: GenericObject['properties'] & {
    name: string;
    model: {
      url: string;
      format: ModelFormat;
      fileName: string;
      /** OBJ: Einheit der Datei (IFC liefert Meter) */
      unit: ModelUnit;
      /** OBJ: welche Achse oben ist (IFC: immer richtig) */
      up: ModelUp;
      /** Breite (x) der Grundfläche in Metern bei Maßstab 1 – Bezug für die Skalierung über den Umriss */
      base: number;
      /** Höhe über Gelände (m) */
      elevation?: number;
    };
  };
};

export const isModelOverlay = (o: { type: string }): o is ModelOverlayObject => o.type === 'modelOverlay';

export const UNIT_TO_M: Record<ModelUnit, number> = { mm: 0.001, cm: 0.01, m: 1 };

/** Endung → Format; null für alles andere */
export function modelFormatOf(fileName: string): ModelFormat | null {
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'ifc' ? 'ifc' : ext === 'obj' ? 'obj' : null;
}

/** Maßstab des Modells in der Szene (Breite des Umrisses ÷ Breite bei Maßstab 1) */
export function modelScale(o: ModelOverlayObject): number {
  const [nw, ne] = o.footprint.polygon;
  const w = Math.hypot(ne.x - nw.x, ne.y - nw.y);
  return o.properties.model.base > 0 ? w / o.properties.model.base : 1;
}

export interface LoadedModel {
  /** normiert: Meter, Y oben, Grundfläche mittig um 0, Unterkante 0 */
  root: THREE.Group;
  size: { x: number; y: number; z: number };
  meshes: number;
  triangles: number;
}

const MODEL_MATERIAL = () => new THREE.MeshLambertMaterial({ color: 0xf1f1ee, side: THREE.DoubleSide });

/** Gruppe in Meter und Y oben bringen, mittig um den Ursprung legen, Unterkante auf 0 */
function normalize(root: THREE.Group, unitToM: number, up: ModelUp): LoadedModel {
  if (up === 'z') root.rotation.x = -Math.PI / 2;
  root.scale.setScalar(unitToM);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const wrap = new THREE.Group();
  wrap.add(root);
  if (!box.isEmpty()) {
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -box.min.y, -c.z);
  }
  wrap.updateMatrixWorld(true);
  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  let meshes = 0;
  let triangles = 0;
  wrap.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const g = mesh.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { root: wrap, size: { x: size.x, y: size.y, z: size.z }, meshes, triangles };
}

/* ---------------- OBJ ---------------- */

async function loadObj(url: string, unit: ModelUnit, up: ModelUp): Promise<LoadedModel> {
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const text = await (await fetch(url, { credentials: 'same-origin' })).text();
  const obj = new OBJLoader().parse(text);
  const mat = MODEL_MATERIAL();
  obj.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = mat;
      if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
    }
  });
  const root = new THREE.Group();
  root.add(obj);
  return normalize(root, UNIT_TO_M[unit], up);
}

/** Einheit einer OBJ-Datei raten: sehr große Ausdehnung = Millimeter, große = Zentimeter (Gebäude sind selten über 500 m) */
export function guessObjUnit(extent: number): ModelUnit {
  return extent > 5000 ? 'mm' : extent > 600 ? 'cm' : 'm';
}

/* ---------------- IFC (web-ifc) ---------------- */

let ifcApi: Promise<import('web-ifc').IfcAPI> | null = null;
function ifc(): Promise<import('web-ifc').IfcAPI> {
  if (!ifcApi) {
    ifcApi = (async () => {
      const [{ IfcAPI }, { default: wasmUrl }] = await Promise.all([import('web-ifc'), import('web-ifc/web-ifc.wasm?url')]);
      const api = new IfcAPI();
      await api.Init((path: string) => (path.endsWith('.wasm') ? wasmUrl : path), true);
      return api;
    })();
    ifcApi.catch(() => (ifcApi = null));
  }
  return ifcApi;
}

async function loadIfc(url: string): Promise<LoadedModel> {
  const [api, buf] = await Promise.all([ifc(), fetch(url, { credentials: 'same-origin' }).then((r) => r.arrayBuffer())]);
  const id = api.OpenModel(new Uint8Array(buf), { COORDINATE_TO_ORIGIN: true });
  // Geometrie je Farbe zusammenfassen (große Modelle: tausende Bauteile → wenige Meshes)
  const byColor = new Map<string, { color: THREE.Color; opacity: number; geos: THREE.BufferGeometry[] }>();
  try {
    api.StreamAllMeshes(id, (mesh) => {
      const placed = mesh.geometries;
      for (let i = 0; i < placed.size(); i++) {
        const pg = placed.get(i);
        const g = api.GetGeometry(id, pg.geometryExpressID);
        const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
        const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
        (g as { delete?: () => void }).delete?.();
        if (!v.length || !ix.length) continue;
        const n = v.length / 6;
        const pos = new Float32Array(n * 3);
        const nor = new Float32Array(n * 3);
        for (let k = 0; k < n; k++) {
          pos[3 * k] = v[6 * k];
          pos[3 * k + 1] = v[6 * k + 1];
          pos[3 * k + 2] = v[6 * k + 2];
          nor[3 * k] = v[6 * k + 3];
          nor[3 * k + 1] = v[6 * k + 4];
          nor[3 * k + 2] = v[6 * k + 5];
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setIndex(new THREE.BufferAttribute(new Uint32Array(ix), 1));
        geo.applyMatrix4(new THREE.Matrix4().fromArray(pg.flatTransformation));
        const c = pg.color;
        const key = `${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)},${c.w.toFixed(2)}`;
        let bucket = byColor.get(key);
        if (!bucket) byColor.set(key, (bucket = { color: new THREE.Color(c.x, c.y, c.z), opacity: c.w, geos: [] }));
        bucket.geos.push(geo);
      }
      // web-ifc 0.0.68: FlatMesh hat zur Laufzeit kein delete() (anders als die Typen)
      (mesh as { delete?: () => void }).delete?.();
    });
  } finally {
    api.CloseModel(id);
  }
  const root = new THREE.Group();
  for (const b of byColor.values()) {
    const merged = mergeGeometries(b.geos, false);
    b.geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mat = new THREE.MeshLambertMaterial({ color: b.color, transparent: b.opacity < 0.99, opacity: b.opacity, side: THREE.DoubleSide, depthWrite: b.opacity >= 0.99 });
    root.add(new THREE.Mesh(merged, mat));
  }
  // web-ifc liefert Meter mit Y oben
  return normalize(root, 1, 'y');
}

/* ---------------- Cache ---------------- */

const cache = new Map<string, Promise<LoadedModel>>();
const ready = new Map<string, LoadedModel>();

const keyOf = (m: ModelOverlayObject['properties']['model']) => `${m.url}|${m.format}|${m.format === 'obj' ? m.unit + m.up : ''}`;

/** Modell laden (je Datei, Einheit und Achse einmal) */
export function loadModel(m: ModelOverlayObject['properties']['model']): Promise<LoadedModel> {
  const key = keyOf(m);
  let p = cache.get(key);
  if (!p) {
    p = (m.format === 'ifc' ? loadIfc(m.url) : loadObj(m.url, m.unit, m.up)).then((r) => {
      ready.set(key, r);
      return r;
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** schon geladenes Modell (für den synchronen Szenenaufbau), sonst null */
export const loadedModel = (m: ModelOverlayObject['properties']['model']): LoadedModel | null => ready.get(keyOf(m)) ?? null;

/** Umriss (NW, NE, SE, SW in lokalen Metern) für eine Grundfläche von `x` × `z` Metern */
export function modelFootprint(x: number, z: number): Point2[] {
  const w = Math.max(0.5, x) / 2;
  const d = Math.max(0.5, z) / 2;
  return [
    { x: -w, y: d },
    { x: w, y: d },
    { x: w, y: -d },
    { x: -w, y: -d }
  ];
}
