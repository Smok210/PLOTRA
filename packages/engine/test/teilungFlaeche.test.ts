import { describe, expect, it } from 'vitest';
import { cutTeilungField, fieldArea, sweepTeilungBoundary, sweepTeilungPolygon, splitTeilungField } from '../src/handTeilung.js';
import type { Teilung } from '../src/floorplan.js';
import { carryUserTeilung } from '../src/userTeilung.js';

/** Eckabschnitt, Ecke 100°: Wohnung A als Trapez an der schrägen Fuge, Wohnung B als schiefes Viereck daneben */
const schief = (): Teilung => ({
  cores: [],
  fields: [
    { id: 'a', unitType: '2-bed', nominalAreaM2: 76, rects: [[{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 9.4, y: 8 }, { x: 0, y: 8 }]] },
    { id: 'b', unitType: '4-bed', nominalAreaM2: 100, rects: [[{ x: 8, y: 0 }, { x: 22, y: 0 }, { x: 23.4, y: 8 }, { x: 9.4, y: 8 }]] },
  ],
} as unknown as Teilung);
const area = (t: Teilung, id: string) => fieldArea(t.fields.find((f) => f.id === id)!);

describe('Teilung mit beliebigen Flächen', () => {
  it('schiefe Grenze: die Kachel-Operationen lehnen ab, die Flächenoperation verschiebt', () => {
    const t = schief();
    const mv = { a: { x: 8, y: 0 }, b: { x: 9.4, y: 8 }, offset: -1.5 };
    expect('error' in sweepTeilungBoundary(t, mv)).toBe(true);
    const r = sweepTeilungPolygon(t, mv);
    if ('error' in r) throw new Error(r.error);
    // Summe bleibt, die Fläche wandert von einer Wohnung zur anderen
    expect(area(r.teilung, 'a') + area(r.teilung, 'b')).toBeCloseTo(area(t, 'a') + area(t, 'b'), 1);
    expect(Math.abs(area(r.teilung, 'a') - area(t, 'a'))).toBeCloseTo(1.5 * Math.hypot(1.4, 8), 0);
    expect(r.moved.sort()).toEqual(['a', 'b']);
  });

  it('Schnittlinie teilt eine schiefe Wohnung in zwei zusammenhängende Teile', () => {
    const t = schief();
    expect(splitTeilungField(t, 'b', { x: 1, y: 0 })).toEqual({ error: 'not-rectangular' });
    const r = cutTeilungField(t, 'b', { x: 15, y: -1 }, { x: 16, y: 9 });
    if ('error' in r) throw new Error(r.error);
    expect(r.teilung.fields.map((f) => f.id)).toEqual(['a', 'b', 'b.2']);
    expect(area(r.teilung, 'b') + area(r.teilung, 'b.2')).toBeCloseTo(area(t, 'b'), 1);
    expect(area(r.teilung, 'b')).toBeGreaterThan(30);
    expect(area(r.teilung, 'b.2')).toBeGreaterThan(30);
  });

  it('Schnitt neben der Wohnung oder mit zu kleinem Rest wird abgelehnt', () => {
    const t = schief();
    expect(cutTeilungField(t, 'b', { x: 22.5, y: -1 }, { x: 23.9, y: 9 })).toEqual({ error: 'too-small' });
    expect(cutTeilungField(t, 'x', { x: 0, y: 0 }, { x: 1, y: 1 })).toEqual({ error: 'not-found' });
  });

  // Darmstadt Haus 1 (staging, 12.12.2026): Eckwohnung aus zwei Kacheln mit Fuge dazwischen (rund 0,5 m) – sie galt als zwei Stücke
  const ecke = (): Teilung => ({
    cores: [],
    fields: [
      { id: 'f0', unitType: '3-bed', nominalAreaM2: 88, rects: [
        [{ x: -8.866, y: -6.989 }, { x: -14.834, y: -12.382 }, { x: -12.01, y: -17.108 }, { x: -5.246, y: -10.995 }],
        [{ x: -11.741, y: -17.539 }, { x: -7.141, y: -25.236 }, { x: 3.588, y: -18.824 }, { x: -2.286, y: -8.994 }],
      ] },
      { id: 'f1', unitType: '1-bed', nominalAreaM2: 60, rects: [[{ x: -12.699, y: -0.883 }, { x: -18.548, y: -6.168 }, { x: -14.834, y: -12.382 }, { x: -7.939, y: -6.151 }]] },
    ],
  } as unknown as Teilung);

  it('Eckwohnung aus zwei Kacheln mit Fuge: Grenze verschieben und Schnittlinie gehen durch', () => {
    const t = ecke();
    const mv = { a: { x: -14.834, y: -12.382 }, b: { x: -8.866, y: -6.989 } };
    for (const offset of [0.5, -0.5, 1.5, -1.5]) {
      const r = sweepTeilungPolygon(t, { ...mv, offset });
      expect('error' in r, JSON.stringify(r).slice(0, 120)).toBe(false);
    }
    const c = cutTeilungField(t, 'f0', { x: -12, y: -22 }, { x: 2, y: -14 }, { niaRatio: 0.8 });
    expect('error' in c, JSON.stringify(c).slice(0, 120)).toBe(false);
  });

  it('Handteilung einer anderen Typologie wird bei der Neuberechnung nicht übernommen', () => {
    const cl = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const user = { ...ecke(), typologyId: 'AF3_c_corner', variantId: '1', user: { source: 'plan-edit', fields: ['f0'] } };
    const before = [{ centerline: cl, typologyId: 'AF3_cm_corner', variantId: '9', teilung: user }] as never;
    const out = { detailing: { type: 'detailed', blocks: [{ centerline: cl, typologyId: 'AF3_cm_corner', variantId: '9', teilung: { ...ecke(), typologyId: 'AF3_cm_corner', variantId: '9' } }] } } as never;
    const r = carryUserTeilung(before, out);
    expect(r.kept).toEqual([]);
    expect(r.lost).toEqual([0]);
    const same = carryUserTeilung([{ centerline: cl, typologyId: 'AF3_c_corner', variantId: '1', teilung: user }] as never, { detailing: { type: 'detailed', blocks: [{ centerline: cl, typologyId: 'AF3_c_corner', variantId: '1', teilung: ecke() }] } } as never);
    expect(same.kept).toEqual([0]);
  });
});
