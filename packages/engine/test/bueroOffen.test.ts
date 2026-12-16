import { describe, expect, it } from 'vitest';
import { columnsOutOfCorridors, openPlanWalls, type OfficeLayout, type OfficeRoom } from '../src/officeRooms.js';

// Nutzer 16.12.2026: Stützen nicht mitten im Flur; Open Space ohne Wände zum Flur derselben Einheit
const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const room = (ring: { x: number; y: number }[], kind: OfficeRoom['kind'], unit = 0): OfficeRoom => ({ ring, kind, unit, workplaces: 0, area: 1, window: false });

describe('Büroausbau: Stützen und offene Flächen', () => {
  it('Stütze mitten im 1,8-m-Flur rückt auf die nächste Flurkante, Stützen außerhalb bleiben', () => {
    const hall = room(box(0, 0, 10, 1.8), 'corridor');
    const inHall = box(4.85, 0.55, 5.15, 0.85); // Mitte 0,7 m über der unteren Kante
    const outside = box(4.85, 3, 5.15, 3.3);
    const [a, b] = columnsOutOfCorridors([inHall, outside], [hall]);
    const my = a!.reduce((s, p) => s + p.y, 0) / 4;
    expect(my).toBeCloseTo(0, 3);
    expect(b).toEqual(outside);
  });

  it('Wand zwischen Open Space und Flur derselben Einheit wird virtuell, zum Büro einer anderen Art bleibt sie', () => {
    const lay: OfficeLayout = {
      rooms: [room(box(0, 0, 10, 5), 'open'), room(box(0, 5, 10, 6.8), 'corridor'), room(box(0, 6.8, 10, 12), 'single')],
      walls: [
        { a: { x: 0, y: 5 }, b: { x: 10, y: 5 }, t: 0.1, kind: 'innen' },
        { a: { x: 0, y: 6.8 }, b: { x: 10, y: 6.8 }, t: 0.1, kind: 'innen' },
      ],
      doors: [{ at: { x: 5, y: 5 }, dir: { x: 1, y: 0 }, width: 1, into: { x: 5, y: 2 }, kind: 'innen' }],
      windows: [], furniture: [], findings: [], workplaces: 0,
    };
    openPlanWalls(lay);
    expect(lay.walls.map((w) => w.kind)).toEqual(['virtuell', 'innen']);
    // die Tür bleibt als Durchgang in den Daten
    expect(lay.doors.length).toBe(1);
  });

  it('andere Mieteinheit: Wand bleibt', () => {
    const lay: OfficeLayout = {
      rooms: [room(box(0, 0, 10, 5), 'open', 1), room(box(0, 5, 10, 6.8), 'corridor', 2)],
      walls: [{ a: { x: 0, y: 5 }, b: { x: 10, y: 5 }, t: 0.1, kind: 'innen' }],
      doors: [], windows: [], furniture: [], findings: [], workplaces: 0,
    };
    openPlanWalls(lay);
    expect(lay.walls[0]!.kind).toBe('innen');
  });
});
