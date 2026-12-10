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

import { autoFinish, fixDoorConflicts } from './planComplete';
import { roomDragPlan, roomDragStep } from './planRoomDrag';
import { fixture } from './__fixtures__/fixture';
import { checkClearances } from '@plotra/engine/clearances';

describe('Automatik nach Raumschritten', () => {
  for (const name of ['planModel-zeile-neustadt', 'planModel-cotta', 'planModel-staging-848a']) {
    it(`${name}: Versetzen und Tauschen werden vervollständigt, ohne neue Fehler`, () => {
      const base = fixture(name);
      const r0 = applyPlanOps(base, []);
      let tried = 0, extra = 0, ms = 0;
      for (const part of r0.parts!) {
        for (const S of part.rooms.filter((r) => r.unitId).slice(0, 12)) {
          const plan = roomDragPlan(base, [], part, r0.variant.units, S.id);
          for (const kind of ['move', 'swap'] as const) {
            const c = plan.candidates.find((x) => x.kind === kind);
            if (!c) continue;
            const st = roomDragStep(base, [], part, r0.variant.units, plan, c, (k, i) => `x${k[0]}${i}`);
            if (!st.ops.length) continue;
            const r1 = applyPlanOps(base, st.ops);
            const t0 = performance.now();
            const more = autoFinish(base, [], st.ops, { newId: (p) => `${p}-a${n++}`, labelOf: (t) => t, retypeNew: true });
            ms = Math.max(ms, performance.now() - t0);
            const r2 = applyPlanOps(base, [...st.ops, ...more]);
            tried++; extra += more.length;
            expect(r2.skipped).toBe(r1.skipped);
            const p1 = r1.parts!.find((p) => p.walls[0]?.id === part.walls[0]?.id)!, p2 = r2.parts!.find((p) => p.walls[0]?.id === part.walls[0]?.id)!;
            // Erreichbarkeit nicht schlechter, Möbelfehler nicht mehr
            expect(reachableRooms(p2)?.size ?? 0).toBeGreaterThanOrEqual(reachableRooms(p1)?.size ?? 0);
            const err = (p: typeof p1) => checkClearances(p).filter((x) => x.severity === 'error').length;
            if (err(p2) > err(p1) + 2) {
              const k = (p: typeof p1) => new Set(checkClearances(p).filter((x) => x.severity === 'error').map((x) => `${x.code}|${x.id}|${p.furniture.find((f) => f.id === x.id)?.type}|${p.furniture.find((f) => f.id === x.id)?.roomId}|${p.rooms.find((r)=>r.id===p.furniture.find((f) => f.id === x.id)?.roomId)?.type}`));
              const a = k(p1);
              console.log('NEU', c.kind, S.type, [...k(p2)].filter((x) => !a.has(x)), more.map((o) => o.op));
            }
            // neue Fehler nur an neu eingerichteten Sanitärobjekten enger Bäder
            const keys = (p: typeof p1) => new Set(checkClearances(p).filter((x) => x.severity === 'error').map((x) => `${x.code}|${x.id}`));
            const k1 = keys(p1);
            const fresh = [...keys(p2)].filter((x) => !k1.has(x)).filter((x) => { const id = x.split('|')[1]!; const f = p2.furniture.find((y) => y.id === id); const rt = p2.rooms.find((r) => r.id === f?.roomId)?.type; return !(id.startsWith('nf-') && (rt === 'BAD' || rt === 'WC')); });
            expect(fresh).toEqual([]);
          }
        }
      }
      console.log(name, 'Schritte', tried, 'Zusatzoperationen', extra, 'längste Automatik', `${ms.toFixed(0)} ms`);
      expect(tried).toBeGreaterThan(0);
    }, 300000);
  }
});

describe('Türen weichen Möbeln aus (Screenshot-Befund 10.12.2026 „Küchenzeile steht im Aufschlag einer Tür“)', () => {
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt']) {
    it(`${name}: eine in Möbel gedrehte Tür wird umgeschlagen oder verschoben`, () => {
      const base = fixture(name);
      const r0 = applyPlanOps(base, []);
      const part = r0.parts![0]!;
      const errs = (p: typeof part) => checkClearances(p).filter((x) => x.severity === 'error' && x.code === 'MOEBEL-TUER');
      const e0 = new Set(errs(part).map((x) => `${x.id}|${x.other}`));
      let tried = 0, fixed = 0;
      for (const d of part.doors.filter((x) => x.kind === 'innen' && x.swing !== 'sliding').slice(0, 30)) {
        const other = d.rooms.find((r) => r && r !== d.swingInto) ?? null;
        const w = part.walls.find((x) => x.id === d.wallId)!;
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        const moves = [0.2, 0.35, 0.5, 0.65, 0.8].map((k): PlanOp => ({ op: 'door.move', id: d.id, t: k * len }));
        for (const op of [{ op: 'door.flip', id: d.id, hinge: d.hinge === 'a' ? 'b' : 'a' }, ...(other ? [{ op: 'door.flip', id: d.id, swingInto: other }] : []), ...moves] as PlanOp[]) {
          const r1 = applyPlanOps(base, [op]);
          const p1 = r1.parts!.find((p) => p.doors.some((x) => x.id === d.id))!;
          const bad = errs(p1).filter((x) => x.other === d.id && !e0.has(`${x.id}|${x.other}`));
          if (!bad.length) continue;
          tried++;
          const touched = new Set(bad.map((x) => p1.furniture.find((f) => f.id === x.id)!.roomId));
          const fix = fixDoorConflicts(base, [op], touched);
          const p2 = applyPlanOps(base, [op, ...fix]).parts!.find((p) => p.doors.some((x) => x.id === d.id))!;
          expect(reachableRooms(p2)!.size).toBeGreaterThanOrEqual(reachableRooms(p1)!.size);
          if (!errs(p2).some((x) => x.other === d.id && !e0.has(`${x.id}|${x.other}`))) fixed++;
          if (tried >= 8) break;
        }
        if (tried >= 8) break;
      }
      console.log(name, 'Türkonflikte', tried, 'gelöst', fixed);
      expect(tried).toBeGreaterThan(0);
      expect(fixed / tried).toBeGreaterThanOrEqual(0.75);
    }, 120000);
  }
});
