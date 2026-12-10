import { expect, it } from 'vitest';
import { applyPlanOps } from './planEdit';
import { roomDragPlan } from './planRoomDrag';
import { fixture } from './__fixtures__/fixture';

// Wohin lässt sich jeder Raum einer Wohnung ziehen (Nutzerziel 10.12.2026 „Räume überall in der Wohnung hinschieben“)? Gezählt werden
// sinnvolle Paare: Quelle nicht an der Wohnungstür, Ziel anderer Art, ein Aufenthaltsraum nur auf einen Raum mit Fenster.
const NAMES = ['planModel-zeile-neustadt', 'planModel-cotta', 'planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-laubengang', 'planModel-neustadt-stichflur'];
const HAB = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER']);
it('Räume lassen sich an die meisten sinnvollen Stellen ihrer Wohnung ziehen', () => {
  let pairs = 0, ok = 0, sized = 0;
  for (const name of NAMES) {
    const base = fixture(name);
    const res = applyPlanOps(base, []);
    for (const part of res.parts ?? []) {
      for (const S of part.rooms) {
        if (!S.unitId) continue;
        const plan = roomDragPlan(base, [], part, res.variant.units, S.id);
        if (plan.reason === 'entrance') continue;
        const hit = new Set(plan.candidates.map((c) => c.target));
        sized += plan.candidates.filter((c) => c.kind === 'swap' && c.push).length;
        const meaningful = part.rooms.filter((o) => o.unitId === S.unitId && o.id !== S.id && o.type !== S.type && !(HAB.has(S.type) && !part.windows.some((w) => w.roomId === o.id)));
        pairs += meaningful.length;
        ok += meaningful.filter((o) => hit.has(o.id)).length;
      }
    }
  }
  console.log('sinnvolle Ziele erreichbar', `${ok}/${pairs}`, 'Tausch mit Größe', sized);
  // Stand 10.12.2026: 62 %
  expect(ok / pairs).toBeGreaterThanOrEqual(0.6);
  expect(sized).toBeGreaterThan(0);
}, 600000);
