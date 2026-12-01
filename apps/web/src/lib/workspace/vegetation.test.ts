import { describe, expect, it } from 'vitest';
import type { ParkObject, PlotraObject, TreeObject, TreeRowObject } from '../types';
import { parkTrees, pointsAlong, rowTrees, scenarioTrees, vegetationObstacles } from './vegetation';
import { replaceZoneObjects } from './variantHistory';
import { createFromDraw } from './factory';

const park = (w = 60, h = 40, props: Partial<ParkObject['properties']> = {}): ParkObject => ({
  id: 'p1',
  type: 'park',
  footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: true, name: 'Park 1', treeSpacing: 8, treeHeight: 10, heightVariation: 0.2, edgeDistance: 2, seed: 1, ...props }
});
const box = (id: string, x: number, y: number, s = 12): PlotraObject =>
  ({
    id,
    type: 'building',
    footprint: { type: 'polygon', polygon: [{ x: -s / 2, y: -s / 2 }, { x: s / 2, y: -s / 2 }, { x: s / 2, y: s / 2 }, { x: -s / 2, y: s / 2 }] },
    transformation: { position: { x, y }, rotation: 0 },
    detailing: { type: 'basic', floors: [{ height: 3, functionId: 'apartments' }] },
    properties: { isLocked: false, isVisible: true }
  }) as unknown as PlotraObject;

describe('Baumreihe', () => {
  it('setzt je einen Baum an Anfang und Ende und verteilt gleichmäßig', () => {
    const pts = pointsAlong([{ x: 0, y: 0 }, { x: 42, y: 0 }], 8);
    expect(pts.length).toBe(6); // 42 / 8 ≈ 5 Abstände à 8,4 m
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[5].x).toBeCloseTo(42);
    expect(pts[1].x).toBeCloseTo(8.4);
  });
  it('misst über Knicke abgewickelt', () => {
    const pts = pointsAlong([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 5);
    expect(pts.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10]]);
  });
  it('rowTrees nutzt Abstand und Höhe der Reihe', () => {
    const row: TreeRowObject = {
      id: 'r1',
      type: 'treeRow',
      footprint: { type: 'polyline', points: [{ x: -20, y: 0 }, { x: 20, y: 0 }], width: 5, alignment: 'center' },
      transformation: { position: { x: 100, y: 50 }, rotation: 0 },
      properties: { isLocked: false, isVisible: true, name: 'Baumreihe 1', treeSpacing: 10, treeHeight: 12 }
    };
    const t = rowTrees(row);
    expect(t.length).toBe(5);
    expect(t[0].pos).toEqual({ x: 80, y: 50 });
    expect(t.every((x) => x.h === 12 && x.id === 'r1')).toBe(true);
  });
});

describe('Park', () => {
  it('verteilt Bäume in der Fläche mit Randabstand', () => {
    const t = parkTrees(park(), []);
    // 2.400 m² bei 8 m Dreiecksraster (≈ 55 m² je Baum) abzüglich Randstreifen
    expect(t.length).toBeGreaterThan(20);
    expect(t.length).toBeLessThan(50);
    for (const x of t) {
      expect(x.pos.x).toBeGreaterThanOrEqual(2);
      expect(x.pos.x).toBeLessThanOrEqual(58);
      expect(x.pos.y).toBeGreaterThanOrEqual(2);
      expect(x.pos.y).toBeLessThanOrEqual(38);
    }
  });
  it('ist reproduzierbar und ändert sich mit der Zufallszahl', () => {
    const a = parkTrees(park(), []).map((x) => x.pos);
    expect(parkTrees(park(), []).map((x) => x.pos)).toEqual(a);
    expect(parkTrees(park(60, 40, { seed: 2 }), []).map((x) => x.pos)).not.toEqual(a);
  });
  it('weicht Gebäuden aus (halbe Krone + 1 m)', () => {
    const objs = [park(), box('b1', 30, 20)];
    const t = parkTrees(objs[0] as ParkObject, vegetationObstacles(objs));
    for (const x of t) {
      const inside = Math.abs(x.pos.x - 30) < 6 + x.crown / 2 + 1 - 1e-6 && Math.abs(x.pos.y - 20) < 6 + x.crown / 2 + 1 - 1e-6;
      // Abstand zur Box-Kante; Ecken sind runder als die Box, daher nur die Kernzone prüfen
      if (Math.abs(x.pos.x - 30) < 6 || Math.abs(x.pos.y - 20) < 6) expect(inside).toBe(false);
    }
    expect(t.length).toBeLessThan(parkTrees(park(), []).length);
  });
  it('verschiebt man ein Gebäude, bleiben die Bäume fern davon stehen', () => {
    const before = parkTrees(park(120, 40), vegetationObstacles([box('b1', 20, 20)]));
    const after = parkTrees(park(120, 40), vegetationObstacles([box('b1', 30, 20)]));
    const far = (p: { x: number }) => p.x > 60;
    const key = (t: { pos: { x: number; y: number } }) => `${t.pos.x.toFixed(3)},${t.pos.y.toFixed(3)}`;
    expect(after.filter((t) => far(t.pos)).map(key)).toEqual(before.filter((t) => far(t.pos)).map(key));
  });
  it('Abstand 0 = Rasen ohne Bäume', () => {
    expect(parkTrees(park(60, 40, { treeSpacing: 0 }), [])).toEqual([]);
  });
});

describe('Einzelbaum', () => {
  it('createFromDraw setzt einen gepflanzten Baum mit Höhe und Krone', () => {
    const t = createFromDraw({ kind: 'point', point: { x: 3.14159, y: 2 } }, 'tree', []) as TreeObject;
    expect(t.type).toBe('tree');
    expect(t.properties.planted).toBe(true);
    expect(t.transformation.position).toEqual({ x: 3.142, y: 2 });
    expect(scenarioTrees([t])[0].h).toBe(t.properties.treeHeight);
  });
  it('bleibt beim erneuten Generieren stehen, Generator-Bäume werden ersetzt', () => {
    const zone = [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }];
    const planted = createFromDraw({ kind: 'point', point: { x: 1, y: 1 } }, 'tree', []);
    const generated = { id: 'g', type: 'tree', transformation: { position: { x: 2, y: 2 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } } as PlotraObject;
    const next = replaceZoneObjects([planted, generated], [], zone);
    expect(next.map((o) => o.id)).toEqual([planted.id]);
  });
  it('gezeichneter Parkplatz bleibt beim Generieren stehen, generierter wird ersetzt', () => {
    const zone = [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }];
    const drawn = createFromDraw({ kind: 'zone', polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }, { x: 0, y: 15 }] }, 'parking', []);
    expect(drawn.properties).toMatchObject({ type: 'ground-parking', drawn: true });
    const generated = { ...drawn, id: 'g', properties: { ...drawn.properties, drawn: undefined, name: 'Surface parking' } } as PlotraObject;
    expect(replaceZoneObjects([drawn, generated], [], zone).map((o) => o.id)).toEqual([drawn.id]);
  });
});
