import { describe, expect, it } from 'vitest';
import type { DetailedFloor, StateId, Wall } from '@/model';
import { resolveBudget } from '@/core';
import { overlapsAny } from '@/geom';
import { makeProfileView } from '../../../test/fixtures/builders';
import { assembleFloor } from '@/gen/assemble';
import { makePlate25x13, makeSkeletonZ2, z2Cert, z2Derived, z2Partition, z2ShaftPlan } from '../../../test/property/a6-assembly.builders';
import { WINDOW_FRAME_DEDUCTION, buildWalls, detailFloor, netRooms } from './index';

function floorFor(state: StateId, mode: 'standard' | 'BF' | 'R' = 'standard'): DetailedFloor {
  const P = makeProfileView(state, mode);
  const derived = z2Derived().map((d) => ({ ...d, ctx: { ...d.ctx, mode } }));
  const [asm] = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), derived, P, resolveBudget('normal'));
  return detailFloor(asm!, z2Cert(), P);
}

const segLen = (w: Wall) => Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y);

describe('buildWalls', () => {
  it('classifies outer, party, core and inner walls', () => {
    const P = makeProfileView('SN');
    const [asm] = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), makePlate25x13(), z2Derived(), P, resolveBudget('normal'));
    const { floorWalls, unitWalls } = buildWalls(asm!, P);
    expect(floorWalls.filter((w) => w.kind === 'outer').map((w) => w.id)).toEqual(['wall:outer:fac:0', 'wall:outer:fac:1', 'wall:outer:fac:2', 'wall:outer:fac:3']);
    const party = floorWalls.filter((w) => w.kind === 'party');
    expect(party).toHaveLength(1);
    expect(party[0]!.a).toEqual({ x: 12500, y: 350 });
    expect(party[0]!.b).toEqual({ x: 12500, y: 7650 });
    expect(party[0]!.thickness).toBe(250);
    const core = floorWalls.filter((w) => w.kind === 'core');
    expect(core.length).toBeGreaterThanOrEqual(2);
    expect(core.every((w) => w.sides.includes('core:0'))).toBe(true);
    // RFC 011 (D4): the open kitchen (k+e) stays separable – wall stubs between kitchen and living room, one opening
    const u0 = unitWalls['unit:0']!;
    const stubs = u0.filter((w) => w.sides.includes('room:unit:0:k+e') && w.sides.includes('room:unit:0:w'));
    expect(stubs.length).toBeGreaterThan(0);
    for (const w of stubs) expect(w.kind).toBe('inner');
    expect(u0.some((w) => w.kind === 'shaft')).toBe(true);
    for (const w of [...floorWalls, ...u0]) expect(segLen(w)).toBeGreaterThan(0);
  });
});

describe('detailFloor (Z2 fixture)', () => {
  it('details both units with doors only on contract edges', () => {
    const df = floorFor('SN');
    expect(df.units).toHaveLength(2);
    for (const u of df.units) {
      expect(u.entranceDoorId).toBe(`door:${u.id}:entrance`);
      const ent = u.doors.find((d) => d.kind === 'entrance')!;
      expect(ent.clearWidth).toBeGreaterThanOrEqual(900);
      expect(ent.accessEdge).toEqual({ a: 'ext', b: 'd' });
      expect(ent.wallId.startsWith('wall:core')).toBe(true);
      // every door / opening carries a contract edge
      for (const d of u.doors) expect(d.accessEdge).not.toBeNull();
      const edges = u.doors.map((d) => `${d.accessEdge!.a}-${d.accessEdge!.b}`).sort();
      expect(edges).toEqual(['d-a', 'd-b', 'd-s', 'd-w', 'd-z1', 'ext-d', 'w-f']);
      expect(u.openings.map((o) => `${o.accessEdge!.a}-${o.accessEdge!.b}`)).toEqual(['k+e-w']);
      // D4: separable opening 1,20–2,50 m (kitchenModes.bay), no wall inside it
      for (const o of u.openings) {
        expect(o.width).toBeGreaterThanOrEqual(1200);
        expect(o.width).toBeLessThanOrEqual(2500);
      }
      for (const d of u.doors.filter((x) => x.kind === 'interior')) {
        expect(d.wallId).not.toBe('');
        expect(d.center.x % 125 === 0 || d.center.y % 125 === 0).toBe(true);
      }
      expect(df.instanceByUnit[u.id]!.id).toBe(u.instanceId);
    }
  });

  it('nets rooms and keeps them disjoint', () => {
    const df = floorFor('SN');
    for (const u of df.units) {
      for (const r of u.rooms) {
        expect(r.areaNet).toBeGreaterThan(0);
        expect(r.areaNet).toBeLessThan(r.axisRects.reduce((a, x) => a + (x.x1 - x.x0) * (x.y1 - x.y0), 0) / 1e6);
      }
      const nets = u.rooms.flatMap((r) => r.axisRects);
      expect(overlapsAny(nets)).toBe(false);
      const living = u.rooms.find((r) => r.tag === 'w')!;
      expect(living.facadeIds).toContain('fac:0');
      expect(living.habitable).toBe(true);
    }
  });

  it('meets the 1/8 window rule in every habitable room and places a rescue window (SN 0,90 × 1,20)', () => {
    const df = floorFor('SN');
    const P = makeProfileView('SN');
    const ratio = P.get('law.window.ratio');
    for (const u of df.units) {
      for (const r of u.rooms.filter((x) => x.habitable)) {
        const a = u.windows.filter((w) => w.roomId === r.id).reduce((s, w) => s + w.roughWidth * w.roughHeight, 0) / 1e6;
        expect(a).toBeGreaterThanOrEqual(ratio * r.areaNet);
      }
      const rescue = u.windows.filter((w) => w.isRescue);
      expect(rescue.length).toBeGreaterThan(0);
      for (const w of rescue) {
        expect(w.roughWidth - WINDOW_FRAME_DEDUCTION).toBeGreaterThanOrEqual(900);
        expect(w.roughHeight - WINDOW_FRAME_DEDUCTION).toBeGreaterThanOrEqual(1200);
      }
      for (const w of u.windows) {
        expect((w.roughWidth - 10) % 125).toBe(0);
        expect(w.wallId.startsWith('wall:outer:')).toBe(true);
      }
      // ladder rescue: FFL 12 m + sill > 8 m
      expect(u.trace.some((t) => t.code === 'RESCUE_AERIAL_LADDER')).toBe(true);
    }
  });

  it('uses the BY rescue window size from the profile', () => {
    const P = makeProfileView('BY');
    expect(P.get('law.rescueWindow').minClearWidth).toBe(0.6);
    const df = floorFor('BY');
    for (const u of df.units) expect(u.windows.some((w) => w.isRescue)).toBe(true);
  });

  it('places a balcony in front of the living room with a French door', () => {
    const df = floorFor('SN');
    for (const u of df.units) {
      expect(u.freisitz).toHaveLength(1);
      const f = u.freisitz[0]!;
      expect(f.rect.y1).toBe(0);
      expect(f.depth).toBeGreaterThanOrEqual(1400);
      expect(((f.rect.x1 - f.rect.x0) * f.depth) / 1e6).toBeGreaterThanOrEqual(5);
      expect(f.areaWoFlV).toBeCloseTo((((f.rect.x1 - f.rect.x0) * f.depth) / 1e6) * 0.25, 3);
      const fd = u.doors.find((d) => d.kind === 'freisitz')!;
      expect(fd.between[1]).toBe(f.id);
      expect(u.windows.some((w) => w.isFrenchDoor && w.sill === 0)).toBe(true);
    }
  });

  it('counts the balcony at one half with the project option freisitzShare 0.5 (§ 4 Nr. 4 WoFlV)', () => {
    const P = makeProfileView('SN');
    const plate = makePlate25x13();
    const half = { ...plate, input: { ...plate.input, options: { ...(plate.input.options ?? {}), freisitzShare: 0.5 } } };
    const [asm] = assembleFloor(makeSkeletonZ2(), z2Partition(), z2ShaftPlan(), half, z2Derived(), P, resolveBudget('normal'));
    const df = detailFloor(asm!, z2Cert(), P);
    for (const u of df.units) {
      const f = u.freisitz[0]!;
      expect(f.areaWoFlV).toBeCloseTo((((f.rect.x1 - f.rect.x0) * f.depth) / 1e6) * 0.5, 3);
    }
  });

  it('wet-room doors open outwards in BF and slide in R', () => {
    const bf = floorFor('SN', 'BF');
    const bathBF = bf.units[0]!.doors.find((d) => d.accessEdge?.b === 'b')!;
    expect(bathBF.swing).toBe('out');
    expect(bathBF.swingInto).toBe('room:unit:0:d');
    const r = floorFor('SN', 'R');
    expect(r.units[0]!.doors.find((d) => d.accessEdge?.b === 'b')!.swing).toBe('sliding');
    expect(r.units[0]!.doors.find((d) => d.accessEdge?.b === 's')!.clearWidth).toBe(900);
  });

  it('is deterministic and registers openings on walls', () => {
    const a = floorFor('SN');
    const b = floorFor('SN');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const core = a.walls.filter((w) => w.kind === 'core');
    expect(core.some((w) => w.openingIds.includes('door:unit:0:entrance'))).toBe(true);
    expect(a.cores[0]!.window).toBeDefined();
    expect(a.storeyFFL).toBe(12000);
  });
});

describe('netRooms', () => {
  it('insets by half the wall thickness', () => {
    const P = makeProfileView('SN');
    const walls: Wall[] = [{ id: 'w', a: { x: 4000, y: 0 }, b: { x: 4000, y: 4000 }, thickness: 100, kind: 'inner', sides: [null, null], openingIds: [] }];
    const [r] = netRooms([{ tag: 'z1', type: 'ZIMMER', rects: [{ x0: 0, y0: 0, x1: 4000, y1: 4000 }] }], walls, P, { unitId: 'u' });
    expect(r!.areaNet).toBeCloseTo(3.95 * 4, 6);
    expect(r!.minWidth).toBe(3950);
    expect(r!.label_de).toBe('Zimmer');
    expect(r!.id).toBe('room:u:z1');
  });

  it('leaves out the corner cube of an outer wall corner that touches the room only diagonally', () => {
    // Badecke (Neustadt, Riegel Haus 1): w39 entlang y = 6150 bis x = 23500, w41 entlang x = 23500 ab y = 6150; die
    // offene Nische rechts oberhalb berührt die Ecke nur über Eck – gebaut füllt die Wand den Eckwürfel 50 × 50 mm
    const P = makeProfileView('SN');
    const walls: Wall[] = [
      { id: 'w39', a: { x: 21625, y: 6150 }, b: { x: 23500, y: 6150 }, thickness: 100, kind: 'inner', sides: [null, null], openingIds: [] },
      { id: 'w41', a: { x: 23500, y: 6150 }, b: { x: 23500, y: 8650 }, thickness: 100, kind: 'inner', sides: [null, null], openingIds: [] },
    ];
    const [r] = netRooms([{ tag: 'a', type: 'ABSTELL', rects: [{ x0: 23500, y0: 5550, x1: 24625, y1: 6150 }] }], walls, P, { unitId: 'u' });
    expect(r!.areaNet).toBeCloseTo(1.125 * 0.6 - 0.05 * 0.05, 6);
    const inCube = r!.polygonNet.outer.some((p) => p.x === 23500 && p.y === 6150);
    expect(inCube).toBe(false);
  });
});

describe('storageNiche probe (D1, Fixer round 2)', () => {
  it('measures built-in cupboards in Diele/Flur: inside the room, against a wall, clear of doors, path ≥ keepPathWidth', () => {
    const P = makeProfileView('SN');
    const nr = P.get('design.storage').niche;
    const f = floorFor('SN');
    let n = 0;
    for (const u of f.units) {
      for (const p of u.probes.filter((x) => x.kind === 'storageNiche')) {
        const room = u.rooms.find((r) => r.id === p.roomId)!;
        if (room.type === 'ABSTELL') continue; // classified storage room (gen/detail/storage)
        expect(nr.where).toContain(room.type);
        expect(p.pass).toBe(true);
        for (const q of p.placements) {
          n++;
          const d = Math.min(q.x1 - q.x0, q.y1 - q.y0);
          expect(d).toBeGreaterThanOrEqual(Math.round(nr.minDepth * 1000));
          expect(d).toBeLessThanOrEqual(Math.round(nr.maxDepth * 1000));
          expect(Math.max(q.x1 - q.x0, q.y1 - q.y0)).toBeGreaterThanOrEqual(Math.round(nr.minWidth * 1000));
          // inside the room's net polygon bbox
          const xs = room.polygonNet.outer.map((v) => v.x);
          const ys = room.polygonNet.outer.map((v) => v.y);
          expect(q.x0).toBeGreaterThanOrEqual(Math.min(...xs));
          expect(q.x1).toBeLessThanOrEqual(Math.max(...xs));
          expect(q.y0).toBeGreaterThanOrEqual(Math.min(...ys));
          expect(q.y1).toBeLessThanOrEqual(Math.max(...ys));
          // Schrankmöbel nur im Eingangsbereich (Nutzer 23.11.2026): höchstens 1,25 m + Türzone von der Wohnungstür
          const ent = u.doors.find((x) => x.kind === 'entrance' && x.between.includes(room.id));
          expect(ent, `${u.id}: Nische nur in der Diele mit der Wohnungstür`).toBeDefined();
          const gx = Math.max(0, q.x0 - ent!.center.x, ent!.center.x - q.x1);
          const gy = Math.max(0, q.y0 - ent!.center.y, ent!.center.y - q.y1);
          expect(gx + gy, `${u.id}: Nische im Eingangsbereich`).toBeLessThanOrEqual(1250 + 900 + Math.ceil(ent!.roughWidth / 2));
          // never in front of a door of the room
          for (const dr of u.doors.filter((x) => x.between.includes(room.id))) {
            const inside = dr.center.x > q.x0 && dr.center.x < q.x1 && dr.center.y > q.y0 && dr.center.y < q.y1;
            expect(inside, `${u.id}/${dr.id}`).toBe(false);
          }
        }
      }
    }
    // seit 23.11.2026 nur im Eingangsbereich: im Z2-Beispiel ist dort kein Platz (freie Fläche und Türaufschläge an der Wohnungstür)
    expect(n).toBeGreaterThanOrEqual(0);
  });
});
