/**
 * Verbund (Dok. 69 §8, Nutzer 30.11.2026): Stößt ein Riegel an die Hoffassade eines Rings („8“), ist diese Strecke verdeckt. Jede
 * Wohnung, die dort Fassade verliert, muss über die freie Fassade belichtet bleiben – Fassade in der Innenecke (bis 4 m neben dem
 * Anschluss) zählt nicht.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { offsetPolyline } from '../src/geometry.js';

type V = { x: number; y: number };
const sub = (a: V, b: V) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y);
/** Länge, auf der die Strecke p–q auf der Strecke a–b liegt (kollinear ± tol) */
function overlap(p: V, q: V, a: V, b: V, tol = 0.6): number {
  const L = len(sub(b, a));
  if (L < 1e-6) return 0;
  const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -d.y, y: d.x };
  if (Math.abs(dot(sub(p, a), n)) > tol || Math.abs(dot(sub(q, a), n)) > tol) return 0;
  const s0 = Math.min(dot(sub(p, a), d), dot(sub(q, a), d));
  const s1 = Math.max(dot(sub(p, a), d), dot(sub(q, a), d));
  return Math.max(0, Math.min(s1, L) - Math.max(s0, 0));
}

/** je Wohnung: freie und verdeckte Fassadenlänge (verdeckt = Anschluss ± 4 m Innenecke) */
function lightOf(b: any, w: number) {
  const pts = b.footprint.points;
  const segs: [V, V][] = [];
  for (const f of [offsetPolyline(pts, w / 2), offsetPolyline(pts, -w / 2)]) for (let i = 0; i + 1 < f.length; i++) segs.push([f[i]!, f[i + 1]!]);
  const dark: [V, V][] = (b.footprint.covered ?? []).map((c: { a: V; b: V }) => {
    const L = len(sub(c.b, c.a));
    const d = { x: (c.b.x - c.a.x) / L, y: (c.b.y - c.a.y) / L };
    return [{ x: c.a.x - d.x * 4, y: c.a.y - d.y * 4 }, { x: c.b.x + d.x * 4, y: c.b.y + d.y * 4 }];
  });
  const out: { type: string; free: number; covered: number }[] = [];
  for (const bl of b.detailing.blocks)
    for (const f of bl.teilung?.fields ?? []) {
      let free = 0;
      let covd = 0;
      for (const rect of f.rects)
        for (let i = 0; i < rect.length; i++) {
          const p = rect[i];
          const q = rect[(i + 1) % rect.length];
          let onF = 0;
          for (const [a, bb] of segs) onF += overlap(p, q, a, bb);
          let onC = 0;
          for (const [a, bb] of dark) onC += overlap(p, q, a, bb);
          free += Math.max(0, onF - onC);
          covd += Math.min(onF, onC);
        }
      out.push({ type: f.unitType, free, covered: covd });
    }
  return out;
}

describe('Wohnungen am Knoten Ring/Mittelriegel', () => {
  it('jede Wohnung an der verdeckten Strecke behält mindestens 4,5 m freie Fassade', () => {
    const footprint = {
      type: 'polyline',
      points: [{ x: -32.642, y: 25.732 }, { x: 48.082, y: 26.91 }, { x: 49.793, y: -38.103 }, { x: -32.591, y: -40.272 }, { x: -32.642, y: 25.732 }],
      width: 12,
      alignment: 'center',
      covered: [{ a: { x: -1.104, y: 20.192 }, b: { x: 10.894, y: 20.367 } }, { a: { x: 11.577, y: -33.107 }, b: { x: -0.419, y: -33.423 } }]
    };
    const ring = {
      id: 'o',
      type: 'building',
      footprint,
      transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
      detailing: { type: 'basic', floors: [4, 3, 3, 3].map((h, i) => ({ height: h, functionId: i ? 'apartments' : 'commercial' })), niaToGfaRatio: 0.8 },
      properties: { complexId: 'o' }
    };
    const r = regenerateBuilding({ projectId: 'p', building: ring as any, blockPlanGenerationParamsList: [], userProjectDefaults: {} as any, options: { changedParameter: 'reference_line', editedFootprint: footprint } } as any);
    const b: any = r.plotraObjects.find((o: any) => o.type === 'building');
    const atKnot = lightOf(b, 12).filter((u) => u.covered > 0.3);
    expect(atKnot.length).toBeGreaterThan(0);
    for (const u of atKnot) expect(u.free).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Riegel mit Fugen an beiden Enden (Mittelriegel der „8“)', () => {
  it('die Endwohnungen reichen mit mindestens 4,5 m Fassade über die Innenecke hinaus', () => {
    const fp = { type: 'polyline', points: [{ x: 0, y: 26.5 }, { x: 0, y: -27 }], width: 12, alignment: 'center', joints: { start: 0, end: 0 } };
    const bar = { id: 'm', type: 'building', footprint: fp, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, detailing: { type: 'basic', floors: [4, 3, 3, 3].map((h, i) => ({ height: h, functionId: i ? 'apartments' : 'commercial' })), niaToGfaRatio: 0.8 }, properties: { complexId: 'o' } };
    const r = regenerateBuilding({ projectId: 'p', building: bar as any, blockPlanGenerationParamsList: [], userProjectDefaults: {} as any, options: { changedParameter: 'reference_line', editedFootprint: fp } } as any);
    const b: any = r.plotraObjects.find((o: any) => o.type === 'building');
    const ends: number[] = [];
    for (const bl of b.detailing.blocks)
      for (const f of bl.teilung?.fields ?? []) {
        const ys = f.rects.flat().map((p: V) => p.y);
        if (Math.max(...ys) < 26.5 - 4 && Math.min(...ys) > -27 + 4) continue; // nicht an einer Fuge
        let free = 0;
        for (const rect of f.rects)
          for (let i = 0; i < rect.length; i++) {
            const p = rect[i];
            const q = rect[(i + 1) % rect.length];
            if (Math.abs(Math.abs(p.x) - 6) > 0.6 || Math.abs(Math.abs(q.x) - 6) > 0.6) continue;
            free += Math.max(0, Math.min(Math.max(p.y, q.y), 26.5 - 4) - Math.max(Math.min(p.y, q.y), -27 + 4));
          }
        ends.push(free);
      }
    expect(ends.length).toBeGreaterThan(0);
    for (const f of ends) expect(f).toBeGreaterThanOrEqual(4.5);
  });
});
