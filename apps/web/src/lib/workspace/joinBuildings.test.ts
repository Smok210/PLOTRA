import { describe, expect, it } from 'vitest';
import type { BuildingObject, Point2 } from '../types';
import { joinDrawnBuilding } from './joinBuildings';

const host = (points: Point2[], id = 'h', pos = { x: 0, y: 0 }): BuildingObject => ({
  id,
  type: 'building',
  footprint: { type: 'polyline', points, width: 13, alignment: 'center' },
  detailing: { type: 'basic', floors: [{ height: 4, functionId: 'commercial' }], niaToGfaRatio: 0.8 },
  transformation: { position: { ...pos, z: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: true }
});
const round = (pts: Point2[]) => pts.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
const ptsOf = (b: BuildingObject) => (b.footprint.type === 'polyline' ? round(b.footprint.points) : []);

describe('joining a drawn building with existing ones', () => {
  it('closes a U into a ring when drawn from gable corner to gable corner', () => {
    const u = host([{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }]);
    // drawn along the open side from the outer corner of one arm to the outer corner of the other, building north
    const j = joinDrawnBuilding({ points: [{ x: -6.5, y: 30 }, { x: 46.5, y: 30 }], width: 13, alignment: 'right' }, [u])!;
    expect(j.closed).toBe(true);
    expect(j.building.id).toBe('h');
    expect(ptsOf(j.building)).toEqual([{ x: 40, y: 36.5 }, { x: 40, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 36.5 }, { x: 40, y: 36.5 }]);
  });
  it('extends a slab into an L from its end', () => {
    const s = host([{ x: -15, y: 0 }, { x: 15, y: 0 }], 's', { x: 15, y: 0 });
    const j = joinDrawnBuilding({ points: [{ x: 30, y: 0 }, { x: 30, y: 25 }], width: 13, alignment: 'center' }, [s])!;
    expect(j.closed).toBe(false);
    // local frame of the host (position 15/0)
    expect(ptsOf(j.building)).toEqual([{ x: -15, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 25 }]);
  });
  it('continues a slab in a straight line', () => {
    const s = host([{ x: 0, y: 0 }, { x: 30, y: 0 }]);
    const j = joinDrawnBuilding({ points: [{ x: 30, y: 6.5 }, { x: 50, y: 6.5 }], width: 13, alignment: 'left' }, [s])!;
    expect(ptsOf(j.building)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }]);
  });
  it('joins two buildings through the drawn one', () => {
    const a = host([{ x: 0, y: 0 }, { x: 30, y: 0 }], 'a');
    const b = host([{ x: 60, y: 30 }, { x: 60, y: 0 }], 'b');
    const j = joinDrawnBuilding({ points: [{ x: 30, y: 0 }, { x: 60, y: 0 }], width: 13, alignment: 'center' }, [a, b])!;
    expect(j.removeIds).toEqual(['b']);
    expect(ptsOf(j.building)).toEqual([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 30 }]);
  });
  it('does nothing when no end is hit', () => {
    const s = host([{ x: 0, y: 0 }, { x: 30, y: 0 }]);
    expect(joinDrawnBuilding({ points: [{ x: 35, y: 0 }, { x: 50, y: 20 }], width: 13, alignment: 'center' }, [s])).toBeNull();
  });
  it('ignores locked buildings', () => {
    const s = host([{ x: 0, y: 0 }, { x: 30, y: 0 }]);
    s.properties.isLocked = true;
    expect(joinDrawnBuilding({ points: [{ x: 30, y: 0 }, { x: 30, y: 20 }], width: 13, alignment: 'center' }, [s])).toBeNull();
  });
});
