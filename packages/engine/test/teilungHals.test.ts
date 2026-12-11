/**
 * Hals einer L-Wohnung (Nutzer 11.12.2026: „eine Wohnung wurde im schematischen Grundriss erzeugt, die nicht generiert werden konnte –
 * ich musste erst die Grenze verschieben, damit der schmale Schenkel des 3-Zimmer-L-Winkels so breit war, dass er planbar war“).
 * Der Grundrissgenerator plant eine L-Wohnung, deren Schenkel nur über seine Breite angebunden ist, erst ab legNeckMin (3-Zi 3,25 m,
 * 2-Zi 3,0 m; gemessen in packages/floorplan/test/integration/teilungHals.test.ts). Die händische Teilung lässt keinen schmaleren Hals
 * entstehen: die Grenze bleibt an der Mindestbreite stehen, bis der Schenkel ganz überstrichen ist.
 */
import { describe, expect, it } from 'vitest';
import { fieldArea, fieldNeck, legNeckMin, mergeTeilungFields, moveTeilungBoundaries, sweepTeilungBoundary, type Teilung } from '../src/index.js';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const box = (t: Teilung, id: string) =>
  t.fields
    .find((f) => f.id === id)!
    .rects.map((r) => [Math.min(...r.map((p) => p.x)), Math.min(...r.map((p) => p.y)), Math.max(...r.map((p) => p.x)), Math.max(...r.map((p) => p.y))].map((v) => Math.round(v * 100) / 100))
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);

// Riegel 15 × 12 m, Kern 0–5 × 6–12; L (3-Zi) neben dem Kern 5–15 × 6–12 mit Schenkel 11,5–15 × 0–6 an der Südfassade (3,5 m breit,
// nur über seine Breite angebunden); S (2-Zi) 0–11,5 × 0–6
const teilung = (): Teilung => ({
  schema: 'plotra-teilung/1',
  revision: 1,
  cores: [{ id: 'c0', rect: R(0, 6, 5, 12), kind: 'stair' }],
  fields: [
    { id: 'L', coreId: 'c0', unitType: '2-bed', rects: [R(5, 6, 15, 12), R(11.5, 0, 15, 6)], nominalAreaM2: 76 },
    { id: 'S', coreId: 'c0', unitType: '1-bed', rects: [R(0, 0, 11.5, 6)], nominalAreaM2: 60 },
  ],
  typologyId: 't',
  variantId: '1',
});
// Grenze L|S: a → b längs +y, linke Normale −x (negativer Versatz = nach +x, der Schenkel wird schmaler)
const LS = { a: { x: 11.5, y: 0 }, b: { x: 11.5, y: 6 } };

describe('Hals einer L-Wohnung', () => {
  it('Mindestbreite je Typ und Hals eines Felds', () => {
    expect(legNeckMin('2-bed')).toBe(3.25);
    expect(legNeckMin('1-bed')).toBe(3);
    expect(fieldNeck(teilung().fields[0]!)).toBeCloseTo(3.5, 6);
    expect(fieldNeck(teilung().fields[1]!)).toBe(Infinity);
  });

  it('Überstreichen bis zur Mindestbreite wie bisher', () => {
    const r = sweepTeilungBoundary(teilung(), { ...LS, offset: -0.25 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'L')).toEqual([[5, 6, 15, 12], [11.75, 0, 15, 6]]);
  });

  it('Überstreichen darüber hinaus: die Grenze bleibt an der Mindestbreite (3,25 m) stehen', () => {
    const r = sweepTeilungBoundary(teilung(), { ...LS, offset: -1 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'L')).toEqual([[5, 6, 15, 12], [11.75, 0, 15, 6]]);
    expect(fieldNeck(r.teilung.fields.find((f) => f.id === 'L')!)).toBeCloseTo(3.25, 6);
    // ohne die Regel: 2,5 m schmaler Schenkel
    const old = sweepTeilungBoundary(teilung(), { ...LS, offset: -1 }, { legs: false });
    if ('error' in old) throw new Error(old.error);
    expect(box(old.teilung, 'L')).toEqual([[5, 6, 15, 12], [12.5, 0, 15, 6]]);
  });

  it('weit darüber hinaus bleibt die Grenze stehen; ganz überstrichen wird die Wohnung zum Rechteck', () => {
    const r = sweepTeilungBoundary(teilung(), { ...LS, offset: -2.25 });
    if ('error' in r) throw new Error(r.error);
    expect(box(r.teilung, 'L')).toEqual([[5, 6, 15, 12], [11.75, 0, 15, 6]]);
    const all = sweepTeilungBoundary(teilung(), { ...LS, offset: -3.5 });
    if ('error' in all) throw new Error(all.error);
    expect(box(all.teilung, 'L')).toEqual([[5, 6, 15, 12]]);
    expect(fieldArea(all.teilung.fields.find((f) => f.id === 'S')!)).toBeCloseTo(15 * 6, 6);
    expect(all.teilung.user?.fields.sort()).toEqual(['L', 'S']);
  });

  it('Kante verschieben (moveTeilungBoundaries): ebenso an der Mindestbreite begrenzt', () => {
    const r = moveTeilungBoundaries(teilung(), [{ ...LS, offset: -1 }], { minWidth: 1.5, tol: 0.35 });
    expect(r.rejected).toEqual([]);
    expect(box(r.teilung, 'L')).toEqual([[5, 6, 15, 12], [11.75, 0, 15, 6]]);
    expect(box(r.teilung, 'S')).toEqual([[0, 0, 11.75, 6]]);
    const old = moveTeilungBoundaries(teilung(), [{ ...LS, offset: -1 }], { minWidth: 1.5, tol: 0.35, legs: false });
    expect(box(old.teilung, 'L')).toEqual([[5, 6, 15, 12], [12.5, 0, 15, 6]]);
  });

  it('ein schon schmaler Hals der Engine bleibt bearbeitbar (nur schmaler werden ist begrenzt)', () => {
    const t = teilung();
    t.fields[0]!.rects[1] = R(12.5, 0, 15, 6);
    t.fields[1]!.rects[0] = R(0, 0, 12.5, 6);
    const wider = sweepTeilungBoundary(t, { a: { x: 12.5, y: 0 }, b: { x: 12.5, y: 6 }, offset: 0.25 });
    if ('error' in wider) throw new Error(wider.error);
    expect(box(wider.teilung, 'L')).toEqual([[5, 6, 15, 12], [12.25, 0, 15, 6]]);
  });

  it('Zusammenlegen über eine 2 m kurze Kante ergäbe eine L-Wohnung mit zu schmalem Hals: abgelehnt', () => {
    const t: Teilung = {
      ...teilung(),
      fields: [
        { id: 'A', coreId: 'c0', unitType: '1-bed', rects: [R(5, 6, 15, 12)], nominalAreaM2: 60 },
        { id: 'B', coreId: 'c0', unitType: '1-bed', rects: [R(13, 0, 19, 6)], nominalAreaM2: 60 },
      ],
    };
    expect(mergeTeilungFields(t, 'A', 'B')).toEqual({ error: 'not-adjacent' });
    expect('error' in mergeTeilungFields(t, 'A', 'B', { legs: false })).toBe(false);
  });
});
