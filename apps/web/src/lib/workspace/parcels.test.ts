import { describe, expect, it } from 'vitest';
import { adjoining, longestEdgeAngle, orientedZoneFrame, pickParcel, simplifyRing, toLocalParcels, unionOutline, type LocalParcel } from './parcels.svelte';
import { polygonArea, transformPoints } from '../util/geo';

const rect = (id: string, x0: number, y0: number, x1: number, y1: number): LocalParcel => ({
  id,
  label: id,
  area: (x1 - x0) * (y1 - y0),
  polygons: [
    [
      [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 }
      ]
    ]
  ]
});

describe('parcel picker geometry', () => {
  const a = rect('a', 0, 0, 20, 30);
  const b = rect('b', 20, 0, 35, 30); // shares the edge x = 20
  const c = rect('c', 35, 30, 50, 50); // touches b only at a corner
  const d = rect('d', 100, 0, 120, 20);

  it('adjoining needs a shared piece of boundary, not just a corner', () => {
    expect(adjoining(a, b)).toBe(true);
    expect(adjoining(b, a)).toBe(true);
    expect(adjoining(b, c)).toBe(false);
    expect(adjoining(a, d)).toBe(false);
  });

  it('picks the parcel under the point', () => {
    expect(pickParcel([a, b, d], { x: 25, y: 5 })?.id).toBe('b');
    expect(pickParcel([a, b, d], { x: 60, y: 5 })).toBeNull();
  });

  it('unions adjoining parcels into one simple outline without the shared vertices', () => {
    const ring = unionOutline([a, b]);
    expect(ring).toHaveLength(4);
    expect(polygonArea(ring)).toBeCloseTo(35 * 30, 6);
  });

  it('simplifies collinear vertices', () => {
    expect(simplifyRing([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toHaveLength(4);
  });

  it('orients the zone along the longest edge and keeps the world geometry', () => {
    const r = (deg: number) => (deg * Math.PI) / 180;
    const ring = [
      { x: 0, y: 0 },
      { x: 40 * Math.cos(r(30)), y: 40 * Math.sin(r(30)) },
      { x: 40 * Math.cos(r(30)) - 15 * Math.sin(r(30)), y: 40 * Math.sin(r(30)) + 15 * Math.cos(r(30)) },
      { x: -15 * Math.sin(r(30)), y: 15 * Math.cos(r(30)) }
    ];
    expect(longestEdgeAngle(ring)).toBeCloseTo(30, 2);
    const z = orientedZoneFrame(ring);
    expect(z.rotation).toBeCloseTo(30, 2);
    // local polygon is axis aligned: 40 × 15 centred on 0
    const xs = z.polygon.map((p) => p.x);
    const ys = z.polygon.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(40, 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(15, 2);
    const world = transformPoints(z.polygon, { position: z.position, rotation: z.rotation });
    world.forEach((p, i) => {
      expect(p.x).toBeCloseTo(ring[i].x, 2);
      expect(p.y).toBeCloseTo(ring[i].y, 2);
    });
  });

  it('converts GeoJSON features to local metres', () => {
    const ref: [number, number] = [13.74, 51.05];
    const [p] = toLocalParcels(
      [
        {
          id: 'de-sn:X',
          geometry: { type: 'MultiPolygon', coordinates: [[[[13.74, 51.05], [13.741, 51.05], [13.741, 51.0505], [13.74, 51.0505], [13.74, 51.05]]]] },
          properties: { label: 'Altstadt I, Flurstück 1', area: 3900 }
        }
      ],
      ref
    );
    expect(p.polygons[0][0]).toHaveLength(4);
    expect(p.polygons[0][0][1].x).toBeCloseTo(70, 0);
    expect(p.area).toBe(3900);
  });
});

import { streetHalfWidths } from './parcels.svelte';
describe('street sides (Abstandsflächen may reach the street middle)', () => {
  it('detects a street parcel in front of an edge and measures half its width; neighbour plots give 0', () => {
    const plotRing = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 30 },
      { x: 0, y: 30 }
    ];
    const street: LocalParcel = { ...rect('s', -50, -16, 90, 0), landUse: 'Straßenverkehr' };
    const neighbour: LocalParcel = { ...rect('n', 40, 0, 80, 30), landUse: 'Wohnbaufläche' };
    const h = streetHalfWidths(plotRing, [street, neighbour]);
    expect(h[0]).toBeCloseTo(8, 0); // south: 16 m street
    expect(h[1]).toBe(0); // east: neighbour plot
    expect(h[2]).toBe(0); // north: nothing known → neighbour
  });
});
