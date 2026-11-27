import { describe, expect, it } from 'vitest';
import type { GenerateOnParcelInputs } from '../types';
import { SHAPE_KEYS, TYPOLOGY_FAR_LIMITS, resolveTypology, shapeFlags, typologyForFar, typologyReason } from './typologyByDensity';

describe('typologyForFar', () => {
  it('maps the target FAR to a typology, the limit belongs to the next level', () => {
    expect(typologyForFar(0.4)).toBe('villa');
    expect(typologyForFar(TYPOLOGY_FAR_LIMITS.villa - 0.01)).toBe('villa');
    expect(typologyForFar(TYPOLOGY_FAR_LIMITS.villa)).toBe('row');
    expect(typologyForFar(1.2)).toBe('row');
    expect(typologyForFar(TYPOLOGY_FAR_LIMITS.row)).toBe('perimeter');
    expect(typologyForFar(2.4)).toBe('perimeter');
    expect(typologyForFar(TYPOLOGY_FAR_LIMITS.perimeter)).toBe('tower');
    expect(typologyForFar(4.5)).toBe('tower');
  });
  it('falls back to rows for invalid input', () => {
    expect(typologyForFar(NaN)).toBe('row');
    expect(typologyForFar(-1)).toBe('row');
  });
  it('limits rise monotonically', () => {
    expect(TYPOLOGY_FAR_LIMITS.villa).toBeLessThan(TYPOLOGY_FAR_LIMITS.row);
    expect(TYPOLOGY_FAR_LIMITS.row).toBeLessThan(TYPOLOGY_FAR_LIMITS.perimeter);
  });
});

describe('shapeFlags', () => {
  it('sets all six shape switches', () => {
    const f = shapeFlags('perimeter');
    expect(Object.keys(f).sort()).toEqual([...SHAPE_KEYS].sort());
    expect(f).toMatchObject({ uShapedBuildings: true, oShapedBuildings: true, lShapedBuildings: true, pointHouseBuildings: false, slabBuildings: false, solitaireBuildings: false });
    expect(shapeFlags('villa')).toMatchObject({ pointHouseBuildings: true, solitaireBuildings: true, oShapedBuildings: false });
    expect(shapeFlags('row')).toMatchObject({ slabBuildings: true, lShapedBuildings: true, uShapedBuildings: false });
  });
});

describe('resolveTypology', () => {
  it('leaves manual selections untouched', () => {
    const i = { targetFloorAreaRatio: 2.4, slabBuildings: true, autoTypology: false };
    expect(resolveTypology(i)).toBe(i);
  });
  it('replaces the shapes from the FAR in auto mode', () => {
    const r = resolveTypology<Partial<GenerateOnParcelInputs>>({ targetFloorAreaRatio: 2.4, slabBuildings: true, autoTypology: true });
    expect(r.slabBuildings).toBe(false);
    expect(r.oShapedBuildings).toBe(true);
    expect(r.accentShape).toBeUndefined();
  });
  it('adds a point-house high point for very high density', () => {
    const r = resolveTypology<Partial<GenerateOnParcelInputs>>({ targetFloorAreaRatio: 3.5, autoTypology: true, heightAccent: 0.2 });
    expect(r.pointHouseBuildings).toBe(true);
    expect(r.accentShape).toBe('point');
    expect(r.heightAccent).toBe(0.7);
    expect(resolveTypology({ targetFloorAreaRatio: 3.5, autoTypology: true, heightAccent: 0.9 }).heightAccent).toBe(0.9);
  });
});

describe('typologyReason', () => {
  it('explains the choice', () => {
    expect(typologyReason(2.4, (k) => (k === 'FAR' ? 'GFZ' : k === 'Perimeter block' ? 'Blockrand' : k))).toMatch(/^GFZ 2[.,]4 → Blockrand$/);
  });
});
