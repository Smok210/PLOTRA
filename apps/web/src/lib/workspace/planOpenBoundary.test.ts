// Wand auf einer offenen Raumgrenze (Nutzer 9.12.2026): Diele | Wohnküche nur als Linie getrennt – eine darauf gezeichnete Wand ersetzt
// die Grenze, statt als „überdeckt eine Wand“ abgelehnt zu werden.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { lastGraphFailure } from '../planGraph/sync';
import { isOpenBoundary } from './planGraphOps';
import type { FpModel, FpVariant } from './floorPlanDto';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
// planModel-cotta nicht: dort verliert jede Graph-Operation den Flur r5 (vorbestehend, auch bei wall.move)
const FIXTURES = ['planModel-alt-diele', 'planModel-hochhaus-kochnische', 'planModel-staging-848a', 'planModel-stufe4', 'planEdit-848a-diele-flur'];

describe('Wand auf offener Raumgrenze', () => {
  it('ersetzt die virtuelle Grenze: dieselben Räume, jetzt mit Wand dazwischen', () => {
    let tried = 0;
    for (const name of FIXTURES) {
      let v: FpVariant;
      try { v = load(name); } catch { continue; }
      const parts = (v.model as FpModel[] | undefined) ?? [];
      const p = parts[0];
      if (!p || !v.units?.length) continue;
      const open = p.walls.filter((w) => isOpenBoundary(p, w.id) && Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > 0.8);
      for (const w of open.slice(0, 3)) {
        tried++;
        const op: PlanOp = { op: 'wall.draw', id: 'nw', a: [w.a[0], w.a[1]], b: [w.b[0], w.b[1]] };
        const res = applyPlanOps(v, [op]);
        expect(res.skipped, `${name} ${w.id} ${lastGraphFailure}`).toBe(0);
        const q = (res.variant.model as FpModel[])[0]!;
        const nw = q.walls.find((x) => x.id === 'nw');
        expect(nw?.thickness, `${name} ${w.id}`).toBeCloseTo(0.1, 3);
        // die Räume beiderseits bleiben, kein neuer Raum
        expect(q.rooms.some((r) => r.id === w.roomLeft), `${name} ${w.id}`).toBe(true);
        expect(q.rooms.some((r) => r.id === w.roomRight), `${name} ${w.id}`).toBe(true);
        expect(q.rooms.some((r) => r.id === 'nw.r'), `${name} ${w.id}`).toBe(false);
        expect(q.walls.some((x) => x.id === w.id), `${name} ${w.id}`).toBe(false);
      }
    }
    expect(tried).toBeGreaterThan(0);
  });

  it('auch etwas neben der Grenze (5 cm) und nur über ein Stück davon', () => {
    const v = load('planModel-alt-diele');
    const p = (v.model as FpModel[])[0]!;
    // w31: Grenze im Graphen gerade (w30 liegt dort schräg zum Wandknoten)
    const w = p.walls.find((x) => x.id === 'w31' && isOpenBoundary(p, x.id))!;
    expect(w).toBeTruthy();
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    const at = (t: number, o: number): [number, number] => [w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o];
    const res = applyPlanOps(v, [{ op: 'wall.draw', id: 'nw', a: at(-0.3, 0.05), b: at(len + 0.3, 0.05) }]);
    expect(res.skipped, `${lastGraphFailure}`).toBe(0);
    const q = (res.variant.model as FpModel[])[0]!;
    expect(q.rooms.some((r) => r.id === w.roomLeft) && q.rooms.some((r) => r.id === w.roomRight)).toBe(true);
  });
});
