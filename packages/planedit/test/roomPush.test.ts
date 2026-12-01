// Raum bearbeiten (Nutzer 27.11.2026): Wand über ihren Spielraum hinaus ziehen schiebt die Wand davor mit; Raum als Ganzes verschieben.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, parseFpModel, type FpVariant } from '../src/index.js';
import { roomMoveOps, wallPushPlan } from '../src/planRoomPush.js';
import { wallChain, wallMoveRange } from '../src/planWall.js';

const raw = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8'));
const V = (raw.model ? raw : raw.variants[0]) as FpVariant;
const P = parseFpModel(V)![0]!;

describe('wallPushPlan', () => {
  it('innerhalb des Spielraums: nur die eine Wand', () => {
    const c = wallChain(P, 'w31')!;
    const [, hi] = wallMoveRange(P, c);
    const r = wallPushPlan(V, [], 'w31', hi / 2);
    expect(r.ops).toEqual([{ op: 'wall.move', id: 'w31', delta: Math.round((hi / 2) * 10000) / 10000 }]);
  });
  it('darüber hinaus: die Wand davor wandert um den Rest mit, beide greifen', () => {
    const c = wallChain(P, 'w31')!;
    const [, hi] = wallMoveRange(P, c);
    const r = wallPushPlan(V, [], 'w31', hi + 0.5);
    expect(r.ops.map((o) => o.id)).toEqual(['w30', 'w31']);
    expect(r.delta).toBeCloseTo(hi + 0.5, 3);
    expect(applyPlanOps(V, r.ops).skipped).toBe(0);
  });
});

describe('roomMoveOps', () => {
  it('Räume einer Wohnung um 0,30 m verschieben: alle Operationen greifen', () => {
    for (const r of P.rooms.filter((x) => x.unitId).slice(0, 8)) {
      const ops = roomMoveOps(V, [], r.id, [0.3, 0]);
      expect(ops.length).toBeGreaterThan(0);
      expect(applyPlanOps(V, ops).skipped).toBe(0);
    }
  });
});
