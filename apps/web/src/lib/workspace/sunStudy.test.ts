import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@plotra/engine/sun';
import { groundValues, matrixCell, rateStudy, studyDays, studyFigures, studyTimes, sunAltitude } from './sunStudy';

const result = (mode: 'sun' | 'vsc', facades: number[], grid: number[] = [], nx = 0): AnalysisResult => ({
  mode,
  ground: { grid: Float32Array.from(grid), nx, ny: nx ? grid.length / nx : 0, x0: 0, y0: 0, step: 1 },
  facades: facades.map((value) => ({ p: { x: 0, y: 0 }, z: 1, normal: { x: 0, y: -1 }, value })),
  max: mode === 'sun' ? 12 : 39.6,
  histogram: [],
  unit: mode === 'sun' ? 'h' : '%'
});

describe('sun study', () => {
  it('times: every 2 h from 8 to 20 gives seven columns, ends included', () => {
    expect(studyTimes({ every: 2, from: 480, to: 1200 })).toEqual([480, 600, 720, 840, 960, 1080, 1200]);
    expect(studyTimes({ every: 4, from: 480, to: 1200 })).toEqual([480, 720, 960, 1200]);
    expect(studyTimes({ every: 1, from: 0, to: 1440 })).toHaveLength(13);
    // vertauschte Grenzen
    expect(studyTimes({ every: 3, from: 1200, to: 480 })).toEqual([480, 660, 840, 1020, 1200]);
  });

  it('matrix cells: fill the width between 4:3 and 2.2:1, never taller than a quarter of the matrix sheet', () => {
    for (const n of [4, 5, 7, 13]) {
      const c = matrixCell(n);
      expect(c.aspect).toBeGreaterThanOrEqual(4 / 3 - 1e-9);
      expect(c.aspect).toBeLessThanOrEqual(2.2 + 1e-9);
      expect(112 + n * (c.w + 6)).toBeLessThanOrEqual(1304);
      expect(4 * (c.h + 6) + 22).toBeLessThanOrEqual(700);
    }
    // eigenes Blatt (03.12.2026): bei 3 h Rhythmus deutlich größere Zellen als früher (232 × 88)
    expect(matrixCell(5).h).toBeGreaterThan(150);
    // sieben Spalten (alle 2 h, 8–20 Uhr) füllen die Breite fast ganz
    expect(112 + 7 * (matrixCell(7).w + 6)).toBeGreaterThan(1250);
  });

  it('four reference days, seasons swapped in the southern hemisphere', () => {
    expect(studyDays(52).map((d) => `${d.key} ${d.day}.${d.month + 1}.`)).toEqual(['spring 21.3.', 'summer 21.6.', 'autumn 23.9.', 'winter 21.12.']);
    expect(studyDays(-33).map((d) => d.key)).toEqual(['spring', 'winter', 'autumn', 'summer']);
  });

  it('Berlin: sun is up at noon on 21 December and down at 20:00, up at 20:00 on 21 June', () => {
    expect(sunAltitude(2026, 11, 21, 12 * 60, 52.52, 13.4)).toBeGreaterThan(10);
    expect(sunAltitude(2026, 11, 21, 20 * 60, 52.52, 13.4)).toBeLessThan(0);
    expect(sunAltitude(2026, 5, 21, 20 * 60, 52.52, 13.4)).toBeGreaterThan(0);
  });

  it('ground values: only cells on the site, buildings left out; whole view without site', () => {
    // 2 × 2 Zellen: (0.5,0.5)=3 h, (1.5,0.5)=-1 (Gebäude), (0.5,1.5)=1 h, (1.5,1.5)=5 h
    const res = result('sun', [], [3, -1, 1, 5], 2);
    const site = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 2 }, { x: 0, y: 2 }];
    expect(groundValues(res, [site])).toEqual({ values: [3, 1], onSite: true });
    expect(groundValues(res, [])).toEqual({ values: [3, 1, 5], onSite: false });
  });

  it('figures and rating', () => {
    const sun = result('sun', [0.5, 2, 3, 4], [3, 1, 5, 0.5], 2);
    const vsc = result('vsc', [10, 28, 30, 35]);
    const f = studyFigures(sun, vsc, []);
    expect(f.facadeSun).toBe(0.75);
    expect(f.facadeSunMean).toBeCloseTo(2.375);
    expect(f.groundSun).toBe(0.5);
    expect(f.facadeVsc).toBe(0.75);
    const r = rateStudy(f);
    expect(r.criteria.map((c) => c.grade)).toEqual(['good', 'good', 'good']);
    expect(r.overall).toBe('good');
  });

  it('one critical criterion caps the overall rating at limited', () => {
    const r = rateStudy({ facadeSun: 0.9, facadeSunMean: 4, groundSun: 0.8, groundOnSite: true, facadeVsc: 0.2, facadeVscMean: 15, samples: 10 });
    expect(r.criteria.find((c) => c.key === 'facadeVsc')?.grade).toBe('poor');
    expect(r.overall).toBe('fair');
    expect(rateStudy({ facadeSun: 0.1, facadeSunMean: 0.5, groundSun: 0.1, groundOnSite: true, facadeVsc: 0.1, facadeVscMean: 5, samples: 10 }).overall).toBe('poor');
    expect(rateStudy({ facadeSun: null, facadeSunMean: null, groundSun: null, groundOnSite: false, facadeVsc: null, facadeVscMean: null, samples: 0 }).overall).toBeNull();
  });

  it('sun hours count only facades facing the southern half; sky component good from 50 %', () => {
    const sun = result('sun', [3, 3]);
    // zweite Probe zeigt nach Norden (0 h am 21.3.) und zählt nicht mit
    sun.facades[1] = { ...sun.facades[1]!, normal: { x: 0, y: 1 }, value: 0 };
    sun.facades.push({ p: { x: 0, y: 0 }, z: 1, normal: { x: 1, y: 0 }, value: 1 });
    const f = studyFigures(sun, null, []);
    expect(f.facadeSun).toBe(0.5);
    expect(f.facadeSunMean).toBe(2);
    // Beispiel vom Blatt: 70 % / 75 % / 54 % → gut
    const r = rateStudy({ facadeSun: 0.8, facadeSunMean: 4, groundSun: 0.75, groundOnSite: true, facadeVsc: 0.54, facadeVscMean: 25, samples: 10 });
    expect(r.criteria.map((c) => c.grade)).toEqual(['good', 'good', 'good']);
    expect(rateStudy({ facadeSun: 0.8, facadeSunMean: 4, groundSun: 0.75, groundOnSite: true, facadeVsc: 0.3, facadeVscMean: 20, samples: 10 }).criteria[2]!.grade).toBe('fair');
  });
});
