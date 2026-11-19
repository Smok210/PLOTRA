import { describe, expect, it } from 'vitest';
import {
  changedSuggestions,
  dedupe,
  distToPolyline,
  distToSegment,
  finishSketch,
  flatOf,
  hitSketch,
  insertVertex,
  isDoubleClick,
  midpoints,
  moveVertex,
  nearestVertex,
  pickSketch,
  pointInPolygon,
  pointsOf,
  removeVertex,
  snapAngle,
  translate
} from './siteMapSketch';
import { EMPTY_EDITS, type Sketch } from './siteMapTypes';

const line: Sketch = { id: 'a', kind: 'line', pts: [0, 0, 100, 0, 100, 100], tone: 'accent' };
const area: Sketch = { id: 'b', kind: 'area', pts: [0, 0, 50, 0, 50, 50, 0, 50], tone: 'green' };
const text: Sketch = { id: 'c', kind: 'text', pts: [10, 10], text: 'Platz', tone: 'ink' };

describe('Geometrie', () => {
  it('Punkte ↔ flache Folge, auf 0,1 m gerundet', () => {
    expect(pointsOf([1, 2, 3, 4])).toEqual([
      [1, 2],
      [3, 4]
    ]);
    expect(flatOf([[1.234, 5.678]])).toEqual([1.2, 5.7]);
  });

  it('Abstand zur Strecke mit Fußpunkt', () => {
    expect(distToSegment([50, 10], [0, 0], [100, 0])).toEqual({ d: 10, t: 0.5 });
    expect(distToSegment([-30, 40], [0, 0], [100, 0]).d).toBe(50);
    expect(distToSegment([3, 4], [0, 0], [0, 0]).d).toBe(5);
  });

  it('Abstand zur Linie und zum geschlossenen Ring', () => {
    expect(distToPolyline([110, 50], line.pts)).toBe(10);
    // Schlussstrecke zählt nur geschlossen
    expect(distToPolyline([-5, 25], area.pts, true)).toBe(5);
    expect(distToPolyline([-5, 25], area.pts, false)).toBeGreaterThan(5);
  });

  it('Punkt im Polygon', () => {
    expect(pointInPolygon([25, 25], area.pts)).toBe(true);
    expect(pointInPolygon([75, 25], area.pts)).toBe(false);
  });

  it('Treffer auf Skizzen: Linie, Fläche innen und am Rand, Text im Kasten', () => {
    expect(hitSketch(line, [50, 3], 4)).toBe(true);
    expect(hitSketch(line, [50, 8], 4)).toBe(false);
    expect(hitSketch(area, [20, 20], 2)).toBe(true);
    expect(hitSketch(area, [52, 20], 3)).toBe(true);
    expect(hitSketch(text, [15, 12], 1, 1)).toBe(true);
    expect(hitSketch(text, [5, 40], 1, 1)).toBe(false);
  });

  it('oberste Skizze gewinnt', () => {
    const top: Sketch = { ...area, id: 'top' };
    expect(pickSketch([area, top], [20, 20], 2)?.id).toBe('top');
    expect(pickSketch([area, top], [500, 500], 2)).toBeNull();
  });

  it('Stützpunkte finden, verschieben, einfügen, entfernen', () => {
    expect(nearestVertex(line.pts, [98, 2], 5)).toBe(1);
    expect(nearestVertex(line.pts, [50, 50], 5)).toBe(-1);
    expect(moveVertex(line.pts, 1, [90.04, 5.06])).toEqual([0, 0, 90, 5.1, 100, 100]);
    expect(insertVertex(line.pts, 0, [50, 10])).toEqual([0, 0, 50, 10, 100, 0, 100, 100]);
    expect(removeVertex(line.pts, 1)).toEqual([0, 0, 100, 100]);
    // Mindestzahl bleibt
    const two = [0, 0, 1, 1];
    expect(removeVertex(two, 0, 2)).toBe(two);
    expect(translate([0, 0, 10, 10], 5, -2.5)).toEqual([5, -2.5, 15, 7.5]);
  });

  it('Mittelpunkte offen und geschlossen', () => {
    expect(midpoints(line.pts)).toEqual([
      [50, 0],
      [100, 50]
    ]);
    expect(midpoints(area.pts, true)).toHaveLength(4);
  });

  it('nahe Punkte zusammenfassen und Winkel rasten', () => {
    expect(
      dedupe(
        [
          [0, 0],
          [0.5, 0],
          [10, 0]
        ],
        1
      )
    ).toEqual([
      [0, 0],
      [10, 0]
    ]);
    const p = snapAngle([0, 0], [10, 1]);
    expect(p[1]).toBeCloseTo(0, 6);
    expect(p[0]).toBeCloseTo(Math.hypot(10, 1), 6);
    const q = snapAngle([0, 0], [10, 9]);
    expect(q[0]).toBeCloseTo(q[1], 6);
  });

  it('Doppelklick: schnell und nah', () => {
    const a = { t: 0, x: 10, y: 10 };
    expect(isDoubleClick(a, { t: 200, x: 12, y: 11 })).toBe(true);
    expect(isDoubleClick(a, { t: 500, x: 10, y: 10 })).toBe(false);
    expect(isDoubleClick(a, { t: 100, x: 30, y: 10 })).toBe(false);
    expect(isDoubleClick(null, a)).toBe(false);
  });
});

describe('Skizze fertigstellen', () => {
  it('Linie braucht zwei verschiedene Punkte', () => {
    expect(
      finishSketch(
        'line',
        [
          [0, 0],
          [0.2, 0]
        ],
        'accent',
        1
      )
    ).toBeNull();
    const s = finishSketch(
      'line',
      [
        [0, 0],
        [10, 0],
        [10, 0.1]
      ],
      'green',
      1,
      undefined,
      'x'
    );
    expect(s).toEqual({ id: 'x', kind: 'line', pts: [0, 0, 10, 0], tone: 'green' });
  });

  it('Fläche: Schlussklick auf den Start wird nicht doppelt gespeichert', () => {
    const s = finishSketch(
      'area',
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0.3, 0.2]
      ],
      'accent',
      1
    );
    expect(s?.pts).toEqual([0, 0, 10, 0, 10, 10, 0, 10]);
    expect(
      finishSketch(
        'area',
        [
          [0, 0],
          [10, 0]
        ],
        'accent',
        1
      )
    ).toBeNull();
  });

  it('Text braucht Inhalt und wird gekürzt', () => {
    expect(finishSketch('text', [[1, 2]], 'ink', 0, '   ')).toBeNull();
    const s = finishSketch('text', [[1, 2]], 'ink', 0, '  Quartiersplatz ');
    expect(s?.text).toBe('Quartiersplatz');
    expect(s?.pts).toEqual([1, 2]);
    expect(finishSketch('text', [[0, 0]], 'ink', 0, 'x'.repeat(300))?.text).toHaveLength(120);
  });

  it('eindeutige Ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => finishSketch('text', [[0, 0]], 'ink', 0, 'a')!.id));
    expect(ids.size).toBe(50);
  });
});

describe('Geänderte Vorschläge', () => {
  const structure = {
    axes: [
      { id: 'ax-1', pts: [0, 0, 100, 0], cls: 'primary' as const, name: 'Bautzner Straße', cutStart: false, cutEnd: true },
      { id: 'ax-2', pts: [0, 0, 0, 100], cls: 'secondary' as const, cutStart: false, cutEnd: false }
    ],
    corridors: [{ id: 'gc-1', pts: [0, 0, 50, 50], label: ' Elbwiesen ', links: [] }]
  };
  it('listet ausgeblendete vor verschobenen, mit Art und Namen', () => {
    const r = changedSuggestions(structure, { hidden: ['gc-1', 'ax-2'], moved: { 'ax-1': [0, 0, 90, 5] } });
    expect(r).toEqual([
      { id: 'ax-2', kind: 'axis', name: undefined, hidden: true, moved: false },
      { id: 'gc-1', kind: 'corridor', name: 'Elbwiesen', hidden: true, moved: false },
      { id: 'ax-1', kind: 'axis', name: 'Bautzner Straße', hidden: false, moved: true }
    ]);
  });
  it('übergeht ids, die es im neu gerechneten Plan nicht mehr gibt', () => {
    expect(changedSuggestions(structure, { hidden: ['ax-weg'], moved: { 'gc-weg': [0, 0, 1, 1] } })).toEqual([]);
    expect(changedSuggestions(structure, EMPTY_EDITS)).toEqual([]);
  });
  it('ausgeblendet und verschoben zählt als ausgeblendet', () => {
    expect(changedSuggestions(structure, { hidden: ['ax-1'], moved: { 'ax-1': [0, 0, 1, 1] } })).toEqual([{ id: 'ax-1', kind: 'axis', name: 'Bautzner Straße', hidden: true, moved: false }]);
  });
});
