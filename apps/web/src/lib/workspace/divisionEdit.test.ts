import { describe, expect, it } from 'vitest';
import type { BuildingObject } from '../types';
import { cutUnit, splitUnit, divisionSegments, divisionVertices, offsetAcross, previewMoves, retypeOutOfRange, snapDivision, vertexMoves } from './divisionEdit';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
// drei Wohnungen: a 0–6, b 6–12 (unten), c oben über a und b, mit 0,5 m Streifen (Eckabschnitt) zwischen unten und oben
const building = (): BuildingObject =>
  ({
    id: 'b',
    type: 'building',
    footprint: { type: 'polyline', points: [], width: 10 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: {},
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [
        {
          centerline: [{ x: 0, y: 5 }, { x: 12, y: 5 }],
          teilung: {
            schema: 'plotra-teilung/1',
            revision: 1,
            cores: [],
            fields: [
              { id: 'a', coreId: '', unitType: '1-bed', rects: [R(0, 0, 6, 8)], nominalAreaM2: 60 },
              { id: 'b', coreId: '', unitType: '1-bed', rects: [R(6, 0, 12, 8)], nominalAreaM2: 60 },
              { id: 'c', coreId: '', unitType: '3-bed', rects: [R(0, 8.5, 12, 14)], nominalAreaM2: 88 }
            ],
            typologyId: 't',
            variantId: '1'
          }
        }
      ]
    }
  }) as unknown as BuildingObject;

describe('Wohnungsteilung bearbeiten', () => {
  it('findet Grenzen zwischen Wohnungen, auch über einen schmalen Streifen (in dessen Mitte)', () => {
    const segs = divisionSegments(building(), 0);
    const ab = segs.find((s) => s.fields.join() === 'a,b')!;
    expect(ab).toBeDefined();
    expect([ab.a.x, ab.b.x]).toEqual([6, 6]);
    expect([Math.min(ab.a.y, ab.b.y), Math.max(ab.a.y, ab.b.y)]).toEqual([0, 8]);
    const ac = segs.find((s) => s.fields.join() === 'a,c')!;
    expect(ac.a.y).toBeCloseTo(8.25, 6);
    expect(segs.find((s) => s.fields.join() === 'b,c')).toBeDefined();
    // Eckpunkte: Enden der Grenzen, auf 1 cm zusammengefasst
    const vs = divisionVertices(segs);
    expect(vs.some((v) => v.segments.length >= 2)).toBe(true);
  });

  it('Grenze a|b verschieben: Vorschau mit neuen Breiten, zu schmal wird abgelehnt', () => {
    const b = building();
    const ab = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,b')!;
    const off = offsetAcross(ab, { x: 1, y: 0 });
    const r = previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: off }]);
    if ('error' in r) throw new Error(r.error);
    const xs = (id: string) => r.teilung.fields.find((f) => f.id === id)!.rects.flat().map((p) => p.x);
    expect(Math.max(...xs('a'))).toBe(7);
    expect(Math.min(...xs('b'))).toBe(7);
    // b behielte 0,5 m: über die Fläche (Überstreichen) zu klein
    expect(previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: offsetAcross(ab, { x: 5.5, y: 0 }) }])).toEqual({ error: 'too-small' });
  });

  it('Grenze über dem Streifen verschieben: beide Kanten springen auf die neue Linie', () => {
    const b = building();
    const ac = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,c')!;
    const r = previewMoves(b, 0, [{ a: ac.a, b: ac.b, offset: offsetAcross(ac, { x: 0, y: 1 }) }]);
    if ('error' in r) throw new Error(r.error);
    const ys = (id: string) => r.teilung.fields.find((f) => f.id === id)!.rects.map((q) => [Math.min(...q.map((p) => p.y)), Math.max(...q.map((p) => p.y))]);
    expect(ys('a')).toEqual([[0, 9.25]]);
    // c: nur das Stück über a wandert (an den Enden der Grenze geteilt)
    expect(ys('c').some(([y0]) => Math.abs(y0! - 9.25) < 1e-6)).toBe(true);
  });

  it('L-Wohnung am Kern (Nutzer 9.12.2026): Grenze über das schmale Stück hinaus bis an den Kern und weiter', () => {
    const b = building();
    const t = (b.detailing as unknown as { blocks: { teilung: { cores: unknown[]; fields: { id: string; rects: unknown[] }[] } }[] }).blocks[0]!.teilung;
    // a mit schmalem Streifen 6–7 × 4–8 neben einem Kern 6–9 × 0–4, b daneben 7–12 × 4–8 und 9–12 × 0–4
    t.cores = [{ id: 'k', rect: R(6, 0, 9, 4), kind: 'stair' }];
    t.fields[0]!.rects = [R(0, 0, 6, 8), R(6, 4, 7, 8)];
    t.fields[1]!.rects = [R(7, 4, 12, 8), R(9, 0, 12, 4)];
    const ab = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,b' && Math.abs(s.a.x - 7) < 1e-6)!;
    expect(ab).toBeDefined();
    const go = (dx: number) => previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: offsetAcross(ab, { x: dx, y: 0 }) }]);
    const xs = (r: ReturnType<typeof go>, id: string) => ('error' in r ? [] : r.teilung.fields.find((f) => f.id === id)!.rects.flat().map((p) => p.x));
    const toCore = go(-1);
    expect('error' in toCore).toBe(false);
    expect(Math.min(...xs(toCore, 'b'))).toBe(6);
    const beyond = go(-3);
    expect('error' in beyond).toBe(false);
    expect(Math.min(...xs(beyond, 'b'))).toBe(4);
    expect(Math.max(...xs(beyond, 'a'))).toBe(6);
  });

  it('Eckpunkt: jede Grenze wandert um ihren Anteil quer zu ihr', () => {
    const segs = divisionSegments(building(), 0);
    const v = divisionVertices(segs).find((x) => x.segments.length >= 2)!;
    const moves = vertexMoves(v, segs, { x: 0.5, y: 0 });
    expect(moves.length).toBe(v.segments.length);
    expect(moves.some((m) => Math.abs(Math.abs(m.offset) - 0.5) < 1e-9)).toBe(true);
  });

  it('verschobene Wohnung außerhalb der Spanne ihres Typs bekommt den Typ nach Fläche', () => {
    const t = (building().detailing as any).blocks[0].teilung;
    // a: 6 × 8 = 48 m² brutto × 0,95 ≈ 46 m² – als 1-bed (52–70) zu klein → Studio; c (66 m² × 0,95) bleibt nicht 3-bed
    const r = retypeOutOfRange(t, ['a', 'c'], 0.95);
    expect(r.fields.find((f: any) => f.id === 'a')!.unitType).toBe('Studio');
    expect(r.fields.find((f: any) => f.id === 'b')!.unitType).toBe('1-bed');
    expect(r.fields.find((f: any) => f.id === 'c')!.unitType).toBe('1-bed');
    // innerhalb der Spanne bleibt der Typ
    expect(retypeOutOfRange(t, ['b'], 1.2)).toBe(t);
  });

  it('Raster 12,5 cm, mit Alt 1 cm', () => {
    expect(snapDivision(0.33)).toBe(0.375);
    expect(snapDivision(0.333, true)).toBeCloseTo(0.33, 9);
  });

  // Eckabschnitt (Nutzer 12.12.2026): Wohnung mit schrägen Kacheln – Grenze verschieben, teilen und Schnittlinie gehen trotzdem
  const corner = (): BuildingObject => {
    const b = building() as unknown as { detailing: { blocks: { teilung: { fields: { id: string; rects: { x: number; y: number }[][]; unitType: string; coreId: string; nominalAreaM2: number }[] } }[] } };
    b.detailing.blocks[0]!.teilung.fields = [
      { id: 'a', coreId: '', unitType: '2-bed', rects: [[{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 9 }, { x: 0, y: 9 }]], nominalAreaM2: 80 },
      { id: 'b', coreId: '', unitType: '4-bed', rects: [[{ x: 8, y: 0 }, { x: 24, y: 0 }, { x: 22, y: 9 }, { x: 10, y: 9 }]], nominalAreaM2: 126 }
    ];
    return b as unknown as BuildingObject;
  };

  it('schräge Grenze am Eckabschnitt lässt sich verschieben', () => {
    const b = corner();
    const seg = divisionSegments(b, 0)[0]!;
    expect(seg).toBeTruthy();
    const r = previewMoves(b, 0, [{ a: seg.a, b: seg.b, offset: 1 }]);
    const back = previewMoves(b, 0, [{ a: seg.a, b: seg.b, offset: -1 }]);
    expect('error' in back, JSON.stringify(back).slice(0, 200)).toBe(false);
    expect('error' in r, JSON.stringify(r).slice(0, 200)).toBe(false);
  });

  it('Wohnung mit schrägen Kacheln teilen und per Schnittlinie schneiden', () => {
    const b = corner();
    const r = splitUnit(b, 0, 1);
    expect('error' in r, JSON.stringify(r).slice(0, 200)).toBe(false);
    if (!('error' in r)) expect(r.teilung.fields).toHaveLength(3);
    const c = cutUnit(b, [0], { x: 16, y: -1 }, { x: 16, y: 10 });
    expect('error' in c, JSON.stringify(c).slice(0, 200)).toBe(false);
    if (!('error' in c)) expect(c.teilung.fields).toHaveLength(3);
    expect(cutUnit(b, [0], { x: 9.4, y: -1 }, { x: 9.6, y: 10 })).toHaveProperty('error');
  });
});
