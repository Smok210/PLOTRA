/**
 * Eckkern an der Innenecke (Nutzer 12.12.2026, Demo Dresden Haus 1): ein frei gezeichneter, zweimal geknickter Baukörper bekam den
 * Treppenkern seiner Eckabschnitte an der Außenseite des Knicks, weil die Nordlage die Hofseite überstimmte. An der Ecke liegt der
 * Kern an der Innenecke – die Außenecke ist die Fassade mit zwei Richtungen und gehört den Wohnungen.
 */
import { describe, expect, it } from 'vitest';
import { createDetailedBuilding } from '../src/index.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import { isLaubengangId } from '../src/typologies.js';
import type { Building, DetailedDetailing, Point2 } from '../src/types.js';

const DIST = { targetDistribution: [{ name: 'Studio', percentage: 10 }, { name: '1-bed', percentage: 30 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] } as never;

function create(points: Point2[], rotation = 0): Building {
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points, width: 12, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation },
    buildingSpecification: { targetUnitDistribution: DIST, blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: true, endIsGable: true, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: false },
    seed: 7
  } as never);
  return r.plotraObjects[0] as Building;
}

/** Kerne der Eckabschnitte: liegt ihr Schwerpunkt an der Innenseite des Knicks? */
function cornerCoresInside(b: Building): boolean[] {
  const out: boolean[] = [];
  for (const bl of (b.detailing as DetailedDetailing).blocks) {
    const cl = bl.centerline;
    if (cl.length !== 3 || isLaubengangId(bl.typologyId)) continue;
    const [a, p, q] = cl as [Point2, Point2, Point2];
    const turn = (p.x - a.x) * (q.y - p.y) - (p.y - a.y) * (q.x - p.x);
    // Innenseite: in Richtung der Winkelhalbierenden zwischen beiden Armen
    const inw = { x: (a.x - p.x) / Math.hypot(a.x - p.x, a.y - p.y) + (q.x - p.x) / Math.hypot(q.x - p.x, q.y - p.y), y: (a.y - p.y) / Math.hypot(a.x - p.x, a.y - p.y) + (q.y - p.y) / Math.hypot(q.x - p.x, q.y - p.y) };
    for (const c of bl.teilung?.cores ?? []) {
      expect(c.rect.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y))).toBe(true);
      const m = c.rect.reduce((s, v) => ({ x: s.x + v.x / c.rect.length, y: s.y + v.y / c.rect.length }), { x: 0, y: 0 });
      // nur der Kern an der Ecke (näher als 9 m am Knick)
      if (Math.hypot(m.x - p.x, m.y - p.y) > 9) continue;
      out.push((m.x - p.x) * inw.x + (m.y - p.y) * inw.y > 0 && Math.abs(turn) > 0);
    }
  }
  return out;
}

describe('Eckkern an der Innenecke', () => {
  const haus1: Point2[] = [{ x: -16.253, y: -17.106 }, { x: -14.951, y: 6.267 }, { x: 8.151, y: 13.282 }, { x: 23.054, y: -2.443 }];
  for (const rot of [0, 90, 180, 270]) {
    it(`zweimal geknickter Riegel (Demo Dresden Haus 1), Drehung ${rot}°`, () => {
      const inside = cornerCoresInside(create(haus1, rot));
      expect(inside.length).toBeGreaterThan(0);
      expect(inside.every(Boolean), JSON.stringify(inside)).toBe(true);
    });
  }
  it('L-Winkel mit der Außenecke nach Norden', () => {
    const inside = cornerCoresInside(create([{ x: -25, y: 0 }, { x: 0, y: 20 }, { x: 25, y: 0 }]));
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.every(Boolean), JSON.stringify(inside)).toBe(true);
  });
});
