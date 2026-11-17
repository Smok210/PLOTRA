import { beforeEach, describe, expect, it } from 'vitest';
import { planEditor, type PlanEditApi, type StoredPlanEdit } from './planEditor.svelte';
import type { FpModel, FpVariant } from './floorPlanDto';
import type { PlanOp } from './planEdit';

const FRAME = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
function variant(key = 'k1'): FpVariant {
  return {
    key, rank: 0, aborted: false, outline: rect(0, 0, 5, 4), walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [],
    units: [{ index: 0, unitType: '2Zi', woflvM2: 20, persons: 2, polygon: rect(0, 0, 5, 4), freisitze: [], rooms: [{ type: 'SCHLAFEN', label: 'Schlafen', areaM2: 20, polygon: rect(0.1, 0.1, 5, 4) }] }],
    drawing: [{ s: 'core', k: 'line', p: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }],
    metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 1, mix: {} }, grade: 'A', findings: [], conform: true,
    model: [{
      frame: FRAME,
      walls: [{ id: 'w1', a: [0, 0], b: [5, 0], thickness: 0.2, kind: 'innen', tragend: false, roomLeft: 'r1' }],
      doors: [{ id: 'd1', wallId: 'w1', t: 1, width: 1.01, height: 2.135, clearWidth: 0.935, clearHeight: 2.06, hinge: 'a', swing: 'in', swingInto: 'r1', kind: 'innen', rooms: ['r1', null] }],
      windows: [], balconies: [],
      furniture: [{ id: 'm1', type: 'sofa', roomId: 'r1', refWallId: 'w1', t: 3, offset: 0.1, rotation: 0, w: 2, d: 0.85 }],
      rooms: [{ id: 'r1', type: 'SCHLAFEN', unitId: 'u0', wallIds: ['w1'], at: [2.5, 2], areaM2: 20 }],
    }],
  };
}
/** nachgestellter Server */
function fakeApi() {
  const store = new Map<string, { edit: StoredPlanEdit; base: FpVariant }>();
  const calls: string[] = [];
  const k = (b: string, i: number) => `${b}:${i}`;
  const api: PlanEditApi = {
    async list() { calls.push('list'); return [...store.values()].map((x) => x.edit); },
    async get(_p, _s, b, i) { calls.push('get'); return store.get(k(b, i)) ?? null; },
    async save(_p, _s, b, i, body) {
      calls.push(body.base ? 'save+base' : 'save');
      const old = store.get(k(b, i));
      if (!old && !body.base) throw new Error('base fehlt');
      if (old && body.ifRevision !== undefined && body.ifRevision !== old.edit.revision) throw new Error('409');
      const edit: StoredPlanEdit = { buildingId: b, blockIndex: i, variantKey: body.variantKey, generatorVersion: body.generatorVersion, ops: body.ops, revision: (old?.edit.revision ?? 0) + 1 };
      store.set(k(b, i), { edit, base: old?.base ?? body.base! });
      return edit;
    },
    async remove(_p, _s, b, i) { calls.push('remove'); store.delete(k(b, i)); },
  };
  return { api, store, calls };
}
const move = (t: number): PlanOp => ({ op: 'furniture.move', id: 'm1', t, offset: 0.1, rotation: 0 });

describe('planEditor', () => {
  let f: ReturnType<typeof fakeApi>;
  beforeEach(async () => { f = fakeApi(); await planEditor.connect('p', 's', null); await planEditor.connect('p', 's', f.api); });

  it('ohne Bearbeitung gilt der berechnete Plan; Beginnen friert die Ausgangsfassung ein', () => {
    const v = variant();
    expect(planEditor.shown('b1', 0)).toBeNull();
    planEditor.begin('b1', 0, v, 'gen-1');
    expect(planEditor.shown('b1', 0)).toBeNull();
    expect(planEditor.edited('b1', 0)).toBe(false);
    // die Ausgangsfassung ist eine Kopie: spätere Änderungen am gelieferten Plan wirken nicht
    (v.model as { furniture: { t: number }[] }[])[0]!.furniture[0]!.t = 99;
    planEditor.push('b1', 0, move(2));
    const s = planEditor.shown('b1', 0);
    expect(s && 'res' in s && s.res.parts![0]!.furniture[0]!.t).toBe(2);
    expect(s && 'base' in s && (s.base.model as { furniture: { t: number }[] }[])[0]!.furniture[0]!.t).toBe(3);
  });
  it('Vorschau beim Ziehen zeigt sich sofort und zählt nicht als Schritt; Rückgängig und Wiederholen', () => {
    planEditor.begin('b1', 0, variant());
    planEditor.setPreview('b1', 0, move(1.5));
    const pv = planEditor.shown('b1', 0);
    expect(pv && 'res' in pv && pv.res.parts![0]!.furniture[0]!.t).toBe(1.5);
    expect(planEditor.canUndo('b1', 0)).toBe(false);
    planEditor.push('b1', 0, move(2));
    planEditor.push('b1', 0, { op: 'door.flip', id: 'd1', hinge: 'b' });
    expect(planEditor.preview).toBeNull();
    planEditor.undo('b1', 0);
    const u = planEditor.shown('b1', 0);
    expect(u && 'res' in u && u.res.parts![0]!.doors[0]!.hinge).toBe('a');
    expect(planEditor.canRedo('b1', 0)).toBe(true);
    planEditor.redo('b1', 0);
    const r = planEditor.shown('b1', 0);
    expect(r && 'res' in r && r.res.parts![0]!.doors[0]!.hinge).toBe('b');
    // ein neuer Schritt nach Rückgängig verwirft den Wiederholen-Stapel
    planEditor.undo('b1', 0);
    planEditor.push('b1', 0, move(4));
    expect(planEditor.canRedo('b1', 0)).toBe(false);
  });
  it('Speichern: erstes Mal mit Ausgangsfassung, danach ohne; Ziehen wird zu einer Operation; Neuladen stellt alles wieder her', async () => {
    planEditor.begin('b1', 0, variant(), 'gen-1');
    planEditor.push('b1', 0, move(1.2));
    planEditor.push('b1', 0, move(1.4));
    await planEditor.flush();
    expect(f.calls.filter((c) => c.startsWith('save'))).toEqual(['save+base']);
    expect(f.store.get('b1:0')!.edit.ops).toEqual([move(1.4)]);
    expect(planEditor.entry('b1', 0)!.save).toBe('saved');
    planEditor.push('b1', 0, { op: 'door.move', id: 'd1', t: 2 });
    await planEditor.flush();
    expect(f.calls.filter((c) => c.startsWith('save'))).toEqual(['save+base', 'save']);
    expect(f.store.get('b1:0')!.edit.revision).toBe(2);
    // neu verbinden (Seite neu geladen): Liste ohne Ausgangsfassung; sie wird gleich nachgeladen (bearbeitete Pläne gelten ohne Neuberechnung)
    await planEditor.connect('p', 's', null);
    await planEditor.connect('p', 's', f.api);
    expect(planEditor.edited('b1', 0)).toBe(true);
    expect(f.calls).toContain('get');
    await planEditor.ensureBase('b1', 0);
    expect(planEditor.frozen('b1')).toMatchObject({ blocks: [{ blockIndex: 0 }], missing: [] });
    const s = planEditor.shown('b1', 0);
    expect(s && 'res' in s && [s.res.parts![0]!.furniture[0]!.t, s.res.parts![0]!.doors[0]!.t]).toEqual([1.4, 2]);
  });
  it('Zurücksetzen löscht die Bearbeitung auf dem Server; nur lesend wird nichts geändert', async () => {
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    await planEditor.reset('b1', 0);
    expect(f.store.size).toBe(0);
    expect(planEditor.shown('b1', 0)).toBeNull();
    await planEditor.connect('p', 's', f.api, true);
    planEditor.begin('b1', 0, variant());
    expect(planEditor.entry('b1', 0)).toBeUndefined();
  });
  it('erneutes Verbinden mit demselben Stand (Plan-Blatt wieder geöffnet) behält ungespeicherte Schritte', async () => {
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    await planEditor.connect('p', 's', f.api);
    expect(planEditor.entry('b1', 0)?.ops).toEqual([move(2)]);
  });
  it('Fehler beim Speichern bleibt sichtbar, die Bearbeitung geht nicht verloren', async () => {
    planEditor.begin('b1', 0, variant());
    f.api.save = async () => { throw new Error('offline'); };
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    expect(planEditor.entry('b1', 0)).toMatchObject({ save: 'error', error: 'offline' });
    const s = planEditor.shown('b1', 0);
    expect(s && 'res' in s && s.res.parts![0]!.furniture[0]!.t).toBe(2);
  });
  it('neuer Generatorstand bzw. anderer Plan: erkannt; Neu anwenden überträgt, was ein Ziel hat, und legt am Server neu an', async () => {
    planEditor.versionOf = () => 'g1';
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    planEditor.push('b1', 0, { op: 'door.flip', id: 'd1', hinge: 'b' });
    await planEditor.flush();
    expect(planEditor.outdated('b1', 0, variant())).toBeNull();
    planEditor.versionOf = () => 'g2';
    expect(planEditor.outdated('b1', 0, variant())).toEqual({ generator: true, plan: false });
    // neuer Plan ohne die Tür d1: das Umschlagen läuft ins Leere
    const next = variant('k2');
    (next.model as FpModel[])[0]!.doors = [];
    expect(planEditor.outdated('b1', 0, next)).toEqual({ generator: true, plan: true });
    expect(planEditor.rebasePreview('b1', 0, next)).toMatchObject({ total: 2, applied: 1, conflicts: [{ op: 'door.flip' }] });
    await planEditor.rebase('b1', 0, next);
    await planEditor.flush();
    expect(f.calls.slice(-2)).toEqual(['remove', 'save+base']);
    expect(planEditor.entry('b1', 0)).toMatchObject({ variantKey: 'k2', generatorVersion: 'g2', ops: [move(2)] });
    expect(planEditor.outdated('b1', 0, next)).toBeNull();
    planEditor.versionOf = () => null;
  });
});
