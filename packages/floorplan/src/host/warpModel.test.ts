import { describe, expect, it } from 'vitest';
import { modelToBuilding, warpModel, type FloorPlanModelDTO } from './model';

/** Gelenk-Scherung am Ende (engine mitreWarp, vereinfacht): ab u = 4 m wächst die Verschiebung längs bis u = 10 auf v·tan(m) */
const shear = (deg: number) => (p: { x: number; y: number }) => {
  const r = Math.min(1, Math.max(0, (p.x - 4) / 6));
  return { x: p.x - p.y * Math.tan((deg * Math.PI) / 180) * r, y: p.y };
};

const md: FloorPlanModelDTO = {
  // Rahmen um 90° gedreht und verschoben: lokale Punkte ≠ Gebäudepunkte
  frame: { o: { x: 5, y: -6 }, ox: { x: 5, y: 94 }, oy: { x: -95, y: -6 } },
  walls: [
    { id: 'end', a: [0, -5], b: [12, -5], thickness: 0.35, kind: 'aussen', tragend: true },
    { id: 'long', a: [0, 5], b: [0, 1], thickness: 0.35, kind: 'aussen', tragend: true },
  ],
  doors: [],
  windows: [{ id: 'f', wallId: 'end', t: 6, width: 1.2, height: 1.4, sill: 0.9, roomId: null, frenchDoor: false }],
  furniture: [{ id: 'm', type: 'bed' as never, roomId: 'r', refWallId: 'end', t: 3, offset: -0.2, rotation: 0, w: 2, d: 1.4 }],
  balconies: [],
  rooms: [{ id: 'r', type: 'SCHLAFEN', unitId: 'u0', wallIds: ['end', 'long'], at: [3, -2], areaM2: 12 }],
};

describe('warpModel (Bauteilmodell am Gelenk scheren)', () => {
  it('Stirnwand folgt der Gehrung, Fenster und Möbel bleiben an ihr', () => {
    const f = shear(15);
    const out = warpModel(md, f);
    const end = out.walls.find((w) => w.id === 'end')!;
    // Achsenpunkte wie die Abbildung der Gebäudepunkte
    for (const k of ['a', 'b'] as const) {
      const want = f(modelToBuilding(md.frame, md.walls[0]![k]));
      const got = modelToBuilding(out.frame, end[k]);
      expect(got.x).toBeCloseTo(want.x, 2);
      expect(got.y).toBeCloseTo(want.y, 2);
    }
    // Fenstermitte auf der neuen Achse an der abgebildeten Stelle
    const len = Math.hypot(end.b[0] - end.a[0], end.b[1] - end.a[1]);
    expect(out.windows[0]!.t).toBeGreaterThan(0);
    expect(out.windows[0]!.t).toBeLessThan(len);
    const w0 = f(modelToBuilding(md.frame, [6, -5]));
    const tt = out.windows[0]!.t / len;
    const wq = modelToBuilding(out.frame, [end.a[0] + (end.b[0] - end.a[0]) * tt, end.a[1] + (end.b[1] - end.a[1]) * tt]);
    expect(wq.x).toBeCloseTo(w0.x, 2);
    expect(wq.y).toBeCloseTo(w0.y, 2);
    // Möbel drehen mit der Wand (15°), Abstand von der Achse bleibt
    expect(Math.abs(out.furniture[0]!.rotation)).toBeCloseTo(15, 0);
    expect(out.furniture[0]!.offset).toBeCloseTo(-0.2, 1);
    // die Längswand vor dem Übergang bleibt
    expect(out.walls.find((w) => w.id === 'long')).toEqual(md.walls[1]);
  });
});
