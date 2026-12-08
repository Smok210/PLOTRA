import { describe, expect, it } from 'vitest';
import type { Point2, Roof } from '../types';
import { polylineToPolygon } from '../util/geo';
import { roofCaps, roofTriangles } from './roofs';

const W = 13;
const SHAPES: Record<string, Point2[]> = {
  bar: [{ x: 0, y: 0 }, { x: 40, y: 0 }],
  angle: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 35 }],
  // U with oblique corners, like the generated perimeter blocks
  u: [{ x: -27.3, y: 16.4 }, { x: 0.8, y: -32.7 }, { x: 27.3, y: -13.7 }, { x: -5.9, y: 32.7 }],
  ring: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }, { x: 0, y: 40 }, { x: 0, y: 0 }]
};
const ROOFS: Record<string, Roof> = {
  gable: { type: 'gable', angle: 42, rotated: false },
  truncated: { type: 'truncatedGable', angle: 42, capHeight: 3, rotated: false },
  monopitch: { type: 'monopitch', angle: 10, flipped: false },
  monopitchFlipped: { type: 'monopitch', angle: 10, flipped: true },
  gableAcross: { type: 'gable', angle: 42, rotated: true },
  truncatedAcross: { type: 'truncatedGable', angle: 42, capHeight: 3, rotated: true }
};

type T = [number[], number[], number[]];
const tris = (t: number[]): T[] => {
  const out: T[] = [];
  for (let i = 0; i < t.length; i += 9) out.push([t.slice(i, i + 3), t.slice(i + 3, i + 6), t.slice(i + 6, i + 9)]);
  return out;
};
const key = (p: number[]) => p.map((c) => (Math.round(c * 1e4) / 1e4 || 0).toFixed(4)).join(',');
const normalZ = ([a, b, c]: T) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function distToSegment(p: Point2, a: Point2, b: Point2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
const distToOutline = (p: Point2, poly: Point2[]) => Math.min(...poly.map((a, i) => distToSegment(p, a, poly[(i + 1) % poly.length])));
function inside(p: Point2, poly: Point2[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** outlines of the strip: one polygon, a ring has an outer and a courtyard outline */
function outlines(pts: Point2[]): Point2[][] {
  const poly = polylineToPolygon(pts, W, 'center');
  if (!(pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05)) return [poly];
  const area = (q: Point2[]) => Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0));
  // outer outline first
  return [poly.slice(0, pts.length), poly.slice(pts.length)].sort((a, b) => area(b) - area(a));
}
/** highest roof surface above (x, y), or null where the roof does not cover the point */
function heightAt(ts: T[], p: Point2): number | null {
  let best: number | null = null;
  for (const [a, b, c] of ts) {
    const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(den) < 1e-9) continue;
    const l1 = ((b[1] - c[1]) * (p.x - c[0]) + (c[0] - b[0]) * (p.y - c[1])) / den;
    const l2 = ((c[1] - a[1]) * (p.x - c[0]) + (a[0] - c[0]) * (p.y - c[1])) / den;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const z = l1 * a[2] + l2 * b[2] + l3 * c[2];
    if (best === null || z > best) best = z;
  }
  return best;
}

describe('roof geometry', () => {
  for (const [sn, pts] of Object.entries(SHAPES)) {
    for (const [rn, roof] of Object.entries(ROOFS)) {
      it(`${rn} roof on ${sn}: closed, on the eaves, covers the whole body`, () => {
        const t = roofTriangles(pts, W, roof);
        expect(t).not.toBeNull();
        const ts = tris(t!);
        const outs = outlines(pts);
        const edges = new Map<string, { n: number; a: number[]; b: number[] }>();
        for (const tr of ts) {
          for (let k = 0; k < 3; k++) {
            const a = tr[k];
            const b = tr[(k + 1) % 3];
            const id = [key(a), key(b)].sort().join('|');
            const e = edges.get(id) ?? { n: 0, a, b };
            e.n++;
            edges.set(id, e);
          }
          for (const p of tr) expect(p[2]).toBeGreaterThanOrEqual(-1e-9);
          // nothing overhangs the facades
          for (const p of tr) {
            const q = { x: p[0], y: p[1] };
            const within = outs.length === 2 ? inside(q, outs[0]) && !inside(q, outs[1]) : inside(q, outs[0]);
            expect(within || Math.min(...outs.map((o) => distToOutline(q, o))) < 1e-6).toBe(true);
          }
        }
        // watertight: every edge joins two faces – open is only the underside, i.e. edges lying at eaves height
        for (const e of edges.values()) {
          if (e.n === 2) continue;
          expect(e.n).toBe(1);
          expect(Math.abs(e.a[2]) + Math.abs(e.b[2])).toBeLessThan(1e-9);
        }
        // the eaves follow the facade outline: every outline corner is a roof vertex at eaves height
        const eaves = new Set(ts.flat().filter((p) => Math.abs(p[2]) < 1e-9).map((p) => key([p[0], p[1]])));
        for (const o of outs) for (const c of o) expect(eaves.has(key([c.x, c.y]))).toBe(true);
        // covered everywhere: sample the strip along and across
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const l = Math.hypot(b.x - a.x, b.y - a.y);
          const d = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
          for (const f of [0.02, 0.2, 0.5, 0.8, 0.98]) {
            for (const u of [-0.45, -0.2, 0, 0.3, 0.45]) {
              const p = { x: a.x + d.x * l * f - d.y * W * u, y: a.y + d.y * l * f + d.x * W * u };
              if (!(outs.length === 2 ? inside(p, outs[0]) && !inside(p, outs[1]) : inside(p, outs[0]))) continue;
              expect(heightAt(ts, p), `${f}/${u} of segment ${i}`).not.toBeNull();
            }
          }
        }
      });
    }
  }

  it('ridge and cap follow pitch and cap height', () => {
    const maxZ = (r: Roof, pts = SHAPES.u) => Math.max(...tris(roofTriangles(pts, W, r)!).flat().map((p) => p[2]));
    const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);
    expect(maxZ({ type: 'gable', angle: 42, rotated: false })).toBeCloseTo((W / 2) * tan(42), 6);
    expect(maxZ({ type: 'gable', angle: 25, rotated: false })).toBeCloseTo((W / 2) * tan(25), 6);
    expect(maxZ({ type: 'truncatedGable', angle: 42, capHeight: 3, rotated: false })).toBeCloseTo(3, 6);
    expect(maxZ({ type: 'truncatedGable', angle: 42, capHeight: 4.5, rotated: false })).toBeCloseTo(4.5, 6);
    // cap above the ridge: plain gable
    expect(maxZ({ type: 'truncatedGable', angle: 42, capHeight: 10, rotated: false })).toBeCloseTo((W / 2) * tan(42), 6);
    expect(maxZ({ type: 'monopitch', angle: 10, flipped: false })).toBeCloseTo(W * tan(10), 6);
    // ridge across: the profile spans the section length
    expect(maxZ({ type: 'gable', angle: 30, rotated: true }, SHAPES.bar)).toBeCloseTo(20 * tan(30), 6);
    expect(maxZ({ type: 'truncatedGable', angle: 30, capHeight: 2, rotated: true }, SHAPES.bar)).toBeCloseTo(2, 6);
  });

  it('ridge runs along the centreline, through the corners', () => {
    const ts = tris(roofTriangles(SHAPES.u, W, ROOFS.gable)!);
    const h = (W / 2) * Math.tan((42 * Math.PI) / 180);
    for (const c of SHAPES.u) expect(heightAt(ts, c)).toBeCloseTo(h, 6);
    // monopitch: low on the right facade, high on the left one – flipped the other way round
    const mono = tris(roofTriangles(SHAPES.bar, W, ROOFS.monopitch)!);
    expect(heightAt(mono, { x: 20, y: 6.4 })!).toBeGreaterThan(heightAt(mono, { x: 20, y: -6.4 })! + 2);
    const flipped = tris(roofTriangles(SHAPES.bar, W, ROOFS.monopitchFlipped)!);
    expect(heightAt(flipped, { x: 20, y: -6.4 })!).toBeGreaterThan(heightAt(flipped, { x: 20, y: 6.4 })! + 2);
  });

  it('roof faces look outwards (upwards)', () => {
    for (const roof of Object.values(ROOFS)) {
      for (const tr of tris(roofTriangles(SHAPES.u, W, roof)!)) {
        const vertical = Math.abs(normalZ(tr)) < 1e-6;
        if (!vertical) expect(normalZ(tr)).toBeGreaterThan(0);
      }
    }
  });

  it('flat roof has no geometry', () => {
    expect(roofTriangles(SHAPES.u, W, { type: 'flat' })).toBeNull();
    expect(roofTriangles(SHAPES.u, W, undefined)).toBeNull();
  });

  it('gable walls only where the roof does not run on', () => {
    const roof = ROOFS.gable;
    const blocks = [
      { centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], roof, top: 12 },
      { centerline: [{ x: 20, y: 0 }, { x: 40, y: 0 }], roof, top: 12 },
      { centerline: [{ x: 40, y: 0 }, { x: 60, y: 0 }], roof, top: 18 },
      { centerline: [{ x: 60, y: 0 }, { x: 80, y: 0 }], roof: ROOFS.truncated, top: 18 }
    ];
    expect(roofCaps(blocks)).toEqual([
      { start: true, end: false },
      { start: false, end: true },
      { start: true, end: true },
      { start: true, end: true }
    ]);
    // sections of one run without gable walls in between form the same closed roof as the whole run
    const a = roofTriangles(blocks[0].centerline, W, roof, true, false)!;
    const b = roofTriangles(blocks[1].centerline, W, roof, false, true)!;
    const edges = new Map<string, number>();
    for (const tr of tris([...a, ...b])) {
      for (let k = 0; k < 3; k++) {
        if (Math.abs(tr[k][2]) + Math.abs(tr[(k + 1) % 3][2]) < 1e-9) continue;
        const id = [key(tr[k]), key(tr[(k + 1) % 3])].sort().join('|');
        edges.set(id, (edges.get(id) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
  });

  it('Tiefe je Schenkel: jede Seite mit ihrer Tiefe – Traufe auf dem Gehrungsumriss, First je Seite, überall gedeckt', () => {
    const pts = SHAPES.angle;
    const ws = [12, 14];
    const tan42 = Math.tan((42 * Math.PI) / 180);
    for (const roof of [ROOFS.gable, ROOFS.truncated, ROOFS.monopitch, ROOFS.gableAcross]) {
      const t = roofTriangles(pts, ws, roof);
      expect(t).not.toBeNull();
      const ts = tris(t!);
      const out = polylineToPolygon(pts, ws, 'center');
      const eaves = new Set(ts.flat().filter((p) => Math.abs(p[2]) < 1e-9).map((p) => key([p[0], p[1]])));
      for (const c of out) expect(eaves.has(key([c.x, c.y]))).toBe(true);
      for (const p of ts.flat()) {
        const q = { x: p[0], y: p[1] };
        expect(inside(q, out) || distToOutline(q, out) < 1e-6).toBe(true);
      }
      // gedeckt über beide Schenkel mit ihrer eigenen Tiefe
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        const d = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
        for (const f of [0.1, 0.5, 0.9]) for (const u of [-0.45, 0, 0.45]) {
          const p = { x: a.x + d.x * l * f - d.y * ws[i] * u, y: a.y + d.y * l * f + d.x * ws[i] * u };
          if (inside(p, out)) expect(heightAt(ts, p)).not.toBeNull();
        }
      }
    }
    // Satteldach: First je Schenkel auf halber eigener Tiefe × tan α
    const ts = tris(roofTriangles(pts, ws, ROOFS.gable)!);
    expect(heightAt(ts, { x: 20, y: 0 })).toBeCloseTo(6 * tan42, 6);
    expect(heightAt(ts, { x: 40, y: 20 })).toBeCloseTo(7 * tan42, 6);
    // einheitliche Liste = eine Tiefe
    expect(roofTriangles(pts, [13, 13], ROOFS.gable)).toEqual(roofTriangles(pts, 13, ROOFS.gable));
  });

  it('Tiefe je Schenkel im Ring: Traufe auf Außen- und Hofumriss jeder Seite', () => {
    const pts = SHAPES.ring;
    const ws = [14, 13, 12, 13];
    const ts = tris(roofTriangles(pts, ws, ROOFS.gable)!);
    const poly = polylineToPolygon(pts, ws, 'center');
    const eaves = new Set(ts.flat().filter((p) => Math.abs(p[2]) < 1e-9).map((p) => key([p[0], p[1]])));
    for (const c of poly) expect(eaves.has(key([c.x, c.y]))).toBe(true);
    // Südfassade 7 m vor der Mittellinie, Nordfassade 6 m
    expect(Math.min(...ts.flat().map((p) => p[1]))).toBeCloseTo(-7, 6);
    expect(Math.max(...ts.flat().map((p) => p[1]))).toBeCloseTo(46, 6);
  });
});

describe('roof shapes from the roof chart', () => {
  const line: Point2[] = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
  const types: Roof['type'][] = ['hip', 'halfHip', 'pyramid', 'footHip', 'aframe', 'mansard', 'mansardHip', 'barrel', 'butterfly', 'splitMonopitch', 'sawtooth', 'parallel'];
  for (const type of types) {
    it(`${type}: closed roof triangles above the eaves`, async () => {
      const { defaultRoof } = await import('./roofs');
      const t = roofTriangles(line, 12, defaultRoof(type))!;
      expect(t, type).not.toBeNull();
      expect(t.length % 9).toBe(0);
      for (let i = 2; i < t.length; i += 3) expect(t[i]).toBeGreaterThanOrEqual(-1e-9);
    });
  }
  it('hip ends pull the ridge inwards, gables keep it at the end', async () => {
    const { defaultRoof } = await import('./roofs');
    const ridgeMinX = (r: Roof) => {
      const t = roofTriangles(line, 12, r)!;
      const top = Math.max(...t.filter((_, i) => i % 3 === 2));
      let mn = Infinity;
      for (let i = 0; i < t.length; i += 3) if (t[i + 2] > top - 1e-6) mn = Math.min(mn, t[i]);
      return mn;
    };
    expect(ridgeMinX(defaultRoof('gable'))).toBeCloseTo(0);
    expect(ridgeMinX(defaultRoof('hip'))).toBeCloseTo(6);
    expect(ridgeMinX(defaultRoof('pyramid'))).toBeCloseTo(10);
  });
});
