// Standort-Tool: Zusammenführung im Browser und Rückgängig-Verlauf, der fremde Änderungen nachzieht
import { describe, expect, it } from 'vitest';
import { editsEqual, mergeEdits, SyncedEditHistory } from './siteMapMerge';
import type { SiteMapEdits, Sketch } from './siteMapTypes';

const sk = (id: string, x = 0): Sketch => ({ id, kind: 'line', pts: [x, 0, 10, 10], tone: 'accent' });
const E = (sketches: string[], hidden: string[] = [], moved: SiteMapEdits['moved'] = {}): SiteMapEdits => ({ hidden, moved, sketches: sketches.map((id) => sk(id)) });
const ids = (e: SiteMapEdits) => e.sketches.map((s) => s.id);

describe('mergeEdits (web, same rules as the server)', () => {
  it('keeps both sides additions and own deletions', () => {
    const m = mergeEdits(E(['a', 'x']), E(['a', 'x', 'b']), E(['a', 'c']));
    expect(ids(m)).toEqual(['a', 'b', 'c']);
  });
  it('hidden and moved per id', () => {
    const m = mergeEdits(E([], ['h1'], { m1: [1, 1] }), E([], ['h1', 'h2'], { m1: [1, 1], m2: [2, 2] }), E([], ['h3'], { m1: [5, 5] }));
    expect(m.hidden).toEqual(['h2', 'h3']);
    expect(m.moved).toEqual({ m1: [5, 5], m2: [2, 2] });
  });
  it('editsEqual ignores key order', () => {
    expect(editsEqual({ hidden: [], moved: {}, sketches: [] }, { sketches: [], moved: {}, hidden: [] } as SiteMapEdits)).toBe(true);
  });
});

describe('SyncedEditHistory', () => {
  it('rebase applies a remote change to past and future states', () => {
    const h = new SyncedEditHistory();
    const s0 = E([]), s1 = E(['s1']);
    h.push(s0, s1);
    const remote = E(['s1', 's2'], ['ax']);
    h.rebase(s1, remote);
    const back = h.undo(remote)!;
    expect(ids(back)).toEqual(['s2']);
    expect(back.hidden).toEqual(['ax']);
    const again = h.redo(back)!;
    expect(ids(again).sort()).toEqual(['s1', 's2']);
  });
  it('drops steps that a remote change made pointless', () => {
    const h = new SyncedEditHistory();
    h.push(E([]), E(['s1']));
    // der andere löscht S1: Zurücknehmen von „S1 zeichnen“ bewirkt nichts mehr
    h.rebase(E(['s1']), E([]));
    expect(h.canUndo).toBe(false);
  });
  it('a remote change does not touch the own deleted sketch in the redo stack', () => {
    const h = new SyncedEditHistory();
    h.push(E(['a']), E([]));
    const cur = E(['a']);
    expect(ids(h.undo(E([]))!)).toEqual(['a']);
    h.rebase(cur, E(['a', 'b']));
    const redo = h.redo(E(['a', 'b']))!;
    expect(ids(redo)).toEqual(['b']);
  });
});
