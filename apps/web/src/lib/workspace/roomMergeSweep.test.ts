// Messung (Nutzer 19.12.2026: „Räume zusammenlegen prüfen. Bei gestrichelter Trennung nicht möglich.“): jedes Paar Räume einer Wohnung mit
// gemeinsamer Wand wird wie im Editor (PlanSheet mergeRoomOps) zusammengelegt. Grenzen zwei Räume über mehrere Stücke (L-Grenze,
// gestrichelte offene Grenze und Wand in einer Flucht), nimmt das erste Löschen die übrigen mit; vorher galt das als Fehler.
import { expect, it } from 'vitest';
import { applyPlanOps, type PlanOp } from './planEdit';
import { roomRemoval } from './planGraphOps';
import { fixture } from './__fixtures__/fixture';
import type { FpModel } from './floorPlanDto';
const NAMES = ['planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-zeile-neustadt', 'planModel-cotta', 'planModel-neustadt-stichflur', 'planModel-g3-block2-ecke-84grad', 'planModel-stufe3', 'planModel-stufe4', 'planModel-hochhaus-punkthaus', 'planModel-hochhaus-kochnische', 'planModel-laubengang', 'planModel-alt-diele', 'planModel-gerade', 'planModel-stufe2'];
const partOf = (parts: FpModel[], id: string) => parts.find((p) => p.rooms.some((r) => r.id === id)) ?? null;
it('Räume zusammenlegen: jedes Paar mit Innenwand bzw. gestrichelter Grenze', { timeout: 900_000 }, () => {
  const tot: Record<string, number> = {};
  const ex: string[] = [];
  const t = (k: string) => (tot[k] = (tot[k] ?? 0) + 1);
  for (const name of NAMES) {
    const v = fixture(name);
    const res0 = applyPlanOps(v, []);
    for (const part of res0.parts as FpModel[]) {
      const rooms = part.rooms.filter((r) => r.unitId);
      for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i]!, b = rooms[j]!;
        if (a.unitId !== b.unitId) continue;
        const shared = part.walls.filter((w) => a.wallIds.includes(w.id) && b.wallIds.includes(w.id));
        if (!shared.length) continue;
        const kinds = [...new Set(shared.map((w) => w.kind))].sort().join('+');
        // wie mergeRoomOps
        let acc: PlanOp[] = [];
        let ok = false;
        const ids = [a.id, b.id];
        for (let guard = 0; guard < 4; guard++) {
          const res = applyPlanOps(v, acc);
          const parts = (res.parts ?? []) as FpModel[];
          const alive = ids.filter((id) => partOf(parts, id));
          if (alive.length <= 1) { ok = acc.length > 0; break; }
          let step: PlanOp[] | null = null;
          for (const x of alive) {
            const p = partOf(parts, x)!;
            const rm = roomRemoval(p, x, { partial: true });
            if (!('into' in rm)) continue;
            const options = rm.options ?? [{ into: rm.into, ops: rm.ops ?? rm.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true })) }];
            const o = options.find((y) => y.into !== x && alive.includes(y.into));
            if (o) { step = o.ops.map((y) => ({ ...y }) as PlanOp); break; }
          }
          if (!step) break;
          const next = [...acc, ...step];
          if (applyPlanOps(v, next).skipped > res.skipped) { ex.push(`${name} ${a.type}|${b.type} ${kinds} übersprungen ${JSON.stringify(step).slice(-200)}`);; break; }
          acc = next;
        }
        t(`${kinds} ${ok ? 'ok' : 'NEIN'}`);
        if (!ok && ex.length < 80) ex.push(`${name} ${a.id}:${a.type}|${b.id}:${b.type} über ${shared.map((w) => `${w.id}:${w.kind}`).join(',')}`);
      }
    }
  }
  if (process.env.SWEEP) console.log('SUMME', JSON.stringify(tot), '\n' + ex.join('\n'));
  // Stand 19.12.2026: über eine Innenwand bzw. gestrichelte Grenze immer; einzig offen stufe2 Diele|Zimmer (Kürzen an der schiefen Ecke)
  const bad = Object.entries(tot).filter(([k]) => / NEIN$/.test(k) && /innen|virtuell/.test(k)).reduce((n, [, c]) => n + c, 0);
  expect(bad).toBeLessThanOrEqual(1);
  expect(Object.entries(tot).filter(([k]) => /virtuell/.test(k) && / ok$/.test(k)).reduce((n, [, c]) => n + c, 0)).toBeGreaterThan(40);
});
