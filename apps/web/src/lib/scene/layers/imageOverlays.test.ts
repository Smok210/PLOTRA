import { describe, expect, it } from 'vitest';
import { overlayRing, paperSizeMeters, PAPER_FORMATS, type ImageOverlayObject } from './imageOverlays';

describe('image overlays (uploads)', () => {
  it('A3 at 1:500 → 210 m long side', () => {
    expect(paperSizeMeters()).toBe(210);
    expect(paperSizeMeters(PAPER_FORMATS[4], 1000)).toBe(297);
  });

  it('world ring follows position and rotation, closed', () => {
    const o = {
      id: 'r',
      type: 'imageOverlay',
      footprint: { type: 'polygon', polygon: [{ x: -10, y: 5 }, { x: 10, y: 5 }, { x: 10, y: -5 }, { x: -10, y: -5 }, { x: -10, y: 5 }] },
      transformation: { position: { x: 100, y: 0 }, rotation: 0 },
      properties: { imageUrl: 'u', name: 'n', isLocked: false, isVisible: true, opacity: 1 }
    } as ImageOverlayObject;
    const ring = overlayRing(o, [13.7, 51.0]);
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    expect(ring[1][0]).toBeGreaterThan(ring[0][0]); // NE east of NW
    expect(ring[0][1]).toBeGreaterThan(ring[3][1]); // NW north of SW
  });
});
