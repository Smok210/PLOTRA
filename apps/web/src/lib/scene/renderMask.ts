// Materialkarte fürs KI-Rendering (Dok. 76 §15): zweites Bild derselben Ansicht, in dem jede Fläche eines gestalteten Gebäudes in
// einer reinen Farbe für ihr Material steht (schwarz = keine Angabe). Der Server erklärt dem Modell die Farben mit einer Legende.
// Farben und Materialien müssen zu apps/api/src/lib/renderPrompts.ts passen (MASK_COLOURS, MASK_MATERIALS; renderMask.test.ts).

import { TRIM_KINDS, wallMats, type ResolvedDesign } from './facadeDesign';

/** Kartenfarben in fester Reihenfolge; das erste Material der Legende bekommt die erste Farbe */
export const MASK_COLOURS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ff8000', '#8000ff'] as const;

/** Materialien, die in der Karte stehen können: Wand, Gliederung, Sonnenschutz, Dach (kein Glas, keine Rahmen und Geländer) */
export const MASK_MATERIALS: readonly string[] = [
  'plaster_white', 'plaster_warm', 'plaster_sage', 'brick_red', 'brick_light', 'brick_dark', 'concrete', 'timber', 'timber_grey', 'metal_dark', 'metal_light', 'stone',
  'textile_green', 'textile_sand', 'textile_terracotta', 'roof_gravel', 'roof_green', 'roof_membrane',
  'roof_tile_red', 'roof_tile_dark', 'roof_slate', 'roof_seam',
];

/**
 * Wunschreihenfolge der Materialien für die Karte aus den Gestaltungen der Gebäude: zuerst die Wandmaterialien (Gebäude, Zonen,
 * Seiten), dann die Gliederung, dann der Rest. Die Karte nimmt davon die ersten, die im Bild vorkommen.
 */
export function maskPreference(designs: readonly ResolvedDesign[]): string[] {
  const out: string[] = [];
  const add = (m: string | undefined) => {
    if (m && MASK_MATERIALS.includes(m) && !out.includes(m)) out.push(m);
  };
  for (const d of designs) wallMats(d).forEach(add);
  for (const d of designs) for (const k of TRIM_KINDS) add(d.trims[k]?.mat);
  for (const d of designs) add(d.roof);
  for (const d of designs) add(d.pitchedRoof);
  MASK_MATERIALS.forEach(add);
  return out;
}

/** Legende der Karte: die ersten vorhandenen Materialien in Wunschreihenfolge, höchstens so viele wie Kartenfarben */
export function maskLegend(preference: readonly string[], present: ReadonlySet<string>): string[] {
  return preference.filter((m) => present.has(m)).slice(0, MASK_COLOURS.length);
}
