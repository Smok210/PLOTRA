import { describe, expect, it } from 'vitest';
import type { Rect } from '@/model';
import { passageBottleneck, passageCheck, type PassageQuery } from './passage';

const R = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });

/**
 * G5 Punkthaus 4 Zi (RFC 014 § 1.2, user critique U3a): Diele along the Wohnküche (D) and Dielenarm at the Wohnungstür
 * (DA) meet only over a short piece between WC and Abstellraum – no passage from the entrance to the Flur.
 * Wall-axis rects, square side = 0,90 m clear + 0,10 m inner wall.
 */
function g5(overlapY: number): PassageQuery {
  const D = R(6375, 5475, 8000, 7975 + overlapY);
  const DA = R(8000, 7975, 9625, 11000);
  const FL = R(350, 4475, 8000, 5475);
  return {
    free: [D, DA, FL],
    clear: 1000,
    raster: 25,
    starts: [R(9275, 9975, 9625, 10875)], // entrance at the core side of DA
    targets: [
      { id: 'fl→s', zone: R(350, 4475, 1350, 4825) },
      { id: 'd→wc', zone: R(8600, 7975, 9400, 8325) },
    ],
  };
}

describe('core/passage – EV-PASSAGE (RFC 014 U3a)', () => {
  it('fails when WC and Abstellraum pinch the Diele (0,25 m joint) and names the unreachable doors', () => {
    const r = passageCheck(g5(250));
    expect(r.ok).toBe(false);
    expect(r.noStart).toBe(false);
    expect(r.unreachable).toEqual(['fl→s']);
  });

  it('passes with a joint of clear width + wall (1,00 m axis) and not with 0,875 m', () => {
    expect(passageCheck(g5(1000)).ok).toBe(true);
    expect(passageCheck(g5(875)).ok).toBe(false);
  });

  it('bottleneck = clear width at the narrowest joint (raster multiple)', () => {
    const { clear: _c, ...q } = g5(250);
    expect(passageBottleneck(q, 1000)).toBe(250);
    const { clear: _d, ...q2 } = g5(2000);
    expect(passageBottleneck(q2, 1000)).toBe(1000);
  });

  it('blocked rects (built-in niche across the corridor) cut the path; a square needs the full width', () => {
    const corr: PassageQuery = { free: [R(0, 0, 6000, 1000)], clear: 900, raster: 25, starts: [R(0, 0, 300, 1000)], targets: [{ id: 'end', zone: R(5700, 0, 6000, 1000) }] };
    expect(passageCheck(corr).ok).toBe(true);
    expect(passageCheck({ ...corr, blocked: [R(3000, 0, 3600, 200)] }).ok).toBe(false);
    expect(passageCheck({ ...corr, blocked: [R(3000, 0, 3600, 100)] }).ok).toBe(true);
  });

  it('turns an L corner of exactly clear width; union of thin pieces forms a passable area', () => {
    const L: PassageQuery = { free: [R(0, 0, 900, 4000), R(0, 3100, 4000, 4000)], clear: 900, raster: 25, starts: [R(0, 0, 900, 300)], targets: [{ id: 'e', zone: R(3700, 3100, 4000, 4000) }] };
    expect(passageCheck(L).ok).toBe(true);
    // two 0,50-m strips side by side = one 1,00-m corridor
    const two: PassageQuery = { free: [R(0, 0, 500, 3000), R(500, 0, 1000, 3000)], clear: 900, raster: 25, starts: [R(0, 0, 1000, 300)], targets: [{ id: 't', zone: R(0, 2700, 1000, 3000) }] };
    expect(passageCheck(two).ok).toBe(true);
    expect(passageCheck({ ...two, free: [R(0, 0, 500, 3000)] }).ok).toBe(false);
  });

  it('no start: the square does not fit at the entrance', () => {
    const q: PassageQuery = { free: [R(0, 0, 800, 3000)], clear: 900, raster: 25, starts: [R(0, 0, 800, 300)], targets: [{ id: 't', zone: R(0, 2700, 800, 3000) }] };
    const r = passageCheck(q);
    expect(r).toEqual({ ok: false, unreachable: ['t'], noStart: true });
  });
});
