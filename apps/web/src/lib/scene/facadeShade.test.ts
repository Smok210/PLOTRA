import { describe, expect, it } from 'vitest';
import { castShadows, clipRect, hull, matPattern, revealShadow, type V2 } from './facadeShade';

const area = (r: V2[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const bbox = (r: V2[]) => ({ x0: Math.min(...r.map((p) => p[0])), x1: Math.max(...r.map((p) => p[0])), z0: Math.min(...r.map((p) => p[1])), z1: Math.max(...r.map((p) => p[1])) });

describe('Schattenkonstruktion 45°', () => {
  it('Hülle und Zuschnitt', () => {
    expect(area(hull([[0, 0], [2, 0], [2, 1], [0, 1], [1, 0.5]]))).toBeCloseTo(2, 6);
    expect(area(clipRect([[-1, -1], [3, -1], [3, 3], [-1, 3]], 0, 2, 0, 1))).toBeCloseTo(2, 6);
    expect(clipRect([[5, 5], [6, 5], [6, 6]], 0, 1, 0, 1)).toEqual([]);
  });

  it('Balkonplatte 1,5 m tief: Schatten 1,5 m nach rechts und unten, nur auf der Wand dahinter', () => {
    // Platte x 2…5, Oberkante z 6, 22 cm stark, von der Wand (Tiefe 0) bis 1,5 m davor
    const pts = [[2, 5.78, 0], [5, 5.78, 0], [2, 6, 0], [5, 6, 0], [2, 5.78, 1.5], [5, 5.78, 1.5], [2, 6, 1.5], [5, 6, 1.5]] as [number, number, number][];
    const wall = { x0: 0, x1: 20, z0: 0, z1: 9, depth: 0 };
    const sh = castShadows([{ pts }], [wall, { x0: 0, x1: 20, z0: 0, z1: 9, depth: 2 }]);
    expect(sh.length).toBe(1); // die Fläche vor der Platte (Tiefe 2) bekommt nichts
    const b = bbox(sh[0]!.ring);
    expect(b.x0).toBeCloseTo(2, 6);
    expect(b.x1).toBeCloseTo(6.5, 6);
    expect(b.z0).toBeCloseTo(5.78 - 1.5, 6);
    expect(b.z1).toBeCloseTo(6, 6);
  });

  it('Glasgeländer wirft hellen Schatten; Werfer hinter der Wand wirft keinen', () => {
    const rail = { pts: [[0, 3, 1], [0, 4, 1], [2, 3, 1], [2, 4, 1]] as [number, number, number][], light: true };
    const behind = { pts: [[0, 3, -1], [2, 4, -1]] as [number, number, number][] };
    const sh = castShadows([rail, behind], [{ x0: -5, x1: 10, z0: 0, z1: 10, depth: 0 }]);
    expect(sh.length).toBe(1);
    expect(sh[0]!.light).toBe(true);
    expect(bbox(sh[0]!.ring)).toEqual({ x0: 1, x1: 3, z0: 2, z1: 3 });
  });

  it('Laibungsschatten: oben und links, so tief wie die Laibung', () => {
    const r = revealShadow(0, 1.2, 0.9, 2.2, 0.2)!;
    expect(area(r)).toBeCloseTo(1.2 * 1.3 - 1.0 * 1.1, 6);
  });

  it('Fugenbild: Klinker, Schalung; Putz glatt; kleine Maßstäbe fassen zusammen', () => {
    expect(matPattern('plaster_white', 20)).toBeNull();
    const fine = matPattern('brick_red', 60)!, coarse = matPattern('brick_red', 10)!;
    expect(fine.h).toBeLessThan(coarse.h);
    expect(coarse.h * 10 / 2).toBeGreaterThanOrEqual(3.2);
    expect(matPattern('concrete', 20)!.dots!.length).toBe(4);
    expect(matPattern('timber', 20)!.lines.length).toBe(1);
  });
});
