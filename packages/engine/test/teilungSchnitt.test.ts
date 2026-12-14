// Schnittlinie von Kontur zu Kontur, beste Teilung schiefer Wohnungen und Grenzen an der schiefen Ecke (Nutzer 13.12.2026, Darmstadt
// Bezirk 5, Haus 3, 1. OG: Eckwohnung aus zwei schiefen Kacheln mit 0,5-m-Fuge, Koordinaten aus staging).
import { describe, expect, it } from 'vitest';
import type { Teilung, TeilungPt } from '../src/floorplan';
import { chordParts, cutTeilungFieldChord, extendToOutline, fieldArea, ringMinWidth, splitTeilungFieldBest, sweepTeilungPolygon } from '../src/handTeilung';

const R = (pts: [number, number][]): TeilungPt[] => pts.map(([x, y]) => ({ x, y }));
const CORE = R([[-7.56, -3.391], [-2.509, -4.26], [-1.645, 0.766], [-6.695, 1.635]]);
const Q1 = R([[-2.56, -4.556], [5.323, -5.912], [7.019, -0.725], [-1.645, 0.766]]);
const Q2 = R([[-5.28, 1.899], [7.171, -0.244], [8.246, 3.048], [-3.635, 6.931]]);
const teilung = (fields: Teilung['fields']): Teilung =>
  ({ schema: 'plotra-teilung/1', revision: 1, cores: [{ id: 'c0', rect: CORE, kind: 'core' }], fields, typologyId: 't', variantId: '1' }) as unknown as Teilung;
const others: Teilung['fields'] = [
  { id: 'f1', coreId: 'c0', unitType: '2-bed', nominalAreaM2: 76, rects: [R([[-7.583, -10.896], [3.094, -12.733], [5.323, -5.912], [-6.379, -3.899]])] },
  { id: 'f2', coreId: 'c0', unitType: '3-bed', nominalAreaM2: 88, rects: [R([[-18.079, -9.09], [-8.815, -10.684], [-6.695, 1.635], [-15.959, 3.229]]), R([[-8.815, -10.684], [-7.583, -10.896], [-6.379, -3.899], [-7.611, -3.687]])] },
] as Teilung['fields'];
const haus3 = (): Teilung => teilung([{ id: 'f0', coreId: 'c0', unitType: '4-bed', nominalAreaM2: 100, rects: [Q1, Q2] } as Teilung['fields'][number], ...others]);

describe('Wohnung teilen ohne Keile (beste Teilung)', () => {
  it('Eckwohnung Haus 3: Teilung an der Fuge zwischen den Kacheln, kein Streifen an der Fassade', () => {
    const r = splitTeilungFieldBest(haus3(), 'f0', { niaRatio: 0.95 });
    if ('error' in r) throw new Error(r.error);
    const parts = r.teilung.fields.filter((f) => r.fields.includes(f.id));
    expect(parts).toHaveLength(2);
    for (const f of parts) {
      // keine Kachel schmaler als 2,2 m (vorher: Keil 0,5 m an der Fassade und 0,5 m am Kern)
      for (const ring of f.rects) expect(ringMinWidth(ring)).toBeGreaterThan(2.2);
      expect(fieldArea(f) * 0.95).toBeGreaterThan(35);
    }
    // die beiden Kacheln bleiben ganz: je ein Teil eine Kachel
    expect(parts.map((f) => f.rects.length)).toEqual([1, 1]);
    expect(fieldArea(parts[0]!) + fieldArea(parts[1]!)).toBeCloseTo(fieldArea({ rects: [Q1, Q2] }), 3);
  });

  it('schiefe Wohnung aus einer Kachel (Trapez): rechtwinkliger Schnitt, beide Teile mit Fassade und Kern', () => {
    const t = haus3();
    const r = splitTeilungFieldBest(t, 'f1', { niaRatio: 0.95 });
    if ('error' in r) throw new Error(r.error);
    const [a, b] = r.teilung.fields.filter((f) => r.fields.includes(f.id));
    for (const f of [a!, b!]) {
      expect(f.rects).toHaveLength(1);
      expect(ringMinWidth(f.rects[0]!)).toBeGreaterThan(4);
    }
    // die neuen Ecken sind rechte Winkel: der Schnitt steht senkrecht auf der Kante zum Nachbarn (Richtung des Arms)
    const ring = a!.rects[0]!;
    const angles = ring.map((p, i) => {
      const o = ring[(i + ring.length - 1) % ring.length]!, q = ring[(i + 1) % ring.length]!;
      const v1 = { x: o.x - p.x, y: o.y - p.y }, v2 = { x: q.x - p.x, y: q.y - p.y };
      return (Math.acos((v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y))) * 180) / Math.PI;
    });
    expect(angles.filter((g) => Math.abs(g - 90) < 1).length).toBeGreaterThanOrEqual(3);
  });

  it('zu kleine Wohnung: Fehler statt Splitter', () => {
    const t = teilung([{ id: 'x', coreId: 'c0', unitType: 'Studio', nominalAreaM2: 40, rects: [R([[0, 0], [6, 0], [6, 7], [0, 7]])] } as Teilung['fields'][number]]);
    expect(splitTeilungFieldBest(t, 'x', { niaRatio: 0.95 })).toEqual({ error: 'too-small' });
  });
});

describe('Schnittlinie von Kontur zu Kontur', () => {
  it('teilt nur die Kachel, die die Strecke kreuzt – die andere bleibt ganz', () => {
    // senkrecht zur Unterkante von Q1, von der Unterkante zur Oberkante der Kachel
    const u = { x: 5.323 + 2.56, y: -5.912 + 4.556 };
    const l = Math.hypot(u.x, u.y);
    const a = { x: -2.56 + (u.x / l) * 4, y: -4.556 + (u.y / l) * 4 };
    const n = { x: -u.y / l, y: u.x / l };
    // Oberkante von Q1 (-1.645, 0.766) → (7.019, -0.725): Schnitt der Geraden a + s·n mit ihr
    const p = { x: -1.645, y: 0.766 }, q = { x: 7.019, y: -0.725 };
    const ex = q.x - p.x, ey = q.y - p.y;
    const s = ((p.x - a.x) * ey - (p.y - a.y) * ex) / (n.x * ey - n.y * ex);
    const b = { x: a.x + n.x * s, y: a.y + n.y * s };
    const parts = chordParts([Q1, Q2], a, b)!;
    expect(parts).not.toBeNull();
    const all = [...parts.left, ...parts.right];
    // Q2 ungeteilt in einem der Teile
    expect(all.some((r) => Math.abs(fieldArea({ rects: [r] }) - fieldArea({ rects: [Q2] })) < 0.01)).toBe(true);
    expect(all).toHaveLength(3);
    const r = cutTeilungFieldChord(haus3(), 'f0', a, b, { niaRatio: 0.95 });
    expect('error' in r).toBe(false);
  });

  it('eine Strecke über beide Kacheln teilt beide; ein Schnitt, der ein Stück abtrennt, ist ein Fehler', () => {
    const r = cutTeilungFieldChord(haus3(), 'f0', { x: 5.323, y: -5.912 }, { x: -3.635, y: 6.931 }, { niaRatio: 0.95 });
    expect('error' in r).toBe(false);
    // knapp neben einer Ecke: Restfläche unter 12 m²
    expect(cutTeilungFieldChord(haus3(), 'f0', { x: 6.5, y: -2.32 }, { x: 6.0, y: -0.55 })).toHaveProperty('error');
  });
});

describe('Grenzen an der schiefen Ecke verschieben', () => {
  // Zustand nach der früheren Teilung (staging): Grenze aus dem Schnitt mit Gleitkomma-Rest (1,7191999… statt 1,7192)
  const after = (): Teilung =>
    teilung([
      { id: 'f0', coreId: 'c0', unitType: 'Studio', nominalAreaM2: 40, rects: [R([[-2.56, -4.556], [5.323, -5.912], [6.7768, -1.4658], [1.7192, 0.1871], [-1.645, 0.766]]), R([[-5.28, 1.899], [-1.56, 1.2587], [-5.11, 2.4189]])] },
      { id: 'f0.2', coreId: 'c0', unitType: '1-bed', nominalAreaM2: 60, rects: [R([[1.7192, 0.1871], [6.7768, -1.4658], [7.019, -0.725]]), R([[-5.11, 2.4189], [-1.56, 1.2587], [7.171, -0.244], [8.246, 3.048], [-3.635, 6.931]])] },
      ...others,
    ] as Teilung['fields']);

  it('polygon-clipping bricht an Gleitkomma-Resten nicht mehr ab', () => {
    const r = sweepTeilungPolygon(after(), { a: { x: 1.7191999999999998, y: 0.1871000000000001 }, b: { x: 6.7768, y: -1.4657999999999998 }, offset: -1.5 });
    expect('error' in r, JSON.stringify(r).slice(0, 120)).toBe(false);
  });

  it('Grenze in der Fuge: die Verschiebung zählt ab der Kante der abgebenden Wohnung', () => {
    const t = haus3();
    const split = splitTeilungFieldBest(t, 'f0', { niaRatio: 0.95 });
    if ('error' in split) throw new Error(split.error);
    // Fugenmitte zwischen Q1-Oberkante und Q2-Unterkante
    const a = { x: -1.6, y: 1.0124 }, b = { x: 7.06, y: -0.4785 };
    const before = split.teilung.fields.map((f) => fieldArea(f));
    for (const off of [0.125, -0.125]) {
      const r = sweepTeilungPolygon(split.teilung, { a, b, offset: off });
      if ('error' in r) throw new Error(`${off}: ${r.error}`);
      const after = r.teilung.fields.map((f) => fieldArea(f));
      const changed = after.map((x, i) => Math.abs(x - before[i]!)).filter((d) => d > 0.01);
      expect(changed).toHaveLength(2);
      // 12,5 cm über die Länge der Grenze (≈ 8,8 m): rund 1,1 m² wechseln die Wohnung
      expect(changed[0]!).toBeGreaterThan(0.6);
    }
  });

  it('schiefe Kachel reicht bis an den Umriss: kein Reststreifen an der Fassade', () => {
    // Umriss = Q1 mit Unter- und Fassadenkante 0,5 m nach außen (die Kachel endet an der Innenseite der Außenwand)
    const off = (a: TeilungPt, b: TeilungPt, d: number) => { const l = Math.hypot(b.x - a.x, b.y - a.y); const n = { x: (b.y - a.y) / l, y: -(b.x - a.x) / l }; return [{ x: a.x + n.x * d, y: a.y + n.y * d }, { x: b.x + n.x * d, y: b.y + n.y * d }] as const; };
    const cut = ([a, b]: readonly [TeilungPt, TeilungPt] | readonly TeilungPt[], [c, d]: readonly TeilungPt[]) => { const r = { x: b!.x - a!.x, y: b!.y - a!.y }, s = { x: d!.x - c!.x, y: d!.y - c!.y }; const t = ((c!.x - a!.x) * s.y - (c!.y - a!.y) * s.x) / (r.x * s.y - r.y * s.x); return { x: a!.x + r.x * t, y: a!.y + r.y * t }; };
    const sgn = Math.sign(Q1.reduce((s, p, i) => { const q = Q1[(i + 1) % 4]!; return s + p.x * q.y - q.x * p.y; }, 0));
    const lines = Q1.map((p, i) => off(p, Q1[(i + 1) % 4]!, i === 0 || i === 1 ? 0.5 * sgn : 0));
    const outline = Q1.map((_, i) => cut(lines[(i + 3) % 4]!, lines[i]!)).map((p) => [p.x, p.y] as [number, number]);
    const [ext] = extendToOutline([Q1], [outline]);
    expect(fieldArea({ rects: [ext!] } as never)).toBeCloseTo(Math.abs(outline.reduce((s, p, i) => { const q = outline[(i + 1) % 4]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2, 1);
    for (const [i, p] of ext!.entries()) expect(Math.hypot(p.x - outline[i]![0], p.y - outline[i]![1])).toBeLessThan(0.01);
  });
});
