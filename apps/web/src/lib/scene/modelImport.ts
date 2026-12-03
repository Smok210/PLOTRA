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
import { lonLatToLocal } from '../util/geo';
import { utmLike, utmToLonLat, utmZoneOf } from '../cad/utm';
import { featureEdges } from './modelEdges';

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
      /** Lage aus der Datei übernommen (IFC-Georeferenz), sonst von Hand gesetzt */
      georef?: GeorefKind | null;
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

/*
 * Georeferenz (Nutzer 01.12.2026). Drei Quellen, die beste gewinnt:
 *  - 'map':   IFC4 IfcMapConversion (+ IfcProjectedCRS) – Ost/Nord, Drehung der x-Achse, Maßstab
 *  - 'pset':  IFC2x3 Eigenschaften ePset_MapConversion / ePset_ProjectedCRS (deutsche BIM-Vorgaben, Vectorworks)
 *  - 'site':  IfcSite RefLatitude/RefLongitude mit TrueNorth (grob: nur Ursprung und Nordrichtung)
 * Ost/Nord werden als UTM verstanden (ETRS89 EPSG:258xx, WGS84 EPSG:326xx, sonst Zone aus dem Vorsatz oder vom Projekt);
 * Gauß-Krüger und andere Systeme werden nicht umgerechnet.
 */
export type GeorefKind = 'map' | 'pset' | 'site';
export type ModelGeoref =
  | { kind: 'map' | 'pset'; e: number; n: number; height: number; xAxis: number; scale: number; crs: string | null }
  | { kind: 'site'; lon: number; lat: number; north: number };

export interface LoadedModel {
  /** normiert: Meter, Y oben, Grundfläche mittig um 0, Unterkante 0 */
  root: THREE.Group;
  size: { x: number; y: number; z: number };
  meshes: number;
  triangles: number;
  /** IFC: Lage des Projektursprungs und Richtung der Projekt-x-Achse im normierten Modell (three-Koordinaten x/z) */
  frame?: { origin: { x: number; z: number }; xDir: { x: number; z: number } };
  georef?: ModelGeoref | null;
  /** OBJ: aus der Datei geschätzte Achse oben (unabhängig von der beim Laden gewählten) */
  upGuess?: ModelUp;
  /** Kanten (Segmentpaare im normierten Modell) wie bei den Baukörpern, einmal je geladenem Modell berechnet */
  edges?: Float32Array | null;
}

const MODEL_MATERIAL = () => new THREE.MeshLambertMaterial({ color: 0xf1f1ee, side: THREE.DoubleSide });

/**
 * Losgelöste Teile über oder unter dem Modell entfernen (Nutzer 03.12.2026: Vectorworks legt den Lageplan als eigene Objekte
 * rund 130 m über das Gebäude). Sie blähten die Ausdehnung auf: Höhe, Mitte und Grundfläche passten nicht mehr zum Gebäude.
 * Die Teile werden nach ihrer Höhenlage zu Gruppen zusammengefasst, die sich berühren oder nah beieinander liegen; bleibt
 * zwischen zwei Gruppen eine Lücke von mehr als GAP_M, gilt nur die Gruppe mit der meisten Geometrie als Modell.
 */
const GAP_M = 5;
function dropDetachedParts(root: THREE.Object3D) {
  const parts: { mesh: THREE.Mesh; lo: number; hi: number; n: number }[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const b = new THREE.Box3().setFromObject(mesh);
    if (!b.isEmpty()) parts.push({ mesh, lo: b.min.y, hi: b.max.y, n: mesh.geometry.attributes.position?.count ?? 0 });
  });
  if (parts.length < 2) return;
  parts.sort((p, q) => p.lo - q.lo);
  const groups: { hi: number; n: number; items: typeof parts }[] = [];
  for (const p of parts) {
    const g = groups[groups.length - 1];
    if (g && p.lo <= g.hi + GAP_M) {
      g.hi = Math.max(g.hi, p.hi);
      g.n += p.n;
      g.items.push(p);
    } else groups.push({ hi: p.hi, n: p.n, items: [p] });
  }
  if (groups.length < 2) return;
  const keep = groups.reduce((a, g) => (g.n > a.n ? g : a));
  for (const g of groups) if (g !== keep) for (const p of g.items) p.mesh.removeFromParent();
}

/** Gruppe in Meter und Y oben bringen, mittig um den Ursprung legen, Unterkante auf 0 */
function normalize(root: THREE.Group, unitToM: number, up: ModelUp): LoadedModel {
  if (up === 'z') root.rotation.x = -Math.PI / 2;
  root.scale.setScalar(unitToM);
  root.updateMatrixWorld(true);
  dropDetachedParts(root);
  const box = new THREE.Box3().setFromObject(root);
  const wrap = new THREE.Group();
  wrap.add(root);
  let shift = { x: 0, z: 0 };
  if (!box.isEmpty()) {
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -box.min.y, -c.z);
    shift = { x: -c.x, z: -c.z };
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
  return { root: wrap, size: { x: size.x, y: size.y, z: size.z }, meshes, triangles, shift } as LoadedModel & { shift: { x: number; z: number } };
}

/*
 * Achse oben raten (Nutzer 03.12.2026: OBJ aus Rhino/Vectorworks/SketchUp sind meist Z oben und lagen gekippt). Gebäude haben
 * viel waagrechte Fläche (Decken, Dächer, Böden): die Achse, zu der die meiste Fläche senkrecht steht, ist oben. Wände verteilen
 * sich auf die beiden waagrechten Achsen und verlieren deshalb.
 */
export function guessUpAxis(meshes: { positions: ArrayLike<number>; index?: ArrayLike<number> | null }[]): ModelUp {
  let ay = 0;
  let az = 0;
  for (const { positions: p, index } of meshes) {
    const n = index ? index.length : p.length / 3;
    for (let i = 0; i + 2 < n; i += 3) {
      const a = 3 * (index ? index[i] : i);
      const b = 3 * (index ? index[i + 1] : i + 1);
      const c = 3 * (index ? index[i + 2] : i + 2);
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 0)) continue;
      // nur (fast) waagrechte Flächen zählen, gewichtet mit ihrer Fläche (len / 2)
      if (Math.abs(ny) > 0.9 * len) ay += len;
      else if (Math.abs(nz) > 0.9 * len) az += len;
    }
  }
  return az > ay ? 'z' : 'y';
}

/** Kanten eines normierten Modells (Knickwinkel wie bei den Baukörpern); sehr große Modelle ohne Kanten */
const MAX_EDGE_TRIANGLES = 1_500_000;
export function modelEdges(m: LoadedModel): Float32Array | null {
  if (m.edges !== undefined) return m.edges;
  if (m.triangles > MAX_EDGE_TRIANGLES) return (m.edges = null);
  // alle Dreiecke im normierten Modell (Meter), dann Kanten ohne Dreiecksdiagonalen (modelEdges.ts, Nutzer 03.12.2026)
  const tris: number[] = [];
  const v = new THREE.Vector3();
  m.root.updateMatrixWorld(true);
  m.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material;
    if (mat && (mat as THREE.MeshLambertMaterial).transparent) return;
    const pos = mesh.geometry.getAttribute('position');
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      tris.push(v.x, v.y, v.z);
    }
  });
  const out = featureEdges(tris, { creaseDeg: 20, tol: 0.002 });
  return (m.edges = out.length ? out : null);
}

/** nur für Tests: normieren (Meter, Y oben) */
export const normalizeForTest = (root: THREE.Group) => normalize(root, 1, 'y');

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
  const upGuess = guessUpAxis(
    (() => {
      const list: { positions: ArrayLike<number>; index?: ArrayLike<number> | null }[] = [];
      // OBJLoader legt die Netze ohne eigene Transformation an: die Rohdaten genügen
      obj.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (mesh.isMesh) list.push({ positions: mesh.geometry.attributes.position.array, index: mesh.geometry.index?.array ?? null });
      });
      return list;
    })()
  );
  const root = new THREE.Group();
  root.add(obj);
  return { ...normalize(root, UNIT_TO_M[unit], up), upGuess };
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
  let georef: ModelGeoref | null = null;
  try {
    georef = await readGeoref(api, id);
  } catch (e) {
    console.warn('IFC georeference could not be read', e);
  }
  // Geometrie je Farbe zusammenfassen (große Modelle: tausende Bauteile → wenige Meshes)
  const byColor = new Map<string, { color: THREE.Color; opacity: number; geos: THREE.BufferGeometry[] }>();
  let coord: THREE.Matrix4 | null = null;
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
    // Lage des Projektursprungs: web-ifc verschiebt das Modell zum Ursprung (COORDINATE_TO_ORIGIN) und dreht Z nach Y oben
    const m = api.GetCoordinationMatrix(id);
    if (m?.length === 16) coord = new THREE.Matrix4().fromArray(m);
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
  const out = normalize(root, 1, 'y') as LoadedModel & { shift: { x: number; z: number } };
  const o = new THREE.Vector3(0, 0, 0).applyMatrix4(coord ?? new THREE.Matrix4());
  const x1 = new THREE.Vector3(1, 0, 0).applyMatrix4(coord ?? new THREE.Matrix4());
  const dx = x1.x - o.x;
  const dz = x1.z - o.z;
  const l = Math.hypot(dx, dz) || 1;
  out.frame = { origin: { x: o.x + out.shift.x, z: o.z + out.shift.z }, xDir: { x: dx / l, z: dz / l } };
  out.georef = georef;
  return out;
}

/* ---------------- IFC-Georeferenz lesen ---------------- */

type Api = import('web-ifc').IfcAPI;
const val = (v: unknown): unknown => (v && typeof v === 'object' && 'value' in (v as object) ? (v as { value: unknown }).value : v);
const num = (v: unknown): number | null => {
  const raw = val(v);
  // nicht gesetzte Angaben ($) kommen als null/undefined – nicht als 0 lesen
  if (raw === null || raw === undefined || raw === '') return null;
  const x = Number(raw);
  return Number.isFinite(x) ? x : null;
};
/** Maßstab der MapConversion: fehlt er oder ist er unsinnig, gilt 1 */
const scaleOf = (v: unknown) => {
  const x = num(v);
  return x !== null && x > 0 ? x : 1;
};

async function readGeoref(api: Api, id: number): Promise<ModelGeoref | null> {
  const W = await import('web-ifc');
  // 1. IFC4: IfcMapConversion
  const mcs = api.GetLineIDsWithType(id, W.IFCMAPCONVERSION);
  if (mcs.size() > 0) {
    const mc = api.GetLine(id, mcs.get(0), true);
    const e = num(mc.Eastings);
    const n = num(mc.Northings);
    if (e !== null && n !== null) {
      const xa = num(mc.XAxisAbscissa) ?? 1;
      const xo = num(mc.XAxisOrdinate) ?? 0;
      const crsName = val(mc.TargetCRS?.Name);
      return { kind: 'map', e, n, height: num(mc.OrthogonalHeight) ?? 0, xAxis: Math.atan2(xo, xa), scale: scaleOf(mc.Scale), crs: typeof crsName === 'string' ? crsName : null };
    }
  }
  // 2. IFC2x3: Eigenschaftssätze ePset_MapConversion / ePset_ProjectedCRS
  const psets = api.GetLineIDsWithType(id, W.IFCPROPERTYSET);
  let pm: Record<string, unknown> | null = null;
  let crs: string | null = null;
  for (let i = 0; i < psets.size(); i++) {
    const ps = api.GetLine(id, psets.get(i), false);
    const name = String(val(ps.Name) ?? '');
    if (name !== 'ePset_MapConversion' && name !== 'ePset_ProjectedCRS') continue;
    const props: Record<string, unknown> = {};
    for (const ref of ps.HasProperties ?? []) {
      const p = api.GetLine(id, Number(val(ref)), false);
      props[String(val(p.Name))] = val(p.NominalValue);
    }
    if (name === 'ePset_MapConversion') pm = props;
    else if (typeof props.Name === 'string') crs = props.Name;
  }
  if (pm) {
    const e = num(pm.Eastings);
    const n = num(pm.Northings);
    if (e !== null && n !== null) {
      const xa = num(pm.XAxisAbscissa) ?? 1;
      const xo = num(pm.XAxisOrdinate) ?? 0;
      return { kind: 'pset', e, n, height: num(pm.OrthogonalHeight) ?? 0, xAxis: Math.atan2(xo, xa), scale: scaleOf(pm.Scale), crs };
    }
  }
  // 3. IfcSite: Breite/Länge des Grundstücks, Nordrichtung aus dem Darstellungskontext
  const sites = api.GetLineIDsWithType(id, W.IFCSITE);
  if (sites.size() > 0) {
    const site = api.GetLine(id, sites.get(0), false);
    const dms = (a: unknown): number | null => {
      const arr = (Array.isArray(a) ? a : (val(a) as unknown[])) as unknown[] | null;
      if (!Array.isArray(arr) || !arr.length) return null;
      const [d, m = 0, s = 0, us = 0] = arr.map((x) => Number(val(x)) || 0);
      const sign = d < 0 || m < 0 || s < 0 ? -1 : 1;
      return sign * (Math.abs(d) + Math.abs(m) / 60 + (Math.abs(s) + Math.abs(us) / 1e6) / 3600);
    };
    const lat = dms(site.RefLatitude);
    const lon = dms(site.RefLongitude);
    if (lat !== null && lon !== null && (lat !== 0 || lon !== 0)) {
      let north = 0;
      const ctxs = api.GetLineIDsWithType(id, W.IFCGEOMETRICREPRESENTATIONCONTEXT);
      for (let i = 0; i < ctxs.size(); i++) {
        const c = api.GetLine(id, ctxs.get(i), true);
        const r = c.TrueNorth?.DirectionRatios;
        if (Array.isArray(r) && r.length >= 2) {
          const tx = Number(val(r[0])) || 0;
          const ty = Number(val(r[1])) || 0;
          if (tx || ty) north = Math.atan2(tx, ty);
          break;
        }
      }
      return { kind: 'site', lon, lat, north };
    }
  }
  return null;
}

/** UTM-Zone aus dem Koordinatensystem (EPSG:25832/25833, 32632 …, „UTM32“) oder null */
function zoneOfCrs(crs: string | null): number | null {
  if (!crs) return null;
  const m = /(?:EPSG:?\s*)?(258|326)(\d{2})\b/i.exec(crs) ?? null;
  if (m) return Number(m[2]);
  const u = /UTM\D{0,6}(\d{2})/i.exec(crs);
  return u ? Number(u[1]) : null;
}

/** Gauß-Krüger und andere Systeme, die hier nicht umgerechnet werden */
const unsupportedCrs = (crs: string | null) => !!crs && /(3146[6-9]|31467|DHDN|Gauss|Gauß|GK\s?\d)/i.test(crs);

export interface GeorefPlacement {
  position: Point2;
  /** Grad gegen den Uhrzeigersinn */
  rotation: number;
  kind: GeorefKind;
  /** Abstand vom Projektbezugspunkt (m) */
  distance: number;
  crs: string | null;
}

/**
 * Lage des Modells im Projekt (lokale Meter um `ref` [lon, lat]) aus der Georeferenz; null ohne Georeferenz oder bei einem
 * Koordinatensystem, das nicht umgerechnet wird. `scale` = Maßstab des Modells in der Szene (beim Import 1).
 */
export function georefPlacement(m: LoadedModel, ref: [number, number], scale = 1): GeorefPlacement | { error: 'crs'; crs: string | null } | null {
  const g = m.georef;
  const f = m.frame;
  if (!g || !f) return null;
  // Projektkoordinaten (x Ost, y Nord des Projekts, Meter) → lokale Meter
  let toLocal: (x: number, y: number) => Point2;
  let crs: string | null = null;
  if (g.kind === 'site') {
    const o = lonLatToLocal(g.lon, g.lat, ref);
    const c = Math.cos(g.north);
    const s = Math.sin(g.north);
    toLocal = (x, y) => ({ x: o.x + c * x - s * y, y: o.y + s * x + c * y });
  } else {
    crs = g.crs;
    if (unsupportedCrs(g.crs)) return { error: 'crs', crs: g.crs };
    const like = utmLike(g.e, g.n);
    const zone = zoneOfCrs(g.crs) ?? like?.zone ?? utmZoneOf(ref[0]);
    const off = like?.zone ? like.zone * 1_000_000 : 0;
    if (!like && !zoneOfCrs(g.crs)) return { error: 'crs', crs: g.crs };
    const c = Math.cos(g.xAxis) * g.scale;
    const s = Math.sin(g.xAxis) * g.scale;
    toLocal = (x, y) => {
      const e = g.e - off + c * x - s * y;
      const n = g.n + s * x + c * y;
      const [lon, lat] = utmToLonLat(e, n, zone);
      return lonLatToLocal(lon, lat, ref);
    };
  }
  const m0 = toLocal(0, 0);
  const m1 = toLocal(10, 0);
  const phi = Math.atan2(m1.y - m0.y, m1.x - m0.x);
  // Projekt-x-Achse im normierten Modell (Plan: x, -z) – web-ifc lässt sie in der Regel auf x
  const beta = Math.atan2(-f.xDir.z, f.xDir.x);
  const rho = phi - beta;
  // Ursprung im normierten Modell (Plan), mit dem Maßstab der Szene, gedreht
  const ox = f.origin.x * scale;
  const oy = -f.origin.z * scale;
  const pos = { x: m0.x - (Math.cos(rho) * ox - Math.sin(rho) * oy), y: m0.y - (Math.sin(rho) * ox + Math.cos(rho) * oy) };
  return { position: pos, rotation: (rho * 180) / Math.PI, kind: g.kind, distance: Math.hypot(m0.x, m0.y), crs };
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
