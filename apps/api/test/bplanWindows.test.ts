/** Baufenster aus der Planzeichnung (Dok. 75 §5.4): Farbmaske, Lücken schließen, umschlossene Flächen, Umriss. */
import { describe, expect, it } from 'vitest';
import { closeGaps, enclosedRegions, lineMask, simplify, windowsFromImage } from '../src/lib/site/bplanWindows.js';

const area = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;

/** weißes Blatt w × h; `draw` setzt Pixel */
function image(w: number, h: number, draw: (set: (x: number, y: number, rgb: [number, number, number]) => void) => void) {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  draw((x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = (y * w + x) * 4;
    rgba[p] = r;
    rgba[p + 1] = g;
    rgba[p + 2] = b;
  });
  return rgba;
}
const BLUE: [number, number, number] = [0, 90, 255];
const RED: [number, number, number] = [230, 20, 20];

describe('lineMask', () => {
  it('kräftiges Blau und Rot sind Linien, Flächentöne und Schwarz nicht', () => {
    const rgba = image(6, 1, (set) => {
      set(0, 0, BLUE);
      set(1, 0, RED);
      set(2, 0, [0, 0, 0]);
      set(3, 0, [250, 180, 160]); // Wohnbaufläche (lachs)
      set(4, 0, [130, 130, 130]);
    });
    expect([...lineMask(rgba, 6, 1)]).toEqual([1, 1, 0, 0, 0, 0]);
  });
});

describe('closeGaps', () => {
  it('schließt kleine Lücken, lässt große offen und verdickt die Linie nicht dauerhaft', () => {
    const w = 30;
    const h = 11;
    const m = new Uint8Array(w * h);
    // waagerechte Strichlinie über alle Zeilen: Lücke 2 Zellen, dann 10 Zellen
    for (let y = 0; y < h; y++) for (const x of [2, 3, 4, 7, 8, 9, 20, 21]) m[y * w + x] = 1;
    const c = closeGaps(m, w, h, 2).slice(5 * w, 6 * w);
    expect([...c.slice(2, 10)]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(c[15]).toBe(0);
    expect(c[0]).toBe(0);
    expect(c[23]).toBe(0);
  });
});

describe('enclosedRegions', () => {
  it('findet das umschlossene Rechteck, nicht die Außenfläche; Umriss mit der richtigen Fläche', () => {
    const w = 40;
    const h = 30;
    const lines = new Uint8Array(w * h);
    for (let x = 10; x <= 30; x++) lines[5 * w + x] = lines[20 * w + x] = 1;
    for (let y = 5; y <= 20; y++) lines[y * w + 10] = lines[y * w + 30] = 1;
    const r = enclosedRegions(lines, w, h, 10, 10_000);
    expect(r).toHaveLength(1);
    expect(r[0].area).toBe(19 * 14);
    expect(area(r[0].outline)).toBe(19 * 14);
    expect(simplify(r[0].outline, 0.5)).toHaveLength(4);
  });

  it('L-förmiges Fenster: Umriss folgt der Einbuchtung', () => {
    const w = 30;
    const h = 30;
    const lines = new Uint8Array(w * h).fill(1);
    for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) if (!(x >= 15 && y < 15)) lines[y * w + x] = 0;
    const r = enclosedRegions(lines, w, h, 10, 10_000);
    expect(r).toHaveLength(1);
    expect(r[0].area).toBe(300);
    expect(area(r[0].outline)).toBe(300);
    expect(simplify(r[0].outline, 0.5)).toHaveLength(6);
  });

  it('offene Linien und zu kleine Flächen ergeben nichts', () => {
    const w = 40;
    const h = 30;
    const open = new Uint8Array(w * h);
    for (let x = 10; x <= 30; x++) open[5 * w + x] = 1;
    for (let y = 5; y <= 20; y++) open[y * w + 10] = open[y * w + 30] = 1; // unten offen
    expect(enclosedRegions(open, w, h, 10, 10_000)).toHaveLength(0);
    const tiny = new Uint8Array(w * h);
    for (let x = 10; x <= 13; x++) tiny[5 * w + x] = tiny[8 * w + x] = 1;
    for (let y = 5; y <= 8; y++) tiny[y * w + 10] = tiny[y * w + 13] = 1;
    expect(enclosedRegions(tiny, w, h, 10, 10_000)).toHaveLength(0);
  });
});

describe('windowsFromImage', () => {
  it('Baufenster aus gestrichelter blauer Baugrenze und roter Baulinie, in Blattmetern', () => {
    // 0,25 m je Zelle; Fenster 30 × 20 m bei (20 m, 15 m): drei Seiten blau gestrichelt, eine Seite rot
    const res = 0.25;
    const w = 320;
    const h = 240;
    const rgba = image(w, h, (set) => {
      const x0 = 80, x1 = 200, y0 = 60, y1 = 140;
      for (let x = x0; x <= x1; x++) {
        if (x % 8 < 6) for (const t of [0, 1]) set(x, y0 + t, BLUE), set(x, y1 + t, BLUE);
      }
      for (let y = y0; y <= y1; y++) {
        if (y % 8 < 6) for (const t of [0, 1]) set(x0 + t, y, BLUE);
        for (const t of [0, 1]) set(x1 + t, y, RED);
      }
      // grauer Bestand im Fenster stört nicht
      for (let y = 90; y < 110; y++) for (let x = 100; x < 130; x++) set(x, y, [150, 150, 150]);
    });
    const win = windowsFromImage(rgba, w, h, res);
    expect(win).toHaveLength(1);
    // 30 × 20 m abzüglich der Linien und des Schließens ringsum
    expect(win[0].area).toBeGreaterThan(480);
    expect(win[0].area).toBeLessThan(600);
    const xs = win[0].outline.map((p) => p[0]);
    const ys = win[0].outline.map((p) => p[1]);
    expect(Math.min(...xs)).toBeGreaterThan(20);
    expect(Math.max(...xs)).toBeLessThan(50.5);
    expect(Math.min(...ys)).toBeGreaterThan(15);
    expect(Math.max(...ys)).toBeLessThan(35.5);
  });
  it('schwarz-weißes Blatt: keine Fenster', () => {
    const rgba = image(100, 100, (set) => {
      for (let x = 20; x <= 80; x++) set(x, 20, [0, 0, 0]), set(x, 80, [0, 0, 0]);
      for (let y = 20; y <= 80; y++) set(20, y, [0, 0, 0]), set(80, y, [0, 0, 0]);
    });
    expect(windowsFromImage(rgba, 100, 100, 0.25)).toHaveLength(0);
  });
});
