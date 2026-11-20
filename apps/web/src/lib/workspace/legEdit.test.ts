import { describe, expect, it } from 'vitest';
import { extendLeg, legOfFace, moveLeg, segmentLengths } from './legEdit';
import { polylineToPolygon } from '../util/geo';

// U: linker Seitenschenkel (0,20)→(0,0), Mittelschenkel (0,0)→(30,0), rechter Seitenschenkel (30,0)→(30,20); Tiefe 12
const U = [
  { x: 0, y: 20 },
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 20 },
];

describe('Schenkel umformen', () => {
  it('rechten Seitenschenkel nach außen ziehen: Mittelschenkel länger, Seitenschenkel gleich lang', () => {
    const r = moveLeg(U, 2, { x: 1, y: 0 }, 6)!;
    expect(r).toEqual([
      { x: 0, y: 20 },
      { x: 0, y: 0 },
      { x: 36, y: 0 },
      { x: 36, y: 20 },
    ]);
    const L = segmentLengths(r);
    expect(L[1]).toBeCloseTo(36);
    expect(L[2]).toBeCloseTo(20);
    expect(L[0]).toBeCloseTo(20);
  });

  it('Mittelschenkel verschieben: Seitenschenkel werden kürzer/länger', () => {
    const r = moveLeg(U, 1, { x: 0, y: 1 }, 5)!;
    expect(segmentLengths(r)).toEqual([15, 30, 15]);
  });

  it('kein Umklappen: Nachbarschenkel unter 1 m wird abgelehnt', () => {
    expect(moveLeg(U, 2, { x: 1, y: 0 }, -29.5)).toBeNull();
    expect(moveLeg(U, 1, { x: 0, y: 1 }, 25)).toBeNull();
  });

  it('schräger Nachbar: der Endpunkt gleitet auf der Nachbarlinie', () => {
    const P = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 10 },
    ];
    const r = moveLeg(P, 0, { x: 0, y: 1 }, 2)!;
    expect(r[0]).toEqual({ x: 0, y: 2 });
    expect(r[1].x).toBeCloseTo(12);
    expect(r[1].y).toBeCloseTo(2);
    expect(r[2]).toEqual({ x: 20, y: 10 });
  });

  it('geschlossener Ring (Hof): eine Seite verschieben', () => {
    const R = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 30 },
      { x: 0, y: 30 },
      { x: 0, y: 0 },
    ];
    const r = moveLeg(R, 1, { x: 1, y: 0 }, 4)!;
    expect(r[1]).toEqual({ x: 34, y: 0 });
    expect(r[2]).toEqual({ x: 34, y: 30 });
    expect(r[4]).toEqual(r[0]);
    // die Schlussseite (3→0) verschieben bewegt auch den doppelten Schlusspunkt
    const s = moveLeg(R, 3, { x: -1, y: 0 }, 2)!;
    expect(s[0]).toEqual({ x: -2, y: 0 });
    expect(s[4]).toEqual({ x: -2, y: 0 });
    expect(s[3]).toEqual({ x: -2, y: 30 });
  });

  it('Giebel am freien Ende verlängert den Schenkel', () => {
    const r = extendLeg(U, 1, 4)!;
    expect(r[3]).toEqual({ x: 30, y: 24 });
    expect(extendLeg(U, 0, -19)).toBeNull();
  });

  it('Fassaden werden ihrem Schenkel zugeordnet', () => {
    const poly = polylineToPolygon(U, 12, 'center');
    // Außenfassade rechter Schenkel: x = 36
    expect(legOfFace(U, 12, 'center', { a: { x: 36, y: -6 }, b: { x: 36, y: 20 }, n: { x: 1, y: 0 } })).toEqual({ seg: 2 });
    // Innenfassade rechter Schenkel: x = 24, Normale nach innen (−x)
    expect(legOfFace(U, 12, 'center', { a: { x: 24, y: 20 }, b: { x: 24, y: 6 }, n: { x: -1, y: 0 } })).toEqual({ seg: 2 });
    // Außenfassade Mittelschenkel: y = −6
    expect(legOfFace(U, 12, 'center', { a: { x: -6, y: -6 }, b: { x: 36, y: -6 }, n: { x: 0, y: -1 } })).toEqual({ seg: 1 });
    // Giebel rechter Schenkel (freies Ende y = 20)
    expect(legOfFace(U, 12, 'center', { a: { x: 36, y: 20 }, b: { x: 24, y: 20 }, n: { x: 0, y: 1 } })).toEqual({ seg: 2, end: 1 });
    // Giebel linker Schenkel (Anfang)
    expect(legOfFace(U, 12, 'center', { a: { x: -6, y: 20 }, b: { x: 6, y: 20 }, n: { x: 0, y: 1 } })).toEqual({ seg: 0, end: 0 });
    // fremde Fassade
    expect(legOfFace(U, 12, 'center', { a: { x: 50, y: 0 }, b: { x: 50, y: 10 }, n: { x: 1, y: 0 } })).toBeNull();
    expect(poly.length).toBeGreaterThan(0);
  });

  it('Tiefe je Schenkel und linke Ausrichtung', () => {
    // Linie ist linke Kante, Gebäude liegt rechts: rechter Schenkel (30,0)→(30,20) geht nach +y, rechts davon = +x
    expect(legOfFace(U, [12, 12, 10], 'left', { a: { x: 40, y: 0 }, b: { x: 40, y: 20 }, n: { x: 1, y: 0 } })).toEqual({ seg: 2 });
    expect(legOfFace(U, [12, 12, 10], 'left', { a: { x: 30, y: 20 }, b: { x: 30, y: 0 }, n: { x: -1, y: 0 } })).toEqual({ seg: 2 });
  });
});
