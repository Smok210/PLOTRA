// Rhino-Export im Browser (.3dm, Dok. 85 §5; Vorbild Planimetric, das rhino3dm als WASM nutzt). Bisher lieferte die API für
// „Rhino 3DM“ nur 501 – der Export entsteht jetzt aus derselben Szene wie OBJ/glTF:
//   - Ebenen „PLOTRA“ › je Gebäude bzw. Fläche eine Unterebene (Name wie in der App), dazu „Umgebung“ und „Gelände“
//   - je Fläche ein Mesh-Objekt mit Namen (Baukörper, Dach, Wohnung, Fassade · Material …) und der Farbe der Ansicht
//   - Einheit Meter, x Ost, y Nord, z oben; Georeferenz über den EarthAnchorPoint (Referenzpunkt des Projekts)
// rhino3dm (McNeel, MIT, ~2,6 MB WASM) wird erst beim Export geladen.
import type { SceneView } from '../scene/SceneView';
import { collectSceneParts, disposeParts, type ScenePart } from '../scene/exporters';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RhinoModule = any;

export interface RhinoExportOptions {
  includeContext: boolean;
  /** Referenzpunkt [lon, lat] */
  lonLat: [number, number];
  /** Anzeigename eines Szenario-Objekts (Gebäude, Fläche) */
  labelOf: (objectId: string) => string | null;
  /** Übersetzung der Ebenen- und Objektnamen */
  label?: (s: string) => string;
}

let modulePromise: Promise<RhinoModule> | null = null;
/** rhino3dm laden (Browser: WASM aus den Assets; in Node findet die Bibliothek ihre Datei selbst) */
export function loadRhino(): Promise<RhinoModule> {
  modulePromise ??= (async () => {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const [{ default: rhino3dm }, { default: wasmUrl }] = await Promise.all([import('rhino3dm/rhino3dm.module.js'), import('rhino3dm/rhino3dm.wasm?url')]);
      return rhino3dm({ locateFile: () => wasmUrl });
    }
    // nur Node (Tests): nicht ins Browser-Bundle aufnehmen
    const spec = 'rhino3dm';
    const { default: rhino3dm } = (await import(/* @vite-ignore */ spec)) as { default: () => Promise<RhinoModule> };
    return rhino3dm();
  })();
  modulePromise.catch(() => (modulePromise = null));
  return modulePromise;
}

/** Objektname je Kategorie der Szene (englischer Quelltext, übersetzt über `label`) */
export function partName(p: Pick<ScenePart, 'group' | 'category'>): string {
  if (p.group === 'facade') return `Facade · ${p.category}`;
  if (p.group === 'context') return 'Context building';
  if (p.group === 'terrain') return 'Terrain';
  switch (p.category) {
    case 'building-roof':
      return 'Roof';
    case 'building-unit':
      return 'Apartment';
    case 'building':
      return 'Building volume';
    case 'park':
      return 'Park';
    case 'road':
      return 'Road';
    case 'parking':
      return 'Parking';
    case 'outdoor':
      return 'Outdoor space';
    case 'zone':
      return 'Zone';
    default:
      return p.category.replace(/^building-/, '').replace(/-/g, ' ');
  }
}

const rgb = (c: { r: number; g: number; b: number }) => ({ r: Math.round(c.r * 255), g: Math.round(c.g * 255), b: Math.round(c.b * 255), a: 255 });

/** three-Geometrie (Welt, y oben) → Rhino-Mesh (x Ost, y Nord, z oben) */
function toRhinoMesh(rh: RhinoModule, g: ScenePart['geometry']): unknown | null {
  const pos = g.getAttribute('position');
  if (!pos || pos.count < 3) return null;
  const mesh = new rh.Mesh();
  const vs = mesh.vertices();
  for (let i = 0; i < pos.count; i++) vs.add(pos.getX(i), -pos.getZ(i), pos.getY(i));
  const fs = mesh.faces();
  const idx = g.getIndex();
  const n = idx ? idx.count : pos.count;
  let faces = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, c = idx ? idx.getX(i + 2) : i + 2;
    if (a === b || b === c || a === c) continue;
    fs.addTriFace(a, b, c);
    faces++;
  }
  if (!faces) {
    mesh.delete?.();
    return null;
  }
  mesh.normals().computeNormals();
  mesh.compact();
  return mesh;
}

/** .3dm aus vorbereiteten Flächen (testbar ohne Szene) */
export function partsTo3dm(rh: RhinoModule, parts: readonly ScenePart[], opts: Omit<RhinoExportOptions, 'includeContext'>): Uint8Array {
  const tr = opts.label ?? ((s: string) => s);
  const doc = new rh.File3dm();
  const settings = doc.settings();
  settings.modelUnitSystem = rh.UnitSystem.Meters;
  const ea = settings.earthAnchorPoint;
  ea.earthBasepointLatitude = opts.lonLat[1];
  ea.earthBasepointLongitude = opts.lonLat[0];
  ea.earthBasepointElevation = 0;
  ea.modelBasePoint = [0, 0, 0];
  ea.modelNorth = [0, 1, 0];
  ea.modelEast = [1, 0, 0];
  ea.name = 'PLOTRA';
  settings.earthAnchorPoint = ea;

  const layers = doc.layers();
  const rootLayer = new rh.Layer();
  rootLayer.name = 'PLOTRA';
  rootLayer.color = { r: 40, g: 40, b: 40, a: 255 };
  const rootId = layers.findIndex(layers.add(rootLayer)).id as string;
  const layerIdx = new Map<string, number>();
  const usedNames = new Set<string>();
  const layerOf = (key: string, name: string, color: { r: number; g: number; b: number; a: number }): number => {
    let i = layerIdx.get(key);
    if (i !== undefined) return i;
    const l = new rh.Layer();
    // Ebenennamen dürfen in Rhino unter derselben Ebene nicht doppelt vorkommen
    let nm = name;
    for (let k = 2; usedNames.has(nm); k++) nm = `${name} (${k})`;
    usedNames.add(nm);
    l.name = nm;
    l.parentLayerId = rootId;
    l.color = color;
    i = layers.add(l) as number;
    layerIdx.set(key, i);
    return i;
  };

  let count = 0;
  for (const p of parts) {
    const key = p.group === 'context' ? 'ctx' : p.group === 'terrain' ? 'terrain' : `obj:${p.objectId ?? 'other'}`;
    const lname = p.group === 'context' ? tr('Context') : p.group === 'terrain' ? tr('Terrain') : ((p.objectId && opts.labelOf(p.objectId)) ?? tr('Other'));
    const li = layerOf(key, lname, rgb(p.color));
    const mesh = toRhinoMesh(rh, p.geometry);
    if (!mesh) continue;
    const at = new rh.ObjectAttributes();
    at.layerIndex = li;
    at.name = tr(partName(p).split(' · ')[0]!) + (p.group === 'facade' ? ` · ${p.category}` : '');
    at.colorSource = rh.ObjectColorSource.ColorFromObject;
    at.objectColor = rgb(p.color);
    doc.objects().add(mesh, at);
    count++;
  }
  if (!count) throw new Error('Nothing to export');
  return doc.toByteArray() as Uint8Array;
}

/** Rhino-Datei (.3dm) der aktuellen Szene */
export async function exportRhino(view: SceneView, opts: RhinoExportOptions): Promise<Uint8Array> {
  const rh = await loadRhino();
  const parts = collectSceneParts(view, opts.includeContext);
  try {
    return partsTo3dm(rh, parts, opts);
  } finally {
    disposeParts(parts);
  }
}
