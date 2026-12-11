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

/**
 * Grenzlinienkarte aus der Materialkarte (Nutzer 02.12.2026): Die Karte mit reinen Farben färbte das Ergebnis ein (Magenta-Lisenen,
 * gelbe Bänder). Ans Modell geht stattdessen nur, wo ein Material endet: schwarze Linien (etwa 2 px) auf Weiß, keine Farbe.
 * Die Lage der Grenzen bleibt also erhalten, welches Material wohin gehört, zeigt das Eingabebild. `tol`: Summe der
 * RGB-Abstände, ab der zwei Nachbarpixel als verschiedene Flächen gelten (Kantenglättung bleibt darunter oder wird Linie).
 */
export function outlinePixels(src: Uint8ClampedArray, width: number, height: number, tol = 48): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length).fill(255);
  const differs = (a: number, b: number) =>
    Math.abs(src[a]! - src[b]!) + Math.abs(src[a + 1]! - src[b + 1]!) + Math.abs(src[a + 2]! - src[b + 2]!) > tol;
  const ink = (i: number) => {
    out[i] = out[i + 1] = out[i + 2] = 0;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (x + 1 < width && differs(i, i + 4)) {
        ink(i);
        ink(i + 4);
      }
      if (y + 1 < height && differs(i, i + width * 4)) {
        ink(i);
        ink(i + width * 4);
      }
    }
  }
  return out;
}

/** Grenzlinienkarte als PNG-Data-URL aus der farbigen Materialkarte (PNG-Data-URL) */
export async function outlineMask(dataUrl: string, tol = 48): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  data.data.set(outlinePixels(data.data, c.width, c.height, tol));
  g.putImageData(data, 0, 0);
  return c.toDataURL('image/png');
}
