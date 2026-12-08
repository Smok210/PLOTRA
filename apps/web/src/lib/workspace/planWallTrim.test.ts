// Nutzerbefund Staging 20.11. (Cotta, Haus 1, Wohnung u4): „Wände sollten sich auch kürzen lassen, um den 2. Abstellraum zur
// Wohnküche dazuschlagen zu können.“ Der Nutzer hat den Abstellraum mit einer gezeichneten Wand (nwmv71hn) geteilt; die Trennwand
// Abstellräume | Wohnküche ist ein Wandstück (w46), an das die gezeichnete Wand als T-Stoß (Raute) stößt.
//   - Wand kürzen bzw. verlängern: Endgriff längs der Achse (wall.trim; planGraphOps.ts wallTrimRange, planDrawBind.ts snapWallTrim)
//   - Raum löschen auch über ein Stück einer Wand (roomRemoval `partial`): der Abstellraum geht an die Wohnküche

import { describe, expect, it } from 'vitest';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { applyPlanOps, type PlanOp } from './planEdit';
import { roomRemoval, wallTrimRange } from './planGraphOps';
import { inTrimBand, snapWallTrim } from './planDrawBind';
import { describeChanges, renderOpText } from './planOpLabels';
import type { FpModel, FpVariant } from './floorPlanDto';

const server = await loadServer();
const base: FpVariant = fixture('planModel-cotta');
const U = 'u4';
/** Stand des Nutzers (Staging 20.11., 22 Operationen): Abstellraum versetzt, mit einer gezeichneten Wand geteilt */
const USER: PlanOp[] = [
  { op: 'wall.remove', id: 'w26' },
  { op: 'furniture.add', id: 'nf8v9j9e', type: 'kuechenzeile', w: 3.3, d: 0.6, t: 1.95, offset: 0.125, rotation: 90.017, refWallId: 'w12' },
  { group: 'g2:roommove', op: 'wall.draw', id: 'nw1v3m5wt', a: [7.75, 0.175], b: [7.75, 1.4], type: 'ABSTELL', label: 'Abstellraum', door: true },
  { group: 'g2:roommove', op: 'wall.draw', id: 'nwy6mnpa', a: [6.625, 1.4], b: [7.75, 1.4], type: 'ABSTELL', label: 'Abstellraum' },
  { group: 'g2:roommove', op: 'room.set', id: 'r1', label: 'Wohnen/Kochen/Essen', type: 'WOHNEN' },
  { group: 'g2:roommove', op: 'wall.remove', id: 'w13', clean: true },
  { group: 'g2:roommove', op: 'wall.remove', id: 'w23', clean: true },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm10', t: 2.325, offset: -0.975, rotation: 270.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm11', t: 2.9252, offset: -2.2749, rotation: 90.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm12', t: 2.9249, offset: -0.4749, rotation: 270.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm13', t: 2.3252, offset: -2.275, rotation: 90.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm14', t: 2.3999, offset: -0.475, rotation: 270.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm15', t: 1.7252, offset: -2.2751, rotation: 90.007, refWallId: 'w22' },
  { group: 'g2:roommove', op: 'furniture.move', id: 'm16', t: 1.7249, offset: -0.4751, rotation: 270.007, refWallId: 'w22' },
  { op: 'wall.remove', id: 'nwy6mnpa', clean: true },
  { op: 'door.remove', id: 'd2' },
  { op: 'door.rehost', id: 'd23', wallId: 'w46', t: 0.558 },
  { op: 'wall.move', id: 'w43', delta: 1.7875 },
  { op: 'door.rehost', id: 'd23', wallId: 'w43', t: 0.716 },
  { op: 'wall.draw', id: 'nwmv71hn', a: [14.625, 2.9313], b: [12.9999, 2.9061], door: true },
  { op: 'door.rehost', id: 'nwmv71hn.d', wallId: 'w46', t: 0.771 },
  { op: 'door.remove', id: 'nwmv71hn.d' }
];

const run = (ops: PlanOp[]) => {
  const r = applyPlanOps(base, ops);
  return { r, part: r.parts![0]! };
};
const unitRooms = (part: FpModel) => part.rooms.filter((x) => x.unitId === U);
const area = (part: FpModel, id: string) => part.rooms.find((x) => x.id === id)?.areaM2 ?? 0;
const wallOf = (part: FpModel, id: string) => part.walls.find((w) => w.id === id);
const rests = (part: FpModel) => {
  const ids = new Set(unitRooms(part).map((x) => x.id));
  return part.walls.filter((w) => w.kind === 'innen' && w.roomLeft && w.roomLeft === w.roomRight && ids.has(w.roomLeft)).map((w) => w.id);
};
const parity = (ops: PlanOp[]) => expect(parityDiff(server.mod, base, ops).diff, JSON.stringify(ops.slice(USER.length))).toBeNull();
/** Abstellraum an der Fassade (r20, zwischen Außenwand und der gezeichneten Wand), oberer Abstellraum nwmv71hn.r, Wohnküche r23 */
const LOWER = 'r20', UPPER = 'nwmv71hn.r', WK = 'r23';

describe('Nutzerstand Cotta 20.11.', () => {
  const { r, part } = run(USER);
  it('greift vollständig: zwei Abstellräume, w46 ein Stück mit Raute bei 2,93 m', () => {
    expect(r.skipped).toBe(0);
    expect(unitRooms(part).map((x) => x.type).sort()).toEqual(['ABSTELL', 'ABSTELL', 'BAD', 'DIELE', 'SCHLAFEN', 'WOHNKUECHE']);
    const rg = wallTrimRange(part, 'w46', 'a')!;
    // kürzen bis zur Raute (gezeichnete Wand), nicht weiter; verlängern nicht (das Ende sitzt an der Außenwand)
    expect(rg.stops.filter((s) => s.kind === 'joint').map((s) => s.p)).toEqual([[14.625, 2.9313]]);
    expect(rg.min).toBeCloseTo(5.5125 - 2.9313, 4);
    expect(rg.max).toBeCloseTo(rg.len, 6);
    expect(rg.free).toBe(false);
  });
  it('bisher: Raum löschen bietet nur den anderen Abstellraum an (gemeinsame ganze Wand)', () => {
    expect(roomRemoval(part, LOWER)).toEqual({ into: UPPER, walls: ['nwmv71hn'] });
    expect(roomRemoval(part, UPPER)).toEqual({ into: LOWER, walls: ['nwmv71hn'] });
  });
});

describe('Wand kürzen bis zur Raute (wall.trim)', () => {
  const { part } = run(USER);
  const range = wallTrimRange(part, 'w46', 'a')!;
  const ctx = { wallId: 'w46', end: 'a' as const, range };
  /** Zeiger auf der Achse in s m vom stehen bleibenden Ende, mit Querversatz off */
  const ptr = (s: number, off = 0): [number, number] => [range.keep[0] + range.dir[0] * s - range.dir[1] * off, range.keep[1] + range.dir[1] * s + range.dir[0] * off];
  const so = { kinds: new Set(['endpoint', 'grid'] as const), scale: 0.02 };
  it('Fang: die Raute fängt den Endgriff (auch etwas daneben), Zeiger im Band um die Achse', () => {
    expect(inTrimBand(range, ptr(2.7, 0.1), 0.02)).toBe(true);
    expect(inTrimBand(range, ptr(2.7, 0.5), 0.02)).toBe(false);
    const r = snapWallTrim(ctx, ptr(range.min + 0.25, 0.05), so);
    expect(r.op).toEqual({ op: 'wall.trim', id: 'w46', end: 'a', len: 2.5812 });
    expect(r.snap.kind).toBe('endpoint');
    // über die Raute hinaus: begrenzt
    expect(snapWallTrim(ctx, ptr(0.5), { ...so, kinds: new Set() }).len).toBeCloseTo(range.min, 4);
    // zurück an das bisherige Ende: keine Operation
    expect(snapWallTrim(ctx, ptr(range.len + 0.02), so).op).toBeNull();
  });
  const op = snapWallTrim(ctx, ptr(range.min + 0.1), so).op!;
  const ops = [...USER, op];
  it('der Abstellraum gehört zur Wohnküche, keine Wandreste, Fläche stimmt', () => {
    const { r, part: q } = run(ops);
    expect(r.skipped).toBe(0);
    expect(q.rooms.some((x) => x.id === LOWER)).toBe(false);
    expect(q.rooms.find((x) => x.id === WK)!.type).toBe('WOHNKUECHE');
    expect(wallOf(q, 'w46')!.a).toEqual([14.625, 2.9313]);
    expect(rests(q)).toEqual([]);
    // Wohnküche = Wohnküche + Abstellraum + Band der entfallenen Wand (≈ 2,58 m · 0,10 m)
    const sum = area(part, WK) + area(part, LOWER);
    expect(area(q, WK)).toBeGreaterThan(sum);
    expect(area(q, WK)).toBeLessThan(sum + 0.35);
    expect(area(q, UPPER)).toBeCloseTo(area(part, UPPER), 3);
    const dto = r.variant.units.find((u) => u.index === 4)!;
    expect(dto.rooms.length).toBe(5);
    expect(dto.rooms.find((x) => x.label === 'Wohnküche')!.areaM2).toBeCloseTo(area(q, WK), 1);
    parity(ops);
  });
  it('Änderungsliste nennt das Kürzen', () => {
    const tr = (k: string, v?: Record<string, string | number>) => k.replace(/\{(\w+)\}/g, (m, x) => (v && x in v ? String(v[x]) : m));
    const items = describeChanges(base, ops);
    expect(renderOpText(items[items.length - 1]!.text, tr)).toMatch(/^Shortened wall/);
  });
  it('über die Raute hinweg bzw. eine Außenwand: abgelehnt', () => {
    expect(run([...USER, { op: 'wall.trim', id: 'w46', end: 'a', len: 2 }]).r.skipped).toBe(1);
    const ext = part.walls.find((w) => w.kind === 'aussen')!;
    expect(wallTrimRange(part, ext.id, 'a')).toBeNull();
    expect(run([...USER, { op: 'wall.trim', id: ext.id, end: 'a', len: 1 }]).r.skipped).toBe(1);
  });
  it('Tür auf dem entfallenden Stück entfällt – nicht still (Statuszeile)', () => {
    const withDoor: PlanOp[] = [...USER, { op: 'door.add', id: 'dtrim', wallId: 'w46', t: 1.2 }, op];
    const { r, part: q } = run(withDoor);
    expect(r.skipped).toBe(0);
    expect(q.doors.some((d) => d.id === 'dtrim')).toBe(false);
    expect(r.adjusted?.filter((a) => a.op === withDoor.length - 1)).toContainEqual({ op: withDoor.length - 1, kind: 'door', id: 'dtrim', change: 'removed' });
    parity(withDoor);
  });
});

describe('Wand frei kürzen und wieder verlängern', () => {
  const { part } = run(USER);
  it('oberes Ende frei gekürzt: der obere Abstellraum öffnet sich zur Wohnküche; Verlängern bis zur Wand teilt wieder', () => {
    const rb = wallTrimRange(part, 'w46', 'b')!;
    expect(rb.min).toBeCloseTo(2.9313 - 0.175, 4);
    const ops: PlanOp[] = [...USER, { op: 'wall.trim', id: 'w46', end: 'b', len: 4 }];
    const { r, part: q } = run(ops);
    expect(r.skipped).toBe(0);
    expect(q.rooms.some((x) => x.id === UPPER)).toBe(false);
    expect(rests(q)).toEqual([]);
    parity(ops);
    // jetzt frei: verlängern bis an die nächste Wand (Knoten w43/w48 bei 5,5125)
    const rx = wallTrimRange(q, 'w46', 'b')!;
    expect(rx.free).toBe(true);
    expect(rx.max).toBeCloseTo(5.3375, 4);
    expect(rx.stops.some((s) => s.kind === 'wall')).toBe(true);
    const back: PlanOp[] = [...ops, { op: 'wall.trim', id: 'w46', end: 'b', len: rx.max }];
    const { r: r2, part: q2 } = run(back);
    expect(r2.skipped).toBe(0);
    expect(unitRooms(q2).length).toBe(6);
    // der wieder abgetrennte Raum: Abstellraum mit der alten Fläche
    const again = unitRooms(q2).find((x) => !unitRooms(part).some((y) => y.id === x.id))!;
    expect(again.type).toBe('ABSTELL');
    expect(again.areaM2).toBeCloseTo(area(part, UPPER), 2);
    parity(back);
    // nicht über die Wand hinaus
    expect(run([...ops, { op: 'wall.trim', id: 'w46', end: 'b', len: rx.max + 0.5 }]).r.skipped).toBe(1);
  });
});

describe('Raum löschen über ein Wandstück (roomRemoval `partial`)', () => {
  const { part } = run(USER);
  it('Abstellraum an der Fassade → Wohnküche (gemeinsame Grenze ≈ 2,6–2,8 m statt 1,75 m), Auswahl mit dem anderen Abstellraum', () => {
    const plan = roomRemoval(part, LOWER, { partial: true });
    if (!('options' in plan) || !plan.options) throw new Error('kein Plan');
    expect(plan.into).toBe(WK);
    expect(plan.walls).toEqual([]);
    expect(plan.ops).toEqual([{ op: 'wall.trim', id: 'w46', end: 'a', len: 2.5812 }]);
    expect(plan.options.map((o) => o.into)).toEqual([WK, UPPER]);
    expect(plan.options[0]!.len).toBeGreaterThan(2.5);
    expect(plan.options[1]!.ops).toEqual([{ op: 'wall.remove', id: 'nwmv71hn', clean: true }]);
  });
  it('… als Gruppe: dasselbe Ergebnis wie Kürzen, Server gleich', () => {
    const plan = roomRemoval(part, LOWER, { partial: true }) as { ops: PlanOp[] };
    const ops: PlanOp[] = [...USER, ...plan.ops.map((o) => ({ ...o, group: 'g23:room' }) as PlanOp)];
    const { r, part: q } = run(ops);
    expect(r.skipped).toBe(0);
    expect(q.rooms.some((x) => x.id === LOWER)).toBe(false);
    expect(rests(q)).toEqual([]);
    parity(ops);
  });
  it('oberer Abstellraum → Wohnküche (Stück zwischen Raute und Diele), Auswahl: Abstellraum, Diele', () => {
    const plan = roomRemoval(part, UPPER, { partial: true });
    if (!('options' in plan) || !plan.options) throw new Error('kein Plan');
    expect(plan.into).toBe(WK);
    expect(plan.ops).toEqual([{ op: 'wall.trim', id: 'w46', end: 'b', len: 2.7563 }]);
    expect(plan.options.map((o) => o.into)).toEqual([WK, LOWER, 'r22']);
    for (const o of plan.options) {
      const ops: PlanOp[] = [...USER, ...o.ops.map((x) => ({ ...x, group: 'g23:room' }) as PlanOp)];
      const { r, part: q } = run(ops);
      expect(r.skipped, o.into).toBe(0);
      expect(unitRooms(q).length, o.into).toBe(5);
      expect(rests(q), o.into).toEqual([]);
      parity(ops);
    }
  });
  it('Stück in der Mitte einer Wand (zwischen zwei Rauten): teilen und kürzen', () => {
    // zweite gezeichnete Wand unterhalb: der Raum dazwischen grenzt nur mit dem Mittelstück von w46 an die Wohnküche
    const ops0: PlanOp[] = [...USER, { op: 'wall.draw', id: 'nwmid', a: [14.625, 0.9], b: [12.875, 0.9] }];
    const p0 = run(ops0);
    expect(p0.r.skipped).toBe(0);
    const mid = p0.part.rooms.find((x) => x.id === LOWER || x.id === 'nwmid.r')!;
    const midId = [LOWER, 'nwmid.r'].find((id) => { const rm = p0.part.rooms.find((x) => x.id === id)!; return rm.at[1] > 0.9; }) ?? mid.id;
    const plan = roomRemoval(p0.part, midId, { partial: true });
    if (!('ops' in plan) || !plan.ops) throw new Error('kein Plan');
    expect(plan.into).toBe(WK);
    expect(plan.ops.map((o) => o.op)).toEqual(['wall.split', 'wall.trim']);
    const ops: PlanOp[] = [...ops0, ...plan.ops.map((o) => ({ ...o, group: 'g24:room' }) as PlanOp)];
    const { r, part: q } = run(ops);
    expect(r.skipped).toBe(0);
    expect(q.rooms.some((x) => x.id === midId)).toBe(false);
    expect(rests(q)).toEqual([]);
    parity(ops);
  });
});
