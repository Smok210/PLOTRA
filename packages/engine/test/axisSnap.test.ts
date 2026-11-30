import { describe, expect, it } from 'vitest';
import { snapToAxes, type SnapPiece } from '../src/axisSnap.js';
import type { Building } from '../src/types.js';
import { rect, run } from './helpers.js';

const S = {};
const p = (x0: number, x1: number, y0 = -6, y1 = 6): SnapPiece => ({ strip: S, x0, x1, y0, y1 });
const any = { axis: 7.5, maxShift: 1.2, minWidth: 3, areaOk: () => true };
const fixedAt0 = { ...any, phaseOf: () => 0 };

describe('Trennwände auf das Stützenraster (Dok. 96 Stufe 2)', () => {
  it('schiebt Wände auf Achsen à 7,50 m, sonst auf Feldlinien à 3,75 m; Kernwände bleiben', () => {
    // Wohnungen 0–7,2 | 7,2–14 | Kern 14–18,5 | 18,5–26,3 | 26,3–33
    const tiles = [[p(0, 7.2)], [p(7.2, 14)], [p(18.5, 26.3)], [p(26.3, 33)]];
    const core = { strip: S, x0: 14, x1: 18.5, y0: -6, y1: 0 };
    const r = snapToAxes(tiles, [core], any);
    const walls = [r.tiles[0]![0]!.x1, r.tiles[2]![0]!.x1];
    // beide Wände liegen danach auf einem Vielfachen von 3,75 m ab derselben Phase, eine davon auf einer Achse
    const ph = r.phase.get(S)!;
    for (const w of walls) expect(Math.abs(((w - ph) / 3.75) - Math.round((w - ph) / 3.75))).toBeLessThan(1e-6);
    expect(r.onAxis).toBeGreaterThanOrEqual(1);
    // Kernwände unverändert, Nachbarn bündig
    expect(r.tiles[1]![0]!.x1).toBe(14);
    expect(r.tiles[2]![0]!.x0).toBe(18.5);
    expect(r.tiles[0]![0]!.x1).toBe(r.tiles[1]![0]!.x0);
    // feste Phase (Raster am Gebäude): 7,2 → 7,5 (Achse), 26,3 → 26,25 (Feldlinie)
    const g = snapToAxes(tiles, [core], fixedAt0);
    expect(g.tiles[0]![0]!.x1).toBeCloseTo(7.5, 6);
    expect(g.tiles[2]![0]!.x1).toBeCloseTo(26.25, 6);
    expect(g.onAxis + g.onField).toBe(2);
  });
  it('lässt eine Wand stehen, wenn eine Wohnung sonst aus ihrem Flächenband fiele oder das Ziel zu weit ist', () => {
    const tiles = [[p(0, 7.2)], [p(7.2, 20)]];
    const r = snapToAxes(tiles, [], { ...any, areaOk: (_u: number, ts: SnapPiece[], _b: SnapPiece[]) => ts.reduce((s: number, q: SnapPiece) => s + q.x1 - q.x0, 0) <= 7.2 });
    expect(r.tiles[0]![0]!.x1).toBe(7.2);
    const far = snapToAxes([[p(0, 5.6)], [p(5.6, 12)]], [], { ...any, maxShift: 0.3 });
    expect(far.moved).toBe(0);
  });
  it('Engine: Gebäude mit Gewerbe im EG – freie Trennwände der Teilung liegen auf Achsen oder Feldlinien', () => {
    let walls = 0, on = 0, moved = 0;
    for (const [w, h] of [[120, 40], [80, 60], [60, 90]] as const) {
      const r = run(rect(w, h), { setbackRules: { enabled: false } } as never);
      for (const b of r.result.plotraObjects.filter((o): o is Building => o.type === 'building' && o.detailing.type === 'detailed')) {
        if (b.detailing.type !== 'detailed') continue;
        for (const bl of b.detailing.blocks) {
          const g = (bl as { teilung?: { axisGrid?: { walls: number; onAxis: number; onField: number; moved: number } } }).teilung?.axisGrid;
          if (!g) continue;
          walls += g.walls; on += g.onAxis + g.onField; moved += g.moved;
          expect(g.onAxis + g.onField).toBeLessThanOrEqual(g.walls);
        }
      }
    }
    expect(walls).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(0);
    expect(on / walls).toBeGreaterThanOrEqual(0.6);
  });
});
