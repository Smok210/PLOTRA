import { describe, expect, it } from 'vitest';
import { variantBaseObjects } from '../src/lib/domain.js';

const zone = (id: string, type: string) => ({
  id,
  type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { type, name: id },
});

describe('variantBaseObjects', () => {
  it('übernimmt Grundstück, generative und Statistik-Zonen sowie Referenzbilder, sonst nichts', () => {
    const objs = [
      zone('g', 'generative-zone'),
      zone('s', 'site-boundary'),
      zone('st', 'statistics-zone'),
      { id: 'b', type: 'building', properties: {} },
      { id: 'p', type: 'parking', properties: { type: 'ground-parking' } },
      { id: 't', type: 'tree', properties: {} },
      { id: 'r', type: 'road', properties: {} },
      { id: 'pk', type: 'park', properties: {} },
      { id: 'img', type: 'imageOverlay', properties: {} },
      { id: 'cad', type: 'cadOverlay', properties: {} },
      null,
    ];
    expect(variantBaseObjects(objs).map((o) => (o as { id: string }).id)).toEqual(['g', 's', 'st', 'img', 'cad']);
  });

  it('kopiert tief und behält die IDs', () => {
    const g = zone('g', 'generative-zone');
    const [copy] = variantBaseObjects([g]) as (typeof g)[];
    expect(copy).toEqual(g);
    expect(copy).not.toBe(g);
    copy.footprint.polygon[0].x = 99;
    expect(g.footprint.polygon[0].x).toBe(0);
  });
});
