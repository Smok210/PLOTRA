import { describe, expect, it } from 'vitest';
import { encodePng } from '../src/lib/png.js';
import { edgeFidelity } from '../src/lib/renderFidelity.js';

/** Rechteck-Umriss (dunkel auf weiß) bzw. gefülltes Rechteck als „Rendering“ */
function image(w: number, h: number, x0: number, y0: number, x1: number, y1: number, filled: boolean, fg = 0, bg = 255): Buffer {
  const px = Buffer.alloc(w * h * 4, bg);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      const border = inside && (x === x0 || x === x1 || y === y0 || y === y1);
      if (filled ? inside : border) px.fill(fg, (y * w + x) * 4, (y * w + x) * 4 + 3);
      px[(y * w + x) * 4 + 3] = 255;
    }
  return encodePng(w, h, px);
}

describe('edge fidelity (Dok. 64 Treueprüfung)', () => {
  const lines = image(200, 150, 40, 30, 160, 110, false);
  it('is high when the rendered building matches the outline', async () => {
    const same = image(200, 150, 40, 30, 160, 110, true, 120, 230);
    expect(await edgeFidelity(same, lines)).toBeGreaterThan(0.9);
  });
  it('drops when the building is shifted or missing', async () => {
    const shifted = image(200, 150, 70, 50, 190, 130, true, 120, 230);
    const empty = image(200, 150, 0, 0, 0, 0, false, 230, 230);
    expect(await edgeFidelity(shifted, lines)).toBeLessThan(0.5);
    expect((await edgeFidelity(empty, lines)) ?? 0).toBeLessThan(0.2);
  });
  it('returns null without lines', async () => {
    const blank = image(100, 80, 0, 0, 0, 0, false, 255, 255);
    expect(await edgeFidelity(blank, blank)).toBeNull();
  });
});
