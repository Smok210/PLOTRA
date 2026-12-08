import { describe, expect, it } from 'vitest';
import { SNAP_KINDS, snapAngle, type AngleCandidate, type SnapKind } from './planSnap';
import { normDelta, rotateClick, rotatePickPivot, rotatePointer, rotateStart, rotateStep, rotateTyped, rotatePoint, type AngleSnapper } from './planRotate';
import { furnitureAngleCandidates, furnitureCenter, furnitureRotateHandle, rotateFurnitureAbout, angleGuides } from './planRotateBind';
import { DEFAULT_SNAP } from './planSnapSettings';
import type { FpModel, FpModelFurniture, FpModelPt } from './floorPlanDto';

const ALL = new Set<SnapKind>(SNAP_KINDS);
const DEF = new Set<SnapKind>(DEFAULT_SNAP.kinds);
const at = (deg: number, r = 2): FpModelPt => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r];

describe('Zustandsmaschine Drehen (Klick – Bewegen – Klick)', () => {
  it('um die Mitte: Bezugsstrahl am Griff, Drehung folgt dem Zeiger, Klick übernimmt', () => {
    let s = rotateStart([0, 0], 10, { start: at(0) });
    expect(s.phase).toBe('angle');
    s = rotatePointer(s, at(33.33));
    expect(s.delta).toBeCloseTo(33.3, 6);
    s = rotatePointer(s, at(-170));
    expect(s.delta).toBeCloseTo(-170, 6);
    const r = rotateClick(s, at(45));
    expect(r.state).toBeNull();
    expect(r.commit).toBeCloseTo(45, 6);
  });
  it('ohne Griff: der erste Zeiger weit genug vom Drehpunkt wird Bezugsstrahl (kein Sprung)', () => {
    let s = rotateStart([0, 0], 0);
    s = rotatePointer(s, [0.01, 0], undefined, 0.1);
    expect(s.ref).toBeNull();
    s = rotatePointer(s, at(80), undefined, 0.1);
    expect(s.delta).toBe(0);
    s = rotatePointer(s, at(100), undefined, 0.1);
    expect(s.delta).toBeCloseTo(20, 6);
  });
  it('Drehpunkt per erstem Klick (Basispunkt), dann Winkel', () => {
    let s = rotateStart([0, 0], 0, { pickPivot: true });
    expect(s.phase).toBe('pivot');
    expect(rotatePointer(s, [5, 5]).delta).toBe(0);
    const c = rotateClick(s, [1, 1]);
    expect(c.commit).toBeNull();
    s = c.state!;
    expect(s.pivot).toEqual([1, 1]);
    s = rotatePointer(s, [3, 1]);
    s = rotatePointer(s, [1, 3]);
    expect(s.delta).toBeCloseTo(90, 6);
    expect(rotatePickPivot(s).phase).toBe('pivot');
  });
  it('Winkel frei auf 0,1°, eingetippt bzw. in 90°-Schritten; normiert auf (−180, 180]', () => {
    let s = rotateStart([0, 0], 0, { start: at(0) });
    s = rotatePointer(s, at(12.345));
    expect(s.delta).toBeCloseTo(12.3, 6);
    s = rotateTyped(s, 27.46);
    expect(s.delta).toBeCloseTo(27.5, 6);
    // eingetippt: der Zeiger ändert ihn nicht mehr
    expect(rotatePointer(s, at(80)).delta).toBeCloseTo(27.5, 6);
    expect(rotateStep(rotateStep(s, 90), 90).delta).toBeCloseTo(-152.5, 6);
    expect(normDelta(540)).toBe(180);
    expect(normDelta(-190)).toBe(170);
  });
  it('der Fang wirkt auf den absoluten Winkel (Ausgangswinkel + Drehung)', () => {
    const snap: AngleSnapper = (d) => snapAngle(d, [{ deg: 45, kind: 'parallel' }], { kinds: ALL, period: 90 });
    let s = rotateStart([0, 0], 10, { start: at(0) });
    s = rotatePointer(s, at(34), snap);
    expect(s.delta).toBeCloseTo(35, 6);
    expect(s.snap?.kind).toBe('parallel');
    expect(rotatePoint([1, 0], [0, 0], 90)[1]).toBeCloseTo(1, 9);
  });
});

describe('snapAngle (Winkelfang)', () => {
  const wall: AngleCandidate = { deg: 0, kind: 'parallel', ref: { a: [0, 0], b: [4, 0] } };
  it('parallel und – mit Periode 90 – rechtwinklig zu einer Wand, innerhalb ±1,5°', () => {
    expect(snapAngle(1.2, [wall], { kinds: DEF })).toMatchObject({ deg: 0, kind: 'parallel' });
    expect(snapAngle(181.4, [wall], { kinds: DEF })).toMatchObject({ deg: 180, kind: 'parallel' });
    expect(snapAngle(89, [wall], { kinds: DEF, period: 90 })).toMatchObject({ deg: 90, kind: 'parallel' });
    expect(snapAngle(89, [wall], { kinds: DEF })).toMatchObject({ deg: 89, kind: null });
    expect(snapAngle(2.04, [wall], { kinds: DEF })).toEqual({ deg: 2, kind: null, cand: null });
  });
  it('schiefe Außenwand 7° als Fassadenwinkel; nächster Kandidat gewinnt, Bezugswand bevorzugt', () => {
    const facade: AngleCandidate = { deg: 7, kind: 'angle' };
    expect(snapAngle(6.2, [wall, facade], { kinds: DEF, period: 90 })).toMatchObject({ deg: 7, kind: 'angle' });
    expect(snapAngle(97.9, [wall, facade], { kinds: DEF, period: 90 })).toMatchObject({ deg: 97, kind: 'angle' });
    const other: AngleCandidate = { deg: 31, kind: 'parallel' }, ref: AngleCandidate = { deg: 32.6, kind: 'parallel', bias: 0.5 };
    expect(snapAngle(31.9, [other, ref], { kinds: DEF }).cand).toBe(ref);
  });
  it('Möbel daneben; ausgeschaltete Fangarten und 15°-Schritte nur als Option', () => {
    const chair: AngleCandidate = { deg: 123.4, kind: 'parallel' };
    expect(snapAngle(-55.9, [chair], { kinds: DEF })).toMatchObject({ deg: -56.6, kind: 'parallel' });
    expect(snapAngle(-55.9, [chair], { kinds: new Set<SnapKind>(['grid']) }).kind).toBeNull();
    expect(snapAngle(44.3, [], { kinds: DEF }).kind).toBeNull();
    expect(snapAngle(44.3, [], { kinds: ALL })).toMatchObject({ deg: 45, kind: 'step15' });
  });
});

/** Raum 4 × 4 m, Außenwände 0,2 m, Südwand um 7° geneigt, Bett an der Westwand, Stuhl daneben */
function room(): FpModel {
  const w = (id: string, a: FpModelPt, b: FpModelPt, kind: 'aussen' | 'innen' = 'aussen') => ({ id, a, b, thickness: 0.2, kind, tragend: true });
  const bed: FpModelFurniture = { id: 'f1', type: 'bett', roomId: 'r1', refWallId: 'wst', t: 2, offset: -0.1, rotation: 270, w: 1, d: 2 };
  const chair: FpModelFurniture = { id: 'f2', type: 'stuhl', roomId: 'r1', refWallId: 'o', t: 1, offset: 0.1, rotation: 70, w: 0.45, d: 0.45 };
  return {
    frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
    walls: [w('s', [0, 0], [4, 4 * Math.tan((7 * Math.PI) / 180)]), w('o', [4, 0.49], [4, 4]), w('n', [4, 4], [0, 4]), w('wst', [0, 4], [0, 0]), w('i', [2, 4], [2, 3.2], 'innen')],
    doors: [], windows: [], furniture: [bed, chair], balconies: [],
    rooms: [{ id: 'r1', type: 'ZIMMER', unitId: 'u1', wallIds: ['s', 'o', 'n', 'wst'], at: [2, 2], areaM2: 14 }]
  };
}

describe('Möbel drehen', () => {
  it('Kandidaten: Wände in Reichweite (Außenwand 7° als Fassadenwinkel, Bezugswand bevorzugt), Möbel daneben', () => {
    const p = room();
    const f = p.furniture[0]!;
    const c = furnitureCenter(p, f)!;
    const cands = furnitureAngleCandidates(p, f, c);
    expect(cands.find((x) => Math.abs(x.deg - 7) < 1e-6)?.kind).toBe('angle');
    expect(cands.find((x) => x.ref?.a === p.walls[3]!.a)?.bias).toBeLessThan(1);
    expect(cands.some((x) => x.deg === 70)).toBe(true);
    // weit weg: nur die Bezugswand bleibt
    expect(furnitureAngleCandidates(p, f, [40, 40]).length).toBe(1);
  });
  it('um die Mitte: Drehung stimmt, Wandklemmung bleibt; der Fang rastet an der schiefen Wand ein', () => {
    const p = room();
    const f = p.furniture[0]!;
    const c = furnitureCenter(p, f)!;
    const snap: AngleSnapper = (d) => snapAngle(d, furnitureAngleCandidates(p, f, c), { kinds: DEF, period: 90 });
    let s = rotateStart(c, f.rotation, { start: furnitureRotateHandle(p, f, 0.3) });
    const h = furnitureRotateHandle(p, f, 0.3)!;
    // Griff um ~6,4° um die Mitte drehen → rastet bei 7° (rechtwinklig zur Südwand)
    s = rotatePointer(s, rotatePoint(h, c, 6.4), snap);
    expect(s.snap?.kind).toBe('angle');
    expect(s.delta).toBeCloseTo(7, 6);
    const pl = rotateFurnitureAbout(p, f, c, s.delta)!;
    expect(pl.rotation).toBeCloseTo(277, 3);
    const c2 = furnitureCenter(p, { ...f, ...pl })!;
    // Wandklemmung bleibt: die gedrehte Ecke würde in die Westwand ragen, das Bett rückt von ihr weg (nie hinein)
    expect(c2[0]).toBeGreaterThanOrEqual(c[0] - 1e-6);
    expect(Math.abs(c2[1] - c[1])).toBeLessThan(0.15);
    expect(angleGuides(p, c, s.snap!.cand).length).toBe(2);
  });
  it('um einen anderen Drehpunkt: das Möbel wandert auf dem Kreis', () => {
    const p = room();
    const f = p.furniture[1]!;
    const c = furnitureCenter(p, f)!;
    const pivot: FpModelPt = [c[0] - 0.5, c[1]];
    const pl = rotateFurnitureAbout(p, f, pivot, 90)!;
    const c2 = furnitureCenter(p, { ...f, ...pl })!;
    expect(c2[0]).toBeCloseTo(pivot[0], 2);
    expect(c2[1]).toBeCloseTo(pivot[1] + 0.5, 2);
    expect(pl.rotation).toBeCloseTo(160, 3);
  });
});
