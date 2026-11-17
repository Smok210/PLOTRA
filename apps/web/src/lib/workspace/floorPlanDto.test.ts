import { describe, expect, it } from 'vitest';
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModel } from './floorPlanDto';

const model = (): FpModel => ({
  frame: { o: { x: 10, y: 5 }, ox: { x: 10, y: 105 }, oy: { x: -90, y: 5 } },
  walls: [{ id: 'w1', a: [0, 0], b: [4, 0], thickness: 0.115, kind: 'innen', tragend: false, roomLeft: 'r1', unitId: 'u1' }],
  doors: [{ id: 'd1', wallId: 'w1', t: 1, width: 0.885, height: 2.135, clearWidth: 0.81, clearHeight: 2.06, hinge: 'a', swing: 'in', swingInto: 'r1', kind: 'innen', rooms: ['r1', null] }],
  windows: [],
  furniture: [{ id: 'm1', type: 'bett-doppel', roomId: 'r1', refWallId: 'w1', t: 2, offset: 0.0575, rotation: 0, w: 1.8, d: 2 }],
  balconies: [],
  rooms: [{ id: 'r1', type: 'SCHLAFEN', unitId: 'u1', wallIds: ['w1'], at: [2, 2], areaM2: 12 }],
});

describe('Bauteilmodell (Dok. 53 E2)', () => {
  it('liest ein gültiges Modell, ohne Modell null', () => {
    expect(parseFpModel({ model: [model()] })).toHaveLength(1);
    expect(parseFpModel({})).toBeNull();
    expect(parseFpModel({ model: [] })).toBeNull();
  });
  it('verwirft fehlerhafte Modelle (Typ, Verweis)', () => {
    const m = model();
    expect(parseFpModel({ model: [{ ...m, doors: [{ ...m.doors[0]!, wallId: 'w9' }] }] })).toBeNull();
    expect(parseFpModel({ model: [{ ...m, walls: [{ ...m.walls[0]!, kind: 'quer' }] }] })).toBeNull();
    expect(parseFpModel({ model: [{ ...m, frame: { o: { x: 0, y: 0 } } }] })).toBeNull();
  });
  it('bildet lokale Punkte über den Rahmen ab (Drehung 90°, Verschiebung)', () => {
    const p = fpModelToBuilding(model().frame, [2, 1]);
    expect(p.x).toBeCloseTo(9, 9);
    expect(p.y).toBeCloseTo(7, 9);
  });
  it('Punkt auf der Wandachse mit Querversatz', () => {
    expect(fpWallPoint({ a: [0, 0], b: [4, 0] }, 1, 0.5)).toEqual([1, 0.5]);
  });
});
