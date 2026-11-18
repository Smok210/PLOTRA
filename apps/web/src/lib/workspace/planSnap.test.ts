import { describe, expect, it } from 'vitest';
import { SNAP_KINDS, snapDirection, snapPoint, type SnapInput, type SnapKind, type SnapSegment } from './planSnap';
import { evalExpr } from './planExpr';
import { DEFAULT_SNAP, SNAP_GLYPH, SNAP_NAME, loadSnapSettings, saveSnapSettings } from './planSnapSettings';

const ALL = new Set<SnapKind>(SNAP_KINDS);
const only = (...k: SnapKind[]) => new Set<SnapKind>(k);
/** 1 cm je Pixel: Fangradius 10 px = 0,1 m */
const run = (pointer: [number, number], segments: SnapSegment[], extra: Partial<SnapInput> = {}) => snapPoint({ pointer, segments, kinds: ALL, scale: 0.01, ...extra });
const close = (p: readonly number[], q: readonly number[], d = 6) => { expect(p[0]).toBeCloseTo(q[0]!, d); expect(p[1]).toBeCloseTo(q[1]!, d); };

describe('snapPoint – je Fangart', () => {
  const wall: SnapSegment = { a: [0, 0], b: [5, 0], role: 'axis' };
  it('Endpunkt', () => {
    const r = run([5.05, 0.03], [wall]);
    expect(r.kind).toBe('endpoint');
    close(r.point, [5, 0]);
    close(r.marker!, [5, 0]);
  });
  it('Mittelpunkt', () => {
    const r = run([2.54, 0.02], [wall]);
    expect(r.kind).toBe('midpoint');
    close(r.point, [2.5, 0]);
  });
  it('Schnittpunkt zweier Strecken', () => {
    const r = run([1.05, 0.04], [wall, { a: [1, -1], b: [1, 3] }]);
    expect(r.kind).toBe('intersection');
    close(r.point, [1, 0]);
  });
  it('Lot vom Bezugspunkt auf eine Strecke, mit Hilfslinie', () => {
    const r = run([2.06, 0.05], [wall], { base: [2, 2] });
    expect(r.kind).toBe('perpendicular');
    close(r.point, [2, 0]);
    expect(r.guides[0]).toMatchObject({ kind: 'perpendicular' });
  });
  it('Wandfläche: nächster Punkt auf einer Raumkante', () => {
    const r = run([3.3, 0.05], [{ a: [0, 0], b: [5, 0], role: 'face' }]);
    expect(r.kind).toBe('face');
    close(r.point, [3.3, 0]);
  });
  it('Flucht: Verlängerung einer Strecke über ihr Ende, Hilfslinie ab dem Ende', () => {
    const r = run([3.5, 0.04], [{ a: [0, 0], b: [2, 0] }]);
    expect(r.kind).toBe('extension');
    close(r.point, [3.5, 0]);
    close(r.guides[0]!.a, [2, 0]);
  });
  it('Flucht: Ausrichtung an einem Endpunkt längs der Rahmenachsen', () => {
    const r = run([3, 1.04], [{ a: [1, 1], b: [1, 2] }]);
    expect(r.kind).toBe('extension');
    close(r.point, [3, 1]);
  });
  it('zwei Fluchten nahe am Zeiger: ihr Schnitt', () => {
    const r = run([0.04, 0.03], [{ a: [0, 5], b: [0, 6] }, { a: [5, 0], b: [6, 0] }]);
    expect(r.kind).toBe('extension');
    close(r.point, [0, 0]);
    expect(r.guides).toHaveLength(2);
  });
  it('Parallel bzw. rechtwinklig zur Bezugswand vom Bezugspunkt aus', () => {
    const d = Math.SQRT1_2;
    const r = run([2.03, 1.98], [], { base: [0, 0], refDirs: [[d, d]], kinds: only('parallel') });
    expect(r.kind).toBe('parallel');
    close(r.point, [2.005, 2.005]);
    const q = run([-1.98, 2.03], [], { base: [0, 0], refDirs: [[d, d]], kinds: only('parallel') });
    close(q.point, [-2.005, 2.005]);
  });
  it('Winkel in 15°-Schritten vom Bezugspunkt nur als Option; Standard frei', () => {
    const ptr: [number, number] = [3 * Math.cos(Math.PI / 6), 3 * Math.sin(Math.PI / 6) + 0.05];
    expect(run(ptr, [], { base: [0, 0], kinds: only('angle') }).kind).toBeNull();
    expect(run(ptr, [], { base: [0, 0], kinds: new Set(DEFAULT_SNAP.kinds) }).kind).not.toBe('step15');
    const r = run(ptr, [], { base: [0, 0], kinds: only('step15') });
    expect(r.kind).toBe('step15');
    expect((Math.atan2(r.point[1], r.point[0]) * 180) / Math.PI).toBeCloseTo(30, 6);
  });
  it('Fassadenwinkel eines schiefen Gebäudes (7°) statt 0° bzw. 15°', () => {
    const a = (7.3 * Math.PI) / 180;
    const r = run([3 * Math.cos(a), 3 * Math.sin(a)], [], { base: [0, 0], kinds: only('angle'), angles: { extraDeg: [7] } });
    expect(r.kind).toBe('angle');
    expect((Math.atan2(r.point[1], r.point[0]) * 180) / Math.PI).toBeCloseTo(7, 6);
    expect((Math.atan2(r.dir![1], r.dir![0]) * 180) / Math.PI).toBeCloseTo(7, 6);
    // rechtwinklig zur schiefen Fassade
    const b = (97.2 * Math.PI) / 180;
    const q = run([2 * Math.cos(b), 2 * Math.sin(b)], [], { base: [0, 0], kinds: only('angle'), angles: { extraDeg: [7] } });
    expect((Math.atan2(q.point[1], q.point[0]) * 180) / Math.PI).toBeCloseTo(97, 6);
  });
  it('Raster 62,5 mm als Rückfall, mit Ursprung', () => {
    const r = run([0.1, 0.2], [], { grid: { step: 0.0625 } });
    expect(r.kind).toBe('grid');
    close(r.point, [0.125, 0.1875]);
    const o = run([0.1, 0.2], [], { grid: { step: 0.0625, origin: [0.01, 0.02] } });
    close(o.point, [0.0725, 0.2075]);
  });
});

describe('snapPoint – Prioritäten, Radius, Schalter', () => {
  const short: SnapSegment = { a: [0, 0], b: [0.1, 0], role: 'face' };
  it('Endpunkt vor Mittelpunkt vor Fläche, auch wenn die Mitte näher liegt', () => {
    const r = run([0.07, 0.01], [short]);
    expect(r.kind).toBe('endpoint');
    close(r.point, [0.1, 0]);
  });
  it('abgeschaltete Fangarten greifen nicht', () => {
    expect(run([0.07, 0.01], [short], { kinds: only('midpoint', 'face') }).kind).toBe('midpoint');
    expect(run([0.07, 0.01], [short], { kinds: only('face') }).kind).toBe('face');
    const none = run([0.07, 0.01], [short], { kinds: new Set() });
    expect(none.kind).toBeNull();
    close(none.point, [0.07, 0.01]);
  });
  it('Fangradius in Bildschirmpixeln: weiter herausgezoomt fängt derselbe Abstand, näher dran nicht mehr', () => {
    const seg: SnapSegment = { a: [0, 0], b: [5, 0] };
    expect(snapPoint({ pointer: [5.3, 0.2], segments: [seg], kinds: only('endpoint'), scale: 0.05 }).kind).toBe('endpoint');
    expect(snapPoint({ pointer: [5.3, 0.2], segments: [seg], kinds: only('endpoint'), scale: 0.01 }).kind).toBeNull();
    expect(snapPoint({ pointer: [5.3, 0.2], segments: [seg], kinds: only('endpoint'), scale: 0.01, radiusPx: 40 }).kind).toBe('endpoint');
  });
  it('Schnitt geht vor Flucht und Raster', () => {
    const r = run([1.02, 0.02], [{ a: [0, 0], b: [3, 0] }, { a: [1, -2], b: [1, 2] }, { a: [-5, 0.03], b: [-4, 0.03] }], { grid: { step: 0.0625 } });
    expect(r.kind).toBe('intersection');
  });
});

describe('snapPoint – Zwangsführung und Griffe', () => {
  it('Wand senkrecht verschieben: Fläche (Griff) fängt an der Flucht einer Querwand', () => {
    // Wand auf y = 0 (Stärke 0,1), Führung längs y; Ziel: Wandfläche oben (y + 0,05) auf y = 1,5
    const r = snapPoint({
      pointer: [0, 1.43], segments: [{ a: [-2, 1.5], b: [2, 1.5] }], kinds: ALL, scale: 0.01,
      constraint: { origin: [0, 0], dir: [0, 1], reach: 1 }, handles: [[0, 0], [0, 0.05], [0, -0.05]]
    });
    expect(r.kind).toBe('intersection');
    expect(r.handle).toBe(1);
    close(r.point, [0, 1.45]);
  });
  it('Punkte werden auf die Führungsgerade gelotet; außerhalb der Reichweite nicht', () => {
    const seg = { a: [3, 0.8], b: [3, 0.8] } as SnapSegment;
    const r = snapPoint({ pointer: [0, 0.83], segments: [seg], kinds: only('endpoint'), scale: 0.01, constraint: { origin: [0, 0], dir: [0, 1], reach: 5 } });
    expect(r.kind).toBe('endpoint');
    close(r.point, [0, 0.8]);
    expect(r.guides[0]).toMatchObject({ kind: 'endpoint' });
    expect(snapPoint({ pointer: [0, 0.83], segments: [seg], kinds: only('endpoint'), scale: 0.01, constraint: { origin: [0, 0], dir: [0, 1], reach: 2 } }).kind).toBeNull();
  });
  it('Raster längs der Führung relativ zum Ursprung', () => {
    const r = snapPoint({ pointer: [0.3, 0.47], segments: [], kinds: only('grid'), scale: 0.01, constraint: { origin: [0, 0], dir: [0, 1] }, grid: { step: 0.0625, origin: [0, 0.01] } });
    close(r.point, [0, 0.4475]);
  });
  it('freie Griffe: eine Möbelecke fängt an der Raumecke, das Objekt wandert mit', () => {
    const r = snapPoint({ pointer: [0.63, 0.1], segments: [{ a: [0.1, 0.1], b: [3.9, 0.1], role: 'face' }, { a: [0.1, 0.1], b: [0.1, 3.9], role: 'face' }], kinds: ALL, scale: 0.005, handles: [[0, 0], [-0.5, 0], [0.5, 0]] });
    expect(r.kind).toBe('endpoint');
    expect(r.handle).toBe(1);
    close(r.point, [0.6, 0.1]);
  });
});

describe('snapDirection', () => {
  it('15°-Schritte, Fassadenwinkel und Bezugswand', () => {
    expect(snapDirection(31, { kinds: ALL })).toEqual({ deg: 30, kind: 'step15' });
    // Standard ohne 15°-Raster: frei, auf 0,1° gerundet
    expect(snapDirection(31.04, { kinds: new Set(DEFAULT_SNAP.kinds) })).toEqual({ deg: 31, kind: null });
    expect(snapDirection(31.06, { kinds: new Set(DEFAULT_SNAP.kinds) })).toEqual({ deg: 31.1, kind: null });
    expect(snapDirection(7.5, { kinds: ALL, extraDeg: [7] })).toEqual({ deg: 7, kind: 'angle' });
    expect(snapDirection(96, { kinds: ALL, extraDeg: [7] })).toEqual({ deg: 97, kind: 'angle' });
    expect(snapDirection(44, { kinds: ALL, refDeg: [45] })).toEqual({ deg: 45, kind: 'parallel' });
    expect(snapDirection(179, { kinds: ALL })).toEqual({ deg: 180, kind: 'step15' });
    expect(snapDirection(31, { kinds: only('grid') })).toEqual({ deg: 31, kind: null });
  });
});

describe('evalExpr (Maßeingabe)', () => {
  it('Zahlen mit Komma oder Punkt und einfache Ausdrücke', () => {
    expect(evalExpr('3,5+0,24')).toBeCloseTo(3.74, 9);
    expect(evalExpr('2*1,2')).toBeCloseTo(2.4, 9);
    expect(evalExpr('(4,2 - 0,24) / 2')).toBeCloseTo(1.98, 9);
    expect(evalExpr('-0.5')).toBeCloseTo(-0.5, 9);
    expect(evalExpr('1,25')).toBeCloseTo(1.25, 9);
    expect(evalExpr('90°')).toBe(90);
  });
  it('Einheiten bei Längen', () => {
    expect(evalExpr('350cm', { length: true })).toBeCloseTo(3.5, 9);
    expect(evalExpr('62,5 mm', { length: true })).toBeCloseTo(0.0625, 9);
    expect(evalExpr('2m', { length: true })).toBe(2);
  });
  it('ungültige Eingaben', () => {
    for (const s of ['', 'abc', '1+', '1/0', '(1', '1,2,3', 'alert(1)']) expect(evalExpr(s), s).toBeNull();
  });
});

describe('Fang-Einstellungen (lokal gespeichert)', () => {
  it('lesen und schreiben, unbekannte Arten fallen weg, kaputter Speicher ergibt die Standardwerte', () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(loadSnapSettings(st)).toEqual(DEFAULT_SNAP);
    expect(DEFAULT_SNAP.kinds).not.toContain('step15');
    saveSnapSettings({ on: false, kinds: ['grid', 'endpoint'] }, st);
    expect(loadSnapSettings(st)).toEqual({ on: false, kinds: ['endpoint', 'grid'] });
    mem.set('plotra.planSnap.v1', '{"on":true,"kinds":["endpoint","quatsch"]}');
    expect(loadSnapSettings(st).kinds).toEqual(['endpoint']);
    mem.set('plotra.planSnap.v1', '{kaputt');
    expect(loadSnapSettings(st)).toEqual(DEFAULT_SNAP);
    const throwing = { getItem: () => { throw new Error('gesperrt'); }, setItem: () => { throw new Error('gesperrt'); } };
    expect(loadSnapSettings(throwing)).toEqual(DEFAULT_SNAP);
    expect(() => saveSnapSettings(DEFAULT_SNAP, throwing)).not.toThrow();
    for (const k of SNAP_KINDS) { expect(SNAP_GLYPH[k]).toMatch(/^M/); expect(SNAP_NAME[k]).toBeTruthy(); }
  });
});
