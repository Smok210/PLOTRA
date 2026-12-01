import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { loadRhino, partName, partsTo3dm } from './rhino';
import type { ScenePart } from '../scene/exporters';

/** Quader in three-Koordinaten (x Ost, y oben, z = −Nord) */
const box = (x: number, north: number, w: number, d: number, h: number) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x + w / 2, h / 2, -(north + d / 2));
  return g;
};
const part = (p: Partial<ScenePart> & Pick<ScenePart, 'geometry'>): ScenePart => ({ color: new THREE.Color(1, 1, 1), opacity: 1, group: 'scenario', category: 'building', objectId: 'b1', ...p });

describe('Rhino-Export (.3dm)', () => {
  it('Objektnamen je Kategorie', () => {
    expect(partName({ group: 'scenario', category: 'building-roof' })).toBe('Roof');
    expect(partName({ group: 'facade', category: 'brick_red' })).toBe('Facade · brick_red');
    expect(partName({ group: 'context', category: 'context' })).toBe('Context building');
  });

  it('schreibt Ebenen je Gebäude, Farben, Meter, z oben und Georeferenz', async () => {
    const rh = await loadRhino();
    const parts = [
      part({ geometry: box(0, 0, 20, 12, 9), color: new THREE.Color('#ff0000'), objectId: 'b1', category: 'building' }),
      part({ geometry: box(0, 0, 20, 12, 1), color: new THREE.Color('#00ff00'), objectId: 'b1', category: 'building-roof' }),
      part({ geometry: box(40, 30, 10, 10, 15), objectId: 'b2', category: 'building' }),
      part({ geometry: box(-50, -50, 8, 8, 6), group: 'context', category: 'context', objectId: null })
    ];
    const bytes = partsTo3dm(rh, parts, { lonLat: [13.736, 51.064], labelOf: (id) => (id === 'b1' ? 'Haus A' : id === 'b2' ? 'Haus B' : null) });
    const doc = rh.File3dm.fromByteArray(bytes);
    // Ebenen: PLOTRA, Haus A, Haus B, Context
    const names = Array.from({ length: doc.layers().count }, (_, i) => doc.layers().findIndex(i).name);
    expect(names).toEqual(['PLOTRA', 'Haus A', 'Haus B', 'Context']);
    const root = doc.layers().findIndex(0).id;
    for (let i = 1; i < names.length; i++) expect(doc.layers().findIndex(i).parentLayerId).toBe(root);
    expect(doc.objects().count).toBe(4);
    const o0 = doc.objects().get(0);
    expect(o0.attributes().name).toBe('Building volume');
    expect(o0.attributes().objectColor).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(doc.objects().get(1).attributes().name).toBe('Roof');
    // z oben, y Nord: Haus B liegt bei y 30–40 m, Höhe bis 15 m
    const bb = doc.objects().get(2).geometry().getBoundingBox();
    expect(bb.min[1]).toBeCloseTo(30, 5);
    expect(bb.max[1]).toBeCloseTo(40, 5);
    expect(bb.max[2]).toBeCloseTo(15, 5);
    expect(doc.settings().earthAnchorPoint.earthBasepointLatitude).toBeCloseTo(51.064, 6);
    expect(doc.settings().modelUnitSystem).toBe(rh.UnitSystem.Meters);
  });

  it('gleiche Gebäudenamen bekommen eindeutige Ebenen', async () => {
    const rh = await loadRhino();
    const bytes = partsTo3dm(rh, [part({ geometry: box(0, 0, 5, 5, 5), objectId: 'a' }), part({ geometry: box(10, 0, 5, 5, 5), objectId: 'b' })], { lonLat: [0, 0], labelOf: () => 'Gebäude' });
    const doc = rh.File3dm.fromByteArray(bytes);
    expect(doc.layers().findIndex(1).name).toBe('Gebäude');
    expect(doc.layers().findIndex(2).name).toBe('Gebäude (2)');
  });
});
