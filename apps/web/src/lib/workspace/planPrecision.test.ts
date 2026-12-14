// CAD-Genauigkeit im Grundriss-Editor (Nutzer 14.12.2026): Raster mit dem Zoom feiner, Maße mit Millimetern, Maßstabsleiste ab 1 cm
import { describe, expect, it } from 'vitest';
import { GRID_MIN_PX, gridStepFor, snapPoint, type SnapKind } from './planSnap';
import { formatLength } from '../util/math';
import { scaleBarLength } from './panZoom.svelte';

describe('gridStepFor', () => {
  it('bleibt im üblichen Ausschnitt beim Baurichtmaß 6,25 cm', () => {
    // 2 cm je Pixel (ganzes Haus auf dem Blatt) und 3 mm je Pixel (eine Wohnung füllt das Blatt)
    expect(gridStepFor(0.02)).toBe(0.0625);
    expect(gridStepFor(0.003)).toBe(0.0625);
  });
  it('wird stark vergrößert feiner: 1 cm, 5 mm, 1 mm', () => {
    expect(gridStepFor(0.01 / GRID_MIN_PX)).toBe(0.01);
    expect(gridStepFor(0.005 / GRID_MIN_PX)).toBe(0.005);
    expect(gridStepFor(0.001 / GRID_MIN_PX)).toBe(0.001);
    expect(gridStepFor(0.00005)).toBe(0.001);
  });
  it('ohne gültigen Maßstab das Baurichtmaß', () => {
    expect(gridStepFor(0)).toBe(0.0625);
    expect(gridStepFor(Number.NaN)).toBe(0.0625);
  });
  it('das Raster fängt im CAD-Zoom auf den Millimeter', () => {
    const scale = 0.0002; // 0,2 mm je Pixel (engster Ausschnitt, 20 cm Bildbreite)
    const r = snapPoint({ pointer: [1.23456, 0.98765], segments: [], kinds: new Set<SnapKind>(['grid']), scale, grid: { step: gridStepFor(scale) } });
    expect(r.kind).toBe('grid');
    expect(r.point[0]).toBeCloseTo(1.235, 9);
    expect(r.point[1]).toBeCloseTo(0.988, 9);
  });
});

describe('formatLength', () => {
  it('volle Zentimeter mit zwei Stellen, sonst mit Millimetern', () => {
    expect(formatLength(3.6).replace(',', '.')).toBe('3.60');
    expect(formatLength(3.615).replace(',', '.')).toBe('3.615');
    expect(formatLength(0.0004).replace(',', '.')).toBe('0.00');
  });
});

describe('scaleBarLength', () => {
  it('reicht im CAD-Zoom bis 1 cm', () => {
    expect(scaleBarLength(0.0005)).toBe(0.05);
    expect(scaleBarLength(0.0001)).toBe(0.01);
    expect(scaleBarLength(0.05)).toBe(5);
  });
});
