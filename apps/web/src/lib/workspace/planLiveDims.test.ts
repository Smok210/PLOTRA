import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, furnitureRect, type PlanOp } from './planEdit';
import { liveDims } from './planLiveDims';
import { roomDepths } from './planWall';
import type { FpModel, FpVariant } from './floorPlanDto';

// Neustadt, Haus 1, Abschnitt 0, Variante 1 (wie planOpening.test.ts)
const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const dimsFor = (op: PlanOp) => { const res = applyPlanOps(base, [op]); return { res, dims: liveDims(res.parts!, res.variant.units, op) }; };
const len = (d: { a: { x: number; y: number }; b: { x: number; y: number } }) => Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);

describe('Live-Maße', () => {
  it('Wand ziehen: lichte Tiefe beider Räume, Maßlinie so lang wie der Wert', () => {
    const { res, dims } = dimsFor({ op: 'wall.move', id: 'w31', delta: 0.25 });
    const dep = roomDepths(res.parts![0]!, res.variant.units, 'w31');
    expect(dims.map((d) => d.value)).toEqual([dep.left!.depth, dep.right!.depth]);
    for (const d of dims) expect(len(d)).toBeCloseTo(d.value, 3);
  });
  it('Möbel ziehen: Abstände der freien Seiten zu den Wänden, die Rückseite an der Wand zählt nicht', () => {
    const p0 = (base.model as FpModel[])[0]!;
    const f = p0.furniture.find((x) => x.refWallId && Math.abs(Math.abs(x.offset) - (p0.walls.find((w) => w.id === x.refWallId)!.thickness / 2)) < 0.01)!;
    const { res, dims } = dimsFor({ op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId });
    expect(dims.length).toBeGreaterThan(0);
    expect(dims.length).toBeLessThanOrEqual(3);
    for (const d of dims) {
      expect(d.value).toBeGreaterThan(0.005);
      expect(d.value).toBeLessThanOrEqual(4);
      expect(len(d)).toBeCloseTo(d.value, 3);
    }
    expect(furnitureRect(res.parts![0]!, res.parts![0]!.furniture.find((x) => x.id === f.id)!)).not.toBeNull();
  });
  it('Fenster und Tür ziehen: Pfeiler links und rechts', () => {
    const { dims } = dimsFor({ op: 'window.move', id: 'f3', t: 5 });
    expect(dims.map((d) => d.value)).toEqual([Math.round((5 - 0.505 - (2.95 + 1.005)) * 1000) / 1000, Math.round((5.95 - 5 - 0.505) * 1000) / 1000]);
    const door = dimsFor({ op: 'door.move', id: 'd2', t: 0.7 }).dims;
    expect(door.length).toBeGreaterThan(0);
    for (const d of door) expect(len(d)).toBeCloseTo(d.value, 2);
  });
  it('Wand einfügen (E1): lichte Tiefe der beiden neuen Räume', () => {
    const p0 = (base.model as FpModel[])[0]!;
    const room = p0.rooms.find((r) => r.type === 'WOHNEN' && r.unitId === 'u1')!;
    const op: PlanOp = { op: 'wall.add', id: 'nw1', roomId: room.id, p: [1.955, 3.225], angle: 90, door: false };
    const { res, dims } = dimsFor(op);
    expect(res.skipped).toBe(0);
    expect(dims.length).toBe(2);
    for (const d of dims) { expect(d.value).toBeGreaterThan(0.6); expect(len(d)).toBeCloseTo(d.value, 3); }
  });
  it('ohne Vorschau bzw. andere Operationen: nichts', () => {
    expect(liveDims((base.model as FpModel[]), base.units, null)).toEqual([]);
    expect(liveDims((base.model as FpModel[]), base.units, { op: 'room.rename', id: 'r4', label: 'X' })).toEqual([]);
  });
});
