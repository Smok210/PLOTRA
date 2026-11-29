// Schiefe Ecke in Stufe 3 (Nutzer 29.11.2026: Eckwohnungen mit verzerrten Räumen ließen sich nicht anpassen, hinter der Zeichnung lag
// die rechtwinklige Struktur). Ab DTO 57 liegt das Bauteilmodell auch in Stufe 3 im Gebäuderahmen; ältere Stufe-3-Pläne mit Modell im
// rechtwinkligen Rahmen nimmt der Editor nicht mehr an.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps } from './planEdit';
import { graphMismatches } from './planGraphOps';
import { drawFromModel } from './planModelDraw';
import { wallChain, wallMoveRange } from './planWall';
import { fpModelToBuilding, parseFpModel, type FpVariant } from './floorPlanDto';
import { planEditor, rectifiedBase } from './planEditor.svelte';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;

describe('Stufe 3 im Gebäuderahmen', () => {
  const v = load('planModel-stufe3');
  const part = parseFpModel(v)![0]!;

  it('Modell im Gebäuderahmen: Wände decken die Raumpolygone der Variante, Graph gibt alle Räume wieder', () => {
    expect((v as { skewStage?: number }).skewStage).toBe(3);
    expect(part.skew?.rectified).toBe(false);
    expect(rectifiedBase(v)).toBe(false);
    expect(graphMismatches(part, v.units).filter((m) => m.why !== 'area')).toEqual([]);
    expect(drawFromModel(v)).not.toBeNull();
    // die Eckpunkte der Raumpolygone liegen auf Wandflächen des Modells (keine rechtwinklige Struktur dahinter)
    const segs = part.walls.filter((w) => w.thickness > 0).map((w) => ({ a: fpModelToBuilding(part.frame, w.a), b: fpModelToBuilding(part.frame, w.b), h: w.thickness / 2 }));
    const dist = (q: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number => {
      const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / l2)) : 0;
      return Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t);
    };
    let far = 0, all = 0;
    for (const u of v.units) for (const r of u.rooms) for (const q of r.polygon) {
      all++;
      if (Math.min(...segs.map((s) => Math.abs(dist(q, s.a, s.b) - s.h))) > 0.05) far++;
    }
    expect(far / all).toBeLessThan(0.1);
  });

  it('Wände ganz aus dem Modell (die geknickten Stücke des Generators entfallen), höchstens 25 cm neben der Zeichnung', () => {
    const pm = drawFromModel(v)!;
    expect(pm.extraWalls.filter((d) => d.e).length).toBe(0);
    const drawn = v.drawing!.filter((d) => d.k === 'poly' && d.s.startsWith('wall')).map((d) => d.p);
    const edge = (q: { x: number; y: number }, r: readonly { x: number; y: number }[]): number => {
      let inside = false, best = Infinity;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const a = r[i]!, b = r[j]!;
        if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
        const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / l2)) : 0;
        best = Math.min(best, Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t));
      }
      return inside ? 0 : best;
    };
    let worst = 0;
    for (const w of pm.walls) {
      if (w.lining) continue;
      const c = w.ring.reduce((s, q) => ({ x: s.x + q.x / w.ring.length, y: s.y + q.y / w.ring.length }), { x: 0, y: 0 });
      worst = Math.max(worst, Math.min(...drawn.map((r) => edge(c, r))));
    }
    expect(worst).toBeLessThan(0.25);
  });

  it('jede Innenwand lässt sich verschieben (mindestens in eine Richtung), auch die schräge Dielenwand w36', () => {
    const inner = part.walls.filter((w) => w.kind === 'innen' && w.thickness > 0);
    expect(inner.length).toBeGreaterThan(5);
    for (const w of inner) {
      const moved = [0.1, -0.1].some((delta) => applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta }]).skipped === 0);
      expect(moved, w.id).toBe(true);
    }
    // die Dielenwand (Nutzer 29.11.2026: an ihr scheiterte das Verzerren): wieder eine durchlaufende Linie mit w37 (Stufe 3 knickte sie
    // um 3°) und um bis zu 4 m verschiebbar
    expect(wallChain(part, 'w36', { line: true })!.ids).toEqual(['w36', 'w37']);
    expect(wallMoveRange(part, wallChain(part, 'w36')!)[1]).toBeGreaterThan(4);
    for (const delta of [0.1, 0.5, 2]) expect(applyPlanOps(v, [{ op: 'wall.move', id: 'w36', delta }]).skipped, `w36 ${delta}`).toBe(0);
  });

  it('älterer Stufe-3-Plan (Modell rechtwinklig): keine Operation angenommen', () => {
    const old = load('planModel-stufe1'); // Modell mit skew.rectified (vor DTO 29)
    expect(rectifiedBase(old)).toBe(true);
    planEditor.begin('b-stufe3', 0, old);
    const w = parseFpModel(old)![0]!.walls.find((x) => x.thickness > 0)!;
    expect(planEditor.push('b-stufe3', 0, { op: 'wall.move', id: w.id, delta: 0.1 })).toBe(false);
    expect(planEditor.pushGroup('b-stufe3', 0, [{ op: 'wall.move', id: w.id, delta: 0.1 }, { op: 'wall.move', id: w.id, delta: 0.1 }])).toBe(false);
  });
});
