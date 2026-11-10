import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/endpoints', () => ({ projectApi: { updateContextTrees: vi.fn(async () => []) } }));
vi.mock('../stores/ui', () => ({ notify: { error: vi.fn() } }));

import { ContextTreesStore } from './contextTrees.svelte';
import type { Command } from './contextBuildings.svelte';

describe('context trees store', () => {
  it('hide / delete with undo (list labels)', () => {
    const h: Command[] = [];
    const s = new ContextTreesStore('p', (c) => h.push(c));
    s.load([
      { id: 'a', position: [13.7, 51], elevation: 0, height: 8 },
      { id: 'b', position: [13.71, 51], elevation: 0, height: 12, crownDiameter: 9 }
    ]);
    s.setHidden('a', true);
    s.remove('b');
    expect(h.map((c) => c.title)).toEqual(['Hide context tree', 'Delete context tree']);
    expect(s.entities.map((t) => t.id)).toEqual(['a']);
    h.pop()!.undo();
    h.pop()!.undo();
    expect(s.entities.map((t) => [t.id, !!t.hidden])).toEqual([['a', false], ['b', false]]);
  });
});
