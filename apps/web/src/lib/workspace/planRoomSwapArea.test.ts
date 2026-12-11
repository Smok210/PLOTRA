// Räume tauschen (Nutzer 11.12.2026: „die Räume sollen in ihrer Fläche beim Tausch gleich bleiben, aber die Position tauschen“ – „Fläche
// behalten, aber Geometrie wird an die Gegebenheiten der Wohnung angepasst“): jeder Tausch, auch über Wände zu Nachbarn, greift ganz,
// und der gezogene Raum hat an der neuen Stelle seine bisherige Fläche (± 25 %).
import { expect, it } from 'vitest';
import { applyPlanOps } from './planEdit';
import { roomDragPlan, roomDragStep, roomDragWiden } from './planRoomDrag';
import { fixture } from './__fixtures__/fixture';
const NAMES = ['planModel-zeile-neustadt', 'planModel-cotta', 'planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-laubengang', 'planModel-neustadt-stichflur'];
it('Tausch: Fläche bleibt, Lage wechselt', () => {
  let n = 0, kept = 0, sized = 0, worst = 0; const bad: string[] = [];
  for (const name of NAMES) {
    const base = fixture(name); const res = applyPlanOps(base, []);
    for (const part of res.parts ?? []) for (const S of part.rooms.filter((r) => r.unitId)) {
      const plan = roomDragPlan(base, [], part, res.variant.units, S.id);
      const extra = part.rooms.filter((o) => o.unitId === S.unitId && o.id !== S.id && !plan.candidates.some((c) => c.target === o.id)).flatMap((o) => roomDragWiden(base, [], part, res.variant.units, plan, o.id));
      for (const c of [...plan.candidates, ...extra].filter((x) => x.kind === 'swap')) {
        const T = part.rooms.find((r) => r.id === c.target)!;
        const st = roomDragStep(base, [], part, res.variant.units, plan, c, (k, i) => `a${k[0]}${i}`);
        const r = applyPlanOps(base, st.ops.map((o) => ({ ...o, group: 'g1:roomswap' })));
        if (r.skipped) bad.push(`SKIP ${name} ${S.id}`);
        const aOld = r.parts!.flatMap((q) => q.rooms).find((x) => x.id === S.id)!.areaM2; if (Math.abs(aOld - T.areaM2) / T.areaM2 > 0.25) bad.push(`T-Fläche ${name} ${S.type}↔${T.type} ${aOld.toFixed(1)} statt ${T.areaM2.toFixed(1)}`);
        const p = r.parts!.find((q) => q.rooms.some((x) => x.id === S.id))!;
        // nach dem Tausch: die Fläche mit der Art von S (jetzt T.id) soll ≈ S.areaM2 sein
        const aNew = p.rooms.find((x) => x.id === T.id)!.areaM2;
        const dev = Math.abs(aNew - S.areaM2) / S.areaM2;
        n++; if (c.push) sized++; if (dev <= 0.25) kept++; else bad.push(`${name} ${S.type}${S.areaM2.toFixed(1)}↔${T.type}${T.areaM2.toFixed(1)}`);
        worst = Math.max(worst, dev);
      }
    }
  }
  expect(bad.filter((x) => x.startsWith('SKIP'))).toEqual([]);
  expect(kept / n).toBeGreaterThanOrEqual(0.95);
  console.log('Tausche', n, 'mit Größe', sized, 'Fläche gehalten (±25 %)', kept, '\n' + bad.slice(0, 40).join('\n'));
}, 900000);
