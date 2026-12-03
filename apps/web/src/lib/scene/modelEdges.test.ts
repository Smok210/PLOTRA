import { describe, expect, it } from 'vitest';
import { featureEdges } from './modelEdges';

type P = [number, number, number];
const tri = (a: P, b: P, c: P) => [...a, ...b, ...c];
const segs = (f: Float32Array) => {
  const out: string[] = [];
  for (let i = 0; i < f.length; i += 6) {
    const a = [f[i], f[i + 1], f[i + 2]].map((v) => +v!.toFixed(3)).join(',');
    const b = [f[i + 3], f[i + 4], f[i + 5]].map((v) => +v!.toFixed(3)).join(',');
    out.push(a < b ? `${a}>${b}` : `${b}>${a}`);
  }
  return out.sort();
};

describe('Kanten importierter Modelle', () => {
  it('Quadrat aus zwei Dreiecken: nur die vier Ränder, keine Diagonale', () => {
    const t = [...tri([0, 0, 0], [1, 0, 0], [1, 0, 1]), ...tri([0, 0, 0], [1, 0, 1], [0, 0, 1])];
    expect(segs(featureEdges(t))).toHaveLength(4);
  });

  it('Fächer mit T-Stoß (lange Kante an zwei kurzen): keine inneren Linien', () => {
    // Rechteck 0..2 × 0..1 in der Ebene y = 0: links ein großes Dreieck mit der Kante (1,0)-(1,1), rechts zwei Dreiecke, deren
    // Punkt (1,0.5) auf dieser Kante liegt (T-Stoß), plus der Rest
    const t = [
      ...tri([0, 0, 0], [1, 0, 0], [1, 0, 1]),
      ...tri([0, 0, 0], [1, 0, 1], [0, 0, 1]),
      ...tri([1, 0, 0], [2, 0, 0], [1, 0, 0.5]),
      ...tri([1, 0, 0.5], [2, 0, 0], [2, 0, 1]),
      ...tri([1, 0, 0.5], [2, 0, 1], [1, 0, 1])
    ];
    const s = segs(featureEdges(t));
    // nur Außenrand: unten 2 Stücke, oben 2 Stücke, links, rechts
    expect(s).toEqual(['0,0,0>0,0,1', '0,0,0>1,0,0', '0,0,1>1,0,1', '1,0,0>2,0,0', '1,0,1>2,0,1', '2,0,0>2,0,1'].sort());
  });

  it('Würfelkante bleibt (90° Knick)', () => {
    const t = [...tri([0, 0, 0], [1, 0, 0], [1, 1, 0]), ...tri([0, 0, 0], [1, 0, 0], [1, 0, 1])];
    expect(segs(featureEdges(t))).toContain('0,0,0>1,0,0');
  });

  it('leichte Rundung (unter 20°) ohne Kante, starker Knick mit', () => {
    const flat = [...tri([0, 0, 0], [1, 0, 0], [1, 0.1, 1]), ...tri([0, 0, 0], [1, 0.1, 1], [0, 0, 1])];
    expect(segs(featureEdges(flat))).not.toContain('0,0,0>1,0.1,1');
  });
});
