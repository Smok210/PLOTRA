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

import { cornerScale, overlayCorners, overlayFromFit, overlaySize, scaleOverlay } from './imageOverlays';
import { groundToImage } from './planFit';

describe('Planebene skalieren und einpassen', () => {
  const ov = (rotation = 30) =>
    ({
      id: 'p',
      type: 'imageOverlay',
      footprint: { type: 'polygon', polygon: [{ x: -50, y: 30 }, { x: 50, y: 30 }, { x: 50, y: -30 }, { x: -50, y: -30 }, { x: -50, y: 30 }] },
      transformation: { position: { x: 10, y: 5 }, rotation },
      properties: { imageUrl: 'x', name: 'p', opacity: 1, isLocked: false, isVisible: true }
    }) as ImageOverlayObject;

  it('Eckgriff: gegenüberliegende Ecke bleibt stehen, Seitenverhältnis bleibt', () => {
    const o = ov();
    const c = overlayCorners(o);
    const target = { x: c[1].x + (c[1].x - c[3].x) * 0.5, y: c[1].y + (c[1].y - c[3].y) * 0.5 };
    const { f, anchor } = cornerScale(o, 1, target);
    expect(f).toBeCloseTo(1.5, 6);
    const n = { ...o, ...scaleOverlay(o, f, anchor) } as ImageOverlayObject;
    const c2 = overlayCorners(n);
    expect(c2[3].x).toBeCloseTo(c[3].x, 6);
    expect(c2[3].y).toBeCloseTo(c[3].y, 6);
    expect(c2[1].x).toBeCloseTo(target.x, 6);
    expect(overlaySize(n).width / overlaySize(n).height).toBeCloseTo(100 / 60, 6);
  });

  it('Einpassung → Blattlage: die Bildecken landen dort, wo die Abbildung sie hinlegt', () => {
    const fit = { rot: 33, k: 2.5, ox: 410, oy: 220 };
    const origin = { x: 100, y: -40 };
    const W = 900;
    const H = 600;
    const o = { ...ov(0), ...overlayFromFit(fit, origin, W, H) } as ImageOverlayObject;
    const c = overlayCorners(o);
    // NW = Bild oben links (0, 0), SE = unten rechts (W, H)
    for (const [i, u] of [[0, [0, 0]], [1, [W, 0]], [2, [W, H]], [3, [0, H]]] as [number, [number, number]][]) {
      const back = groundToImage([c[i].x, c[i].y], [origin.x, origin.y], fit);
      expect(back[0]).toBeCloseTo(u[0], 4);
      expect(back[1]).toBeCloseTo(u[1], 4);
    }
  });
});
