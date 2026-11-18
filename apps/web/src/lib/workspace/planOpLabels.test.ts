import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PlanOp } from './planEdit';
import type { FpModel, FpVariant } from './floorPlanDto';
import { describeOps, furnitureText, renderOpText } from './planOpLabels';

const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = () => base.model as unknown as FpModel[];
// Übersetzung = Schlüssel mit eingesetzten Werten (wie t() ohne Wörterbuch)
const tr = (k: string, v?: Record<string, string | number>) => k.replace(/\{(\w+)\}/g, (m, x) => (v && x in v ? String(v[x]) : m));

describe('Änderungsliste: describeOps', () => {
  it('benennt Möbel aus dem Katalog, Räume des Stands davor und eingefügte Räume', () => {
    const p = part()[0]!;
    const r4 = p.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const f = p.furniture.find((x) => x.type === 'sofa' || x.type === 'bett-doppel') ?? p.furniture[0]!;
    const ops: PlanOp[] = [
      { op: 'wall.add', id: 'nw1', roomId: r4.id, p: [3, 3], angle: 90, door: true },
      { op: 'room.rename', id: 'nw1.r', label: 'Arbeiten' },
      { op: 'furniture.remove', id: f.id },
      { op: 'door.flip', id: 'nw1.d', hinge: 'a' }
    ];
    const out = describeOps(base, ops).map((x) => renderOpText(x.text, tr));
    expect(out[0]).toMatch(/^Split .+ with a new wall$/);
    expect(out[1]).toMatch(/^Renamed .+ to Arbeiten$/);
    expect(out[2]).toMatch(/^Removed /);
    expect(out[2]).not.toContain('{');
    expect(out[3]).toMatch(/^Changed door swing \(.*Arbeiten.*\)$/);
  });
  it('Wand verschieben nennt den Betrag ohne Vorzeichen', () => {
    const w = part()[0]!.walls.find((x) => x.kind === 'innen' && x.roomLeft && x.roomRight)!;
    const t = part()[0]!.walls.find((x) => x.kind === 'trenn')!;
    expect(renderOpText(describeOps(base, [{ op: 'wall.move', id: t.id, delta: 0.5 }])[0]!.text, tr)).toMatch(/^Moved party wall by 0[.,]50 m$/);
    const [x] = describeOps(base, [{ op: 'wall.move', id: w.id, delta: -0.25 }]);
    expect(renderOpText(x!.text, tr)).toMatch(/^Moved wall by 0[.,]25 m \(.+ and .+\)$/);
  });
  it('Möbelname: genaue Größe aus dem Katalog, sonst echte Maße, unbekannt = Furniture', () => {
    expect(renderOpText(furnitureText('bett-doppel', 1.6, 2), tr)).toBe('Double bed 160 cm');
    expect(renderOpText(furnitureText('bett-doppel', 1.5, 2), tr)).toBe('Double bed 150 cm');
    expect(renderOpText(furnitureText('raumschiff', 1, 1), tr)).toBe('Furniture');
  });
});

describe('Änderung aus der Mitte zurücknehmen', () => {
  it('abhängige Änderungen entfallen mit', async () => {
    const { planEditor } = await import('./planEditor.svelte');
    await planEditor.connect('p', 's', null);
    const r4 = part()[0]!.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    planEditor.begin('bX', 0, base);
    expect(planEditor.push('bX', 0, { op: 'wall.add', id: 'nw1', roomId: r4.id, p: [3, 3], angle: 90, door: true })).toBe(true);
    expect(planEditor.push('bX', 0, { op: 'room.rename', id: 'nw1.r', label: 'Arbeiten' })).toBe(true);
    expect(planEditor.push('bX', 0, { op: 'room.rename', id: r4.id, label: 'Wohnen groß' })).toBe(true);
    expect(planEditor.removeOp('bX', 0, 0)).toBe(1);
    expect(planEditor.entry('bX', 0)!.ops).toEqual([{ op: 'room.rename', id: r4.id, label: 'Wohnen groß' }]);
    expect(planEditor.removeOp('bX', 0, 5)).toBe(0);
  });
});

describe('Fenster und Türen in der Änderungsliste', () => {
  it('jede neue Operation hat einen eigenen Text', () => {
    const p = part()[0]!;
    const win = p.windows.find((w) => w.roomId)!;
    const door = p.doors.find((d) => d.kind === 'innen')!;
    const ops: PlanOp[] = [
      { op: 'window.move', id: win.id, t: win.t },
      { op: 'window.resize', id: win.id, width: 1.25 },
      { op: 'window.set', id: win.id, sill: 0.6 },
      { op: 'door.set', id: door.id, swing: 'sliding' },
      { op: 'door.set', id: door.id, width: 1.01 },
      { op: 'window.remove', id: 'gibtsnicht' }
    ];
    const out = describeOps(base, ops).map((x) => renderOpText(x.text, tr));
    expect(out.slice(0, 5).every((s) => !s.startsWith('Other'))).toBe(true);
    expect(out[1]).toMatch(/^Window width 1[.,]25 m/);
    expect(out[3]).toMatch(/^Changed door to sliding door/);
    const outer = p.walls.find((w) => w.id === win.wallId)!;
    const added = describeOps(base, [{ op: 'window.add', id: 'nwin', wallId: outer.id, t: win.t > 2 ? 0.9 : win.t + 1.5, width: 0.75 }]);
    const s = renderOpText(added[0]!.text, tr);
    expect(s.startsWith('Added window')).toBe(true);
    const both = describeOps(base, [{ op: 'door.set', id: door.id, width: 1.01, swing: 'sliding' }]);
    expect(renderOpText(both[0]!.text, tr)).toMatch(/^Sliding door, width 1[.,]01 m/);
  });
});
