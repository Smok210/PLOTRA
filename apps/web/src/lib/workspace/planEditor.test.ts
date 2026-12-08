import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planEditor, type PlanEditApi, type StoredPlanEdit } from './planEditor.svelte';
import type { FpModel, FpVariant } from './floorPlanDto';
import type { PlanOp } from './planEdit';
import type { PlanCheckResult } from './planCheck';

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
  it('Wiederholen während des Löschens: kein paralleles Speichern, am Ende gilt der neue Stand (Review 18.11.)', async () => {
    planEditor.begin('b1', 0, variant(), 'gen-1');
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const orig = f.api.remove;
    f.api.remove = async (...a) => { await slow; return orig(...a); };
    planEditor.undo('b1', 0);
    const deleting = planEditor.flush();
    planEditor.redo('b1', 0);
    await planEditor.flush(); // darf nicht parallel speichern
    expect(f.calls.filter((c) => c.startsWith('save')).length).toBe(1);
    release();
    await deleting;
    await planEditor.flush();
    expect(f.store.get('b1:0')?.edit.ops).toEqual([move(2)]);
    f.api.remove = orig;
  });
  it('leere gespeicherte Bearbeitung wird beim Laden nicht übernommen und gelöscht', async () => {
    f.store.set('b9:0', { edit: { buildingId: 'b9', blockIndex: 0, variantKey: 'v', generatorVersion: null, ops: [], revision: 3 }, base: variant() });
    await planEditor.connect('p', 's2', f.api);
    expect(planEditor.entry('b9', 0)).toBeUndefined();
    await Promise.resolve();
    expect(f.store.size).toBe(0);
  });
  it('alles zurückgenommen: die gespeicherte Bearbeitung wird gelöscht und friert den Plan nicht mehr ein; Wiederholen speichert neu', async () => {
    planEditor.begin('b1', 0, variant(), 'gen-1');
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    expect(f.store.size).toBe(1);
    planEditor.undo('b1', 0);
    await planEditor.flush();
    expect(f.calls).toContain('remove');
    expect(f.store.size).toBe(0);
    expect(planEditor.frozen('b1').blocks).toEqual([]);
    expect(planEditor.canRedo('b1', 0)).toBe(true);
    planEditor.redo('b1', 0);
    await planEditor.flush();
    expect(f.calls.at(-1)).toBe('save+base');
    expect(f.store.get('b1:0')!.edit.ops).toEqual([move(2)]);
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
    // die Ausgangsfassung lädt connect gleich nach (effectivePlans); bis dahin zeigt shown() { pending: true }
    const early = planEditor.shown('b1', 0);
    expect(early && ('pending' in early || 'res' in early)).toBe(true);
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
  it('Server ausgelastet (503 REPLAY_BUSY): kein Fehler, nach der genannten Pause wird erneut gespeichert', async () => {
    vi.useFakeTimers();
    try {
      planEditor.begin('b1', 0, variant());
      const orig = f.api.save;
      let busy = true;
      f.api.save = async (...a) => {
        if (busy) { busy = false; throw Object.assign(new Error('busy'), { status: 503, body: { reason: 'REPLAY_BUSY', retryAfterSec: 3 } }); }
        return orig(...a);
      };
      planEditor.push('b1', 0, move(2));
      await planEditor.flush();
      expect(planEditor.entry('b1', 0)).toMatchObject({ save: 'dirty', error: null, revision: 0 });
      await vi.advanceTimersByTimeAsync(2900);
      expect(planEditor.entry('b1', 0)!.revision).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      expect(planEditor.entry('b1', 0)).toMatchObject({ save: 'saved', revision: 1 });
    } finally {
      vi.useRealTimers();
    }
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

describe('planEditor: Server-Prüfung und gespeicherter Stand (Dok. 52 E3)', () => {
  let f: ReturnType<typeof fakeApi>;
  let sent: Pick<FpVariant, 'units' | 'model'>[];
  let reply: (n: number) => PlanCheckResult;
  const result = (n: number, fromEdit = true): PlanCheckResult => ({
    findings: [{ code: 'LBO-WC', rule: 'LBO-WC', category: 'law', severity: 'error', message_de: `Befund ${n}`, ids: ['r1'], unit: 0, fromEdit }],
    metrics: { units: [], wohnflaecheM2: 20, wohnungen: 1, mix: {}, effizienz: null }, base: null, deltaWohnflaecheM2: 0,
  });
  beforeEach(async () => {
    f = fakeApi();
    sent = [];
    reply = (n) => result(n);
    f.api.check = async (_p, _s, _b, _i, v) => { sent.push(v); return reply(sent.length); };
    await planEditor.connect('p', 's', null);
    await planEditor.connect('p', 's', f.api);
  });
  afterEach(() => vi.useRealTimers());

  it('gespeicherter Stand ohne Vorschau, mit neu berechneter Wohnfläche und Signatur', () => {
    planEditor.begin('b1', 0, variant());
    expect(planEditor.committed('b1', 0)).toBeNull();
    expect(planEditor.signature('b1', 0)).toBe('');
    planEditor.push('b1', 0, move(2));
    planEditor.setPreview('b1', 0, move(3.5));
    const c = planEditor.committed('b1', 0)!;
    expect(c.res.parts![0]!.furniture[0]!.t).toBe(2);
    expect(c.sig).toMatch(/^e/);
    expect(c.res.variant.metrics.wohnflaecheM2).toBe(20);
    // derselbe Stand: dasselbe Ergebnis (gepuffert), ein weiterer Schritt ändert die Signatur
    expect(planEditor.committed('b1', 0)!.res).toBe(c.res);
    planEditor.setPreview('b1', 0, null);
    planEditor.push('b1', 0, move(2.5));
    expect(planEditor.committed('b1', 0)!.sig).not.toBe(c.sig);
  });

  it('nach dem Speichern entprellt geprüft; Ergebnis je Abschnitt, Bauteil-Ids zur Hervorhebung', async () => {
    vi.useFakeTimers();
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.units[0]!.woflvM2).toBe(20);
    expect(Array.isArray(sent[0]!.model)).toBe(true);
    expect(planEditor.checkOf('b1', 0)).toMatchObject({ status: 'done', result: { findings: [{ code: 'LBO-WC' }] } });
    expect(planEditor.checkIds('b1')).toEqual(['r1']);
    expect(planEditor.checkIds('b2')).toEqual([]);
    // Befunde der Ausgangsfassung werden nicht hervorgehoben
    reply = (n) => result(n, false);
    await planEditor.runCheck('b1:0');
    expect(planEditor.checkIds('b1')).toEqual([]);
  });

  it('veraltete Antwort wird verworfen; Zurücksetzen und neues Verbinden leeren die Prüfung', async () => {
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    let release!: () => void;
    f.api.check = (_p, _s, _b, _i, v) => new Promise((ok) => { sent.push(v); release = () => ok(result(1)); });
    const first = planEditor.runCheck('b1:0');
    expect(planEditor.checkOf('b1', 0)!.status).toBe('pending');
    planEditor.push('b1', 0, move(3));
    f.api.check = async (_p, _s, _b, _i, v) => { sent.push(v); return result(2); };
    await planEditor.runCheck('b1:0');
    release();
    await first;
    expect(planEditor.checkOf('b1', 0)!.result!.findings[0]!.message_de).toBe('Befund 2');
    await planEditor.reset('b1', 0);
    expect(planEditor.checkOf('b1', 0)).toBeNull();
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    await planEditor.runCheck('b1:0');
    expect(planEditor.checkOf('b1', 0)).not.toBeNull();
    await planEditor.connect('p', 's2', f.api);
    expect(planEditor.checkOf('b1', 0)).toBeNull();
  });

  it('Fehler der Prüfung bleibt sichtbar; ohne Operationen wird nichts geprüft', async () => {
    planEditor.begin('b1', 0, variant());
    await planEditor.runCheck('b1:0');
    expect(sent).toHaveLength(0);
    expect(planEditor.checkOf('b1', 0)).toBeNull();
    planEditor.push('b1', 0, move(2));
    f.api.check = async () => { throw new Error('503'); };
    await planEditor.runCheck('b1:0');
    expect(planEditor.checkOf('b1', 0)).toMatchObject({ status: 'error', result: null });
  });

  it('gespeicherte Bearbeitung: nach dem Laden der Ausgangsfassung einmal geprüft', async () => {
    vi.useFakeTimers();
    planEditor.begin('b1', 0, variant());
    planEditor.push('b1', 0, move(2));
    await planEditor.flush();
    await vi.advanceTimersByTimeAsync(500);
    sent = [];
    await planEditor.connect('p', 's', null);
    await planEditor.connect('p', 's', f.api);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    expect(planEditor.checkOf('b1', 0)!.status).toBe('done');
  });
});

describe('abgelehnte Operation', () => {
  it('greift eine Operation nicht, wird sie nicht gespeichert und als abgelehnt gemeldet', () => {
    planEditor.begin('bx', 0, variant());
    expect(planEditor.push('bx', 0, { op: 'door.flip', id: 'gibtsnicht', hinge: 'b' })).toBe(false);
    expect(planEditor.entry('bx', 0)!.ops).toEqual([]);
    expect(planEditor.rejected).toMatchObject({ op: 'door.flip' });
    expect(planEditor.push('bx', 0, { op: 'door.flip', id: 'd1', hinge: 'b' })).toBe(true);
    expect(planEditor.rejected).toBeNull();
  });
});

describe('Rückgängig-Schritt aus mehreren Operationen (E3: Wandzug)', () => {
  it('pushGroup: ein Schritt für Rückgängig und Wiederholen; Einzelschritte davor und danach bleiben einzeln', () => {
    planEditor.begin('bg', 0, variant());
    const ops = () => planEditor.entry('bg', 0)!.ops.map((o) => (o.op === 'furniture.move' ? o.t : o.op));
    expect(planEditor.push('bg', 0, move(1))).toBe(true);
    expect(planEditor.pushGroup('bg', 0, [move(2), move(2.5), move(3)])).toBe(true);
    expect(planEditor.push('bg', 0, move(3.5))).toBe(true);
    expect(ops()).toEqual([1, 2, 2.5, 3, 3.5]);
    planEditor.undo('bg', 0);
    expect(ops()).toEqual([1, 2, 2.5, 3]);
    planEditor.undo('bg', 0);
    expect(ops()).toEqual([1]);
    planEditor.redo('bg', 0);
    expect(ops()).toEqual([1, 2, 2.5, 3]);
    planEditor.redo('bg', 0);
    expect(ops()).toEqual([1, 2, 2.5, 3, 3.5]);
    planEditor.undo('bg', 0);
    planEditor.undo('bg', 0);
    planEditor.undo('bg', 0);
    expect(ops()).toEqual([]);
    planEditor.redo('bg', 0);
    planEditor.redo('bg', 0);
    expect(ops()).toEqual([1, 2, 2.5, 3]);
    // neuer Schritt nach Rückgängig: der Wiederholen-Stapel samt Gruppe entfällt
    planEditor.undo('bg', 0);
    planEditor.push('bg', 0, move(4));
    expect(ops()).toEqual([1, 4]);
    expect(planEditor.canRedo('bg', 0)).toBe(false);
    planEditor.undo('bg', 0);
    expect(ops()).toEqual([1]);
  });

  it('nach dem Neuladen bleibt ein Wandzug ein Schritt (Feld group wird gespeichert, compactOps fasst über Gruppen nicht zusammen)', async () => {
    const f = fakeApi();
    await planEditor.connect('p2', 's', null);
    await planEditor.connect('p2', 's', f.api);
    planEditor.begin('bg', 0, variant());
    const door = (t: number): PlanOp => ({ op: 'door.move', id: 'd1', t });
    expect(planEditor.push('bg', 0, door(1.2))).toBe(true);
    expect(planEditor.pushGroup('bg', 0, [move(2), door(1.4), move(3)])).toBe(true);
    expect(planEditor.pushGroup('bg', 0, [door(1.6), move(3.5)])).toBe(true);
    await planEditor.flush();
    const saved = f.store.get('bg:0')!.edit.ops;
    expect(saved.map((o) => o.group ?? null)).toEqual([null, 'g1', 'g1', 'g1', 'g2', 'g2']);
    // neu laden
    await planEditor.connect('p2', 's', null);
    await planEditor.connect('p2', 's', f.api);
    await planEditor.ensureBase('bg', 0);
    expect(planEditor.entry('bg', 0)!.ops).toHaveLength(6);
    planEditor.undo('bg', 0);
    expect(planEditor.entry('bg', 0)!.ops).toHaveLength(4);
    planEditor.undo('bg', 0);
    expect(planEditor.entry('bg', 0)!.ops).toEqual([door(1.2)]);
    planEditor.redo('bg', 0);
    expect(planEditor.entry('bg', 0)!.ops).toHaveLength(4);
    // neue Gruppe nach dem Neuladen: neue Kennung (g2 lag noch im Wiederholen-Stapel)
    planEditor.pushGroup('bg', 0, [move(4), door(1.8)]);
    expect(planEditor.entry('bg', 0)!.ops.slice(-2).map((o) => o.group)).toEqual(['g3', 'g3']);
    planEditor.undo('bg', 0);
    expect(planEditor.entry('bg', 0)!.ops).toHaveLength(4);
  });

  it('greift eine Operation der Gruppe nicht, wird nichts übernommen', () => {
    planEditor.begin('bh', 0, variant());
    expect(planEditor.pushGroup('bh', 0, [move(2), { op: 'door.flip', id: 'gibtsnicht', hinge: 'b' }])).toBe(false);
    expect(planEditor.entry('bh', 0)!.ops).toEqual([]);
    expect(planEditor.rejected).not.toBeNull();
  });
});

describe('Ausgangsfassung an einer schiefen Ecke im rechtwinkligen Rahmen (Nutzer 29.11.2026)', () => {
  it('rectifiedBase erkennt sie; neu berechnete Pläne im Gebäuderahmen nicht', async () => {
    const { readFileSync } = await import('node:fs');
    const { rectifiedBase } = await import('./planEditor.svelte');
    const load = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), 'utf8')) as FpVariant;
    expect(rectifiedBase(load('planModel-stufe1'))).toBe(true);
    expect(rectifiedBase(load('planModel-stufe2'))).toBe(false);
    expect(rectifiedBase(load('planModel-stufe4'))).toBe(false);
  });
  it('auf ihr greift keine Operation; „Neu anwenden“ auf einen Plan im Gebäuderahmen macht sie wieder bearbeitbar', async () => {
    const { readFileSync } = await import('node:fs');
    const load = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), 'utf8')) as FpVariant;
    const old = load('planModel-stufe1'), next = load('planModel-stufe2');
    planEditor.begin('bx', 0, old);
    const w = (old.model as unknown as FpModel[])[0]!.walls[0]!;
    expect(planEditor.push('bx', 0, { op: 'wall.move', id: w.id, delta: 0.05 })).toBe(false);
    await planEditor.rebase('bx', 0, next);
    expect(planEditor.entry('bx', 0)?.base?.key).toBe(next.key);
  });
});
