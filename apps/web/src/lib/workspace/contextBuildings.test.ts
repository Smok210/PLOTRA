import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/endpoints', () => ({ projectApi: { updateContextBuildings: vi.fn(async () => []) } }));
vi.mock('../stores/ui', () => ({ notify: { error: vi.fn() } }));

import { ContextBuildingsStore, effectiveHeight, type Command } from './contextBuildings.svelte';

const raw = () => [
  { mapboxBuildingId: 1, parts: [{ footprints: [], height: 9 }], heightDelta: 0, elevation: 0 },
  { mapboxBuildingId: 2, parts: [{ footprints: [], height: 12 }, { footprints: [], height: 4 }], heightDelta: 0, elevation: 0 }
];

describe('context buildings store', () => {
  it('height change via heightDelta, hide, remove – all undoable', () => {
    const history: Command[] = [];
    const s = new ContextBuildingsStore('p', (c) => history.push(c));
    s.load(raw());
    s.setHeight(2, 20);
    expect(s.getById(2)!.heightDelta).toBe(8); // tallest part 12 → delta 8
    expect(effectiveHeight(s.getById(2)!)).toBe(20);
    expect(history.at(-1)!.title).toBe('Update context building height');
    s.setHidden(1, true);
    expect(s.getById(1)!.hidden).toBe(true);
    s.remove(2);
    expect(s.getById(2)).toBeUndefined();
    expect(history.map((h) => h.title)).toEqual(['Update context building height', 'Hide context building', 'Remove context building']);
    history.pop()!.undo();
    expect(s.entities.map((e) => e.mapboxBuildingId)).toEqual([1, 2]);
    history.pop()!.undo();
    expect(s.getById(1)!.hidden).toBe(false);
    s.setHeight(1, 0);
    expect(history.at(-1)!.title).toBe('Remove context building');
    expect(s.info(1)!.storeys).toBeNull();
  });
});

describe('push/pull a wall', () => {
  it('moves only points on the wall, along its normal', async () => {
    const { pushPointOnWall } = await import('./contextBuildings.svelte');
    const wall = { a: { x: 10, y: 0 }, b: { x: 10, y: 8 }, n: { x: 1, y: 0 } };
    expect(pushPointOnWall({ x: 10, y: 4 }, wall, 3)).toEqual({ x: 13, y: 4 });
    expect(pushPointOnWall({ x: 10.2, y: 8 }, wall, 3)).toEqual({ x: 13.2, y: 8 }); // eaves point on the wall
    expect(pushPointOnWall({ x: 0, y: 4 }, wall, 3)).toBeNull(); // opposite wall
    expect(pushPointOnWall({ x: 10, y: 20 }, wall, 3)).toBeNull(); // on the line, but far beyond the wall
  });
  it('pushWall stretches the footprint and is undoable', async () => {
    const { ContextBuildingsStore } = await import('./contextBuildings.svelte');
    const ref: [number, number] = [13.73, 51.06];
    const ll = (x: number, y: number) => [ref[0] + x / (6378137 * Math.cos((ref[1] * Math.PI) / 180)) / (Math.PI / 180), ref[1] + y / 6378137 / (Math.PI / 180)];
    const ring = [ll(0, 0), ll(10, 0), ll(10, 8), ll(0, 8), ll(0, 0)];
    const cmds: { undo: () => void }[] = [];
    const s = new ContextBuildingsStore('p', (c) => cmds.push(c), true);
    (s as any).readOnly = false;
    (s as any).triggerSave = () => {};
    s.load([{ mapboxBuildingId: 1, parts: [{ footprints: [[ring]], height: 9 }], heightDelta: 0, elevation: 0 }]);
    s.pushWall(1, { a: { x: 10, y: 0 }, b: { x: 10, y: 8 }, n: { x: 1, y: 0 } }, 4, ref);
    const moved = s.getById(1)!.parts[0].footprints[0][0];
    const { lonLatToLocal } = await import('../util/geo');
    const xs = moved.map((c) => Math.round(lonLatToLocal(c[0], c[1], ref).x * 10) / 10);
    expect(xs).toEqual([0, 14, 14, 0, 0]);
    cmds[0].undo();
    expect(s.getById(1)!.parts[0].footprints[0][0]).toEqual(ring);
  });
});
