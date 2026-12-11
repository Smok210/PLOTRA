import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildStreetFurniture, placeStreetFurniture, streetEdges } from './streetFurniture';

describe('Stadtmöbel (Dok. 115 Stufe D §6.1)', () => {
  // Grundstück 100 × 40, gegen den Uhrzeigersinn; Straße nur an der Südkante (y = 0), halbe Breite 7 m → Gehweg 3,5 m
  const ring = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 40 },
    { x: 0, y: 40 },
  ];
  const edges = streetEdges([{ ring, halves: [7, 0, 0, 0] }]);

  it('Straßenkante mit Außennormale zur Straße', () => {
    expect(edges).toHaveLength(1);
    expect(edges[0]!.outward.y).toBeCloseTo(-1);
  });

  it('Laternen an der Bordkante, Möbel nahe der Grundstückskante, nur nahe der Kamera', () => {
    const all = placeStreetFurniture(edges, { x: 50, y: -5 }, 500);
    const lamps = all.filter((i) => i.type === 'lamp');
    expect(lamps.length).toBe(4);
    for (const l of lamps) expect(l.at.y).toBeCloseTo(-3.05);
    expect(all.some((i) => i.type === 'bench')).toBe(true);
    expect(all.filter((i) => i.type === 'bikeRack').length % 3).toBe(0);
    for (const i of all) expect(i.at.y).toBeLessThan(0);
    expect(placeStreetFurniture(edges, { x: 300, y: 300 }).length).toBe(0);
    // schmaler Gehweg: nur Laternen
    const narrow = placeStreetFurniture(streetEdges([{ ring, halves: [4.5, 0, 0, 0] }]), { x: 50, y: 0 }, 500);
    expect(narrow.every((i) => i.type === 'lamp')).toBe(true);
  });

  it('Körper stehen auf dem Gelände, mit Fuß und Höhe', () => {
    const items = placeStreetFurniture(edges, { x: 50, y: -5 }, 500);
    const groups = buildStreetFurniture(items, () => 2);
    expect(groups).toHaveLength(items.length);
    const lamp = groups.find((g) => g.userData.type === 'lamp')!;
    const box = new THREE.Box3().setFromObject(lamp);
    expect(box.min.y).toBeCloseTo(2, 1);
    expect(box.max.y).toBeGreaterThan(6.5);
    expect((lamp.userData.foot as THREE.Vector3).z).toBeCloseTo(3.05);
  });
});

describe('Gehwegpunkte (Dok. 117 E5)', () => {
  it('Mitte des Gehwegs, nur nahe der Kamera', async () => {
    const { walkPoints, streetEdges } = await import('./streetFurniture');
    const edges = streetEdges([{ ring: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], halves: [8, 0, 0, 0] }]);
    const pts = walkPoints(edges, { x: 10, y: -5 }, 20);
    expect(pts.length).toBeGreaterThan(5);
    expect(pts.every((p) => Math.abs(p.y + 1.75) < 1e-6)).toBe(true);
    expect(pts.every((p) => p.x < 31)).toBe(true);
  });
});
