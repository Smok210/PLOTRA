import { describe, expect, it } from 'vitest';
import type { Door, Wall } from '@/model';
import { swingOverlap, swingSector, swingsCollide } from './swing';

/** Phase C Fixer 2: swing sectors as drawn (export/drawModel) and the pairwise clash test. */
const wall = (a: [number, number], b: [number, number]): Wall => ({ id: 'w', a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thickness: 100, kind: 'inner', sides: [null, null], openingIds: [] });
const door = (id: string, x: number, y: number, hinge: 'a' | 'b'): Door => ({ id, wallId: 'w', between: ['A', 'B'], center: { x, y }, clearWidth: 800, roughWidth: 885, hinge, swing: 'in', swingInto: 'R', kind: 'interior', accessEdge: { a: 'a', b: 'b' } });
const room = [{ x0: 0, y0: 0, x1: 4000, y1: 4000 }];

describe('Türflügel (swing)', () => {
  it('reproduces the G1 „geschlossen“ clash: two leaves in one corner overlap, a flipped hinge does not', () => {
    // room R = [0,4000]²; door 1 in the wall y = 0 near x = 600, door 2 in the wall x = 0 near y = 700
    const w1 = wall([0, 0], [4000, 0]);
    const w2 = wall([0, 0], [0, 4000]);
    const d1 = swingSector(door('d1', 600, 0, 'a'), w1, room)!;
    const d2 = swingSector(door('d2', 0, 700, 'a'), w2, room)!;
    expect(d1.n.y).toBeGreaterThan(0); // swings into the room (+y)
    expect(d2.n.x).toBeGreaterThan(0);
    expect(swingsCollide(d1, d2)).toBe(true);
    // hinges away from the corner: the leaves open away from each other
    const d1b = swingSector(door('d1', 600, 0, 'b'), w1, room)!;
    const d2b = swingSector(door('d2', 0, 1400, 'b'), w2, room)!;
    expect(swingOverlap(d1b, d2b) + swingOverlap(d2b, d1b)).toBe(0);
  });
  it('sliding doors and doors without a wall have no sector', () => {
    expect(swingSector({ ...door('d', 600, 0, 'a'), swing: 'sliding' }, wall([0, 0], [4000, 0]), room)).toBeNull();
    expect(swingSector(door('d', 600, 0, 'a'), undefined, room)).toBeNull();
  });
});
