import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PlanOp } from './planEdit';
import type { FpModel, FpVariant } from './floorPlanDto';
import { describeChanges, describeOps, furnitureText, renderOpText } from './planOpLabels';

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

describe('Gruppen in der Änderungsliste (Wandzug, Rechteck)', () => {
  /** Wandzug aus drei Stücken quer durch das Wohnzimmer von Wohnung 1 */
  const chain = async (): Promise<PlanOp[]> => {
    const { wallAddLine } = await import('./planGraphOps');
    const p = part()[0]!;
    const r = p.rooms.find((x) => x.unitId === 'u1' && x.type === 'WOHNEN')!;
    const line = wallAddLine(p, { roomId: r.id, p: r.at, angle: 90 })!;
    const at = (s: number): [number, number] => [line.a[0] + (line.b[0] - line.a[0]) * s, line.a[1] + (line.b[1] - line.a[1]) * s];
    return [[0, 0.3], [0.3, 0.6], [0.6, 1]].map(([s0, s1], i) => ({ op: 'wall.draw', id: `dz${i}`, a: at(s0!), b: at(s1!) }) as PlanOp);
  };

  it('Gruppe = ein Eintrag mit Werkzeug und Zahl der Wände; Einzeländerungen davor und danach bleiben einzeln', async () => {
    const draw = await chain();
    const f = part()[0]!.furniture[0]!;
    const g = (kind: string) => draw.map((o) => ({ ...o, group: kind }));
    const ops: PlanOp[] = [{ op: 'furniture.remove', id: f.id }, ...g('g1:wall'), { op: 'room.rename', id: 'dz2.r', label: 'Büro' }];
    const out = describeChanges(base, ops);
    expect(out.map((x) => [x.index, x.count])).toEqual([[0, 1], [1, 3], [4, 1]]);
    expect(renderOpText(out[1]!.text, tr)).toMatch(/^Drew a chain of walls \(3 walls(, .+)?\)$/);
    expect(renderOpText(describeChanges(base, g('g2:rect'))[0]!.text, tr)).toMatch(/^Drew a rectangle( \(.+\))?$/);
    expect(renderOpText(describeChanges(base, g('g2:polygon'))[0]!.text, tr)).toMatch(/^Drew a closed outline \(3 walls(, .+)?\)$/);
    // ältere Gruppe ohne Werkzeug-Vermerk: Wandzug
    expect(renderOpText(describeChanges(base, g('g7'))[0]!.text, tr)).toMatch(/^Drew a chain of walls \(3 walls/);
    // zwei Gruppen direkt hintereinander bleiben getrennt
    expect(describeChanges(base, [...g('g1:wall'), ...g('g2:wall')]).map((x) => x.count)).toEqual([3, 3]);
  });

  it('einzelne Wand aus Rechteck bzw. Polygon heißt nach dem Werkzeug; aus dem Wandwerkzeug bleibt sie „Drew a wall“', async () => {
    const one = (await chain()).slice(0, 1);
    const g = (kind?: string) => one.map((o) => ({ ...o, ...(kind ? { group: kind } : {}) }));
    expect(renderOpText(describeChanges(base, g('g1:rect'))[0]!.text, tr)).toMatch(/^Drew a rectangle( \(.+\))?$/);
    expect(renderOpText(describeChanges(base, g('g1:polygon'))[0]!.text, tr)).toMatch(/^Drew a closed outline( \(.+\))?$/);
    expect(renderOpText(describeChanges(base, g('g1:polygon'))[0]!.text, tr)).not.toContain('walls');
    expect(renderOpText(describeChanges(base, g())[0]!.text, tr)).toMatch(/^Drew a wall/);
    expect(renderOpText(describeChanges(base, g('g1'))[0]!.text, tr)).toMatch(/^Drew a wall/);
  });

  it('Rechteck mit nur einer übrigen Wand: gespeichert mit Kennung, Rückgängig/Wiederholen und Entfernen als ein Schritt', async () => {
    const { planEditor } = await import('./planEditor.svelte');
    await planEditor.connect('pr1', 's', null);
    const one = (await chain()).slice(0, 1);
    const f = part()[0]!.furniture[0]!;
    planEditor.begin('bR', 0, base);
    expect(planEditor.push('bR', 0, { op: 'furniture.remove', id: f.id })).toBe(true);
    expect(planEditor.pushGroup('bR', 0, one, 'rect')).toBe(true);
    expect(planEditor.entry('bR', 0)!.ops.map((o) => o.group ?? null)).toEqual([null, 'g1:rect']);
    expect(renderOpText(describeChanges(base, planEditor.entry('bR', 0)!.ops).at(-1)!.text, tr)).toMatch(/^Drew a rectangle/);
    planEditor.undo('bR', 0);
    expect(planEditor.entry('bR', 0)!.ops).toHaveLength(1);
    planEditor.redo('bR', 0);
    expect(planEditor.entry('bR', 0)!.ops.at(-1)!.group).toBe('g1:rect');
    expect(planEditor.removeOp('bR', 0, 1)).toBe(0);
    expect(planEditor.entry('bR', 0)!.ops).toEqual([{ op: 'furniture.remove', id: f.id }]);
    // Wandwerkzeug: eine einzelne Wand bleibt ohne Gruppe
    expect(planEditor.pushGroup('bR', 0, one, 'wall')).toBe(true);
    expect(planEditor.entry('bR', 0)!.ops.at(-1)!.group).toBeUndefined();
  });

  it('changeRange, withoutChange, changeCount', async () => {
    const { changeRange, changeCount, withoutChange, groupKind } = await import('./planEditor.svelte');
    const m = (t: number, group?: string): PlanOp => ({ op: 'door.move', id: 'd1', t, ...(group ? { group } : {}) });
    const ops = [m(1), m(2, 'g1'), m(3, 'g1'), m(4, 'g1'), m(5), m(6, 'g2:rect'), m(7, 'g2:rect')];
    expect(changeRange(ops, 0)).toEqual([0, 1]);
    expect(changeRange(ops, 2)).toEqual([1, 4]);
    expect(changeRange(ops, 6)).toEqual([5, 7]);
    expect(withoutChange(ops, 3).map((o) => (o as { t: number }).t)).toEqual([1, 5, 6, 7]);
    expect(changeCount(ops)).toBe(4);
    expect([groupKind('g2:rect'), groupKind('g1'), groupKind(undefined)]).toEqual(['rect', null, null]);
  });

  it('Entfernen aus der Mitte nimmt die ganze Gruppe zurück; Kennungen zählen mit Werkzeug-Vermerk weiter', async () => {
    const { planEditor } = await import('./planEditor.svelte');
    await planEditor.connect('pg', 's', null);
    const draw = await chain();
    const r4 = part()[0]!.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    planEditor.begin('bG', 0, base);
    expect(planEditor.push('bG', 0, { op: 'room.rename', id: r4.id, label: 'Wohnen groß' })).toBe(true);
    expect(planEditor.pushGroup('bG', 0, draw, 'wall')).toBe(true);
    const f = part()[0]!.furniture.find((x) => x.roomId !== r4.id)!;
    expect(planEditor.push('bG', 0, { op: 'furniture.remove', id: f.id })).toBe(true);
    expect(planEditor.entry('bG', 0)!.ops.map((o) => o.group ?? null)).toEqual([null, 'g1:wall', 'g1:wall', 'g1:wall', null]);
    // Kennung der nächsten Gruppe: g2, auch wenn g1 einen Vermerk trägt
    const more = part()[0]!.furniture.filter((x) => x.id !== f.id && (x.group === undefined || x.group === x.id)).slice(0, 2);
    expect(planEditor.pushGroup('bG', 0, more.map((x) => ({ op: 'furniture.remove', id: x.id }) as PlanOp), 'rect')).toBe(true);
    expect(planEditor.entry('bG', 0)!.ops.at(-1)!.group).toBe('g2:rect');
    planEditor.undo('bG', 0);
    // mittlere Wand des Zugs entfernen: der ganze Zug entfällt, die Änderungen davor und danach bleiben
    expect(planEditor.removeOp('bG', 0, 2)).toBe(0);
    expect(planEditor.entry('bG', 0)!.ops).toEqual([{ op: 'room.rename', id: r4.id, label: 'Wohnen groß' }, { op: 'furniture.remove', id: f.id }]);
  });
});

describe('Flurstreifen aufnehmen (Nutzer 29.11.2026)', () => {
  it('Wand der Wohnküche auf die Treppenhauswand gezogen: ein Eintrag „Raum bis an die Wand vergrößert“ mit Ort', async () => {
    const { stripAbsorbPlan } = await import('@plotra/planedit/planStripAbsorb');
    const { applyPlanOps } = await import('./planEdit');
    const { wallChain } = await import('@plotra/planedit/planWall');
    const v = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-neustadt-stichflur.json', import.meta.url), 'utf8')) as FpVariant;
    const prior: PlanOp[] = [{ op: 'wall.move', id: 'w16', delta: 0.8879, line: true }, { op: 'door.rehost', id: 'd8', wallId: 'w8', t: 0.894 }];
    const c = wallChain(applyPlanOps(v, prior).parts![0]!, 'w29', { line: true })!;
    const plan = stripAbsorbPlan(v, prior, 'w29', -1.7 * c.n[0], (s) => `nw${s.length}`);
    if (!('ops' in plan)) throw new Error(plan.reason);
    const ops = [...prior, ...plan.ops.map((o) => ({ ...o, group: 'g1:absorb' }))];
    const out = describeChanges(v, ops).map((x) => ({ count: x.count, text: renderOpText(x.text, tr) }));
    expect(out).toHaveLength(3);
    expect(out[2]!.count).toBe(plan.ops.length);
    expect(out[2]!.text).toMatch(/^Extended a room to the wall \(.+\)$/);
  });
});
