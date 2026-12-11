// Räume tauschen (Nutzer 11.12.2026): Möbel ziehen mit und passen sich an – kürzere Küchenzeile bzw. Schrank, kleineres Bett/Sofa/
// Dusche derselben Art –, statt mit Fehlern bzw. am alten Platz stehen zu bleiben. Stand ohne Anpassen (57 Tausche): 66 Fehler, 22 stehen geblieben.
import { expect, it } from 'vitest';
import { applyPlanOps } from './planEdit';
import { roomDragPlan, roomDragStep } from './planRoomDrag';
import { checkClearances } from '@plotra/engine/clearances';
import { fixture } from './__fixtures__/fixture';
const NAMES = ['planModel-zeile-neustadt', 'planModel-cotta', 'planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-laubengang'];
it('Tausch mit Möbeln: wenige Fehler, kaum Möbel am alten Platz, alle Operationen greifen', () => {
  let n = 0, nSmall = 0, errSmall = 0, err = 0, swaps = 0, left = 0, removed = 0;
  for (const name of NAMES) {
    const base = fixture(name); const res = applyPlanOps(base, []);
    for (const part of res.parts ?? []) for (const S of part.rooms.filter((r) => r.unitId).slice(0, 12)) {
      const plan = roomDragPlan(base, [], part, res.variant.units, S.id);
      for (const c of plan.candidates.filter((x) => x.kind === 'swap')) {
        const st = roomDragStep(base, [], part, res.variant.units, plan, c, (k, i) => `n${k[0]}${i}`);
        const r = applyPlanOps(base, st.ops.map((o) => ({ ...o, group: 'g1:roomswap' })));
        expect(r.skipped, `${name} ${S.id} ↔ ${c.target}`).toBe(0);
        const p = r.parts!.find((q) => q.rooms.some((x) => x.id === S.id))!;
        const ids = new Set(p.furniture.filter((f) => f.roomId === S.id || f.roomId === c.target).map((f) => f.id));
        const e1 = checkClearances(p, { subjects: ids }).filter((x) => x.severity === 'error').length;
        if (c.notes.includes('small')) errSmall += e1; else err += e1;
        swaps += st.ops.filter((o) => o.op === 'furniture.swap').length; left += st.left; removed += st.removed ?? 0; if (c.notes.includes('small')) nSmall++; else n++;
      }
    }
  }
  console.log('Tausche', n, 'Fehler', err, 'gelockert („zu klein“)', nSmall, 'Fehler', errSmall, 'angepasste Möbel', swaps, 'stehen geblieben', left, 'entfallen (Tausch „zu klein“)', removed);
  expect(n).toBeGreaterThan(40);
  // Stand 11.12.2026: 57 Tausche, 28 Fehler; gelockerte Tausche (Raum zu klein) haben ihre Fehler naturgemäß
  expect(err).toBeLessThanOrEqual(32);
  expect(left).toBeLessThanOrEqual(12);
  expect(swaps).toBeGreaterThan(0);
}, 900000);
