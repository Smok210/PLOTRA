// Musterhaus für die Stilbilder (Dok. 76 §23): ein kleines Haus mit vier Geschossen, Fenstern, Balkon und Treppenhaus, in
// jedem Stil gleich aufgebaut. Gilt, solange das gewählte Gebäude keine Öffnungen hat (Grundrisse noch nicht geladen oder
// noch nicht berechnet) – so zeigen die Stilbilder immer Wand, Fenster, Geländer und Dach des Stils.

import type { PtM } from '../workspace/floorPlanDto';
import { composeFacade, emptyMeshes, emptyRecord, type FacadeLayout } from './facade3d';
import { resolveDesign, type FacadeDesign } from './facadeDesign';
import { elevationThumb, elevationViews } from './facadeElevation';

const W = 15, D = 11;
const S = { x: 0, y: -1 };
const win = (x: number, w = 1.26): FacadeLayout['openings'][number] => ({ kind: 'window', a: { x, y: 0 }, b: { x: x + w, y: 0 }, n: S, sill: 0.9, height: 1.38 });
const LAYOUT: FacadeLayout = {
  outline: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: 0, y: D }],
  openings: [win(1.1), win(3.5), { kind: 'french', a: { x: 9.2, y: 0 }, b: { x: 10.4, y: 0 }, n: S, sill: 0, height: 2.2 }, win(11.4), win(13.0, 1.0)],
  freisitze: [{ kind: 'balcony', a: { x: 8.3, y: 0 }, b: { x: 11.3, y: 0 }, n: S, depth: 1.5 }],
  cores: [{ a: { x: 6.0, y: 0 }, b: { x: 8.2, y: 0 }, n: S }],
  galleries: [],
  facadeEdges: [{ a: { x: 0, y: 0 }, b: { x: W, y: 0 }, n: S }],
  source: 'variant',
};
const EDGES: [PtM, PtM][] = LAYOUT.outline.map((p, i) => [p, LAYOUT.outline[(i + 1) % 4]!]);
const FLOORS = [{ z: 0, h: 3.2, commercial: false }, { z: 3.2, h: 3, commercial: false }, { z: 6.2, h: 3, commercial: false }, { z: 9.2, h: 3, commercial: false }];

const cache = new Map<string, string>();
/** Stilbild des Musterhauses (Südansicht) als SVG */
export function sampleThumb(design: FacadeDesign, w = 150, h = 96): string {
  const key = JSON.stringify(design) + w + 'x' + h;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const rd = resolveDesign(design);
  const rec = emptyRecord(rd);
  composeFacade([{ layout: LAYOUT, floors: FLOORS, edges: EDGES, flatRoof: true }], rd, emptyMeshes(), undefined, true, rec, {});
  const v = elevationViews(rec, rd, 0).find((x) => x.compass === 'S');
  const svg = v ? elevationThumb(v, w, h) : '';
  if (cache.size > 300) cache.clear();
  cache.set(key, svg);
  return svg;
}
