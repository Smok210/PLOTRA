import { describe, expect, it } from 'vitest';
import { teilungInfeasibleFields } from '../src/teilungCheck.js';
import { atlasRange } from '../src/typologies.js';

const box = (u0: number, u1: number, v0: number, v1: number) => [{ x: u0, y: v0 }, { x: u1, y: v0 }, { x: u1, y: v1 }, { x: u0, y: v1 }];
const teilung = (fields: { unitType: string; rects: { x: number; y: number }[][] }[]) =>
  ({ schema: 'plotra-teilung/1', revision: 1, cores: [], fields: fields.map((f, i) => ({ id: `f${i}`, coreId: '', nominalAreaM2: 0, ...f })), typologyId: 't', variantId: '1' }) as never;
const base = { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 13, outerWallThickness: 0.5, startGable: false, endGable: false };

describe('teilungInfeasibleFields', () => {
  it('die Messung kennt für die durchgesteckte 4-Zi-Wohnung bei 13 m Tiefe eine Mindestbreite über 8 m', () => {
    const r = atlasRange('dual', '3-bed', 13);
    expect(r).toBeTruthy();
    expect(r![0]).toBeGreaterThan(8);
  });
  it('zählt eine zu schmale durchgesteckte 4-Zi-Wohnung, nicht die passende', () => {
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 16.5, -6, 6)] }]) })).toBe(1);
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 20, -6, 6)] }]) })).toBe(0);
  });
  it('prüft L-Felder und Wohnungen vor dem Kern nicht', () => {
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 13, -6, 6), box(13, 16, -6, 0)] }]) })).toBe(0);
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 16, -6, 0)] }]) })).toBe(0);
  });
  it('prüft nur gerade Blöcke', () => {
    expect(teilungInfeasibleFields({ ...base, centerline: [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 15 }], teilung: teilung([{ unitType: '3-bed', rects: [box(10, 16.5, -6, 6)] }]) })).toBe(0);
  });
});
