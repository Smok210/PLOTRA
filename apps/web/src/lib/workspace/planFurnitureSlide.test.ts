import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, furnitureBack, furnitureRect, placeFurniture, type PlanOp } from './planEdit';
import { snapFurnitureDrag, snapGeometry } from './planSnapBind';
import { DEFAULT_SNAP } from './planSnapSettings';
import type { FpModel, FpModelFurniture, FpModelPt, FpVariant } from './floorPlanDto';

// Möbel gleiten an ihrer Bezugswand über die ganze Raumkante: Querwände zählen nur, wenn sie neben dem Möbel stehen
// (Überdeckung in der Tiefe). Vorher hielt jede Querwand irgendwo im Grundriss, deren Band längs der Wand in die Spanne des
// Möbels fiel, es auf (Schieben nur längs der Wandachse ohne Prüfung der Tiefe).

const along = (w: { a: FpModelPt; b: FpModelPt }): FpModelPt => { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy); return [dx / l, dy / l]; };
const span = (part: FpModel, f: FpModelFurniture, pl: { t: number; offset: number; rotation: number; refWallId: string | null }, k: 0 | 1) => {
  const r = furnitureRect(part, { ...f, ...pl })!;
  return [Math.min(...r.map((p) => p[k])), Math.max(...r.map((p) => p[k]))] as const;
};

describe('Möbel gleiten an der Bezugswand (Staging, Haus 1, 1. OG, Wohnung 1)', () => {
  // Küche und Wohnen/Essen per wall.remove zusammengelegt; Küchenzeile 330 cm an der Außenwand w4 (x = 0,3, a→b nach −y),
  // wie im Bild des Nutzers 0,45 m vor der unteren Raumkante (y = 12,65) und 2,75 m vor der oberen Flucht (Badwand, y = 6,15)
  const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-kuechenzeile-gleiten.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
  const ops = fx.ops.map((o) => (o.op === 'furniture.add' && o.id === 'nfj496ak' ? { ...o, w: 3.3, t: 2.275 } : o));
  const res = applyPlanOps(fx.base, ops);
  const part = res.parts![0]!;
  const f = part.furniture.find((x) => x.id === 'nfj496ak')!;
  const w4 = part.walls.find((w) => w.id === 'w4')!;
  const e = along(w4);
  const rooms = res.variant.units.flatMap((u) => u.rooms.map((r) => r.polygon));
  const back0 = furnitureBack(part, f)!;
  const to = (d: number): FpModelPt => [back0[0] + e[0] * d, back0[1] + e[1] * d];

  it('Ausgangslage wie im Bild', () => {
    const [y0, y1] = span(part, f, f, 1);
    expect(y0).toBeCloseTo(8.9, 3);
    expect(12.65 - y1).toBeCloseTo(0.45, 3);
  });
  it('gleitet schrittweise längs der Wand (vorher blieb es stehen: Länge 0,000)', () => {
    for (const d of [0.2, 0.5, 1, 2]) {
      const pl = placeFurniture(part, f, to(d), f.rotation, { turn: true, rooms });
      expect(pl).toMatchObject({ refWallId: 'w4', snapped: true });
      expect(pl.t).toBeCloseTo(f.t + d, 3);
    }
  });
  it('rastet oben an der Badwand ein (Flucht y = 6,15) und geht nicht darüber hinaus', () => {
    for (const d of [2.7, 3, 4]) {
      const pl = placeFurniture(part, f, to(d), f.rotation, { turn: true, rooms });
      expect(pl.refWallId).toBe('w4');
      expect(span(part, f, pl, 1)[0]).toBeCloseTo(6.15, 3);
    }
  });
  it('rastet unten in der Raumecke ein', () => {
    const pl = placeFurniture(part, f, to(-0.4), f.rotation, { turn: true, rooms });
    expect(span(part, f, pl, 1)[1]).toBeCloseTo(12.65, 3);
  });
  it('Ziehen im Editor (mit Fängen) folgt dem Zeiger', () => {
    const geom = snapGeometry(part, res.variant.units);
    const r = snapFurnitureDrag({ part, f, geom, rooms, back0 }, f, to(1), f.rotation, { kinds: new Set(DEFAULT_SNAP.kinds), scale: 0.01 });
    expect(r.pl.t).toBeCloseTo(f.t + 1, 2);
    const end = snapFurnitureDrag({ part, f, geom, rooms, back0 }, f, to(2.75), f.rotation, { kinds: new Set(DEFAULT_SNAP.kinds), scale: 0.01 });
    expect(span(part, f, end.pl, 1)[0]).toBeCloseTo(6.15, 3);
  });
});

describe('Möbel gleiten über eine geteilte Bezugswand und an fernen Querwänden vorbei', () => {
  const FRAME = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };
  // Wand y = 0 in zwei Stücken (w1a, w1b), links Querwand w2 (x = 0), rechts w3 (x = 6);
  // w9 steht quer, aber weit im Raum (y 3 … 5) – darf das Möbel an der Wand nicht aufhalten
  const part: FpModel = {
    frame: FRAME,
    walls: [
      { id: 'w1a', a: [0, 0], b: [2.5, 0], thickness: 0.2, kind: 'innen', tragend: false },
      { id: 'w1b', a: [2.5, 0], b: [6, 0], thickness: 0.2, kind: 'innen', tragend: false },
      { id: 'w2', a: [0, 0], b: [0, 5], thickness: 0.2, kind: 'innen', tragend: false },
      { id: 'w3', a: [6, 0], b: [6, 5], thickness: 0.2, kind: 'innen', tragend: false },
      { id: 'w9', a: [2, 3], b: [2, 5], thickness: 0.2, kind: 'innen', tragend: false },
    ],
    doors: [], windows: [], balconies: [], rooms: [],
    furniture: [{ id: 'm1', type: 'kuechenzeile', roomId: 'r1', refWallId: 'w1b', t: 2, offset: 0.1, rotation: 0, w: 2, d: 0.6 }],
  };
  const f = part.furniture[0]!;
  it('von w1b über die Fuge auf w1a bis in die Ecke an w2', () => {
    for (const x of [3.5, 2.5, 1.8, 1.6]) {
      const pl = placeFurniture(part, f, [x, 0.1], 0, { turn: true });
      expect(pl.snapped).toBe(true);
      expect((span(part, f, pl, 0)[0] + span(part, f, pl, 0)[1]) / 2).toBeCloseTo(x, 3);
    }
    const corner = placeFurniture(part, f, [1.05, 0.1], 0, { turn: true });
    expect(span(part, f, corner, 0)[0]).toBeCloseTo(0.1, 3);
    const back = placeFurniture(part, f, [5.05, 0.1], 0, { turn: true });
    expect(span(part, f, back, 0)[1]).toBeCloseTo(5.9, 3);
  });
});
