// Nutzerwunsch 22.11. (Neustadt 848/a, Wohnung 1): den Abstellraum am Ende der Diele nach oben in den Stich vor der Zimmertür ziehen –
// der Abstellraum füllt den Stich, die Diele reicht an seine alte Stelle und die Zimmertür wandert dorthin.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, type PlanOp } from './planEdit';
import { roomDragPlan, roomDragStep } from './planRoomDrag';
import type { FpVariant } from './floorPlanDto';
import type { RoomMoveCandidate } from './planRoomMove';

const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-848a-abstell-stich.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
const area = (p: readonly { x: number; y: number }[]): number => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

describe('Abstellraum in den Stich der Diele versetzen', () => {
  const res = applyPlanOps(fx.base, fx.ops);
  const part = res.parts![0]!, units = res.variant.units;
  const plan = roomDragPlan(fx.base, fx.ops, part, units, 'nwpez3xm.r');
  const cand = plan.candidates.find((c): c is RoomMoveCandidate => c.kind === 'move' && c.target === 'r3');
  it('die Lage im Stich wird angeboten, ohne Konflikt; die Zimmertür wandert mit', () => {
    expect(cand).toBeDefined();
    expect(cand!.conflict ?? []).toEqual([]);
    expect(cand!.moveDoors).toEqual([{ id: 'd5', wallId: 'nwpez3xm', t: expect.any(Number) }]);
    expect(cand!.keepWalls).toEqual(['nwmv71hn']);
  });
  it('angewandt: Abstellraum im Stich, Diele bis zur alten Stelle, Zimmertür dort, keine Befunde', () => {
    const st = roomDragStep(fx.base, fx.ops, part, units, plan, cand!, (k, n) => `t${k[0]}${n}`);
    const all = [...fx.ops, ...st.ops];
    const out = applyPlanOps(fx.base, all);
    expect(out.skipped).toBe(0);
    const rooms = Object.fromEntries(out.variant.units[0]!.rooms.map((r) => [r.label, area(r.polygon)]));
    expect(rooms['Abstellraum']).toBeGreaterThan(1.9);
    expect(rooms['Abstellraum']).toBeLessThan(2.1);
    expect(rooms['Diele']).toBeGreaterThan(11.5);
    const d5 = out.parts![0]!.doors.find((d) => d.id === 'd5')!;
    expect(d5.wallId).toBe('nwpez3xm');
    expect([...d5.rooms].sort()).toEqual(['r10', 'r3']);
    expect(checkPlanEdit(out, all)).toEqual([]);
  });
});
