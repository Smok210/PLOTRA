// Standort-Tool: Speicher im Browser – Speichern der Änderungen (Reihenfolge, Fehler, Wiederholen, Grenzen),
// erneutes Abfragen beim Betreten des Schritts und Freigabe-Link ohne Anmeldung. Kein Netz: http und Socket sind ersetzt.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  class ApiError extends Error {
    status: number;
    body: Record<string, unknown> = {};
    constructor(status: number, message = 'x') {
      super(message);
      this.status = status;
    }
  }
  /** Socket-Ereignisse: Test löst sie selbst aus */
  const handlers = new Map<string, (p: unknown) => void>();
  return {
    ApiError,
    handlers,
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
    notify: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
  };
});

vi.mock('../api/http', () => ({
  ApiError: h.ApiError,
  TIMEOUT: { default: 10_000, long: 60_000 },
  http: { get: h.get, put: h.put, post: h.post }
}));
vi.mock('../socket', () => ({
  on: (ev: string, fn: (p: unknown) => void) => {
    h.handlers.set(ev, fn);
    return () => h.handlers.delete(ev);
  }
}));
vi.mock('../stores/ui', () => ({ notify: h.notify, storage: { get: (_k: string, f: unknown) => f, set: () => {} } }));

import { siteMap, EDIT_LIMITS, asMapView } from './siteMap.svelte';
import type { SiteMap, SiteMapEdits, Sketch } from './siteMapTypes';

/** kleinster Plan, den der Speicher braucht (Fingerabdruck: Revision, Zeit, Bezugspunkt) */
const fakeMap = (origin: [number, number], computedAt = '2026-11-18T10:00:00Z') =>
  ({ revision: 3, computedAt, base: { origin }, structure: { axes: [], corridors: [] } }) as unknown as SiteMap;

const sketch = (id: string): Sketch => ({ id, kind: 'line', pts: [0, 0, 10, 10], tone: 'accent' });
const serverEdits: SiteMapEdits = { hidden: [], moved: {}, sketches: [sketch('server')] };
/** offenes Versprechen, das der Test selbst einlöst */
function deferred<T = unknown>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.get.mockResolvedValue({ status: 'ready', map: null, edits: serverEdits });
  h.put.mockResolvedValue({ edits: serverEdits });
  siteMap.open('p1', true);
  await flush();
});
afterEach(() => {
  h.put.mockResolvedValue({});
  siteMap.close();
  vi.useRealTimers();
});

describe('siteMap store – saving edits', () => {
  it('sends one PUT at a time and always the newest state, in order', async () => {
    const first = deferred();
    h.put.mockReturnValueOnce(first.promise);
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put).toHaveBeenCalledTimes(1);
    expect(siteMap.saveState).toBe('saving');

    siteMap.addSketch(sketch('b'));
    siteMap.addSketch(sketch('c'));
    await vi.advanceTimersByTimeAsync(800);
    // der erste ist noch unterwegs: kein zweiter PUT, der ihn überholen könnte
    expect(h.put).toHaveBeenCalledTimes(1);

    first.resolve({});
    await flush();
    expect(h.put).toHaveBeenCalledTimes(2);
    const body = h.put.mock.calls[1]![1] as SiteMapEdits;
    expect(body.sketches.map((s) => s.id)).toEqual(['server', 'a', 'b', 'c']);
    await flush();
    expect(siteMap.saveState).toBe('saved');
  });

  it('keeps a failed save, reports it once, retries and keeps local edits over the server state', async () => {
    h.put.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new h.ApiError(502));
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    await flush();
    expect(siteMap.saveState).toBe('failed');
    expect(h.notify.error).toHaveBeenCalledTimes(1);

    // ein Neuladen in der Zwischenzeit überschreibt die nicht gespeicherte Skizze nicht
    await siteMap.load();
    expect(siteMap.edits.sketches.map((s) => s.id)).toContain('a');

    await vi.advanceTimersByTimeAsync(2000); // 2. Versuch: 502
    await flush();
    expect(h.put).toHaveBeenCalledTimes(2);
    expect(h.notify.error).toHaveBeenCalledTimes(1);
    expect(siteMap.saveState).toBe('failed');

    await vi.advanceTimersByTimeAsync(5000); // 3. Versuch gelingt
    await flush();
    expect(h.put).toHaveBeenCalledTimes(3);
    expect((h.put.mock.calls[2]![1] as SiteMapEdits).sketches.map((s) => s.id)).toContain('a');
    expect(siteMap.saveState).toBe('saved');
    expect(h.notify.success).toHaveBeenCalledTimes(1);
  });

  it('“save again” sends immediately', async () => {
    h.put.mockRejectedValueOnce(new Error('network'));
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    await flush();
    expect(siteMap.saveState).toBe('failed');
    await siteMap.flushEdits();
    expect(h.put).toHaveBeenCalledTimes(2);
    expect(siteMap.saveState).toBe('saved');
  });

  it('a rejected save (400) is reported, not retried, and the server state is restored', async () => {
    h.put.mockRejectedValueOnce(new h.ApiError(400, 'Invalid site map edits'));
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    await flush();
    expect(h.notify.error).toHaveBeenCalledTimes(1);
    expect(siteMap.saveState).toBe('saved');
    expect(siteMap.edits.sketches.map((s) => s.id)).toEqual(['server']);
    expect(siteMap.canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.put).toHaveBeenCalledTimes(1);
  });

  it('lost write access (403) stops editing', async () => {
    h.put.mockRejectedValueOnce(new h.ApiError(403));
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    await flush();
    expect(siteMap.canEdit).toBe(false);
    expect(siteMap.undoEdits()).toBe(false);
  });

  it('refuses edits beyond the server limits instead of showing them as saved', () => {
    siteMap.setEdits({ hidden: [], moved: {}, sketches: Array.from({ length: EDIT_LIMITS.sketches }, (_, i) => sketch(`s${i}`)) });
    expect(siteMap.addSketch(sketch('one-too-many'))).toBe(false);
    expect(siteMap.edits.sketches).toHaveLength(EDIT_LIMITS.sketches);
    expect(h.notify.warning).toHaveBeenCalledTimes(1);

    const moved = Object.fromEntries(Array.from({ length: EDIT_LIMITS.moved }, (_, i) => [`ax${i}`, [0, 0, 1, 1]]));
    siteMap.setEdits({ hidden: [], moved, sketches: [] });
    expect(siteMap.moveShape('ax0', [0, 0, 2, 2])).toBe(true); // schon verschoben: zählt nicht neu
    expect(siteMap.moveShape('new-axis', [0, 0, 2, 2])).toBe(false);
    expect(siteMap.moveShape('ax1', new Array(EDIT_LIMITS.coords + 2).fill(0))).toBe(false);
  });
});

describe('siteMap store – loading', () => {
  it('revalidate asks again only when the last answer is stale', async () => {
    expect(h.get).toHaveBeenCalledTimes(1);
    siteMap.revalidate();
    expect(h.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3500);
    siteMap.revalidate();
    await flush();
    expect(h.get).toHaveBeenCalledTimes(2);
  });

  it('a shared link without token loads nothing and explains that the analysis is not shared', async () => {
    siteMap.close();
    vi.clearAllMocks();
    siteMap.open('p2', false, true, 'ev1');
    await flush();
    expect(h.get).not.toHaveBeenCalled();
    expect(siteMap.sharedView).toBe(true);
    expect(siteMap.status).toBe('unavailable');
    expect(siteMap.reason).toBe('not-shared');
    expect(siteMap.canEdit).toBe(false);
  });

  it('a shared link reads the plan read-only via the share token; 404 means not shared', async () => {
    siteMap.close();
    vi.clearAllMocks();
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap([13.7, 51.06]), edits: serverEdits });
    siteMap.open('p2', false, true, 'ev1', 'tok');
    await flush();
    expect(h.get).toHaveBeenCalledWith('/shared/project/evaluation/ev1/site-map', expect.objectContaining({ query: { token: 'tok' }, anonymous: true }));
    expect(siteMap.status).toBe('ready');
    expect(siteMap.map?.base.origin).toEqual([13.7, 51.06]);
    // Bearbeiten bleibt aus: nichts wird gesendet
    siteMap.addSketch(sketch('x'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.put).not.toHaveBeenCalled();

    siteMap.close();
    h.get.mockRejectedValueOnce(new h.ApiError(404));
    siteMap.open('p2', false, true, 'ev1', 'tok');
    await flush();
    expect(siteMap.status).toBe('unavailable');
    expect(siteMap.reason).toBe('not-shared');
  });

  it('keeps the same map object when the server answers with an unchanged plan', async () => {
    h.get.mockResolvedValue({ status: 'ready', map: fakeMap([13.7, 51.06]), edits: serverEdits });
    await siteMap.load();
    const first = siteMap.map;
    const firstEdits = siteMap.edits;
    // gleicher Stand, neues Objekt aus JSON
    h.get.mockResolvedValue({ status: 'ready', map: fakeMap([13.7, 51.06]), edits: structuredClone(serverEdits) });
    await siteMap.load();
    expect(siteMap.map).toBe(first);
    expect(siteMap.edits).toBe(firstEdits);
    // neu berechnet: neues Objekt
    h.get.mockResolvedValue({ status: 'ready', map: fakeMap([13.7, 51.06], '2026-11-19T10:00:00Z'), edits: serverEdits });
    await siteMap.load();
    expect(siteMap.map).not.toBe(first);
  });

  it('drops a slow answer of the previous scenario', async () => {
    siteMap.close();
    vi.clearAllMocks();
    const slowA = deferred();
    h.get.mockReturnValueOnce(slowA.promise);
    siteMap.open('p1', true, false, 'A');
    await flush();
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap([2, 2]), edits: serverEdits });
    siteMap.open('p1', true, false, 'B');
    await flush();
    expect(siteMap.map?.base.origin).toEqual([2, 2]);
    // Antwort für A (rechnet noch) kommt zuletzt: verworfen, auch ihr 8-s-Nachsehen
    slowA.resolve({ status: 'running', map: fakeMap([1, 1]), edits: { hidden: ['a'], moved: {}, sketches: [] } });
    await flush();
    expect(siteMap.map?.base.origin).toEqual([2, 2]);
    expect(siteMap.edits.hidden).toEqual([]);
    expect(siteMap.status).toBe('ready');
    const calls = h.get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.get.mock.calls.length).toBe(calls);
  });

  it('ignores plot changes of another scenario', async () => {
    siteMap.close();
    vi.clearAllMocks();
    siteMap.open('p1', true, false, 'A');
    await flush();
    expect(h.get).toHaveBeenCalledTimes(1);
    h.handlers.get('siteMapUpdated')!({ projectId: 'p1', evaluationId: 'B', reason: 'plot' });
    await flush();
    expect(h.get).toHaveBeenCalledTimes(1);
    h.handlers.get('siteMapUpdated')!({ projectId: 'p1', evaluationId: 'A', reason: 'plot' });
    await flush();
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(h.get.mock.calls[1]![0]).toBe('/site-map/p1?scenario=A');
  });
});

describe('siteMap store – recalculate', () => {
  it('reports the hourly limit with the waiting time', async () => {
    const err = new h.ApiError(429);
    err.body = { retryAfter: 600 };
    h.post.mockRejectedValueOnce(err);
    await siteMap.refresh();
    expect(h.notify.warning).toHaveBeenCalledTimes(1);
    expect(String(h.notify.warning.mock.calls[0]![0])).toContain('10');
    expect(siteMap.status).not.toBe('running');
  });

  it('reports other failures', async () => {
    h.post.mockRejectedValueOnce(new h.ApiError(500));
    await siteMap.refresh();
    expect(h.notify.error).toHaveBeenCalledTimes(1);
    expect(siteMap.status).not.toBe('running');
  });

  it('“no plot” from the server is shown, not a spinner', async () => {
    h.post.mockResolvedValueOnce({ status: 'unavailable', reason: 'no-plot' });
    await siteMap.refresh();
    expect(siteMap.status).toBe('unavailable');
    expect(siteMap.reason).toBe('no-plot');
  });
});

describe('siteMap store – frame of edits', () => {
  it('saves edits in the frame of the plan they were drawn on, even after a scenario switch', async () => {
    siteMap.close();
    vi.clearAllMocks();
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap([13.7, 51.06]), edits: serverEdits });
    siteMap.open('p1', true, false, 'A');
    await flush();
    siteMap.addSketch(sketch('a'));
    // Wechsel innerhalb der 0,8 s: die offene Änderung geht sofort, mit Variante und Bezugspunkt von A
    h.get.mockResolvedValue({ status: 'ready', map: fakeMap([13.8, 51.1]), edits: serverEdits });
    siteMap.open('p1', true, false, 'B');
    await flush();
    expect(h.put).toHaveBeenCalledTimes(1);
    expect(h.put.mock.calls[0]![0]).toBe('/site-map/p1/edits?scenario=A&origin=13.7,51.06');
    // danach die Änderungen im Rahmen von B neu holen
    await flush();
    expect(h.get.mock.calls.at(-1)![0]).toBe('/site-map/p1?scenario=B');
    expect(siteMap.canUndo).toBe(false);
  });

  // Versatz in Metern zwischen zwei Bezugspunkten (gleiche Formel wie der Server: lokale Meter um den Bezugspunkt)
  const shift = (from: [number, number], to: [number, number]) => {
    const k = (Math.PI / 180) * 6371008.8;
    return [(from[0] - to[0]) * k * Math.cos((to[1] * Math.PI) / 180), (from[1] - to[1]) * k];
  };

  it('map reloads with a new origin while an edit is in flight: older sketches are reframed before the next save', async () => {
    siteMap.close();
    vi.clearAllMocks();
    const A: [number, number] = [13.7, 51.06], B: [number, number] = [13.701, 51.061];
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap(A), edits: { hidden: [], moved: {}, sketches: [] }, editsVersion: 1 });
    siteMap.open('p1', true, false, 'A');
    await flush();
    const save = deferred();
    h.put.mockReturnValueOnce(save.promise);
    siteMap.addSketch(sketch('old'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put).toHaveBeenCalledTimes(1);
    // Kollege ändert die Grenze: Plan kommt mit neuem Schwerpunkt, während der PUT unterwegs ist
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap(B, '2026-11-18T11:00:00Z'), edits: { hidden: [], moved: {}, sketches: [sketch('old')] }, editsVersion: 2 });
    h.handlers.get('siteMapUpdated')!({ projectId: 'p1', evaluationId: 'A' });
    await flush();
    expect(siteMap.map?.base.origin).toEqual(B);
    const [dx, dy] = shift(A, B);
    const old = siteMap.edits.sketches.find((x) => x.id === 'old')!;
    expect(old.pts[0]).toBeCloseTo(dx, 0);
    expect(old.pts[1]).toBeCloseTo(dy, 0);
    save.resolve({ edits: { hidden: [], moved: {}, sketches: [sketch('old')] }, version: 2, merged: false });
    await flush();
    // nächste Skizze: alles im Rahmen von B gespeichert, die alte Skizze am selben Ort der Stadt
    h.put.mockResolvedValueOnce({ edits: serverEdits, version: 3, merged: false });
    siteMap.addSketch(sketch('new'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put).toHaveBeenCalledTimes(2);
    expect(h.put.mock.calls[1]![0]).toContain('origin=13.701,51.061');
    const body = h.put.mock.calls[1]![1] as SiteMapEdits;
    const sentOld = body.sketches.find((x) => x.id === 'old')!;
    expect(sentOld.pts[0]).toBeCloseTo(dx, 0);
    expect(sentOld.pts[1]).toBeCloseTo(dy, 0);
    expect(body.sketches.find((x) => x.id === 'new')!.pts).toEqual([0, 0, 10, 10]);
  });

  it('failed save, scenario switch to another boundary, new sketch: the retried PUT holds coordinates of its own origin', async () => {
    siteMap.close();
    vi.clearAllMocks();
    const A: [number, number] = [13.7, 51.06], B: [number, number] = [13.71, 51.07];
    h.get.mockResolvedValueOnce({ status: 'ready', map: fakeMap(A), edits: { hidden: [], moved: {}, sketches: [] } });
    siteMap.open('p1', true, false, 'A');
    await flush();
    h.put.mockRejectedValue(new h.ApiError(0));
    siteMap.addSketch(sketch('old'));
    await vi.advanceTimersByTimeAsync(800);
    expect(siteMap.saveState).toBe('failed');
    // Wechsel zu B (andere Grenze): Plan von B, Änderungen bleiben offen
    h.get.mockResolvedValue({ status: 'ready', map: fakeMap(B), edits: { hidden: [], moved: {}, sketches: [] } });
    siteMap.open('p1', true, false, 'B');
    await flush();
    await flush();
    expect(siteMap.map?.base.origin).toEqual(B);
    siteMap.addSketch(sketch('new'));
    // wieder online
    h.put.mockReset();
    h.put.mockResolvedValue({ version: 5, merged: false });
    await vi.advanceTimersByTimeAsync(60_000);
    const last = h.put.mock.calls.at(-1)!;
    const body = last[1] as SiteMapEdits;
    const [dx, dy] = shift(A, B);
    expect(last[0]).toContain('origin=13.71,51.07');
    const sentOld = body.sketches.find((x) => x.id === 'old')!;
    expect(sentOld.pts[0]).toBeCloseTo(dx, 0);
    expect(sentOld.pts[1]).toBeCloseTo(dy, 0);
    expect(body.sketches.find((x) => x.id === 'new')!.pts).toEqual([0, 0, 10, 10]);
  });

  it('sends the edits version as ?base= and takes over merged edits of others', async () => {
    siteMap.close();
    h.get.mockResolvedValue({ status: 'ready', map: null, edits: serverEdits, editsVersion: 7 });
    siteMap.open('p1', true);
    await flush();
    const merged: SiteMapEdits = { hidden: [], moved: {}, sketches: [sketch('server'), sketch('other'), sketch('mine')] };
    h.put.mockResolvedValueOnce({ edits: merged, version: 9, merged: true });
    siteMap.addSketch(sketch('mine'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls[0]![0]).toContain('base=7');
    expect(siteMap.edits.sketches.map((x) => x.id)).toEqual(['server', 'other', 'mine']);
    h.put.mockResolvedValueOnce({ edits: merged, version: 10, merged: false });
    siteMap.removeShape('other');
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls[1]![0]).toContain('base=9');
  });

  it('a conflict (409) shows the server state instead of retrying', async () => {
    const err = new h.ApiError(409);
    err.body = { edits: { hidden: [], moved: {}, sketches: [sketch('theirs')] }, version: 42 };
    h.put.mockRejectedValueOnce(err);
    siteMap.addSketch(sketch('mine'));
    await vi.advanceTimersByTimeAsync(800);
    expect(siteMap.edits.sketches.map((x) => x.id)).toEqual(['theirs']);
    expect(siteMap.saveState).toBe('saved');
    expect(h.notify.warning).toHaveBeenCalled();
    h.put.mockResolvedValueOnce({ edits: serverEdits, version: 43, merged: false });
    siteMap.addSketch(sketch('again'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls.at(-1)![0]).toContain('base=42');
  });
});

describe('siteMap store – concurrent edits (merge protocol and undo)', () => {
  const ids = () => siteMap.edits.sketches.map((x) => x.id);
  const bodyIds = (call: number) => (h.put.mock.calls[call]![1] as SiteMapEdits).sketches.map((x) => x.id);
  async function reopen(version: number) {
    siteMap.close();
    vi.clearAllMocks();
    h.get.mockResolvedValue({ status: 'ready', map: null, edits: serverEdits, editsVersion: version });
    siteMap.open('p1', true);
    await flush();
  }

  it('a change made while a PUT is in flight goes out on the version that PUT created (deleted sketch stays deleted)', async () => {
    await reopen(4);
    const first = deferred();
    h.put.mockReturnValueOnce(first.promise);
    siteMap.addSketch(sketch('revA'));
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls[0]![0]).toContain('base=4');
    // während der erste PUT unterwegs ist, die Skizze wieder löschen
    siteMap.removeShape('revA');
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put).toHaveBeenCalledTimes(1);
    h.put.mockResolvedValueOnce({ edits: serverEdits, version: 6, merged: false });
    first.resolve({ edits: { ...serverEdits, sketches: [sketch('server'), sketch('revA')] }, version: 5, merged: false });
    await flush();
    expect(h.put).toHaveBeenCalledTimes(2);
    expect(h.put.mock.calls[1]![0]).toContain('base=5');
    expect(bodyIds(1)).toEqual(['server']);
    expect(ids()).toEqual(['server']);
  });

  it('a merged answer while newer edits wait rebases them on the server state', async () => {
    await reopen(7);
    const first = deferred();
    h.put.mockReturnValueOnce(first.promise);
    siteMap.addSketch(sketch('a'));
    await vi.advanceTimersByTimeAsync(800);
    siteMap.addSketch(sketch('b'));
    h.put.mockResolvedValueOnce({ edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('other'), sketch('a'), sketch('b')] }, version: 10, merged: false });
    first.resolve({ edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('other'), sketch('a')] }, version: 9, merged: true });
    await flush();
    // die Skizze des anderen ist sofort zu sehen und geht mit dem nächsten PUT auf Fassung 9 hinaus
    expect(ids()).toEqual(['server', 'other', 'a', 'b']);
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls[1]![0]).toContain('base=9');
    expect(bodyIds(1)).toEqual(['server', 'other', 'a', 'b']);
  });

  it('close() waits for the PUT in flight and sends the last state on its version', async () => {
    await reopen(4);
    const first = deferred();
    h.put.mockReturnValueOnce(first.promise);
    siteMap.addSketch(sketch('revA'));
    await vi.advanceTimersByTimeAsync(800);
    siteMap.removeShape('revA');
    siteMap.close();
    expect(h.put).toHaveBeenCalledTimes(1);
    first.resolve({ edits: { ...serverEdits, sketches: [sketch('server'), sketch('revA')] }, version: 5, merged: false });
    await flush();
    expect(h.put).toHaveBeenCalledTimes(2);
    expect(h.put.mock.calls[1]![0]).toContain('base=5');
    expect(bodyIds(1)).toEqual(['server']);
  });

  it('undo after a live change of a colleague only takes back the own change', async () => {
    await reopen(7);
    h.put.mockResolvedValueOnce({ edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('s1')] }, version: 8, merged: false });
    siteMap.addSketch(sketch('s1'));
    await vi.advanceTimersByTimeAsync(800);
    // Kollege zeichnet S2 und blendet eine Achse aus – kommt live an
    h.handlers.get('siteMapEditsUpdated')!({ projectId: 'p1', version: 9, edits: { hidden: ['ax1'], moved: {}, sketches: [sketch('server'), sketch('s1'), sketch('s2')] } });
    expect(ids()).toEqual(['server', 's1', 's2']);
    expect(siteMap.canUndo).toBe(true);
    h.put.mockResolvedValueOnce({ edits: { hidden: ['ax1'], moved: {}, sketches: [sketch('server'), sketch('s2')] }, version: 10, merged: false });
    expect(siteMap.undoEdits()).toBe(true);
    expect(ids()).toEqual(['server', 's2']);
    expect(siteMap.edits.hidden).toEqual(['ax1']);
    await vi.advanceTimersByTimeAsync(800);
    expect(h.put.mock.calls.at(-1)![0]).toContain('base=9');
    expect((h.put.mock.calls.at(-1)![1] as SiteMapEdits).sketches.map((x) => x.id)).toEqual(['server', 's2']);
    expect((h.put.mock.calls.at(-1)![1] as SiteMapEdits).hidden).toEqual(['ax1']);
    // Wiederholen bringt S1 zurück, S2 bleibt
    expect(siteMap.redoEdits()).toBe(true);
    expect(ids().sort()).toEqual(['s1', 's2', 'server']);
  });

  it('undo after a merged answer keeps the merged-in sketch of the colleague', async () => {
    await reopen(7);
    h.put.mockResolvedValueOnce({ edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('other'), sketch('mine')] }, version: 9, merged: true });
    siteMap.addSketch(sketch('mine'));
    await vi.advanceTimersByTimeAsync(800);
    expect(ids()).toEqual(['server', 'other', 'mine']);
    siteMap.undoEdits();
    expect(ids()).toEqual(['server', 'other']);
  });

  it('ignores a late event of an older version', async () => {
    await reopen(7);
    h.put.mockResolvedValueOnce({ edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('a'), sketch('b')] }, version: 9, merged: false });
    siteMap.addSketch(sketch('a'));
    siteMap.addSketch(sketch('b'));
    await vi.advanceTimersByTimeAsync(800);
    h.handlers.get('siteMapEditsUpdated')!({ projectId: 'p1', version: 8, edits: { hidden: [], moved: {}, sketches: [sketch('server'), sketch('a')] } });
    expect(ids()).toEqual(['server', 'a', 'b']);
  });
});

describe('siteMap store – sketch tone', () => {
  it('new sketches default to ink; violet stays an explicit choice', async () => {
    const { DEFAULT_SKETCH_TONE } = await import('./siteMap.svelte');
    expect(DEFAULT_SKETCH_TONE).toBe('ink');
    expect(siteMap.sketchTone).toBe('ink');
  });
});

describe('Ansicht aus gespeicherten Einstellungen', () => {
  it('entfallene Ansicht „scan“ und Unbekanntes → Erreichbarkeit', () => {
    expect(asMapView('scan')).toBe('reach');
    expect(asMapView(undefined)).toBe('reach');
    expect(asMapView('network')).toBe('network');
  });
  it('Luftlinien-Ringe: Standard aus, Zuschaltung über setAirRings', () => {
    expect(siteMap.airRings).toBe(false);
    siteMap.setAirRings(true);
    expect(siteMap.airRings).toBe(true);
    expect(siteMap.currentSheet('reach').rings).toBe(true);
    expect(siteMap.currentSheet('routes').rings).toBeUndefined();
    siteMap.setAirRings(false);
  });
  it('Gebäude: Standard an, ausblendbar (nur Blöcke zwischen den Straßen)', () => {
    expect(siteMap.buildings).toBe(true);
    siteMap.setBuildings(false);
    expect(siteMap.buildings).toBe(false);
    siteMap.setBuildings(true);
  });
});
