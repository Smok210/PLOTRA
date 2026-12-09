/**
 * Grenze überstreichen (Nutzer 9.12.2026, Neustadt 848/a): die 4-Zi-Wohnung reicht als schmaler Streifen (1,15 m) neben dem Kern bis
 * an die 3-Zi-Wohnung; deren Grenze ließ sich nicht verschieben („schmaler als 1,5 m“) und nicht bis zur Kernecke oder darüber hinaus.
 */
import { describe, expect, it } from 'vitest';
import { fieldArea, moveTeilungBoundaries, sweepTeilungBoundary, type Teilung } from '../src/index.js';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const box = (t: Teilung, id: string) => t.fields.find((f) => f.id === id)!.rects.map((r) => [Math.min(...r.map((p) => p.x)), Math.min(...r.map((p) => p.y)), Math.max(...r.map((p) => p.x)), Math.max(...r.map((p) => p.y))].map((v) => Math.round(v * 100) / 100)).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
const area = (t: Teilung, id: string) => fieldArea(t.fields.find((f) => f.id === id)!);

// Kern 10–13 × 0–4; A (4-Zi) 0–10 × 0–10 plus Streifen 10–11,15 × 4–10; B (3-Zi) 11,15–17 × 4–10; C (4-Zi) 13–17 × 0–4
const teilung = (): Teilung => ({
  schema: 'plotra-teilung/1',
  revision: 1,
  cores: [{ id: 'c0', rect: R(10, 0, 13, 4), kind: 'stair' }],
  fields: [
    { id: 'A', coreId: 'c0', unitType: '3-bed', rects: [R(0, 0, 10, 10), R(10, 4, 11.15, 10)], nominalAreaM2: 88 },
    { id: 'B', coreId: 'c0', unitType: '2-bed', rects: [R(11.15, 4, 17, 10)], nominalAreaM2: 76 },
    { id: 'C', coreId: 'c0', unitType: '3-bed', rects: [R(13, 0, 17, 4)], nominalAreaM2: 88 },
  ],
  typologyId: 't',
  variantId: '1',
});
// Grenze A|B: a → b längs +y, linke Normale −x (positiver Versatz = nach links)
const AB = { a: { x: 11.15, y: 4 }, b: { x: 11.15, y: 10 } };

describe('Grenze überstreichen', () => {
  it('bisher: jede Verschiebung scheitert am schmalen Streifen', () => {
    expect(moveTeilungBoundaries(teilung(), [{ ...AB, offset: 0.5 }], { minWidth: 1.5, tol: 0.35 }).rejected[0]?.reason).toBe('too-narrow');
  });

  it('bis zur Kernecke: der Streifen geht ganz an B', () => {
    const r = sweepTeilungBoundary(teilung(), { ...AB, offset: 1.15 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'A')).toEqual([[0, 0, 10, 10]]);
    expect(box(r.teilung, 'B')).toEqual([[10, 4, 17, 10]]);
    expect(r.teilung.user?.fields.sort()).toEqual(['A', 'B']);
  });

  it('kurz vor der Kernecke springt die Grenze an sie (kein Reststreifen unter 0,9 m)', () => {
    const r = sweepTeilungBoundary(teilung(), { ...AB, offset: 0.5 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'B')).toEqual([[10, 4, 17, 10]]);
  });

  it('über die Kernecke hinaus: A wird L-förmig, die Fläche bleibt erhalten', () => {
    const before = area(teilung(), 'A') + area(teilung(), 'B');
    const r = sweepTeilungBoundary(teilung(), { ...AB, offset: 3.15 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'B')).toEqual([[8, 4, 17, 10]]);
    expect(area(r.teilung, 'A')).toBeCloseTo(10 * 10 - 2 * 6, 6);
    expect(area(r.teilung, 'A') + area(r.teilung, 'B')).toBeCloseTo(before, 6);
    expect(box(r.teilung, 'C')).toEqual([[13, 0, 17, 4]]);
  });

  it('in die andere Richtung: A wächst in B', () => {
    const r = sweepTeilungBoundary(teilung(), { ...AB, offset: -2 });
    if ('error' in r) throw new Error(r.error);
    expect(area(r.teilung, 'B')).toBeCloseTo(5.85 * 6 - 2 * 6, 6);
    expect(box(r.teilung, 'B')).toEqual([[13.15, 4, 17, 10]]);
  });

  it('zu klein bzw. ganz überstrichen wird abgelehnt', () => {
    const r = sweepTeilungBoundary(teilung(), { ...AB, offset: -5.5 });
    expect('error' in r && r.error).toBe('too-small');
  });
});
