import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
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

/** OBJ-Export (Gebäude + Flächen, mit eingeblendeter Fassade auch deren Bauteile; optional Kontext und Gelände). Koordinaten in Metern, y oben. */
export function exportOBJ(view: SceneView, includeContext: boolean): string {
  const root = new THREE.Group();
  const add = (src: THREE.Object3D, prefix: string) => {
    src.updateMatrixWorld(true);
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      const cat = String(o.userData.category ?? '');
      if (cat.startsWith('analysis')) return;
      // dicke Linien (Kanten) sind technisch Meshes, aber keine Flächen
      if ((m as unknown as { isLineSegments2?: boolean }).isLineSegments2 || cat === 'facade-line') return;
      const clone = new THREE.Mesh(m.geometry.clone().applyMatrix4(m.matrixWorld), new THREE.MeshBasicMaterial());
      // Fassade: Name mit Material und Gebäude, damit sich die Bauteile im CAD nach Material trennen lassen
      clone.name = cat === 'facade' ? `${prefix}_${o.userData.facadeMat ?? 'part'}_${o.parent?.userData.solidOf ?? root.children.length}` : `${prefix}_${cat || 'object'}_${o.userData.objectId ?? root.children.length}`;
      root.add(clone);
    });
  };
  add(view.objects, 'scenario');
  // Fassade aus dem Grundriss (Dok. 76 §17): Wandschicht, Fenster, Balkone und Dach, wenn sie im 3D eingeblendet ist
  if (view.facades.visible && view.facades.children.length) add(view.facades, 'facade');
  if (includeContext) {
    add(view.context, 'context');
    add(view.ground, 'terrain');
  }
  const text = new OBJExporter().parse(root);
  root.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
  return text;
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
