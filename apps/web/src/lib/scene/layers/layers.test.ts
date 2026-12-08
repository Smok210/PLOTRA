import { describe, expect, it } from 'vitest';
import { fillTile, groupOf, imageSize, liveZoom, livePreviewUrl, rankedOrder, tileCorners, tileOf } from './sceneLayers.svelte';

describe('map layer helpers', () => {
  it('group from catalogue metadata, unknown → environment', () => {
    expect(groupOf({ group: 'cadastre' })).toBe('cadastre');
    expect(groupOf({ category: 'base' })).toBe('base');
    expect(groupOf({ category: 'Noise' })).toBe('environment');
    expect(groupOf(undefined)).toBe('environment');
  });

  it('stack order: base at the bottom, cadastre lines and uploads on top, stable inside a theme', () => {
    const e = (id: string, group?: 'base' | 'cadastre' | 'environment' | 'planning') =>
      group ? { id, kind: 'wms' as const, layer: { group } } : { id, kind: 'reference' as const };
    expect(rankedOrder([e('parcels', 'cadastre'), e('upload'), e('noise1', 'environment'), e('dop', 'base'), e('noise2', 'environment'), e('bplan', 'planning')])).toEqual([
      'dop',
      'noise1',
      'noise2',
      'bplan',
      'parcels',
      'upload'
    ]);
  });

  it('image size: long side 4096', () => {
    expect(imageSize(1)).toEqual({ width: 4096, height: 4096 });
    expect(imageSize(2)).toEqual({ width: 4096, height: 2048 });
    expect(imageSize(0.5)).toEqual({ width: 2048, height: 4096 });
  });

  it('tile math', () => {
    const t = tileOf(13.7375, 51.0707, 15);
    const c = tileCorners(15, t.x, t.y);
    expect(c.nw[0]).toBeLessThanOrEqual(13.7375);
    expect(c.ne[0]).toBeGreaterThan(13.7375);
    expect(c.nw[1]).toBeGreaterThan(51.0707);
    expect(c.sw[1]).toBeLessThanOrEqual(51.0707);
    expect(fillTile('a/{z}/{x}/{y}', { z: 1, x: 2, y: 3 })).toBe('a/1/2/3');
  });

  it('live zoom: ~8 px/m at 51° → z19 for 512-px tiles, clamped 10…20', () => {
    expect(liveZoom(4096 / 493, 51.07, 512)).toBe(19);
    expect(liveZoom(100, 51, 256)).toBe(20);
    expect(liveZoom(0.0001, 51, 256)).toBe(10);
  });

  it('live preview: tile z15 for XYZ templates', () => {
    expect(livePreviewUrl('https://x/{z}/{x}/{y}.jpg', 13.7375, 51.0707)).toMatch(/^https:\/\/x\/15\/\d+\/\d+\.jpg$/);
  });
});
