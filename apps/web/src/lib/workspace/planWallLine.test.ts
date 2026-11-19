// Nutzerbefund Staging 19.11. (Haus 1, 1. OG, Fixture planModel-cotta): Abstellraum löschen und die Wohnküche bis an die Wohnungs-
// trennwand ziehen ging nicht – Wandreste mit demselben Raum auf beiden Seiten ließen sich nicht löschen, Verschieben nahm nur das
// angeklickte Stück einer geraden Trennlinie (Versatz in der Diele), „Raum löschen“ gab es nicht.
//   - ganze Wandlinie verschieben (wall.move `line`, planWall.ts wallChain)
//   - Wandreste löschbar (isRemovableWall) und beim Löschen mit `clean` gleich mitgenommen (planGraphOps.ts wallRests)
//   - Raum löschen = Gruppe von wall.remove (planGraphOps.ts roomRemoval)

import { describe, expect, it } from 'vitest';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { applyPlanOps, compactOps, type PlanOp } from './planEdit';
import { isRemovableWall, roomRemoval } from './planGraphOps';
import { wallChain, wallMoveRange } from './planWall';
import type { FpModel, FpVariant } from './floorPlanDto';

const server = await loadServer();
const base: FpVariant = fixture('planModel-cotta');
/** Wohnung u4: Abstellraum r20, Bad r21, Diele r22, Wohnküche r23, Schlafen r24 */
const U = 'u4';
/** gespeicherte Bearbeitung des Nutzers (Staging, 14 Operationen) */
const USER: PlanOp[] = [
  { op: 'wall.remove', id: 'w26' },
  { op: 'furniture.add', id: 'nf8v9j9e', type: 'kuechenzeile', w: 3.3, d: 0.6, t: 1.95, offset: 0.125, rotation: 90.017, refWallId: 'w12' },
  { op: 'door.remove', id: 'd2' },
  { op: 'wall.remove', id: 'w23' },
  { op: 'node.move', id: 'w13', p: [7.75, 3.625], to: [8.0647, 3.204] },
  { op: 'wall.move', id: 'w48', delta: 0.975 },
  { op: 'wall.move', id: 'w44', delta: -1.2753 },
  { op: 'door.move', id: 'd25', t: 1.917 },
  { op: 'furniture.remove', id: 'm63' },
  { op: 'wall.move', id: 'w44', delta: -0.0005 },
  { op: 'wall.move', id: 'w43', delta: -1 },
  { op: 'wall.remove', id: 'w43' },
  { op: 'wall.move', id: 'w48', delta: -0.4875 },
  { op: 'wall.move', id: 'w48', delta: 0.4875 }
];

const run = (ops: PlanOp[]) => {
  const r = applyPlanOps(base, ops);
  return { r, part: r.parts![0]! };
};
const unitRooms = (part: FpModel) => part.rooms.filter((x) => x.unitId === U);
const wallOf = (part: FpModel, id: string) => part.walls.find((w) => w.id === id);
/** Innenwände der Wohnung mit demselben Raum auf beiden Seiten (Wandreste) */
const rests = (part: FpModel) => {
  const ids = new Set(unitRooms(part).map((x) => x.id));
  return part.walls.filter((w) => w.kind === 'innen' && w.roomLeft && w.roomLeft === w.roomRight && ids.has(w.roomLeft)).map((w) => w.id);
};
const area = (part: FpModel, id: string) => part.rooms.find((x) => x.id === id)?.areaM2 ?? 0;
const parity = (ops: PlanOp[]) => { for (let k = 1; k <= ops.length; k++) expect(parityDiff(server.mod, base, ops.slice(0, k)).diff, JSON.stringify(ops.slice(0, k))).toBeNull(); };

describe('ganze Wandlinie verschieben (Cotta)', () => {
  const { part } = run([]);
  it('die Linie Abstell/Diele/Bad | Wohnküche/Schlafen besteht aus vier Stücken; ohne `line` bleibt es beim angeklickten', () => {
    expect(wallChain(part, 'w48')!.ids).toEqual(['w48']);
    const line = wallChain(part, 'w48', { line: true })!;
    expect(line.line).toBe(true);
    expect([...line.ids].sort()).toEqual(['w46', 'w47', 'w48', 'w49']);
    // seitlich anstoßende Wände folgen (gestreckt bzw. gekürzt)
    expect(line.attached.map((a) => a.id).sort()).toEqual(expect.arrayContaining(['w43', 'w44', 'w45']));
    const [lo, hi] = wallMoveRange(part, line);
    expect(lo).toBeLessThan(-3);
    expect(hi).toBeGreaterThan(0.9);
    // Querwand für sich: keine Linie
    expect(wallChain(part, 'w43', { line: true })!.line).toBeUndefined();
  });
  it('alle Stücke wandern gemeinsam, kein Versatz; Querwände gestreckt bzw. gekürzt; Fläche bleibt', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w48', delta: -0.5, line: true }];
    const { r, part: p } = run(ops);
    expect(r.skipped).toBe(0);
    const xs = ['w46', 'w47', 'w48', 'w49'].flatMap((id) => [wallOf(p, id)!.a[0], wallOf(p, id)!.b[0]]);
    for (const x of xs) expect(x).toBeCloseTo(15.125, 3);
    expect(wallOf(p, 'w43')!.b[0]).toBeCloseTo(15.125, 3);
    expect(wallOf(p, 'w45')!.b[0]).toBeCloseTo(15.125, 3);
    expect(wallOf(p, 'w44')!.a[0]).toBeCloseTo(15.125, 3);
    const sum = (q: FpModel) => unitRooms(q).reduce((s, x) => s + x.areaM2, 0);
    expect(sum(p)).toBeCloseTo(sum(part), 1);
    expect(area(p, 'r22')).toBeGreaterThan(area(part, 'r22'));
    parity(ops);
  });
  it('alte Operation ohne `line` rechnet wie bisher (nur das Stück, Versatz an den Enden)', () => {
    const { part: p } = run([{ op: 'wall.move', id: 'w48', delta: -0.5 }]);
    expect(wallOf(p, 'w48')!.a[0]).toBeCloseTo(15.125, 3);
    expect(wallOf(p, 'w46')!.a[0]).toBeCloseTo(14.625, 3);
    expect(wallOf(p, 'w49')!.a[0]).toBeCloseTo(14.625, 3);
  });
  it('über den Bereich hinaus abgelehnt', () => {
    const { r } = run([{ op: 'wall.move', id: 'w48', delta: 1.5, line: true }]);
    expect(r.skipped).toBe(1);
  });
  it('compactOps fasst Linie und einzelnes Stück nicht zusammen', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w48', delta: -0.25, line: true }, { op: 'wall.move', id: 'w48', delta: -0.25 }, { op: 'wall.move', id: 'w48', delta: -0.25 }];
    expect(compactOps(ops)).toEqual([{ op: 'wall.move', id: 'w48', delta: -0.25, line: true }, { op: 'wall.move', id: 'w48', delta: -0.5 }]);
  });
});

describe('Wandreste (Cotta, gespeicherte Bearbeitung des Nutzers)', () => {
  it('nach dem Löschen des Abstellraums stehen w46 und w48 mit der Wohnküche auf beiden Seiten – jetzt löschbar', () => {
    const { r, part } = run(USER);
    expect(r.skipped).toBe(0);
    expect(rests(part).sort()).toEqual(['w46', 'w48']);
    expect(isRemovableWall(part, 'w46')).toBe(true);
    expect(isRemovableWall(part, 'w48')).toBe(true);
    const ops: PlanOp[] = [...USER, { op: 'wall.remove', id: 'w46' }, { op: 'wall.remove', id: 'w48' }];
    const { r: r2, part: p2 } = run(ops);
    expect(r2.skipped).toBe(0);
    expect(rests(p2)).toEqual([]);
    // die Wohnküche bekommt die Wandbänder dazu, sonst ändert sich nichts
    expect(area(p2, 'r23')).toBeGreaterThan(area(part, 'r23'));
    expect(area(p2, 'r23') - area(part, 'r23')).toBeLessThan(0.7);
    expect(unitRooms(p2).length).toBe(unitRooms(part).length);
    // die Tür im Wandrest entfällt mit
    expect(p2.doors.some((d) => d.id === 'd25')).toBe(false);
    parity(ops);
  });
  it('Löschen mit `clean`: der Rest ohne Tür (w46) geht gleich mit, der mit Tür (w48) bleibt; Statuszeile meldet ihn', () => {
    const ops = USER.slice(0, 12).map((o, i) => (i === 11 ? { ...o, clean: true } : o));
    const { r, part } = run(ops);
    expect(r.skipped).toBe(0);
    expect(wallOf(part, 'w46')).toBeUndefined();
    expect(rests(part)).toEqual(['w48']);
    expect(r.adjusted?.filter((a) => a.kind === 'wall')).toEqual([{ op: 11, kind: 'wall', id: '', change: 'removed', count: 1 }]);
    parity(ops);
  });
  it('ohne `clean` (gespeicherte Bearbeitungen) bleibt alles wie bisher', () => {
    const { part } = run(USER.slice(0, 12));
    expect(wallOf(part, 'w46')).toBeDefined();
  });
});

describe('Raum löschen (Cotta)', () => {
  const { part } = run([]);
  it('Abstellraum: Nachbar mit der längsten löschbaren Wand ist die Wohnküche', () => {
    expect(roomRemoval(part, 'r20')).toEqual({ into: 'r23', walls: ['w46'] });
    expect(roomRemoval(part, 'r22')).toEqual({ into: 'r23', walls: ['w48'] });
    // Raum außerhalb einer Wohnung (Treppenhaus)
    const core = part.rooms.find((x) => !x.unitId);
    if (core) expect(roomRemoval(part, core.id)).toEqual({ reason: 'nounit' });
  });
  it('Nutzerabsicht: Abstellraum löschen, dann Diele löschen – zwei Schritte, keine Wandreste, Fläche plausibel', () => {
    const rm = (id: string): PlanOp[] => {
      const p = run(ops).part;
      const plan = roomRemoval(p, id);
      if (!('walls' in plan)) throw new Error(plan.reason);
      return plan.walls.map((w) => ({ op: 'wall.remove', id: w, clean: true, group: `g${ops.length}:room` }));
    };
    let ops: PlanOp[] = [];
    ops = [...ops, ...rm('r20')];
    // Diele: grenzt jetzt mit w48 und w43 (vorher zum Abstellraum, Tür d23) an die Wohnküche – beide gehen, die Türen mit
    expect(roomRemoval(run(ops).part, 'r22')).toEqual({ into: 'r23', walls: ['w48', 'w43'] });
    ops = [...ops, ...rm('r22')];
    const res = run(ops);
    expect(res.r.skipped).toBe(0);
    expect(rests(res.part)).toEqual([]);
    const rooms = unitRooms(res.part);
    expect(rooms.map((x) => x.type).sort()).toEqual(['BAD', 'SCHLAFEN', 'WOHNKUECHE']);
    const before = unitRooms(part);
    const sumOf = (ids: string[]) => before.filter((x) => ids.includes(x.id)).reduce((s, x) => s + x.areaM2, 0);
    // Wohnküche = Wohnküche + Abstell + Diele + die Wandbänder dazwischen
    const wk = area(res.part, 'r23');
    expect(wk).toBeGreaterThan(sumOf(['r20', 'r22', 'r23']));
    expect(wk).toBeLessThan(sumOf(['r20', 'r22', 'r23']) + 1);
    // die Wohnungseingangstür führt jetzt in die Wohnküche
    expect(res.part.doors.find((d) => d.kind === 'wohnungseingang' && d.rooms.includes('r23'))).toBeDefined();
    const dto = res.r.variant.units.find((u) => u.index === 4)!;
    expect(dto.rooms.length).toBe(3);
    parity(ops);
  });
  it('Schlafen löschen: die größere Wohnküche bleibt, mit ihrer Art', () => {
    const p = run([]).part;
    const plan = roomRemoval(p, 'r24');
    expect('walls' in plan && plan.into).toBe('r23');
    const ops: PlanOp[] = 'walls' in plan ? plan.walls.map((w) => ({ op: 'wall.remove', id: w, clean: true, group: 'g1:room' })) : [];
    const { r, part: q } = run(ops);
    expect(r.skipped).toBe(0);
    expect(q.rooms.some((x) => x.id === 'r24')).toBe(false);
    // die größere bleibt: Wohnküche (28 m²) vor Schlafen (16 m²)
    expect(q.rooms.find((x) => x.id === 'r23')!.type).toBe('WOHNKUECHE');
    expect(rests(q)).toEqual([]);
    parity(ops);
  });
});

describe('Raum löschen in der Oberfläche (planEditor, Änderungsliste)', () => {
  const tr = (k: string, v?: Record<string, string | number>) => k.replace(/\{(\w+)\}/g, (m, x) => (v && x in v ? String(v[x]) : m));
  it('ein Rückgängig-Schritt, auch mit nur einer Wand; benannt als gelöschter Raum', async () => {
    const { planEditor, groupKind } = await import('./planEditor.svelte');
    const { describeChanges, renderOpText } = await import('./planOpLabels');
    await planEditor.connect('pwl', 's', null);
    planEditor.begin('bW', 0, base);
    const plan = roomRemoval(run([]).part, 'r20');
    if (!('walls' in plan)) throw new Error(plan.reason);
    expect(planEditor.pushGroup('bW', 0, plan.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true })), 'room')).toBe(true);
    const ops = planEditor.entry('bW', 0)!.ops;
    expect(ops).toEqual([{ op: 'wall.remove', id: 'w46', clean: true, group: 'g1:room' }]);
    expect(groupKind(ops[0]!.group)).toBe('room');
    expect(renderOpText(describeChanges(base, ops)[0]!.text, tr)).toMatch(/^Removed a room \(.+\)$/);
    planEditor.undo('bW', 0);
    expect(planEditor.entry('bW', 0)!.ops).toEqual([]);
  });
});
