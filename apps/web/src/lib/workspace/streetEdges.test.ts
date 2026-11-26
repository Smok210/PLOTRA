import { describe, expect, it } from 'vitest';
import { combineStreetHalves, streetHalfWidthsFromRoads } from './parcels.svelte';
import { edgeFacing, mergeStreetEdges } from './streetEdges';

// plot 40 × 30 m (x 0…40, y 0…30); road centreline 6 m south of the south edge, another one across the north-east
const ring = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 30 },
  { x: 0, y: 30 }
];
const south = { line: [{ x: -50, y: -6 }, { x: 90, y: -6 }] };
const farAway = { line: [{ x: -50, y: 80 }, { x: 90, y: 80 }] };
const perpendicular = { line: [{ x: 50, y: -40 }, { x: 50, y: 60 }] };

describe('street edges from map data (road centrelines)', () => {
  it('distance to a parallel centreline in front of the edge = reach to the street middle', () => {
    const h = streetHalfWidthsFromRoads(ring, [south, farAway, perpendicular]);
    expect(h[0]).toBeCloseTo(6, 6); // south edge
    expect(h[1]).toBeCloseTo(10, 6); // east edge: the north–south road 10 m east of it
    expect(h[2]).toBe(0); // north edge: road 50 m away
    expect(h[3]).toBe(0); // west edge: nothing
  });

  it('overlay with the cadastre: traffic parcels win, building land in front of the edge vetoes the map', () => {
    const roads = streetHalfWidthsFromRoads(ring, [south, perpendicular]);
    // no cadastre (outside Saxony): map only
    expect(combineStreetHalves(ring, null, roads, [])).toEqual([6, 10, 0, 0]);
    // cadastre: building plot directly east of the plot → the east edge is a neighbour boundary
    const neighbour = { id: 'n', label: 'n', polygons: [[[{ x: 40, y: 0 }, { x: 48, y: 0 }, { x: 48, y: 30 }, { x: 40, y: 30 }]]], area: 240, landUse: 'Wohnbaufläche;240' } as never;
    expect(combineStreetHalves(ring, [0, 0, 0, 0], roads, [neighbour])).toEqual([6, 0, 0, 0]);
    // cadastre street value is kept
    expect(combineStreetHalves(ring, [7.5, 0, 0, 0], roads, [neighbour])[0]).toBe(7.5);
  });
});

describe('Straßenkanten', () => {
  it('Übersteuerung vor Automatik, falsche Länge wird ignoriert', () => {
    expect(mergeStreetEdges([0, 0, 4.3, 0], [null, 6, null, 0], 4)).toEqual([0, 6, 4.3, 0]);
    expect(mergeStreetEdges([0, 0, 4.3, 0], [null, 0, 0, null], 4)).toEqual([0, 0, 0, 0]);
    expect(mergeStreetEdges([1, 2, 3], [5, 5, 5, 5], 3)).toEqual([1, 2, 3]);
    expect(mergeStreetEdges(undefined, [null, 5, null], 3)).toEqual([0, 5, 0]);
  });
  it('Richtung nach außen', () => {
    const ccw = [{ x: -40, y: -30 }, { x: 40, y: -30 }, { x: 40, y: 30 }, { x: -40, y: 30 }];
    expect([0, 1, 2, 3].map((i) => edgeFacing(ccw, i).dir)).toEqual(['S', 'E', 'N', 'W']);
    const cw = [...ccw].reverse();
    expect([0, 1, 2, 3].map((i) => edgeFacing(cw, i).dir)).toEqual(['N', 'E', 'S', 'W']);
    expect(edgeFacing(ccw, 0).length).toBe(80);
  });
});
