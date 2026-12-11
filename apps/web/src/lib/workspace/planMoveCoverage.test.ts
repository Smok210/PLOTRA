import { expect, it } from 'vitest';
import { applyPlanOps } from './planEdit';
import { roomDragPlan, roomDragStep, roomDragWiden } from './planRoomDrag';
import { fixture } from './__fixtures__/fixture';

// Wohin lässt sich jeder Raum einer Wohnung ziehen (Nutzerziel 10.12.2026 „Räume überall in der Wohnung hinschieben“)? Gezählt werden
// sinnvolle Paare: Quelle nicht an der Wohnungstür, Ziel anderer Art, ein Aufenthaltsraum nur auf einen Raum mit Fenster.
const NAMES = ['planModel-zeile-neustadt', 'planModel-cotta', 'planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-laubengang', 'planModel-neustadt-stichflur'];
const HAB = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER']);
it('Räume lassen sich an die meisten sinnvollen Stellen ihrer Wohnung ziehen', () => {
  let pairs = 0, ok = 0, sized = 0, wide = 0, slow = 0;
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
        // die Diele mit der Wohnungstür ist kein Ziel (ein Tausch legte die Wohnungstür in Bad, Küche oder Abstellraum, 11.12.2026)
        const entry = (id: string): boolean => part.doors.some((d) => d.kind === 'wohnungseingang' && d.rooms.includes(id));
        const meaningful = part.rooms.filter((o) => o.unitId === S.unitId && o.id !== S.id && o.type !== S.type && !entry(o.id) && !(HAB.has(S.type) && !part.windows.some((w) => w.roomId === o.id)));
        pairs += meaningful.length;
        ok += meaningful.filter((o) => hit.has(o.id)).length;
        // Ziel unter dem Zeiger verbreitern (roomDragWiden, erst beim Ziehen): zusätzliche Ziele, Rechenzeit je Ziel, Lagen greifen
        for (const o of meaningful) {
          if (hit.has(o.id)) continue;
          const t0 = performance.now();
          const extra = roomDragWiden(base, [], part, res.variant.units, plan, o.id);
          slow = Math.max(slow, performance.now() - t0);
          if (!extra.length) continue;
          wide++;
          const st = roomDragStep(base, [], part, res.variant.units, plan, extra[0]!, (k, i) => `w${k[0]}${i}`);
          expect(applyPlanOps(base, st.ops.map((x) => ({ ...x, group: 'g1:roommove' }))).skipped, `${name} ${S.id} → ${o.id} verbreitert`).toBe(0);
        }
      }
    }
  }
  console.log('sinnvolle Ziele erreichbar', `${ok}/${pairs}`, 'Tausch mit Größe', sized, 'verbreitert', wide, 'zusammen', `${ok + wide}/${pairs}`, 'längstes Verbreitern', `${slow.toFixed(0)} ms`);
  // Stand 11.12.2026: Tausche halten die Flächen (bloßer Tausch nur bei ähnlicher Größe), dafür Tausch mit Fläche über Nachbarwände
  // beim Ziehen – zusammen 237/337; mit zweiter Wand 263/337 (übrig: 35 Ziele an der Wohnungstür, 4 ohne Fenster, ~35 echte Lücken)
  expect((ok + wide) / pairs).toBeGreaterThanOrEqual(0.75);
  expect(sized).toBeGreaterThan(0);
}, 600000);

// Hinweis 'small' (4b3b1e39): Lagen, die den Zielraum unter seine Mindestfläche bringen, greifen vollständig, alle Räume bleiben erreichbar,
// und der Rest des Ziels hat mindestens 60 % seiner Mindestfläche
it('Lagen mit Hinweis „zu klein“ greifen und lassen alle Räume erreichbar', async () => {
  const { roomDragStep } = await import('./planRoomDrag');
  const { reachableRooms } = await import('./planEdit');
  const { roomMinArea } = await import('./planRoomMove');
  const { autoFinish } = await import('./planComplete');
  let n = 0, k = 0;
  for (const name of NAMES) {
    const base = fixture(name);
    const res = applyPlanOps(base, []);
    for (const part of res.parts ?? []) for (const S of part.rooms.filter((r) => r.unitId)) {
      const plan = roomDragPlan(base, [], part, res.variant.units, S.id);
      for (const c of plan.candidates) {
        if (c.kind !== 'move' || !c.notes.includes('small')) continue;
        const st = roomDragStep(base, [], part, res.variant.units, plan, c, (k, i) => `s${k[0]}${i}`);
        // wie im Editor: ein Schritt (Gruppe) samt Automatik (Tür, Licht, Möbel)
        const ops = st.ops.map((o) => ({ ...o, group: 'g1:roommove' }));
        const more = autoFinish(base, [], ops, { newId: (p) => `${p}-z${n}-${k++}`, labelOf: (t) => t, retypeNew: true }).map((o) => ({ ...o, group: 'g1:roommove' }));
        const r1 = applyPlanOps(base, [...ops, ...more]);
        expect(r1.skipped, `${name} ${S.id} → ${c.target}`).toBe(0);
        const p1 = r1.parts!.find((p) => p.walls[0]?.id === part.walls[0]?.id)!;
        expect(reachableRooms(p1)!.size).toBeGreaterThanOrEqual(reachableRooms(part)!.size);
        const T = p1.rooms.find((r) => r.id === c.target);
        if (T) expect(T.areaM2).toBeGreaterThanOrEqual(0.6 * roomMinArea(T.type) - 0.5);
        n++;
      }
    }
  }
  console.log('Lagen „zu klein“', n);
  expect(n).toBeGreaterThan(0);
}, 600000);
