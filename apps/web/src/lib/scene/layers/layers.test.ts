import { describe, expect, it } from 'vitest';
import { hashHex, monogramText } from './monogram';
import { fillTile, imageSize, liveZoom, livePreviewUrl, tileCorners, tileOf } from './sceneLayers.svelte';

describe('map layer helpers', () => {
  it('monogram text', () => {
    expect(monogramText('GEOSN')).toBe('GEOSN');
    expect(monogramText('BfN')).toBe('BfN');
    expect(monogramText('Umweltbundesamt')).toBe('UM');
    expect(monogramText('Copernicus Land Monitoring Service')).toBe('CLM');
    expect(monogramText('Lantmäteriet')).toBe('LM');
    expect(monogramText('European Environment Agency')).toBe('EEA');
    expect(monogramText('Regionale Planungsverbände Sachsen')).toBe('RPS');
  });

  it('hash is stable 16 hex chars', () => {
    expect(hashHex('Umweltbundesamt')).toMatch(/^[0-9a-f]{16}$/);
    expect(hashHex('a')).toBe(hashHex('a'));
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
