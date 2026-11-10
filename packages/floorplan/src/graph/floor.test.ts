import { describe, expect, it } from 'vitest';
import type { DetailedFloor } from '@/model';
import { makeDetailedFloorZ2 } from '../../test/fixtures/builders';
import { OUTSIDE_ID, buildFloorGraph, escapeDistances, floorGraphTemplate, stairNodeId } from './floor';

describe('floorGraphTemplate', () => {
  it('Zweispänner: star of degree 2 per core', () => {
    const fg = floorGraphTemplate('Zweispaenner', ['core:0'], { 'core:0': 2 }, false);
    expect(fg.typology).toBe('Zweispaenner');
    expect(fg.coreDegrees).toEqual({ 'core:0': 2 });
    expect(fg.nodes.filter((n) => n.type === 'UNIT')).toHaveLength(2);
    expect(fg.edges.filter((e) => e.a === 'LANDING:core:0' && e.kind === 'entrance')).toHaveLength(2);
    expect(fg.nodes.some((n) => n.id === OUTSIDE_ID)).toBe(true);
  });

  it('Laubengang: path of gallery nodes', () => {
    const fg = floorGraphTemplate('Laubengang', ['c2', 'c1'], { c1: 3, c2: 1 }, true);
    expect(fg.coreDegrees).toEqual({ c1: 3, c2: 1 });
    const gal = fg.edges.filter((e) => e.kind === 'open');
    expect(gal.map((e) => `${e.a}>${e.b}`)).toEqual(
      expect.arrayContaining(['STAIR:c1>GALLERY:c1:0', 'GALLERY:c1:0>GALLERY:c1:1', 'GALLERY:c1:1>GALLERY:c1:2', 'STAIR:c2>GALLERY:c2:0']),
    );
    expect(fg.nodes.filter((n) => n.type === 'UNIT')).toHaveLength(4);
  });
});

describe('buildFloorGraph', () => {
  it('Z2 fixture: Zweispänner, both units at the landing (length 0)', () => {
    const fg = buildFloorGraph(makeDetailedFloorZ2());
    expect(fg.typology).toBe('Zweispaenner');
    expect(fg.coreDegrees).toEqual({ 'core:0': 2 });
    const unitEdges = fg.edges.filter((e) => e.kind === 'entrance');
    expect(unitEdges).toHaveLength(2);
    for (const e of unitEdges) expect(e.length).toBe(0);
    expect(fg.edges.some((e) => e.a === OUTSIDE_ID && e.b === stairNodeId('core:0'))).toBe(true);
  });

  it('gallery: walking length from the unit door to the core', () => {
    const floor: DetailedFloor = makeDetailedFloorZ2();
    floor.circulation = [{ id: 'gal:0', kind: 'GALLERY', rect: { x0: 350, y0: 7650, x1: 24650, y1: 9150 }, coreId: 'core:0' }];
    for (const u of floor.units) for (const d of u.doors) if (d.kind === 'entrance') d.between = [d.between[0], 'gal:0'];
    floor.units[0]!.doors.find((d) => d.kind === 'entrance')!.center = { x: 2000, y: 8400 };
    const fg = buildFloorGraph(floor);
    expect(fg.typology).toBe('Laubengang');
    const e0 = fg.edges.find((e) => e.a === 'unit:0')!;
    // core footprint starts at x = 11 150 ⇒ 9 150 mm along the gallery
    expect(e0.length).toBe(9150);
  });
});

describe('escapeDistances', () => {
  it('measures the farthest habitable room through doors to the entrance', () => {
    const floor = makeDetailedFloorZ2();
    const fg = buildFloorGraph(floor);
    const es = escapeDistances(floor, fg);
    expect(es.map((e) => e.unitId)).toEqual(['unit:0', 'unit:1']);
    for (const e of es) {
      expect(Number.isInteger(e.distance)).toBe(true);
      expect(e.distance).toBeGreaterThan(5000);
      expect(e.distance).toBeLessThan(35000);
      expect(e.path.length).toBeGreaterThanOrEqual(2);
      const u = floor.units.find((x) => x.id === e.unitId)!;
      expect(u.rooms.find((r) => r.id === e.roomId)?.habitable).toBe(true);
      // the path ends at the entrance door
      const last = e.path[e.path.length - 1]!;
      const ent = u.doors.find((d) => d.id === u.entranceDoorId)!;
      expect(last).toEqual(ent.center);
    }
    // mirrored units ⇒ equal distances
    expect(es[0]!.distance).toBe(es[1]!.distance);
  });

  it('adds the gallery walk', () => {
    const floor = makeDetailedFloorZ2();
    const base = escapeDistances(floor, buildFloorGraph(floor))[0]!.distance;
    floor.circulation = [{ id: 'gal:0', kind: 'GALLERY', rect: { x0: 350, y0: 7650, x1: 24650, y1: 9150 }, coreId: 'core:0' }];
    for (const u of floor.units) for (const d of u.doors) if (d.kind === 'entrance') d.between = [d.between[0], 'gal:0'];
    // move the core away so the unit door is not at the core
    floor.cores[0]!.placement.rect = { x0: 20000, y0: 7650, x1: 22700, y1: 12650 };
    const withGallery = escapeDistances(floor, buildFloorGraph(floor))[0]!.distance;
    expect(withGallery).toBeGreaterThan(base);
  });
});
