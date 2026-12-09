// Wand über eine kurze Querwand mit Tür hinaus schieben (Nutzer 9.12.2026: Wand von Küche und Zimmer in die Achse der Badwand; die
// zweite Tür dazwischen verhinderte das). An der Lage, an der die Querwand auf null schrumpft, entfällt sie; ihre Tür wird gedreht in die
// verschobene Wand gesetzt (collapse 'rotate', ohne Platz entfällt sie) bzw. entfernt ('remove').

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { applyPlanOps, compactOps, type PlanOp } from './planEdit';
import { graphCapable } from './planGraphOps';
import { wallChain, wallCollapses, wallMoveRange } from './planWall';
import type { FpModel, FpVariant } from './floorPlanDto';

const dir = new URL('./__fixtures__/', import.meta.url);
// ohne Cotta: dort verliert jede Operation über den Wandgraphen den Flur r5 (vorbestehend, auch bei einfachem wall.move)
const fixtures = readdirSync(dir).filter((f) => f.startsWith('planModel-') && f !== 'planModel-cotta.json');

describe('Wand über eine Querwand hinaus', () => {
  it('Lage jenseits des Spielraums; die Querwand entfällt, Räume bleiben, die Tür wird gedreht bzw. entfernt', () => {
    let ok = 0, all = 0, rotated = 0;
    for (const f of fixtures) {
      const v = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as FpVariant;
      const p = (v.model as FpModel[] | undefined)?.[0];
      if (!p || !v.units?.length || !graphCapable(p, v.units)) continue;
      for (const w of p.walls) {
        if (w.kind !== 'innen') continue;
        const chain = wallChain(p, w.id, { line: true });
        if (!chain) continue;
        const [lo, hi] = wallMoveRange(p, chain);
        for (const c of wallCollapses(p, chain).filter((x) => x.doors.length)) {
          expect(c.delta < lo || c.delta > hi).toBe(true);
          // ohne collapse: wie bisher außerhalb des Spielraums abgelehnt
          expect(applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta: c.delta, line: true }]).skipped).toBe(1);
          for (const mode of ['rotate', 'remove'] as const) {
            all++;
            const res = applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta: c.delta, line: true, collapse: mode }]);
            if (res.skipped) continue; // Räume würden verschmelzen bzw. verschwinden: abgelehnt
            ok++;
            const q = (res.variant.model as FpModel[])[0]!;
            expect(q.walls.some((x) => x.id === c.wallId), `${f} ${w.id}`).toBe(false);
            // Vergleich mit einer gewöhnlichen kleinen Verschiebung in dieselbe Richtung:
            // manche Altpläne verlieren dabei schon vorher einen Raum (Gebäudefuge r16).
            const plain = applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta: Math.sign(c.delta) * 0.05, line: true }]);
            const base = plain.skipped ? p.rooms.length : (plain.variant.model as FpModel[])[0]!.rooms.length;
            expect(q.rooms.length, `${f} ${w.id}`).toBe(base);
            for (const d of c.doors) {
              const now = q.doors.find((x) => x.id === d);
              if (mode === 'remove') expect(now, `${f} ${w.id} ${d}`).toBeUndefined();
              else if (now) { rotated++; expect(chain.ids.includes(now.wallId), `${f} ${w.id} ${d}`).toBe(true); }
            }
          }
        }
      }
    }
    expect(all).toBeGreaterThan(20);
    expect(ok / all).toBeGreaterThan(0.75);
    expect(rotated).toBeGreaterThan(5);
  }, 60_000);

  it('wird beim Zusammenfassen nicht mit einer anderen Verschiebung verrechnet', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w1', delta: 0.1 }, { op: 'wall.move', id: 'w1', delta: 0.5, collapse: 'rotate' }];
    expect(compactOps(ops)).toHaveLength(2);
  });
});
