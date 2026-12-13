// Möbel hinter der Loggia umstellen (loggiaFurnish.ts, Nutzer 13.12.2026)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, type FpModel, type FpVariant, type PlanOp } from '@plotra/planedit';
import { balconyPolygon, balconyWindows, loggiaSnaps } from '@plotra/planedit/planBalcony';
import { furnitureRect } from '@plotra/planedit/planEdit';
import { loggiaFurnishOps } from './loggiaFurnish';
import { fpModelToBuilding } from './floorPlanDto';

const BASE = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-laubengang.json', import.meta.url), 'utf8')) as FpVariant;
const P = (BASE.model as FpModel[])[0]!;
const B0 = P.balconies.find((b) => b.kind === 'balcony' && b.facadeWallId && balconyWindows(P, b).length > 0 && loggiaSnaps(P, b).length > 0)!;
let n = 0;
const newId = () => `lf${++n}`;
const inside = (p: { x: number; y: number }, r: readonly { x: number; y: number }[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i]!.y > p.y) !== (r[j]!.y > p.y) && p.x < ((r[j]!.x - r[i]!.x) * (p.y - r[i]!.y)) / (r[j]!.y - r[i]!.y) + r[i]!.x) c = !c;
  return c;
};

describe('loggiaFurnishOps', () => {
  it('richtet den Raum hinter einer neuen Loggia neu ein: kein Möbel steht in der Loggia', () => {
    const s = loggiaSnaps(P, B0)[0]!;
    const op: PlanOp = { op: 'balcony.set', id: B0.id, kind: 'loggia', t: s.t, width: s.width, depth: s.depth };
    const furn = loggiaFurnishOps(BASE, [], op, newId);
    expect(furn.length).toBeGreaterThan(0);
    const r = applyPlanOps(BASE, [op, ...furn]);
    expect(r.skipped).toBe(0);
    const p = r.parts![0]!;
    const b = p.balconies.find((x) => x.id === B0.id)!;
    const poly = balconyPolygon(p, b)!;
    const room = b.roomId;
    let checked = 0;
    for (const f of p.furniture.filter((x) => x.roomId === room)) {
      const rect = furnitureRect(p, f);
      if (!rect) continue;
      const m: [number, number] = [rect.reduce((s, q) => s + q[0] / rect.length, 0), rect.reduce((s, q) => s + q[1] / rect.length, 0)];
      checked++;
      expect(inside(fpModelToBuilding(p.frame, m), poly)).toBe(false);
    }
    expect(checked).toBeGreaterThan(0);
  });
  it('lässt andere Operationen und Balkone ohne Raum unberührt', () => {
    expect(loggiaFurnishOps(BASE, [], { op: 'window.move', id: 'x', t: 1 } as PlanOp, newId)).toEqual([]);
    expect(loggiaFurnishOps(BASE, [], { op: 'balcony.move', id: B0.id, t: B0.t + 0.2 }, newId)).toEqual([]);
  });
});
