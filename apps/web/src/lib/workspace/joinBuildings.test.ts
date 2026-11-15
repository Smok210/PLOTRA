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
  it('Tiefe je Schenkel: die Tiefen und Erschließung der bestehenden Seiten bleiben, die neue Seite hat die Standardtiefe', () => {
    const l = host([{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 40, y: 0 }]);
    if (l.footprint.type === 'polyline') {
      l.footprint.widths = [12, 14];
      l.footprint.laubengang = [true, null];
    }
    // vom freien Ende des 14-m-Schenkels weiter nach Norden
    const j = joinDrawnBuilding({ points: [{ x: 40, y: 0 }, { x: 40, y: 30 }], width: 13, alignment: 'center' }, [l])!;
    const fp = j.building.footprint;
    expect(fp.type).toBe('polyline');
    if (fp.type !== 'polyline') return;
    expect(round(fp.points)).toEqual([{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }]);
    expect(fp.widths).toEqual([12, 14, 13]);
    expect(fp.laubengang).toEqual([true, null, null]);
  });
  it('Tiefe je Schenkel: Ring aus einem U behält die Tiefen der Schenkel', () => {
    const u = host([{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }]);
    if (u.footprint.type === 'polyline') u.footprint.widths = [12, 14, 12];
    const j = joinDrawnBuilding({ points: [{ x: -6.5, y: 30 }, { x: 46.5, y: 30 }], width: 13, alignment: 'right' }, [u])!;
    expect(j.closed).toBe(true);
    const fp = j.building.footprint;
    if (fp.type !== 'polyline') return;
    expect(fp.points.length - 1).toBe(4);
    // Seiten des Rings: Ost (12, umgekehrt), Süd (14), West (12), Nord (neu, Standardtiefe 13)
    expect([...(fp.widths ?? [])].sort()).toEqual([12, 12, 13, 14]);
  });
});
