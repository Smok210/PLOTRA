import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, reachableRooms, type PlanOp } from './planEdit';
import { roomDaylight, WINDOW_RATIO } from './planOpening';
import { completePlan } from './planComplete';
import type { FpVariant } from './floorPlanDto';

// Plan vervollständigen: fehlende Türen, zu kleine Fensterflächen und leere Räume in einem Schritt
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-kuechenzeile-gleiten.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
let n = 0;
const newId = (prefix: string) => `${prefix}-t${n++}`;
const part0 = applyPlanOps(fx.base, []).parts![0]!;
const codes = (ops: PlanOp[]) => checkPlanEdit(applyPlanOps(fx.base, ops), ops).map((i) => `${i.code}:${i.id}`);

describe('Plan vervollständigen', () => {
  it('lässt einen vollständigen Plan unverändert (bis auf leere Räume)', () => {
    const r = completePlan(fx.base, [], { newId, steps: ['doors', 'windows'] });
    expect(r.doors).toBe(0);
    console.log('Ausgangsplan', r.windows, r.left);
  });

  it('setzt eine entfernte Zimmertür neu', () => {
    const reached = reachableRooms(part0)!;
    const door = part0.doors.find((d) => d.kind === 'innen' && d.rooms.some((x) => part0.rooms.find((r) => r.id === x)?.type === 'SCHLAFEN'));
    expect(door).toBeDefined();
    const ops: PlanOp[] = [{ op: 'door.remove', id: door!.id } as PlanOp];
    const p1 = applyPlanOps(fx.base, ops).parts![0]!;
    const cut = p1.rooms.filter((r) => r.unitId && !reachableRooms(p1)!.has(r.id));
    expect(cut.length).toBeGreaterThan(0);
    expect(reached.size).toBeGreaterThan(0);
    const t0 = performance.now();
    const r = completePlan(fx.base, ops, { newId, steps: ['doors'] });
    console.log('Tür', `${(performance.now() - t0).toFixed(0)} ms`, r.doors, r.ops);
    expect(r.doors).toBeGreaterThanOrEqual(1);
    expect(r.left.access).toEqual([]);
    const p2 = applyPlanOps(fx.base, [...ops, ...r.ops]).parts![0]!;
    for (const c of cut) expect(reachableRooms(p2)!.has(c.id)).toBe(true);
    const after = codes([...ops, ...r.ops]);
    expect(after.filter((c) => c.startsWith('TUER-') || c.startsWith('RAUM-ZUGANG'))).toEqual([]);
  });

  it('macht einen dunklen Aufenthaltsraum wieder hell', () => {
    const room = part0.rooms.find((r) => r.type === 'SCHLAFEN' && part0.windows.some((f) => f.roomId === r.id))!;
    const ops: PlanOp[] = part0.windows.filter((f) => f.roomId === room.id && !f.frenchDoor).map((f) => ({ op: 'window.remove', id: f.id }) as PlanOp);
    expect(ops.length).toBeGreaterThan(0);
    const t0 = performance.now();
    const r = completePlan(fx.base, ops, { newId, steps: ['windows'] });
    console.log('Fenster', `${(performance.now() - t0).toFixed(0)} ms`, r.windows, r.ops);
    expect(r.windows.added).toBeGreaterThanOrEqual(1);
    const p2 = applyPlanOps(fx.base, [...ops, ...r.ops]).parts![0]!;
    const dl = roomDaylight(p2, room.id);
    expect(dl.windowM2).toBeGreaterThanOrEqual(WINDOW_RATIO * dl.areaM2 - 1e-3);
    expect(r.left.light).not.toContain(room.id);
    expect(codes([...ops, ...r.ops]).filter((c) => c.startsWith('FENSTER-'))).toEqual([]);
  });

  it('verbreitert ein zu schmales Fenster', () => {
    const f = part0.windows.find((x) => x.roomId && ['WOHNEN', 'SCHLAFEN', 'ZIMMER'].includes(part0.rooms.find((r) => r.id === x.roomId)?.type ?? '') && !x.frenchDoor && x.width >= 1.2);
    expect(f).toBeDefined();
    if (!f) return;
    const others = part0.windows.filter((x) => x.roomId === f.roomId && x.id !== f.id && !x.frenchDoor).map((x) => ({ op: 'window.remove', id: x.id }) as PlanOp);
    const ops: PlanOp[] = [...others, { op: 'window.resize', id: f.id, width: 0.5 } as PlanOp];
    const p1 = applyPlanOps(fx.base, ops).parts![0]!;
    const dl1 = roomDaylight(p1, f.roomId!);
    expect(dl1.windowM2).toBeLessThan(WINDOW_RATIO * dl1.areaM2);
    const r = completePlan(fx.base, ops, { newId, steps: ['windows'] });
    console.log('Verbreitern', r.windows, r.left);
    expect(r.windows.widened).toBeGreaterThanOrEqual(1);
    const dl = roomDaylight(applyPlanOps(fx.base, [...ops, ...r.ops]).parts![0]!, f.roomId!);
    expect(dl.windowM2).toBeGreaterThanOrEqual(WINDOW_RATIO * dl.areaM2 - 1e-3);
  });

  it('richtet leere Räume ein, nur im gewählten Raum', () => {
    const rooms = part0.rooms.filter((r) => ['SCHLAFEN', 'ZIMMER'].includes(r.type));
    const ops: PlanOp[] = part0.furniture.filter((f) => rooms.some((r) => r.id === f.roomId) && (f.group === undefined || f.group === f.id)).map((f) => ({ op: 'furniture.remove', id: f.id }) as PlanOp);
    const one = rooms[0]!.id;
    const r = completePlan(fx.base, ops, { newId, only: new Set([one]) });
    expect(r.furnished).toBe(1);
    const p2 = applyPlanOps(fx.base, [...ops, ...r.ops]).parts![0]!;
    expect(p2.furniture.some((f) => f.roomId === one)).toBe(true);
    for (const x of rooms.slice(1)) expect(p2.furniture.some((f) => f.roomId === x.id)).toBe(false);
    const all = completePlan(fx.base, ops, { newId });
    expect(all.furnished).toBeGreaterThanOrEqual(rooms.length);
    const p3 = applyPlanOps(fx.base, [...ops, ...all.ops]).parts![0]!;
    for (const x of rooms) expect(p3.furniture.some((f) => f.roomId === x.id)).toBe(true);
  });
});
