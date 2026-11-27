import { describe, expect, it } from 'vitest';
import { analyseHydrology, coarsen, fillDepressions, flowAccumulation, flowDirections, handClass, twiClass, type HeightRaster } from './hydrology';

/** Gelände aus einer Funktion z(x, y) in Metern, Zellen 10 m */
function raster(w: number, h: number, f: (x: number, y: number) => number, cell = 10): HeightRaster {
  const z = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) z[j * w + i] = f(i * cell, j * cell);
  return { w, h, cx: cell, cy: cell, z };
}

describe('Geländehydrologie', () => {
  // V-Tal: Talsohle in der Mitte (x = 300 m), Hänge 10 %, Tal fällt nach Süden mit 1 %
  const W = 61;
  const H = 60;
  const valley = raster(W, H, (x, y) => 100 + Math.abs(x - 300) * 0.1 - y * 0.01);
  const v = analyseHydrology(valley);
  const at = (a: Float32Array, i: number, j: number) => a[j * W + i];

  it('Tal: Talsohle sammelt den Abfluss, hoher TWI unten, niedriger am Hang', () => {
    // fast alles fließt zur Sohle und dann nach Süden: Akkumulation am Südende der Sohle ≈ große Teile des Rasters
    expect(at(v.acc, 30, H - 2)).toBeGreaterThan(W * (H - 2) * 0.5);
    expect(at(v.twi, 30, 45)).toBeGreaterThan(at(v.twi, 10, 45) + 4);
    expect(twiClass(at(v.twi, 30, 45))).toBe('wet');
    expect(['dry', 'fairlyDry']).toContain(twiClass(at(v.twi, 10, 45)));
  });

  it('Tal: HAND ist an der Sohle 0 und steigt mit dem Abstand zum Hang (≈ 10 % je Meter Abstand)', () => {
    expect(at(v.hand, 30, 45)).toBe(0);
    expect(v.drain[45 * W + 30]).toBe(1);
    // 100 m neben der Sohle: rund 10 m höher als die Tiefenlinie (Fließweg führt quer zum Hang)
    expect(at(v.hand, 20, 45)).toBeGreaterThan(8);
    expect(at(v.hand, 20, 45)).toBeLessThan(12);
    expect(handClass(at(v.hand, 30, 45))).toBe('high');
    expect(handClass(at(v.hand, 28, 45))).toBe('medium');
    expect(handClass(at(v.hand, 10, 45))).toBe('minimal');
  });

  it('Rücken: auf dem Kamm kein Zufluss, niedriger TWI; Hangfuß nasser', () => {
    const ridge = raster(W, H, (x, y) => 100 - Math.abs(x - 300) * 0.1 - y * 0.01);
    const r = analyseHydrology(ridge);
    expect(r.acc[30 * W + 30]).toBeLessThanOrEqual(2);
    expect(r.twi[30 * W + 30]).toBeLessThan(6);
    expect(r.twi[30 * W + 30]).toBeLessThan(r.twi[30 * W + 2]);
    // der Kamm liegt hoch über dem Rand (Auslass)
    expect(r.hand[30 * W + 30]).toBeGreaterThan(20);
  });

  it('Senke wird gefüllt: jede Zelle entwässert zum Rand, die Auslässe nehmen alles auf', () => {
    // Schüssel mit Rand: Mitte 5 m tiefer
    const bowl = raster(21, 21, (x, y) => 50 - 5 * Math.exp(-((x - 100) ** 2 + (y - 100) ** 2) / 2000));
    const { filled, order } = fillDepressions(bowl);
    const dir = flowDirections(bowl, filled);
    for (let j = 1; j < 20; j++) for (let i = 1; i < 20; i++) expect(dir[j * 21 + i]).toBeGreaterThanOrEqual(0);
    const acc = flowAccumulation(bowl, dir, order);
    let out = 0;
    for (let k = 0; k < acc.length; k++) if (dir[k] < 0) out += acc[k];
    expect(out).toBe(21 * 21);
    // die gefüllte Mitte liegt auf Randhöhe, HAND der Senke aus dem ungefüllten Gelände bleibt ≥ 0
    expect(filled[10 * 21 + 10]).toBeGreaterThan(49.9);
    const hyd = analyseHydrology(bowl);
    expect(Math.min(...hyd.hand)).toBeGreaterThanOrEqual(0);
  });

  it('bekannte Gewässer als zusätzliche Tiefenlinie', () => {
    const plain = raster(30, 10, (x) => 10 + x * 0.05);
    const mask = new Uint8Array(300);
    for (let j = 0; j < 10; j++) mask[j * 30 + 15] = 1;
    const a = analyseHydrology(plain, { drainAreaM2: 1e9 });
    const b = analyseHydrology(plain, { drainAreaM2: 1e9, drainMask: mask });
    expect(b.hand[5 * 30 + 16]).toBeLessThan(a.hand[5 * 30 + 16]);
    expect(b.hand[5 * 30 + 15]).toBe(0);
  });

  it('vergröbert per Blockmittel', () => {
    const c = coarsen([1, 2, 3, 4, 5, 6], 3, 2, 2);
    expect(c.w).toBe(2);
    expect(c.h).toBe(1);
    expect([...c.z]).toEqual([3, 4.5]);
  });
});
