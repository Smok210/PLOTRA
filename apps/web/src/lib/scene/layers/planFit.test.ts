import { describe, expect, it } from 'vitest';
import { edgeRaster, fitPlan, fitTrusted, groundToImage, imageToGround, rotationCandidates, lineHistogram, type Fit, type Pt } from './planFit';

/** kleines Zufallszahlenwerk (fest), damit die Tests gleich bleiben */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Bestand: unregelmäßige Rechtecke (Gebäude) in einem Raster von Straßen, leicht gedreht */
function neighbourhood(seed: number, turn = 12): Pt[][] {
  const r = rng(seed);
  const a = (turn * Math.PI) / 180;
  const rot = (p: Pt): Pt => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const out: Pt[][] = [];
  for (let bx = -3; bx < 3; bx++)
    for (let by = -3; by < 3; by++) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const w = 8 + r() * 20;
        const h = 8 + r() * 14;
        const x = bx * 45 + 4 + r() * (40 - w);
        const y = by * 45 + 4 + r() * (40 - h);
        out.push(([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]] as Pt[]).map(rot));
      }
    }
  return out;
}

/** Plan zeichnen: Linien des Bestands mit der Abbildung `fit` ins Bild, dazu Störungen (Beschriftung, Schraffur, neue Gebäude) */
function drawPlan(lines: Pt[][], fit: Fit, w: number, h: number, seed: number, noise = 1): Uint8ClampedArray {
  const img = new Uint8ClampedArray(w * h * 4).fill(255);
  const dot = (x: number, y: number) => {
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const xi = Math.round(x) + dx;
        const yi = Math.round(y) + dy;
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
        const i = (yi * w + xi) * 4;
        img[i] = img[i + 1] = img[i + 2] = 20;
      }
  };
  const seg = (a: Pt, b: Pt) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2) + 1;
    for (let k = 0; k <= n; k++) dot(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
  };
  for (const l of lines) for (let i = 0; i + 1 < l.length; i++) seg(groundToImage(l[i], [0, 0], fit), groundToImage(l[i + 1], [0, 0], fit));
  const r = rng(seed);
  // Beschriftung: kurze Striche in Häufchen
  for (let i = 0; i < 160 * noise; i++) {
    const x = r() * w;
    const y = r() * h;
    for (let j = 0; j < 8; j++) seg([x + j * 3, y], [x + j * 3 + r() * 2, y + 6]);
  }
  // Schraffur in einem Feld
  const hx = r() * w * 0.6;
  const hy = r() * h * 0.6;
  for (let j = 0; j < 30 * noise; j++) seg([hx + j * 4, hy], [hx + j * 4 + 40, hy + 40]);
  return img;
}

const W = 900;
const H = 640;

describe('Plan am Bestand einpassen', () => {
  it('Bild ↔ Gelände sind zueinander invers', () => {
    const f: Fit = { rot: 33, k: 2.7, ox: 120, oy: 80 };
    const p: Pt = [12.3, -40.1];
    const u = groundToImage(p, [5, 7], f);
    const q = imageToGround(u, [5, 7], f);
    expect(q[0]).toBeCloseTo(p[0], 6);
    expect(q[1]).toBeCloseTo(p[1], 6);
  });

  it('Drehung aus den Kantenrichtungen (modulo 90°)', () => {
    const lines = neighbourhood(1, 12);
    const fit: Fit = { rot: 30, k: 3, ox: W / 2, oy: H / 2 };
    const { hist } = edgeRaster(drawPlan(lines, fit, W, H, 2), W, H);
    const c = rotationCandidates(hist, lineHistogram(lines));
    expect(c.some((d) => Math.min(Math.abs(d - 30), 90 - Math.abs(d - 30)) <= 2)).toBe(true);
  });

  for (const [name, truth, k0, rot] of [
    ['gedreht, Maßstab 1,6-fach daneben, verschoben', { rot: 30, k: 3, ox: 470, oy: 300 }, 3 / 1.6, undefined],
    ['auf dem Kopf, zu groß angenommen', { rot: 200, k: 2.2, ox: 380, oy: 350 }, 2.2 * 1.8, undefined],
    ['fast genordet, nur Lage und Maßstab', { rot: -4, k: 3.4, ox: 430, oy: 330 }, 3.0, -4]
  ] as [string, Fit, number, number | undefined][])
    it(`findet die Lage: ${name}`, () => {
      const lines = neighbourhood(7, 0);
      const { raster, hist } = edgeRaster(drawPlan(lines, truth, W, H, 3), W, H);
      // Ausgangslage: Mitte des Blatts bei (0,0) im Gelände angenommen, Maßstab k0
      const r = fitPlan({ raster, hist, lines, origin: [0, 0], k0, rot0: rot });
      expect(r).not.toBeNull();
      // Geländepunkte im Bereich des Bestands (±130 m) landen höchstens 1,5 m neben ihrer wahren Stelle (bis 180 m vom Bezugspunkt: rund 0,3° Drehung bzw. ein Bildpunkt bei 3 Bildpunkten je Meter)
      const err = (p: Pt) => {
        const a = imageToGround(groundToImage(p, [0, 0], truth), [0, 0], r!);
        return Math.hypot(a[0] - p[0], a[1] - p[1]);
      };
      for (const p of [[0, 0], [130, 130], [-130, 130], [130, -130], [-130, -130]] as Pt[]) expect(err(p)).toBeLessThan(1.5);
      expect(fitTrusted(r)).toBe(true);
    }, 60_000);

  it('ein fremder Plan wird nicht als belastbar eingepasst', () => {
    const plan = neighbourhood(11, 0);
    const ground = neighbourhood(99, 0);
    const { raster, hist } = edgeRaster(drawPlan(plan, { rot: 0, k: 3, ox: W / 2, oy: H / 2 }, W, H, 5), W, H);
    const r = fitPlan({ raster, hist, lines: ground, origin: [0, 0], k0: 3 });
    expect(fitTrusted(r)).toBe(false);
  }, 60_000);
});
