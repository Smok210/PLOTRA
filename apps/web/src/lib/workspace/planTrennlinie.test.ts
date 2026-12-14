// Trennlinien (offene Raumgrenzen ohne Wand) im Editor – Nutzer 14.12.2026: „Räume mit keiner echten Wand aber Trennlinie lassen sich
// weder verzerren, noch löschen oder zusammenlegen … Auch die Trennlinie sollte löschbar werden.“

import { describe, expect, it } from 'vitest';
import { applyPlanOps, type PlanOp } from './planEdit';
import { isOpenBoundary, roomRemoval } from './planGraphOps';
import { wallEnds } from './planDrawBind';
import { wallLock } from './planLock';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { fixture } from './__fixtures__/fixture';

describe('Trennlinie ohne Wand', () => {
  it('einseitig eingetragene Trennlinie im Keil bekommt den zweiten Raum aus der Geometrie; anwählbar, Räume löschbar', () => {
    const v = fixture('planModel-knoten-keil-102') as FpVariant;
    const p = parseFpModel(v)![0]!;
    // Bad | Abstell und Schlafen | Abstell: im Generator nur mit einem Raum eingetragen
    expect(p.walls.find((w) => w.id === 'w12')).toMatchObject({ roomLeft: 'r1', roomRight: 'r3' });
    expect(p.walls.find((w) => w.id === 'w14')).toMatchObject({ roomLeft: 'r5', roomRight: 'r3' });
    for (const id of ['w12', 'w14']) {
      expect(isOpenBoundary(p, id)).toBe(true);
      expect(wallLock(p, p.walls.find((w) => w.id === id)!)).toBeNull();
    }
    // die gespeicherte Variante bleibt unverändert
    expect((v.model as { walls: { id: string; roomRight?: string }[] }[])[0]!.walls.find((w) => w.id === 'w12')!.roomRight).toBeUndefined();
    for (const r of ['r1', 'r3', 'r5']) {
      const rm = roomRemoval(p, r, { partial: true });
      expect('ops' in rm && rm.ops?.length, r).toBeTruthy();
      expect(applyPlanOps(v, (rm as { ops: PlanOp[] }).ops).skipped, r).toBe(0);
    }
    // Kante zum Schacht (nur ein Raum) bleibt einseitig und fest
    const g3 = parseFpModel(fixture('planModel-g3-block2-ecke-84grad') as FpVariant)![0]!;
    const w50 = g3.walls.find((w) => w.id === 'w50')!;
    expect(w50.roomRight).toBeUndefined();
    expect(wallLock(g3, w50)).toBe('virtuell');
  });

  it('Trennlinie zwischen zwei Räumen: wählbar, löschbar (Räume verschmelzen), Enden ziehbar', () => {
    for (const name of ['planModel-gerade', 'planModel-alt-diele', 'planModel-hochhaus-kochnische', 'planModel-zeile-haus2']) {
      const v = fixture(name) as FpVariant;
      const p = parseFpModel(v)![0]!;
      const open = p.walls.filter((w) => w.kind === 'virtuell' && isOpenBoundary(p, w.id));
      expect(open.length, name).toBeGreaterThan(0);
      for (const w of open) {
        expect(wallLock(p, w), `${name} ${w.id}`).toBeNull();
        const res = applyPlanOps(v, [{ op: 'wall.remove', id: w.id, clean: true }]);
        expect(res.skipped, `${name} ${w.id}`).toBe(0);
        const after = res.parts![0]!;
        expect(after.rooms.length, `${name} ${w.id}`).toBe(p.rooms.length - 1);
        for (const e of wallEnds(p, w.id)!) {
          expect(e.movable, `${name} ${w.id}`).toBe(true);
          const d = e.host ? [e.host.B[0] - e.host.A[0], e.host.B[1] - e.host.A[1]] : [-(w.b[1] - w.a[1]), w.b[0] - w.a[0]];
          const L = Math.hypot(d[0]!, d[1]!);
          const to: [number, number] = [e.p[0] + (d[0]! / L) * 0.2, e.p[1] + (d[1]! / L) * 0.2];
          expect(applyPlanOps(v, [{ op: 'node.move', id: w.id, p: e.p, to } as PlanOp]).skipped, `${name} ${w.id} Ecke`).toBe(0);
        }
      }
    }
  });
});
