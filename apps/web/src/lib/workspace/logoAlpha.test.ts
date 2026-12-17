// Logo-Freistellung auf dem Deckblatt (Nutzer 18.12.2026): keine weißen Flächen mehr
import { describe, expect, it } from 'vitest';
import { borderColor, logoAlpha } from './logoAlpha';

/** w × h Bild in Farbe bg, Mitte (2 × 2) in Farbe fg */
function img(w: number, h: number, bg: number[], fg: number[]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = x >= 2 && x < 4 && y >= 2 && y < 4 ? fg : bg;
      d.set([...c.slice(0, 3), c[3] ?? 255], (y * w + x) * 4);
    }
  return d;
}
const alphaAt = (d: Uint8ClampedArray, w: number, x: number, y: number) => d[(y * w + x) * 4 + 3];

describe('Logo freistellen', () => {
  it('grauer JPG-Hintergrund wird durchsichtig, das Zeichen bleibt deckend', () => {
    const d = img(6, 6, [228, 230, 226], [20, 40, 120]);
    logoAlpha(d, 6, 6);
    expect(alphaAt(d, 6, 0, 0)).toBe(0);
    expect(alphaAt(d, 6, 2, 2)).toBe(255);
  });
  it('farbiger Hintergrund ebenso', () => {
    const d = img(6, 6, [200, 30, 40], [255, 255, 255]);
    logoAlpha(d, 6, 6);
    expect(alphaAt(d, 6, 5, 5)).toBe(0);
    expect(alphaAt(d, 6, 3, 3)).toBe(255);
  });
  it('schon freigestellte Logos bleiben unverändert', () => {
    const d = img(6, 6, [0, 0, 0, 0], [10, 10, 10]);
    expect(borderColor(d, 6, 6)).toBeNull();
    const before = d.slice();
    logoAlpha(d, 6, 6);
    expect(d).toEqual(before);
  });
});
