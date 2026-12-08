// Nachrechnen und Vergleichen (Dok. 57 E4): Grenzen, unveränderte Ausgangsfassung, Server ↔ Browser, Raumvergleich fürs Lernen.
// Der Gleichlauf mit dem Editor über alle Fixtures und Zufallsfolgen steht in apps/web (planServerParity.test.ts, planFuzz.test.ts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, compareVariants, diffPlanRooms, PlanReplayError, replayPlanEdit, type FpVariant, type PlanOp } from '../src/index.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const GROW: PlanOp[] = [{ op: 'wall.move', id: 'w28', delta: -0.5 }];

describe('replayPlanEdit', () => {
  it('rechnet wie applyPlanOps, lässt die Ausgangsfassung unverändert, nennt übersprungene Schritte', () => {
    const before = JSON.stringify(BASE);
    const r = replayPlanEdit(BASE, [...GROW, { op: 'furniture.remove', id: 'gibtsnicht' }, { op: 'door.flip', id: 'd2', hinge: 'b' }]);
    expect(JSON.stringify(BASE)).toBe(before);
    expect(r.parts).not.toBeNull();
    expect(r.skipped).toBe(1);
    expect(r.skippedAt).toEqual([1]);
    expect(r.variant.units).toEqual(replayPlanEdit(BASE, [...GROW, { op: 'door.flip', id: 'd2', hinge: 'b' }]).variant.units);
    expect(applyPlanOps(BASE, GROW).skippedAt).toEqual([]);
  });
  it('ohne Bauteilmodell: nichts nachrechenbar, alle Schritte übersprungen (wie im Browser)', () => {
    const r = replayPlanEdit({ ...BASE, model: undefined }, GROW);
    expect(r.parts).toBeNull();
    expect(r.skipped).toBe(1);
    expect(r.skippedAt).toEqual([0]);
  });
  it('Grenzen: Zahl der Schritte und Rechenzeit', () => {
    expect(() => replayPlanEdit(BASE, Array.from({ length: 11 }, () => GROW[0]!), { maxOps: 10 })).toThrow(PlanReplayError);
    try { replayPlanEdit(BASE, GROW, { timeMs: -1 }); expect.unreachable(); } catch (e) {
      expect(e).toBeInstanceOf(PlanReplayError);
      expect((e as PlanReplayError).code).toBe('TIMEOUT');
      expect((e as PlanReplayError).detail).toMatchObject({ done: 0, total: 1 });
    }
    expect(replayPlanEdit(BASE, GROW, { maxOps: 1, timeMs: 10_000 }).skipped).toBe(0);
  });
});

describe('compareVariants', () => {
  it('gleich bzw. Abweichungen in Wohnungstyp, Fläche, Räumen, Bauteilen', () => {
    const r = replayPlanEdit(BASE, GROW);
    expect(compareVariants(r.variant, r.variant)).toEqual({ same: true, diffs: [], count: 0 });
    const other = compareVariants(r.variant, BASE);
    expect(other.same).toBe(false);
    expect(other.diffs.join(' ')).toMatch(/Raum BAD/);
    const typed = { ...r.variant, units: r.variant.units.map((u) => (u.index === 1 ? { ...u, unitType: '2Zi' as const } : u)) };
    expect(compareVariants(r.variant, typed).diffs).toEqual(['Wohnung 1: Typ 1Zi (Server) ≠ 2Zi (Browser)']);
    const fewer = replayPlanEdit(BASE, [{ op: 'furniture.remove', id: 'm5' }]);
    expect(compareVariants(fewer.variant, r.variant).diffs.some((d) => /Möbel/.test(d))).toBe(true);
  });
});

describe('diffPlanRooms', () => {
  it('vergrößert/verkleinert, geteilt, verbunden, Raumart, Wohnungstyp, Möbel', () => {
    const base = replayPlanEdit(BASE, []);
    const grow = diffPlanRooms(base, replayPlanEdit(BASE, GROW));
    expect(grow.resized.map((x) => [x.before.id, Math.sign(x.dA)])).toEqual([['r1', 1], ['r4', -1]]);
    const split = diffPlanRooms(base, replayPlanEdit(BASE, [{ op: 'wall.draw', id: 'nw1', a: [4.5, 0.175], b: [4.5, 6.15], type: 'SCHLAFEN' }]));
    expect(split.split).toHaveLength(1);
    expect(split.split[0]!.parent.id).toBe('r4');
    expect(split.split[0]!.created.map((r) => r.type)).toEqual(['SCHLAFEN']);
    expect(split.unitRetyped).toEqual([{ index: 1, from: '1Zi', to: '2Zi' }]);
    const merged = diffPlanRooms(base, replayPlanEdit(BASE, [{ op: 'wall.remove', id: 'w28' }]));
    expect(merged.merged.map((m) => [m.gone.type, m.into?.type])).toEqual([['BAD', 'WOHNEN']]);
    const typed = diffPlanRooms(base, replayPlanEdit(BASE, [{ op: 'room.set', id: 'r3', type: 'ZIMMER' }]));
    expect(typed.retyped.map((t) => [t.before.type, t.after.type])).toEqual([['ABSTELL', 'ZIMMER']]);
    const fx = diffPlanRooms(base, replayPlanEdit(BASE, [{ op: 'furniture.remove', id: 'm5' }, { op: 'furniture.add', id: 'nf1', type: 'sessel', w: 0.8, d: 0.85, t: 1, offset: 0.05, rotation: 0, refWallId: 'w1' }]));
    expect(fx.furniture.removed.map((f) => f.id)).toContain('m5');
    expect(fx.furniture.added.map((f) => f.id)).toEqual(['nf1']);
  });
});
