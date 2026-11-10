import { describe, expect, it } from 'vitest';
import { snapDraggedCorner } from './snap';

// 1 m = 1 px, screen = ground
const px = (raw: { x: number; y: number }) => (q: { x: number; y: number }) => Math.hypot(q.x - raw.x, q.y - raw.y);

describe('snapping a dragged corner', () => {
  // rectangle 0/0 – 40/0 – 40/20 – 0/20, corner 40/20 is dragged
  const neighbours = [
    { at: { x: 40, y: 0 }, beyond: { x: 0, y: 0 } },
    { at: { x: 0, y: 20 }, beyond: { x: 0, y: 0 } }
  ];
  it('snaps onto the crossing of the guides through both neighbours (right angles)', () => {
    const raw = { x: 43, y: 23 };
    const r = snapDraggedCorner(raw, px(raw), null, neighbours);
    expect(r.kind).toBe('guide');
    expect(r.p.x).toBeCloseTo(40, 6);
    expect(r.p.y).toBeCloseTo(20, 6);
    expect(r.guides.length).toBe(2);
  });
  it('snaps onto a corner of another object before guides', () => {
    const raw = { x: 52, y: 31 };
    const r = snapDraggedCorner(raw, px(raw), { points: [{ x: 50, y: 30 }], segments: [] }, []);
    expect(r).toMatchObject({ kind: 'point', p: { x: 50, y: 30 } });
  });
  it('stays free when nothing is near', () => {
    const raw = { x: 80, y: 80 };
    const r = snapDraggedCorner(raw, px(raw), { points: [{ x: 0, y: 0 }], segments: [] }, neighbours);
    expect(r.kind).toBeNull();
    expect(r.p).toEqual(raw);
  });
});

describe('snapping a dragged corner back / along its edges', () => {
  // oblique quadrilateral: the corner 41/22 is not right-angled
  const origin = { x: 41, y: 22 };
  const neighbours = [
    { at: { x: 40, y: 0 }, beyond: { x: 0, y: 0 } },
    { at: { x: 0, y: 20 }, beyond: { x: 0, y: 0 } }
  ];
  it('snaps back onto its start position', () => {
    const raw = { x: 43, y: 24 };
    const r = snapDraggedCorner(raw, px(raw), null, neighbours, origin);
    expect(r.p).toEqual(origin);
  });
  it('slides along one of its own edges', () => {
    // far from the start, close to the extension of the edge 40/0 → 41/22
    const raw = { x: 42.5, y: 50 };
    const r = snapDraggedCorner(raw, px(raw), null, neighbours, origin);
    expect(r.kind).toBe('guide');
    const t = (r.p.y - 0) / 22;
    expect(r.p.x).toBeCloseTo(40 + t, 6);
  });
});
