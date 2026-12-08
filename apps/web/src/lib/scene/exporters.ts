import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { SceneView } from './SceneView';
import type { ScenarioStatistics } from '../workspace/statistics';
import { statRows, UNIT_TYPES } from '../workspace/statistics';
import { t } from '../i18n/index.svelte';

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.dataset.external = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadDataUrl(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.dataset.external = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const safeName = (s: string) => s.replace(/[^\w\-. ]+/g, '_').trim().replace(/\s+/g, '_') || 'scenario';

const EXPORT_SKIP = new Set(['contact-shadow', 'zone-corner', 'ground-contour', 'image-overlay-outline']);

/** Eine Fläche der Szene für die 3D-Exporte: Geometrie in Weltkoordinaten (Meter, y oben), Farbe und Zuordnung */
export interface ScenePart {
  geometry: THREE.BufferGeometry;
  color: THREE.Color;
  opacity: number;
  /** 'scenario' | 'facade' | 'context' | 'terrain' */
  group: 'scenario' | 'facade' | 'context' | 'terrain';
  /** Kategorie der Szene (building-volume, building-roof, building-unit, …; Fassade: Materialschlüssel) */
  category: string;
  /** Szenario-Objekt (Gebäude, Fläche), zu dem die Fläche gehört; bei der Fassade das Gebäude */
  objectId: string | null;
}

/**
 * Flächen der Szene für die 3D-Exporte (Gebäude + Flächen, mit eingeblendeter Fassade auch deren Bauteile; optional Kontext und
 * Gelände) als Kopien in Weltkoordinaten. Die Aufrufer geben die Geometrien wieder frei (disposeParts).
 */
export function collectSceneParts(view: SceneView, includeContext: boolean): ScenePart[] {
  const out: ScenePart[] = [];
  const add = (src: THREE.Object3D, group: ScenePart['group']) => {
    src.updateMatrixWorld(true);
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      const cat = String(o.userData.category ?? '');
      // Analyse-Overlays und reine Darstellungshilfen (weicher Kontaktschatten, Eckpunkte, Höhenlinien) sind keine Bauteile
      if (cat.startsWith('analysis') || EXPORT_SKIP.has(cat)) return;
      // dicke Linien (Kanten) sind technisch Meshes, aber keine Flächen
      if ((m as unknown as { isLineSegments2?: boolean }).isLineSegments2 || cat === 'facade-line') return;
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial | undefined;
      let owner: THREE.Object3D | null = o;
      while (owner && !owner.userData.objectId && !owner.userData.solidOf) owner = owner.parent;
      out.push({
        geometry: m.geometry.clone().applyMatrix4(m.matrixWorld),
        color: mat?.color?.clone() ?? new THREE.Color(0xffffff),
        opacity: mat?.transparent ? (mat.opacity ?? 1) : 1,
        group,
        category: group === 'facade' ? String(o.userData.facadeMat ?? 'part') : cat || 'object',
        objectId: owner ? String(owner.userData.objectId ?? owner.userData.solidOf) : null
      });
    });
  };
  add(view.objects, 'scenario');
  // Fassade aus dem Grundriss (Dok. 76 §17): Wandschicht, Fenster, Balkone und Dach, wenn sie im 3D eingeblendet ist
  if (view.facades.visible && view.facades.children.length) add(view.facades, 'facade');
  if (includeContext) {
    add(view.context, 'context');
    add(view.ground, 'terrain');
  }
  return out;
}

export const disposeParts = (parts: readonly ScenePart[]) => parts.forEach((p) => p.geometry.dispose());

/** Flächen als three-Gruppe (OBJ, glTF); `withColor`: Farbe des Originalmaterials (glTF) */
function collectMeshes(view: SceneView, includeContext: boolean, withColor: boolean): THREE.Group {
  const root = new THREE.Group();
  for (const p of collectSceneParts(view, includeContext)) {
    const mat = withColor
      ? new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, transparent: p.opacity < 1, opacity: p.opacity })
      : new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(p.geometry, mat);
    // Fassade: Name mit Material und Gebäude, damit sich die Bauteile im CAD nach Material trennen lassen
    mesh.name = `${p.group}_${p.category}_${p.objectId ?? root.children.length}`;
    root.add(mesh);
  }
  return root;
}

const disposeAll = (root: THREE.Object3D) =>
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    (m.material as THREE.Material | undefined)?.dispose?.();
  });

/** OBJ-Export. Koordinaten in Metern, y oben. */
export function exportOBJ(view: SceneView, includeContext: boolean): string {
  const root = collectMeshes(view, includeContext, false);
  const text = new OBJExporter().parse(root);
  disposeAll(root);
  return text;
}

/**
 * glTF 2.0 binär (.glb, Dok. 85 §5): dieselben Flächen wie OBJ, mit den Farben der Ansicht (Einfärbung nach Nutzung, Wohnungen,
 * Besonnung bleibt erhalten). Meter, y oben – direkt für Blender, Unreal, Twinmotion, three.js und Webviewer.
 */
export async function exportGLB(view: SceneView, includeContext: boolean): Promise<ArrayBuffer> {
  const root = collectMeshes(view, includeContext, true);
  root.name = 'PLOTRA';
  try {
    const out = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: false });
    return out as ArrayBuffer;
  } finally {
    disposeAll(root);
  }
}

/** Statistik als CSV (Excel-kompatibel, Semikolon + BOM). */
export function statisticsCSV(name: string, stats: ScenarioStatistics): string {
  const lines = statisticsTable(name, stats).map((l) => l.map(String));
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '\ufeff' + lines.map((l) => l.map(esc).join(';')).join('\r\n');
}

/** Kennzahlen als Tabelle (Zeilen), für CSV und das Blatt „Kennzahlen“ der XLSX-Datei */
export function statisticsTable(name: string, stats: ScenarioStatistics): (string | number)[][] {
  const rows = statRows(stats);
  const SECTION: Record<string, string> = { areas: t('Areas'), ratios: t('Ratios'), quantities: t('Quantities') };
  const lines: string[][] = [[t('Scenario'), name], [], [t('Section'), t('Metric'), t('Value')]];
  for (const [section, list] of Object.entries(rows)) {
    for (const r of list) lines.push([SECTION[section] ?? section, r.label, r.value === undefined ? '' : String(Math.round(r.value * 100) / 100)]);
  }
  lines.push([], [t('Statistics zone'), t('Type'), t('Area [m²]'), t('GFA [m²]'), t('NIA [m²]'), t('Units'), ...UNIT_TYPES.map((u) => t(u))]);
  for (const z of stats.statisticsZones) {
    lines.push([
      z.name,
      z.type,
      String(Math.round(z.area)),
      String(Math.round(z.areas.grossFloorArea)),
      String(Math.round(z.areas.netInternalArea)),
      String(z.quantities.numberOfUnits),
      ...UNIT_TYPES.map((t) => String(z.quantities.unitsByType[t] ?? 0))
    ]);
  }
  return lines;
}
