import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { autoFinish } from './planComplete';
import { hallTypeOf } from './planFurnish';
import type { FpVariant } from './floorPlanDto';

// Raumfolge (Nutzer 11.12.2026): der Raum an der Wohnungstür ist Diele bzw. Flur, auch nach Löschen oder Ziehen einer Wand
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-kuechenzeile-gleiten.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
let n = 0;
const opts = { newId: (p: string) => `${p}-h${n++}`, labelOf: (t: string) => t, retypeNew: true };

describe('Raumart nach Raumfolge', () => {
  it('Raum an der Wohnungstür wird Diele, auch wenn er als HWR geführt war', () => {
    const p0 = applyPlanOps(fx.base, []).parts![0]!;
    const door = p0.doors.find((d) => d.kind === 'wohnungseingang')!;
    const hall = p0.rooms.find((r) => door.rooms.includes(r.id) && r.unitId)!;
    expect(hallTypeOf(p0, hall.id)).not.toBeNull();
    // Diele als HWR, dann Wand in die Diele zeichnen: der Teil an der Tür muss wieder Diele/Flur werden
    const prev: PlanOp[] = [{ op: 'room.rename', id: hall.id, type: 'HWR', label: 'HWR' } as PlanOp];
    const r0 = applyPlanOps(fx.base, prev);
    const w = r0.parts![0]!.walls.find((x) => hall.wallIds.includes(x.id) && x.kind !== 'aussen')!;
    // eine kleine Bewegung reicht, die Fläche ändert sich
    const next: PlanOp[] = [{ op: 'wall.move', id: w.id, delta: 0.1 } as PlanOp];
    const extra = autoFinish(fx.base, prev, next, opts);
    const p1 = applyPlanOps(fx.base, [...prev, ...next, ...extra]).parts![0]!;
    const t = p1.rooms.find((r) => r.id === hall.id)?.type;
    console.log('Raum an der Tür', hall.type, '→', t);
    expect(['DIELE', 'FLUR']).toContain(t);
  });
});
