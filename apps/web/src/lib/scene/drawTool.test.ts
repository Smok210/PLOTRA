import { describe, expect, it } from 'vitest';
import { DrawTool, SNAP_PX, type DrawResult } from './drawTool';

// fake view: 1 world metre = 1 screen pixel, y up = screen down
const view = {
  groundPoint: (x: number, y: number) => ({ x, y: -y }),
  toScreen: (p: { x: number; y: number }) => ({ x: p.x, y: -p.y }),
  drawPreview: () => {},
  clearOverlay: () => {}
} as never;
const ev = (x: number, y: number) => ({ clientX: x, clientY: y }) as PointerEvent;

describe('draw tool snapping (snap targets)', () => {
  it('snaps onto the first vertex from 3 points on and closes the polygon on click', () => {
    let result: DrawResult | null = null;
    const t = new DrawTool(view, 'zone', 'polygon', () => {}, (r) => (result = r));
    t.click(ev(0, 0));
    t.click(ev(100, 0));
    t.pointerMove(ev(5, 5));
    expect(t.hoverClosing).toBe(false); // only 2 points
    t.click(ev(100, 100));
    t.pointerMove(ev(SNAP_PX - 3, 2));
    expect(t.hoverClosing).toBe(true);
    expect(t.cursor).toEqual({ x: 0, y: -0 });
    t.click(ev(SNAP_PX - 3, 2) as MouseEvent);
    expect(result).toEqual({ kind: 'zone', polygon: [{ x: 0, y: -0 }, { x: 100, y: -0 }, { x: 100, y: -100 }] });
  });

  it('does not snap outside the pixel budget', () => {
    const t = new DrawTool(view, 'zone', 'polygon', () => {}, () => {});
    t.click(ev(0, 0));
    t.click(ev(100, 0));
    t.click(ev(100, 100));
    t.pointerMove(ev(SNAP_PX + 4, 0));
    expect(t.hoverClosing).toBe(false);
  });

  it('snaps to the extension / right angle of the last segment', () => {
    const t = new DrawTool(view, 'zone', 'polygon', () => {}, () => {});
    t.click(ev(0, 0));
    t.click(ev(100, 0));
    t.pointerMove(ev(104, 60)); // 4 px off the perpendicular through (100, 0)
    expect(t.snapGuide).not.toBeNull();
    expect(t.cursor!.x).toBeCloseTo(100, 6);
  });

  it('snaps to object corners (rank 1) before edges (rank 0) and marks exact right angles', () => {
    const t = new DrawTool(view, 'zone', 'polygon', () => {}, () => {});
    t.getSnapGeometry = () => ({
      points: [{ x: 200, y: -50 }],
      segments: [[{ x: 150, y: -50 }, { x: 250, y: -50 }]]
    });
    t.pointerMove(ev(204, 52)); // near corner and edge → corner wins
    expect(t.snapKind).toBe('point');
    expect(t.cursor).toEqual({ x: 200, y: -50 });
    t.pointerMove(ev(170, 55)); // only the edge is within 10 px
    expect(t.snapKind).toBe('line');
    expect(t.cursor!.y).toBeCloseTo(-50, 6);
    // right angle: last segment along +x, snap to the perpendicular guide
    const r = new DrawTool(view, 'zone', 'polygon', () => {}, () => {});
    r.click(ev(0, 0));
    r.click(ev(100, 0));
    r.pointerMove(ev(103, -60));
    expect(r.rightAngle).toBe(true);
  });
});


describe('alignment chosen before drawing', () => {
  it('uses the preset alignment and reports arrow-key changes', () => {
    let result: DrawResult | null = null;
    const seen: string[] = [];
    const t = new DrawTool(view, 'building', 'polyline', () => {}, (r) => (result = r));
    t.onAlignmentChange = (a) => seen.push(a);
    t.setAlignment('left');
    t.click(ev(0, 0));
    t.click(ev(40, 0));
    t.keydown({ key: 'ArrowRight' } as KeyboardEvent);
    expect(seen).toEqual(['right']);
    t.setAlignment('left');
    t.keydown({ key: 'Enter' } as KeyboardEvent); // → height phase
    t.keydown({ key: 'Enter' } as KeyboardEvent); // confirm
    expect(result).toMatchObject({ kind: 'building', mode: 'polyline', alignment: 'left' });
  });
});

describe('line building closed on its first vertex', () => {
  it('returns a closed ring', () => {
    let result: DrawResult | null = null;
    const t = new DrawTool(view, 'building', 'polyline', () => {}, (r) => (result = r));
    t.click(ev(0, 0));
    t.click(ev(60, 0));
    t.click(ev(60, 40));
    t.pointerMove(ev(2, 1));
    expect(t.hoverClosing).toBe(true);
    t.click(ev(2, 1) as MouseEvent);
    t.keydown({ key: 'Enter' } as KeyboardEvent);
    expect(result).toMatchObject({ kind: 'building', mode: 'polyline' });
    const pts = (result as any).points;
    expect(pts.length).toBe(4);
    expect(pts[3]).toEqual(pts[0]);
  });
});
