import { describe, expect, it } from 'vitest';
import {
  contourInterval,
  demBounds,
  demContours,
  lonLatToLocal,
  lonLatToMercator,
  marchingSquares,
  rasterToMask,
  rectFromMercator
} from './siteMapTerrain';
import type { LonLat } from './siteAnalysis.svelte';

const O: LonLat = [13.7357827, 51.0637668];

describe('Höhenlinien', () => {
  it('Marching Squares: Kegel → ein geschlossener Ring je Höhe, Punkte im richtigen Abstand', () => {
    const w = 41;
    const g = new Float32Array(w * w);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) g[j * w + i] = 100 - Math.hypot(i - 20, j - 20);
    const lines = marchingSquares(g, w, w, 90);
    expect(lines).toHaveLength(1);
    const l = lines[0];
    // geschlossen: Anfang = Ende
    expect(Math.hypot(l[0] - l[l.length - 2], l[1] - l[l.length - 1])).toBeLessThan(1e-6);
    for (let k = 0; k + 1 < l.length; k += 2) expect(Math.abs(Math.hypot(l[k] - 20, l[k + 1] - 20) - 10)).toBeLessThan(0.3);
  });
  it('Marching Squares: schiefe Ebene → offene Linie quer durch das Raster', () => {
    const w = 10;
    const g = new Float32Array(w * w);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) g[j * w + i] = i;
    const lines = marchingSquares(g, w, w, 4.5);
    expect(lines).toHaveLength(1);
    expect(lines[0].length / 2).toBe(w);
    for (let k = 0; k < lines[0].length; k += 2) expect(lines[0][k]).toBeCloseTo(4.5, 5);
  });
  it('Abstand nach Höhenunterschied', () => {
    expect(contourInterval(3)).toBe(0.5);
    expect(contourInterval(12)).toBe(1);
    expect(contourInterval(24)).toBe(2);
    expect(contourInterval(60)).toBe(5);
  });
  it('Höhenmodell → Höhenlinien in lokalen Metern (Hang nach Osten, 1 m je 50 m)', () => {
    const b = demBounds(O, 1300);
    const w = 260;
    const heights = new Float32Array(w * w);
    // Höhe aus der lokalen Ostkoordinate: Bildpunkt i ↔ x ≈ −1300 … +1300 m
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) heights[j * w + i] = 110 + ((i + 0.5) / w - 0.5) * 52;
    const mx = 2600 / w;
    const r = demContours({ heights, width: w, height: w, mx, bounds: b }, O, 1000);
    expect(r).not.toBeNull();
    expect(r!.range).toBeGreaterThan(35);
    expect(r!.range).toBeLessThan(45);
    expect(r!.interval).toBe(5);
    const z110 = r!.contours.filter((c) => c.z === 110);
    expect(z110.length).toBeGreaterThan(0);
    // die 110-m-Linie liegt bei x ≈ 0 (Mitte), senkrecht (Nord–Süd)
    for (const c of z110) for (let k = 0; k < c.pts.length; k += 2) expect(Math.abs(c.pts[k])).toBeLessThan(25);
  });
  it('ohne Relief keine Linien, ungültige Werte (Terrarium-Lücken) zählen nicht', () => {
    const w = 20;
    const heights = new Float32Array(w * w).fill(112);
    heights[5] = -32768;
    const r = demContours({ heights, width: w, height: w, mx: 10, bounds: demBounds(O, 100) }, O, 1000);
    expect(r?.contours ?? []).toHaveLength(0);
  });
});

describe('Kartenbilder der Planungsebenen', () => {
  it('bbox in EPSG:3857 → Rechteck in lokalen Metern um den Ursprung', () => {
    const [cx, cy] = lonLatToMercator(O[0], O[1]);
    const k = 1 / Math.cos((O[1] * Math.PI) / 180); // Mercator-Meter je Bodenmeter
    const r = rectFromMercator([cx - 500 * k, cy - 300 * k, cx + 500 * k, cy + 300 * k], O)!;
    expect(r.x0).toBeCloseTo(-500, -1);
    expect(r.x1).toBeCloseTo(500, -1);
    expect(r.y0).toBeCloseTo(-300, -1);
    expect(r.y1).toBeCloseTo(300, -1);
    expect(rectFromMercator([1, 2, 3], O)).toBeNull();
  });
  it('Maske: Inhalt weiß mit Deckkraft, Hintergrund und Weiß durchsichtig, Anteil gedeckt', () => {
    const px = new Uint8ClampedArray([200, 0, 100, 255, 0, 0, 0, 0, 255, 255, 255, 255, 10, 10, 10, 10]);
    expect(rasterToMask(px)).toBeCloseTo(0.25);
    expect([...px.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(px[7]).toBe(0);
    expect(px[11]).toBe(0);
    expect(px[15]).toBe(0);
  });
  it('lokale Meter wie der Server (Erdradius 6 371 008,8 m)', () => {
    const p = lonLatToLocal(O[0] + 0.01, O[1], O);
    expect(p[0]).toBeCloseTo(0.01 * (Math.PI / 180) * 6371008.8 * Math.cos((O[1] * Math.PI) / 180), 3);
  });
});
