import { describe, expect, it } from 'vitest';
import { annotateTeilungFit, sectionFeasible, teilungInfeasibleFields } from '../src/teilungCheck.js';

const box = (u0: number, u1: number, v0: number, v1: number) => [{ x: u0, y: v0 }, { x: u1, y: v0 }, { x: u1, y: v1 }, { x: u0, y: v1 }];
const teilung = (fields: { unitType: string; rects: { x: number; y: number }[][] }[]) =>
  ({ schema: 'plotra-teilung/1', revision: 1, cores: [], fields: fields.map((f, i) => ({ id: `f${i}`, coreId: '', nominalAreaM2: 0, ...f })), typologyId: 't', variantId: '1' }) as never;
const base = { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 13, outerWallThickness: 0.5, startGable: false, endGable: false };

describe('sectionFeasible (Messung auf echten Abschnitten)', () => {
  it('durchgesteckt: 3 Zi ab 6,25 m, 4 Zi erst um 9,4 m', () => {
    expect(sectionFeasible('dual', '2-bed', 5.0, 12.3)).toBe(false);
    expect(sectionFeasible('dual', '2-bed', 7.5, 12.3)).toBe(true);
    expect(sectionFeasible('dual', '3-bed', 7.5, 12.3)).toBe(false);
    expect(sectionFeasible('dual', '3-bed', 9.375, 12.3)).toBe(true);
  });
  it('vor dem Kern (einseitig): 2 Zi ab etwa 8,1 m, 3 Zi erst ab etwa 11,9 m, 4 Zi nie', () => {
    // Messung 13.11.2026 abends (Geschoss 3,0 m, Kern aus coreDepth.ts): 2 Zi bei 6,25 m Feldtiefe ab 8,125 m, 7,5 m nicht
    expect(sectionFeasible('single', '1-bed', 7.5, 6.3)).toBe(false);
    expect(sectionFeasible('single', '1-bed', 8.125, 6.3)).toBe(true);
    expect(sectionFeasible('single', '1-bed', 9.375, 6.3)).toBe(true);
    expect(sectionFeasible('single', '2-bed', 9.375, 6.3)).toBe(false);
    expect(sectionFeasible('single', '2-bed', 12.5, 6.3)).toBe(true);
    expect(sectionFeasible('single', '3-bed', 12.5, 6.3)).toBe(false);
  });
  it('L-Feld am Kern: 3 Zi ab 7,5 m, 4 Zi bis 10 m nicht', () => {
    expect(sectionFeasible('L', '2-bed', 5.0, 12.3)).toBe(false);
    expect(sectionFeasible('L', '2-bed', 8.75, 12.3)).toBe(true);
    expect(sectionFeasible('L', '3-bed', 8.75, 12.3)).toBe(false);
  });
  it('unbekannte Zelle oder Tiefe: undefined', () => {
    expect(sectionFeasible('dual', '2-bed', 40, 12.3)).toBeUndefined();
    expect(sectionFeasible('dual', '2-bed', 7.5, 20)).toBeUndefined();
  });
});

describe('teilungInfeasibleFields', () => {
  it('zählt eine zu schmale durchgesteckte 4-Zi-Wohnung, nicht die passende', () => {
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 16.5, -6, 6)] }]) })).toBe(1);
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 19.375, -6, 6)] }]) })).toBe(0);
  });
  it('prüft jetzt auch Wohnungen vor dem Kern und L-Felder', () => {
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 22, 0, 6)] }]) })).toBe(1);
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '1-bed', rects: [box(10, 19.375, 0, 6)] }]) })).toBe(0);
    expect(teilungInfeasibleFields({ ...base, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 13, -6, 6), box(13, 18.75, -6, 0)] }]) })).toBe(1);
  });
  it('prüft nur gerade Blöcke', () => {
    expect(teilungInfeasibleFields({ ...base, centerline: [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 15 }], teilung: teilung([{ unitType: '3-bed', rects: [box(10, 16.5, -6, 6)] }]) })).toBe(0);
  });
  it('außerhalb der gemessenen Gebäudetiefe: nur durchgesteckte Felder nach der älteren Messung', () => {
    expect(teilungInfeasibleFields({ ...base, width: 16, teilung: teilung([{ unitType: '3-bed', rects: [box(10, 22, 0, 6)] }]) })).toBe(0);
  });
});

describe('annotateTeilungFit (Ampel je Feld)', () => {
  it('schreibt ok, Feldart, Maße und die planbare Spanne an jedes gemessene Feld', () => {
    const tl = teilung([
      { unitType: '3-bed', rects: [box(10, 16.5, -6, 6)] },   // durchgesteckt, 6,5 m: nicht planbar
      { unitType: '2-bed', rects: [box(16.5, 24, -6, 6)] },   // durchgesteckt, 7,5 m: planbar
      { unitType: '3-bed', rects: [box(2, 14, 0, 6)] },       // vor dem Kern, 4 Zi: nie planbar
    ]) as { fields: { fit?: { ok: boolean; kind: string; widthM: number; depthM: number; range: [number, number] | null } }[] };
    annotateTeilungFit({ ...base, teilung: tl as never });
    expect(tl.fields[0].fit).toMatchObject({ ok: false, kind: 'dual', widthM: 6.5 });
    expect(tl.fields[0].fit!.range![0]).toBeGreaterThan(7.5);
    expect(tl.fields[1].fit).toMatchObject({ ok: true, kind: 'dual', widthM: 7.5 });
    expect(tl.fields[2].fit).toMatchObject({ ok: false, kind: 'single', range: null });
  });
  it('lässt Felder außerhalb der gemessenen Gebäudetiefe ohne Angabe', () => {
    const tl = teilung([{ unitType: '2-bed', rects: [box(10, 17.5, -7.5, 7.5)] }]) as { fields: { fit?: unknown }[] };
    annotateTeilungFit({ ...base, width: 16, teilung: tl as never });
    expect(tl.fields[0].fit).toBeUndefined();
  });
});
